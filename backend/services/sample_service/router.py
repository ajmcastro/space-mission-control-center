from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from api.deps import get_comm_service, get_sample_service, get_session
from core.models.comm import UplinkKind
from core.models.sample import Sample
from services.comm_service.schemas import UplinkResult
from services.comm_service.service import CommWindowService
from .schemas import ArchiveSampleRequest, SampleSummary
from .service import SampleService

router = APIRouter(prefix="/samples", tags=["samples"])


@router.get("/mission/{mission_id}", response_model=list[Sample])
async def list_samples(
    mission_id: str,
    svc: SampleService = Depends(get_sample_service),
    session: AsyncSession = Depends(get_session),
) -> list[Sample]:
    return await svc.list_for_mission(session, mission_id)


@router.get("/mission/{mission_id}/summary", response_model=SampleSummary)
async def sample_summary(
    mission_id: str,
    svc: SampleService = Depends(get_sample_service),
    session: AsyncSession = Depends(get_session),
) -> dict:
    return await svc.summary(session, mission_id)


@router.get("/{sample_id}", response_model=Sample)
async def get_sample(
    sample_id: str,
    svc: SampleService = Depends(get_sample_service),
    session: AsyncSession = Depends(get_session),
) -> Sample:
    sample = await svc.get(session, sample_id)
    if not sample:
        raise HTTPException(404, f"Sample {sample_id} not found")
    return sample


@router.post("/{sample_id}/analyse", response_model=UplinkResult)
async def analyse_sample(
    sample_id: str,
    svc: SampleService = Depends(get_sample_service),
    comm: CommWindowService = Depends(get_comm_service),
    session: AsyncSession = Depends(get_session),
) -> UplinkResult:
    """Command an onboard analysis. Uplink-gated: queued until the next comm window if closed."""
    sample = await svc.get(session, sample_id)
    if not sample:
        raise HTTPException(404, f"Sample {sample_id} not found")
    reason = await svc.validate_analysis(session, sample_id)
    if reason:
        raise HTTPException(409, reason)
    return await comm.gate(
        session, sample.mission_id, sample.rover_id, UplinkKind.ANALYSE_SAMPLE, {"sample_id": sample_id}
    )


@router.post("/{sample_id}/archive", response_model=Sample)
async def archive_sample(
    sample_id: str,
    req: ArchiveSampleRequest,
    svc: SampleService = Depends(get_sample_service),
    session: AsyncSession = Depends(get_session),
) -> Sample:
    try:
        return await svc.archive(session, sample_id, req.note)
    except LookupError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(409, str(e))
