"""Resource-Aware Scheduling (V5) — what a rover may spend per sol, and where it is in its sol."""
from pydantic import BaseModel, Field, computed_field

from core.config import settings


def _slots() -> int:
    return settings.resource_sample_slots


def _steps() -> int:
    return settings.sol_max_steps


def _reserve() -> float:
    return settings.resource_battery_reserve_pct


class ResourceBudget(BaseModel):
    sample_slots: int = Field(default_factory=_slots)            # sealed-sample cache capacity (hardware)
    max_steps_per_sol: int = Field(default_factory=_steps)       # drive steps before a rest/charge phase
    battery_reserve_pct: float = Field(default_factory=_reserve)  # never start an activity that dips below this


class SolState(BaseModel):
    sol: int = 1                 # current sol (1-based)
    steps_this_sol: int = 0      # drive steps taken in the current sol
    rests: int = 0               # rest/charge phases taken
    deferrals: int = 0           # activities pushed to a later sol (step budget or battery reserve)
    refusals: int = 0            # activities refused outright (e.g. sample cache full)
    anomalies_this_sol: int = 0  # medium-or-worse anomalies since the last rest (Fault Protection rate limit)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def anomaly_limit(self) -> int:
        """FPS_SOL_ANOMALY_LIMIT, sent with the state so the UI can show the count against it (0 = off)."""
        return settings.fps_sol_anomaly_limit
