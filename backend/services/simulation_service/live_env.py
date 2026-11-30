"""One live Environment per mission, shared by every plan loop driving in it.

Each plan loop used to load its own copy of the environment and save the whole grid,
so with several rovers the last save won: one rover's reveals vanished from the saved
map and every loop ran its own geyser and frost cycle. Loops now share one object,
saves are serialised per mission, and terrain ticks follow a single mission clock:
one tick per nominal step duration of wall time, however many rovers are driving.
Each loop reads the terrain changes it has not seen yet through its own cursor, so a
change made on another rover's tick still triggers its path-blocked check.
"""
import asyncio
import time
from dataclasses import dataclass, field

from sqlalchemy.ext.asyncio import AsyncSession

from core.config import settings
from core.models.environment import Environment
from core.models.mission import Mission
from core.repositories import EnvironmentRepository

from .terrain_events import TerrainChange

# A tick is due when this share of the nominal step duration has passed, so loop
# overhead does not make a single rover skip ticks.
_TICK_TOLERANCE = 0.8


@dataclass
class _Live:
    env: Environment
    users: int = 0
    last_tick: float | None = None
    changes: list[TerrainChange] = field(default_factory=list)
    cursors: dict[str, int] = field(default_factory=dict)   # rover_id → changes already seen


class LiveEnvironments:
    def __init__(self) -> None:
        self._live: dict[str, _Live] = {}
        self._locks: dict[str, asyncio.Lock] = {}
        self._repo = EnvironmentRepository()

    def _lock(self, mission_id: str) -> asyncio.Lock:
        return self._locks.setdefault(mission_id, asyncio.Lock())

    def get(self, mission_id: str) -> Environment | None:
        live = self._live.get(mission_id)
        return live.env if live else None

    async def current(self, session: AsyncSession, mission: Mission) -> Environment | None:
        """The live environment while rovers are driving, otherwise the saved one."""
        return self.get(mission.id) or await self._repo.get(session, mission.environment_id)

    async def acquire(self, session: AsyncSession, mission: Mission, rover_id: str) -> Environment | None:
        async with self._lock(mission.id):
            live = self._live.get(mission.id)
            if live is None:
                env = await self._repo.get(session, mission.environment_id)
                if env is None:
                    return None
                live = self._live[mission.id] = _Live(env=env)
            live.users += 1
            live.cursors[rover_id] = len(live.changes)
            return live.env

    def release(self, mission_id: str, rover_id: str) -> None:
        live = self._live.get(mission_id)
        if live is None or rover_id not in live.cursors:
            return
        del live.cursors[rover_id]
        live.users -= 1
        if live.users <= 0:
            self._live.pop(mission_id, None)

    async def save(self, session: AsyncSession, mission_id: str, env: Environment) -> None:  # noqa: ARG002
        # No Python-level lock here: the database already serialises writes, and a loop
        # holding an uncommitted write while waiting for a lock held by a loop that waits
        # on that write would deadlock. Every save writes the same shared object, and the
        # database orders the writes, so the last one to land carries the newest state.
        await self._repo.save(session, env)
        await session.commit()

    def tick_due(self, mission_id: str) -> bool:
        live = self._live.get(mission_id)
        if live is None:
            return True
        now = time.monotonic()
        if live.last_tick is not None and now - live.last_tick < settings.sim_step_delay_seconds * _TICK_TOLERANCE:
            return False
        live.last_tick = now
        return True

    def record(self, mission_id: str, changes: list[TerrainChange]) -> None:
        if live := self._live.get(mission_id):
            live.changes.extend(changes)

    def unseen(self, mission_id: str, rover_id: str) -> list[TerrainChange]:
        live = self._live.get(mission_id)
        if live is None:
            return []
        start = live.cursors.get(rover_id, len(live.changes))
        live.cursors[rover_id] = len(live.changes)
        return live.changes[start:]
