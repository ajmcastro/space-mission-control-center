"""Mission Replay & What-If Analysis (V5).

Checkpoints are full snapshots of a mission — environment (terrain, fog, geysers),
rovers (position, battery, sol, instruments, budgets), objective progress, the sample
registry and the shared hazard map. They are captured from bus events (a plan starting,
a sol ending, the mission completing) or on demand by ground.

Branching clones a checkpoint into a new, linked mission ("what if Rover 2 had been
planned differently from here?"), re-plans it with a chosen strategy and budget, and runs
it like any other mission. `compare` puts two missions — usually a mission and one of its
branches — side by side with KPI deltas and both final maps. The simulation is
stochastic (anomalies, terrain events), so a branch shows one possible outcome.
"""
import asyncio
from collections import deque
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from core.config import settings
from core.events import EventBus, EventType, MissionEvent
from core.models.checkpoint import Checkpoint, CheckpointReason
from core.models.environment import Environment
from core.models.hazard import HazardMark
from core.models.mission import Mission, MissionStatus, Objective
from core.models.plan import PlannerType
from core.models.rover import Rover, RoverState
from core.models.sample import Sample
from core.repositories import (
    CheckpointRepository, EnvironmentRepository, HazardRepository, MissionRepository,
    PlanRepository, RoverRepository, SampleRepository,
)
from services.fleet_service.schemas import FleetMission, FleetObjective, FleetRover
from services.fleet_service.service import encode_terrain
from services.planning_service.schemas import MultiAgentPlanRequest, PlanRequest
from .schemas import (
    BranchInfo, BranchRequest, BranchResult, CheckpointSummary, CompareResult, CompareSide, KpiDelta,
)

log = structlog.get_logger(__name__)

_TRANSIENT = {RoverState.MOVING, RoverState.SAMPLING, RoverState.ANALYSING, RoverState.CHARGING}
_DEDUPE_SECONDS = 2.0

# (key, label, unit, higher_is_better) — None means the direction has no meaning.
_KPIS: list[tuple[str, str, str, bool | None]] = [
    ("objectives_pct", "Objectives done", "%", True),
    ("samples", "Samples", "", True),
    ("science_return_rate", "Science return", "/charge", True),
    ("plan_adherence_pct", "Plan adherence", "%", None),
    ("uptime_pct", "Uptime", "%", True),
    ("coverage_pct", "Coverage", "%", True),
    ("science_coverage_pct", "Science coverage", "%", True),
    ("battery_consumed", "Battery used", "", False),
    ("executed_steps", "Commands executed", "", None),
    ("anomalies", "Anomalies", "", False),
]


def summarize(cp: Checkpoint) -> CheckpointSummary:
    return CheckpointSummary(id=cp.id, mission_id=cp.mission_id, reason=cp.reason.value, label=cp.label,
                             created_at=cp.created_at, summary=cp.summary)


class ReplayService:
    def __init__(self, event_bus: EventBus, session_factory: async_sessionmaker) -> None:
        self._bus = event_bus
        self._session_factory = session_factory
        self._checkpoints = CheckpointRepository()
        self._missions = MissionRepository()
        self._environments = EnvironmentRepository()
        self._rovers = RoverRepository()
        self._samples = SampleRepository()
        self._hazards = HazardRepository()
        self._plans = PlanRepository()
        self._planning = None
        self._simulation = None
        self._metrics = None
        self._listeners: list[asyncio.Task] = []
        self._inflight: set[asyncio.Task] = set()
        self._recent: deque[tuple[str, str, datetime]] = deque(maxlen=256)

    def wire(self, planning, simulation, metrics) -> None:  # type: ignore[no-untyped-def]
        self._planning, self._simulation, self._metrics = planning, simulation, metrics

    # ── Capture ─────────────────────────────────────────────────────────

    async def capture(
        self, session: AsyncSession, mission_id: str, reason: CheckpointReason, label: str = ""
    ) -> Checkpoint | None:
        mission = await self._missions.get(session, mission_id)
        env = await self._environments.get(session, mission.environment_id) if mission else None
        if not mission or not env:
            return None
        rovers = await self._rovers.list_for_mission(session, mission_id)
        samples = await self._samples.list_for_mission(session, mission_id)
        marks = await self._hazards.list_for_mission(session, mission_id)
        cp = Checkpoint(
            mission_id=mission_id, reason=reason, label=label or self._default_label(reason),
            summary={
                "objectives_done": sum(o.completed for o in mission.objectives),
                "objectives_total": len(mission.objectives),
                "progress_pct": mission.progress_pct,
                "samples": len(samples),
                "hazard_marks": len(marks),
                "rovers": [
                    {"name": r.name, "x": r.x, "y": r.y, "state": r.state.value,
                     "battery_pct": r.battery_pct, "sol": r.sol_state.sol}
                    for r in rovers
                ],
            },
            state={
                "mission": mission.model_dump(mode="json"),
                "environment": env.model_dump(mode="json"),
                "rovers": [r.model_dump(mode="json") for r in rovers],
                "samples": [s.model_dump(mode="json") for s in samples],
                "hazards": [m.model_dump(mode="json") for m in marks],
            },
        )
        await self._checkpoints.add(session, cp)
        await session.commit()
        await self._bus.publish(MissionEvent(
            type=EventType.CHECKPOINT_SAVED, stream=settings.mission_stream, mission_id=mission_id,
            payload={"checkpoint_id": cp.id, "reason": reason.value, "label": cp.label},
        ))
        log.info("checkpoint_saved", mission_id=mission_id, reason=reason.value, label=cp.label)
        return cp

    @staticmethod
    def _default_label(reason: CheckpointReason) -> str:
        return {
            CheckpointReason.PLAN_STARTED: "Plan execution started",
            CheckpointReason.SOL_ENDED: "Sol ended",
            CheckpointReason.MISSION_COMPLETED: "Mission completed",
            CheckpointReason.MANUAL: "Saved by ground",
        }[reason]

    async def list_checkpoints(self, session: AsyncSession, mission_id: str) -> list[CheckpointSummary]:
        return [summarize(c) for c in await self._checkpoints.list_for_mission(session, mission_id)]

    # ── Bus listener ────────────────────────────────────────────────────

    def start(self) -> None:
        self._listeners = [
            asyncio.create_task(self._listen(settings.mission_stream), name="replay-mission-listener"),
            asyncio.create_task(self._listen(settings.telemetry_stream), name="replay-telemetry-listener"),
        ]

    async def shutdown(self) -> None:
        for t in self._listeners:
            t.cancel()
        await asyncio.gather(*self._listeners, return_exceptions=True)
        if self._inflight:
            await asyncio.gather(*self._inflight, return_exceptions=True)

    async def _listen(self, stream: str) -> None:
        async for event in self._bus.subscribe(stream, group="replay", consumer="replay"):
            trigger = self._trigger(event)
            if trigger is None or not event.mission_id:
                continue
            reason, label = trigger
            now = datetime.now(timezone.utc)
            # Several rovers starting at once would otherwise save near-identical snapshots.
            if any(m == event.mission_id and r == reason.value and now - at < timedelta(seconds=_DEDUPE_SECONDS)
                   for m, r, at in self._recent):
                continue
            self._recent.append((event.mission_id, reason.value, now))
            task = asyncio.create_task(self._capture_detached(event.mission_id, reason, label))
            self._inflight.add(task)
            task.add_done_callback(self._inflight.discard)
            await asyncio.shield(task)

    @staticmethod
    def _trigger(event: MissionEvent) -> tuple[CheckpointReason, str] | None:
        if event.type == EventType.PLAN_EXECUTION_STARTED:
            return CheckpointReason.PLAN_STARTED, "Plan execution started"
        if event.type == EventType.SOL_ENDED:
            p = event.payload
            return CheckpointReason.SOL_ENDED, f"{p.get('rover_name', 'Rover')} ended sol {p.get('sol', '?')}"
        if event.type == EventType.MISSION_COMPLETED:
            return CheckpointReason.MISSION_COMPLETED, "Mission completed"
        return None

    async def _capture_detached(self, mission_id: str, reason: CheckpointReason, label: str) -> None:
        try:
            async with self._session_factory() as session:
                await self.capture(session, mission_id, reason, label)
        except Exception as exc:
            log.warning("checkpoint_capture_failed", mission_id=mission_id, error=str(exc))

    # ── Branch ──────────────────────────────────────────────────────────

    async def branch(self, session: AsyncSession, checkpoint_id: str, req: BranchRequest) -> BranchResult | None:
        cp = await self._checkpoints.get(session, checkpoint_id)
        if not cp or not cp.state:
            return None
        source = Mission.model_validate(cp.state["mission"])
        existing = await self.list_branches(session, source.id)

        env_id = str(uuid4())
        env = Environment.model_validate({**cp.state["environment"], "id": env_id})
        await self._environments.save(session, env)

        mission_id = str(uuid4())
        rover_ids = {r["id"]: str(uuid4()) for r in cp.state["rovers"]}
        now = datetime.now(timezone.utc)
        mission = Mission(
            id=mission_id,
            name=req.name or f"{source.name} · what-if {len(existing) + 1}",
            description=f"What-if branch of {source.name} from “{cp.label}” ({req.strategy.replace('_', ' ')})",
            status=MissionStatus.ACTIVE, environment_id=env_id, rover_ids=list(rover_ids.values()),
            objectives=[Objective.model_validate({**o, "id": str(uuid4())}) for o in cp.state["mission"]["objectives"]],
            created_at=now, started_at=now, branch_of=source.id, branch_checkpoint_id=cp.id,
        )
        await self._missions.save(session, mission)

        rovers: list[Rover] = []
        for data in cp.state["rovers"]:
            rover = Rover.model_validate({**data, "id": rover_ids[data["id"]], "mission_id": mission_id})
            if rover.state in _TRANSIENT:
                rover.state = RoverState.IDLE
            if req.deviation_budget is not None:
                rover.deviation_budget = req.deviation_budget
            if req.max_steps_per_sol is not None:
                rover.budget.max_steps_per_sol = req.max_steps_per_sol
            if req.battery_reserve_pct is not None:
                rover.budget.battery_reserve_pct = req.battery_reserve_pct
            await self._rovers.save(session, rover)
            rovers.append(rover)
        for data in cp.state["samples"]:
            await self._samples.save(session, Sample.model_validate({
                **data, "id": str(uuid4()), "mission_id": mission_id,
                "rover_id": rover_ids.get(data["rover_id"], data["rover_id"]),
            }))
        for data in cp.state["hazards"]:
            await self._hazards.add(session, HazardMark.model_validate({
                **data, "id": str(uuid4()), "mission_id": mission_id,
                "rover_id": rover_ids.get(data["rover_id"], data["rover_id"]),
            }))
        await session.commit()

        await self._bus.publish(MissionEvent(
            type=EventType.MISSION_BRANCHED, stream=settings.mission_stream, mission_id=source.id,
            payload={"branch_id": mission_id, "branch_name": mission.name, "checkpoint_id": cp.id,
                     "checkpoint_label": cp.label, "strategy": req.strategy},
        ))
        plan_ids = await self._plan_and_run(session, mission, rovers, req) if req.auto_run else []
        log.info("mission_branched", source=source.id, branch=mission_id, strategy=req.strategy, plans=len(plan_ids))
        return BranchResult(mission=mission, checkpoint_id=cp.id, strategy=req.strategy,
                            plan_ids=plan_ids, started=bool(plan_ids))

    async def _plan_and_run(
        self, session: AsyncSession, mission: Mission, rovers: list[Rover], req: BranchRequest
    ) -> list[str]:
        ready = [r for r in rovers if r.is_operational]
        if not ready or all(o.completed for o in mission.objectives):
            return []
        if req.strategy in ("multi_agent", "multi_agent_science"):
            plans = await self._planning.create_multi_agent_plan(session, MultiAgentPlanRequest(
                mission_id=mission.id, rover_ids=[r.id for r in ready],
                optimize_science=req.strategy == "multi_agent_science",
            )) or []
        else:
            planner = PlannerType.RL if req.strategy == "rl" else PlannerType.ASTAR
            plans = [p for r in ready if (p := await self._planning.create_plan(session, PlanRequest(
                mission_id=mission.id, rover_id=r.id, start_x=r.x, start_y=r.y, planner=planner,
            )))]
        started: list[str] = []
        for p in plans:
            if p.steps:
                await self._simulation.run_plan(mission.id, p.id)
                started.append(p.id)
        return started

    async def list_branches(self, session: AsyncSession, mission_id: str) -> list[BranchInfo]:
        branches = [m for m in await self._missions.list(session) if m.branch_of == mission_id]
        labels = {c.id: c.label for c in await self._checkpoints.list_for_mission(session, mission_id)}
        return sorted((
            BranchInfo(mission_id=m.id, name=m.name, status=m.status.value, created_at=m.created_at,
                       checkpoint_id=m.branch_checkpoint_id, checkpoint_label=labels.get(m.branch_checkpoint_id or ""),
                       progress_pct=m.progress_pct)
            for m in branches
        ), key=lambda b: b.created_at)

    # ── Compare ─────────────────────────────────────────────────────────

    async def compare(self, session: AsyncSession, a_id: str, b_id: str) -> CompareResult | None:
        a = await self._side(session, a_id)
        b = await self._side(session, b_id)
        if not a or not b:
            return None
        kpis: list[KpiDelta] = []
        for key, label, unit, higher in _KPIS:
            va = a.metrics.objectives_pct if key == "objectives_pct" else getattr(a.metrics, key)
            vb = b.metrics.objectives_pct if key == "objectives_pct" else getattr(b.metrics, key)
            delta = round(vb - va, 2) if va is not None and vb is not None else None
            better = None
            if higher is not None and delta is not None:
                better = "same" if delta == 0 else ("b" if (delta > 0) == higher else "a")
            kpis.append(KpiDelta(key=key, label=label, a=va, b=vb, delta=delta, better=better, unit=unit))
        diverged = None
        if b.branch_of == a.mission_id:
            mission_b = await self._missions.get(session, b_id)
            cp = await self._checkpoints.get(session, mission_b.branch_checkpoint_id) if mission_b and mission_b.branch_checkpoint_id else None
            diverged = summarize(cp) if cp else None
        return CompareResult(a=a, b=b, kpis=kpis, diverged_at=diverged)

    async def _side(self, session: AsyncSession, mission_id: str) -> CompareSide | None:
        mission = await self._missions.get(session, mission_id)
        if not mission:
            return None
        env = await self._environments.get(session, mission.environment_id)
        rovers = await self._rovers.list_for_mission(session, mission_id)
        metrics = await self._metrics.for_mission(session, mission_id)
        fleet_map = FleetMission(
            mission_id=mission.id, name=mission.name, status=mission.status.value, progress_pct=mission.progress_pct,
            width=env.grid.width if env else 0, height=env.grid.height if env else 0,
            terrain=encode_terrain(env) if env else [], is_night=False,
            rovers=[FleetRover(id=r.id, name=r.name, x=r.x, y=r.y, state=r.state.value, battery_pct=r.battery_pct,
                               sol=r.sol_state.sol, trail=[tuple(p) for p in r.path_history]) for r in rovers],
            objectives=[FleetObjective(x=o.target_x, y=o.target_y, completed=o.completed) for o in mission.objectives],
            pending_anomalies=0, critical_anomalies=0, rovers_needing_attention=0, queued_uplinks=0,
        )
        return CompareSide(
            mission_id=mission.id, name=mission.name, status=mission.status.value, branch_of=mission.branch_of,
            objectives_done=sum(o.completed for o in mission.objectives), objectives_total=len(mission.objectives),
            metrics=metrics, map=fleet_map,
        )
