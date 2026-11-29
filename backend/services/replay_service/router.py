from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from api.deps import get_replay_service, get_session
from core.models.checkpoint import CheckpointReason
from core.repositories import MissionRepository
from .schemas import BranchInfo, BranchRequest, BranchResult, CheckpointSummary, CompareResult, SaveCheckpointRequest
from .service import ReplayService, summarize

router = APIRouter(prefix="/replay", tags=["replay"])


async def _require_mission(session: AsyncSession, mission_id: str) -> None:
    if not await MissionRepository().get(session, mission_id):
        raise HTTPException(404, "Mission not found")


@router.get("/missions/{mission_id}/checkpoints", response_model=list[CheckpointSummary])
async def list_checkpoints(
    mission_id: str, svc: ReplayService = Depends(get_replay_service), session: AsyncSession = Depends(get_session),
) -> list[CheckpointSummary]:
    await _require_mission(session, mission_id)
    return await svc.list_checkpoints(session, mission_id)


@router.post("/missions/{mission_id}/checkpoints", response_model=CheckpointSummary, status_code=201)
async def save_checkpoint(
    mission_id: str, req: SaveCheckpointRequest,
    svc: ReplayService = Depends(get_replay_service), session: AsyncSession = Depends(get_session),
) -> CheckpointSummary:
    """Snapshot the mission now (a ground-side record; not uplink-gated)."""
    await _require_mission(session, mission_id)
    cp = await svc.capture(session, mission_id, CheckpointReason.MANUAL, req.label)
    if not cp:
        raise HTTPException(409, "Mission has no environment to snapshot")
    return summarize(cp)


@router.post("/checkpoints/{checkpoint_id}/branch", response_model=BranchResult, status_code=201)
async def branch(
    checkpoint_id: str, req: BranchRequest,
    svc: ReplayService = Depends(get_replay_service), session: AsyncSession = Depends(get_session),
) -> BranchResult:
    """Start a what-if mission from a checkpoint with a different planning strategy or budget."""
    result = await svc.branch(session, checkpoint_id, req)
    if not result:
        raise HTTPException(404, "Checkpoint not found")
    return result


@router.get("/missions/{mission_id}/branches", response_model=list[BranchInfo])
async def list_branches(
    mission_id: str, svc: ReplayService = Depends(get_replay_service), session: AsyncSession = Depends(get_session),
) -> list[BranchInfo]:
    await _require_mission(session, mission_id)
    return await svc.list_branches(session, mission_id)


@router.get("/compare", response_model=CompareResult)
async def compare(
    a: str = Query(..., description="Mission id (usually the original)"),
    b: str = Query(..., description="Mission id (usually a branch)"),
    svc: ReplayService = Depends(get_replay_service), session: AsyncSession = Depends(get_session),
) -> CompareResult:
    result = await svc.compare(session, a, b)
    if not result:
        raise HTTPException(404, "Mission not found")
    return result
