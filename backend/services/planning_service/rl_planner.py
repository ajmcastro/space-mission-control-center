"""
RL-inspired greedy value planner.

Two policies share the same greedy loop (epsilon = 0, no revisits, forced step when
trapped), chosen by `RL_POLICY` or per request:

- `heuristic`: a hand-tuned reward (objective attraction minus terrain, hazard and
  forecast-eruption penalties);
- `trained` (V7): a linear value model fitted to imitate A*'s cost-to-go
  (`policy.py`, weights in `policies/value_v1.json`); it steps to the neighbour with the
  lowest step cost + hazard + estimated remaining cost.
"""
import structlog
from core.models.plan import Plan, PlanStep, PlannerType
from core.models.command import Command, CommandType
from core.models.environment import Grid, Cell, TerrainType
from core.models import physics
from core.config import settings
from .policy import FeatureField, ValueModel, load_model
from .schemas import PlanRequest

POLICIES = ("heuristic", "trained")

log = structlog.get_logger(__name__)


class RLPlanner:
    """Greedy value-function planner — V3 RL interface."""

    def __init__(
        self,
        episode_budget: int | None = None,
        w_target: float | None = None,
        w_terrain: float | None = None,
        w_geyser: float | None = None,
        policy: str | None = None,
        model: ValueModel | None = None,
    ) -> None:
        self._policy = policy
        self._model = model
        self._scorer: _TrainedScorer | None = None
        self._budget = episode_budget or settings.rl_episode_budget
        self._w_target  = w_target  or settings.rl_weight_target
        self._w_terrain = w_terrain or settings.rl_weight_terrain
        self._w_geyser  = w_geyser  or settings.rl_weight_geyser

    def policy_for(self, request: PlanRequest) -> str:
        policy = request.rl_policy or self._policy or settings.rl_policy
        if policy not in POLICIES:
            raise ValueError(f"unknown RL policy {policy!r} (expected one of {', '.join(POLICIES)})")
        return policy

    async def plan(self, request: PlanRequest, grid: Grid, objectives: list) -> Plan:
        policy = self.policy_for(request)
        if policy == "trained":
            model = self._model or load_model()
            self._scorer = _TrainedScorer(model, FeatureField(grid))
            metadata: dict = {"policy": model.meta.get("name") or "value_v1", "policy_kind": "trained",
                              "model_fit": model.meta.get("fit")}
        else:
            self._scorer = None
            metadata = {
                "policy": "greedy_value",
                "policy_kind": "heuristic",
                "weights": {
                    "target": self._w_target,
                    "terrain": self._w_terrain,
                    "geyser": self._w_geyser,
                },
            }
        plan = Plan(
            mission_id=request.mission_id,
            rover_id=request.rover_id,
            planner=PlannerType.RL,
            metadata=metadata,
        )

        pending = [o for o in sorted(objectives, key=lambda o: o.priority) if not o.completed]
        pos = (request.start_x, request.start_y)
        prev: tuple[int, int] | None = request.came_from
        visited: set[tuple[int, int]] = {pos}
        steps_taken = 0
        route: list[tuple[int, int]] = [pos]

        log.info(
            "rl_plan_start",
            mission_id=request.mission_id,
            rover_id=request.rover_id,
            objectives=len(pending),
        )

        while pending and steps_taken < self._budget:
            next_pos = self._greedy_step(pos, prev, pending, grid, visited, steps_taken + 1)
            if next_pos is None:
                # Trapped or budget reached — fall back: direct step toward nearest objective.
                next_pos = self._forced_step(pos, pending, grid)
                if next_pos is None:
                    break

            visited.add(next_pos)
            cell_cost = settings.rover_move_cost * physics.drive_units(grid, pos, next_pos, prev)

            cmd = Command(
                mission_id=request.mission_id,
                rover_id=request.rover_id,
                type=CommandType.MOVE,
                sequence=len(plan.steps),
                target_x=next_pos[0],
                target_y=next_pos[1],
            )
            nearest_obj = self._nearest_objective(next_pos, pending)
            plan.add_step(
                cmd,
                cost=cell_cost,
                rationale=f"RL {policy} step → obj {nearest_obj.id[:8] if nearest_obj else '?'}",
            )
            plan.waypoints.append(next_pos)
            prev, pos = pos, next_pos
            route.append(pos)
            steps_taken += 1

            # Collect sample and mark objective reached.
            reached = [o for o in pending if (o.target_x, o.target_y) == pos]
            for obj in reached:
                target_cell = grid.get_cell(obj.target_x, obj.target_y)
                if target_cell and (target_cell.has_sample or obj.type.value == "collect_sample"):
                    sample_cmd = Command(
                        mission_id=request.mission_id,
                        rover_id=request.rover_id,
                        type=CommandType.COLLECT_SAMPLE,
                        sequence=len(plan.steps),
                        target_x=obj.target_x,
                        target_y=obj.target_y,
                    )
                    plan.add_step(sample_cmd, cost=settings.rover_sample_cost,
                                  rationale=f"Collect sample at obj {obj.id[:8]}")
                pending.remove(obj)
                # Allow revisiting positions once an objective is completed.
                visited.discard(pos)

        plan.metadata["episode_steps"] = steps_taken
        if len(route) > 1:
            plan.metadata["physics"] = physics.route_summary(grid, route, request.came_from)
        plan.estimated_steps = len(plan.steps)
        plan.estimated_duration_seconds = plan.estimated_steps * settings.sim_step_delay_seconds

        log.info(
            "rl_plan_done",
            mission_id=request.mission_id,
            steps=plan.estimated_steps,
            episode_steps=steps_taken,
            objectives_remaining=len(pending),
        )
        return plan

    # ── Value function ──────────────────────────────────────────────────────

    def _value(
        self,
        pos: tuple[int, int],
        objectives: list,
        grid: Grid,
        frm: tuple[int, int] | None = None,
        prev: tuple[int, int] | None = None,
        ticks_ahead: int | None = None,
    ) -> float:
        cell = grid.get_cell(*pos)
        if cell is None or not cell.passable:
            return float("-inf")

        nearest = self._nearest_objective(pos, objectives)
        if self._scorer is not None and nearest is not None:
            # Trained policy: minimise step + hazard + estimated cost-to-go.
            step = physics.planning_cost(grid, frm or pos, pos, prev, ticks_ahead)
            return -(step + grid.hazard_at(*pos) + self._scorer.remaining(pos, (nearest.target_x, nearest.target_y)))

        # Proximity reward: 1 / (1 + dist_to_nearest_obj)
        dist = self._manhattan(pos, (nearest.target_x, nearest.target_y)) if nearest else 100
        target_reward = self._w_target / (1.0 + dist)

        # Terrain penalty: the directional step cost (slope, turn, fallout, vent forecast)
        # from where the rover stands, plus the shared hazard map.
        step = physics.planning_cost(grid, frm or pos, pos, prev, ticks_ahead)
        terrain_penalty = self._w_terrain * (step + grid.hazard_at(*pos))

        # Geyser safety penalty, for vents forecast to erupt on arrival
        erupting = cell.terrain == TerrainType.GEYSER and (
            physics.erupting_near(cell, ticks_ahead) if ticks_ahead is not None else cell.geyser_active
        )
        geyser_penalty = self._w_geyser if erupting else 0.0

        return target_reward - terrain_penalty - geyser_penalty

    def _greedy_step(
        self,
        pos: tuple[int, int],
        prev: tuple[int, int] | None,
        objectives: list,
        grid: Grid,
        visited: set[tuple[int, int]],
        ticks_ahead: int | None = None,
    ) -> tuple[int, int] | None:
        neighbors = grid.neighbors(*pos)
        candidates = [
            (n.x, n.y) for n in neighbors
            if (n.x, n.y) not in visited
        ]
        if not candidates:
            return None
        return max(candidates, key=lambda p: self._value(p, objectives, grid, pos, prev, ticks_ahead))

    def _forced_step(
        self,
        pos: tuple[int, int],
        objectives: list,
        grid: Grid,
    ) -> tuple[int, int] | None:
        """Emergency step: pick any passable neighbor closest to nearest objective."""
        nearest = self._nearest_objective(pos, objectives)
        if not nearest:
            return None
        goal = (nearest.target_x, nearest.target_y)
        neighbors = grid.neighbors(*pos)
        if not neighbors:
            return None
        return min(
            ((n.x, n.y) for n in neighbors),
            key=lambda p: self._manhattan(p, goal),
        )

    # ── Helpers ─────────────────────────────────────────────────────────────

    @staticmethod
    def _manhattan(a: tuple[int, int], b: tuple[int, int]) -> int:
        return abs(a[0] - b[0]) + abs(a[1] - b[1])

    @staticmethod
    def _nearest_objective(pos: tuple[int, int], objectives: list):
        if not objectives:
            return None
        return min(objectives, key=lambda o: abs(o.target_x - pos[0]) + abs(o.target_y - pos[1]))


class _TrainedScorer:
    def __init__(self, model: ValueModel, field: FeatureField) -> None:
        self._model = model
        self._field = field

    def remaining(self, cell: tuple[int, int], goal: tuple[int, int]) -> float:
        if cell == goal:
            return 0.0
        return self._model.predict(self._field.features(cell, goal))
