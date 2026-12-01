"""Instrument Health (V5) — wear, faults, maintenance and recommendations.

Pure functions over a Rover's `instruments`; callers persist the rover and publish
events for any returned `StatusChange`.

Wear comes from two sources:
- use: the camera images every drive step (more for a feature survey), the drill
  bores one sample (harder ground wears it faster), the spectrometer runs one
  analysis or survey;
- terrain: plume fallout (V7) adds camera wear on every drive step through it;
- anomalies: geyser fallout coats the optics, power spikes stress the electronics,
  and a sensor fault further damages the instrument that raised it.

Below `INSTRUMENT_DEGRADED_THRESHOLD` an instrument may raise a `sensor_fault` each
time it is used; at or below `INSTRUMENT_CRITICAL_THRESHOLD` it is offline until
ground commands a recalibration, which restores health up to a ceiling that drops
with every recalibration. An offline instrument is not used, so it raises no faults.
"""
from dataclasses import dataclass
from datetime import datetime, timezone

from core.config import settings
from core.models.anomaly import Anomaly, AnomalyType
from core.models.command import Command, CommandType
from core.models.environment import Environment, TerrainType
from core.models.instrument import (
    Instrument, InstrumentKind, InstrumentStatus, MaintenanceRecommendation, status_for,
)
from core.models.rover import Rover

C, D, S = InstrumentKind.CAMERA, InstrumentKind.DRILL, InstrumentKind.SPECTROMETER

MOVE_WEAR = [(C, 0.15)]
SAMPLE_WEAR = [(D, 4.0)]
SURVEY_WEAR = [(C, 1.0), (S, 0.8)]
ANALYSIS_WEAR = [(S, 3.0)]
SENSOR_FAULT_WEAR = 5.0

DRILL_TERRAIN_FACTOR: dict[TerrainType, float] = {
    TerrainType.FLAT: 1.0, TerrainType.ICE: 0.8, TerrainType.ROCKY: 1.5,
    TerrainType.CRATER: 1.4, TerrainType.GEYSER: 1.2,
}

ANOMALY_WEAR: dict[AnomalyType, list[tuple[InstrumentKind, float]]] = {
    AnomalyType.GEYSER_PROXIMITY: [(C, 6.0), (S, 2.0)],
    AnomalyType.ENERGY_SPIKE: [(S, 3.0), (C, 1.5)],
}

# Typical wear per use, for "uses until degraded" projections.
TYPICAL_WEAR: dict[InstrumentKind, float] = {C: 0.15, D: 4.8, S: 3.0}
USE_NOUN: dict[InstrumentKind, str] = {C: "drive steps", D: "samples", S: "analyses"}


@dataclass
class StatusChange:
    kind: InstrumentKind
    before: InstrumentStatus
    after: InstrumentStatus
    health: float


def _now() -> datetime:
    return datetime.now(timezone.utc)


def wear(rover: Rover, kind: InstrumentKind, amount: float, use: bool = True) -> StatusChange | None:
    inst = rover.instrument(kind)
    before = inst.status
    inst.health = round(max(0.0, inst.health - amount * settings.instrument_wear_scale), 2)
    if use:
        inst.uses += 1
        inst.last_used_at = _now()
    after = inst.status
    return StatusChange(kind, before, after, inst.health) if after != before else None


def _apply(rover: Rover, table: list[tuple[InstrumentKind, float]], factor: float = 1.0, use: bool = True) -> list[StatusChange]:
    return [c for kind, amt in table if (c := wear(rover, kind, amt * factor, use))]


def instrument_for(command: Command) -> InstrumentKind | None:
    """The instrument a command relies on (the one that can fault while running it)."""
    if command.type == CommandType.MOVE:
        return C
    if command.type == CommandType.COLLECT_SAMPLE:
        return D
    if command.type == CommandType.WAIT and command.payload.get("investigate"):
        return S
    return None


def wear_for_command(rover: Rover, command: Command, env: Environment) -> list[StatusChange]:
    if command.type == CommandType.MOVE:
        # Plume fallout (V7) coats the optics on every drive step through it.
        cell = env.grid.get_cell(rover.x, rover.y)
        fallout = cell.fallout if cell else 0.0
        return _apply(rover, MOVE_WEAR, 1.0 + fallout * settings.terrain_fallout_camera_wear)
    if command.type == CommandType.COLLECT_SAMPLE:
        cell = env.grid.get_cell(rover.x, rover.y)
        factor = DRILL_TERRAIN_FACTOR.get(cell.terrain, 1.0) if cell else 1.0
        return _apply(rover, SAMPLE_WEAR, factor)
    if command.type == CommandType.WAIT and command.payload.get("investigate"):
        return _apply(rover, SURVEY_WEAR)
    return []


def wear_for_analysis(rover: Rover) -> list[StatusChange]:
    return _apply(rover, ANALYSIS_WEAR)


def wear_for_anomaly(rover: Rover, anomaly: Anomaly) -> list[StatusChange]:
    if anomaly.type == AnomalyType.SENSOR_FAULT and anomaly.instrument:
        kind = InstrumentKind(anomaly.instrument)
        inst = rover.instrument(kind)
        inst.faults += 1
        inst.last_fault_at = _now()
        c = wear(rover, kind, SENSOR_FAULT_WEAR, use=False)
        return [c] if c else []
    return _apply(rover, ANOMALY_WEAR.get(anomaly.type, []), use=False)


def fault_probability(inst: Instrument) -> float:
    """Chance per use of a sensor fault while degraded, rising linearly towards the max at 0 %."""
    threshold = settings.instrument_degraded_threshold
    if inst.status != InstrumentStatus.DEGRADED:
        return 0.0
    return settings.instrument_fault_prob_max * (threshold - inst.health) / threshold


def is_offline(rover: Rover, kind: InstrumentKind) -> bool:
    return rover.instrument(kind).status == InstrumentStatus.OFFLINE


def maintain(rover: Rover, kind: InstrumentKind) -> tuple[float, float, StatusChange | None]:
    """Recalibrate: restore health up to the ceiling, then lower the ceiling. Returns (before, after, change)."""
    inst = rover.instrument(kind)
    before_health, before_status = inst.health, inst.status
    inst.health = round(min(inst.ceiling, inst.health + settings.instrument_maintenance_restore), 2)
    inst.ceiling = round(max(settings.instrument_degraded_threshold, inst.ceiling - settings.instrument_ceiling_loss), 2)
    inst.maintenance_count += 1
    inst.last_maintained_at = _now()
    rover.battery = max(0.0, rover.battery - settings.instrument_maintenance_cost)
    after = inst.status
    return before_health, inst.health, (StatusChange(kind, before_status, after, inst.health) if after != before_status else None)


def uses_until_degraded(inst: Instrument) -> int | None:
    gap = inst.health - settings.instrument_degraded_threshold
    if gap <= 0:
        return None
    return int(gap / (TYPICAL_WEAR[inst.kind] * settings.instrument_wear_scale))


def recommend(rover: Rover) -> list[MaintenanceRecommendation]:
    """Rule-based maintenance advice, most urgent first."""
    out: list[MaintenanceRecommendation] = []
    for inst in rover.instruments:
        name = inst.kind.value
        noun = USE_NOUN[inst.kind]
        if inst.status == InstrumentStatus.OFFLINE:
            out.append(MaintenanceRecommendation(
                instrument=inst.kind, priority="high", action=f"Recalibrate the {name} now",
                reason=f"Offline at {inst.health:.0f} %: {_offline_effect(inst.kind)}",
            ))
        elif inst.status == InstrumentStatus.DEGRADED:
            p = fault_probability(inst) * 100
            out.append(MaintenanceRecommendation(
                instrument=inst.kind, priority="medium",
                action=f"Schedule a {name} recalibration at the next parked window",
                reason=f"Degraded at {inst.health:.0f} %: {p:.0f} % sensor-fault chance per use, "
                       f"{inst.faults} fault{'s' if inst.faults != 1 else ''} so far",
            ))
        else:
            left = uses_until_degraded(inst)
            if left is not None and left <= 4:
                out.append(MaintenanceRecommendation(
                    instrument=inst.kind, priority="low", action=f"Plan {name} maintenance soon",
                    reason=f"About {left} more {noun} before it degrades", uses_until_degraded=left,
                ))
        if inst.maintenance_count and inst.ceiling <= 80:
            out.append(MaintenanceRecommendation(
                instrument=inst.kind, priority="low", action=f"Budget {name} use for the rest of the mission",
                reason=f"Recalibrations can now only restore it to {inst.ceiling:.0f} %",
            ))
    order = {"high": 0, "medium": 1, "low": 2}
    return sorted(out, key=lambda r: order[r.priority])


def _offline_effect(kind: InstrumentKind) -> str:
    return {
        C: "no feature surveys or science imaging",
        D: "the rover cannot collect samples",
        S: "onboard sample analysis is unavailable",
    }[kind]


def status_label(health: float) -> str:
    return status_for(health).value
