from datetime import datetime

from pydantic import BaseModel


class FleetRover(BaseModel):
    id: str
    name: str
    x: int
    y: int
    state: str
    battery_pct: float
    sol: int
    trail: list[tuple[int, int]]       # the last few cells driven, oldest first
    out_of_contact: bool = False       # flagged by the contact watchdog
    seconds_silent: float | None = None  # since ground last heard from it (while it should be transmitting)


class FleetObjective(BaseModel):
    x: int
    y: int
    completed: bool


class FleetMission(BaseModel):
    mission_id: str
    name: str
    status: str
    progress_pct: float
    width: int
    height: int
    terrain: list[str]                 # one string per row; see TERRAIN_CODE (lower case = uncharted)
    is_night: bool
    rovers: list[FleetRover]
    objectives: list[FleetObjective]
    pending_anomalies: int
    critical_anomalies: int            # pending with severity high or critical
    rovers_needing_attention: int
    queued_uplinks: int


class FleetAlert(BaseModel):
    anomaly_id: str
    mission_id: str
    mission_name: str
    rover_id: str
    rover_name: str
    type: str
    severity: str
    description: str
    x: int
    y: int
    detected_at: datetime


class FleetSummary(BaseModel):
    active_missions: int
    active_rovers: int
    rovers_by_state: dict[str, int]
    rovers_needing_attention: int
    rovers_out_of_contact: int
    pending_anomalies: int
    critical_anomalies: int
    samples_collected: int
    samples_analysed: int
    opportunistic_detours: int
    science_events: int                # samples collected + analyses + opportunistic detours
    queued_uplinks: int
    mean_battery_pct: float | None


class FleetOverview(BaseModel):
    generated_at: datetime
    summary: FleetSummary
    missions: list[FleetMission]
    alerts: list[FleetAlert]
