"""Instrument Health (V5) — the science payload each rover carries, and how worn it is."""
from datetime import datetime
from enum import Enum

from pydantic import BaseModel, Field, computed_field

from core.config import settings


class InstrumentKind(str, Enum):
    CAMERA = "camera"              # navigation + science imaging (Mastcam-style)
    DRILL = "drill"                # sample acquisition
    SPECTROMETER = "spectrometer"  # onboard sample and surface chemistry


class InstrumentStatus(str, Enum):
    NOMINAL = "nominal"
    DEGRADED = "degraded"   # unreliable: may raise sensor_fault anomalies
    OFFLINE = "offline"     # too worn to use until maintained


class Instrument(BaseModel):
    kind: InstrumentKind
    health: float = 100.0          # 0–100 %
    ceiling: float = 100.0         # the most maintenance can restore; drops with each recalibration
    uses: int = 0
    faults: int = 0                # sensor faults raised by this instrument
    maintenance_count: int = 0
    last_used_at: datetime | None = None
    last_fault_at: datetime | None = None
    last_maintained_at: datetime | None = None

    @computed_field
    @property
    def status(self) -> InstrumentStatus:
        return status_for(self.health)


def status_for(health: float) -> InstrumentStatus:
    if health <= settings.instrument_critical_threshold:
        return InstrumentStatus.OFFLINE
    if health < settings.instrument_degraded_threshold:
        return InstrumentStatus.DEGRADED
    return InstrumentStatus.NOMINAL


def default_instruments() -> list[Instrument]:
    return [Instrument(kind=k) for k in InstrumentKind]


class MaintenanceRecommendation(BaseModel):
    instrument: InstrumentKind
    priority: str                  # "high" | "medium" | "low"
    action: str
    reason: str
    uses_until_degraded: int | None = None


class InstrumentReport(BaseModel):
    rover_id: str
    rover_name: str
    instruments: list[Instrument]
    recommendations: list[MaintenanceRecommendation] = Field(default_factory=list)
    maintenance_cost: float
    fault_chance: dict[InstrumentKind, float] = Field(default_factory=dict)   # per use, 0–1
    uses_until_degraded: dict[InstrumentKind, int | None] = Field(default_factory=dict)
    degraded_threshold: float
    offline_threshold: float
