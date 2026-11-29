from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.db_models.hazard import HazardMarkRow
from core.models.anomaly import AnomalySeverity, AnomalyType
from core.models.hazard import HazardMark


def _to_domain(row: HazardMarkRow) -> HazardMark:
    return HazardMark(
        id=row.id,
        mission_id=row.mission_id,
        x=row.x,
        y=row.y,
        anomaly_type=AnomalyType(row.anomaly_type),
        severity=AnomalySeverity(row.severity),
        rover_id=row.rover_id,
        rover_name=row.rover_name or "",
        penalty=row.penalty,
        at=row.at,
    )


class HazardRepository:
    async def add(self, session: AsyncSession, mark: HazardMark) -> None:
        session.add(HazardMarkRow(
            id=mark.id,
            mission_id=mark.mission_id,
            x=mark.x,
            y=mark.y,
            anomaly_type=mark.anomaly_type.value,
            severity=mark.severity.value,
            rover_id=mark.rover_id,
            rover_name=mark.rover_name,
            penalty=mark.penalty,
            at=mark.at,
        ))
        await session.flush()

    async def list_for_mission(self, session: AsyncSession, mission_id: str) -> list[HazardMark]:
        result = await session.execute(
            select(HazardMarkRow).where(HazardMarkRow.mission_id == mission_id).order_by(HazardMarkRow.at)
        )
        return [_to_domain(r) for r in result.scalars().all()]

    async def delete_for_mission(self, session: AsyncSession, mission_id: str) -> None:
        await session.execute(delete(HazardMarkRow).where(HazardMarkRow.mission_id == mission_id))
