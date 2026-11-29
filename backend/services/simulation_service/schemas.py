from pydantic import BaseModel, Field
from core.models.rover import AutonomyLevel


class SpawnRoverRequest(BaseModel):
    mission_id: str
    name: str
    start_x: int = 0
    start_y: int = 0


class RunPlanRequest(BaseModel):
    mission_id: str
    plan_id: str


class SetAutonomyRequest(BaseModel):
    level: AutonomyLevel


class SetDeviationBudgetRequest(BaseModel):
    budget: int = Field(ge=0, le=6, description="Max cells off the planned route; 0 disables opportunistic science")


class GroundTargetRequest(BaseModel):
    x: int
    y: int


class InstrumentMaintenanceResult(BaseModel):
    maintained: bool
    instrument: str
    reason: str | None = None
    health_before: float | None = None
    health_after: float | None = None
    ceiling: float | None = None


class SetResourceBudgetRequest(BaseModel):
    max_steps_per_sol: int | None = Field(default=None, ge=5, le=60, description="Drive steps per sol before a rest/charge phase")
    battery_reserve_pct: float | None = Field(default=None, ge=5, le=50, description="Battery % no activity may dip below")
