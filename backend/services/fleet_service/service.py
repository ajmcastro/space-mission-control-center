"""Multi-Mission Fleet View (V5) — one read-only snapshot of every active mission:
compact terrain maps with live rover positions, a cross-mission resource summary and a
roll-up of every pending anomaly, most severe first."""
from collections import Counter
from datetime import datetime, timezone
from typing import Protocol

from sqlalchemy.ext.asyncio import AsyncSession

from core.models.anomaly import AnomalyResolution, AnomalySeverity
from core.models.environment import Environment, TerrainType
from core.models.mission import MissionStatus
from core.models.rover import RoverState
from core.models.sample import SampleState
from core.repositories import (
    AnomalyRepository, EnvironmentRepository, MissionRepository, RoverRepository, SampleRepository,
)
from .schemas import FleetAlert, FleetMission, FleetObjective, FleetOverview, FleetRover, FleetSummary

TERRAIN_CODE: dict[TerrainType, str] = {
    TerrainType.FLAT: "F", TerrainType.ROCKY: "R", TerrainType.ICE: "I",
    TerrainType.CRATER: "C", TerrainType.GEYSER: "G", TerrainType.CREVASSE: "X",
}
DORMANT_GEYSER = "D"
TRAIL_CELLS = 12
_ATTENTION = {RoverState.SAFE_MODE, RoverState.STUCK, RoverState.COMM_LOST, RoverState.ERROR}
_SEVERITY_RANK = {AnomalySeverity.CRITICAL: 0, AnomalySeverity.HIGH: 1, AnomalySeverity.MEDIUM: 2, AnomalySeverity.LOW: 3}
_URGENT = {AnomalySeverity.CRITICAL, AnomalySeverity.HIGH}


class UplinkQueue(Protocol):
    def queue_for(self, mission_id: str) -> list: ...


def encode_terrain(env: Environment) -> list[str]:
    """Rows of one-letter terrain codes; lower case marks cells still under fog of war."""
    rows: list[str] = []
    for row in env.grid.cells:
        out = []
        for c in row:
            code = DORMANT_GEYSER if c.terrain == TerrainType.GEYSER and not c.geyser_active else TERRAIN_CODE[c.terrain]
            out.append(code if c.revealed else code.lower())
        rows.append("".join(out))
    return rows


class FleetService:
    def __init__(self) -> None:
        self._missions = MissionRepository()
        self._rovers = RoverRepository()
        self._environments = EnvironmentRepository()
        self._anomalies = AnomalyRepository()
        self._samples = SampleRepository()
        self._comm: UplinkQueue | None = None
        self._watchdog = None   # ContactWatchdog, for out-of-contact rovers

    def wire(self, comm: UplinkQueue, watchdog=None) -> None:  # type: ignore[no-untyped-def]
        self._comm = comm
        self._watchdog = watchdog

    def _contact(self, rover_id: str) -> tuple[bool, float | None]:
        status = self._watchdog.status_of(rover_id) if self._watchdog else None
        if status is None:
            return False, None
        return status.out_of_contact, status.seconds_silent if status.expected_to_transmit else None

    async def overview(self, session: AsyncSession) -> FleetOverview:
        missions = [m for m in await self._missions.list(session) if m.status == MissionStatus.ACTIVE]
        cards: list[FleetMission] = []
        alerts: list[FleetAlert] = []
        states: Counter[str] = Counter()
        batteries: list[float] = []
        samples = analysed = detours = queued = 0

        for m in missions:
            env = await self._environments.get(session, m.environment_id)
            rovers = await self._rovers.list_for_mission(session, m.id)
            pending = [a for a in await self._anomalies.get_for_mission(session, m.id)
                       if a.resolution == AnomalyResolution.PENDING]
            mission_samples = await self._samples.list_for_mission(session, m.id)
            names = {r.id: r.name for r in rovers}
            q = len([u for u in self._comm.queue_for(m.id) if not u.delivered]) if self._comm else 0

            states.update(r.state.value for r in rovers)
            batteries += [r.battery_pct for r in rovers]
            samples += len(mission_samples)
            analysed += sum(1 for s in mission_samples if s.state in (SampleState.ANALYSED, SampleState.ARCHIVED))
            detours += sum(r.opportunistic_detours for r in rovers)
            queued += q

            cards.append(FleetMission(
                mission_id=m.id, name=m.name, status=m.status.value, progress_pct=m.progress_pct,
                width=env.grid.width if env else 0, height=env.grid.height if env else 0,
                terrain=encode_terrain(env) if env else [], is_night=env.is_night if env else False,
                rovers=[
                    FleetRover(id=r.id, name=r.name, x=r.x, y=r.y, state=r.state.value,
                               battery_pct=r.battery_pct, sol=r.sol_state.sol,
                               trail=[tuple(p) for p in r.path_history[-TRAIL_CELLS:]],
                               out_of_contact=self._contact(r.id)[0], seconds_silent=self._contact(r.id)[1])
                    for r in rovers
                ],
                objectives=[FleetObjective(x=o.target_x, y=o.target_y, completed=o.completed) for o in m.objectives],
                pending_anomalies=len(pending),
                critical_anomalies=sum(1 for a in pending if a.severity in _URGENT),
                rovers_needing_attention=sum(1 for r in rovers if r.state in _ATTENTION or self._contact(r.id)[0]),
                queued_uplinks=q,
            ))
            alerts += [
                FleetAlert(anomaly_id=a.id, mission_id=m.id, mission_name=m.name, rover_id=a.rover_id,
                           rover_name=names.get(a.rover_id, "Unknown rover"), type=a.type.value,
                           severity=a.severity.value, description=a.description, x=a.x, y=a.y,
                           detected_at=a.detected_at)
                for a in pending
            ]

        alerts.sort(key=lambda a: (_SEVERITY_RANK[AnomalySeverity(a.severity)], -a.detected_at.timestamp()))
        cards.sort(key=lambda c: (-c.critical_anomalies, -c.rovers_needing_attention, c.name.lower()))
        summary = FleetSummary(
            active_missions=len(missions),
            active_rovers=sum(len(c.rovers) for c in cards),
            rovers_by_state=dict(states),
            rovers_needing_attention=sum(c.rovers_needing_attention for c in cards),
            rovers_out_of_contact=sum(1 for c in cards for r in c.rovers if r.out_of_contact),
            pending_anomalies=len(alerts),
            critical_anomalies=sum(1 for a in alerts if AnomalySeverity(a.severity) in _URGENT),
            samples_collected=samples, samples_analysed=analysed, opportunistic_detours=detours,
            science_events=samples + analysed + detours,
            queued_uplinks=queued,
            mean_battery_pct=round(sum(batteries) / len(batteries), 1) if batteries else None,
        )
        return FleetOverview(generated_at=datetime.now(timezone.utc), summary=summary, missions=cards, alerts=alerts)
