from datetime import datetime

from pydantic import BaseModel


class Deviations(BaseModel):
    detours: int = 0          # opportunistic science detours
    hazard_reroutes: int = 0  # reroutes around shared-map hazards
    replans: int = 0          # FPS / terrain replans
    recovery_moves: int = 0   # FPS reverse manoeuvres


class RoverMetrics(BaseModel):
    rover_id: str
    name: str
    state: str
    battery_consumed: float
    samples: int
    science_return_rate: float | None      # samples per full charge consumed
    executed_steps: int
    on_plan_steps: int
    plan_adherence_pct: float | None
    deviations: Deviations
    uptime_pct: float | None
    downtime_seconds: float
    cells_visited: int


class MissionMetrics(BaseModel):
    mission_id: str
    name: str
    status: str
    computed_at: datetime
    has_activity: bool
    # Science return
    samples: int
    science_value: float                    # summed science value of the sampled cells
    battery_consumed: float
    science_return_rate: float | None       # samples per full charge (max_battery units) consumed
    # Plan adherence
    executed_steps: int
    on_plan_steps: int
    plan_adherence_pct: float | None
    deviations: Deviations
    # Uptime
    rover_seconds: float
    downtime_seconds: float
    uptime_pct: float | None
    # Coverage
    cells_visited: int
    total_cells: int
    coverage_pct: float | None
    charted_pct: float | None
    # Context
    objectives_pct: float
    anomalies: int
    mttr_seconds: float | None              # mean time to resolve a resolved anomaly
    rovers: list[RoverMetrics]
