"""Sample Chain of Custody (V5) — registry, onboard analysis and archiving.

Analysis is a ground command (uplink-gated) that runs on the rover's spectrometer
(refused while it is offline; results from a degraded one are marked provisional):
it waits until the rover is parked (no plan executing), holds the rover so no new
plan starts mid-analysis, draws `SAMPLE_ANALYSIS_COST` battery, and publishes
`SAMPLE_ANALYSED` after `SAMPLE_ANALYSIS_SECONDS`. Archiving is a ground-side
curation step and is not gated.
"""
import asyncio
import random
from collections import Counter
from typing import Protocol

import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from core.config import settings
from core.events import EventBus, EventType, MissionEvent
from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
from core.models.instrument import InstrumentKind, InstrumentStatus
from core.models.rover import Rover, RoverState
from core.models.sample import CustodyEntry, Sample, SampleState
from core.repositories import AnomalyRepository, RoverRepository, SampleRepository
from services.simulation_service.instruments import (
    StatusChange, fault_probability, wear_for_analysis, wear_for_anomaly,
)
from services.simulation_service.scheduling import needs_rest_for, unaffordable_reason
from .analysis import analyse

log = structlog.get_logger(__name__)

_DRIVING_STATES = {RoverState.MOVING, RoverState.SAMPLING, RoverState.ANALYSING}
_DISABLED_STATES = {RoverState.SAFE_MODE, RoverState.ERROR, RoverState.COMM_LOST, RoverState.STUCK}


class RoverCoordinator(Protocol):
    def is_executing(self, rover_id: str) -> bool: ...
    def hold_rover(self, rover_id: str) -> None: ...
    def release_rover(self, rover_id: str) -> None: ...
    async def rest_before(self, session: AsyncSession, rover: Rover, cost: float) -> bool: ...


class SampleService:
    def __init__(self, event_bus: EventBus, session_factory: async_sessionmaker) -> None:
        self._bus = event_bus
        self._session_factory = session_factory
        self._samples = SampleRepository()
        self._rovers = RoverRepository()
        self._anomalies = AnomalyRepository()
        self._coordinator: RoverCoordinator | None = None
        self._tasks: dict[str, asyncio.Task] = {}   # sample_id -> analysis task
        self._analysing_rovers: set[str] = set()

    def wire(self, coordinator: RoverCoordinator) -> None:
        self._coordinator = coordinator

    async def list_for_mission(self, session: AsyncSession, mission_id: str) -> list[Sample]:
        return await self._samples.list_for_mission(session, mission_id)

    async def get(self, session: AsyncSession, sample_id: str) -> Sample | None:
        return await self._samples.get(session, sample_id)

    def is_pending(self, sample_id: str) -> bool:
        task = self._tasks.get(sample_id)
        return task is not None and not task.done()

    async def validate_analysis(self, session: AsyncSession, sample_id: str) -> str | None:
        """Return why the sample cannot be analysed now, or None if it can."""
        sample = await self._samples.get(session, sample_id)
        if not sample:
            return "Sample not found"
        if sample.state != SampleState.COLLECTED:
            return f"Sample is already {sample.state.value}"
        if self.is_pending(sample_id):
            return "Analysis already requested"
        rover = await self._rovers.get(session, sample.rover_id)
        if not rover:
            return "The rover holding this sample no longer exists"
        if rover.state in _DISABLED_STATES:
            return f"Rover is {rover.state.value.replace('_', ' ')}; recover it first"
        if reason := unaffordable_reason(rover, settings.sample_analysis_cost, "An analysis"):
            return reason
        spectrometer = rover.instrument(InstrumentKind.SPECTROMETER)
        if spectrometer.status == InstrumentStatus.OFFLINE:
            return f"Spectrometer is offline ({spectrometer.health:.0f} %); recalibrate it first"
        return None

    async def request_analysis(self, session: AsyncSession, sample_id: str) -> Sample | None:
        """Accept an analysis command onboard; it starts as soon as the rover is parked."""
        reason = await self.validate_analysis(session, sample_id)
        if reason:
            log.info("sample_analysis_refused", sample_id=sample_id, reason=reason)
            return None
        sample = await self._samples.get(session, sample_id)
        assert sample is not None
        sample.custody.append(CustodyEntry(
            state=SampleState.COLLECTED, actor="ground",
            note="Analysis commanded; starts once the rover is parked",
        ))
        await self._samples.save(session, sample)
        await session.commit()
        task = asyncio.create_task(self._run_analysis(sample_id), name=f"analyse-{sample.code}")
        self._tasks[sample_id] = task
        task.add_done_callback(lambda _t: self._tasks.pop(sample_id, None))
        return sample

    async def archive(self, session: AsyncSession, sample_id: str, note: str = "") -> Sample:
        sample = await self._samples.get(session, sample_id)
        if not sample:
            raise LookupError("Sample not found")
        sample.transition(SampleState.ARCHIVED, actor="ground", note=note or "Catalogued by the science team")
        await self._samples.save(session, sample)
        await session.commit()
        await self._bus.publish(MissionEvent(
            type=EventType.SAMPLE_ARCHIVED,
            stream=settings.telemetry_stream,
            mission_id=sample.mission_id,
            rover_id=sample.rover_id,
            payload={"sample_id": sample.id, "code": sample.code, "note": note},
        ))
        return sample

    async def summary(self, session: AsyncSession, mission_id: str) -> dict:
        samples = await self._samples.list_for_mission(session, mission_id)
        analysed = [s for s in samples if s.analysis]
        flags: Counter[str] = Counter(f for s in analysed for f in s.analysis.flags)  # type: ignore[union-attr]
        top = sorted(analysed, key=lambda s: s.analysis.significance, reverse=True)[:3]  # type: ignore[union-attr]
        return {
            "mission_id": mission_id,
            "total": len(samples),
            "analysis_cost": settings.sample_analysis_cost,
            "analysis_seconds": settings.sample_analysis_seconds,
            "by_state": {st.value: sum(1 for s in samples if s.state == st) for st in SampleState},
            "by_terrain": dict(Counter(s.terrain.value for s in samples)),
            "by_rover": dict(Counter(s.rover_name for s in samples)),
            "mean_significance": round(
                sum(s.analysis.significance for s in analysed) / len(analysed), 2  # type: ignore[union-attr]
            ) if analysed else None,
            "flags": dict(flags.most_common()),
            "top": [
                {"id": s.id, "code": s.code, "significance": s.analysis.significance,  # type: ignore[union-attr]
                 "summary": s.analysis.summary}  # type: ignore[union-attr]
                for s in top
            ],
        }

    async def shutdown(self) -> None:
        tasks = [t for t in self._tasks.values() if not t.done()]
        for t in tasks:
            t.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    # ── Analysis lifecycle ──────────────────────────────────────────────────

    async def _rover_parked(self, rover_id: str) -> bool:
        assert self._coordinator is not None
        if self._coordinator.is_executing(rover_id):
            return False
        async with self._session_factory() as session:
            rover = await self._rovers.get(session, rover_id)
        return rover is not None and rover.state not in _DRIVING_STATES | _DISABLED_STATES

    async def _run_analysis(self, sample_id: str) -> None:
        assert self._coordinator is not None
        async with self._session_factory() as session:
            sample = await self._samples.get(session, sample_id)
        if not sample:
            return
        rover_id = sample.rover_id

        # One instrument run per rover at a time: claim the rover in the same step as the
        # final check (no await in between) so two queued analyses cannot both start.
        while not (await self._rover_parked(rover_id) and rover_id not in self._analysing_rovers):
            await asyncio.sleep(0.5)
        self._analysing_rovers.add(rover_id)

        self._coordinator.hold_rover(rover_id)
        try:
            await self._rest_if_needed(rover_id)
            started = await asyncio.shield(self._begin(sample_id))
            if not started:
                return
            try:
                await asyncio.sleep(settings.sample_analysis_seconds)
            finally:
                # Results are deterministic, so a cancelled run (shutdown) still completes
                # its write rather than leaving the sample stuck in `analysing`.
                await asyncio.shield(self._complete(sample_id))
        finally:
            self._coordinator.release_rover(rover_id)
            self._analysing_rovers.discard(rover_id)

    async def _rest_if_needed(self, rover_id: str) -> None:
        """An analysis never takes the battery below the reserve: the parked, held rover
        rests first, as it does before plan activities. `_begin` re-checks afterwards."""
        assert self._coordinator is not None
        async with self._session_factory() as session:
            rover = await self._rovers.get(session, rover_id)
            if rover and needs_rest_for(rover, settings.sample_analysis_cost):
                await self._coordinator.rest_before(session, rover, settings.sample_analysis_cost)

    async def _begin(self, sample_id: str) -> bool:
        async with self._session_factory() as session:
            sample = await self._samples.get(session, sample_id)
            rover = await self._rovers.get(session, sample.rover_id) if sample else None
            if not sample or not rover or sample.state != SampleState.COLLECTED:
                return False
            if needs_rest_for(rover, settings.sample_analysis_cost):
                sample.custody.append(CustodyEntry(
                    state=SampleState.COLLECTED, actor=rover.name,
                    note="Analysis aborted onboard: battery still below the reserve after resting",
                ))
                await self._samples.save(session, sample)
                await session.commit()
                return False
            rover.battery -= settings.sample_analysis_cost
            rover.state = RoverState.ANALYSING
            sample.transition(SampleState.ANALYSING, actor=rover.name, note="Instrument suite running")
            await self._rovers.save(session, rover)
            await self._samples.save(session, sample)
            await session.commit()
            await self._bus.publish(MissionEvent(
                type=EventType.SAMPLE_ANALYSIS_STARTED,
                stream=settings.telemetry_stream,
                mission_id=sample.mission_id,
                rover_id=rover.id,
                payload={"sample_id": sample.id, "code": sample.code,
                         "battery_cost": settings.sample_analysis_cost},
            ))
            log.info("sample_analysis_started", code=sample.code, rover=rover.name)
            return True

    async def _spectrometer_effects(self, session: AsyncSession, sample: Sample, rover: Rover) -> Anomaly | None:
        """Record spectrometer health on the result, roll for a sensor fault, then apply wear."""
        assert sample.analysis is not None
        spectrometer = rover.instrument(InstrumentKind.SPECTROMETER)
        sample.analysis.spectrometer_health = spectrometer.health
        fault: Anomaly | None = None
        if random.random() < fault_probability(spectrometer):
            fault = Anomaly(
                type=AnomalyType.SENSOR_FAULT, severity=AnomalySeverity.MEDIUM,
                mission_id=sample.mission_id, rover_id=rover.id, x=rover.x, y=rover.y,
                description=f"Spectrometer calibration drift during {sample.code} "
                            f"(health {spectrometer.health:.0f} %): readings unreliable",
                instrument=InstrumentKind.SPECTROMETER.value,
            )
            await self._anomalies.append(session, fault)
        if spectrometer.status == InstrumentStatus.DEGRADED or fault:
            sample.analysis.provisional = True
            sample.analysis.summary += (
                f" Provisional: spectrometer {'faulted' if fault else 'degraded'} "
                f"at {spectrometer.health:.0f} %; re-run after recalibration."
            )
        changes = wear_for_analysis(rover) + (wear_for_anomaly(rover, fault) if fault else [])
        for change in changes:
            await self._publish_status(rover, change)
        return fault

    async def _publish_status(self, rover: Rover, change: StatusChange) -> None:
        await self._bus.publish(MissionEvent(
            type=EventType.INSTRUMENT_STATUS_CHANGED,
            stream=settings.telemetry_stream,
            mission_id=rover.mission_id,
            rover_id=rover.id,
            payload={"instrument": change.kind.value, "before": change.before.value,
                     "after": change.after.value, "health": change.health, "rover_name": rover.name},
        ))

    async def _complete(self, sample_id: str) -> None:
        async with self._session_factory() as session:
            sample = await self._samples.get(session, sample_id)
            if not sample or sample.state != SampleState.ANALYSING:
                return
            rover = await self._rovers.get(session, sample.rover_id)
            sample.analysis = analyse(sample)
            fault = await self._spectrometer_effects(session, sample, rover) if rover else None
            sample.transition(SampleState.ANALYSED, actor=rover.name if rover else "onboard",
                              note=sample.analysis.summary)
            await self._samples.save(session, sample)
            if rover and rover.state == RoverState.ANALYSING:
                rover.state = RoverState.IDLE
            if rover:
                await self._rovers.save(session, rover)
            await session.commit()
            if fault:
                await self._bus.publish(MissionEvent(
                    type=EventType.ANOMALY_DETECTED,
                    stream=settings.anomaly_stream,
                    mission_id=fault.mission_id,
                    rover_id=fault.rover_id,
                    payload={"anomaly_id": fault.id, "type": fault.type.value, "severity": fault.severity.value,
                             "description": fault.description, "x": fault.x, "y": fault.y,
                             "rover_name": rover.name if rover else "", "instrument": fault.instrument},
                ))
            await self._bus.publish(MissionEvent(
                type=EventType.SAMPLE_ANALYSED,
                stream=settings.telemetry_stream,
                mission_id=sample.mission_id,
                rover_id=sample.rover_id,
                payload={"sample_id": sample.id, "code": sample.code,
                         "significance": sample.analysis.significance,
                         "flags": sample.analysis.flags},
            ))
            log.info("sample_analysed", code=sample.code, significance=sample.analysis.significance)
