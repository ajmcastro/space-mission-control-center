"""Physics-based terrain (V7): pure rules shared by the planners, the battery model and
the terrain engine.

Driving
    A step costs the destination's terrain cost times a slope factor from the elevation
    *difference* between the two cells: climbing costs more, descending a little less
    (never below `PHYSICS_DOWNHILL_FLOOR`). A change of heading adds `PHYSICS_TURN_COST`
    per 90° (a reversal counts as two turns), so plans prefer straight runs. Planners also
    add the cell's plume fallout (`PHYSICS_FALLOUT_COST` at full fallout); the battery does
    not pay for fallout, the camera does (see `instruments.wear_for_command`).

Geyser pressure (`TERRAIN_GEYSER_MODEL=pressure`)
    A dormant vent gains pressure every tick at its own rate (a fixed spread around
    `TERRAIN_GEYSER_PRESSURE_RATE`, derived from its position) and erupts at 1.0; an
    erupting vent loses 1 / `TERRAIN_GEYSER_ERUPTION_TICKS` per tick and goes dormant at 0.
    The cycle is deterministic, so the next change of every vent can be forecast and
    planners can treat a vent as erupting when a rover would reach it during (or within
    `TERRAIN_GEYSER_FORECAST_MARGIN` ticks of) an eruption.

Wind and fallout
    A mission-wide wind vector drifts every `TERRAIN_WIND_DRIFT_TICKS`. Each erupting
    vent drops fallout on the cells downwind of it, up to `TERRAIN_FALLOUT_RANGE` × speed
    cells away, fading with distance, half as much on the cells either side of the axis.
"""
import math
import random

from core.config import settings

from .environment import Cell, Environment, GeyserForecast, Grid, TerrainType, Wind

Pos = tuple[int, int]

_FORECAST_HORIZON = 2000    # ticks simulated ahead at most; a vent needs far fewer per cycle


# ── Driving cost ──────────────────────────────────────────────────────────────

def slope_factor(rise: float) -> float:
    if rise >= 0:
        return 1.0 + rise * settings.physics_uphill_cost
    return max(settings.physics_downhill_floor, 1.0 + rise * settings.physics_downhill_relief)


def min_step_cost() -> float:
    """A lower bound on any step's planning cost, which keeps A*'s heuristic admissible."""
    return min(1.0, settings.physics_downhill_floor)


def turn_units(prev: Pos | None, frm: Pos, to: Pos) -> float:
    if prev is None or prev == frm:
        return 0.0
    a = (frm[0] - prev[0], frm[1] - prev[1])
    b = (to[0] - frm[0], to[1] - frm[1])
    if a == b:
        return 0.0
    if a == (-b[0], -b[1]):
        return 2 * settings.physics_turn_cost
    return settings.physics_turn_cost


def _rise(grid: Grid, frm: Pos, to: Cell) -> float:
    src = grid.get_cell(*frm)
    return to.elevation - src.elevation if src else 0.0


def drive_units(grid: Grid, frm: Pos, to: Pos, prev: Pos | None = None) -> float:
    """Battery units (× the rover's move cost) for one step: terrain × slope + turn."""
    cell = grid.get_cell(*to)
    if cell is None:
        return 1.0
    return cell.terrain_cost * slope_factor(_rise(grid, frm, cell)) + turn_units(prev, frm, to)


def drive_battery(move_cost: float, env: Environment, frm: Pos, to: Pos, prev: Pos | None = None) -> float:
    cost = move_cost * drive_units(env.grid, frm, to, prev)
    cell = env.grid.get_cell(*to)
    # Surface frost (V4): night increases battery drain on flat and ice terrain.
    if cell and env.is_night and cell.terrain in (TerrainType.FLAT, TerrainType.ICE):
        cost *= settings.terrain_frost_cost_factor
    return cost


def path_battery(move_cost: float, env: Environment, path: list[Pos], prev: Pos | None = None) -> list[float]:
    """Battery for each step of `path` (path[0] is where the rover stands)."""
    costs: list[float] = []
    for i in range(1, len(path)):
        before = path[i - 2] if i >= 2 else prev
        costs.append(drive_battery(move_cost, env, path[i - 1], path[i], before))
    return costs


def planning_cost(grid: Grid, frm: Pos, to: Pos, prev: Pos | None = None, ticks_ahead: int | None = None) -> float:
    """Planner step cost: like `drive_units`, but a vent forecast to erupt when the rover
    arrives costs as if erupting, and fallout adds a penalty. Hazard marks are added by A*."""
    cell = grid.get_cell(*to)
    if cell is None:
        return 1.0
    base = cell.terrain_cost
    if cell.terrain == TerrainType.GEYSER and ticks_ahead is not None:
        from .environment import TERRAIN_COST
        erupting = erupting_near(cell, ticks_ahead)
        base = TERRAIN_COST[TerrainType.GEYSER] if erupting else TERRAIN_COST[TerrainType.ICE]
    return (
        base * slope_factor(_rise(grid, frm, cell))
        + turn_units(prev, frm, to)
        + cell.fallout * settings.physics_fallout_cost
    )


# ── Geyser pressure cycle ─────────────────────────────────────────────────────

def pressure_model() -> bool:
    return settings.terrain_geyser_model == "pressure"


def _vent_seed(cell: Cell) -> tuple[float, float]:
    rng = random.Random(f"vent:{cell.x},{cell.y}")
    return rng.random(), rng.random()


def vent_rate(cell: Cell) -> float:
    spread, _ = _vent_seed(cell)
    return max(1e-3, settings.terrain_geyser_pressure_rate * (0.7 + 0.6 * spread))


def _vent_drain() -> float:
    return 1.0 / max(1, settings.terrain_geyser_eruption_ticks)


def initial_vent_state(cell: Cell) -> tuple[bool, float]:
    """A vent's starting point in its own cycle, from its position, so vents are out of step."""
    _, phase = _vent_seed(cell)
    dormant_ticks = 1.0 / vent_rate(cell)
    eruption_ticks = float(max(1, settings.terrain_geyser_eruption_ticks))
    at = phase * (dormant_ticks + eruption_ticks)
    if at < eruption_ticks:
        return True, round(1.0 - at / eruption_ticks, 4)
    return False, round((at - eruption_ticks) / dormant_ticks, 4)


def ensure_vent(cell: Cell) -> None:
    if cell.geyser_pressure is None:
        cell.geyser_active, cell.geyser_pressure = initial_vent_state(cell)


def _step(active: bool, pressure: float, rate: float) -> tuple[bool, float]:
    if active:
        pressure = round(pressure - _vent_drain(), 6)
        return (False, 0.0) if pressure <= 1e-9 else (True, pressure)
    pressure = round(pressure + rate, 6)
    return (True, 1.0) if pressure >= 1.0 - 1e-9 else (False, pressure)


def advance_vent(cell: Cell) -> bool:
    """One tick of the cycle. Returns True when the vent changed state."""
    ensure_vent(cell)
    before = cell.geyser_active
    cell.geyser_active, cell.geyser_pressure = _step(cell.geyser_active, cell.geyser_pressure or 0.0, vent_rate(cell))
    return cell.geyser_active != before


def _state(cell: Cell) -> tuple[bool, float]:
    if cell.geyser_pressure is None:
        return initial_vent_state(cell)
    return cell.geyser_active, cell.geyser_pressure


def active_at(cell: Cell, ticks_ahead: int) -> bool:
    """Whether the vent erupts `ticks_ahead` ticks from now (now = 0)."""
    if not pressure_model():
        return cell.geyser_active
    active, pressure = _state(cell)
    rate = vent_rate(cell)
    for _ in range(min(max(0, ticks_ahead), _FORECAST_HORIZON)):
        active, pressure = _step(active, pressure, rate)
    return active


def erupting_near(cell: Cell, ticks_ahead: int) -> bool:
    """Whether the vent erupts at any tick within the forecast margin of the arrival."""
    if not pressure_model():
        return cell.geyser_active
    m = settings.terrain_geyser_forecast_margin
    first, last = max(0, ticks_ahead - m), min(ticks_ahead + m, _FORECAST_HORIZON)
    active, pressure = _state(cell)
    rate = vent_rate(cell)
    for t in range(last + 1):
        if t >= first and active:
            return True
        active, pressure = _step(active, pressure, rate)
    return False


def forecast(cell: Cell, now: int) -> GeyserForecast:
    active, pressure = _state(cell)
    rate = vent_rate(cell)
    a, p, t = active, pressure, 0
    change: int | None = None
    eruption: int | None = None
    while t < _FORECAST_HORIZON and eruption is None:
        a, p = _step(a, p, rate)
        t += 1
        if change is None and a != active:
            change = t
        if a and change is not None and (not active or t > change):
            eruption = t
    change = change if change is not None else _FORECAST_HORIZON
    eruption = eruption if eruption is not None else change
    return GeyserForecast(
        x=cell.x, y=cell.y, active=active, pressure=round(pressure, 3),
        next_change_tick=now + change, ticks_until=change,
        eta_seconds=round(change * settings.sim_step_delay_seconds, 1),
        next_eruption_tick=now + eruption,
    )


def forecast_all(env: Environment) -> list[GeyserForecast]:
    if not pressure_model():
        return []
    return [
        forecast(cell, env.sim_tick)
        for row in env.grid.cells for cell in row
        if cell.terrain == TerrainType.GEYSER
    ]


def init_vents(grid: Grid) -> None:
    for row in grid.cells:
        for cell in row:
            if cell.terrain == TerrainType.GEYSER:
                ensure_vent(cell)


# ── Wind and fallout ──────────────────────────────────────────────────────────

def initial_wind(seed: str) -> Wind:
    rng = random.Random(f"wind:{seed}")
    return Wind(direction_deg=round(rng.uniform(0, 360), 1), speed=round(rng.uniform(0.3, 0.8), 2))


def drift_wind(wind: Wind, tick: int, rng: random.Random | None = None) -> Wind:
    r = rng or random
    step = settings.terrain_wind_drift_deg
    return Wind(
        direction_deg=round((wind.direction_deg + r.uniform(-step, step)) % 360, 1),
        speed=round(min(1.0, max(0.1, wind.speed + r.uniform(-0.2, 0.2))), 2),
        changed_tick=tick,
    )


def fallout_reach(wind: Wind) -> int:
    return max(1, round(settings.terrain_fallout_range * wind.speed))


def compute_fallout(env: Environment) -> list[Pos]:
    """Recompute every cell's fallout from the erupting vents and the wind.

    Returns the cells under fallout afterwards.
    """
    grid, wind = env.grid, env.wind
    fallout: dict[Pos, float] = {}
    rad = math.radians(wind.direction_deg)
    dx, dy = math.cos(rad), math.sin(rad)
    reach = fallout_reach(wind)

    def drop(x: int, y: int, amount: float) -> None:
        cell = grid.get_cell(x, y)
        if cell is None or cell.terrain == TerrainType.GEYSER:
            return
        fallout[(x, y)] = max(fallout.get((x, y), 0.0), amount)

    for row in grid.cells:
        for vent in row:
            if vent.terrain != TerrainType.GEYSER or not vent.geyser_active:
                continue
            for k in range(1, reach + 1):
                amount = wind.speed * (1.0 - (k - 1) / (reach + 1))
                cx, cy = vent.x + dx * k, vent.y + dy * k
                x, y = round(cx), round(cy)
                drop(x, y, amount)
                # Half as much either side of the plume axis.
                drop(round(cx - dy), round(cy + dx), amount * 0.5)
                drop(round(cx + dy), round(cy - dx), amount * 0.5)

    for row in grid.cells:
        for cell in row:
            cell.fallout = round(fallout.get((cell.x, cell.y), 0.0), 2)
    return sorted(fallout)


def route_summary(grid: Grid, path: list[Pos], came_from_cell: Pos | None = None) -> dict:
    """What the physics cost a route: turns, climb and descent, fallout and vent crossings."""
    turns = climb = descent = 0.0
    fallout_steps = vents = 0
    for i in range(1, len(path)):
        prev = path[i - 2] if i >= 2 else came_from_cell
        if turn_units(prev, path[i - 1], path[i]) > 0:
            turns += 1
        a, b = grid.get_cell(*path[i - 1]), grid.get_cell(*path[i])
        if a is None or b is None:
            continue
        rise = b.elevation - a.elevation
        climb += max(0.0, rise)
        descent += max(0.0, -rise)
        fallout_steps += b.fallout > 0
        vents += b.terrain == TerrainType.GEYSER
    return {"turns": int(turns), "climb": round(climb, 3), "descent": round(descent, 3),
            "fallout_steps": fallout_steps, "vent_crossings": vents}


def merge_summary(total: dict, leg: dict) -> dict:
    for k, v in leg.items():
        total[k] = round(total.get(k, 0) + v, 3) if isinstance(v, float) else total.get(k, 0) + v
    return total


_COMPASS = ("east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east")


def compass_toward(direction_deg: float) -> str:
    """Map direction for an angle in the grid convention: 0° = east (+x), 90° = south (+y,
    down the map). Matches `windCompass` in the frontend."""
    return _COMPASS[round((direction_deg % 360) / 45) % 8]
