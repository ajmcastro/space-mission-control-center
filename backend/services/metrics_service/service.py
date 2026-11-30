"""Operations Metrics (V5) — per-mission KPIs aggregated from telemetry, anomalies,
plans, samples and the environment. Read-only; nothing here changes mission state."""
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from core.models.anomaly import AnomalyType
from core.models.mission import Mission
from core.models.rover import Rover, RoverState
from core.models.telemetry import TelemetryEvent, TelemetryType
from core.repositories import (
    AnomalyRepository, EnvironmentRepository, MissionRepository, PlanRepository,
    RoverRepository, SampleRepository, TelemetryRepository,
)
from .kpis import Interval, battery_consumed, covered_seconds, downtime_intervals, paired_intervals, pct, rate_per
from .exploration import LEVELS, encode_levels, exploration_levels, level_counts, science_coverage_pct
from .schemas import Deviations, ExplorationMap, MissionMetrics, RoverMetrics

_DISABLING = {AnomalyType.WHEEL_STUCK, AnomalyType.GEYSER_PROXIMITY, AnomalyType.COMM_LOSS}
_DOWN_STATES = {RoverState.STUCK, RoverState.COMM_LOST, RoverState.SAFE_MODE, RoverState.ERROR}
_TELEMETRY_LIMIT = 200_000


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


class MetricsService:
    def __init__(self) -> None:
        self._missions = MissionRepository()
        self._rovers = RoverRepository()
        self._telemetry = TelemetryRepository()
        self._anomalies = AnomalyRepository()
        self._plans = PlanRepository()
        self._samples = SampleRepository()
        self._environments = EnvironmentRepository()

    async def all_missions(self, session: AsyncSession) -> list[MissionMetrics]:
        missions = await self._missions.list(session)
        return [await self._compute(session, m) for m in missions]

    async def for_mission(self, session: AsyncSession, mission_id: str) -> MissionMetrics | None:
        mission = await self._missions.get(session, mission_id)
        return await self._compute(session, mission) if mission else None

    async def exploration(self, session: AsyncSession, mission_id: str) -> ExplorationMap | None:
        mission = await self._missions.get(session, mission_id)
        env = await self._environments.get(session, mission.environment_id) if mission else None
        if not mission or not env:
            return None
        traversed: set[tuple[int, int]] = set()
        for rover in await self._rovers.list_for_mission(session, mission_id):
            traversed |= set(map(tuple, rover.path_history)) | {(rover.x, rover.y)}
        levels = exploration_levels(env.grid, traversed, await self._samples.list_for_mission(session, mission_id))
        return ExplorationMap(
            mission_id=mission_id, width=env.grid.width, height=env.grid.height,
            levels=encode_levels(levels), legend=list(LEVELS), counts=level_counts(levels),
            science_coverage_pct=science_coverage_pct(env.grid, levels),
        )

    async def _compute(self, session: AsyncSession, mission: Mission) -> MissionMetrics:
        now = datetime.now(timezone.utc)
        rovers = await self._rovers.list_for_mission(session, mission.id)
        events = await self._telemetry.get_for_mission(session, mission.id, limit=_TELEMETRY_LIMIT)
        anomalies = await self._anomalies.get_for_mission(session, mission.id)
        samples = await self._samples.list_for_mission(session, mission.id)
        planned = {
            s.command.id
            for p in await self._plans.list_for_mission(session, mission.id)
            for s in p.steps
        }
        env = await self._environments.get(session, mission.environment_id)
        window_end = _aware(mission.completed_at) if mission.completed_at else now

        per_rover: list[RoverMetrics] = []
        visited_all: set[tuple[int, int]] = set()
        totals = {"consumed": 0.0, "rover_s": 0.0, "down_s": 0.0}
        for rover in rovers:
            rm, visited, rover_s = self._rover_metrics(
                rover, [e for e in events if e.rover_id == rover.id],
                [a for a in anomalies if a.rover_id == rover.id],
                sum(1 for s in samples if s.rover_id == rover.id), planned, now, window_end,
            )
            per_rover.append(rm)
            visited_all |= visited
            totals["consumed"] += rm.battery_consumed
            totals["rover_s"] += rover_s
            totals["down_s"] += rm.downtime_seconds

        per_charge = rovers[0].spec.max_battery if rovers else 1000.0
        executed = sum(r.executed_steps for r in per_rover)
        on_plan = sum(r.on_plan_steps for r in per_rover)
        dev = Deviations(
            detours=sum(r.deviations.detours for r in per_rover),
            hazard_reroutes=sum(r.deviations.hazard_reroutes for r in per_rover),
            replans=sum(r.deviations.replans for r in per_rover),
            recovery_moves=sum(r.deviations.recovery_moves for r in per_rover),
        )
        total_cells = env.grid.width * env.grid.height if env else 0
        charted = sum(c.revealed for row in env.grid.cells for c in row) if env else 0
        resolved = [a for a in anomalies if a.resolved_at]
        mttr = (
            round(sum((_aware(a.resolved_at) - _aware(a.detected_at)).total_seconds() for a in resolved) / len(resolved), 1)
            if resolved else None
        )
        return MissionMetrics(
            mission_id=mission.id, name=mission.name, status=mission.status.value, computed_at=now,
            has_activity=executed > 0,
            samples=len(samples),
            science_value=round(sum(s.science_value for s in samples), 1),
            battery_consumed=round(totals["consumed"], 1),
            science_return_rate=rate_per(len(samples), totals["consumed"], per_charge),
            executed_steps=executed, on_plan_steps=on_plan,
            plan_adherence_pct=pct(on_plan, executed), deviations=dev,
            rover_seconds=round(totals["rover_s"], 1), downtime_seconds=round(totals["down_s"], 1),
            uptime_pct=pct(totals["rover_s"] - totals["down_s"], totals["rover_s"]) if executed else None,
            cells_visited=len(visited_all), total_cells=total_cells,
            coverage_pct=pct(len(visited_all), total_cells) if rovers else None,
            charted_pct=pct(charted, total_cells),
            science_coverage_pct=science_coverage_pct(env.grid, exploration_levels(env.grid, visited_all, samples)) if env and rovers else None,
            objectives_pct=mission.progress_pct,
            anomalies=len(anomalies), mttr_seconds=mttr,
            rovers=per_rover,
        )

    @staticmethod
    def _rover_metrics(
        rover: Rover,
        events: list[TelemetryEvent],
        anomalies: list,
        samples: int,
        planned: set[str],
        now: datetime,
        window_end: datetime,
    ) -> tuple[RoverMetrics, set[tuple[int, int]], float]:
        readings = [e.battery for e in events if e.battery is not None]
        consumed = battery_consumed(rover.spec.max_battery, readings)

        commands = [e for e in events if e.payload.get("command_id")]
        on_plan = sum(1 for e in commands if e.payload["command_id"] in planned)

        def kind(e: TelemetryEvent) -> str:
            return str(e.payload.get("event_type", ""))

        dev = Deviations(
            detours=sum(1 for e in events if e.type == TelemetryType.OPPORTUNISTIC_SCIENCE),
            hazard_reroutes=sum(1 for e in events if kind(e) == "hazard.rerouted"),
            replans=sum(1 for e in events if kind(e) == "replan.triggered"),
            recovery_moves=sum(1 for e in events if kind(e) == "fps.rule_triggered" and e.payload.get("action") == "reverse"),
        )

        entries = [_aware(e.timestamp) for e in events if kind(e) == "fps.safe_mode_entered"]
        recoveries = [_aware(e.timestamp) for e in events if kind(e) in ("fps.safe_mode_exited", "rover.state_changed")]
        recoveries += [_aware(a.resolved_at) for a in anomalies if a.resolved_at]
        disabling = [
            (_aware(a.detected_at), _aware(a.resolved_at) if a.resolved_at else None)
            for a in anomalies if a.type in _DISABLING
        ]
        still_down = rover.state in _DOWN_STATES
        intervals = downtime_intervals(disabling, entries, recoveries, min(now, window_end), still_down)
        # Out of contact (contact watchdog): from rover.contact_lost to rover.contact_restored.
        intervals += paired_intervals(
            [_aware(e.timestamp) for e in events if kind(e) == "rover.contact_lost"],
            [_aware(e.timestamp) for e in events if kind(e) == "rover.contact_restored"],
            min(now, window_end),
        )
        # Operating span: first to last telemetry, stretched to cover any downtime still open.
        stamps = [_aware(e.timestamp) for e in events]
        if stamps:
            end = max([stamps[-1], *(i.end for i in intervals)])
            window = Interval(stamps[0], max(stamps[0], min(end, window_end) if still_down else end))
        else:
            window = Interval(_aware(rover.created_at), _aware(rover.created_at))
        rover_s = (window.end - window.start).total_seconds()
        down_s = covered_seconds(intervals, window)

        visited = set(map(tuple, rover.path_history)) | {(rover.x, rover.y)}
        rm = RoverMetrics(
            rover_id=rover.id, name=rover.name, state=rover.state.value,
            battery_consumed=consumed, samples=samples,
            science_return_rate=rate_per(samples, consumed, rover.spec.max_battery),
            executed_steps=len(commands), on_plan_steps=on_plan,
            plan_adherence_pct=pct(on_plan, len(commands)), deviations=dev,
            uptime_pct=pct(rover_s - down_s, rover_s) if commands else None,
            downtime_seconds=round(down_s, 1),
            cells_visited=len(visited),
        )
        return rm, visited, rover_s
