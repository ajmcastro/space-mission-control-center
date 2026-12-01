"""Opportunistic science (V5) — bounded onboard detours without a ground command.

After each clean MOVE the rover looks at the terrain its sensors have revealed for
a collectable sample or a high-science feature lying within its deviation budget
(Chebyshev cells off the remaining route). If one is worth it and the battery can
afford the detour plus the rest of the plan with a reserve to spare, the rover
drives there, collects or investigates, and rejoins its route at the closest
upcoming waypoint — never past the next non-MOVE step, so planned sampling at
objectives is untouched. Detours never enter cells the shared hazard map rates at or
above `hazard_reroute_threshold`.
"""
from dataclasses import dataclass, field

from core.config import settings
from core.models import physics
from core.models.command import Command, CommandType
from core.models.environment import Cell, Environment, TerrainType
from core.models.mission import Objective
from core.models.plan import PlanStep
from core.models.rover import Rover
from core.models.instrument import InstrumentKind
from services.planning_service.astar import astar
from .instruments import is_offline

_LOOKAHEAD = 12          # upcoming waypoints considered as route and rejoin points
_SAMPLE_BONUS = 4.0      # a sealed sample is worth more than imaging a feature
_STEP_PENALTY = 0.6      # score lost per extra cell driven


@dataclass
class Opportunity:
    x: int
    y: int
    kind: str                     # "sample" | "feature"
    off_path: int                 # Chebyshev cells from the nearest route cell
    rejoin: tuple[int, int]
    steps: list[PlanStep]
    skip: int                     # pending steps replaced by the detour (from idx + 1)
    extra_steps: int
    battery_cost: float
    score: float
    reason: str
    payload: dict = field(default_factory=dict)


def _cheb(a: tuple[int, int], b: tuple[int, int]) -> int:
    return max(abs(a[0] - b[0]), abs(a[1] - b[1]))


def _leg_costs(rover: Rover, env: Environment, legs: list[tuple[int, int]]) -> list[float]:
    """Battery for each detour step from where the rover stands (slope, turns, frost)."""
    prev = rover.path_history[-1] if rover.path_history else None
    return physics.path_battery(rover.spec.move_cost_per_cell, env, [(rover.x, rover.y), *legs], prev)


def _route_window(pending: list[PlanStep], idx: int) -> list[tuple[int, int]]:
    """Upcoming MOVE targets up to (not including) the next non-MOVE step."""
    window: list[tuple[int, int]] = []
    for step in pending[idx + 1: idx + 1 + _LOOKAHEAD]:
        cmd = step.command
        if cmd.type != CommandType.MOVE or cmd.target_x is None or cmd.target_y is None:
            break
        window.append((cmd.target_x, cmd.target_y))
    return window


def _candidate(cell: Cell, investigated: set[tuple[int, int]], objective_cells: set[tuple[int, int]]) -> str | None:
    pos = (cell.x, cell.y)
    if not cell.revealed or not cell.passable or pos in investigated or pos in objective_cells:
        return None
    if cell.terrain == TerrainType.GEYSER and cell.geyser_active:
        return None
    if cell.has_sample:
        return "sample"
    if cell.science_value >= settings.opportunistic_min_science:
        return "feature"
    return None


def find_opportunity(
    rover: Rover,
    env: Environment,
    pending: list[PlanStep],
    idx: int,
    objectives: list[Objective],
    investigated: set[tuple[int, int]],
    cache_full: bool = False,
) -> Opportunity | None:
    budget = rover.deviation_budget
    if budget <= 0:
        return None

    here = (rover.x, rover.y)
    window = _route_window(pending, idx)
    route = [here, *window]
    objective_cells = {(o.target_x, o.target_y) for o in objectives if not o.completed}
    remaining_cost = sum(s.estimated_battery_cost for s in pending[idx + 1:])
    reserve = rover.spec.max_battery * settings.opportunistic_battery_reserve_pct / 100.0

    # Worn-out instruments (V5): no sampling without a drill, no surveys without camera and spectrometer.
    unavailable = set()
    if is_offline(rover, InstrumentKind.DRILL) or cache_full:
        unavailable.add("sample")
    if is_offline(rover, InstrumentKind.CAMERA) or is_offline(rover, InstrumentKind.SPECTROMETER):
        unavailable.add("feature")

    best: Opportunity | None = None
    for row in env.grid.cells:
        for cell in row:
            if _cheb(here, (cell.x, cell.y)) > budget + len(window):
                continue
            kind = _candidate(cell, investigated, objective_cells)
            if kind is None or (cell.x, cell.y) in route or kind in unavailable:
                continue
            target = (cell.x, cell.y)
            off_path = min(_cheb(target, r) for r in route)
            if off_path > budget:
                continue

            out, _ = astar(env.grid, here, target)
            if not out:
                continue
            # Rejoin at the furthest-along waypoint that is closest to the target, so the
            # detour replaces as much of the original route as it can.
            rejoin_i = min(range(len(route)), key=lambda i: (_cheb(target, route[i]), -i))
            rejoin = route[rejoin_i]
            back, _ = astar(env.grid, target, rejoin)
            if not back:
                continue
            legs = out[1:] + back[1:]
            if any(min(_cheb(p, r) for r in route) > budget for p in legs):
                continue
            # Never detour into terrain the shared hazard map says has already hurt a rover.
            if any(env.grid.hazard_at(*p) >= settings.hazard_reroute_threshold for p in legs):
                continue
            extra = len(legs) - rejoin_i
            cost = sum(_leg_costs(rover, env, legs))
            if kind == "sample":
                cost += rover.spec.sample_cost
            if rover.battery - cost - remaining_cost < reserve:
                continue

            score = (_SAMPLE_BONUS if kind == "sample" else 0.0) + cell.science_value - _STEP_PENALTY * max(extra, 0)
            if score <= 0 or (best and score <= best.score):
                continue
            best = Opportunity(
                x=cell.x, y=cell.y, kind=kind, off_path=off_path, rejoin=rejoin,
                steps=[], skip=rejoin_i, extra_steps=extra, battery_cost=round(cost, 1),
                score=round(score, 2), reason=_reason(kind, cell, off_path),
                payload={"out": out[1:], "back": back[1:]},
            )

    if best:
        best.steps = _build_steps(rover, env, best)
    return best


def _reason(kind: str, cell: Cell, off_path: int) -> str:
    what = "collectable sample" if kind == "sample" else f"high-science {cell.terrain.value} feature"
    return f"{what} (science {cell.science_value:.1f}) {off_path} cell{'s' if off_path != 1 else ''} off the route"


def _build_steps(rover: Rover, env: Environment, opp: Opportunity) -> list[PlanStep]:
    mission_id = rover.mission_id or ""
    tag = {"opportunistic": True}
    steps: list[PlanStep] = []
    costs = iter(_leg_costs(rover, env, [*opp.payload["out"], *opp.payload["back"]]))

    def move(p: tuple[int, int], why: str) -> None:
        steps.append(PlanStep(
            sequence=-1,
            command=Command(mission_id=mission_id, rover_id=rover.id, type=CommandType.MOVE,
                            sequence=-1, target_x=p[0], target_y=p[1], payload=tag),
            estimated_battery_cost=next(costs, 0.0),
            rationale=f"Opportunistic: {why}",
        ))

    for p in opp.payload["out"]:
        move(p, f"detour to {opp.reason}")
    action = CommandType.COLLECT_SAMPLE if opp.kind == "sample" else CommandType.WAIT
    steps.append(PlanStep(
        sequence=-1,
        command=Command(mission_id=mission_id, rover_id=rover.id, type=action,
                        sequence=-1, target_x=opp.x, target_y=opp.y,
                        payload=tag | {"investigate": opp.kind == "feature"}),
        estimated_battery_cost=rover.spec.sample_cost if opp.kind == "sample" else 0.0,
        rationale=f"Opportunistic: {'collect sample' if opp.kind == 'sample' else 'image and survey feature'} at ({opp.x},{opp.y})",
    ))
    for p in opp.payload["back"]:
        move(p, f"rejoin route at ({opp.rejoin[0]},{opp.rejoin[1]})")
    return steps
