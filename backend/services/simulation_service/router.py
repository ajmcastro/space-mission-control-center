from fastapi import APIRouter, HTTPException, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from core.models.rover import Rover
from core.models.comm import UplinkKind
from core.models.instrument import InstrumentKind, InstrumentReport
from api.deps import get_simulation_service, get_session, get_comm_service
from services.comm_service.service import CommWindowService
from services.comm_service.schemas import UplinkResult
from .service import SimulationService
from .schemas import (
    SetResourceBudgetRequest,
    SpawnRoverRequest, RunPlanRequest, SetAutonomyRequest, GroundTargetRequest, SetDeviationBudgetRequest,
)

router = APIRouter(prefix="/simulation", tags=["simulation"])


@router.post("/rovers", response_model=Rover, status_code=201)
async def spawn_rover(
    req: SpawnRoverRequest,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
) -> Rover:
    return await svc.spawn_rover(session, req.mission_id, req.name, req.start_x, req.start_y)


@router.get("/rovers", response_model=list[Rover])
async def list_rovers(
    mission_id: str | None = None,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
) -> list[Rover]:
    return await svc.list_rovers(session, mission_id)


@router.get("/rovers/{rover_id}", response_model=Rover)
async def get_rover(
    rover_id: str,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
) -> Rover:
    rover = await svc.get_rover(session, rover_id)
    if not rover:
        raise HTTPException(404, f"Rover {rover_id} not found")
    return rover


@router.post("/run", status_code=202)
async def run_plan(
    req: RunPlanRequest,
    svc: SimulationService = Depends(get_simulation_service),
) -> dict:
    try:
        await svc.run_plan(req.mission_id, req.plan_id)
        return {"status": "started", "mission_id": req.mission_id, "plan_id": req.plan_id}
    except RuntimeError as e:
        raise HTTPException(409, str(e))


@router.post("/{mission_id}/stop")
async def stop_simulation(
    mission_id: str,
    svc: SimulationService = Depends(get_simulation_service),
) -> dict:
    stopped = await svc.stop_simulation(mission_id)
    return {"stopped": stopped, "mission_id": mission_id}


@router.get("/{mission_id}/status")
async def simulation_status(
    mission_id: str,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
) -> dict:
    return await svc.get_simulation_status(session, mission_id)


@router.patch("/rovers/{rover_id}/autonomy", response_model=UplinkResult)
async def set_autonomy(
    rover_id: str,
    req: SetAutonomyRequest,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
    comm: CommWindowService = Depends(get_comm_service),
) -> UplinkResult:
    rover = await svc.get_rover(session, rover_id)
    if not rover or not rover.mission_id:
        raise HTTPException(404, f"Rover {rover_id} not found")
    result = await comm.gate(
        session, rover.mission_id, rover_id, UplinkKind.SET_AUTONOMY, {"level": req.level.value}
    )
    await session.commit()
    return result


@router.patch("/rovers/{rover_id}/deviation-budget", response_model=UplinkResult)
async def set_deviation_budget(
    rover_id: str,
    req: SetDeviationBudgetRequest,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
    comm: CommWindowService = Depends(get_comm_service),
) -> UplinkResult:
    """Set how far a rover may stray from its route for opportunistic science (uplink-gated)."""
    rover = await svc.get_rover(session, rover_id)
    if not rover or not rover.mission_id:
        raise HTTPException(404, f"Rover {rover_id} not found")
    result = await comm.gate(
        session, rover.mission_id, rover_id, UplinkKind.SET_DEVIATION_BUDGET, {"budget": req.budget}
    )
    await session.commit()
    return result


@router.patch("/rovers/{rover_id}/resource-budget", response_model=UplinkResult)
async def set_resource_budget(
    rover_id: str,
    req: SetResourceBudgetRequest,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
    comm: CommWindowService = Depends(get_comm_service),
) -> UplinkResult:
    """Change a rover's per-sol step budget and battery reserve (uplink-gated)."""
    rover = await svc.get_rover(session, rover_id)
    if not rover or not rover.mission_id:
        raise HTTPException(404, f"Rover {rover_id} not found")
    if req.max_steps_per_sol is None and req.battery_reserve_pct is None:
        raise HTTPException(422, "Nothing to change")
    result = await comm.gate(
        session, rover.mission_id, rover_id, UplinkKind.SET_RESOURCE_BUDGET, req.model_dump(exclude_none=True)
    )
    await session.commit()
    return result


@router.get("/rovers/{rover_id}/instruments", response_model=InstrumentReport)
async def get_instruments(
    rover_id: str,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
) -> InstrumentReport:
    """Instrument health and rule-based maintenance recommendations for a rover."""
    report = await svc.instrument_report(session, rover_id)
    if not report:
        raise HTTPException(404, f"Rover {rover_id} not found")
    return report


@router.post("/rovers/{rover_id}/instruments/{kind}/maintain", response_model=UplinkResult)
async def maintain_instrument(
    rover_id: str,
    kind: InstrumentKind,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
    comm: CommWindowService = Depends(get_comm_service),
) -> UplinkResult:
    """Recalibrate one instrument (uplink-gated). The rover must be parked; it draws battery."""
    rover = await svc.get_rover(session, rover_id)
    if not rover or not rover.mission_id:
        raise HTTPException(404, f"Rover {rover_id} not found")
    reason = await svc.validate_maintenance(session, rover_id)
    if reason:
        raise HTTPException(409, reason)
    result = await comm.gate(
        session, rover.mission_id, rover_id, UplinkKind.INSTRUMENT_MAINTENANCE, {"instrument": kind.value}
    )
    await session.commit()
    return result


@router.post("/rovers/{rover_id}/target", response_model=UplinkResult)
async def send_to_target(
    rover_id: str,
    req: GroundTargetRequest,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
    comm: CommWindowService = Depends(get_comm_service),
) -> UplinkResult:
    """Send a rover to a ground-selected cell. Validated now, delivered through the uplink gate."""
    rover = await svc.get_rover(session, rover_id)
    if not rover or not rover.mission_id:
        raise HTTPException(404, f"Rover {rover_id} not found")
    problem = await svc.validate_ground_target(session, rover_id, req.x, req.y)
    if problem:
        raise HTTPException(409, problem)
    result = await comm.gate(
        session, rover.mission_id, rover_id, UplinkKind.GROUND_TARGET, {"x": req.x, "y": req.y}
    )
    await session.commit()
    return result


@router.get("/rovers/{rover_id}/aegis-proposal")
async def get_aegis_proposal(
    rover_id: str,
    svc: SimulationService = Depends(get_simulation_service),
) -> dict:
    proposal = svc.get_aegis_proposal(rover_id)
    if not proposal:
        return {"pending": False}
    return {
        "pending": True,
        "x": proposal.x,
        "y": proposal.y,
        "score": round(proposal.score, 3),
        "reason": proposal.reason,
    }


@router.post("/rovers/{rover_id}/aegis-proposal/approve", response_model=UplinkResult)
async def approve_aegis_proposal(
    rover_id: str,
    mission_id: str,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
    comm: CommWindowService = Depends(get_comm_service),
) -> UplinkResult:
    if not svc.get_aegis_proposal(rover_id):
        raise HTTPException(404, "No pending AEGIS proposal for this rover")
    result = await comm.gate(session, mission_id, rover_id, UplinkKind.AEGIS_APPROVE, {})
    await session.commit()
    return result


@router.post("/rovers/{rover_id}/aegis-proposal/reject", response_model=UplinkResult)
async def reject_aegis_proposal(
    rover_id: str,
    svc: SimulationService = Depends(get_simulation_service),
    session: AsyncSession = Depends(get_session),
    comm: CommWindowService = Depends(get_comm_service),
) -> UplinkResult:
    if not svc.get_aegis_proposal(rover_id):
        raise HTTPException(404, "No pending AEGIS proposal for this rover")
    rover = await svc.get_rover(session, rover_id)
    if not rover or not rover.mission_id:
        raise HTTPException(404, f"Rover {rover_id} not found")
    result = await comm.gate(session, rover.mission_id, rover_id, UplinkKind.AEGIS_REJECT, {})
    await session.commit()
    return result
