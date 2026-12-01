"""Simulation service — owns the step-by-step execution loop."""
import asyncio
import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from core.models.rover import Rover, RoverState, AutonomyLevel
from core.models.command import Command, CommandType, CommandStatus
from core.models.anomaly import Anomaly, AnomalyResolution
from core.models.mission import Mission, MissionStatus, Objective, ObjectiveType
from core.models.plan import Plan, PlanStep, PlannerType
from core.events import EventBus, MissionEvent, EventType
from core.config import settings
from core.repositories import (
    MissionRepository, RoverRepository, PlanRepository,
    AnomalyRepository, EnvironmentRepository, SampleRepository,
)
from core.models.environment import Environment, TerrainType, compute_science_scores
from core.models import physics
from .executor import CommandExecutor
from .fault_protection import FaultProtectionEngine, FPSAction
from .terrain_events import TerrainChange, TerrainEventEngine
from .live_env import LiveEnvironments
from .aegis import select_target, AegisTarget
from .opportunistic import find_opportunity, Opportunity
from .hazard_reroute import find_reroute, Reroute
from .instruments import fault_probability, maintain, recommend, uses_until_degraded
from .scheduling import (
    MAX_RESTS_PER_ACTIVITY, activity_cost, apply_rest, can_ever_afford, needs_rest_for, rest_reason,
    unaffordable_reason,
)
from core.models.instrument import InstrumentKind, InstrumentReport

log = structlog.get_logger(__name__)

# States in which a rover is already carrying out (or recovering from) a plan.
_BUSY_STATES = {
    RoverState.MOVING, RoverState.SAMPLING, RoverState.ANALYSING, RoverState.STUCK, RoverState.SAFE_MODE,
}


class SimulationService:
    def __init__(self, event_bus: EventBus, session_factory: async_sessionmaker) -> None:
        self._bus = event_bus
        self._session_factory = session_factory
        self._executor = CommandExecutor(event_bus)
        self._fps = FaultProtectionEngine()
        self._terrain = TerrainEventEngine()
        self._running: dict[str, asyncio.Task] = {}       # plan_id → task
        self._mission_plans: dict[str, list[str]] = {}    # mission_id → [plan_id, ...]
        self._missions = MissionRepository()
        self._rovers = RoverRepository()
        self._plans = PlanRepository()
        self._anomalies = AnomalyRepository()
        self._samples = SampleRepository()
        # AEGIS supervised proposals: rover_id → AegisTarget (pending approval)
        self._aegis_proposals: dict[str, AegisTarget] = {}
        self._executing: dict[str, str] = {}   # rover_id → plan_id currently driving it
        self._held: set[str] = set()           # rovers parked for an onboard activity (sample analysis)
        # Rover objects owned by a running plan loop. Ground changes are applied to these
        # too, otherwise the loop's next save would overwrite them with stale values.
        self._live: dict[str, Rover] = {}
        self._investigated: dict[str, set[tuple[int, int]]] = {}  # mission_id → cells already detoured to
        self._hazards = None  # HazardMapService, wired at startup
        self._envs = LiveEnvironments()  # one shared Environment per mission while rovers drive

    def wire_hazards(self, hazards) -> None:  # type: ignore[no-untyped-def]
        self._hazards = hazards

    async def _attach_hazards(self, session: AsyncSession, env: Environment, mission_id: str) -> None:
        if self._hazards is not None:
            await self._hazards.attach(session, env.grid, mission_id)

    def _hazard_version(self, mission_id: str) -> int:
        return self._hazards.version(mission_id) if self._hazards is not None else 0

    def is_executing(self, rover_id: str) -> bool:
        return rover_id in self._executing

    def hold_rover(self, rover_id: str) -> None:
        """Keep plan execution from starting on this rover until `release_rover`."""
        self._held.add(rover_id)

    def release_rover(self, rover_id: str) -> None:
        self._held.discard(rover_id)

    async def rest_before(self, session: AsyncSession, rover: Rover, cost: float) -> bool:
        """Rest (rest/charge phases, as before plan activities) until `cost` fits above the
        rover's battery reserve. Returns False if it still does not after the usual cap."""
        rests = 0
        while needs_rest_for(rover, cost) and rests < MAX_RESTS_PER_ACTIVITY:
            await self._rest(session, rover.mission_id or "", rover, "battery reserve")
            rests += 1
        return not needs_rest_for(rover, cost)

    async def _reveal(
        self,
        session: AsyncSession,
        env: Environment,
        mission_id: str,
        rover_id: str,
        cx: int,
        cy: int,
    ) -> None:
        """Reveal cells around (cx, cy) and persist + broadcast if any were newly uncovered."""
        if not settings.fog_of_war:
            return
        newly = env.grid.reveal_around(cx, cy, settings.sensor_range)
        if newly:
            await self._envs.save(session, mission_id, env)
            await self._bus.publish(MissionEvent(
                type=EventType.CELLS_REVEALED,
                stream=settings.telemetry_stream,
                mission_id=mission_id,
                rover_id=rover_id,
                payload={"cells": newly, "count": len(newly)},
            ))

    async def spawn_rover(self, session: AsyncSession, mission_id: str, name: str, x: int = 0, y: int = 0) -> Rover:
        rover = Rover(name=name, mission_id=mission_id, x=x, y=y)
        await self._rovers.save(session, rover)

        mission = await self._missions.get(session, mission_id)
        if mission and rover.id not in mission.rover_ids:
            mission.rover_ids.append(rover.id)
            await self._missions.save(session, mission)

        # Reveal terrain around spawn position.
        env = await self._envs.current(session, mission) if mission else None
        if env:
            await self._reveal(session, env, mission_id, rover.id, x, y)

        await session.commit()
        return rover

    async def get_rover(self, session: AsyncSession, rover_id: str) -> Rover | None:
        return await self._rovers.get(session, rover_id)

    async def list_rovers(self, session: AsyncSession, mission_id: str | None = None) -> list[Rover]:
        if mission_id:
            return await self._rovers.list_for_mission(session, mission_id)
        return await self._rovers.list_all(session)

    async def shutdown(self) -> None:
        """Cancel running plan executions and wait for them to unwind.

        Awaiting matters: a cancelled task left pending would release its DB session
        only when the event loop is torn down, which can deadlock the connection pool.
        """
        tasks = [t for t in self._running.values() if not t.done()]
        for t in tasks:
            t.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        log.info("simulation_shutdown", cancelled_plans=len(tasks))

    async def run_plan(self, mission_id: str, plan_id: str) -> None:
        """Start executing a plan in a background asyncio task with its own DB session."""
        existing = self._running.get(plan_id)
        if existing and not existing.done():
            raise RuntimeError(f"Plan {plan_id} is already executing")

        task = asyncio.create_task(
            self._execute_plan(mission_id, plan_id),
            name=f"sim-{plan_id[:8]}",
        )

        def _on_done(t: asyncio.Task) -> None:
            exc = t.exception() if not t.cancelled() else None
            if exc:
                log.error("execute_plan_task_failed", plan_id=plan_id, mission_id=mission_id, exc_info=exc)

        task.add_done_callback(_on_done)
        self._running[plan_id] = task
        self._mission_plans.setdefault(mission_id, [])
        if plan_id not in self._mission_plans[mission_id]:
            self._mission_plans[mission_id].append(plan_id)
        await self._bus.publish(MissionEvent(
            type=EventType.PLAN_EXECUTION_STARTED,
            stream=settings.mission_stream,
            mission_id=mission_id,
            payload={"plan_id": plan_id},
        ))

    async def stop_simulation(self, mission_id: str) -> bool:
        """Cancel all running plan tasks for a mission."""
        plan_ids = self._mission_plans.get(mission_id, [])
        stopped = False
        for plan_id in plan_ids:
            task = self._running.get(plan_id)
            if task and not task.done():
                task.cancel()
                stopped = True
        return stopped

    async def get_simulation_status(self, session: AsyncSession, mission_id: str) -> dict:
        plan_ids = self._mission_plans.get(mission_id, [])
        running = any(
            (t := self._running.get(pid)) is not None and not t.done()
            for pid in plan_ids
        )
        rovers = await self._rovers.list_for_mission(session, mission_id)
        return {
            "mission_id": mission_id,
            "running": running,
            "rovers": [r.model_dump() for r in rovers],
        }

    async def set_autonomy_level(
        self, session: AsyncSession, rover_id: str, level: AutonomyLevel
    ) -> Rover | None:
        rover = await self._rovers.get(session, rover_id)
        if not rover:
            return None
        rover.autonomy_level = level
        if live := self._live.get(rover_id):
            live.autonomy_level = level
        await self._rovers.save(session, rover)
        await session.commit()
        log.info("rover_autonomy_updated", rover=rover.name, level=level.value)
        return rover

    async def set_deviation_budget(
        self, session: AsyncSession, rover_id: str, budget: int
    ) -> Rover | None:
        rover = await self._rovers.get(session, rover_id)
        if not rover:
            return None
        rover.deviation_budget = budget
        if live := self._live.get(rover_id):
            live.deviation_budget = budget
        await self._rovers.save(session, rover)
        await session.commit()
        log.info("rover_deviation_budget_updated", rover=rover.name, budget=budget)
        return rover

    async def instrument_report(self, session: AsyncSession, rover_id: str) -> InstrumentReport | None:
        rover = self._live.get(rover_id) or await self._rovers.get(session, rover_id)
        if not rover:
            return None
        return InstrumentReport(
            rover_id=rover.id, rover_name=rover.name, instruments=rover.instruments,
            recommendations=recommend(rover), maintenance_cost=settings.instrument_maintenance_cost,
            fault_chance={i.kind: round(fault_probability(i), 3) for i in rover.instruments},
            uses_until_degraded={i.kind: uses_until_degraded(i) for i in rover.instruments},
            degraded_threshold=settings.instrument_degraded_threshold,
            offline_threshold=settings.instrument_critical_threshold,
        )

    async def validate_maintenance(self, session: AsyncSession, rover_id: str) -> str | None:
        """Why a recalibration cannot run on this rover now, or None if it can."""
        rover = await self._rovers.get(session, rover_id)
        if not rover:
            return "Rover not found"
        if rover_id in self._executing or rover_id in self._held:
            return "Rover is busy; recalibration needs it parked"
        if rover.state in (RoverState.SAFE_MODE, RoverState.ERROR, RoverState.COMM_LOST, RoverState.STUCK):
            return f"Rover is {rover.state.value.replace('_', ' ')}; recover it first"
        return unaffordable_reason(rover, settings.instrument_maintenance_cost, "Recalibration")

    async def maintain_instrument(
        self, session: AsyncSession, rover_id: str, kind: InstrumentKind
    ) -> dict:
        """Run a ground-commanded recalibration (delivered through the uplink gate)."""
        reason = await self.validate_maintenance(session, rover_id)
        if reason:
            return {"maintained": False, "instrument": kind.value, "reason": reason}
        rover = await self._rovers.get(session, rover_id)
        assert rover is not None
        # Like any activity, a recalibration never takes the battery below the reserve:
        # the parked rover rests first if it has to (held, so no plan starts meanwhile).
        if needs_rest_for(rover, settings.instrument_maintenance_cost):
            self.hold_rover(rover_id)
            try:
                rested = await self.rest_before(session, rover, settings.instrument_maintenance_cost)
            finally:
                self.release_rover(rover_id)
            if not rested:
                return {"maintained": False, "instrument": kind.value,
                        "reason": "Battery still below the reserve after resting"}
        before, after, change = maintain(rover, kind)
        await self._rovers.save(session, rover)
        await session.commit()
        inst = rover.instrument(kind)
        await self._bus.publish(MissionEvent(
            type=EventType.INSTRUMENT_MAINTAINED,
            stream=settings.telemetry_stream,
            mission_id=rover.mission_id,
            rover_id=rover.id,
            payload={"instrument": kind.value, "health_before": before, "health_after": after,
                     "ceiling": inst.ceiling, "status": inst.status.value, "rover_name": rover.name,
                     "battery_cost": settings.instrument_maintenance_cost},
        ))
        if change:
            await self._executor.publish_instrument_changes(rover, [change])
        log.info("instrument_maintained", rover=rover.name, instrument=kind.value, before=before, after=after)
        return {"maintained": True, "instrument": kind.value, "health_before": before,
                "health_after": after, "ceiling": inst.ceiling}

    async def set_resource_budget(
        self, session: AsyncSession, rover_id: str, max_steps_per_sol: int | None, battery_reserve_pct: float | None,
    ) -> Rover | None:
        rover = await self._rovers.get(session, rover_id)
        if not rover:
            return None
        for target in filter(None, (rover, self._live.get(rover_id))):
            if max_steps_per_sol is not None:
                target.budget.max_steps_per_sol = max_steps_per_sol
            if battery_reserve_pct is not None:
                target.budget.battery_reserve_pct = battery_reserve_pct
        await self._rovers.save(session, rover)
        await session.commit()
        log.info("rover_budget_updated", rover=rover.name, budget=rover.budget.model_dump())
        return rover

    async def edit_environment(self, session: AsyncSession, mission_id: str, edits: list) -> dict:
        """Apply terrain-editor changes to a mission's environment (V7).

        This is simulation authoring, not ground control, so it is not uplink-gated. While
        rovers are driving the edit goes into the live environment they share and into its
        terrain-change log, so a cell that becomes a crevasse or an active geyser on a rover's
        remaining route triggers the same path-blocked replan as a fracture or eruption.
        Raises ValueError (mapped to 409) when an edit is not allowed; nothing is applied then."""
        mission = await self._missions.get(session, mission_id)
        if mission is None:
            raise LookupError("Mission not found")
        if mission.status in (MissionStatus.COMPLETED, MissionStatus.FAILED, MissionStatus.ABORTED):
            raise ValueError(f"Mission is {mission.status.value}; its terrain is part of the record")
        env = self._envs.get(mission_id)
        live = env is not None
        if env is None:
            env = await EnvironmentRepository().get(session, mission.environment_id)
        if env is None:
            raise LookupError("Environment not found")

        rovers = await self._rovers.list_for_mission(session, mission_id)
        protected: dict[tuple[int, int], str] = {(0, 0): "the base site"}
        for o in mission.objectives:
            protected[(o.target_x, o.target_y)] = "an objective"
        for r in rovers:
            r = self._live.get(r.id, r)
            protected[(r.x, r.y)] = f"{r.name}'s position"

        # Several edits of one cell merge field by field; a later value wins.
        merged: dict[tuple[int, int], object] = {}
        for e in edits:
            prev = merged.get((e.x, e.y))
            merged[(e.x, e.y)] = e if prev is None else prev.model_copy(update=e.model_dump(exclude_unset=True, exclude_none=True))
        for (x, y), e in merged.items():
            cell = env.grid.get_cell(x, y)
            if cell is None:
                raise ValueError(f"({x}, {y}) is outside the {env.grid.width}×{env.grid.height} grid")
            terrain = e.terrain or cell.terrain
            if terrain == TerrainType.CREVASSE and (x, y) in protected:
                raise ValueError(f"({x}, {y}) is {protected[(x, y)]} and must stay passable")
            if terrain == TerrainType.CREVASSE and e.has_sample:
                raise ValueError(f"({x}, {y}): a crevasse cannot hold a sample")
            if e.geyser_active is not None and terrain != TerrainType.GEYSER:
                raise ValueError(f"({x}, {y}): only geysers can be active or dormant")

        blocking: list[tuple[int, int]] = []
        changes: list[TerrainChange] = []
        for (x, y), e in merged.items():
            cell = env.grid.get_cell(x, y)
            was_geyser = cell.terrain == TerrainType.GEYSER
            if e.terrain is not None:
                cell.terrain = e.terrain
            if cell.terrain == TerrainType.GEYSER:
                if e.geyser_active is not None:
                    cell.geyser_active = e.geyser_active
                elif not was_geyser:
                    cell.geyser_active = True           # a new vent starts erupting
                if e.geyser_active is not None or not was_geyser:
                    # Restart the pressure cycle from the chosen state: a full eruption or empty.
                    cell.geyser_pressure = 1.0 if cell.geyser_active else 0.0
            else:
                cell.geyser_pressure = None
            if cell.terrain == TerrainType.CREVASSE:
                cell.has_sample = False
            elif e.has_sample is not None:
                cell.has_sample = e.has_sample
            blocks = cell.terrain == TerrainType.CREVASSE or (cell.terrain == TerrainType.GEYSER and cell.geyser_active)
            if blocks:
                blocking.append((x, y))
            changes.append(TerrainChange(
                event_type=EventType.TERRAIN_EDITED, x=x, y=y,
                description=f"Terrain at ({x},{y}) edited to {cell.terrain.value}",
                payload={"terrain": cell.terrain.value, "has_sample": cell.has_sample,
                         "geyser_active": cell.geyser_active, "blocks": blocks},
            ))
        compute_science_scores(env.grid)
        physics.compute_fallout(env)
        geysers = [(c.x, c.y) for row in env.grid.cells for c in row if c.terrain == TerrainType.GEYSER and c.geyser_active]
        env.active_geysers, env.hazard_zones = geysers, list(geysers)

        if live:
            self._envs.record(mission_id, changes)
            await self._envs.save(session, mission_id, env)
        else:
            await EnvironmentRepository().save(session, env)
            await session.commit()
        await self._bus.publish(MissionEvent(
            type=EventType.TERRAIN_EDITED,
            stream=settings.mission_stream,
            mission_id=mission_id,
            payload={"cells": [[c.x, c.y, c.payload["terrain"]] for c in changes],
                     "count": len(changes), "blocking": blocking, "live": live},
        ))
        log.info("terrain_edited", mission_id=mission_id, cells=len(changes), blocking=len(blocking), live=live)
        return {"applied": len(changes), "live": live, "blocking": blocking,
                "cells": [env.grid.get_cell(x, y) for x, y in merged]}

    async def recover_contact(self, session: AsyncSession, mission_id: str, rover_id: str) -> dict:
        """Delivery of the contact watchdog's recovery uplink.

        A rover whose plan loop is still running is left alone (it will be heard again). One
        left moving or sampling with no loop (the loop died, or the server restarted mid-plan)
        is reset to idle and resumes its remaining objectives from where it is."""
        if self.is_executing(rover_id):
            return {"recovered": False, "reason": "plan loop still running; waiting for telemetry"}
        rover = await self._rovers.get(session, rover_id)
        mission = await self._missions.get(session, mission_id)
        if not rover or not mission:
            return {"recovered": False, "reason": "rover or mission not found"}
        if rover.state not in (RoverState.MOVING, RoverState.SAMPLING):
            return {"recovered": False, "reason": f"rover is {rover.state.value}; nothing to resume"}
        rover.state = RoverState.IDLE
        await self._rovers.save(session, rover)
        await session.commit()

        env = await self._envs.current(session, mission)
        if env is None:
            return {"recovered": True, "resumed_steps": 0, "reason": "environment not found"}
        await self._attach_hazards(session, env, mission_id)
        previous = [p for p in await self._plans.list_for_mission(session, mission_id) if p.rover_id == rover_id]
        assigned = (previous[-1].metadata.get("assigned_objectives") if previous else None) or []
        scope = set(assigned) or None
        cmds = self._fps.replan_commands(rover, self._replan_scope(mission, scope), env.grid)
        if not cmds:
            return {"recovered": True, "resumed_steps": 0, "reason": "nothing left to do"}
        plan = Plan(mission_id=mission_id, rover_id=rover_id, planner=PlannerType.ASTAR,
                    metadata={"recovery": "contact_watchdog", **({"assigned_objectives": assigned} if assigned else {})})
        plan.steps = [PlanStep(sequence=i, command=c, rationale="Contact recovery: resume") for i, c in enumerate(cmds)]
        plan.estimated_steps = len(plan.steps)
        await self._plans.save(session, plan)
        await session.commit()
        await self.run_plan(mission_id, plan.id)
        log.info("contact_recovery_resumed", rover_id=rover_id, steps=len(plan.steps))
        return {"recovered": True, "resumed_steps": len(plan.steps), "plan_id": plan.id}

    def get_aegis_proposal(self, rover_id: str) -> AegisTarget | None:
        return self._aegis_proposals.get(rover_id)

    async def approve_aegis_proposal(
        self, session: AsyncSession, mission_id: str, rover_id: str
    ) -> bool:
        """Accept the pending AEGIS proposal: create a single-objective plan and start it."""
        proposal = self._aegis_proposals.pop(rover_id, None)
        if not proposal:
            return False

        rover = await self._rovers.get(session, rover_id)
        mission = await self._missions.get(session, mission_id)
        env = await self._envs.current(session, mission) if mission else None
        if not rover or not mission or not env:
            return False

        await self._attach_hazards(session, env, mission_id)
        steps = self._build_aegis_steps(rover, proposal, mission_id, env)
        if not steps:
            return False

        rover.aegis_objectives_generated += 1
        await self._rovers.save(session, rover)
        mission.objectives.append(Objective(
            type=ObjectiveType.REACH_WAYPOINT,
            target_x=proposal.x,
            target_y=proposal.y,
            description=f"AEGIS: {proposal.reason}",
            priority=100,
        ))
        await self._missions.save(session, mission)
        await session.commit()

        plan = Plan(mission_id=mission_id, rover_id=rover_id, planner=PlannerType.ASTAR)
        plan.steps = steps
        plan.estimated_steps = len(steps)
        plan_repo = PlanRepository()
        await plan_repo.save(session, plan)
        await session.commit()
        await self.run_plan(mission_id, plan.id)
        return True

    async def validate_ground_target(
        self, session: AsyncSession, rover_id: str, x: int, y: int
    ) -> str | None:
        """Return why a ground-selected target is not acceptable, or None if it is."""
        rover = await self._rovers.get(session, rover_id)
        if not rover or not rover.mission_id:
            return "Rover not found"
        mission = await self._missions.get(session, rover.mission_id)
        if not mission or mission.status != MissionStatus.ACTIVE:
            return "Mission is not active"
        if rover.state in _BUSY_STATES:
            return f"Rover is {rover.state.value.replace('_', ' ')}; wait until it is idle"
        if rover_id in self._held:
            return "Rover is busy with an onboard activity; wait until it is idle"
        env = await self._envs.current(session, mission)
        cell = env.grid.get_cell(x, y) if env else None
        if cell is None:
            return "Target is outside the operating area"
        if not cell.passable:
            return "Target cell is impassable"
        if (x, y) == (rover.x, rover.y):
            return "Rover is already at the target"
        return None

    async def send_to_ground_target(
        self, session: AsyncSession, mission_id: str, rover_id: str, x: int, y: int
    ) -> bool:
        """Plan and start a route to a ground-selected cell, recorded as a mission objective."""
        if await self.validate_ground_target(session, rover_id, x, y):
            return False
        rover = await self._rovers.get(session, rover_id)
        mission = await self._missions.get(session, mission_id)
        env = await self._envs.current(session, mission) if mission else None
        if not rover or not mission or not env:
            return False

        await self._attach_hazards(session, env, mission_id)
        target = AegisTarget(x=x, y=y, score=0.0, reason="ground-selected target")
        steps = self._build_aegis_steps(rover, target, mission_id, env)
        if not steps:
            return False
        for step in steps:
            step.rationale = step.rationale.replace("AEGIS: ", "Ground target: ")

        mission.objectives.append(Objective(
            type=ObjectiveType.REACH_WAYPOINT,
            target_x=x,
            target_y=y,
            description="Ground-selected target",
            priority=90,
        ))
        await self._missions.save(session, mission)
        plan = Plan(mission_id=mission_id, rover_id=rover_id, planner=PlannerType.ASTAR)
        plan.steps = steps
        plan.estimated_steps = len(steps)
        await PlanRepository().save(session, plan)
        await session.commit()
        log.info("ground_target_set", mission_id=mission_id, rover_id=rover_id, x=x, y=y, steps=len(steps))
        await self.run_plan(mission_id, plan.id)
        return True

    async def reject_aegis_proposal(self, rover_id: str) -> bool:
        return self._aegis_proposals.pop(rover_id, None) is not None

    def _build_aegis_steps(
        self,
        rover: Rover,
        target: AegisTarget,
        mission_id: str,
        env: Environment,
    ) -> list[PlanStep]:
        from services.planning_service.astar import astar
        came_from = rover.path_history[-1] if rover.path_history else None
        path, _ = astar(env.grid, (rover.x, rover.y), (target.x, target.y), came_from_cell=came_from)
        if not path:
            return []
        costs = physics.path_battery(rover.spec.move_cost_per_cell, env, path, came_from)
        steps: list[PlanStep] = []
        for i, (wx, wy) in enumerate(path[1:]):
            cmd = Command(
                mission_id=mission_id,
                rover_id=rover.id,
                type=CommandType.MOVE,
                sequence=i,
                target_x=wx,
                target_y=wy,
            )
            steps.append(PlanStep(sequence=i, command=cmd, estimated_battery_cost=costs[i],
                                  rationale=f"AEGIS: {target.reason}"))
        target_cell = env.grid.get_cell(target.x, target.y)
        if target_cell and target_cell.has_sample:
            sample_cmd = Command(
                mission_id=mission_id,
                rover_id=rover.id,
                type=CommandType.COLLECT_SAMPLE,
                sequence=len(steps),
                target_x=target.x,
                target_y=target.y,
            )
            steps.append(PlanStep(sequence=len(steps), command=sample_cmd,
                                  rationale="AEGIS: sample collection"))
        return steps

    async def _aegis_extend(
        self,
        session: AsyncSession,
        mission,
        rover: Rover,
        env: Environment,
        mission_id: str,
        env_repo,
    ) -> list[PlanStep]:
        """Select an AEGIS target and return its plan steps; updates mission and rover."""
        target = select_target(rover, env.grid, rover.autonomy_level)
        if not target:
            return []

        steps = self._build_aegis_steps(rover, target, mission_id, env)
        if not steps:
            return []

        rover.aegis_objectives_generated += 1
        await self._rovers.save(session, rover)

        await self._refresh_mission(session, mission)
        mission.objectives.append(Objective(
            type=ObjectiveType.REACH_WAYPOINT,
            target_x=target.x,
            target_y=target.y,
            description=f"AEGIS: {target.reason}",
            priority=100,
        ))
        await self._missions.save(session, mission)
        await session.commit()

        await self._bus.publish(MissionEvent(
            type=EventType.AEGIS_TARGET_SELECTED,
            stream=settings.mission_stream,
            mission_id=mission_id,
            rover_id=rover.id,
            payload={
                "x": target.x, "y": target.y,
                "score": round(target.score, 3),
                "reason": target.reason,
                "total_auto": rover.aegis_objectives_generated,
            },
        ))
        return steps

    @staticmethod
    def _replan_scope(mission: Mission, scope: set[str] | None) -> list[Objective]:
        """Objectives an FPS replan may route through: the rover's own assignment, or all of them
        for an uncoordinated (single-rover) plan."""
        if scope is None:
            return mission.objectives
        return [o for o in mission.objectives if o.id in scope]

    async def _refresh_mission(self, session: AsyncSession, mission: Mission) -> None:
        """Pull objectives and status from the DB into this loop's mission copy.

        Each rover's plan loop holds its own Mission object; saving a stale copy would
        overwrite (or, for objectives added by another rover, delete) its siblings' progress.
        """
        session.expire_all()
        fresh = await self._missions.get(session, mission.id)
        if fresh:
            mission.objectives = fresh.objectives
            mission.status = fresh.status
            mission.completed_at = fresh.completed_at

    async def _mark_reached(self, session: AsyncSession, mission: Mission, rover: Rover) -> None:
        """Complete every objective at the rover's cell, on the latest copy of the mission."""
        await self._refresh_mission(session, mission)
        reached = [o for o in mission.objectives
                   if not o.completed and (rover.x, rover.y) == (o.target_x, o.target_y)]
        for obj in reached:
            obj.complete()
        if reached:
            await self._missions.save(session, mission)
            await session.commit()

    async def _resource_gate(
        self, session: AsyncSession, mission_id: str, rover: Rover, env: Environment, step: PlanStep
    ) -> str:
        """Keep the next activity within the rover's budget: "go" (after resting if needed) or "skip"."""
        cmd = step.command
        if cmd.type == CommandType.COLLECT_SAMPLE:
            held = await self._samples.count_held(session, rover.id)
            if held >= rover.budget.sample_slots:
                await self._refuse(session, mission_id, rover, cmd, "sample cache full",
                                   {"held": held, "slots": rover.budget.sample_slots})
                return "skip"
        cost = activity_cost(rover, env, cmd)
        if cost > 0 and not can_ever_afford(rover, cost):
            await self._refuse(session, mission_id, rover, cmd, "costs more than the battery holds above reserve",
                               {"cost": round(cost, 1)})
            return "skip"
        rests = 0
        while (reason := rest_reason(rover, cmd, cost)) and rests < MAX_RESTS_PER_ACTIVITY:
            if rests == 0:
                rover.sol_state.deferrals += 1
                await self._bus.publish(MissionEvent(
                    type=EventType.ACTIVITY_DEFERRED,
                    stream=settings.telemetry_stream,
                    mission_id=mission_id,
                    rover_id=rover.id,
                    payload={"activity": cmd.type.value, "x": cmd.target_x, "y": cmd.target_y,
                             "reason": reason, "sol": rover.sol_state.sol, "cost": round(cost, 1),
                             "battery_pct": rover.battery_pct, "rover_name": rover.name},
                ))
            await self._rest(session, mission_id, rover, reason)
            rests += 1
        return "go"

    async def _refuse(
        self, session: AsyncSession, mission_id: str, rover: Rover, cmd: Command, reason: str, extra: dict
    ) -> None:
        rover.sol_state.refusals += 1
        await self._rovers.save(session, rover)
        await session.commit()
        await self._bus.publish(MissionEvent(
            type=EventType.ACTIVITY_REFUSED,
            stream=settings.telemetry_stream,
            mission_id=mission_id,
            rover_id=rover.id,
            payload={"activity": cmd.type.value, "x": cmd.target_x, "y": cmd.target_y, "reason": reason,
                     "sol": rover.sol_state.sol, "rover_name": rover.name, **extra},
        ))
        log.info("activity_refused", rover=rover.name, activity=cmd.type.value, reason=reason)

    async def _rest(self, session: AsyncSession, mission_id: str, rover: Rover, reason: str) -> None:
        """End the sol: park in a rest/charge phase, then start the next sol."""
        ended = rover.sol_state.sol
        steps = rover.sol_state.steps_this_sol
        rover.state = RoverState.CHARGING
        await self._rovers.save(session, rover)
        await session.commit()
        await self._bus.publish(MissionEvent(
            type=EventType.SOL_ENDED,
            stream=settings.telemetry_stream,
            mission_id=mission_id,
            rover_id=rover.id,
            payload={"sol": ended, "drive_steps": steps, "reason": reason,
                     "battery_pct": rover.battery_pct, "rover_name": rover.name},
        ))
        await asyncio.sleep(settings.sol_rest_seconds)
        gained = apply_rest(rover)
        rover.state = RoverState.IDLE
        await self._rovers.save(session, rover)
        await session.commit()
        await self._bus.publish(MissionEvent(
            type=EventType.SOL_STARTED,
            stream=settings.telemetry_stream,
            mission_id=mission_id,
            rover_id=rover.id,
            payload={"sol": rover.sol_state.sol, "recharged": gained,
                     "battery_pct": rover.battery_pct, "rover_name": rover.name},
        ))
        log.info("sol_rest", rover=rover.name, sol=ended, reason=reason, recharged=gained)

    async def _replan_after_reverse(
        self, mission_id: str, mission: Mission, scope: set[str] | None, rover: Rover, env: Environment, reason: str
    ) -> list[PlanStep] | None:
        """After backing off a steep cell, plan the rest of the rover's objectives from where it is
        now, so it does not drive straight back onto the slope. None keeps the original step."""
        cmds = self._fps.replan_commands(rover, self._replan_scope(mission, scope), env.grid)
        if not cmds:
            return None
        steps = [PlanStep(sequence=i, command=c, rationale="FPS steep-slope replan") for i, c in enumerate(cmds)]
        await self._bus.publish(MissionEvent(
            type=EventType.REPLAN_TRIGGERED,
            stream=settings.mission_stream,
            mission_id=mission_id,
            rover_id=rover.id,
            payload={"reason": reason, "new_steps": len(steps)},
        ))
        return steps

    @staticmethod
    def _blocks_route(change: TerrainChange, ahead: list[PlanStep], env: Environment) -> bool:
        """Whether a terrain change blocks the rest of the route.

        A fracture or a blocking edit on the route always does. An eruption does too under
        the random geyser model; under the pressure model only if the vent is still
        erupting (within the forecast margin) when the rover gets there, since a vent far
        ahead will usually have gone dormant again by then.
        """
        route = [(s.command.target_x, s.command.target_y) for s in ahead if s.command.target_x is not None]
        here = (change.x, change.y)
        if here not in route:
            return False
        if change.event_type == EventType.ICE_FRACTURE:
            return True
        if change.event_type == EventType.TERRAIN_EDITED:
            return bool(change.payload.get("blocks"))
        if change.event_type != EventType.GEYSER_ERUPTION:
            return False
        cell = env.grid.get_cell(*here)
        if not physics.pressure_model() or cell is None:
            return True
        return physics.erupting_near(cell, route.index(here) + 1)

    def live_environment(self, mission_id: str) -> Environment | None:
        """The shared environment rovers are driving in, or None when none is running."""
        return self._envs.get(mission_id)

    async def _terrain_step(
        self, session: AsyncSession, env: Environment, mission_id: str, rover_id: str
    ) -> list[TerrainChange]:
        """Advance the mission's terrain clock if a tick is due, then return the terrain
        changes this rover has not seen yet (including ones made on other rovers' ticks)."""
        if self._envs.tick_due(mission_id):
            changes = self._terrain.tick(env, mission_id, rover_id)
            if changes:
                self._envs.record(mission_id, changes)
                await self._envs.save(session, mission_id, env)
                for change in changes:
                    await self._bus.publish(MissionEvent(
                        type=change.event_type,
                        stream=settings.telemetry_stream,
                        mission_id=mission_id,
                        rover_id=rover_id,
                        payload=change.payload | {"description": change.description,
                                                   "x": change.x, "y": change.y},
                    ))
        return self._envs.unseen(mission_id, rover_id)

    @staticmethod
    def _anomaly_payload(anomaly: Anomaly, rover: Rover) -> dict:
        # x/y/rover_name let the hazard service place the anomaly on the shared map.
        return {
            "anomaly_id": anomaly.id, "type": anomaly.type.value, "severity": anomaly.severity.value,
            "x": anomaly.x, "y": anomaly.y, "rover_name": rover.name, "instrument": anomaly.instrument,
        }

    async def _publish_reroute(self, mission_id: str, rover: Rover, rr: Reroute) -> None:
        sources = self._hazards.sources(mission_id, rr.avoided) if self._hazards is not None else []
        await self._bus.publish(MissionEvent(
            type=EventType.HAZARD_REROUTED,
            stream=settings.telemetry_stream,
            mission_id=mission_id,
            rover_id=rover.id,
            payload={
                "from": [rover.x, rover.y],
                "end": list(rr.end),
                "avoided": [list(c) for c in rr.avoided],
                "extra_steps": rr.extra_steps,
                "exposure_before": rr.exposure_before,
                "exposure_after": rr.exposure_after,
                "sources": sources,
                "shared": any(name != rover.name for name in sources),
                "rover_name": rover.name,
            },
        ))
        log.info("hazard_reroute", rover=rover.name, avoided=rr.avoided,
                 extra_steps=rr.extra_steps, sources=sources)

    async def _publish_opportunity(self, mission_id: str, rover: Rover, opp: Opportunity) -> None:
        await self._bus.publish(MissionEvent(
            type=EventType.OPPORTUNISTIC_SCIENCE,
            stream=settings.telemetry_stream,
            mission_id=mission_id,
            rover_id=rover.id,
            payload={
                "x": opp.x, "y": opp.y,
                "kind": opp.kind,
                "reason": opp.reason,
                "off_path": opp.off_path,
                "budget": rover.deviation_budget,
                "extra_steps": opp.extra_steps,
                "battery_cost": opp.battery_cost,
                "rejoin": list(opp.rejoin),
                "score": opp.score,
                "from": [rover.x, rover.y],
            },
        ))
        log.info(
            "opportunistic_detour", rover=rover.name, target=(opp.x, opp.y),
            kind=opp.kind, off_path=opp.off_path, extra_steps=opp.extra_steps,
        )

    async def _execute_plan(self, mission_id: str, plan_id: str) -> None:
        """Background task — owns its own DB session for the full execution lifetime."""
        log.info("execute_plan_start", plan_id=plan_id, mission_id=mission_id)
        try:
            await self._run_plan_loop(mission_id, plan_id)
        except Exception:
            log.exception("execute_plan_error", plan_id=plan_id, mission_id=mission_id)
            raise

    async def _run_plan_loop(self, mission_id: str, plan_id: str) -> None:
        async with self._session_factory() as session:
            plan = await self._plans.get(session, plan_id)
            if not plan:
                log.warning("execute_plan_no_plan", plan_id=plan_id)
                return
            # A rover parked for an onboard activity finishes it before driving again.
            while plan.rover_id in self._held:
                await asyncio.sleep(0.25)
            self._executing[plan.rover_id] = plan_id
            try:
                await self._drive_plan(session, mission_id, plan_id, plan)
                # The last activity's rover save is only flushed (a sample at an objective
                # already marked reached triggers no later commit); without this it is
                # rolled back with the session and the rover stays "sampling".
                await session.commit()
            finally:
                self._envs.release(mission_id, plan.rover_id)
                if self._executing.get(plan.rover_id) == plan_id:
                    self._executing.pop(plan.rover_id, None)
                    self._live.pop(plan.rover_id, None)

    async def _drive_plan(self, session: AsyncSession, mission_id: str, plan_id: str, plan: Plan) -> None:
        mission = await self._missions.get(session, mission_id)
        if not mission:
            log.warning("execute_plan_no_mission", mission_id=mission_id)
            return

        env_repo = EnvironmentRepository()
        env = await self._envs.acquire(session, mission, plan.rover_id)
        if not env:
            log.warning("execute_plan_no_env", env_id=mission.environment_id)
            return

        rover = await self._rovers.get(session, plan.rover_id)
        if not rover:
            log.warning("execute_plan_no_rover", rover_id=plan.rover_id)
            return
        self._live[rover.id] = rover
        detours = 0
        # A coordinated plan covers only the objectives assigned to this rover; FPS replans
        # must stay within them instead of re-routing through other rovers' work.
        scope: set[str] | None = set(plan.metadata.get("assigned_objectives") or []) or None
        await self._attach_hazards(session, env, mission_id)
        seen_hazards = -1  # check the route against the hazard map before the first move

        log.info(
            "execute_plan_ready",
            plan_id=plan_id, rover=rover.name,
            steps=len(plan.steps), rover_pos=(rover.x, rover.y),
        )

        anomalies: list[Anomaly] = []

        # Resume from the rover's current position only when it has already moved
        # (steps_taken > 0). A fresh rover always starts from step 0, even if its
        # spawn point happens to match a later waypoint in the plan (e.g. return_to_base).
        resume_idx = 0
        if rover.steps_taken > 0:
            for i, step in enumerate(plan.steps):
                if (step.command.type == CommandType.MOVE
                        and step.command.target_x == rover.x
                        and step.command.target_y == rover.y):
                    resume_idx = i + 1

        log.info("execute_plan_resume", resume_idx=resume_idx, total_steps=len(plan.steps))

        pending = list(plan.steps[resume_idx:])
        idx = 0
        while idx < len(pending):
            step = pending[idx]

            # Non-operational state: FPS already decided last iteration; honour it.
            if not rover.is_operational:
                log.info(
                    "execute_plan_halted",
                    rover_state=rover.state.value, step=step.sequence,
                )
                break

            # ── Shared hazard map (V5): reroute when a new hazard lies ahead ─
            version = self._hazard_version(mission_id)
            if step.command.type == CommandType.MOVE and version != seen_hazards:
                seen_hazards = version
                rr = find_reroute(rover, env, pending, idx, mission.objectives)
                if rr:
                    pending = pending[:idx] + rr.steps + pending[idx + rr.skip:]
                    step = pending[idx]
                    rover.hazard_reroutes += 1
                    await self._rovers.save(session, rover)
                    await session.commit()
                    await self._publish_reroute(mission_id, rover, rr)

            # ── Resource budget (V5): rest to a new sol, or refuse, before acting ─
            if await self._resource_gate(session, mission_id, rover, env, step) == "skip":
                idx += 1
                continue

            cmd, anomaly = await self._executor.execute(step.command, rover, env, session)
            if cmd.type == CommandType.MOVE and cmd.status == CommandStatus.COMPLETED:
                rover.sol_state.steps_this_sol += 1
            await self._rovers.save(session, rover)

            # Reveal terrain around the rover's new position after every move.
            await self._reveal(session, env, mission_id, rover.id, rover.x, rover.y)

            if anomaly:
                anomalies.append(anomaly)
                await self._anomalies.append(session, anomaly)
                await self._bus.publish(MissionEvent(
                    type=EventType.ANOMALY_DETECTED,
                    stream=settings.anomaly_stream,
                    mission_id=mission_id,
                    rover_id=rover.id,
                    payload=self._anomaly_payload(anomaly, rover),
                ))

                # ── Fault Protection System ──────────────────────────────
                fps_result = self._fps.handle(
                    rover, anomaly, self._replan_scope(mission, scope), env.grid
                )

                await self._bus.publish(MissionEvent(
                    type=EventType.FPS_RULE_TRIGGERED,
                    stream=settings.telemetry_stream,
                    mission_id=mission_id,
                    rover_id=rover.id,
                    payload={
                        "anomaly_type": anomaly.type.value,
                        "action": fps_result.action.value,
                        "reason": fps_result.reason,
                        "streak": rover.anomaly_streak,
                    },
                ))

                if fps_result.action == FPSAction.SAFE_MODE:
                    rover.state = RoverState.SAFE_MODE
                    rover.safe_mode_reason = fps_result.reason
                    await self._rovers.save(session, rover)
                    await session.commit()
                    await self._bus.publish(MissionEvent(
                        type=EventType.SAFE_MODE_ENTERED,
                        stream=settings.telemetry_stream,
                        mission_id=mission_id,
                        rover_id=rover.id,
                        payload={"reason": fps_result.reason},
                    ))
                    log.warning(
                        "fps_safe_mode_entered",
                        rover=rover.name, reason=fps_result.reason,
                    )
                    break

                if fps_result.action == FPSAction.CONTINUE:
                    anomaly.resolve(fps_result.resolution)
                    await self._anomalies.resolve(
                        session, anomaly.id, fps_result.resolution.value
                    )
                    await session.commit()
                    # Fall through: advance idx normally below.

                elif fps_result.action == FPSAction.RETRY:
                    # Restore IDLE so the executor can run the step again.
                    rover.state = RoverState.IDLE
                    await self._rovers.save(session, rover)
                    await session.commit()
                    await asyncio.sleep(1.0)
                    # Do NOT advance idx — same step will be retried.
                    continue

                elif fps_result.action == FPSAction.REVERSE:
                    if rover.path_history:
                        px, py = rover.path_history[-1]
                        reverse_cmd = Command(
                            mission_id=mission_id,
                            rover_id=rover.id,
                            type=CommandType.MOVE,
                            sequence=-1,
                            target_x=px,
                            target_y=py,
                        )
                        rover.state = RoverState.IDLE
                        await self._rovers.save(session, rover)
                        await session.commit()
                        await self._executor.execute(reverse_cmd, rover, env, session)
                        await self._rovers.save(session, rover)
                        await self._reveal(session, env, mission_id, rover.id, rover.x, rover.y)
                    anomaly.resolve(fps_result.resolution)
                    await self._anomalies.resolve(
                        session, anomaly.id, fps_result.resolution.value
                    )
                    rover.state = RoverState.IDLE
                    await self._rovers.save(session, rover)
                    await session.commit()
                    if fps_result.replan_after:
                        new_steps = await self._replan_after_reverse(mission_id, mission, scope, rover, env, fps_result.reason)
                        if new_steps:
                            pending, idx = new_steps, 0
                    # Retry the original step (do NOT advance idx), or start the replan.
                    continue

                elif fps_result.action == FPSAction.REPLAN:
                    # Swap remaining steps for the freshly computed commands.
                    new_steps = [
                        PlanStep(
                            sequence=i,
                            command=c,
                            rationale="FPS replan",
                        )
                        for i, c in enumerate(fps_result.new_commands)
                    ]
                    pending = new_steps
                    idx = 0
                    anomaly.resolve(fps_result.resolution)
                    await self._anomalies.resolve(
                        session, anomaly.id, fps_result.resolution.value
                    )
                    rover.state = RoverState.IDLE
                    await self._rovers.save(session, rover)
                    await session.commit()
                    await self._bus.publish(MissionEvent(
                        type=EventType.REPLAN_TRIGGERED,
                        stream=settings.mission_stream,
                        mission_id=mission_id,
                        rover_id=rover.id,
                        payload={"reason": fps_result.reason, "new_steps": len(new_steps)},
                    ))
                    log.info(
                        "fps_replanned",
                        rover=rover.name,
                        reason=fps_result.reason,
                        new_steps=len(new_steps),
                    )
                    continue
            else:
                # Clean step — reset the anomaly streak.
                self._fps.reset_streak(rover)

            # ── Dynamic terrain tick (V4) ────────────────────────────────
            terrain_changes = await self._terrain_step(session, env, mission_id, rover.id)
            if terrain_changes:
                for change in terrain_changes:
                    # If an ice fracture or geyser eruption blocks the planned path,
                    # synthesise a PATH_BLOCKED anomaly so the FPS can replan.
                    if self._blocks_route(change, pending[idx:], env):
                        from core.models.anomaly import Anomaly, AnomalyType, AnomalySeverity
                        path_anomaly = Anomaly(
                            type=AnomalyType.PATH_BLOCKED,
                            severity=AnomalySeverity.HIGH,
                            mission_id=mission_id,
                            rover_id=rover.id,
                            x=change.x, y=change.y,
                            description=change.description,
                        )
                        await self._anomalies.append(session, path_anomaly)
                        await self._bus.publish(MissionEvent(
                            type=EventType.ANOMALY_DETECTED,
                            stream=settings.anomaly_stream,
                            mission_id=mission_id,
                            rover_id=rover.id,
                            payload=self._anomaly_payload(path_anomaly, rover),
                        ))
                        fps_result = self._fps.handle(
                            rover, path_anomaly, self._replan_scope(mission, scope), env.grid
                        )
                        if fps_result.action == FPSAction.REPLAN and fps_result.new_commands:
                            new_steps = [
                                PlanStep(sequence=i, command=c, rationale="terrain replan")
                                for i, c in enumerate(fps_result.new_commands)
                            ]
                            pending = new_steps
                            idx = 0
                            path_anomaly.resolve(fps_result.resolution)
                            await self._anomalies.resolve(
                                session, path_anomaly.id, fps_result.resolution.value
                            )
                            await self._bus.publish(MissionEvent(
                                type=EventType.REPLAN_TRIGGERED,
                                stream=settings.mission_stream,
                                mission_id=mission_id,
                                rover_id=rover.id,
                                payload={"reason": fps_result.reason,
                                         "new_steps": len(new_steps)},
                            ))
                            # Restart the loop from step 0 of the new plan so that
                            # pending[0] is not skipped by the idx += 1 below.
                            continue

            # Mark objectives completed when rover reaches a target position.
            await self._mark_reached(session, mission, rover)

            # ── Opportunistic science (V5) ───────────────────────────────
            if (
                cmd.type == CommandType.MOVE
                and cmd.status == CommandStatus.COMPLETED
                and not step.command.payload.get("opportunistic")
                and rover.is_operational
                and detours < settings.opportunistic_max_per_plan
            ):
                investigated = self._investigated.setdefault(mission_id, set())
                cache_full = await self._samples.count_held(session, rover.id) >= rover.budget.sample_slots
                opp = find_opportunity(rover, env, pending, idx, mission.objectives, investigated, cache_full)
                if opp:
                    detours += 1
                    investigated.add((opp.x, opp.y))
                    pending = pending[: idx + 1] + opp.steps + pending[idx + 1 + opp.skip:]
                    rover.opportunistic_detours += 1
                    await self._rovers.save(session, rover)
                    await session.commit()
                    await self._publish_opportunity(mission_id, rover, opp)

            idx += 1

        log.info("execute_plan_done", plan_id=plan_id, rover_pos=(rover.x, rover.y))

        # ── AEGIS autonomous continuation ────────────────────────────────
        # When the rover exhausts its assigned plan and is still operational,
        # use AEGIS scoring to pick the next science target automatically
        # (semi/fully autonomous) or propose it for ground control (supervised).
        if (
            rover.is_operational
            and rover.autonomy_level != AutonomyLevel.SUPERVISED
            and rover.aegis_objectives_generated < settings.aegis_max_auto_objectives
        ):
            aegis_steps = await self._aegis_extend(
                session, mission, rover, env, mission_id, env_repo
            )
            if aegis_steps:
                if scope is not None:
                    scope.add(mission.objectives[-1].id)   # the objective AEGIS just created for this rover
                # Run AEGIS steps through the same full execution loop (reuse pending/idx).
                pending = aegis_steps
                idx = 0
                while idx < len(pending):
                    step = pending[idx]
                    if not rover.is_operational:
                        break

                    if await self._resource_gate(session, mission_id, rover, env, step) == "skip":
                        idx += 1
                        continue
                    cmd, anomaly = await self._executor.execute(step.command, rover, env, session)
                    if cmd.type == CommandType.MOVE and cmd.status == CommandStatus.COMPLETED:
                        rover.sol_state.steps_this_sol += 1
                    await self._rovers.save(session, rover)
                    await self._reveal(session, env, mission_id, rover.id, rover.x, rover.y)

                    if anomaly:
                        anomalies.append(anomaly)
                        await self._anomalies.append(session, anomaly)
                        await self._bus.publish(MissionEvent(
                            type=EventType.ANOMALY_DETECTED,
                            stream=settings.anomaly_stream,
                            mission_id=mission_id,
                            rover_id=rover.id,
                            payload=self._anomaly_payload(anomaly, rover),
                        ))
                        fps_result = self._fps.handle(rover, anomaly, self._replan_scope(mission, scope), env.grid)
                        await self._bus.publish(MissionEvent(
                            type=EventType.FPS_RULE_TRIGGERED,
                            stream=settings.telemetry_stream,
                            mission_id=mission_id,
                            rover_id=rover.id,
                            payload={
                                "anomaly_type": anomaly.type.value,
                                "action": fps_result.action.value,
                                "reason": fps_result.reason,
                                "streak": rover.anomaly_streak,
                            },
                        ))
                        if fps_result.action == FPSAction.SAFE_MODE:
                            rover.state = RoverState.SAFE_MODE
                            rover.safe_mode_reason = fps_result.reason
                            await self._rovers.save(session, rover)
                            await session.commit()
                            break
                        elif fps_result.action == FPSAction.CONTINUE:
                            anomaly.resolve(fps_result.resolution)
                            await self._anomalies.resolve(session, anomaly.id, fps_result.resolution.value)
                            await session.commit()
                        elif fps_result.action == FPSAction.RETRY:
                            rover.state = RoverState.IDLE
                            await self._rovers.save(session, rover)
                            await session.commit()
                            await asyncio.sleep(1.0)
                            continue
                        elif fps_result.action == FPSAction.REVERSE:
                            if rover.path_history:
                                px, py = rover.path_history[-1]
                                reverse_cmd = Command(
                                    mission_id=mission_id, rover_id=rover.id,
                                    type=CommandType.MOVE, sequence=-1,
                                    target_x=px, target_y=py,
                                )
                                rover.state = RoverState.IDLE
                                await self._rovers.save(session, rover)
                                await session.commit()
                                await self._executor.execute(reverse_cmd, rover, env, session)
                                await self._rovers.save(session, rover)
                                await self._reveal(session, env, mission_id, rover.id, rover.x, rover.y)
                            anomaly.resolve(fps_result.resolution)
                            await self._anomalies.resolve(session, anomaly.id, fps_result.resolution.value)
                            rover.state = RoverState.IDLE
                            await self._rovers.save(session, rover)
                            await session.commit()
                            if fps_result.replan_after:
                                new_steps = await self._replan_after_reverse(mission_id, mission, scope, rover, env, fps_result.reason)
                                if new_steps:
                                    pending, idx = new_steps, 0
                            continue
                        elif fps_result.action == FPSAction.REPLAN:
                            new_steps = [
                                PlanStep(sequence=i, command=c, rationale="AEGIS FPS replan")
                                for i, c in enumerate(fps_result.new_commands)
                            ]
                            pending = new_steps
                            idx = 0
                            anomaly.resolve(fps_result.resolution)
                            await self._anomalies.resolve(session, anomaly.id, fps_result.resolution.value)
                            rover.state = RoverState.IDLE
                            await self._rovers.save(session, rover)
                            await session.commit()
                            continue
                    else:
                        self._fps.reset_streak(rover)

                    await self._terrain_step(session, env, mission_id, rover.id)

                    await self._mark_reached(session, mission, rover)

                    idx += 1

        elif (
            rover.is_operational
            and rover.autonomy_level == AutonomyLevel.SUPERVISED
            and rover.aegis_objectives_generated < settings.aegis_max_auto_objectives
        ):
            target = select_target(rover, env.grid, AutonomyLevel.SUPERVISED)
            if target:
                self._aegis_proposals[rover.id] = target
                await self._bus.publish(MissionEvent(
                    type=EventType.AEGIS_TARGET_PROPOSED,
                    stream=settings.mission_stream,
                    mission_id=mission_id,
                    rover_id=rover.id,
                    payload={
                        "x": target.x, "y": target.y,
                        "score": round(target.score, 3),
                        "reason": target.reason,
                    },
                ))
                log.info(
                    "aegis_proposal_pending",
                    rover=rover.name,
                    target=(target.x, target.y),
                    reason=target.reason,
                )

        # Final objective check — guards against objectives whose matching step was
        # skipped by a terrain-replan or whose loop iteration exited early.
        await self._mark_reached(session, mission, rover)

        # Final mission completion check (another rover may already have completed it).
        if mission.status != MissionStatus.COMPLETED and all(o.completed for o in mission.objectives):
            mission.complete()
            await self._missions.save(session, mission)
            await session.commit()
            await self._bus.publish(MissionEvent(
                type=EventType.MISSION_COMPLETED,
                stream=settings.mission_stream,
                mission_id=mission_id,
            ))
