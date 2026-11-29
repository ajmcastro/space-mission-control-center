"""Sample Chain of Custody (V5) — every collected sample, from collection through archive."""
from datetime import datetime, timezone
from enum import Enum
from uuid import uuid4
from pydantic import BaseModel, Field

from .environment import TerrainType


class SampleState(str, Enum):
    COLLECTED = "collected"   # sealed in the rover's cache, not yet analysed
    ANALYSING = "analysing"   # onboard instruments running
    ANALYSED = "analysed"     # results available
    ARCHIVED = "archived"     # curated by the ground science team; terminal


_ALLOWED: dict[SampleState, set[SampleState]] = {
    SampleState.COLLECTED: {SampleState.ANALYSING},
    SampleState.ANALYSING: {SampleState.ANALYSED, SampleState.COLLECTED},
    SampleState.ANALYSED: {SampleState.ARCHIVED},
    SampleState.ARCHIVED: set(),
}


class CustodyEntry(BaseModel):
    at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    state: SampleState
    actor: str     # rover name, "ground", or "onboard"
    note: str = ""


class SampleAnalysis(BaseModel):
    """Onboard instrument results, modelled on Cassini plume findings (salts, silica, H₂, organics, phosphate)."""
    water_ice_pct: float
    salinity_ppt: float
    silica_ppm: float
    organics_ppm: float
    phosphate_ppm: float
    h2_detected: bool
    ph: float
    significance: float               # 0–10 composite scientific value
    flags: list[str] = Field(default_factory=list)
    summary: str = ""
    spectrometer_health: float | None = None  # instrument health when the analysis ran
    provisional: bool = False                 # a sensor fault or degraded spectrometer: treat with caution


class Sample(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    code: str                         # human-readable catalogue id, e.g. ENC-007
    mission_id: str
    rover_id: str
    rover_name: str
    x: int
    y: int
    terrain: TerrainType
    elevation: float = 0.0
    science_value: float = 0.0
    geyser_distance: int | None = None  # Chebyshev cells to the nearest geyser at collection time
    sim_tick: int = 0
    night: bool = False
    opportunistic: bool = False         # collected on an onboard detour, not a planned objective
    collected_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    state: SampleState = SampleState.COLLECTED
    analysis: SampleAnalysis | None = None
    analysed_at: datetime | None = None
    archived_at: datetime | None = None
    custody: list[CustodyEntry] = Field(default_factory=list)

    def can_transition(self, to: SampleState) -> bool:
        return to in _ALLOWED[self.state]

    def transition(self, to: SampleState, actor: str, note: str = "") -> None:
        if not self.can_transition(to):
            raise ValueError(f"Sample {self.code} cannot go from {self.state.value} to {to.value}")
        self.state = to
        now = datetime.now(timezone.utc)
        if to == SampleState.ANALYSED:
            self.analysed_at = now
        elif to == SampleState.ARCHIVED:
            self.archived_at = now
        self.custody.append(CustodyEntry(at=now, state=to, actor=actor, note=note))
