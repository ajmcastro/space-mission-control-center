"""Dynamic replanning on the shared hazard map (V5).

When the mission's hazard map changes while a rover is driving, the rover checks the
stretch of route ahead of it: the consecutive MOVE steps up to the next non-MOVE step
or uncompleted objective cell. If any of those cells now carries a penalty at or above
`hazard_reroute_threshold` (typically because another rover got stuck there), the rover
re-plans that stretch with hazard-aware A* and splices the new path in, provided it
actually lowers the hazard exposure and adds at most `hazard_reroute_max_extra_steps`.
Objectives and planned sampling are never skipped, because the stretch ends before them.
"""
from dataclasses import dataclass

from core.config import settings
from core.models.command import Command, CommandType
from core.models import physics
from core.models.environment import Environment
from core.models.mission import Objective
from core.models.plan import PlanStep
from core.models.rover import Rover
from services.planning_service.astar import astar


@dataclass
class Reroute:
    steps: list[PlanStep]
    skip: int                         # pending steps replaced, starting at idx
    avoided: list[tuple[int, int]]    # hazardous cells the old route entered and the new one does not
    end: tuple[int, int]              # where the new path rejoins the plan
    extra_steps: int
    exposure_before: float            # summed hazard penalty along the old stretch
    exposure_after: float


def _stretch(pending: list[PlanStep], idx: int, objective_cells: set[tuple[int, int]]) -> list[PlanStep]:
    out: list[PlanStep] = []
    for step in pending[idx:]:
        cmd = step.command
        if cmd.type != CommandType.MOVE or cmd.target_x is None or cmd.target_y is None:
            break
        out.append(step)
        if (cmd.target_x, cmd.target_y) in objective_cells:
            break
    return out


def find_reroute(
    rover: Rover,
    env: Environment,
    pending: list[PlanStep],
    idx: int,
    objectives: list[Objective],
) -> Reroute | None:
    grid = env.grid
    if not grid.hazards:
        return None
    objective_cells = {(o.target_x, o.target_y) for o in objectives if not o.completed}
    stretch = _stretch(pending, idx, objective_cells)
    if not stretch:
        return None
    cells = [(s.command.target_x, s.command.target_y) for s in stretch]
    threshold = settings.hazard_reroute_threshold
    end = cells[-1]
    hot = [c for c in cells[:-1] if grid.hazard_at(*c) >= threshold]
    if not hot:
        return None

    path, _ = astar(grid, (rover.x, rover.y), end,
                    came_from_cell=rover.path_history[-1] if rover.path_history else None)
    if not path or len(path) < 2:
        return None
    new_cells = path[1:]
    extra = len(new_cells) - len(cells)
    if extra > settings.hazard_reroute_max_extra_steps:
        return None
    before = sum(grid.hazard_at(*c) for c in cells)
    after = sum(grid.hazard_at(*c) for c in new_cells)
    chosen = set(new_cells)
    avoided = [c for c in hot if c not in chosen]
    if not avoided or after >= before:
        return None

    inherited = {k: v for k, v in stretch[0].command.payload.items() if k == "opportunistic"}
    tag = inherited | {"hazard_reroute": True}
    mission_id = rover.mission_id or ""
    steps: list[PlanStep] = []
    prev = rover.path_history[-1] if rover.path_history else None
    costs = physics.path_battery(rover.spec.move_cost_per_cell, env, [(rover.x, rover.y), *new_cells], prev)
    for (x, y), cost in zip(new_cells, costs):
        steps.append(PlanStep(
            sequence=-1,
            command=Command(mission_id=mission_id, rover_id=rover.id, type=CommandType.MOVE,
                            sequence=-1, target_x=x, target_y=y, payload=dict(tag)),
            estimated_battery_cost=cost,
            rationale=f"Hazard reroute: around {len(avoided)} known hazard cell"
                      f"{'s' if len(avoided) != 1 else ''} toward ({end[0]},{end[1]})",
        ))
    return Reroute(
        steps=steps, skip=len(stretch), avoided=avoided, end=end, extra_steps=extra,
        exposure_before=round(before, 2), exposure_after=round(after, 2),
    )
