from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from api.deps import get_fleet_service, get_session
from .schemas import FleetOverview
from .service import FleetService

router = APIRouter(prefix="/fleet", tags=["fleet"])


@router.get("/overview", response_model=FleetOverview)
async def fleet_overview(
    svc: FleetService = Depends(get_fleet_service),
    session: AsyncSession = Depends(get_session),
) -> FleetOverview:
    """Every active mission at once: compact maps with live rovers, a fleet summary and an alert roll-up."""
    return await svc.overview(session)
