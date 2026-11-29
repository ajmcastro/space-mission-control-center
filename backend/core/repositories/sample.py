from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.db_models.sample import SampleRow
from core.models.environment import TerrainType
from core.models.sample import CustodyEntry, Sample, SampleAnalysis, SampleState


def _to_domain(row: SampleRow) -> Sample:
    return Sample(
        id=row.id,
        code=row.code,
        mission_id=row.mission_id,
        rover_id=row.rover_id,
        rover_name=row.rover_name,
        x=row.x,
        y=row.y,
        terrain=TerrainType(row.terrain),
        elevation=row.elevation,
        science_value=row.science_value,
        geyser_distance=row.geyser_distance,
        sim_tick=row.sim_tick,
        night=row.night,
        opportunistic=bool(row.opportunistic),
        collected_at=row.collected_at,
        state=SampleState(row.state),
        analysis=SampleAnalysis.model_validate(row.analysis) if row.analysis else None,
        analysed_at=row.analysed_at,
        archived_at=row.archived_at,
        custody=[CustodyEntry.model_validate(c) for c in row.custody or []],
    )


def _apply(row: SampleRow, sample: Sample) -> None:
    row.code = sample.code
    row.mission_id = sample.mission_id
    row.rover_id = sample.rover_id
    row.rover_name = sample.rover_name
    row.x = sample.x
    row.y = sample.y
    row.terrain = sample.terrain.value
    row.elevation = sample.elevation
    row.science_value = sample.science_value
    row.geyser_distance = sample.geyser_distance
    row.sim_tick = sample.sim_tick
    row.night = sample.night
    row.opportunistic = sample.opportunistic
    row.collected_at = sample.collected_at
    row.state = sample.state.value
    row.analysis = sample.analysis.model_dump(mode="json") if sample.analysis else None
    row.analysed_at = sample.analysed_at
    row.archived_at = sample.archived_at
    row.custody = [c.model_dump(mode="json") for c in sample.custody]


class SampleRepository:
    async def save(self, session: AsyncSession, sample: Sample) -> None:
        row = await session.get(SampleRow, sample.id)
        if row is None:
            row = SampleRow(id=sample.id)
            session.add(row)
        _apply(row, sample)
        await session.flush()

    async def get(self, session: AsyncSession, sample_id: str) -> Sample | None:
        row = await session.get(SampleRow, sample_id)
        return _to_domain(row) if row else None

    async def list_for_mission(self, session: AsyncSession, mission_id: str) -> list[Sample]:
        result = await session.execute(
            select(SampleRow)
            .where(SampleRow.mission_id == mission_id)
            .order_by(SampleRow.collected_at)
        )
        return [_to_domain(r) for r in result.scalars().all()]

    async def count_for_mission(self, session: AsyncSession, mission_id: str) -> int:
        result = await session.execute(
            select(func.count()).select_from(SampleRow).where(SampleRow.mission_id == mission_id)
        )
        return int(result.scalar_one())

    async def count_held(self, session: AsyncSession, rover_id: str) -> int:
        """Samples still occupying a slot in the rover's cache (everything not yet archived)."""
        result = await session.execute(
            select(func.count()).select_from(SampleRow)
            .where(SampleRow.rover_id == rover_id, SampleRow.state != SampleState.ARCHIVED.value)
        )
        return int(result.scalar_one())

    async def delete_for_mission(self, session: AsyncSession, mission_id: str) -> None:
        await session.execute(delete(SampleRow).where(SampleRow.mission_id == mission_id))
