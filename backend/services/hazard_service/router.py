from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from api.deps import get_hazard_service, get_session
from core.repositories import MissionRepository
from .schemas import HazardClearResult, HazardMapView
from .service import HazardMapService

router = APIRouter(prefix="/hazards", tags=["hazards"])


async def _require_mission(session: AsyncSession, mission_id: str) -> None:
    if not await MissionRepository().get(session, mission_id):
        raise HTTPException(status_code=404, detail="Mission not found")


@router.get("/mission/{mission_id}", response_model=HazardMapView)
async def get_hazard_map(
    mission_id: str,
    svc: HazardMapService = Depends(get_hazard_service),
    session: AsyncSession = Depends(get_session),
) -> dict:
    await _require_mission(session, mission_id)
    return await svc.snapshot(session, mission_id)


@router.delete("/mission/{mission_id}", response_model=HazardClearResult)
async def clear_hazard_map(
    mission_id: str,
    svc: HazardMapService = Depends(get_hazard_service),
    session: AsyncSession = Depends(get_session),
) -> dict:
    await _require_mission(session, mission_id)
    removed = await svc.clear(session, mission_id)
    return {"mission_id": mission_id, "removed": removed}
