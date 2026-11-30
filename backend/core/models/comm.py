from datetime import datetime, timezone
from enum import Enum
from uuid import uuid4
from pydantic import BaseModel, Field


class UplinkKind(str, Enum):
    """The ground-control actions gated by communication windows."""
    RESOLVE_ANOMALY = "resolve_anomaly"
    SET_AUTONOMY = "set_autonomy"
    AEGIS_APPROVE = "aegis_approve"
    AEGIS_REJECT = "aegis_reject"
    GROUND_TARGET = "ground_target"
    ANALYSE_SAMPLE = "analyse_sample"
    SET_DEVIATION_BUDGET = "set_deviation_budget"
    INSTRUMENT_MAINTENANCE = "instrument_maintenance"
    SET_RESOURCE_BUDGET = "set_resource_budget"
    CONTACT_RECOVERY = "contact_recovery"   # sent by the contact watchdog, not by an operator


class UplinkCommand(BaseModel):
    """A ground command submitted while the comm window was closed, held in the
    uplink queue until the next window opens."""
    id: str = Field(default_factory=lambda: str(uuid4()))
    mission_id: str
    rover_id: str
    kind: UplinkKind
    payload: dict = Field(default_factory=dict)
    queued_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    delivered: bool = False
    delivered_at: datetime | None = None
    # When the uplink flusher is expected to deliver it: the next window opening, or the
    # next flusher poll after a failed attempt while the window is still open.
    estimated_delivery_at: datetime | None = None
    delivery_attempts: int = 0
    last_error: str | None = None
