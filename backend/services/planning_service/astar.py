"""A* pathfinding on a weighted terrain grid.

The search state is (cell, heading), so a change of direction can cost extra
(`PHYSICS_TURN_COST`) and plans prefer straight runs. Step costs come from
`core.models.physics.planning_cost`: terrain × directional slope + turn + plume fallout,
with each vent priced by whether it is forecast to erupt when the rover gets there
(the step count stands in for ticks). The shared hazard-map penalty is added on top.
"""
import heapq
from itertools import count

from core.models import physics
from core.models.environment import Environment, Grid

Pos = tuple[int, int]
Heading = tuple[int, int]


def heuristic(ax: int, ay: int, bx: int, by: int) -> float:
    """Manhattan distance × the cheapest possible step — admissible for a 4-connected grid."""
    return (abs(ax - bx) + abs(ay - by)) * physics.min_step_cost()


def astar(
    grid: Grid,
    start: Pos,
    goal: Pos,
    use_hazards: bool = True,
    came_from_cell: Pos | None = None,
    ticks_elapsed: int = 0,
) -> tuple[list[Pos], float] | tuple[None, float]:
    """
    Returns (path, total_cost) or (None, 0) if no path exists.
    Path includes both start and goal positions.

    `came_from_cell` is the cell the rover arrived from, so the first step pays for a
    turn too; `ticks_elapsed` is how far into the future the leg starts (for vent
    forecasts on later legs of a plan). Skip hazard penalties with use_hazards=False.
    """
    if start == goal:
        return [start], 0.0

    sx, sy = start
    gx, gy = goal

    start_cell = grid.get_cell(sx, sy)
    goal_cell = grid.get_cell(gx, gy)
    if not start_cell or not goal_cell or not goal_cell.passable:
        return None, 0.0

    start_heading: Heading | None = (
        (sx - came_from_cell[0], sy - came_from_cell[1]) if came_from_cell and came_from_cell != start else None
    )
    State = tuple[int, int, Heading | None]
    first: State = (sx, sy, start_heading)
    tie = count()
    open_heap: list[tuple[float, int, float, State]] = [(heuristic(sx, sy, gx, gy), next(tie), 0.0, first)]
    g_score: dict[State, float] = {first: 0.0}
    depth: dict[State, int] = {first: 0}
    came_from: dict[State, State] = {}

    while open_heap:
        _, _, g, state = heapq.heappop(open_heap)
        cx, cy, heading = state

        if (cx, cy) == (gx, gy):
            return _reconstruct(came_from, state), g

        if g > g_score.get(state, float("inf")):
            continue  # stale entry

        prev = (cx - heading[0], cy - heading[1]) if heading else None
        steps = depth[state] + 1
        for neighbor in grid.neighbors(cx, cy):
            nx, ny = neighbor.x, neighbor.y
            step_cost = physics.planning_cost(grid, (cx, cy), (nx, ny), prev, ticks_elapsed + steps)
            if use_hazards:
                step_cost += grid.hazard_at(nx, ny)
            tentative_g = g + step_cost
            nxt: State = (nx, ny, (nx - cx, ny - cy))

            if tentative_g < g_score.get(nxt, float("inf")):
                g_score[nxt] = tentative_g
                depth[nxt] = steps
                came_from[nxt] = state
                f_new = tentative_g + heuristic(nx, ny, gx, gy)
                heapq.heappush(open_heap, (f_new, next(tie), tentative_g, nxt))

    return None, 0.0  # no path found


def _reconstruct(came_from: dict, state: tuple) -> list[Pos]:
    path = [(state[0], state[1])]
    while state in came_from:
        state = came_from[state]
        path.append((state[0], state[1]))
    path.reverse()
    return path


def path_battery_cost(
    path: list[Pos], grid: Grid, move_cost_per_cell: float = 10.0, came_from_cell: Pos | None = None,
) -> float:
    """Estimate total battery cost for traversing a path (slope and turns included, no frost)."""
    total = 0.0
    for i in range(1, len(path)):
        prev = path[i - 2] if i >= 2 else came_from_cell
        total += move_cost_per_cell * physics.drive_units(grid, path[i - 1], path[i], prev)
    return total


def path_step_costs(
    path: list[Pos], env: Environment, move_cost_per_cell: float, came_from_cell: Pos | None = None,
) -> list[float]:
    """Battery for each step of `path`, frost included (what the executor will draw)."""
    return physics.path_battery(move_cost_per_cell, env, path, came_from_cell)
