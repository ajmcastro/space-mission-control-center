from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from api.deps import get_metrics_service, get_session
from .schemas import ExplorationMap, MissionMetrics
from .service import MetricsService

router = APIRouter(prefix="/metrics", tags=["metrics"])


@router.get("/missions", response_model=list[MissionMetrics])
async def all_mission_metrics(
    svc: MetricsService = Depends(get_metrics_service),
    session: AsyncSession = Depends(get_session),
) -> list[MissionMetrics]:
    """Operations KPIs for every mission (science return, plan adherence, uptime, coverage)."""
    return await svc.all_missions(session)


@router.get("/missions/{mission_id}", response_model=MissionMetrics)
async def mission_metrics(
    mission_id: str,
    svc: MetricsService = Depends(get_metrics_service),
    session: AsyncSession = Depends(get_session),
) -> MissionMetrics:
    """Operations KPIs for one mission, with a per-rover breakdown."""
    metrics = await svc.for_mission(session, mission_id)
    if not metrics:
        raise HTTPException(404, "Mission not found")
    return metrics


@router.get("/missions/{mission_id}/exploration", response_model=ExplorationMap)
async def mission_exploration(
    mission_id: str,
    svc: MetricsService = Depends(get_metrics_service),
    session: AsyncSession = Depends(get_session),
) -> ExplorationMap:
    """Per-cell characterisation level (uncharted → charted → traversed → sampled → analysed)
    and the science-coverage KPI."""
    result = await svc.exploration(session, mission_id)
    if not result:
        raise HTTPException(404, "Mission not found")
    return result
