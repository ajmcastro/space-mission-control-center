"""Integration tests for the REST and WebSocket APIs."""
import asyncio

import pytest
from httpx import AsyncClient, ASGITransport
from main import app


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac


class TestHealth:
    async def test_root(self, client: AsyncClient):
        r = await client.get("/")
        assert r.status_code == 200
        assert r.json()["status"] == "nominal"

    async def test_health(self, client: AsyncClient):
        r = await client.get("/health")
        assert r.status_code == 200


class TestMissions:
    async def test_create_mission(self, client: AsyncClient):
        payload = {
            "name": "Alpha Survey",
            "description": "First survey of Zone Alpha",
            "objectives": [
                {"type": "reach_waypoint", "target_x": 5, "target_y": 5, "priority": 1},
                {"type": "collect_sample", "target_x": 8, "target_y": 3, "priority": 2},
            ],
        }
        r = await client.post("/api/v1/missions/", json=payload)
        assert r.status_code == 201
        data = r.json()
        assert data["name"] == "Alpha Survey"
        assert len(data["objectives"]) == 2
        assert data["status"] == "draft"
        return data

    async def test_list_missions(self, client: AsyncClient):
        # Create one first
        await client.post("/api/v1/missions/", json={"name": "Test"})
        r = await client.get("/api/v1/missions/")
        assert r.status_code == 200
        assert isinstance(r.json(), list)

    async def test_get_mission_not_found(self, client: AsyncClient):
        r = await client.get("/api/v1/missions/nonexistent-id")
        assert r.status_code == 404

    async def test_mission_environment(self, client: AsyncClient):
        create_r = await client.post("/api/v1/missions/", json={"name": "Env Test"})
        mission_id = create_r.json()["id"]

        r = await client.get(f"/api/v1/missions/{mission_id}/environment")
        assert r.status_code == 200
        env = r.json()
        assert env["grid"]["width"] == 20
        assert env["grid"]["height"] == 20


class TestPlanningAndSimulation:
    async def test_full_v1_workflow(self, client: AsyncClient):
        # 1. Create mission
        m = await client.post("/api/v1/missions/", json={
            "name": "Workflow Test",
            "objectives": [
                {"type": "reach_waypoint", "target_x": 3, "target_y": 3, "priority": 1},
            ],
        })
        assert m.status_code == 201
        mission = m.json()
        mission_id = mission["id"]

        # 2. Start the mission
        start_r = await client.post(f"/api/v1/missions/{mission_id}/start")
        assert start_r.status_code == 200

        # 3. Spawn a rover
        rover_r = await client.post("/api/v1/simulation/rovers", json={
            "mission_id": mission_id,
            "name": "Curiosity-Enc-1",
            "start_x": 0,
            "start_y": 0,
        })
        assert rover_r.status_code == 201
        rover = rover_r.json()
        rover_id = rover["id"]

        # 4. Generate A* plan
        plan_r = await client.post("/api/v1/planning/auto", json={
            "mission_id": mission_id,
            "rover_id": rover_id,
            "start_x": 0,
            "start_y": 0,
        })
        assert plan_r.status_code == 201
        plan = plan_r.json()
        plan_id = plan["id"]
        assert plan["planner"] == "astar"
        assert plan["total_commands"] > 0

        # 5. Run the simulation
        run_r = await client.post("/api/v1/simulation/run", json={
            "mission_id": mission_id,
            "plan_id": plan_id,
        })
        assert run_r.status_code == 202

        # 6. Check explainability
        explain_r = await client.get(f"/api/v1/explain/plan/{plan_id}")
        assert explain_r.status_code == 200
        explanation = explain_r.json()
        assert "steps" in explanation
        assert explanation["planner"] == "astar"


class TestMultiRover:
    """Multi-rover coordination: two rovers, two plans, concurrent execution."""

    async def _create_active_mission(self, client: AsyncClient) -> dict:
        m = await client.post("/api/v1/missions/", json={
            "name": "Multi-Rover Mission",
            "objectives": [
                {"type": "reach_waypoint", "target_x": 2, "target_y": 2, "priority": 1},
                {"type": "reach_waypoint", "target_x": 4, "target_y": 4, "priority": 2},
            ],
        })
        assert m.status_code == 201
        mission_id = m.json()["id"]
        start_r = await client.post(f"/api/v1/missions/{mission_id}/start")
        assert start_r.status_code == 200
        return m.json() | {"id": mission_id}

    async def test_two_rovers_independent_plans(self, client: AsyncClient):
        mission = await self._create_active_mission(client)
        mission_id = mission["id"]

        # Spawn rover 1
        r1 = await client.post("/api/v1/simulation/rovers", json={
            "mission_id": mission_id, "name": "Alpha", "start_x": 0, "start_y": 0,
        })
        assert r1.status_code == 201
        rover1_id = r1.json()["id"]

        # Spawn rover 2
        r2 = await client.post("/api/v1/simulation/rovers", json={
            "mission_id": mission_id, "name": "Beta", "start_x": 0, "start_y": 0,
        })
        assert r2.status_code == 201
        rover2_id = r2.json()["id"]

        # Plan for rover 1
        p1 = await client.post("/api/v1/planning/auto", json={
            "mission_id": mission_id, "rover_id": rover1_id,
        })
        assert p1.status_code == 201
        plan1 = p1.json()
        assert plan1["rover_id"] == rover1_id

        # Plan for rover 2
        p2 = await client.post("/api/v1/planning/auto", json={
            "mission_id": mission_id, "rover_id": rover2_id,
        })
        assert p2.status_code == 201
        plan2 = p2.json()
        assert plan2["rover_id"] == rover2_id

        # Both plans have different IDs
        assert plan1["id"] != plan2["id"]

        # list_mission_plans returns both
        all_plans = await client.get(f"/api/v1/planning/mission/{mission_id}/all")
        assert all_plans.status_code == 200
        plan_ids = {p["id"] for p in all_plans.json()}
        assert plan1["id"] in plan_ids
        assert plan2["id"] in plan_ids

    async def test_concurrent_plan_execution(self, client: AsyncClient):
        mission = await self._create_active_mission(client)
        mission_id = mission["id"]

        r1 = await client.post("/api/v1/simulation/rovers", json={
            "mission_id": mission_id, "name": "Gamma", "start_x": 0, "start_y": 0,
        })
        rover1_id = r1.json()["id"]
        r2 = await client.post("/api/v1/simulation/rovers", json={
            "mission_id": mission_id, "name": "Delta", "start_x": 1, "start_y": 0,
        })
        rover2_id = r2.json()["id"]

        p1 = await client.post("/api/v1/planning/auto", json={"mission_id": mission_id, "rover_id": rover1_id})
        p2 = await client.post("/api/v1/planning/auto", json={"mission_id": mission_id, "rover_id": rover2_id})
        plan1_id = p1.json()["id"]
        plan2_id = p2.json()["id"]

        # Both plans can be started concurrently (no 409)
        run1 = await client.post("/api/v1/simulation/run", json={"mission_id": mission_id, "plan_id": plan1_id})
        assert run1.status_code == 202
        run2 = await client.post("/api/v1/simulation/run", json={"mission_id": mission_id, "plan_id": plan2_id})
        assert run2.status_code == 202

        # Running the same plan again raises 409
        run1_dup = await client.post("/api/v1/simulation/run", json={"mission_id": mission_id, "plan_id": plan1_id})
        assert run1_dup.status_code == 409


class TestScienceValueMap:
    """Science Value Map — per-cell scores and optimised multi-agent planning."""

    async def _active_mission_with_rovers(self, client: AsyncClient) -> tuple[str, str, str]:
        m = await client.post("/api/v1/missions/", json={
            "name": "Science ROI Test",
            "objectives": [
                {"type": "reach_waypoint", "target_x": 3, "target_y": 3, "priority": 1},
                {"type": "collect_sample",  "target_x": 6, "target_y": 6, "priority": 2},
            ],
        })
        assert m.status_code == 201
        mission_id = m.json()["id"]
        await client.post(f"/api/v1/missions/{mission_id}/start")

        r1 = await client.post("/api/v1/simulation/rovers", json={
            "mission_id": mission_id, "name": "Sci-1", "start_x": 0, "start_y": 0,
        })
        r2 = await client.post("/api/v1/simulation/rovers", json={
            "mission_id": mission_id, "name": "Sci-2", "start_x": 1, "start_y": 0,
        })
        return mission_id, r1.json()["id"], r2.json()["id"]

    async def test_environment_cells_have_science_value(self, client: AsyncClient):
        m = await client.post("/api/v1/missions/", json={"name": "Env Science Test"})
        mission_id = m.json()["id"]
        env_r = await client.get(f"/api/v1/missions/{mission_id}/environment")
        env = env_r.json()
        # Every cell must carry a science_value field
        for row in env["grid"]["cells"]:
            for cell in row:
                assert "science_value" in cell
                assert cell["science_value"] >= 0.0
                assert cell["science_value"] <= 10.0

    async def test_science_heatmap_endpoint(self, client: AsyncClient):
        m = await client.post("/api/v1/missions/", json={"name": "Heatmap Test"})
        env_r = await client.get(f"/api/v1/missions/{m.json()['id']}/environment")
        env_id = env_r.json()["id"]

        heatmap_r = await client.get(f"/api/v1/planning/environments/{env_id}/science-heatmap")
        assert heatmap_r.status_code == 200
        entries = heatmap_r.json()
        assert len(entries) == 20 * 20  # default 20×20 grid
        for entry in entries:
            assert "x" in entry and "y" in entry and "science_value" in entry
            assert 0.0 <= entry["science_value"] <= 10.0

    async def test_science_heatmap_unknown_env_returns_404(self, client: AsyncClient):
        r = await client.get("/api/v1/planning/environments/no-such-env/science-heatmap")
        assert r.status_code == 404

    async def test_multi_agent_plan_optimize_science_metadata(self, client: AsyncClient):
        mission_id, rover1_id, rover2_id = await self._active_mission_with_rovers(client)

        plans_r = await client.post("/api/v1/planning/multi-agent", json={
            "mission_id": mission_id,
            "rover_ids": [rover1_id, rover2_id],
            "optimize_science": True,
        })
        assert plans_r.status_code == 201
        plans = plans_r.json()
        assert len(plans) == 2
        coordinators = {p["metadata"]["coordinator"] for p in plans}
        assert coordinators == {"greedy_science_roi"}

    async def test_multi_agent_plan_default_uses_greedy_distance(self, client: AsyncClient):
        mission_id, rover1_id, rover2_id = await self._active_mission_with_rovers(client)

        plans_r = await client.post("/api/v1/planning/multi-agent", json={
            "mission_id": mission_id,
            "rover_ids": [rover1_id, rover2_id],
        })
        assert plans_r.status_code == 201
        plans = plans_r.json()
        coordinators = {p["metadata"]["coordinator"] for p in plans}
        assert coordinators == {"greedy_distance"}


class TestGroundTargetEndpoint:
    async def test_target_outside_grid_is_rejected(self, client: AsyncClient):
        r = await client.post("/api/v1/missions/", json={"name": "Target endpoint", "grid_width": 10, "grid_height": 10})
        mission_id = r.json()["id"]
        await client.post(f"/api/v1/missions/{mission_id}/start")
        r = await client.post("/api/v1/simulation/rovers", json={"mission_id": mission_id, "name": "Spirit"})
        rover_id = r.json()["id"]

        r = await client.post(f"/api/v1/simulation/rovers/{rover_id}/target", json={"x": 10, "y": 0})
        assert r.status_code == 409

    async def test_target_unknown_rover_is_404(self, client: AsyncClient):
        r = await client.post("/api/v1/simulation/rovers/does-not-exist/target", json={"x": 1, "y": 1})
        assert r.status_code == 404


class TestSampleEndpoints:
    async def test_mission_without_samples_has_empty_registry(self, client: AsyncClient):
        r = await client.post("/api/v1/missions/", json={"name": "Registry"})
        mission_id = r.json()["id"]
        r = await client.get(f"/api/v1/samples/mission/{mission_id}")
        assert r.status_code == 200
        assert r.json() == []
        r = await client.get(f"/api/v1/samples/mission/{mission_id}/summary")
        assert r.json()["total"] == 0
        assert r.json()["mean_significance"] is None

    async def test_unknown_sample_is_404(self, client: AsyncClient):
        assert (await client.get("/api/v1/samples/nope")).status_code == 404
        assert (await client.post("/api/v1/samples/nope/analyse")).status_code == 404
        assert (await client.post("/api/v1/samples/nope/archive", json={})).status_code == 404


class TestDeviationBudgetApi:
    async def test_unknown_rover_is_404(self, client: AsyncClient):
        r = await client.patch("/api/v1/simulation/rovers/nope/deviation-budget", json={"budget": 2})
        assert r.status_code == 404

    async def test_new_rover_reports_budget_and_detours(self, client: AsyncClient):
        r = await client.post("/api/v1/missions/", json={"name": "Budget fields"})
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": r.json()["id"], "name": "F"})).json()
        assert rover["deviation_budget"] >= 0
        assert rover["opportunistic_detours"] == 0


class TestHazardMapApi:
    async def test_hazard_map_get_and_clear(self, client: AsyncClient):
        import asyncio
        from core.events import EventType, MissionEvent
        from core.config import settings

        r = await client.post("/api/v1/missions/", json={"name": "Hazard API"})
        mission_id = r.json()["id"]
        r = await client.get(f"/api/v1/hazards/mission/{mission_id}")
        assert r.status_code == 200 and r.json()["cells"] == []

        await app.state.event_bus.publish(MissionEvent(
            type=EventType.ANOMALY_DETECTED, stream=settings.anomaly_stream, mission_id=mission_id,
            rover_id="r1", payload={"anomaly_id": "a1", "type": "wheel_stuck", "severity": "medium", "x": 3, "y": 3, "rover_name": "R1"},
        ))
        # The same anomaly reported twice (executor + plan loop) is marked once.
        await app.state.event_bus.publish(MissionEvent(
            type=EventType.ANOMALY_DETECTED, stream=settings.anomaly_stream, mission_id=mission_id,
            rover_id="r1", payload={"anomaly_id": "a1", "type": "wheel_stuck", "severity": "medium", "x": 3, "y": 3, "rover_name": "R1"},
        ))
        for _ in range(50):
            body = (await client.get(f"/api/v1/hazards/mission/{mission_id}")).json()
            if body["marks"]:
                break
            await asyncio.sleep(0.02)
        await asyncio.sleep(0.1)
        body = (await client.get(f"/api/v1/hazards/mission/{mission_id}")).json()
        assert len(body["marks"]) == 1
        top = body["cells"][0]
        assert (top["x"], top["y"], top["marks"], top["rovers"]) == (3, 3, 1, ["R1"])

        r = await client.delete(f"/api/v1/hazards/mission/{mission_id}")
        assert r.status_code == 200 and r.json()["removed"] == 1
        assert (await client.get(f"/api/v1/hazards/mission/{mission_id}")).json()["cells"] == []

    async def test_hazard_map_unknown_mission(self, client: AsyncClient):
        assert (await client.get("/api/v1/hazards/mission/nope")).status_code == 404
        assert (await client.delete("/api/v1/hazards/mission/nope")).status_code == 404


class TestInstrumentApi:
    async def test_instruments_report_and_gated_maintenance(self, client: AsyncClient, monkeypatch):
        from core.config import settings
        monkeypatch.setattr(settings, "comm_window_duration_seconds", 0.0)
        r = await client.post("/api/v1/missions/", json={"name": "Instrument API"})
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": r.json()["id"], "name": "P"})).json()
        assert {i["kind"] for i in rover["instruments"]} == {"camera", "drill", "spectrometer"}
        report = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}/instruments")).json()
        assert report["maintenance_cost"] == settings.instrument_maintenance_cost
        r = await client.post(f"/api/v1/simulation/rovers/{rover['id']}/instruments/camera/maintain")
        assert r.status_code == 200 and r.json()["uplink"]["kind"] == "instrument_maintenance"


class TestMetricsApi:
    async def test_metrics_endpoints(self, client: AsyncClient):
        r = await client.post("/api/v1/missions/", json={"name": "Metrics API"})
        mission_id = r.json()["id"]
        r = await client.get(f"/api/v1/metrics/missions/{mission_id}")
        assert r.status_code == 200 and r.json()["has_activity"] is False
        r = await client.get("/api/v1/metrics/missions")
        assert r.status_code == 200 and any(m["mission_id"] == mission_id for m in r.json())
        assert (await client.get("/api/v1/metrics/missions/missing")).status_code == 404


class TestResourceBudgetApi:
    async def test_resource_budget_endpoint_queues_when_closed(self, client: AsyncClient, monkeypatch):
        from core.config import settings
        monkeypatch.setattr(settings, "comm_window_duration_seconds", 0.0)
        r = await client.post("/api/v1/missions/", json={"name": "Resource API"})
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": r.json()["id"], "name": "S"})).json()
        assert rover["sol_state"]["sol"] == 1
        r = await client.patch(f"/api/v1/simulation/rovers/{rover['id']}/resource-budget", json={"battery_reserve_pct": 25})
        assert r.status_code == 200 and r.json()["uplink"]["kind"] == "set_resource_budget"


class TestFleetApi:
    async def test_fleet_overview_endpoint(self, client: AsyncClient):
        r = await client.post("/api/v1/missions/", json={"name": "Fleet API"})
        await client.post(f"/api/v1/missions/{r.json()['id']}/start")
        data = (await client.get("/api/v1/fleet/overview")).json()
        assert any(m["mission_id"] == r.json()["id"] for m in data["missions"])
        assert {"summary", "missions", "alerts"} <= set(data)


class TestReplayApi:
    async def test_replay_endpoints(self, client: AsyncClient):
        r = await client.post("/api/v1/missions/", json={"name": "Replay API"})
        mission_id = r.json()["id"]
        cp = await client.post(f"/api/v1/replay/missions/{mission_id}/checkpoints", json={"label": "t0"})
        assert cp.status_code == 201
        assert (await client.get(f"/api/v1/replay/missions/{mission_id}/checkpoints")).json()[0]["label"] == "t0"
        branch = await client.post(f"/api/v1/replay/checkpoints/{cp.json()['id']}/branch", json={"auto_run": False})
        assert branch.status_code == 201 and branch.json()["mission"]["branch_of"] == mission_id
        assert len((await client.get(f"/api/v1/replay/missions/{mission_id}/branches")).json()) == 1
        cmp = await client.get("/api/v1/replay/compare", params={"a": mission_id, "b": branch.json()["mission"]["id"]})
        assert cmp.status_code == 200 and cmp.json()["diverged_at"]["label"] == "t0"


class TestTelemetryTypesFilter:
    async def test_events_filtered_by_type_return_the_latest(self, client: AsyncClient):
        from core.database import AsyncSessionLocal
        from core.models.telemetry import TelemetryEvent, TelemetryType
        from core.repositories import TelemetryRepository
        from datetime import datetime, timedelta, timezone
        r = await client.post("/api/v1/missions/", json={"name": "Types filter"})
        mid = r.json()["id"]
        t0 = datetime.now(timezone.utc)
        async with AsyncSessionLocal() as session:
            repo = TelemetryRepository()
            for i in range(5):
                await repo.append(session, TelemetryEvent(type=TelemetryType.HAZARD_EVENT, mission_id=mid, rover_id="r",
                                                          timestamp=t0 + timedelta(seconds=i), payload={"i": i}))
            await repo.append(session, TelemetryEvent(type=TelemetryType.POSITION, mission_id=mid, rover_id="r", x=1, y=1))
            await session.commit()
        got = (await client.get(f"/api/v1/telemetry/events/{mid}", params={"types": "hazard_event", "limit": 2})).json()
        assert [e["payload"]["i"] for e in got] == [3, 4]
        assert all(e["type"] == "hazard_event" for e in got)


# ── Endpoints added to the integration suite after the fact ────────────────────

def _window(monkeypatch, open_: bool) -> None:
    """Force the uplink window open (duration = slot) or closed (duration 0)."""
    from core.config import settings
    monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds if open_ else 0.0)


async def _mission_with_rover(client: AsyncClient, name: str, *, start: bool = True) -> tuple[str, dict]:
    m = await client.post("/api/v1/missions/", json={
        "name": name,
        "objectives": [{"type": "reach_waypoint", "target_x": 6, "target_y": 6, "priority": 1}],
    })
    mission_id = m.json()["id"]
    if start:
        assert (await client.post(f"/api/v1/missions/{mission_id}/start")).status_code == 200
    rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission_id, "name": "T"})).json()
    return mission_id, rover


async def _seed_anomaly(mission_id: str, rover_id: str, kind: str = "comm_loss", state: str | None = "comm_lost") -> str:
    from core.database import AsyncSessionLocal
    from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
    from core.models.rover import RoverState
    from core.repositories import AnomalyRepository, RoverRepository
    anomaly = Anomaly(type=AnomalyType(kind), severity=AnomalySeverity.HIGH, mission_id=mission_id,
                      rover_id=rover_id, x=0, y=0, description="seeded for test")
    async with AsyncSessionLocal() as session:
        await AnomalyRepository().append(session, anomaly)
        if state:
            rovers = RoverRepository()
            rover = await rovers.get(session, rover_id)
            rover.state = RoverState(state)
            await rovers.save(session, rover)
        await session.commit()
    return anomaly.id


class TestMissionLifecycleApi:
    async def test_complete_mission(self, client: AsyncClient):
        m = await client.post("/api/v1/missions/", json={"name": "Complete me"})
        mission_id = m.json()["id"]
        await client.post(f"/api/v1/missions/{mission_id}/start")
        r = await client.post(f"/api/v1/missions/{mission_id}/complete")
        assert r.status_code == 200 and r.json()["status"] == "completed"
        assert (await client.post("/api/v1/missions/missing/complete")).status_code == 404


class TestObjectiveTerrainApi:
    async def test_objective_on_a_crevasse_seed_is_reachable(self, client: AsyncClient):
        from core.models.environment import TerrainType
        from services.mission_service.store import generate_env
        env_id = next(f"crevasse-{i}" for i in range(2000)
                      if generate_env(f"crevasse-{i}").grid.cells[3][3].terrain == TerrainType.CREVASSE)
        m = (await client.post("/api/v1/missions/", json={
            "name": "Crevasse objective", "environment_id": env_id,
            "objectives": [{"type": "reach_waypoint", "target_x": 3, "target_y": 3, "priority": 1}],
        })).json()
        env = (await client.get(f"/api/v1/missions/{m['id']}/environment")).json()
        assert env["grid"]["cells"][3][3]["terrain"] == "flat"
        await client.post(f"/api/v1/missions/{m['id']}/start")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "R"})).json()
        plan = (await client.post("/api/v1/planning/auto", json={"mission_id": m["id"], "rover_id": rover["id"]})).json()
        assert plan["total_commands"] > 0


class TestManualPlanApi:
    async def test_manual_plan_moves_through_waypoints(self, client: AsyncClient):
        mission_id, rover = await _mission_with_rover(client, "Manual plan")
        r = await client.post("/api/v1/planning/manual", json={
            "mission_id": mission_id, "rover_id": rover["id"], "waypoints": [[1, 0], [2, 0], [2, 1]],
        })
        assert r.status_code == 201
        plan = r.json()
        assert plan["planner"] == "manual"
        assert [(s["command"]["target_x"], s["command"]["target_y"]) for s in plan["steps"]] == [(1, 0), (2, 0), (2, 1)]


class TestSimulationControlApi:
    async def test_status_and_stop(self, client: AsyncClient):
        mission_id, rover = await _mission_with_rover(client, "Status and stop")
        idle = (await client.get(f"/api/v1/simulation/{mission_id}/status")).json()
        assert idle["running"] is False and [r["id"] for r in idle["rovers"]] == [rover["id"]]

        plan = (await client.post("/api/v1/planning/auto", json={"mission_id": mission_id, "rover_id": rover["id"]})).json()
        assert (await client.post("/api/v1/simulation/run", json={"mission_id": mission_id, "plan_id": plan["id"]})).status_code == 202
        assert (await client.get(f"/api/v1/simulation/{mission_id}/status")).json()["running"] is True

        r = await client.post(f"/api/v1/simulation/{mission_id}/stop")
        assert r.status_code == 200 and r.json() == {"stopped": True, "mission_id": mission_id}
        for _ in range(50):
            if not (await client.get(f"/api/v1/simulation/{mission_id}/status")).json()["running"]:
                break
            await asyncio.sleep(0.05)
        assert (await client.post(f"/api/v1/simulation/{mission_id}/stop")).json()["stopped"] is False


class TestAutonomyAndAegisApi:
    async def test_set_autonomy_delivered_and_queued(self, client: AsyncClient, monkeypatch):
        _, rover = await _mission_with_rover(client, "Autonomy")
        _window(monkeypatch, open_=True)
        r = await client.patch(f"/api/v1/simulation/rovers/{rover['id']}/autonomy", json={"level": "supervised"})
        assert r.status_code == 200 and r.json()["delivered"] is True
        assert (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()["autonomy_level"] == "supervised"

        _window(monkeypatch, open_=False)
        r = await client.patch(f"/api/v1/simulation/rovers/{rover['id']}/autonomy", json={"level": "fully_autonomous"})
        assert r.json()["delivered"] is False and r.json()["uplink"]["kind"] == "set_autonomy"
        assert (await client.patch("/api/v1/simulation/rovers/missing/autonomy", json={"level": "supervised"})).status_code == 404

    async def test_aegis_proposal_lifecycle(self, client: AsyncClient, monkeypatch):
        from services.simulation_service.aegis import AegisTarget
        mission_id, rover = await _mission_with_rover(client, "AEGIS proposal")
        rover_id = rover["id"]
        base = f"/api/v1/simulation/rovers/{rover_id}/aegis-proposal"
        assert (await client.get(base)).json() == {"pending": False}
        assert (await client.post(f"{base}/approve", params={"mission_id": mission_id})).status_code == 404
        assert (await client.post(f"{base}/reject")).status_code == 404

        sim = app.state.simulation_service
        sim._aegis_proposals[rover_id] = AegisTarget(x=4, y=5, score=0.8123, reason="test target")
        proposal = (await client.get(base)).json()
        assert proposal == {"pending": True, "x": 4, "y": 5, "score": 0.812, "reason": "test target"}

        _window(monkeypatch, open_=False)
        r = await client.post(f"{base}/approve", params={"mission_id": mission_id})
        assert r.status_code == 200 and r.json()["uplink"]["kind"] == "aegis_approve"

        _window(monkeypatch, open_=True)
        r = await client.post(f"{base}/reject")
        assert r.status_code == 200 and r.json()["delivered"] is True
        assert (await client.get(base)).json() == {"pending": False}


class TestAnomalyApi:
    async def test_list_resolve_and_dismiss_all(self, client: AsyncClient, monkeypatch):
        mission_id, rover = await _mission_with_rover(client, "Anomalies")
        first = await _seed_anomaly(mission_id, rover["id"])
        second = await _seed_anomaly(mission_id, rover["id"], kind="energy_spike", state=None)
        third = await _seed_anomaly(mission_id, rover["id"], kind="energy_spike", state=None)

        listed = (await client.get(f"/api/v1/telemetry/anomalies/{mission_id}")).json()
        assert {a["id"] for a in listed} == {first, second, third}
        assert {first, second, third} <= {a["id"] for a in (await client.get("/api/v1/telemetry/anomalies")).json()}

        _window(monkeypatch, open_=True)
        r = await client.patch(f"/api/v1/telemetry/anomalies/{first}/resolve", json={"resolution": "ignored"})
        assert r.status_code == 200 and r.json()["delivered"] is True
        assert (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()["state"] == "idle"
        assert (await client.patch("/api/v1/telemetry/anomalies/missing/resolve", json={})).status_code == 404

        _window(monkeypatch, open_=False)
        queued = (await client.post(f"/api/v1/telemetry/anomalies/{mission_id}/dismiss-all")).json()
        assert queued["delivered"] == [] and {u["payload"]["anomaly_id"] for u in queued["queued"]} == {second, third}

        _window(monkeypatch, open_=True)
        done = (await client.post(f"/api/v1/telemetry/anomalies/{mission_id}/dismiss-all")).json()
        assert len(done["delivered"]) == 2 and done["queued"] == []
        pending = [a for a in (await client.get(f"/api/v1/telemetry/anomalies/{mission_id}")).json() if a["resolution"] == "pending"]
        assert pending == []


class TestExplainApi:
    async def test_mission_and_anomaly_explanations(self, client: AsyncClient):
        mission_id, rover = await _mission_with_rover(client, "Explain")
        anomaly_id = await _seed_anomaly(mission_id, rover["id"], kind="wheel_stuck", state="stuck")
        mission = (await client.get(f"/api/v1/explain/mission/{mission_id}")).json()
        assert mission["mission_id"] == mission_id and mission["name"] == "Explain"
        anomaly = (await client.get(f"/api/v1/explain/anomaly/{anomaly_id}")).json()
        assert anomaly["type"] == "wheel_stuck" and anomaly["recommended_actions"]
        assert (await client.get("/api/v1/explain/anomaly/missing")).status_code == 404

    async def test_llm_stream_falls_back_without_api_key(self, client: AsyncClient, monkeypatch):
        from core.config import settings
        monkeypatch.setattr(settings, "anthropic_api_key", "")
        mission_id, _ = await _mission_with_rover(client, "LLM fallback")
        r = await client.get(f"/api/v1/explain/llm/mission/{mission_id}")
        assert r.status_code == 200 and r.headers["content-type"].startswith("text/event-stream")
        assert "ANTHROPIC_API_KEY" in r.text
        assert (await client.get(f"/api/v1/explain/llm/unknown/{mission_id}")).status_code == 422


class TestCommApi:
    async def test_status_and_queue(self, client: AsyncClient, monkeypatch):
        from core.config import settings
        _window(monkeypatch, open_=False)
        status = (await client.get("/api/v1/comm/status")).json()
        assert status["open"] is False and status["slot_seconds"] == settings.comm_slot_seconds
        assert 0 < status["seconds_until_next_open"] <= settings.comm_slot_seconds

        mission_id, rover = await _mission_with_rover(client, "Comm queue")
        assert (await client.get(f"/api/v1/comm/{mission_id}/queue")).json() == []
        await client.patch(f"/api/v1/simulation/rovers/{rover['id']}/autonomy", json={"level": "supervised"})
        queue = (await client.get(f"/api/v1/comm/{mission_id}/queue")).json()
        assert [u["kind"] for u in queue] == ["set_autonomy"] and queue[0]["delivered"] is False

        _window(monkeypatch, open_=True)
        assert (await client.get("/api/v1/comm/status")).json()["open"] is True


def test_telemetry_websocket_sends_history():
    """Sync test: Starlette's TestClient is the only client here that speaks WebSocket."""
    from fastapi.testclient import TestClient
    from core.database import AsyncSessionLocal
    from core.models.telemetry import TelemetryEvent, TelemetryType
    from core.repositories import TelemetryRepository

    from uuid import uuid4

    # A mission id with no lifecycle events, so the history is exactly what is seeded here
    # (the persist listener writes mission events asynchronously).
    mission_id = f"ws-{uuid4()}"
    with TestClient(app) as tc:
        async def seed() -> None:
            async with AsyncSessionLocal() as session:
                for i in range(3):
                    await TelemetryRepository().append(session, TelemetryEvent(
                        type=TelemetryType.POSITION, mission_id=mission_id, rover_id="r", x=i, y=4))
                await session.commit()
        tc.portal.call(seed)

        with tc.websocket_connect(f"/api/v1/telemetry/ws/{mission_id}") as ws:
            history = [ws.receive_json() for _ in range(3)]
        assert {m["type"] for m in history} == {"history"}
        assert [(m["data"]["x"], m["data"]["y"]) for m in history] == [(0, 4), (1, 4), (2, 4)]


class TestSharedEnvironment:
    async def test_concurrent_rovers_keep_each_others_reveals(self, client: AsyncClient, monkeypatch):
        """Two rovers drive at once; the saved map must hold what both of them revealed.
        Before V7 stage 1 each loop saved its own copy and the last save won."""
        from core.config import settings
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.02)
        monkeypatch.setattr(settings, "fog_of_war", True)
        monkeypatch.setattr(settings, "aegis_max_auto_objectives", 0)   # stop when the objectives are done
        monkeypatch.setattr(settings, "sol_rest_seconds", 0.05)
        m = (await client.post("/api/v1/missions/", json={
            "name": "Shared environment",
            "objectives": [
                {"type": "reach_waypoint", "target_x": 15, "target_y": 2, "priority": 1},
                {"type": "reach_waypoint", "target_x": 2, "target_y": 15, "priority": 2},
            ],
        })).json()
        mission_id = m["id"]
        await client.post(f"/api/v1/missions/{mission_id}/start")
        rover_ids = [
            (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission_id, "name": n})).json()["id"]
            for n in ("A", "B")
        ]
        plans = (await client.post("/api/v1/planning/multi-agent", json={"mission_id": mission_id, "rover_ids": rover_ids})).json()
        assert len(plans) == 2
        for plan in plans:
            assert (await client.post("/api/v1/simulation/run", json={"mission_id": mission_id, "plan_id": plan["id"]})).status_code == 202
        for _ in range(400):
            status = (await client.get(f"/api/v1/simulation/{mission_id}/status")).json()
            if not status["running"]:
                break
            await asyncio.sleep(0.05)
        assert not status["running"]

        env = (await client.get(f"/api/v1/missions/{mission_id}/environment")).json()
        assert env["sim_tick"] > 0   # the terrain clock is persisted, not reset on every load
        revealed = {(c["x"], c["y"]) for row in env["grid"]["cells"] for c in row if c["revealed"]}
        r = settings.sensor_range
        for rover in status["rovers"]:
            assert len(rover["path_history"]) > 1, rover["name"]
            seen = {(x + dx, y + dy) for x, y in rover["path_history"]
                    for dx in range(-r, r + 1) for dy in range(-r, r + 1)
                    if 0 <= x + dx < 20 and 0 <= y + dy < 20}
            assert seen <= revealed, f"{rover['name']} lost {len(seen - revealed)} revealed cells"


class TestSolAnomalyLimitApi:
    async def test_ground_recovery_restarts_the_sol_count(self, client: AsyncClient, monkeypatch):
        from core.database import AsyncSessionLocal
        from core.repositories import RoverRepository
        _window(monkeypatch, open_=True)
        mission_id, rover = await _mission_with_rover(client, "Sol anomaly limit")
        anomaly_id = await _seed_anomaly(mission_id, rover["id"], kind="sensor_fault", state="safe_mode")
        async with AsyncSessionLocal() as session:
            repo = RoverRepository()
            r = await repo.get(session, rover["id"])
            r.sol_state.anomalies_this_sol = 3
            r.safe_mode_reason = "3 anomalies this sol (limit 3)"
            await repo.save(session, r)
            await session.commit()
        before = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()["sol_state"]
        assert before["anomalies_this_sol"] == 3 and before["anomaly_limit"] == 3
        assert (await client.patch(f"/api/v1/telemetry/anomalies/{anomaly_id}/resolve", json={})).json()["delivered"]
        after = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()
        assert after["state"] == "idle" and after["sol_state"]["anomalies_this_sol"] == 0

    async def test_steep_wheel_stuck_backs_off_and_replans_in_the_loop(self, client: AsyncClient, monkeypatch):
        """The plan loop carries out REVERSE + replan: back to the previous cell, new route, objective reached."""
        from core.config import settings
        from core.database import AsyncSessionLocal
        from core.models.anomaly import AnomalyType, AnomalySeverity
        from core.models.environment import TerrainType
        from core.repositories import EnvironmentRepository
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.01)
        monkeypatch.setattr(settings, "aegis_max_auto_objectives", 0)
        # The crevasse wall must not spread into the only route while the test drives it.
        monkeypatch.setattr(settings, "terrain_fracture_prob_per_tick", 0.0)
        m = (await client.post("/api/v1/missions/", json={
            "name": "Steep slope", "objectives": [{"type": "reach_waypoint", "target_x": 4, "target_y": 0, "priority": 1}],
        })).json()
        async with AsyncSessionLocal() as session:
            envs = EnvironmentRepository()
            env = await envs.get(session, m["environment_id"])
            for row in env.grid.cells:
                for c in row:
                    c.terrain, c.elevation, c.has_sample = TerrainType.FLAT, 0.0, False
                    c.fallout = 0.0
            for c in env.grid.cells[1]:
                c.terrain = TerrainType.CREVASSE          # row 1 is a wall: the only route runs along row 0
            env.grid.cells[0][1].terrain, env.grid.cells[0][1].elevation = TerrainType.ROCKY, -0.8
            await envs.save(session, env)
            await session.commit()
        await client.post(f"/api/v1/missions/{m['id']}/start")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "S"})).json()

        engine = app.state.simulation_service._executor._anomaly_engine
        fired = []

        def check(r, command, env):
            if (r.x, r.y) == (1, 0) and not fired:
                fired.append(True)
                return engine._make(r, AnomalyType.WHEEL_STUCK, AnomalySeverity.MEDIUM, "test: stuck on a steep slope")
            return None
        monkeypatch.setattr(engine, "check", check)

        plan = (await client.post("/api/v1/planning/auto", json={"mission_id": m["id"], "rover_id": rover["id"]})).json()
        await client.post("/api/v1/simulation/run", json={"mission_id": m["id"], "plan_id": plan["id"]})
        for _ in range(200):
            if not (await client.get(f"/api/v1/simulation/{m['id']}/status")).json()["running"]:
                break
            await asyncio.sleep(0.05)

        assert fired
        events = (await client.get(f"/api/v1/telemetry/events/{m['id']}", params={"types": "mission_event", "limit": 200})).json()
        by_type = {}
        for e in events:
            by_type.setdefault(e["payload"].get("event_type"), []).append(e["payload"])
        assert by_type["fps.rule_triggered"][0]["action"] == "reverse"
        assert any("steep slope" in p["reason"] for p in by_type["replan.triggered"])
        final = (await client.get(f"/api/v1/missions/{m['id']}")).json()
        assert final["objectives"][0]["completed"] is True


class TestExplorationApi:
    async def test_exploration_map(self, client: AsyncClient):
        mission_id, _ = await _mission_with_rover(client, "Exploration API")
        data = (await client.get(f"/api/v1/metrics/missions/{mission_id}/exploration")).json()
        assert data["mission_id"] == mission_id and data["levels"][0][0] == "2"
        assert (await client.get("/api/v1/metrics/missions/nope/exploration")).status_code == 404


class TestEnvironmentEditing:
    """Terrain editor (V7 stage 6): PATCH /missions/{id}/environment/cells."""

    @staticmethod
    async def _flat_mission(client: AsyncClient, objectives: list[dict], name: str = "Editing") -> dict:
        from core.database import AsyncSessionLocal
        from core.models.environment import TerrainType, compute_science_scores
        from core.repositories import EnvironmentRepository
        m = (await client.post("/api/v1/missions/", json={"name": name, "objectives": objectives})).json()
        async with AsyncSessionLocal() as session:
            envs = EnvironmentRepository()
            env = await envs.get(session, m["environment_id"])
            for row in env.grid.cells:
                for c in row:
                    c.terrain, c.elevation, c.has_sample, c.revealed = TerrainType.FLAT, 0.0, False, True
                    c.fallout = 0.0
            compute_science_scores(env.grid)   # a flat map has no science value (and so no detours)
            env.active_geysers, env.hazard_zones = [], []
            await envs.save(session, env)
            await session.commit()
        return m

    async def test_draft_edit_updates_terrain_science_and_geysers(self, client: AsyncClient):
        m = await self._flat_mission(client, [{"type": "reach_waypoint", "target_x": 9, "target_y": 9, "priority": 1}])
        before = (await client.get(f"/api/v1/missions/{m['id']}/environment")).json()
        assert before["grid"]["cells"][5][6]["science_value"] == 0
        r = await client.patch(f"/api/v1/missions/{m['id']}/environment/cells", json={"edits": [
            {"x": 5, "y": 5, "terrain": "geyser"},
            {"x": 2, "y": 7, "terrain": "crevasse"},
            {"x": 3, "y": 3, "has_sample": True},
            {"x": 3, "y": 3, "terrain": "rocky"},      # a later edit of the same cell is merged with the first
        ]})
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["applied"] == 3 and body["live"] is False
        assert sorted(map(tuple, body["blocking"])) == [(2, 7), (5, 5)]
        env = (await client.get(f"/api/v1/missions/{m['id']}/environment")).json()
        cells = env["grid"]["cells"]
        assert cells[5][5]["terrain"] == "geyser" and cells[5][5]["geyser_active"] is True
        assert cells[7][2]["terrain"] == "crevasse"
        assert cells[3][3]["terrain"] == "rocky" and cells[3][3]["has_sample"] is True
        assert cells[5][6]["science_value"] > 0            # proximity to the new vent was recomputed
        assert [5, 5] in env["active_geysers"]
        await asyncio.sleep(0.1)
        events = (await client.get(f"/api/v1/telemetry/events/{m['id']}", params={"types": "mission_event", "limit": 20})).json()
        assert any(e["payload"].get("event_type") == "terrain.edited" and e["payload"]["count"] == 3 for e in events)

    async def test_validation_keeps_key_cells_passable_and_applies_nothing_on_error(self, client: AsyncClient):
        m = await self._flat_mission(client, [{"type": "reach_waypoint", "target_x": 4, "target_y": 4, "priority": 1}])
        await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "V", "start_x": 6, "start_y": 2})
        url = f"/api/v1/missions/{m['id']}/environment/cells"
        cases = [
            ({"x": 0, "y": 0, "terrain": "crevasse"}, "base site"),
            ({"x": 4, "y": 4, "terrain": "crevasse"}, "objective"),
            ({"x": 6, "y": 2, "terrain": "crevasse"}, "position"),
            ({"x": 8, "y": 8, "terrain": "crevasse", "has_sample": True}, "cannot hold a sample"),
            ({"x": 8, "y": 8, "geyser_active": False}, "only geysers"),
            ({"x": 99, "y": 0, "terrain": "ice"}, "outside"),
        ]
        for edit, reason in cases:
            r = await client.patch(url, json={"edits": [{"x": 9, "y": 9, "terrain": "ice"}, edit]})
            assert r.status_code == 409 and reason in r.json()["detail"], (edit, r.text)
        cells = (await client.get(f"/api/v1/missions/{m['id']}/environment")).json()["grid"]["cells"]
        assert cells[9][9]["terrain"] == "flat"           # the valid edit in each batch was not applied
        assert (await client.patch(url, json={"edits": []})).status_code == 422

    async def test_finished_or_unknown_missions_cannot_be_edited(self, client: AsyncClient):
        m = await self._flat_mission(client, [])
        await client.post(f"/api/v1/missions/{m['id']}/start")
        await client.post(f"/api/v1/missions/{m['id']}/complete")
        r = await client.patch(f"/api/v1/missions/{m['id']}/environment/cells", json={"edits": [{"x": 1, "y": 1, "terrain": "ice"}]})
        assert r.status_code == 409 and "completed" in r.json()["detail"]
        assert (await client.patch("/api/v1/missions/nope/environment/cells",
                                   json={"edits": [{"x": 1, "y": 1, "terrain": "ice"}]})).status_code == 404

    async def test_crevasse_on_a_driving_rovers_route_makes_it_replan(self, client: AsyncClient, monkeypatch):
        from core.config import settings
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.05)
        monkeypatch.setattr(settings, "aegis_max_auto_objectives", 0)
        monkeypatch.setattr(settings, "terrain_fracture_prob_per_tick", 0.0)
        monkeypatch.setattr(settings, "terrain_geyser_flip_prob", 0.0)
        m = await self._flat_mission(client, [{"type": "reach_waypoint", "target_x": 12, "target_y": 0, "priority": 1}])
        mid = m["id"]
        engine = app.state.simulation_service._executor._anomaly_engine
        monkeypatch.setattr(engine, "check", lambda *a: None)       # no random anomalies in this test
        await client.post(f"/api/v1/missions/{mid}/start")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mid, "name": "D"})).json()
        plan = (await client.post("/api/v1/planning/auto", json={"mission_id": mid, "rover_id": rover["id"]})).json()
        route = {(s["command"]["target_x"], s["command"]["target_y"]) for s in plan["steps"]}
        assert (8, 0) in route
        await client.post("/api/v1/simulation/run", json={"mission_id": mid, "plan_id": plan["id"]})
        for _ in range(100):                                      # wait until it is driving, before (8, 0)
            if (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()["x"] >= 2:
                break
            await asyncio.sleep(0.02)
        r = await client.patch(f"/api/v1/missions/{mid}/environment/cells", json={"edits": [{"x": 8, "y": 0, "terrain": "crevasse"}]})
        assert r.status_code == 200 and r.json()["live"] is True
        for _ in range(300):
            if not (await client.get(f"/api/v1/simulation/{mid}/status")).json()["running"]:
                break
            await asyncio.sleep(0.05)
        final = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()
        assert [8, 0] not in final["path_history"] and (final["x"], final["y"]) == (12, 0)
        assert (await client.get(f"/api/v1/missions/{mid}")).json()["objectives"][0]["completed"] is True
        anomalies = (await client.get(f"/api/v1/telemetry/anomalies/{mid}")).json()
        assert any(a["type"] == "path_blocked" and (a["x"], a["y"]) == (8, 0) for a in anomalies)


class TestTerrainPhysicsApi:
    """Physics-based terrain (V7 stage 7): wind, vent forecasts and route physics over the API."""

    async def test_environment_carries_wind_forecasts_and_fallout(self, client: AsyncClient):
        m = (await client.post("/api/v1/missions/", json={"name": "Physics", "objectives": []})).json()
        env = (await client.get(f"/api/v1/missions/{m['id']}/environment")).json()
        assert 0 <= env["wind"]["direction_deg"] < 360 and 0 < env["wind"]["speed"] <= 1
        vents = [(c["x"], c["y"]) for row in env["grid"]["cells"] for c in row if c["terrain"] == "geyser"]
        assert sorted((f["x"], f["y"]) for f in env["geyser_forecast"]) == sorted(vents)
        for f in env["geyser_forecast"]:
            assert f["ticks_until"] > 0 and f["next_change_tick"] == env["sim_tick"] + f["ticks_until"]
        erupting = any(f["active"] for f in env["geyser_forecast"])
        has_fallout = any(c["fallout"] > 0 for row in env["grid"]["cells"] for c in row)
        assert has_fallout == erupting

    async def test_wind_persists_through_the_repository(self, client: AsyncClient):
        from core.database import AsyncSessionLocal
        from core.models.environment import Wind
        from core.repositories import EnvironmentRepository
        m = (await client.post("/api/v1/missions/", json={"name": "Wind", "objectives": []})).json()
        async with AsyncSessionLocal() as session:
            envs = EnvironmentRepository()
            env = await envs.get(session, m["environment_id"])
            env.wind = Wind(direction_deg=123.4, speed=0.66, changed_tick=7)
            await envs.save(session, env)
            await session.commit()
        wind = (await client.get(f"/api/v1/missions/{m['id']}/environment")).json()["wind"]
        assert wind == {"direction_deg": 123.4, "speed": 0.66, "changed_tick": 7}

    async def test_plan_records_route_physics_for_explain(self, client: AsyncClient):
        m = await TestEnvironmentEditing._flat_mission(
            client, [{"type": "reach_waypoint", "target_x": 4, "target_y": 3, "priority": 1}], name="Route physics")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "P"})).json()
        plan = (await client.post("/api/v1/planning/auto", json={"mission_id": m["id"], "rover_id": rover["id"]})).json()
        assert plan["metadata"]["physics"]["turns"] == 1          # straight runs: one bend on a flat map
        explained = (await client.get(f"/api/v1/explain/plan/{plan['id']}")).json()
        assert explained["physics"]["turns"] == 1 and "Terrain physics" in explained["llm_context"]

    async def test_editing_a_vent_restarts_its_cycle(self, client: AsyncClient):
        m = await TestEnvironmentEditing._flat_mission(client, [], name="Vent edit")
        url = f"/api/v1/missions/{m['id']}/environment/cells"
        await client.patch(url, json={"edits": [{"x": 5, "y": 5, "terrain": "geyser", "geyser_active": False}]})
        env = (await client.get(f"/api/v1/missions/{m['id']}/environment")).json()
        cell = env["grid"]["cells"][5][5]
        assert cell["geyser_active"] is False and cell["geyser_pressure"] == 0.0
        [fc] = env["geyser_forecast"]
        assert not fc["active"] and fc["ticks_until"] > 1
        await client.patch(url, json={"edits": [{"x": 5, "y": 5, "geyser_active": True}]})
        env = (await client.get(f"/api/v1/missions/{m['id']}/environment")).json()
        assert env["grid"]["cells"][5][5]["geyser_pressure"] == 1.0
        assert any(c["fallout"] > 0 for row in env["grid"]["cells"] for c in row)


class TestPlanLoopFinalState:
    async def test_a_final_sample_is_committed_with_the_rover_idle(self, client: AsyncClient, monkeypatch):
        from core.config import settings
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.02)
        monkeypatch.setattr(settings, "aegis_max_auto_objectives", 0)
        monkeypatch.setattr(settings, "terrain_fracture_prob_per_tick", 0.0)
        # A second objective walled in by crevasses keeps the mission open, so no
        # mission-completed commit happens to save the rover at the end of the loop.
        m = await TestEnvironmentEditing._flat_mission(client, [
            {"type": "collect_sample", "target_x": 2, "target_y": 0, "priority": 1},
            {"type": "reach_waypoint", "target_x": 9, "target_y": 9, "priority": 2},
        ], name="Final sample")
        mid = m["id"]
        await client.patch(f"/api/v1/missions/{mid}/environment/cells", json={"edits": [
            {"x": x, "y": y, "terrain": "crevasse"} for x, y in ((8, 9), (10, 9), (9, 8), (9, 10))]})
        engine = app.state.simulation_service._executor._anomaly_engine
        monkeypatch.setattr(engine, "check", lambda *a: None)
        await client.post(f"/api/v1/missions/{mid}/start")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mid, "name": "S"})).json()
        plan = (await client.post("/api/v1/planning/auto", json={"mission_id": mid, "rover_id": rover["id"]})).json()
        assert plan["steps"][-1]["command"]["type"] == "collect_sample"
        await client.post("/api/v1/simulation/run", json={"mission_id": mid, "plan_id": plan["id"]})
        for _ in range(200):
            if not (await client.get(f"/api/v1/simulation/{mid}/status")).json()["running"]:
                break
            await asyncio.sleep(0.02)
        final = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()
        assert final["state"] == "idle" and final["samples_collected"] == 1
        assert (await client.get(f"/api/v1/missions/{mid}")).json()["status"] == "active"


class TestRlPolicyApi:
    """Trained RL policy (V7 stage 8): GET /planning/policies and per-request rl_policy."""

    async def test_policies_endpoint_lists_both_and_the_default(self, client: AsyncClient):
        from core.config import settings
        body = (await client.get("/api/v1/planning/policies")).json()
        assert body["default"] == settings.rl_policy
        trained = next(p for p in body["policies"] if p["id"] == "trained")
        assert [p["id"] for p in body["policies"]] == ["heuristic", "trained"]
        assert trained["model"]["name"] == "value_v1" and trained["model"]["fit"]["r2"] > 0.9

    async def test_auto_plan_with_each_policy(self, client: AsyncClient):
        m = await TestEnvironmentEditing._flat_mission(
            client, [{"type": "reach_waypoint", "target_x": 6, "target_y": 4, "priority": 1}], name="RL policies")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Q"})).json()
        for policy in ("heuristic", "trained"):
            r = await client.post("/api/v1/planning/auto", json={
                "mission_id": m["id"], "rover_id": rover["id"], "planner": "rl", "rl_policy": policy})
            assert r.status_code == 201, r.text
            plan = r.json()
            assert plan["metadata"]["policy_kind"] == policy and plan["waypoints"][-1] == [6, 4]
        bad = await client.post("/api/v1/planning/auto", json={
            "mission_id": m["id"], "rover_id": rover["id"], "planner": "rl", "rl_policy": "random"})
        assert bad.status_code == 422


class TestClaudeContext:
    """What the plan analysis tells Claude: the rover's real state and the operating facts."""

    async def test_plan_context_has_rover_state_and_labelled_battery(self, client: AsyncClient):
        m = await TestEnvironmentEditing._flat_mission(
            client, [{"type": "reach_waypoint", "target_x": 3, "target_y": 0, "priority": 1}], name="Claude context")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Ctx"})).json()
        plan = (await client.post("/api/v1/planning/auto", json={"mission_id": m["id"], "rover_id": rover["id"]})).json()
        context = (await client.get(f"/api/v1/explain/plan/{plan['id']}")).json()["llm_context"]
        assert f"Rover Ctx: state idle, at (0,0), battery 1000/1000 units (100.0%), RTG-powered" in context
        assert "deviation budget 3 cell(s) off the route" in context
        assert "... 3 MOVE step(s) from (1, 0) to (3, 0) ..." in context
        assert "Planned battery use (sum of this plan's step estimates, not the rover's charge): 30.0 units" in context
        assert "unknown, not zero" not in context
        assert "Wind: blowing toward the" in context and "°" not in context.split("Wind:")[1].split("\n")[0]
        assert "Geyser vents:" in context and "Pending anomalies: none" in context
        assert "Shared hazard map: no marked cells" in context

    async def test_old_plans_get_a_route_estimate_and_pending_anomalies_are_listed(self, client: AsyncClient):
        from core.database import AsyncSessionLocal
        from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
        from core.repositories import AnomalyRepository, PlanRepository
        m = await TestEnvironmentEditing._flat_mission(
            client, [{"type": "reach_waypoint", "target_x": 3, "target_y": 0, "priority": 1}], name="Old plan")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Old"})).json()
        plan = (await client.post("/api/v1/planning/auto", json={"mission_id": m["id"], "rover_id": rover["id"]})).json()
        async with AsyncSessionLocal() as session:
            plans = PlanRepository()
            p = await plans.get(session, plan["id"])
            p.estimated_total_battery = 0.0                # as plans saved before stage 7 were
            await plans.save(session, p)
            await AnomalyRepository().append(session, Anomaly(
                type=AnomalyType.LOW_BATTERY, severity=AnomalySeverity.CRITICAL, mission_id=m["id"],
                rover_id=rover["id"], x=0, y=0, description="Battery critically low: 12.0%"))
            await session.commit()
        context = (await client.get(f"/api/v1/explain/plan/{plan['id']}")).json()["llm_context"]
        assert "about 30 units, recomputed from the route" in context      # 3 flat cells × 10
        assert "Pending anomalies (ground resolves these): low_battery (critical) at (0,0)" in context

    def test_operating_facts_rule_out_invented_capabilities(self):
        from services.explainability_service.service import with_operating_facts
        system = with_operating_facts("Prompt.")
        assert system.startswith("Prompt.") and "RTG, not solar panels" in system
        assert "cannot uplink MOVE, CHARGE or WAIT" in system and "y grows to the south" in system
        assert "resolving a low_battery anomaly recharges the rover to full (1000 units)" in system
        assert "Safe mode is not an anomaly of its own" in system and "A rover with nothing to do, or in safe mode, does not rest" in system
        assert "Neither changes fallout" in system and "there is no manual hazard marking" in system
        assert "A rest uses no drive steps" in system and "raises a critical low_battery anomaly instead of acting" in system
        assert "rests back up when it is next tasked and raises no anomaly" in system
        assert "A flat drive step costs about 10 units" in system and "a sample 25" in system
        assert "not caused by the terrain, slope or vents" in system and "do not invent a cause" in system
        assert "does not drain while the rover is idle" in system and "battery % are unrelated" in system
        assert "Dismissing and resolving an anomaly are the same ground action" in system
        assert "no ground checkpoints" in system and "not a number of detours" in system
        assert "Generating or executing a plan, editing the terrain and clearing the hazard map take effect at once" in system
        assert "an archived sample has already been analysed" in system and "It drains 10% of capacity at once" in system
        assert "low_battery and comm_loss none" in system and "it never triggers safe mode" in system

    async def test_instrument_brief_context_labels_units_and_lists_anomalies(self, client: AsyncClient):
        from core.database import AsyncSessionLocal
        from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
        from core.repositories import AnomalyRepository
        from services.explainability_service.service import ExplainabilityService
        m = (await client.post("/api/v1/missions/", json={"name": "Brief", "objectives": []})).json()
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Br"})).json()
        async with AsyncSessionLocal() as session:
            await AnomalyRepository().append(session, Anomaly(
                type=AnomalyType.LOW_BATTERY, severity=AnomalySeverity.CRITICAL, mission_id=m["id"],
                rover_id=rover["id"], x=0, y=0, description="Battery critically low: 12.0%"))
            await session.commit()
            data = await ExplainabilityService().explain_instruments(session, rover["id"])
        assert data["pending_anomalies"] == [{"type": "low_battery", "severity": "critical",
                                              "description": "Battery critically low: 12.0%"}]
        assert set(data["instrument_health_thresholds_pct"]) == {"degraded_below", "offline_at_or_below"}
        assert data["battery_units"] == 1000.0 and "requires" in data["recalibration"]
        assert "not battery" in data["field_notes"]["health"]
        assert "one COLLECT_SAMPLE" in data["field_notes"]["use"] and "the rover rests first" in data["recalibration"]["requires"]


class TestExplainContexts:
    """Mission, anomaly and samples explanations: only real ground actions, current rover state."""

    def test_anomaly_recommendations_use_only_real_ground_actions(self):
        from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
        from services.explainability_service.service import ExplainabilityService
        svc = ExplainabilityService()
        for t in AnomalyType:
            recs = " ".join(svc._anomaly_recommendations(Anomaly(
                type=t, severity=AnomalySeverity.MEDIUM, mission_id="m", rover_id="r", x=0, y=0, description="")))
            for invented in ("CHARGE", "WAIT", "Abort", "self-test"):
                assert invented not in recs, (t, recs)

    async def test_mission_and_anomaly_contexts_show_status_and_rover(self, client: AsyncClient):
        from core.database import AsyncSessionLocal
        from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
        from core.repositories import AnomalyRepository
        from services.explainability_service.service import ExplainabilityService
        m = (await client.post("/api/v1/missions/", json={"name": "Contexts", "objectives": [
            {"type": "reach_waypoint", "target_x": 2, "target_y": 1, "priority": 1}]})).json()
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Cx"})).json()
        async with AsyncSessionLocal() as session:
            repo = AnomalyRepository()
            spike = Anomaly(type=AnomalyType.ENERGY_SPIKE, severity=AnomalySeverity.LOW, mission_id=m["id"],
                            rover_id=rover["id"], x=0, y=0, description="spike")
            low = Anomaly(type=AnomalyType.LOW_BATTERY, severity=AnomalySeverity.CRITICAL, mission_id=m["id"],
                          rover_id=rover["id"], x=0, y=0, description="Battery critically low: 12.0%")
            await repo.append(session, spike)
            await repo.append(session, low)
            await repo.resolve(session, spike.id, "ignored")
            await session.commit()
            svc = ExplainabilityService()
            mission = await svc.explain_mission(session, m["id"])
            anomaly = await svc.explain_anomaly(session, low.id)
        assert mission["anomalies"]["pending"] == 1 and mission["anomalies"]["resolved"] == 1
        assert mission["objectives"]["list"][0]["target"] == [2, 1] and mission["rover_count"] == 1
        assert mission["rovers"][0].startswith("Rover Cx: state idle") and "low_battery (critical)" in mission["rovers"][0]
        assert anomaly["rover_now"].startswith("Rover Cx: state idle, at (0,0), battery 1000/1000")
        assert anomaly["recommended_actions"][0].startswith("Resolve this anomaly: it recharges the rover to full")
        assert mission["environment"].startswith("Grid: ") and "Wind: blowing toward the" in mission["environment"]
        history = anomaly["rover_anomaly_history"]
        assert len(history) == 2 and "energy_spike (low, ignored) at (0,0)" in history[0] and "low_battery (critical, pending)" in history[1]
        assert "0 rest phase(s), 0 opportunistic detour(s), 0 hazard reroute(s)" in anomaly["rover_now"]
        assert "all nominal" in anomaly["rover_now"] and "side of erupting vents (downwind)" in mission["environment"]
        assert anomaly["rover_samples"] == {"by_state": {}, "can_be_analysed_now": 0}
        assert mission["samples"]["can_be_analysed_now"] == 0
        assert mission["pending_objectives_and_nearby_vents"][0].startswith("(2,1) reach_waypoint: ")
        assert "do not infer causes from events far earlier" in anomaly["activity_note"] and "not pending now" in anomaly["activity_note"]

    def test_objective_vent_risks_give_side_and_drift(self):
        from types import SimpleNamespace
        from core.models.environment import Cell, Environment, Grid, TerrainType
        from services.explainability_service.service import objective_vent_risks
        cells = [[Cell(x=x, y=y, terrain=TerrainType.FLAT, revealed=True) for x in range(10)] for y in range(10)]
        cells[2][6] = Cell(x=6, y=2, terrain=TerrainType.GEYSER, revealed=True)
        env = Environment(id="vents", grid=Grid(width=10, height=10, cells=cells))
        env.wind.direction_deg = 270.0  # blowing toward the north
        south = SimpleNamespace(type=SimpleNamespace(value="collect_sample"), target_x=6, target_y=6)
        north = SimpleNamespace(type=SimpleNamespace(value="collect_sample"), target_x=6, target_y=0)
        far = SimpleNamespace(type=SimpleNamespace(value="collect_sample"), target_x=0, target_y=9)
        below, above, none = objective_vent_risks(env, [south, north, far])
        assert "vent (6,2) 4 cell(s) to the north" in below and "drifts away from the objective" in below
        assert "vent (6,2) 2 cell(s) to the south" in above and "drifts toward the objective" in above
        assert none.endswith("no vent within 4 cells")

    async def test_anomaly_context_shows_activity_and_untracked_samples(self, client: AsyncClient):
        from datetime import timedelta
        from core.database import AsyncSessionLocal
        from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
        from core.models.telemetry import TelemetryEvent, TelemetryType
        from core.repositories import AnomalyRepository, RoverRepository, TelemetryRepository
        from services.explainability_service.service import ExplainabilityService
        m = (await client.post("/api/v1/missions/", json={"name": "Trail", "objectives": []})).json()
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Tr"})).json()
        async with AsyncSessionLocal() as session:
            low = Anomaly(type=AnomalyType.LOW_BATTERY, severity=AnomalySeverity.CRITICAL, mission_id=m["id"],
                          rover_id=rover["id"], x=3, y=4, description="Battery critically low: 14.0%")
            telemetry = TelemetryRepository()
            for i, when in enumerate((-2, -1, 1)):
                await telemetry.append(session, TelemetryEvent(
                    type=TelemetryType.POSITION, mission_id=m["id"], rover_id=rover["id"], x=i, y=4,
                    battery=150.0 - i, battery_pct=15.0, timestamp=low.detected_at + timedelta(seconds=when),
                    payload={"command_type": "move"}))
            await AnomalyRepository().append(session, low)
            repo = RoverRepository()
            r = await repo.get(session, rover["id"])
            r.samples_collected = 2
            await repo.save(session, r)
            await session.commit()
            data = await ExplainabilityService().explain_anomaly(session, low.id)
        trail = data["rover_activity_around_detection"]
        assert len(trail) == 3 and "position: move at (0,4), battery 150" in trail[0] and "at (2,4)" in trail[2]
        assert data["rover_samples"]["not_in_registry"] == 2 and "cannot be analysed" in data["rover_samples"]["note"]

    async def test_mission_and_anomaly_use_their_own_prompts(self, client: AsyncClient, monkeypatch):
        import anthropic
        from core.config import settings
        from core.database import AsyncSessionLocal
        from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
        from core.repositories import AnomalyRepository
        from services.explainability_service import service as explain
        systems: list[str] = []

        class _Stream:
            text_stream = None

            async def __aenter__(self):
                async def chunks():
                    yield "ok"
                self.text_stream = chunks()
                return self

            async def __aexit__(self, *exc):
                return False

        class _Client:
            def __init__(self, **kwargs):
                self.messages = self

            def stream(self, **kwargs):
                systems.append(kwargs["system"])
                return _Stream()

        monkeypatch.setattr(settings, "anthropic_api_key", "test-key")
        monkeypatch.setattr(anthropic, "AsyncAnthropic", _Client)
        m = (await client.post("/api/v1/missions/", json={"name": "Prompts", "objectives": []})).json()
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Pr"})).json()
        async with AsyncSessionLocal() as session:
            low = Anomaly(type=AnomalyType.LOW_BATTERY, severity=AnomalySeverity.CRITICAL, mission_id=m["id"],
                          rover_id=rover["id"], x=0, y=0, description="Battery critically low: 12.0%")
            await AnomalyRepository().append(session, low)
            await session.commit()
            svc = explain.ExplainabilityService()
            assert [c async for c in svc.explain_with_claude(session, "mission", m["id"])] == ["ok"]
            assert [c async for c in svc.explain_with_claude(session, "anomaly", low.id)] == ["ok"]
        assert systems[0].startswith(explain._MISSION_SYSTEM_PROMPT)
        assert systems[1].startswith(explain._ANOMALY_SYSTEM_PROMPT)
        assert "planner strategy" not in systems[0] + systems[1] and "Operating facts" in systems[1]

    async def test_samples_context_explains_the_lifecycle(self, client: AsyncClient):
        from core.database import AsyncSessionLocal
        from core.models.environment import TerrainType
        from core.models.sample import Sample
        from core.repositories import SampleRepository
        from services.explainability_service.service import ExplainabilityService
        m = (await client.post("/api/v1/missions/", json={"name": "Sample notes", "objectives": []})).json()
        async with AsyncSessionLocal() as session:
            await SampleRepository().save(session, Sample(
                code="ENC-001", mission_id=m["id"], rover_id="r", rover_name="R", x=1, y=1, terrain=TerrainType.ROCKY))
            await session.commit()
            data = await ExplainabilityService().explain_samples(session, m["id"])
        notes = data["field_notes"]
        assert "an analysed or archived sample cannot be analysed again" in notes["state"]
        assert "Night, spectrometer health and collection time do not change the readings" in notes["readings"] and "Crevasse cells are impassable" in notes["readings"]
        assert data["samples_by_terrain"] == {"rocky": 1} and data["grid"].endswith("north to south")
        assert sum(data["terrain_types_on_the_map"].values()) > 0 and "provisional" in notes["spectrometer"]
        assert "null for analyses made before instrument health was tracked" in notes["analysis.spectrometer_health"]
        assert data["samples"][0]["state"] == "collected"


class TestRecalibrationKeepsTheReserve:
    async def test_low_rover_rests_before_recalibrating(self, client: AsyncClient, monkeypatch):
        from core.config import settings
        from core.database import AsyncSessionLocal
        from core.repositories import RoverRepository
        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        monkeypatch.setattr(settings, "sol_rest_seconds", 0.02)
        m = (await client.post("/api/v1/missions/", json={"name": "Recal reserve", "objectives": []})).json()
        await client.post(f"/api/v1/missions/{m['id']}/start")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Rc"})).json()
        async with AsyncSessionLocal() as session:
            repo = RoverRepository()
            r = await repo.get(session, rover["id"])
            r.battery = 210.0                              # reserve 200: a 30-unit recalibration would breach it
            r.instrument(r.instruments[0].kind).health = 50.0
            await repo.save(session, r)
            await session.commit()
        res = await client.post(f"/api/v1/simulation/rovers/{rover['id']}/instruments/camera/maintain")
        assert res.status_code == 200 and res.json()["delivered"] is True
        assert res.json()["result"]["maintained"] is True
        after = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()
        assert after["battery"] == 210.0 + settings.sol_recharge - settings.instrument_maintenance_cost
        assert after["state"] == "idle" and after["sol_state"]["rests"] == 1

    async def test_cost_above_what_the_reserve_allows_is_refused(self, client: AsyncClient, monkeypatch):
        from core.config import settings
        monkeypatch.setattr(settings, "instrument_maintenance_cost", 900.0)   # more than capacity minus the 20% reserve
        m = (await client.post("/api/v1/missions/", json={"name": "Recal refuse", "objectives": []})).json()
        await client.post(f"/api/v1/missions/{m['id']}/start")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Rf"})).json()
        res = await client.post(f"/api/v1/simulation/rovers/{rover['id']}/instruments/camera/maintain")
        assert res.status_code == 409 and "more than the rover can hold above its 20% reserve" in res.json()["detail"]
