"""Tests for Dynamic Replanning with Shared Hazard Maps (V5)."""
import asyncio

import pytest
from httpx import AsyncClient, ASGITransport

from core.config import settings
from core.database import AsyncSessionLocal
from core.models.anomaly import AnomalySeverity, AnomalyType
from core.models.command import Command, CommandType
from core.models.environment import Cell, Environment, Grid, TerrainType
from core.models.hazard import HazardMark, aggregate, compute_penalties, mark_penalty
from core.models.mission import Objective, ObjectiveType
from core.models.plan import PlanStep
from core.models.rover import Rover
from core.repositories import EnvironmentRepository
from services.planning_service.astar import astar
from services.planning_service.schemas import PlanRequest
from services.planning_service.service import AStarPlanner
from services.simulation_service.hazard_reroute import find_reroute
from services.simulation_service.opportunistic import find_opportunity
from main import app


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac


def _grid(size: int = 10) -> Grid:
    cells = [[Cell(x=x, y=y, terrain=TerrainType.FLAT, revealed=True) for x in range(size)] for y in range(size)]
    return Grid(width=size, height=size, cells=cells)


def _mark(x: int, y: int, t: AnomalyType = AnomalyType.WHEEL_STUCK, rover: str = "Alpha") -> HazardMark:
    return HazardMark(mission_id="m", x=x, y=y, anomaly_type=t, severity=AnomalySeverity.MEDIUM,
                      rover_id=rover.lower(), rover_name=rover, penalty=mark_penalty(t, AnomalySeverity.MEDIUM))


def _moves(rover: Rover, points: list[tuple[int, int]]) -> list[PlanStep]:
    return [
        PlanStep(sequence=i, estimated_battery_cost=10.0,
                 command=Command(mission_id="m", rover_id=rover.id, type=CommandType.MOVE, target_x=x, target_y=y))
        for i, (x, y) in enumerate(points)
    ]


class TestPenalties:
    def test_mark_spreads_to_neighbours_and_caps(self):
        stuck = mark_penalty(AnomalyType.WHEEL_STUCK, AnomalySeverity.MEDIUM)
        p = compute_penalties([_mark(4, 4)])
        assert p[(4, 4)] == stuck
        assert p[(5, 5)] == round(stuck * settings.hazard_spread_factor, 2)
        assert (6, 4) not in p
        many = compute_penalties([_mark(4, 4) for _ in range(10)])
        assert many[(4, 4)] == settings.hazard_max_penalty

    def test_non_terrain_anomalies_teach_nothing(self):
        assert mark_penalty(AnomalyType.COMM_LOSS, AnomalySeverity.HIGH) == 0.0
        assert compute_penalties([_mark(1, 1, AnomalyType.LOW_BATTERY)]) == {}

    def test_aggregate_attributes_rovers(self):
        marks = [_mark(2, 2, rover="Alpha"), _mark(2, 2, AnomalyType.ENERGY_SPIKE, rover="Beta")]
        cells = aggregate(marks, compute_penalties(marks))
        top = cells[0]
        assert (top.x, top.y, top.marks) == (2, 2, 2)
        assert set(top.rovers) == {"Alpha", "Beta"} and set(top.types) == {"wheel_stuck", "energy_spike"}


class TestHazardAwarePlanning:
    def test_astar_steers_around_hazard(self):
        grid = _grid()
        straight, _ = astar(grid, (0, 0), (6, 0))
        assert (3, 0) in straight
        grid.attach_hazards(compute_penalties([_mark(3, 0)]))
        around, _ = astar(grid, (0, 0), (6, 0))
        assert (3, 0) not in around
        ignored, _ = astar(grid, (0, 0), (6, 0), use_hazards=False)
        assert (3, 0) in ignored

    def test_shared_dict_is_seen_live(self):
        grid = _grid()
        shared: dict[tuple[int, int], float] = {}
        grid.attach_hazards(shared)
        shared.update(compute_penalties([_mark(3, 0)]))
        assert grid.hazard_at(3, 0) == mark_penalty(AnomalyType.WHEEL_STUCK, AnomalySeverity.MEDIUM)

    async def test_planner_records_avoidance(self):
        grid = _grid()
        grid.attach_hazards(compute_penalties([_mark(3, 0)]))
        obj = Objective(type=ObjectiveType.REACH_WAYPOINT, target_x=6, target_y=0)
        plan = await AStarPlanner().plan(
            PlanRequest(mission_id="m", rover_id="r", start_x=0, start_y=0), grid, [obj])
        info = plan.metadata["hazard_avoidance"]
        assert [3, 0] in info["avoided"] and info["extra_steps"] >= 2
        assert "avoiding" in plan.steps[0].rationale


    def test_stuck_cell_outweighs_rough_detour(self):
        grid = _grid()
        for row in grid.cells:
            for c in row:
                c.terrain = TerrainType.ROCKY
        grid.attach_hazards(compute_penalties([_mark(3, 1)]))
        path, _ = astar(grid, (0, 1), (6, 1))
        assert (3, 1) not in path


class TestFindReroute:
    def _setup(self) -> tuple[Rover, Environment, list[PlanStep]]:
        rover = Rover(name="Beta", mission_id="m", x=0, y=0)
        env = Environment(id="e", grid=_grid())
        return rover, env, _moves(rover, [(x, 0) for x in range(1, 9)])

    def test_reroutes_around_hazard_ahead(self):
        rover, env, pending = self._setup()
        env.grid.attach_hazards(compute_penalties([_mark(4, 0)]))
        rr = find_reroute(rover, env, pending, 0, [])
        assert rr is not None and (4, 0) in rr.avoided
        assert rr.end == (8, 0) and rr.exposure_after < rr.exposure_before
        cells = [(s.command.target_x, s.command.target_y) for s in rr.steps]
        assert (4, 0) not in cells and cells[-1] == (8, 0)
        assert all(s.command.payload.get("hazard_reroute") for s in rr.steps)
        for (ax, ay), (bx, by) in zip([(0, 0)] + cells, cells):
            assert abs(ax - bx) + abs(ay - by) == 1

    def test_ignores_penalties_below_threshold(self):
        rover, env, pending = self._setup()
        env.grid.attach_hazards(compute_penalties([_mark(4, 0, AnomalyType.SENSOR_FAULT)]))
        assert find_reroute(rover, env, pending, 0, []) is None

    def test_stops_at_objective_cell(self):
        rover, env, pending = self._setup()
        env.grid.attach_hazards(compute_penalties([_mark(5, 0)]))
        objective = Objective(type=ObjectiveType.REACH_WAYPOINT, target_x=3, target_y=0)
        # The hazard lies beyond the objective: this stretch ends at (3, 0) and is clean.
        assert find_reroute(rover, env, pending, 0, [objective]) is None

    def test_respects_max_extra_steps(self, monkeypatch):
        monkeypatch.setattr(settings, "hazard_reroute_max_extra_steps", 1)
        rover, env, pending = self._setup()
        env.grid.attach_hazards(compute_penalties([_mark(4, 0)]))
        assert find_reroute(rover, env, pending, 0, []) is None

    def test_opportunistic_detour_avoids_hazard(self):
        rover = Rover(name="Beta", mission_id="m", x=0, y=0, battery=1000.0, deviation_budget=3)
        env = Environment(id="e", grid=_grid())
        env.grid.get_cell(4, 2).has_sample = True
        pending = _moves(rover, [(0, 0)] + [(x, 0) for x in range(1, 10)])
        assert find_opportunity(rover, env, pending, 0, [], set()) is not None
        env.grid.attach_hazards(compute_penalties([_mark(4, 2)]))
        assert find_opportunity(rover, env, pending, 0, [], set()) is None


class TestSharedHazardRun:
    async def test_rover_reroutes_around_another_rovers_hazard(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.0)
        monkeypatch.setattr(settings, "comm_delay_seconds", 0.0)
        monkeypatch.setattr(settings, "terrain_fracture_prob_per_tick", 0.0)
        monkeypatch.setattr(settings, "terrain_geyser_flip_prob", 0.0)
        monkeypatch.setattr(settings, "opportunistic_deviation_budget", 0)
        sim = app.state.simulation_service
        monkeypatch.setattr(sim._executor._anomaly_engine, "check", lambda *a, **k: None)

        r = await client.post("/api/v1/missions/", json={
            "name": "Hazard share", "grid_width": 12, "grid_height": 12,
            "objectives": [{"type": "reach_waypoint", "target_x": 8, "target_y": 0, "priority": 1}],
        })
        mission = r.json()
        mission_id = mission["id"]
        async with AsyncSessionLocal() as session:
            repo = EnvironmentRepository()
            env = await repo.get(session, mission["environment_id"])
            for row in env.grid.cells:
                for c in row:
                    c.terrain, c.elevation, c.revealed, c.has_sample, c.science_value = (
                        TerrainType.FLAT, 0.0, True, False, 0.0)
                    c.fallout = 0.0
            await repo.save(session, env)
            await session.commit()

        await client.post(f"/api/v1/missions/{mission_id}/start")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission_id, "name": "Beta"})).json()
        plan = (await client.post("/api/v1/planning/auto", json={
            "mission_id": mission_id, "rover_id": rover["id"], "start_x": 0, "start_y": 0, "planner": "astar",
        })).json()
        assert [4, 0] in [[s["command"]["target_x"], s["command"]["target_y"]] for s in plan["steps"]]

        # Another rover gets stuck at (4, 0) after Beta's plan was made.
        hazards = app.state.hazard_service
        async with AsyncSessionLocal() as session:
            await hazards.record(session, HazardMark(
                mission_id=mission_id, x=4, y=0, anomaly_type=AnomalyType.WHEEL_STUCK,
                severity=AnomalySeverity.MEDIUM, rover_id="alpha", rover_name="Alpha", penalty=8.0))

        await client.post("/api/v1/simulation/run", json={"mission_id": mission_id, "plan_id": plan["id"]})
        for _ in range(200):
            status = (await client.get(f"/api/v1/simulation/{mission_id}/status")).json()
            if not status["running"]:
                break
            await asyncio.sleep(0.05)

        beta = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()
        assert (beta["x"], beta["y"]) == (8, 0)
        assert [4, 0] not in beta["path_history"]
        assert beta["hazard_reroutes"] == 1

        events = (await client.get(f"/api/v1/telemetry/events/{mission_id}", params={"limit": 500})).json()
        reroutes = [e for e in events if e["payload"].get("event_type") == "hazard.rerouted"]
        assert len(reroutes) == 1
        assert reroutes[0]["payload"]["sources"] == ["Alpha"] and reroutes[0]["payload"]["shared"] is True

        explained = (await client.get(f"/api/v1/explain/plan/{plan['id']}")).json()
        assert len(explained["hazard_reroutes"]) == 1
        assert "Hazard reroutes" in explained["llm_context"]

    async def test_new_plan_is_hazard_aware_and_persists_metadata(self, client: AsyncClient):
        r = await client.post("/api/v1/missions/", json={
            "name": "Hazard plan", "grid_width": 12, "grid_height": 12,
            "objectives": [{"type": "reach_waypoint", "target_x": 8, "target_y": 0, "priority": 1}],
        })
        mission = r.json()
        async with AsyncSessionLocal() as session:
            repo = EnvironmentRepository()
            env = await repo.get(session, mission["environment_id"])
            for row in env.grid.cells:
                for c in row:
                    c.terrain, c.elevation = TerrainType.FLAT, 0.0
                    c.fallout = 0.0
            await repo.save(session, env)
            await session.commit()
            await app.state.hazard_service.record(session, HazardMark(
                mission_id=mission["id"], x=4, y=0, anomaly_type=AnomalyType.WHEEL_STUCK,
                severity=AnomalySeverity.MEDIUM, rover_id="alpha", rover_name="Alpha", penalty=8.0))
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission["id"], "name": "B"})).json()
        plan = (await client.post("/api/v1/planning/auto", json={
            "mission_id": mission["id"], "rover_id": rover["id"], "start_x": 0, "start_y": 0, "planner": "astar",
        })).json()
        assert [4, 0] not in [[s["command"]["target_x"], s["command"]["target_y"]] for s in plan["steps"]]
        explained = (await client.get(f"/api/v1/explain/plan/{plan['id']}")).json()
        assert [4, 0] in explained["hazard_avoidance"]["avoided"]
        assert "Shared hazard map at planning time" in explained["llm_context"]
