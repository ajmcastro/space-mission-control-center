"""Tests for Resource-Aware Mission Scheduling (V5): budgets, sols, rests, deferral and refusal."""
import asyncio

import pytest
from httpx import AsyncClient, ASGITransport

from core.config import settings
from core.database import AsyncSessionLocal
from core.models.command import Command, CommandType
from core.models.environment import TerrainType
from core.models.plan import PlanStep
from core.models.rover import Rover
from core.repositories import EnvironmentRepository, RoverRepository
from services.simulation_service.scheduling import apply_rest, can_ever_afford, plan_sols, rest_reason
from main import app


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac


def _move(i: int = 0) -> Command:
    return Command(mission_id="m", rover_id="r", type=CommandType.MOVE, target_x=i, target_y=0)


def _steps(n_moves: int, cost: float = 10.0, sample_at: int | None = None) -> list[PlanStep]:
    steps = [PlanStep(sequence=i, command=_move(i), estimated_battery_cost=cost) for i in range(n_moves)]
    if sample_at is not None:
        steps.insert(sample_at, PlanStep(sequence=99, estimated_battery_cost=25.0, command=Command(
            mission_id="m", rover_id="r", type=CommandType.COLLECT_SAMPLE, target_x=0, target_y=0)))
    return steps


class TestRules:
    def test_rest_reason(self):
        rover = Rover(name="R")
        rover.budget.max_steps_per_sol = 3
        assert rest_reason(rover, _move(), 10) is None
        rover.sol_state.steps_this_sol = 3
        assert rest_reason(rover, _move(), 10) == "step budget"
        rover.sol_state.steps_this_sol = 0
        rover.battery = rover.spec.max_battery * rover.budget.battery_reserve_pct / 100 + 5
        assert rest_reason(rover, _move(), 10) == "battery reserve"

    def test_apply_rest_recharges_and_starts_next_sol(self):
        rover = Rover(name="R", battery=900.0)
        rover.sol_state.steps_this_sol = 7
        gained = apply_rest(rover)
        assert gained == 100 and rover.battery == 1000
        assert (rover.sol_state.sol, rover.sol_state.steps_this_sol, rover.sol_state.rests) == (2, 0, 1)

    def test_can_ever_afford(self):
        rover = Rover(name="R")
        assert can_ever_afford(rover, 500) and not can_ever_afford(rover, 900)


class TestSolForecast:
    def test_step_budget_splits_into_sols(self):
        rover = Rover(name="R")
        rover.budget.max_steps_per_sol = 10
        f = plan_sols(_steps(25), rover, 0)
        assert f["predicted_sols"] == 3 and f["rests"] == 2
        assert [s["drive_steps"] for s in f["sols"]] == [10, 10, 5]
        assert f["sols"][0]["rest_reason"] == "step budget"

    def test_battery_reserve_forces_a_rest(self):
        rover = Rover(name="R", battery=260.0)   # reserve 200: only 6 moves fit
        f = plan_sols(_steps(8), rover, 0)
        assert f["sols"][0]["rest_reason"] == "battery reserve"
        assert f["sols"][0]["drive_steps"] == 6

    def test_full_cache_refuses_samples(self):
        rover = Rover(name="R")
        rover.budget.sample_slots = 2
        f = plan_sols(_steps(4, sample_at=2), rover, samples_held=2)
        assert f["refused_samples"] == 1


async def _flat_mission(client: AsyncClient, objectives: list[dict]) -> dict:
    mission = (await client.post("/api/v1/missions/", json={
        "name": "Sols", "grid_width": 14, "grid_height": 4, "objectives": objectives,
    })).json()
    async with AsyncSessionLocal() as session:
        repo = EnvironmentRepository()
        env = await repo.get(session, mission["environment_id"])
        for row in env.grid.cells:
            for c in row:
                c.terrain, c.elevation, c.has_sample, c.science_value = TerrainType.FLAT, 0.0, False, 0.0
                c.fallout = 0.0
        await repo.save(session, env)
        await session.commit()
    await client.post(f"/api/v1/missions/{mission['id']}/start")
    return mission


async def _run(client: AsyncClient, mission_id: str, rover_id: str) -> dict:
    plan = (await client.post("/api/v1/planning/auto", json={
        "mission_id": mission_id, "rover_id": rover_id, "start_x": 0, "start_y": 0, "planner": "astar",
    })).json()
    await client.post("/api/v1/simulation/run", json={"mission_id": mission_id, "plan_id": plan["id"]})
    for _ in range(200):
        if not (await client.get(f"/api/v1/simulation/{mission_id}/status")).json()["running"]:
            break
        await asyncio.sleep(0.05)
    return plan


async def _events(client: AsyncClient, mission_id: str, kind: str) -> list[dict]:
    events = (await client.get(f"/api/v1/telemetry/events/{mission_id}", params={"limit": 1000})).json()
    return [e for e in events if e["payload"].get("event_type") == kind]


@pytest.fixture
def fast(monkeypatch):
    monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.0)
    monkeypatch.setattr(settings, "comm_delay_seconds", 0.0)
    monkeypatch.setattr(settings, "sol_rest_seconds", 0.0)
    monkeypatch.setattr(settings, "terrain_fracture_prob_per_tick", 0.0)
    monkeypatch.setattr(settings, "terrain_geyser_flip_prob", 0.0)
    monkeypatch.setattr(settings, "opportunistic_deviation_budget", 0)
    monkeypatch.setattr(app.state.simulation_service._executor._anomaly_engine, "check", lambda *a, **k: None)


async def _set_rover(rover_id: str, **changes: object) -> None:
    async with AsyncSessionLocal() as session:
        repo = RoverRepository()
        rover = await repo.get(session, rover_id)
        for path, value in changes.items():
            obj, attr = (rover.budget, path[7:]) if path.startswith("budget_") else (rover, path)
            setattr(obj, attr, value)
        await repo.save(session, rover)
        await session.commit()


class TestScheduledRuns:
    async def test_step_budget_rests_between_sols(self, client: AsyncClient, fast):
        mission = await _flat_mission(client, [{"type": "reach_waypoint", "target_x": 12, "target_y": 0, "priority": 1}])
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission["id"], "name": "Sol"})).json()
        await _set_rover(rover["id"], budget_max_steps_per_sol=5)
        plan = await _run(client, mission["id"], rover["id"])
        assert plan["metadata"]["sol_plan"]["predicted_sols"] == 3

        after = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()
        assert (after["x"], after["y"]) == (12, 0) and after["state"] == "idle"
        assert after["sol_state"]["sol"] == 3 and after["sol_state"]["rests"] == 2
        ended = await _events(client, mission["id"], "sol.ended")
        assert [e["payload"]["drive_steps"] for e in ended] == [5, 5]
        assert len(await _events(client, mission["id"], "sol.started")) == 2

    async def test_low_battery_defers_instead_of_failing(self, client: AsyncClient, fast):
        mission = await _flat_mission(client, [{"type": "reach_waypoint", "target_x": 6, "target_y": 0, "priority": 1}])
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission["id"], "name": "Low"})).json()
        await _set_rover(rover["id"], battery=215.0)   # reserve is 200: the first move must wait for a recharge
        await _run(client, mission["id"], rover["id"])
        after = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()
        assert (after["x"], after["y"]) == (6, 0)
        assert after["sol_state"]["deferrals"] >= 1 and after["sol_state"]["rests"] >= 1
        deferred = await _events(client, mission["id"], "activity.deferred")
        assert deferred[0]["payload"]["reason"] == "battery reserve"
        assert after["battery"] >= 0.2 * 1000

    async def test_full_cache_refuses_sampling(self, client: AsyncClient, fast):
        mission = await _flat_mission(client, [{"type": "collect_sample", "target_x": 3, "target_y": 0, "priority": 1}])
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission["id"], "name": "Full"})).json()
        await _set_rover(rover["id"], budget_sample_slots=0)
        await _run(client, mission["id"], rover["id"])
        refused = await _events(client, mission["id"], "activity.refused")
        assert refused and refused[0]["payload"]["reason"] == "sample cache full"
        assert (await client.get(f"/api/v1/samples/mission/{mission['id']}")).json() == []


class TestBudgetEndpoint:
    async def test_budget_is_uplink_gated(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        r = await client.post("/api/v1/missions/", json={"name": "Budget"})
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": r.json()["id"], "name": "B"})).json()
        assert rover["budget"]["max_steps_per_sol"] == settings.sol_max_steps
        r = await client.patch(f"/api/v1/simulation/rovers/{rover['id']}/resource-budget",
                               json={"max_steps_per_sol": 12, "battery_reserve_pct": 30})
        assert r.status_code == 200 and r.json()["delivered"] is True
        b = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()["budget"]
        assert (b["max_steps_per_sol"], b["battery_reserve_pct"]) == (12, 30)
        assert (await client.patch(f"/api/v1/simulation/rovers/{rover['id']}/resource-budget", json={})).status_code == 422
        assert (await client.patch(f"/api/v1/simulation/rovers/{rover['id']}/resource-budget", json={"max_steps_per_sol": 2})).status_code == 422
        assert (await client.patch("/api/v1/simulation/rovers/nope/resource-budget", json={"max_steps_per_sol": 10})).status_code == 404
