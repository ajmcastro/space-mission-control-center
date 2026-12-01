"""Contact watchdog (V7): ground notices when a rover that should be transmitting goes quiet.

This is ground-side silence detection, distinct from the onboard `comm_loss` anomaly. The
watchdog listens on the bus for onboard events and remembers when it last heard from each
rover. Once a second it looks at the rovers of active missions that are expected to be
transmitting (a plan loop is driving them, or they are left moving or sampling) and flags one
as out of contact when nothing has arrived for `WATCHDOG_TIMEOUT_SECONDS`. It then publishes
`rover.contact_lost` and sends a `contact_recovery` uplink through the comm gate. Whatever the
rover sends next, or the rover leaving those states, publishes `rover.contact_restored`.

A rover the watchdog has not heard from since startup is judged by its newest stored
telemetry, so a plan loop killed by a server restart (rover left "moving") is still caught.
"""
import asyncio
from dataclasses import dataclass
from datetime import datetime, timezone

import structlog
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from core.config import settings
from core.events import EventBus, EventType, MissionEvent
from core.models.comm import UplinkKind
from core.models.mission import MissionStatus
from core.models.rover import Rover, RoverState
from core.models.telemetry import TelemetryType
from core.repositories import MissionRepository, RoverRepository, TelemetryRepository

log = structlog.get_logger(__name__)

POLL_SECONDS = 1.0

# Events a rover itself produces. Ground-originated events (uplink deliveries, hazard-map
# clears, ground recoveries) must not count as hearing from the rover.
_ONBOARD = {
    EventType.TELEMETRY_EMITTED, EventType.ROVER_MOVED, EventType.SAMPLE_COLLECTED,
    EventType.ANOMALY_DETECTED, EventType.FPS_RULE_TRIGGERED, EventType.SAFE_MODE_ENTERED,
    EventType.REPLAN_TRIGGERED, EventType.OPPORTUNISTIC_SCIENCE, EventType.HAZARD_REROUTED,
    EventType.INSTRUMENT_STATUS_CHANGED, EventType.SAMPLE_ANALYSIS_STARTED, EventType.SAMPLE_ANALYSED,
    EventType.SOL_ENDED, EventType.SOL_STARTED, EventType.ACTIVITY_DEFERRED, EventType.ACTIVITY_REFUSED,
    EventType.AEGIS_TARGET_SELECTED, EventType.AEGIS_TARGET_PROPOSED,
}
# Stored telemetry types written from onboard events (for the startup fallback).
_ONBOARD_TELEMETRY = [t.value for t in (
    TelemetryType.POSITION, TelemetryType.SAMPLE_COLLECTED, TelemetryType.HEARTBEAT, TelemetryType.COMMAND_ACK,
    TelemetryType.ANOMALY_DETECTED, TelemetryType.OPPORTUNISTIC_SCIENCE, TelemetryType.SOL_EVENT,
)]
# States in which a rover is not expected to transmit, even while a plan loop holds it.
_QUIET = {RoverState.CHARGING, RoverState.ANALYSING, RoverState.SAFE_MODE, RoverState.ERROR}


class ContactStatus(BaseModel):
    rover_id: str
    mission_id: str
    last_heard_at: datetime | None
    seconds_silent: float | None
    expected_to_transmit: bool
    out_of_contact: bool
    lost_at: datetime | None = None
    recovery_uplink_id: str | None = None


@dataclass
class _Lost:
    at: datetime
    uplink_id: str | None


def _aware(t: datetime | None) -> datetime | None:
    if t is None:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


class ContactWatchdog:
    def __init__(self, bus: EventBus, session_factory: async_sessionmaker) -> None:
        self._bus = bus
        self._session_factory = session_factory
        self._heard: dict[str, datetime] = {}       # rover_id → last onboard event
        self._expected_since: dict[str, datetime] = {}  # rover_id → when it started being expected to transmit
        self._lost: dict[str, _Lost] = {}
        self._status: dict[str, ContactStatus] = {}  # rover_id → last evaluation, for the API
        self._tasks: list[asyncio.Task] = []
        self._simulation = None
        self._comm = None
        self._missions = MissionRepository()
        self._rovers = RoverRepository()
        self._telemetry = TelemetryRepository()

    def wire(self, simulation_service, comm_service) -> None:  # type: ignore[no-untyped-def]
        self._simulation = simulation_service
        self._comm = comm_service

    def start(self) -> None:
        streams = (settings.telemetry_stream, settings.anomaly_stream, settings.mission_stream)
        self._tasks = [asyncio.create_task(self._listen(s), name=f"watchdog-{s}") for s in streams]
        self._tasks.append(asyncio.create_task(self._poll(), name="watchdog-poll"))

    async def shutdown(self) -> None:
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

    async def stop_polling(self) -> None:
        """Stop the once-a-second check and keep the bus listeners. Tests that drive
        `check_once(now=...)` themselves call this so a real-clock pass cannot run between
        their steps; `shutdown` still cancels and awaits everything."""
        for task in [t for t in self._tasks if t.get_name() == "watchdog-poll"]:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    async def _listen(self, stream: str) -> None:
        async for event in self._bus.subscribe(stream, group="watchdog", consumer="watchdog"):
            if event.type in _ONBOARD and event.rover_id:
                await self.heard(event.rover_id, event.mission_id, _aware(event.timestamp) or datetime.now(timezone.utc))

    async def heard(self, rover_id: str, mission_id: str | None, at: datetime) -> None:
        prev = self._heard.get(rover_id)
        if prev is None or at > prev:
            self._heard[rover_id] = at
        if rover_id in self._lost and mission_id:
            await self._restore(rover_id, mission_id, "telemetry received")

    async def _poll(self) -> None:
        while True:
            try:
                await self.check_once()
            except Exception:
                log.exception("watchdog_check_failed")
            await asyncio.sleep(POLL_SECONDS)

    def _expected(self, rover: Rover) -> bool:
        if rover.state in _QUIET:
            return False
        # A driving rover reports "idle" between steps, so the plan loop counts first.
        executing = self._simulation is not None and self._simulation.is_executing(rover.id)
        return executing or rover.state in (RoverState.MOVING, RoverState.SAMPLING)

    async def check_once(self, now: datetime | None = None) -> None:
        now = now or datetime.now(timezone.utc)
        async with self._session_factory() as session:
            active = [m for m in await self._missions.list(session) if m.status == MissionStatus.ACTIVE]
            seen: set[str] = set()
            for mission in active:
                for rover in await self._rovers.list_for_mission(session, mission.id):
                    seen.add(rover.id)
                    await self._evaluate(session, mission.id, rover, now)
        for rover_id in [r for r in self._status if r not in seen]:
            status = self._status.pop(rover_id)
            self._expected_since.pop(rover_id, None)
            if rover_id in self._lost:
                await self._restore(rover_id, status.mission_id, "mission no longer active")

    async def _evaluate(self, session: AsyncSession, mission_id: str, rover: Rover, now: datetime) -> None:
        last = self._heard.get(rover.id)
        if last is None:
            last = _aware(await self._telemetry.latest_at(session, rover.id, _ONBOARD_TELEMETRY)) or _aware(rover.created_at)
            if last is not None:
                self._heard[rover.id] = last
        heard_at = last                          # what the rover last actually sent
        expected = self._expected(rover)
        if expected:
            since = self._expected_since.setdefault(rover.id, now)
            # Silence counts from when it became expected to transmit: a plan that has just
            # started gets the full timeout before its first telemetry.
            last = max(last, since) if last else since
        else:
            self._expected_since.pop(rover.id, None)
        silent = (now - last).total_seconds() if last else None
        if rover.id in self._lost and not expected:
            await self._restore(rover.id, mission_id, f"rover is {rover.state.value}")
        elif expected and silent is not None and silent > settings.watchdog_timeout_seconds and rover.id not in self._lost:
            await self._mark_lost(session, mission_id, rover, heard_at, silent, now)
        lost = self._lost.get(rover.id)
        self._status[rover.id] = ContactStatus(
            rover_id=rover.id, mission_id=mission_id, last_heard_at=heard_at,
            seconds_silent=round(silent, 1) if silent is not None else None,
            expected_to_transmit=expected, out_of_contact=lost is not None,
            lost_at=lost.at if lost else None, recovery_uplink_id=lost.uplink_id if lost else None,
        )

    async def _mark_lost(self, session: AsyncSession, mission_id: str, rover: Rover,
                         last: datetime | None, silent: float, now: datetime) -> None:
        self._lost[rover.id] = _Lost(at=now, uplink_id=None)
        log.warning("rover_contact_lost", rover=rover.name, seconds_silent=round(silent, 1))
        await self._bus.publish(MissionEvent(
            type=EventType.ROVER_CONTACT_LOST,
            stream=settings.mission_stream,
            mission_id=mission_id,
            rover_id=rover.id,
            payload={"last_heard_at": last.isoformat() if last else None, "seconds_silent": round(silent, 1),
                     "state": rover.state.value, "rover_name": rover.name},
        ))
        if self._comm is not None:
            result = await self._comm.gate(session, mission_id, rover.id, UplinkKind.CONTACT_RECOVERY, {})
            await session.commit()
            if not result.delivered and result.uplink is not None:
                self._lost[rover.id].uplink_id = result.uplink.id

    async def _restore(self, rover_id: str, mission_id: str, reason: str) -> None:
        lost = self._lost.pop(rover_id, None)
        if lost is None:
            return
        if lost.uplink_id and self._comm is not None:
            self._comm.cancel(mission_id, lost.uplink_id)   # no longer needed
        seconds = round((datetime.now(timezone.utc) - lost.at).total_seconds(), 1)
        log.info("rover_contact_restored", rover_id=rover_id, reason=reason, seconds_out=seconds)
        await self._bus.publish(MissionEvent(
            type=EventType.ROVER_CONTACT_RESTORED,
            stream=settings.mission_stream,
            mission_id=mission_id,
            rover_id=rover_id,
            payload={"reason": reason, "seconds_out_of_contact": seconds},
        ))

    def status_for(self, mission_id: str) -> list[ContactStatus]:
        return [s for s in self._status.values() if s.mission_id == mission_id]

    def status_of(self, rover_id: str) -> ContactStatus | None:
        return self._status.get(rover_id)
