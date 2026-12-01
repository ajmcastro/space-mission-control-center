"""Sample construction and the onboard analysis model.

Composition is deterministic per sample (seeded from its id) and shaped by where
it was collected: proximity to a geyser vent drives the plume-chemistry signals
Cassini measured at Enceladus — sodium salts, hydrothermal silica nanoparticles,
molecular hydrogen, organics and phosphate.
"""
import random

from core.models.environment import Environment, TerrainType
from core.models.rover import Rover
from core.models.sample import Sample, SampleAnalysis, CustodyEntry, SampleState

VENT_REACH_CELLS = 6  # cells beyond which geyser chemistry no longer reaches a sample

_ICE_PCT: dict[TerrainType, tuple[float, float]] = {
    TerrainType.FLAT:     (80.0, 92.0),
    TerrainType.ICE:      (90.0, 98.5),
    TerrainType.ROCKY:    (55.0, 75.0),
    TerrainType.CRATER:   (60.0, 80.0),
    TerrainType.GEYSER:   (92.0, 99.0),
    TerrainType.CREVASSE: (85.0, 95.0),
}


def nearest_geyser_distance(env: Environment, x: int, y: int) -> int | None:
    best: int | None = None
    for row in env.grid.cells:
        for cell in row:
            if cell.terrain == TerrainType.GEYSER:
                d = max(abs(cell.x - x), abs(cell.y - y))
                if best is None or d < best:
                    best = d
    return best


def new_sample(rover: Rover, env: Environment, sequence: int, opportunistic: bool = False) -> Sample:
    cell = env.grid.get_cell(rover.x, rover.y)
    sample = Sample(
        code=f"ENC-{sequence:03d}",
        mission_id=rover.mission_id or "",
        rover_id=rover.id,
        rover_name=rover.name,
        x=rover.x,
        y=rover.y,
        terrain=cell.terrain if cell else TerrainType.FLAT,
        elevation=round(cell.elevation, 3) if cell else 0.0,
        science_value=round(cell.science_value, 2) if cell else 0.0,
        geyser_distance=nearest_geyser_distance(env, rover.x, rover.y),
        sim_tick=env.sim_tick,
        night=env.is_night,
        opportunistic=opportunistic,
    )
    how = "Collected opportunistically" if opportunistic else "Collected"
    sample.custody.append(CustodyEntry(
        at=sample.collected_at, state=SampleState.COLLECTED, actor=rover.name,
        note=f"{how} from {sample.terrain.value} terrain at ({rover.x}, {rover.y})",
    ))
    return sample


def analyse(sample: Sample) -> SampleAnalysis:
    rng = random.Random(sample.id)
    d = sample.geyser_distance
    vent = 0.0 if d is None else max(0.0, 1.0 - d / VENT_REACH_CELLS)
    crater = 1.0 if sample.terrain == TerrainType.CRATER else 0.0

    lo, hi = _ICE_PCT[sample.terrain]
    water_ice = rng.uniform(lo, hi)
    salinity = 2.0 + 18.0 * vent * rng.uniform(0.7, 1.2) + rng.uniform(0.0, 1.5)
    silica = 4.0 + 140.0 * vent * rng.uniform(0.5, 1.2)
    organics = 0.5 + 38.0 * vent * rng.uniform(0.4, 1.2) + 12.0 * crater * rng.uniform(0.5, 1.0)
    phosphate = 30.0 * vent * rng.uniform(0.0, 1.0) if rng.random() < 0.3 + 0.5 * vent else 0.0
    h2 = vent > 0.35 and rng.random() < 0.4 + 0.5 * vent
    ph = rng.uniform(8.5, 9.4) + 1.2 * vent

    flags: list[str] = []
    if salinity > 10.0:
        flags.append("ocean-sourced salts")
    if silica > 60.0:
        flags.append("hydrothermal silica")
    if h2:
        flags.append("H2 disequilibrium")
    if organics > 22.0:
        flags.append("complex organics")
    if phosphate > 8.0:
        flags.append("bioessential phosphate")

    # Each signal saturates a little above its flag threshold, so a sample carrying
    # every habitability indicator lands in the high-priority band (≥ 7).
    chemistry = (
        min(salinity / 15.0, 1.0) * 1.5
        + min(silica / 100.0, 1.0) * 2.0
        + min(organics / 30.0, 1.0) * 2.5
        + min(phosphate / 15.0, 1.0) * 1.5
        + (1.0 if h2 else 0.0)
    )
    significance = round(min(10.0, chemistry + sample.science_value * 0.15), 1)

    if not flags:
        summary = "Clean water ice with trace salts; useful as a background reference."
    elif significance >= 7.0:
        summary = f"High-priority sample: {', '.join(flags)} point to active water–rock chemistry below."
    else:
        summary = f"Notable for {', '.join(flags)}."

    return SampleAnalysis(
        water_ice_pct=round(water_ice, 1),
        salinity_ppt=round(salinity, 1),
        silica_ppm=round(silica, 1),
        organics_ppm=round(organics, 1),
        phosphate_ppm=round(phosphate, 1),
        h2_detected=h2,
        ph=round(ph, 2),
        significance=significance,
        flags=flags,
        summary=summary,
    )
