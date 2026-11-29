from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer

from core.db_models.checkpoint import CheckpointRow
from core.models.checkpoint import Checkpoint, CheckpointReason


def _to_domain(row: CheckpointRow, with_state: bool = True) -> Checkpoint:
    return Checkpoint(
        id=row.id, mission_id=row.mission_id, reason=CheckpointReason(row.reason), label=row.label or "",
        created_at=row.created_at, summary=row.summary or {}, state=(row.state or {}) if with_state else {},
    )


class CheckpointRepository:
    async def add(self, session: AsyncSession, cp: Checkpoint) -> None:
        session.add(CheckpointRow(
            id=cp.id, mission_id=cp.mission_id, reason=cp.reason.value, label=cp.label,
            created_at=cp.created_at, summary=cp.summary, state=cp.state,
        ))
        await session.flush()

    async def get(self, session: AsyncSession, checkpoint_id: str) -> Checkpoint | None:
        row = await session.get(CheckpointRow, checkpoint_id)
        return _to_domain(row) if row else None

    async def list_for_mission(self, session: AsyncSession, mission_id: str) -> list[Checkpoint]:
        """Checkpoints without their (large) state, oldest first."""
        result = await session.execute(
            select(CheckpointRow).options(defer(CheckpointRow.state))
            .where(CheckpointRow.mission_id == mission_id).order_by(CheckpointRow.created_at)
        )
        return [_to_domain(r, with_state=False) for r in result.scalars().all()]

    async def delete_for_mission(self, session: AsyncSession, mission_id: str) -> None:
        await session.execute(delete(CheckpointRow).where(CheckpointRow.mission_id == mission_id))
