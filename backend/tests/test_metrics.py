"""Tests for the Operations Metrics Dashboard (V5): KPI maths and the metrics API."""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient, ASGITransport

from core.config import settings
from core.database import AsyncSessionLocal
from core.models.environment import TerrainType
from core.repositories import EnvironmentRepository
from services.metrics_service.kpis import (
    Interval, battery_consumed, covered_seconds, downtime_intervals, pct, rate_per,
)
from main import app

T0 = datetime(2026, 1, 1, tzinfo=timezone.utc)


def t(s: float) -> datetime:
    return T0 + timedelta(seconds=s)


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac


class TestKpiMaths:
    def test_battery_consumed_ignores_recharges(self):
        assert battery_consumed(1000, [990, 980, 1000, 950]) == 70

    def test_rates_and_percentages_handle_zero(self):
        assert rate_per(3, 1500, 1000) == 2.0
        assert rate_per(3, 0, 1000) is None
        assert pct(1, 4) == 25.0 and pct(1, 0) is None

    def test_covered_seconds_merges_and_clips(self):
        window = Interval(t(0), t(100))
        spans = [Interval(t(-10), t(10)), Interval(t(5), t(20)), Interval(t(50), t(60)), Interval(t(95), t(200))]
        assert covered_seconds(spans, window) == 20 + 10 + 5

    def test_downtime_intervals(self):
        anomalies = [(t(10), t(15)), (t(40), None)]
        out = downtime_intervals(anomalies, [t(20)], [t(30)], now=t(100), still_down=True)
        assert Interval(t(10), t(15)) in out
        assert Interval(t(40), t(100)) in out      # unresolved while still disabled
        assert Interval(t(20), t(30)) in out       # safe mode closed by the recovery
        closed = downtime_intervals([(t(40), None)], [], [], now=t(100), still_down=False)
        assert closed == [Interval(t(40), t(40))]


async def _flat_mission(client: AsyncClient, objectives: list[dict]) -> dict:
    mission = (await client.post("/api/v1/missions/", json={
        "name": "Metrics", "grid_width": 10, "grid_height": 10, "objectives": objectives,
    })).json()
    async with AsyncSessionLocal() as session:
        repo = EnvironmentRepository()
        env = await repo.get(session, mission["environment_id"])
        for row in env.grid.cells:
            for c in row:
                c.terrain, c.elevation, c.has_sample, c.science_value = TerrainType.FLAT, 0.0, False, 0.0
        await repo.save(session, env)
        await session.commit()
    return mission


class TestMetricsApi:
    async def test_mission_without_activity(self, client: AsyncClient):
        mission = await _flat_mission(client, [])
        m = (await client.get(f"/api/v1/metrics/missions/{mission['id']}")).json()
        assert m["has_activity"] is False
        assert m["science_return_rate"] is None and m["plan_adherence_pct"] is None
        assert m["uptime_pct"] is None and m["coverage_pct"] is None
        assert m["total_cells"] == 100
        assert (await client.get("/api/v1/metrics/missions/nope")).status_code == 404
        listing = (await client.get("/api/v1/metrics/missions")).json()
        assert any(x["mission_id"] == mission["id"] for x in listing)

    async def test_kpis_after_a_run(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.0)
        monkeypatch.setattr(settings, "comm_delay_seconds", 0.0)
        monkeypatch.setattr(settings, "terrain_fracture_prob_per_tick", 0.0)
        monkeypatch.setattr(settings, "terrain_geyser_flip_prob", 0.0)
        monkeypatch.setattr(settings, "opportunistic_deviation_budget", 0)
        sim = app.state.simulation_service
        monkeypatch.setattr(sim._executor._anomaly_engine, "check", lambda *a, **k: None)

        mission = await _flat_mission(client, [{"type": "collect_sample", "target_x": 4, "target_y": 0, "priority": 1}])
        mid = mission["id"]
        await client.post(f"/api/v1/missions/{mid}/start")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mid, "name": "KPI"})).json()
        plan = (await client.post("/api/v1/planning/auto", json={
            "mission_id": mid, "rover_id": rover["id"], "start_x": 0, "start_y": 0, "planner": "astar",
        })).json()
        await client.post("/api/v1/simulation/run", json={"mission_id": mid, "plan_id": plan["id"]})
        for _ in range(100):
            if not (await client.get(f"/api/v1/simulation/{mid}/status")).json()["running"]:
                break
            await asyncio.sleep(0.05)

        m = (await client.get(f"/api/v1/metrics/missions/{mid}")).json()
        assert m["has_activity"] is True
        assert m["executed_steps"] == len(plan["steps"]) == 5   # 4 moves + 1 sample
        assert m["plan_adherence_pct"] == 100.0
        assert m["samples"] == 1
        expected_battery = 4 * settings.rover_move_cost + settings.rover_sample_cost
        assert m["battery_consumed"] == pytest.approx(expected_battery)
        assert m["science_return_rate"] == pytest.approx(1000 / expected_battery, abs=0.01)
        assert m["uptime_pct"] == 100.0
        assert m["cells_visited"] == 5 and m["coverage_pct"] == 5.0
        assert m["rovers"][0]["name"] == "KPI"

    async def test_ground_recovery_is_recorded_for_uptime(self, client: AsyncClient, monkeypatch):
        from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
        from core.models.rover import RoverState
        from core.repositories import AnomalyRepository, RoverRepository
        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        mission = await _flat_mission(client, [])
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission["id"], "name": "Safe"})).json()
        async with AsyncSessionLocal() as session:
            r = await RoverRepository().get(session, rover["id"])
            r.state = RoverState.SAFE_MODE
            await RoverRepository().save(session, r)
            anomaly = Anomaly(type=AnomalyType.LOW_BATTERY, severity=AnomalySeverity.CRITICAL,
                              mission_id=mission["id"], rover_id=rover["id"], x=0, y=0)
            await AnomalyRepository().append(session, anomaly)
            await session.commit()
        r = await client.patch(f"/api/v1/telemetry/anomalies/{anomaly.id}/resolve", json={"resolution": "ignored"})
        assert r.json()["delivered"] is True
        for _ in range(50):
            events = (await client.get(f"/api/v1/telemetry/events/{mission['id']}", params={"limit": 100})).json()
            if any(e["payload"].get("event_type") == "fps.safe_mode_exited" for e in events):
                break
            await asyncio.sleep(0.02)
        exited = [e for e in events if e["payload"].get("event_type") == "fps.safe_mode_exited"]
        assert exited and exited[0]["payload"]["to"] == "idle" and exited[0]["payload"]["by"] == "ground"
