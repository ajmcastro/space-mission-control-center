"""Shared Hazard Maps (V5) — terrain lessons one rover learns, every rover plans with."""
from datetime import datetime, timezone
from uuid import uuid4

from pydantic import BaseModel, Field

from core.config import settings
from .anomaly import AnomalySeverity, AnomalyType

# Planning-cost penalty a single anomaly adds at its cell, in A* cost units (a flat
# cell costs 1, rocky 2.5, crater 3, up to x1.5 on slopes). A stuck wheel must outweigh
# a short detour over rough ground, or rovers keep driving through it. Anomalies not
# caused by the terrain (comm loss, low battery) teach nothing about where to drive.
HAZARD_PENALTY: dict[AnomalyType, float] = {
    AnomalyType.WHEEL_STUCK: 8.0,
    AnomalyType.PATH_BLOCKED: 6.0,
    AnomalyType.GEYSER_PROXIMITY: 5.0,
    AnomalyType.ENERGY_SPIKE: 0.5,     # thermal, mostly not the terrain's fault
    AnomalyType.SENSOR_FAULT: 0.5,
    AnomalyType.UNKNOWN: 0.5,
    AnomalyType.COMM_LOSS: 0.0,
    AnomalyType.LOW_BATTERY: 0.0,
}

SEVERITY_FACTOR: dict[AnomalySeverity, float] = {
    AnomalySeverity.LOW: 0.75,
    AnomalySeverity.MEDIUM: 1.0,
    AnomalySeverity.HIGH: 1.25,
    AnomalySeverity.CRITICAL: 1.5,
}


def mark_penalty(anomaly_type: AnomalyType, severity: AnomalySeverity) -> float:
    return round(HAZARD_PENALTY.get(anomaly_type, 0.0) * SEVERITY_FACTOR[severity], 2)


class HazardMark(BaseModel):
    """One anomaly recorded on the shared map."""
    id: str = Field(default_factory=lambda: str(uuid4()))
    mission_id: str
    x: int
    y: int
    anomaly_type: AnomalyType
    severity: AnomalySeverity
    rover_id: str
    rover_name: str = ""
    penalty: float
    at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class HazardCell(BaseModel):
    """Aggregated hazard at one cell, as planners see it."""
    x: int
    y: int
    penalty: float                 # extra A* cost to enter this cell
    marks: int = 0                 # anomalies recorded at this exact cell
    types: list[str] = Field(default_factory=list)
    rovers: list[str] = Field(default_factory=list)
    last_at: datetime | None = None


def compute_penalties(marks: list[HazardMark]) -> dict[tuple[int, int], float]:
    """Penalty per cell: each mark's full penalty at its cell plus a share on the 8 neighbours.

    Neighbours get `hazard_spread_factor` of the penalty because the terrain that caused
    the anomaly (soft regolith, a vent's fallout zone) rarely ends at a cell boundary.
    """
    out: dict[tuple[int, int], float] = {}
    spread = settings.hazard_spread_factor
    for m in marks:
        if m.penalty <= 0:
            continue
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                share = m.penalty if dx == dy == 0 else m.penalty * spread
                if share <= 0:
                    continue
                key = (m.x + dx, m.y + dy)
                out[key] = out.get(key, 0.0) + share
    cap = settings.hazard_max_penalty
    return {k: round(min(v, cap), 2) for k, v in out.items()}


def aggregate(marks: list[HazardMark], penalties: dict[tuple[int, int], float]) -> list[HazardCell]:
    cells: dict[tuple[int, int], HazardCell] = {
        k: HazardCell(x=k[0], y=k[1], penalty=v) for k, v in penalties.items()
    }
    for m in marks:
        cell = cells.get((m.x, m.y))
        if cell is None:
            continue
        cell.marks += 1
        if m.anomaly_type.value not in cell.types:
            cell.types.append(m.anomaly_type.value)
        if m.rover_name and m.rover_name not in cell.rovers:
            cell.rovers.append(m.rover_name)
        if cell.last_at is None or m.at > cell.last_at:
            cell.last_at = m.at
    return sorted(cells.values(), key=lambda c: (-c.penalty, c.y, c.x))
