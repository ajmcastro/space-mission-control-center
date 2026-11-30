"""Exploration map (V7): how far each cell has been characterised, and the science-coverage KPI.

Pure functions over the grid, the rovers' tracks and the sample registry. Each cell gets the
highest level it has reached:

    0 uncharted  never revealed by a rover's sensors (fog of war)
    1 charted    revealed, but no rover has driven over it
    2 traversed  a rover has been on it
    3 sampled    a sample was collected there
    4 analysed   a sample from it has been analysed onboard (or archived after analysis)

Science coverage weighs that by science value: of the science value in charted terrain, the
share that sits on cells a rover has traversed or sampled. Uncharted cells are left out of
both sides, since ground does not know their value yet.
"""
from core.models.environment import Grid
from core.models.sample import Sample, SampleState

LEVELS = ("uncharted", "charted", "traversed", "sampled", "analysed")
UNCHARTED, CHARTED, TRAVERSED, SAMPLED, ANALYSED = range(5)
_ANALYSED_STATES = {SampleState.ANALYSED, SampleState.ARCHIVED}

Cell = tuple[int, int]


def exploration_levels(grid: Grid, traversed: set[Cell], samples: list[Sample]) -> list[list[int]]:
    sampled = {(s.x, s.y) for s in samples}
    analysed = {(s.x, s.y) for s in samples if s.state in _ANALYSED_STATES}
    levels: list[list[int]] = []
    for row in grid.cells:
        out: list[int] = []
        for c in row:
            key = (c.x, c.y)
            if key in analysed:
                level = ANALYSED
            elif key in sampled:
                level = SAMPLED
            elif key in traversed:
                level = TRAVERSED
            elif c.revealed:
                level = CHARTED
            else:
                level = UNCHARTED
            out.append(level)
        levels.append(out)
    return levels


def science_coverage_pct(grid: Grid, levels: list[list[int]]) -> float | None:
    """Share of the charted science value that a rover has traversed or sampled (None if nothing charted has value)."""
    charted = covered = 0.0
    for row, lrow in zip(grid.cells, levels):
        for c, level in zip(row, lrow):
            if level == UNCHARTED:
                continue
            charted += c.science_value
            if level >= TRAVERSED:
                covered += c.science_value
    return round(100.0 * covered / charted, 1) if charted > 0 else None


def encode_levels(levels: list[list[int]]) -> list[str]:
    """One string per row, one digit (0–4) per cell."""
    return ["".join(str(v) for v in row) for row in levels]


def level_counts(levels: list[list[int]]) -> dict[str, int]:
    counts = dict.fromkeys(LEVELS, 0)
    for row in levels:
        for v in row:
            counts[LEVELS[v]] += 1
    return counts
