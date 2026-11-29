from datetime import datetime, timezone
from enum import Enum
from uuid import uuid4
from pydantic import BaseModel, Field, computed_field

from .instrument import Instrument, InstrumentKind, default_instruments
from .resources import ResourceBudget, SolState


class RoverState(str, Enum):
    IDLE = "idle"
    MOVING = "moving"
    SAMPLING = "sampling"
    ANALYSING = "analysing"
    CHARGING = "charging"
    STUCK = "stuck"
    COMM_LOST = "comm_lost"
    ERROR = "error"
    SAFE_MODE = "safe_mode"


class AutonomyLevel(str, Enum):
    SUPERVISED = "supervised"           # propose targets, wait for ground control approval
    SEMI_AUTONOMOUS = "semi_autonomous" # self-direct within already-revealed terrain
    FULLY_AUTONOMOUS = "fully_autonomous"  # self-direct across entire grid


def _default_budget() -> int:
    from core.config import settings
    return settings.opportunistic_deviation_budget


class RoverSpec(BaseModel):
    max_battery: float = 1000.0
    move_cost_per_cell: float = 10.0
    sample_cost: float = 25.0
    comm_cost: float = 5.0
    max_speed_cells_per_step: int = 1


class Rover(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    name: str
    mission_id: str | None = None
    state: RoverState = RoverState.IDLE
    x: int = 0
    y: int = 0
    battery: float = 1000.0
    spec: RoverSpec = Field(default_factory=RoverSpec)

    # Tracking
    path_history: list[tuple[int, int]] = Field(default_factory=list)
    samples_collected: int = 0
    steps_taken: int = 0
    total_distance: float = 0.0
    anomalies_encountered: int = 0
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    # Fault Protection System (V4)
    anomaly_streak: int = 0           # consecutive anomaly hits without a clean step
    safe_mode_reason: str | None = None

    # AEGIS Autonomous Target Selection (V4)
    autonomy_level: AutonomyLevel = AutonomyLevel.SUPERVISED
    aegis_objectives_generated: int = 0  # cumulative count of auto-generated objectives

    # Opportunistic Science (V5)
    deviation_budget: int = Field(default_factory=lambda: _default_budget())
    opportunistic_detours: int = 0
    hazard_reroutes: int = 0             # times it changed route to avoid a shared-map hazard

    # Instrument Health (V5)
    instruments: list[Instrument] = Field(default_factory=default_instruments)

    # Resource-Aware Scheduling (V5)
    budget: ResourceBudget = Field(default_factory=ResourceBudget)
    sol_state: SolState = Field(default_factory=SolState)

    def instrument(self, kind: InstrumentKind) -> Instrument:
        for inst in self.instruments:
            if inst.kind == kind:
                return inst
        inst = Instrument(kind=kind)
        self.instruments.append(inst)
        return inst

    @property
    def position(self) -> tuple[int, int]:
        return (self.x, self.y)

    @computed_field
    @property
    def battery_pct(self) -> float:
        return round(self.battery / self.spec.max_battery * 100, 1)

    @property
    def is_operational(self) -> bool:
        return self.state not in (
            RoverState.STUCK, RoverState.ERROR,
            RoverState.COMM_LOST, RoverState.SAFE_MODE,
        )

    def move_to(self, x: int, y: int, cost: float) -> None:
        self.path_history.append((self.x, self.y))
        self.x = x
        self.y = y
        self.battery -= cost
        self.steps_taken += 1
        self.total_distance += 1
        self.state = RoverState.IDLE

    def collect_sample(self) -> None:
        self.battery -= self.spec.sample_cost
        self.samples_collected += 1
        # Done sampling: without this a plan that ends on a sample left the rover "sampling" forever.
        self.state = RoverState.IDLE
        self.state = RoverState.IDLE
