"""Tests for Mission Replay & What-If Analysis (V5): checkpoints, branching and comparison."""
import asyncio

import pytest
from httpx import AsyncClient, ASGITransport

from core.config import settings
from core.database import AsyncSessionLocal
from core.models.anomaly import AnomalySeverity, AnomalyType
from core.models.environment import TerrainType
from core.models.hazard import HazardMark
from core.repositories import EnvironmentRepository, RoverRepository, SampleRepository
from services.sample_service.analysis import new_sample
from main import app


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac


@pytest.fixture
def fast(monkeypatch):
    monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.0)
    monkeypatch.setattr(settings, "comm_delay_seconds", 0.0)
    monkeypatch.setattr(settings, "sol_rest_seconds", 0.0)
    monkeypatch.setattr(settings, "terrain_fracture_prob_per_tick", 0.0)
    monkeypatch.setattr(settings, "terrain_geyser_flip_prob", 0.0)
    monkeypatch.setattr(settings, "opportunistic_deviation_budget", 0)
    monkeypatch.setattr(app.state.simulation_service._executor._anomaly_engine, "check", lambda *a, **k: None)


async def _mission(client: AsyncClient) -> tuple[str, str]:
    m = (await client.post("/api/v1/missions/", json={
        "name": "Replay", "grid_width": 10, "grid_height": 6,
        "objectives": [
            {"type": "reach_waypoint", "target_x": 3, "target_y": 0, "priority": 1},
            {"type": "reach_waypoint", "target_x": 7, "target_y": 4, "priority": 2},
        ],
    })).json()
    async with AsyncSessionLocal() as session:
        repo = EnvironmentRepository()
        env = await repo.get(session, m["environment_id"])
        for row in env.grid.cells:
            for c in row:
                c.terrain, c.elevation, c.has_sample, c.science_value = TerrainType.FLAT, 0.0, False, 0.0
                c.fallout = 0.0
        await repo.save(session, env)
        await session.commit()
    await client.post(f"/api/v1/missions/{m['id']}/start")
    rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Orig"})).json()
    return m["id"], rover["id"]


async def _wait_idle(client: AsyncClient, mission_id: str) -> None:
    for _ in range(200):
        if not (await client.get(f"/api/v1/simulation/{mission_id}/status")).json()["running"]:
            return
        await asyncio.sleep(0.05)


async def _wait_checkpoints(client: AsyncClient, mission_id: str, reason: str) -> list[dict]:
    for _ in range(100):
        cps = (await client.get(f"/api/v1/replay/missions/{mission_id}/checkpoints")).json()
        if any(c["reason"] == reason for c in cps):
            return cps
        await asyncio.sleep(0.03)
    raise AssertionError(f"no {reason} checkpoint")


class TestCheckpoints:
    async def test_manual_checkpoint_snapshots_the_mission(self, client: AsyncClient):
        mission_id, rover_id = await _mission(client)
        r = await client.post(f"/api/v1/replay/missions/{mission_id}/checkpoints", json={"label": "Before the ridge"})
        assert r.status_code == 201
        cp = r.json()
        assert cp["reason"] == "manual" and cp["label"] == "Before the ridge"
        assert cp["summary"]["objectives_total"] == 2 and cp["summary"]["rovers"][0]["name"] == "Orig"
        listed = (await client.get(f"/api/v1/replay/missions/{mission_id}/checkpoints")).json()
        assert [c["id"] for c in listed] == [cp["id"]]
        assert (await client.post("/api/v1/replay/missions/nope/checkpoints", json={})).status_code == 404

    async def test_checkpoints_captured_from_events(self, client: AsyncClient, fast):
        mission_id, rover_id = await _mission(client)
        plan = (await client.post("/api/v1/planning/auto", json={
            "mission_id": mission_id, "rover_id": rover_id, "start_x": 0, "start_y": 0, "planner": "astar",
        })).json()
        await client.post("/api/v1/simulation/run", json={"mission_id": mission_id, "plan_id": plan["id"]})
        await _wait_idle(client, mission_id)
        cps = await _wait_checkpoints(client, mission_id, "mission_completed")
        assert {c["reason"] for c in cps} >= {"plan_started", "mission_completed"}
        done = next(c for c in cps if c["reason"] == "mission_completed")
        assert done["summary"]["objectives_done"] == 2


class TestBranching:
    async def test_branch_clones_state_and_runs(self, client: AsyncClient, fast):
        mission_id, rover_id = await _mission(client)
        async with AsyncSessionLocal() as session:
            rover = await RoverRepository().get(session, rover_id)
            rover.x, rover.y, rover.battery = 3, 0, 800.0
            await RoverRepository().save(session, rover)
            env = await EnvironmentRepository().get(session, (await client.get(f"/api/v1/missions/{mission_id}")).json()["environment_id"])
            await SampleRepository().save(session, new_sample(rover, env, 1))
            await app.state.hazard_service.record(session, HazardMark(
                mission_id=mission_id, x=5, y=2, anomaly_type=AnomalyType.WHEEL_STUCK,
                severity=AnomalySeverity.MEDIUM, rover_id=rover_id, rover_name="Orig", penalty=8.0))
            await session.commit()
        cp = (await client.post(f"/api/v1/replay/missions/{mission_id}/checkpoints", json={"label": "At the ridge"})).json()

        r = await client.post(f"/api/v1/replay/checkpoints/{cp['id']}/branch", json={
            "strategy": "rl", "max_steps_per_sol": 8, "deviation_budget": 0,
        })
        assert r.status_code == 201
        result = r.json()
        branch = result["mission"]
        assert branch["branch_of"] == mission_id and branch["branch_checkpoint_id"] == cp["id"]
        assert branch["status"] == "active" and result["started"] is True

        rovers = (await client.get("/api/v1/simulation/rovers", params={"mission_id": branch["id"]})).json()
        assert len(rovers) == 1 and rovers[0]["id"] != rover_id and rovers[0]["name"] == "Orig"
        assert rovers[0]["budget"]["max_steps_per_sol"] == 8 and rovers[0]["deviation_budget"] == 0
        samples = (await client.get(f"/api/v1/samples/mission/{branch['id']}")).json()
        assert len(samples) == 1 and samples[0]["rover_id"] == rovers[0]["id"]
        hazards = (await client.get(f"/api/v1/hazards/mission/{branch['id']}")).json()
        assert len(hazards["marks"]) == 1

        await _wait_idle(client, branch["id"])
        # The original mission is untouched.
        orig = (await client.get(f"/api/v1/simulation/rovers/{rover_id}")).json()
        assert (orig["x"], orig["y"]) == (3, 0)

        branches = (await client.get(f"/api/v1/replay/missions/{mission_id}/branches")).json()
        assert [b["mission_id"] for b in branches] == [branch["id"]]
        assert branches[0]["checkpoint_label"] == "At the ridge"

        cmp = (await client.get("/api/v1/replay/compare", params={"a": mission_id, "b": branch["id"]})).json()
        assert cmp["diverged_at"]["id"] == cp["id"]
        keys = {k["key"]: k for k in cmp["kpis"]}
        assert keys["objectives_pct"]["b"] >= keys["objectives_pct"]["a"]
        assert len(cmp["b"]["map"]["terrain"]) == 6

    async def test_branch_without_auto_run_and_404s(self, client: AsyncClient):
        mission_id, _ = await _mission(client)
        cp = (await client.post(f"/api/v1/replay/missions/{mission_id}/checkpoints", json={})).json()
        result = (await client.post(f"/api/v1/replay/checkpoints/{cp['id']}/branch", json={"auto_run": False, "name": "Dry run"})).json()
        assert result["started"] is False and result["plan_ids"] == [] and result["mission"]["name"] == "Dry run"
        assert (await client.post("/api/v1/replay/checkpoints/nope/branch", json={})).status_code == 404
        assert (await client.post(f"/api/v1/replay/checkpoints/{cp['id']}/branch", json={"strategy": "magic"})).status_code == 422
        assert (await client.get("/api/v1/replay/compare", params={"a": mission_id, "b": "nope"})).status_code == 404

    async def test_deleting_a_mission_removes_its_checkpoints(self, client: AsyncClient):
        mission_id, _ = await _mission(client)
        await client.post(f"/api/v1/replay/missions/{mission_id}/checkpoints", json={})
        assert (await client.delete(f"/api/v1/missions/{mission_id}")).status_code == 204
        from core.repositories import CheckpointRepository
        async with AsyncSessionLocal() as session:
            assert await CheckpointRepository().list_for_mission(session, mission_id) == []
