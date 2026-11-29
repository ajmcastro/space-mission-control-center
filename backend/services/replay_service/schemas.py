from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from core.models.mission import Mission
from services.fleet_service.schemas import FleetMission
from services.metrics_service.schemas import MissionMetrics

Strategy = Literal["multi_agent", "multi_agent_science", "astar", "rl"]


class CheckpointSummary(BaseModel):
    id: str
    mission_id: str
    reason: str
    label: str
    created_at: datetime
    summary: dict


class SaveCheckpointRequest(BaseModel):
    label: str = Field(default="", max_length=120)


class BranchRequest(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    strategy: Strategy = "multi_agent"
    deviation_budget: int | None = Field(default=None, ge=0, le=6)
    max_steps_per_sol: int | None = Field(default=None, ge=5, le=60)
    battery_reserve_pct: float | None = Field(default=None, ge=5, le=50)
    auto_run: bool = True


class BranchResult(BaseModel):
    mission: Mission
    checkpoint_id: str
    strategy: Strategy
    plan_ids: list[str]
    started: bool


class BranchInfo(BaseModel):
    mission_id: str
    name: str
    status: str
    created_at: datetime
    checkpoint_id: str | None
    checkpoint_label: str | None
    progress_pct: float


class KpiDelta(BaseModel):
    key: str
    label: str
    a: float | None
    b: float | None
    delta: float | None
    better: Literal["a", "b", "same"] | None   # which side did better, when that has a meaning
    unit: str = ""


class CompareSide(BaseModel):
    mission_id: str
    name: str
    status: str
    branch_of: str | None
    objectives_done: int
    objectives_total: int
    metrics: MissionMetrics
    map: FleetMission


class CompareResult(BaseModel):
    a: CompareSide
    b: CompareSide
    kpis: list[KpiDelta]
    diverged_at: CheckpointSummary | None   # the checkpoint b branched from, when b is a branch of a
