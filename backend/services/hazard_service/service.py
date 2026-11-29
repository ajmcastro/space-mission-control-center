"""Shared Hazard Maps (V5).

Every terrain-caused anomaly a rover reports becomes a mark on its mission's hazard
map. The marks add planning cost at (and around) the cell, so A*, the multi-agent
coordinator, FPS replans, AEGIS and opportunistic detours all steer away from terrain
that already stuck or damaged a rover, and rovers already driving reroute when a
hazard appears ahead of them (see `simulation_service/hazard_reroute.py`).

Marks arrive over the event bus (`ANOMALY_DETECTED` on the anomaly stream), never by
a direct call. Each mission has exactly one penalty dict, updated in place and
attached to every Grid of that mission, so all planners see a new mark at once.
"""
import asyncio
from collections import deque

import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from core.config import settings
from core.events import EventBus, EventType, MissionEvent
from core.models.anomaly import AnomalySeverity, AnomalyType
from core.models.environment import Grid
from core.models.hazard import HazardMark, aggregate, compute_penalties, mark_penalty
from core.repositories import HazardRepository

log = structlog.get_logger(__name__)


class HazardMapService:
    def __init__(self, event_bus: EventBus, session_factory: async_sessionmaker) -> None:
        self._bus = event_bus
        self._session_factory = session_factory
        self._repo = HazardRepository()
        self._marks: dict[str, list[HazardMark]] = {}
        self._penalties: dict[str, dict[tuple[int, int], float]] = {}
        self._versions: dict[str, int] = {}
        self._lock = asyncio.Lock()
        self._listener: asyncio.Task | None = None
        self._inflight: set[asyncio.Task] = set()
        # The executor and the plan loop both publish ANOMALY_DETECTED for the same anomaly.
        self._seen: deque[str] = deque(maxlen=2048)

    # ── Shared state ────────────────────────────────────────────────────

    def penalties(self, mission_id: str) -> dict[tuple[int, int], float]:
        """The mission's live penalty dict. The same object for the mission's lifetime."""
        return self._penalties.setdefault(mission_id, {})

    def version(self, mission_id: str) -> int:
        """Bumped on every change, so a driving rover knows when to re-check its route."""
        return self._versions.get(mission_id, 0)

    async def load(self, session: AsyncSession, mission_id: str) -> dict[tuple[int, int], float]:
        async with self._lock:
            if mission_id not in self._marks:
                self._marks[mission_id] = await self._repo.list_for_mission(session, mission_id)
                self._recompute(mission_id)
        return self.penalties(mission_id)

    async def attach(self, session: AsyncSession, grid: Grid, mission_id: str) -> None:
        grid.attach_hazards(await self.load(session, mission_id))

    def _recompute(self, mission_id: str) -> None:
        live = self.penalties(mission_id)
        fresh = compute_penalties(self._marks.get(mission_id, []))
        live.clear()
        live.update(fresh)
        self._versions[mission_id] = self.version(mission_id) + 1

    def sources(self, mission_id: str, cells: list[tuple[int, int]]) -> list[str]:
        """Rovers whose marks put penalty on any of these cells (a mark spreads one cell)."""
        names: list[str] = []
        for m in self._marks.get(mission_id, []):
            if any(max(abs(m.x - x), abs(m.y - y)) <= 1 for x, y in cells):
                if m.rover_name and m.rover_name not in names:
                    names.append(m.rover_name)
        return names

    # ── Recording ───────────────────────────────────────────────────────

    async def record(self, session: AsyncSession, mark: HazardMark) -> HazardMark:
        await self.load(session, mark.mission_id)
        async with self._lock:
            self._marks[mark.mission_id].append(mark)
            self._recompute(mark.mission_id)
        await self._repo.add(session, mark)
        await session.commit()
        cell_penalty = self.penalties(mark.mission_id).get((mark.x, mark.y), 0.0)
        await self._bus.publish(MissionEvent(
            type=EventType.HAZARD_MARKED,
            stream=settings.telemetry_stream,
            mission_id=mark.mission_id,
            rover_id=mark.rover_id,
            payload={
                "x": mark.x, "y": mark.y,
                "anomaly_type": mark.anomaly_type.value,
                "severity": mark.severity.value,
                "penalty": mark.penalty,
                "cell_penalty": cell_penalty,
                "rover_name": mark.rover_name,
                "marks_total": len(self._marks[mark.mission_id]),
            },
        ))
        log.info("hazard_marked", mission_id=mark.mission_id, cell=(mark.x, mark.y),
                 anomaly=mark.anomaly_type.value, penalty=mark.penalty, cell_penalty=cell_penalty)
        return mark

    async def clear(self, session: AsyncSession, mission_id: str) -> int:
        await self.load(session, mission_id)
        await self._repo.delete_for_mission(session, mission_id)
        await session.commit()
        async with self._lock:
            removed = len(self._marks.get(mission_id, []))
            self._marks[mission_id] = []
            self._recompute(mission_id)
        await self._bus.publish(MissionEvent(
            type=EventType.HAZARD_CLEARED,
            stream=settings.mission_stream,
            mission_id=mission_id,
            payload={"removed": removed},
        ))
        return removed

    async def snapshot(self, session: AsyncSession, mission_id: str) -> dict:
        penalties = await self.load(session, mission_id)
        marks = list(self._marks.get(mission_id, []))
        return {
            "mission_id": mission_id,
            "version": self.version(mission_id),
            "cells": aggregate(marks, dict(penalties)),
            "marks": marks,
            "total_penalty": round(sum(penalties.values()), 2),
        }

    # ── Bus listener ────────────────────────────────────────────────────

    def start(self) -> None:
        self._listener = asyncio.create_task(self._listen(), name="hazard-map-listener")

    async def shutdown(self) -> None:
        if self._listener:
            self._listener.cancel()
            await asyncio.gather(self._listener, return_exceptions=True)
        if self._inflight:
            await asyncio.gather(*self._inflight, return_exceptions=True)

    async def _listen(self) -> None:
        async for event in self._bus.subscribe(settings.anomaly_stream, group="hazards", consumer="hazards"):
            if event.type != EventType.ANOMALY_DETECTED or not settings.hazard_maps:
                continue
            anomaly_id = event.payload.get("anomaly_id")
            if anomaly_id:
                if anomaly_id in self._seen:
                    continue
                self._seen.append(anomaly_id)
            mark = self._mark_from(event)
            if mark is None:
                continue
            # Shielded and tracked so a shutdown never cuts a DB write in half.
            write = asyncio.create_task(self._record_detached(mark))
            self._inflight.add(write)
            write.add_done_callback(self._inflight.discard)
            await asyncio.shield(write)

    def _mark_from(self, event: MissionEvent) -> HazardMark | None:
        p = event.payload
        if not event.mission_id or p.get("x") is None or p.get("y") is None:
            return None
        try:
            anomaly_type = AnomalyType(p.get("type", "unknown"))
            severity = AnomalySeverity(p.get("severity", "medium"))
        except ValueError:
            return None
        penalty = mark_penalty(anomaly_type, severity)
        if penalty <= 0:
            return None
        return HazardMark(
            mission_id=event.mission_id,
            x=int(p["x"]), y=int(p["y"]),
            anomaly_type=anomaly_type,
            severity=severity,
            rover_id=event.rover_id or "",
            rover_name=p.get("rover_name", ""),
            penalty=penalty,
        )

    async def _record_detached(self, mark: HazardMark) -> None:
        try:
            async with self._session_factory() as session:
                await self.record(session, mark)
        except Exception as exc:
            log.warning("hazard_record_failed", mission_id=mark.mission_id, error=str(exc))
