import structlog
import uuid
from sqlalchemy.ext.asyncio import AsyncSession

from core.models.plan import Plan, PlanStep, PlannerType
from core.models.command import Command, CommandType
from core.models.environment import Grid
from core.models import physics
from core.events import EventBus, MissionEvent, EventType
from core.config import settings
from core.repositories import MissionRepository, EnvironmentRepository, PlanRepository, RoverRepository, SampleRepository
from services.simulation_service.scheduling import plan_sols
from .astar import astar, path_battery_cost
from .schemas import PlanRequest, WaypointRequest, MultiAgentPlanRequest
from .rl_planner import RLPlanner
from .multi_agent_planner import MultiAgentCoordinator

log = structlog.get_logger(__name__)


class PlannerInterface:
    """Contract for single-rover planners dispatched by PlanningService.create_plan."""
    async def plan(self, request: PlanRequest, grid: Grid, objectives: list) -> Plan:
        raise NotImplementedError


class AStarPlanner(PlannerInterface):
    def __init__(self, move_cost_per_cell: float = 10.0) -> None:
        self._move_cost = move_cost_per_cell

    async def plan(self, request: PlanRequest, grid: Grid, objectives: list) -> Plan:
        plan = Plan(
            mission_id=request.mission_id,
            rover_id=request.rover_id,
            planner=PlannerType.ASTAR,
        )

        current_x, current_y = request.start_x, request.start_y
        came_from = request.came_from
        ticks = 0
        summary: dict = {}

        for obj in sorted(objectives, key=lambda o: o.priority):
            if obj.completed:
                continue
            path, cost = astar(grid, (current_x, current_y), (obj.target_x, obj.target_y),
                               came_from_cell=came_from, ticks_elapsed=ticks)
            if path is None:
                continue
            physics.merge_summary(summary, physics.route_summary(grid, path, came_from))
            avoided = self._note_hazards(plan, grid, path, (current_x, current_y), (obj.target_x, obj.target_y))
            rationale = f"A* path to objective {obj.id[:8]}"
            if avoided:
                rationale += f", avoiding {avoided} hazard cell{'s' if avoided != 1 else ''}"

            plan.waypoints.extend(path[1:])

            for i, (wx, wy) in enumerate(path[1:], start=1):
                cmd = Command(
                    mission_id=request.mission_id,
                    rover_id=request.rover_id,
                    type=CommandType.MOVE,
                    sequence=len(plan.steps),
                    target_x=wx,
                    target_y=wy,
                )
                prev = path[i - 2] if i >= 2 else came_from
                cell_cost = self._move_cost * physics.drive_units(grid, path[i - 1], (wx, wy), prev)
                plan.add_step(cmd, cost=cell_cost, rationale=rationale)
            ticks += len(path) - 1
            came_from = path[-2] if len(path) >= 2 else came_from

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
                plan.add_step(sample_cmd, cost=settings.rover_sample_cost, rationale=f"Collect sample at objective {obj.id[:8]}")
                ticks += 2   # sampling takes two step durations

            current_x, current_y = obj.target_x, obj.target_y

        if summary:
            plan.metadata["physics"] = summary
        plan.estimated_steps = len(plan.steps)
        plan.estimated_duration_seconds = plan.estimated_steps * settings.sim_step_delay_seconds
        return plan

    @staticmethod
    def _note_hazards(
        plan: Plan,
        grid: Grid,
        path: list[tuple[int, int]],
        start: tuple[int, int],
        goal: tuple[int, int],
    ) -> int:
        """Record in plan metadata which known hazard cells this leg steered around.

        Compares against the route A* would take on terrain cost alone. Returns the
        number of hazard cells that route would have entered but this one does not.
        """
        if not grid.hazards:
            return 0
        info = plan.metadata.setdefault("hazard_avoidance", {
            "known_hazard_cells": len(grid.hazards), "avoided": [], "crossed": [], "extra_steps": 0,
        })
        chosen = set(path[1:])
        baseline, _ = astar(grid, start, goal, use_hazards=False)
        avoided = [
            [x, y] for x, y in (baseline or [])[1:]
            if grid.hazard_at(x, y) > 0 and (x, y) not in chosen
        ]
        crossed = [[x, y] for x, y in path[1:] if grid.hazard_at(x, y) > 0]
        info["avoided"] += [c for c in avoided if c not in info["avoided"]]
        info["crossed"] += [c for c in crossed if c not in info["crossed"]]
        if baseline:
            info["extra_steps"] += max(0, len(path) - len(baseline))
        return len(avoided)


class PlanningService:
    def __init__(self, event_bus: EventBus) -> None:
        self._bus = event_bus
        self._astar = AStarPlanner(move_cost_per_cell=settings.rover_move_cost)
        self._rl = RLPlanner()
        self._multi = MultiAgentCoordinator(self._astar)
        self._missions = MissionRepository()
        self._environments = EnvironmentRepository()
        self._plans = PlanRepository()
        self._rovers = RoverRepository()
        self._samples = SampleRepository()
        self._hazards = None  # HazardMapService, wired at startup

    def wire_hazards(self, hazards) -> None:  # type: ignore[no-untyped-def]
        self._hazards = hazards

    async def _attach_hazards(self, session: AsyncSession, grid: Grid, mission_id: str) -> None:
        if self._hazards is not None:
            await self._hazards.attach(session, grid, mission_id)

    async def _forecast_sols(self, session: AsyncSession, plan: Plan) -> None:
        """Attach the resource-aware sol forecast for the plan's rover (V5)."""
        rover = await self._rovers.get(session, plan.rover_id)
        if rover and plan.steps:
            held = await self._samples.count_held(session, rover.id)
            plan.metadata["sol_plan"] = plan_sols(plan.steps, rover, held)

    async def create_plan(self, session: AsyncSession, request: PlanRequest) -> Plan | None:
        mission = await self._missions.get(session, request.mission_id)
        if not mission:
            return None
        env = await self._environments.get(session, mission.environment_id)
        if not env:
            return None

        await self._attach_hazards(session, env.grid, mission.id)
        rover = await self._rovers.get(session, request.rover_id)
        if rover and rover.path_history and (rover.x, rover.y) == (request.start_x, request.start_y):
            request = request.model_copy(update={"came_from": tuple(rover.path_history[-1])})
        planner = self._rl if request.planner == PlannerType.RL else self._astar
        plan = await planner.plan(request, env.grid, mission.objectives)
        await self._forecast_sols(session, plan)
        await self._plans.save(session, plan)

        mission.plan_id = plan.id
        await self._missions.save(session, mission)
        await session.commit()

        await self._bus.publish(MissionEvent(
            type=EventType.PLAN_CREATED,
            stream=settings.mission_stream,
            mission_id=request.mission_id,
            rover_id=request.rover_id,
            payload={"plan_id": plan.id, "steps": str(plan.estimated_steps), "planner": plan.planner.value},
        ))
        return plan

    async def create_multi_agent_plan(
        self, session: AsyncSession, request: MultiAgentPlanRequest
    ) -> list[Plan] | None:
        mission = await self._missions.get(session, request.mission_id)
        if not mission:
            return None
        env = await self._environments.get(session, mission.environment_id)
        if not env:
            return None

        rover_positions: dict[str, tuple[int, int]] = {}
        for rover_id in request.rover_ids:
            rover = await self._rovers.get(session, rover_id)
            if rover:
                rover_positions[rover_id] = (rover.x, rover.y)

        if not rover_positions:
            return None

        await self._attach_hazards(session, env.grid, mission.id)
        plans = await self._multi.plan_all(
            mission_id=request.mission_id,
            rover_ids=list(rover_positions.keys()),
            rover_positions=rover_positions,
            objectives=mission.objectives,
            grid=env.grid,
            optimize_science=request.optimize_science,
        )

        for plan in plans:
            await self._forecast_sols(session, plan)
            await self._plans.save(session, plan)
            await self._bus.publish(MissionEvent(
                type=EventType.PLAN_CREATED,
                stream=settings.mission_stream,
                mission_id=request.mission_id,
                rover_id=plan.rover_id,
                payload={"plan_id": plan.id, "planner": plan.planner.value},
            ))

        if plans:
            mission.plan_id = plans[0].id
            await self._missions.save(session, mission)

        await session.commit()
        return plans

    async def create_manual_plan(self, session: AsyncSession, request: WaypointRequest) -> Plan | None:
        mission = await self._missions.get(session, request.mission_id)
        if not mission:
            return None
        env = await self._environments.get(session, mission.environment_id)
        if not env:
            return None

        plan = Plan(
            mission_id=request.mission_id,
            rover_id=request.rover_id,
            planner=PlannerType.MANUAL,
        )
        rover = await self._rovers.get(session, request.rover_id)
        here: tuple[int, int] = (rover.x, rover.y) if rover else tuple(request.waypoints[0])  # type: ignore[assignment]
        came_from: tuple[int, int] | None = rover.path_history[-1] if rover and rover.path_history else None
        for i, (wx, wy) in enumerate(request.waypoints):
            cmd = Command(
                mission_id=request.mission_id,
                rover_id=request.rover_id,
                type=CommandType.MOVE,
                sequence=i,
                target_x=wx,
                target_y=wy,
            )
            cost = physics.drive_battery(settings.rover_move_cost, env, here, (wx, wy), came_from)
            plan.add_step(cmd, cost=cost, rationale="Manual waypoint")
            came_from, here = here, (wx, wy)

        plan.waypoints = list(request.waypoints)
        plan.estimated_steps = len(plan.steps)

        mission.plan_id = plan.id
        await self._plans.save(session, plan)
        await self._missions.save(session, mission)
        await session.commit()
        return plan

    async def get_plan(self, session: AsyncSession, plan_id: str) -> Plan | None:
        return await self._plans.get(session, plan_id)

    async def get_mission_plan(self, session: AsyncSession, mission_id: str) -> Plan | None:
        return await self._plans.get_for_mission(session, mission_id)

    async def list_plans_for_mission(self, session: AsyncSession, mission_id: str) -> list[Plan]:
        return await self._plans.list_for_mission(session, mission_id)

    async def get_science_heatmap(
        self, session: AsyncSession, environment_id: str
    ) -> list[dict] | None:
        """Return per-cell science values for the given environment."""
        env = await self._environments.get(session, environment_id)
        if not env:
            return None
        return [
            {"x": cell.x, "y": cell.y, "science_value": cell.science_value}
            for row in env.grid.cells
            for cell in row
        ]
