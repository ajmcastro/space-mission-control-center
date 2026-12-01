"""Tests for Opportunistic Science (V5): detour detection, splicing and the end-to-end flow."""
import asyncio

import pytest
from httpx import AsyncClient, ASGITransport

from core.config import settings
from core.database import AsyncSessionLocal
from core.models.command import Command, CommandType
from core.models.environment import Cell, Environment, Grid, TerrainType
from core.models.mission import Objective, ObjectiveType
from core.models.plan import PlanStep
from core.models.rover import Rover
from core.repositories import EnvironmentRepository
from services.simulation_service.opportunistic import find_opportunity
from main import app


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac


def _env(size: int = 10) -> Environment:
    cells = [[Cell(x=x, y=y, terrain=TerrainType.FLAT, revealed=True) for x in range(size)] for y in range(size)]
    return Environment(id="opp-env", name="opp", grid=Grid(width=size, height=size, cells=cells))


def _route(rover: Rover, points: list[tuple[int, int]], then_sample_at: tuple[int, int] | None = None) -> list[PlanStep]:
    steps = [
        PlanStep(sequence=i, estimated_battery_cost=10.0,
                 command=Command(mission_id="m", rover_id=rover.id, type=CommandType.MOVE, target_x=x, target_y=y))
        for i, (x, y) in enumerate(points)
    ]
    if then_sample_at:
        steps.insert(len(steps) // 2, PlanStep(
            sequence=99, command=Command(mission_id="m", rover_id=rover.id, type=CommandType.COLLECT_SAMPLE,
                                         target_x=then_sample_at[0], target_y=then_sample_at[1])))
    return steps


def _setup(budget: int = 3, battery: float = 1000.0) -> tuple[Rover, Environment, list[PlanStep]]:
    rover = Rover(name="Scout", mission_id="m", x=0, y=0, battery=battery, deviation_budget=budget)
    env = _env()
    # pending[0] is the step just executed (rover now at (0, 0) after it); route continues east.
    pending = _route(rover, [(0, 0)] + [(x, 0) for x in range(1, 10)])
    return rover, env, pending


class TestFindOpportunity:
    def test_detours_for_nearby_sample_and_rejoins_route(self):
        rover, env, pending = _setup()
        env.grid.get_cell(4, 2).has_sample = True
        opp = find_opportunity(rover, env, pending, 0, [], set())
        assert opp is not None
        assert (opp.x, opp.y, opp.kind, opp.off_path) == (4, 2, "sample", 2)
        kinds = [s.command.type for s in opp.steps]
        assert CommandType.COLLECT_SAMPLE in kinds
        last = opp.steps[-1].command
        assert (last.target_x, last.target_y) == opp.rejoin
        assert all(s.command.payload.get("opportunistic") for s in opp.steps)

        spliced = pending[:1] + opp.steps + pending[1 + opp.skip:]
        moves = [(s.command.target_x, s.command.target_y) for s in spliced if s.command.type == CommandType.MOVE]
        # The spliced route still ends where the original did, and each move is one cell.
        assert moves[-1] == (9, 0)
        for (ax, ay), (bx, by) in zip(moves, moves[1:]):
            assert max(abs(ax - bx), abs(ay - by)) <= 1

    def test_budget_limits_how_far_off_route(self):
        rover, env, pending = _setup(budget=1)
        env.grid.get_cell(4, 2).has_sample = True
        assert find_opportunity(rover, env, pending, 0, [], set()) is None

    def test_zero_budget_disables(self):
        rover, env, pending = _setup(budget=0)
        env.grid.get_cell(1, 1).has_sample = True
        assert find_opportunity(rover, env, pending, 0, [], set()) is None

    def test_high_science_feature_is_investigated(self):
        rover, env, pending = _setup()
        env.grid.get_cell(3, 1).science_value = 8.0
        opp = find_opportunity(rover, env, pending, 0, [], set())
        assert opp is not None and opp.kind == "feature"
        action = [s for s in opp.steps if s.command.type != CommandType.MOVE]
        assert action[0].command.type == CommandType.WAIT

    def test_skips_uncharted_investigated_and_objective_cells(self):
        rover, env, pending = _setup()
        env.grid.get_cell(2, 1).has_sample = True
        env.grid.get_cell(2, 1).revealed = False
        assert find_opportunity(rover, env, pending, 0, [], set()) is None
        env.grid.get_cell(2, 1).revealed = True
        assert find_opportunity(rover, env, pending, 0, [], {(2, 1)}) is None
        objective = Objective(type=ObjectiveType.COLLECT_SAMPLE, target_x=2, target_y=1)
        assert find_opportunity(rover, env, pending, 0, [objective], set()) is None

    def test_battery_reserve_blocks_detour(self):
        # 9 remaining moves at 10 each + detour must leave 25 % of 1000 in reserve.
        rover, env, pending = _setup(battery=330.0)
        env.grid.get_cell(4, 2).has_sample = True
        assert find_opportunity(rover, env, pending, 0, [], set()) is None

    def test_never_rejoins_past_a_planned_non_move_step(self):
        rover = Rover(name="Scout", mission_id="m", x=0, y=0, deviation_budget=3)
        env = _env()
        pending = _route(rover, [(0, 0), (1, 0), (2, 0)])
        pending.append(PlanStep(sequence=3, command=Command(
            mission_id="m", rover_id=rover.id, type=CommandType.COLLECT_SAMPLE, target_x=2, target_y=0)))
        pending += _route(rover, [(x, 0) for x in range(3, 10)])
        env.grid.get_cell(6, 2).has_sample = True
        opp = find_opportunity(rover, env, pending, 0, [], set())
        assert opp is None or opp.skip <= 2


class TestOpportunisticRun:
    async def test_rover_detours_and_logs_event(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.0)
        monkeypatch.setattr(settings, "comm_delay_seconds", 0.0)
        monkeypatch.setattr(settings, "terrain_fracture_prob_per_tick", 0.0)
        monkeypatch.setattr(settings, "terrain_geyser_flip_prob", 0.0)
        sim = app.state.simulation_service
        monkeypatch.setattr(sim._executor._anomaly_engine, "check", lambda *a, **k: None)

        r = await client.post("/api/v1/missions/", json={
            "name": "Opportunity", "grid_width": 12, "grid_height": 12,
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
            env.grid.get_cell(4, 2).has_sample = True
            await repo.save(session, env)
            await session.commit()

        await client.post(f"/api/v1/missions/{mission_id}/start")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission_id, "name": "Scout"})).json()
        plan = (await client.post("/api/v1/planning/auto", json={
            "mission_id": mission_id, "rover_id": rover["id"], "start_x": 0, "start_y": 0, "planner": "astar",
        })).json()
        await client.post("/api/v1/simulation/run", json={"mission_id": mission_id, "plan_id": plan["id"]})

        for _ in range(200):
            status = (await client.get(f"/api/v1/simulation/{mission_id}/status")).json()
            if not status["running"]:
                break
            await asyncio.sleep(0.05)

        events = (await client.get(f"/api/v1/telemetry/events/{mission_id}", params={"limit": 500})).json()
        opp = [e for e in events if e["type"] == "opportunistic_science"]
        assert len(opp) == 1
        assert opp[0]["payload"]["kind"] == "sample"
        assert (opp[0]["payload"]["x"], opp[0]["payload"]["y"]) == (4, 2)

        samples = (await client.get(f"/api/v1/samples/mission/{mission_id}")).json()
        assert len(samples) == 1 and samples[0]["opportunistic"] is True
        rover_after = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()
        assert rover_after["opportunistic_detours"] == 1
        assert (rover_after["x"], rover_after["y"]) == (8, 0)
        m = (await client.get(f"/api/v1/missions/{mission_id}")).json()
        assert all(o["completed"] for o in m["objectives"])

        explained = (await client.get(f"/api/v1/explain/plan/{plan['id']}")).json()
        assert len(explained["deviations"]) == 1
        assert "Opportunistic deviations" in explained["llm_context"]


class TestDeviationBudgetEndpoint:
    async def test_budget_is_uplink_gated_and_validated(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        r = await client.post("/api/v1/missions/", json={"name": "Budget"})
        mission_id = r.json()["id"]
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission_id, "name": "B"})).json()
        assert rover["deviation_budget"] == settings.opportunistic_deviation_budget

        r = await client.patch(f"/api/v1/simulation/rovers/{rover['id']}/deviation-budget", json={"budget": 1})
        assert r.status_code == 200 and r.json()["delivered"] is True
        assert (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()["deviation_budget"] == 1

        r = await client.patch(f"/api/v1/simulation/rovers/{rover['id']}/deviation-budget", json={"budget": 9})
        assert r.status_code == 422

    async def test_budget_queued_when_window_closed(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", 0.0)
        r = await client.post("/api/v1/missions/", json={"name": "Budget queued"})
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": r.json()["id"], "name": "Q"})).json()
        r = await client.patch(f"/api/v1/simulation/rovers/{rover['id']}/deviation-budget", json={"budget": 0})
        assert r.json()["delivered"] is False
        assert r.json()["uplink"]["kind"] == "set_deviation_budget"
