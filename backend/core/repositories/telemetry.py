from datetime import datetime

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.db_models.telemetry import TelemetryEventRow
from core.models.telemetry import TelemetryEvent, TelemetryType


def _to_domain(row: TelemetryEventRow) -> TelemetryEvent:
    return TelemetryEvent(
        id=row.id,
        type=TelemetryType(row.type),
        mission_id=row.mission_id,
        rover_id=row.rover_id,
        timestamp=row.timestamp,
        x=row.x,
        y=row.y,
        battery=row.battery,
        battery_pct=row.battery_pct,
        payload=row.payload or {},
    )


def _to_row(event: TelemetryEvent) -> TelemetryEventRow:
    return TelemetryEventRow(
        id=event.id,
        type=event.type.value,
        mission_id=event.mission_id,
        rover_id=event.rover_id,
        timestamp=event.timestamp,
        x=event.x,
        y=event.y,
        battery=event.battery,
        battery_pct=event.battery_pct,
        payload=event.payload,
    )


class TelemetryRepository:
    async def append(self, session: AsyncSession, event: TelemetryEvent) -> None:
        session.add(_to_row(event))
        await session.flush()

    async def get_for_mission(
        self, session: AsyncSession, mission_id: str, limit: int = 500
    ) -> list[TelemetryEvent]:
        result = await session.execute(
            select(TelemetryEventRow)
            .where(TelemetryEventRow.mission_id == mission_id)
            .order_by(TelemetryEventRow.timestamp)
            .limit(limit)
        )
        return [_to_domain(r) for r in result.scalars().all()]

    async def get_latest(
        self, session: AsyncSession, mission_id: str, types: list[str], limit: int = 100
    ) -> list[TelemetryEvent]:
        """The newest `limit` events of the given types, returned oldest first."""
        result = await session.execute(
            select(TelemetryEventRow)
            .where(TelemetryEventRow.mission_id == mission_id, TelemetryEventRow.type.in_(types))
            .order_by(TelemetryEventRow.timestamp.desc())
            .limit(limit)
        )
        return [_to_domain(r) for r in reversed(result.scalars().all())]

    async def get_of_type(
        self, session: AsyncSession, mission_id: str, event_type: str, rover_id: str | None = None
    ) -> list[TelemetryEvent]:
        query = select(TelemetryEventRow).where(
            TelemetryEventRow.mission_id == mission_id, TelemetryEventRow.type == event_type
        )
        if rover_id:
            query = query.where(TelemetryEventRow.rover_id == rover_id)
        result = await session.execute(query.order_by(TelemetryEventRow.timestamp))
        return [_to_domain(r) for r in result.scalars().all()]

    async def delete_for_mission(self, session: AsyncSession, mission_id: str) -> None:
        await session.execute(
            delete(TelemetryEventRow).where(TelemetryEventRow.mission_id == mission_id)
        )

    async def latest_at(self, session: AsyncSession, rover_id: str, types: list[str] | None = None) -> datetime | None:
        """Timestamp of the newest stored telemetry event for a rover, optionally of the given types."""
        query = select(func.max(TelemetryEventRow.timestamp)).where(TelemetryEventRow.rover_id == rover_id)
        if types:
            query = query.where(TelemetryEventRow.type.in_(types))
        result = await session.execute(query)
        return result.scalar()

    async def get_for_rover(
        self, session: AsyncSession, rover_id: str, limit: int = 200
    ) -> list[TelemetryEvent]:
        result = await session.execute(
            select(TelemetryEventRow)
            .where(TelemetryEventRow.rover_id == rover_id)
            .order_by(TelemetryEventRow.timestamp)
            .limit(limit)
        )
        return [_to_domain(r) for r in result.scalars().all()]

    async def around(
        self, session: AsyncSession, rover_id: str, at: datetime, before: int = 8, after: int = 4
    ) -> list[TelemetryEvent]:
        """A rover's last `before` events up to `at` and its first `after` events after it, oldest first."""
        earlier = await session.execute(
            select(TelemetryEventRow)
            .where(TelemetryEventRow.rover_id == rover_id, TelemetryEventRow.timestamp <= at)
            .order_by(TelemetryEventRow.timestamp.desc())
            .limit(before)
        )
        later = await session.execute(
            select(TelemetryEventRow)
            .where(TelemetryEventRow.rover_id == rover_id, TelemetryEventRow.timestamp > at)
            .order_by(TelemetryEventRow.timestamp)
            .limit(after)
        )
        return [_to_domain(r) for r in [*reversed(earlier.scalars().all()), *later.scalars().all()]]

