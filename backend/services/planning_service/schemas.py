from typing import Literal

from pydantic import BaseModel
from core.models.plan import PlannerType


class PlanRequest(BaseModel):
    mission_id: str
    rover_id: str
    start_x: int = 0
    start_y: int = 0
    planner: PlannerType = PlannerType.ASTAR
    came_from: tuple[int, int] | None = None   # the cell the rover arrived from, for the first turn cost
    rl_policy: Literal["heuristic", "trained"] | None = None               # RL planner only: heuristic | trained (default RL_POLICY)


class WaypointRequest(BaseModel):
    mission_id: str
    rover_id: str
    waypoints: list[tuple[int, int]]
    planner: PlannerType = PlannerType.MANUAL


class MultiAgentPlanRequest(BaseModel):
    mission_id: str
    rover_ids: list[str]
    optimize_science: bool = False  # maximise science ROI instead of minimising travel cost
