"""Mission Replay & What-If (V5) — a saved snapshot of a mission that a branch can start from."""
from datetime import datetime, timezone
from enum import Enum
from uuid import uuid4

from pydantic import BaseModel, Field


class CheckpointReason(str, Enum):
    PLAN_STARTED = "plan_started"     # a rover began executing a plan
    SOL_ENDED = "sol_ended"           # a rover stopped for a rest/charge phase
    MISSION_COMPLETED = "mission_completed"
    MANUAL = "manual"                 # saved by ground control


class Checkpoint(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    mission_id: str
    reason: CheckpointReason
    label: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    summary: dict = Field(default_factory=dict)   # objectives done, rover positions / battery, samples
    state: dict = Field(default_factory=dict)     # full snapshot: mission, environment, rovers, samples, hazards
