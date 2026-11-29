"""Tests for Instrument Health (V5): wear, sensor faults, offline effects, maintenance, API."""
import asyncio
import random

import pytest
from httpx import AsyncClient, ASGITransport

from core.config import settings
from core.database import AsyncSessionLocal
from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
from core.models.command import Command, CommandType
from core.models.environment import Cell, Environment, Grid, TerrainType
from core.models.instrument import InstrumentKind, InstrumentStatus
from core.models.plan import PlanStep
from core.models.rover import Rover
from core.repositories import EnvironmentRepository, RoverRepository, SampleRepository
from services.sample_service.analysis import new_sample
from services.simulation_service.anomaly_engine import AnomalyEngine
from services.simulation_service.instruments import (
    fault_probability, maintain, recommend, wear, wear_for_anomaly, wear_for_command,
)
from services.simulation_service.opportunistic import find_opportunity
from main import app

C, D, S = InstrumentKind.CAMERA, InstrumentKind.DRILL, InstrumentKind.SPECTROMETER


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac


def _env(terrain: TerrainType = TerrainType.FLAT, size: int = 10) -> Environment:
    cells = [[Cell(x=x, y=y, terrain=terrain, revealed=True) for x in range(size)] for y in range(size)]
    return Environment(id="i-env", grid=Grid(width=size, height=size, cells=cells))


def _cmd(t: CommandType, **payload: object) -> Command:
    return Command(mission_id="m", rover_id="r", type=t, target_x=0, target_y=0, payload=dict(payload))


class TestWear:
    def test_every_rover_starts_with_three_nominal_instruments(self):
        rover = Rover(name="R")
        assert {i.kind for i in rover.instruments} == {C, D, S}
        assert all(i.health == 100 and i.status == InstrumentStatus.NOMINAL for i in rover.instruments)

    def test_use_wear_per_command_and_terrain(self):
        rover = Rover(name="R")
        wear_for_command(rover, _cmd(CommandType.MOVE), _env())
        assert rover.instrument(C).health == pytest.approx(99.85) and rover.instrument(C).uses == 1
        wear_for_command(rover, _cmd(CommandType.COLLECT_SAMPLE), _env(TerrainType.ICE))
        ice = 100 - rover.instrument(D).health
        rover2 = Rover(name="R2")
        wear_for_command(rover2, _cmd(CommandType.COLLECT_SAMPLE), _env(TerrainType.ROCKY))
        assert 100 - rover2.instrument(D).health > ice
        wear_for_command(rover, _cmd(CommandType.WAIT, investigate=True), _env())
        assert rover.instrument(S).uses == 1

    def test_status_change_reported_once_when_crossing(self):
        rover = Rover(name="R")
        rover.instrument(S).health = settings.instrument_degraded_threshold + 1
        change = wear(rover, S, 2.0)
        assert change and (change.before, change.after) == (InstrumentStatus.NOMINAL, InstrumentStatus.DEGRADED)
        assert wear(rover, S, 0.5) is None

    def test_anomalies_wear_instruments(self):
        rover = Rover(name="R")
        geyser = Anomaly(type=AnomalyType.GEYSER_PROXIMITY, severity=AnomalySeverity.HIGH,
                         mission_id="m", rover_id=rover.id, x=0, y=0)
        wear_for_anomaly(rover, geyser)
        assert rover.instrument(C).health < 100 and rover.instrument(C).uses == 0
        fault = Anomaly(type=AnomalyType.SENSOR_FAULT, severity=AnomalySeverity.MEDIUM,
                        mission_id="m", rover_id=rover.id, x=0, y=0, instrument="drill")
        wear_for_anomaly(rover, fault)
        assert rover.instrument(D).faults == 1 and rover.instrument(D).health < 100


class TestFaults:
    def test_fault_probability_only_while_degraded(self):
        rover = Rover(name="R")
        inst = rover.instrument(D)
        assert fault_probability(inst) == 0
        inst.health = 40
        assert 0 < fault_probability(inst) < settings.instrument_fault_prob_max
        inst.health = settings.instrument_critical_threshold
        assert inst.status == InstrumentStatus.OFFLINE and fault_probability(inst) == 0

    def test_degraded_instrument_raises_sensor_fault(self, monkeypatch):
        monkeypatch.setattr(random, "random", lambda: 0.0)
        rover = Rover(name="R", mission_id="m")
        rover.instrument(C).health = 40
        anomaly = AnomalyEngine().check(rover, _cmd(CommandType.MOVE), _env())
        assert anomaly and anomaly.type == AnomalyType.SENSOR_FAULT and anomaly.instrument == "camera"


class TestMaintenanceAndAdvice:
    def test_maintain_restores_up_to_a_dropping_ceiling(self):
        rover = Rover(name="R")
        inst = rover.instrument(S)
        inst.health = 20
        before, after, change = maintain(rover, S)
        assert (before, after) == (20, 20 + settings.instrument_maintenance_restore)
        assert change and change.after == InstrumentStatus.DEGRADED
        assert inst.ceiling == 100 - settings.instrument_ceiling_loss and inst.maintenance_count == 1
        assert rover.battery == 1000 - settings.instrument_maintenance_cost
        inst.health = 94
        maintain(rover, S)
        assert inst.health == 95  # capped by the ceiling before this recalibration

    def test_recommendations_ranked_by_urgency(self):
        rover = Rover(name="R")
        rover.instrument(D).health = 10
        rover.instrument(S).health = 50
        recs = recommend(rover)
        assert [(r.instrument, r.priority) for r in recs[:2]] == [(D, "high"), (S, "medium")]
        assert recommend(Rover(name="Fresh")) == []

    def test_offline_drill_blocks_sample_detours(self):
        rover = Rover(name="R", mission_id="m", battery=1000.0, deviation_budget=3)
        env = _env()
        env.grid.get_cell(4, 2).has_sample = True
        pending = [PlanStep(sequence=i, estimated_battery_cost=10.0, command=Command(
            mission_id="m", rover_id=rover.id, type=CommandType.MOVE, target_x=x, target_y=0)) for i, x in enumerate(range(10))]
        assert find_opportunity(rover, env, pending, 0, [], set()) is not None
        rover.instrument(D).health = 5
        assert find_opportunity(rover, env, pending, 0, [], set()) is None


async def _mission(client: AsyncClient, name: str = "Instruments") -> tuple[str, str, dict]:
    r = await client.post("/api/v1/missions/", json={"name": name, "grid_width": 10, "grid_height": 10})
    mission = r.json()
    await client.post(f"/api/v1/missions/{mission['id']}/start")
    rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission["id"], "name": "Payload"})).json()
    return mission["id"], rover["id"], mission


async def _set_health(rover_id: str, kind: InstrumentKind, health: float) -> None:
    async with AsyncSessionLocal() as session:
        repo = RoverRepository()
        rover = await repo.get(session, rover_id)
        rover.instrument(kind).health = health
        await repo.save(session, rover)
        await session.commit()


class TestInstrumentApi:
    async def test_report_and_maintenance(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        _, rover_id, _ = await _mission(client)
        report = (await client.get(f"/api/v1/simulation/rovers/{rover_id}/instruments")).json()
        assert len(report["instruments"]) == 3 and report["recommendations"] == []

        await _set_health(rover_id, S, 20)
        report = (await client.get(f"/api/v1/simulation/rovers/{rover_id}/instruments")).json()
        assert report["recommendations"][0]["priority"] == "high"

        r = await client.post(f"/api/v1/simulation/rovers/{rover_id}/instruments/spectrometer/maintain")
        assert r.status_code == 200 and r.json()["delivered"] is True
        assert r.json()["result"]["maintained"] is True
        rover = (await client.get(f"/api/v1/simulation/rovers/{rover_id}")).json()
        spec = next(i for i in rover["instruments"] if i["kind"] == "spectrometer")
        assert spec["health"] == 20 + settings.instrument_maintenance_restore and spec["maintenance_count"] == 1

        events = (await client.get(f"/api/v1/telemetry/events/{rover['mission_id']}", params={"limit": 200})).json()
        for _ in range(20):
            if any(e["type"] == "instrument_event" for e in events):
                break
            await asyncio.sleep(0.02)
            events = (await client.get(f"/api/v1/telemetry/events/{rover['mission_id']}", params={"limit": 200})).json()
        assert any(e["payload"].get("event_type") == "instrument.maintained" for e in events)

    async def test_maintenance_validation(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", 0.0)
        _, rover_id, _ = await _mission(client)
        assert (await client.post(f"/api/v1/simulation/rovers/{rover_id}/instruments/laser/maintain")).status_code == 422
        assert (await client.post("/api/v1/simulation/rovers/nope/instruments/drill/maintain")).status_code == 404
        assert (await client.get("/api/v1/simulation/rovers/nope/instruments")).status_code == 404
        r = await client.post(f"/api/v1/simulation/rovers/{rover_id}/instruments/drill/maintain")
        assert r.json()["delivered"] is False and r.json()["uplink"]["kind"] == "instrument_maintenance"

    async def test_offline_spectrometer_refuses_analysis(self, client: AsyncClient):
        mission_id, rover_id, mission = await _mission(client)
        async with AsyncSessionLocal() as session:
            env = await EnvironmentRepository().get(session, mission["environment_id"])
            rover = await RoverRepository().get(session, rover_id)
            sample = new_sample(rover, env, 1)
            await SampleRepository().save(session, sample)
            await session.commit()
        await _set_health(rover_id, S, 10)
        r = await client.post(f"/api/v1/samples/{sample.id}/analyse")
        assert r.status_code == 409 and "Spectrometer is offline" in r.json()["detail"]

    async def test_offline_drill_cannot_collect(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.0)
        monkeypatch.setattr(settings, "comm_delay_seconds", 0.0)
        sim = app.state.simulation_service
        monkeypatch.setattr(sim._executor._anomaly_engine, "check", lambda *a, **k: None)
        r = await client.post("/api/v1/missions/", json={
            "name": "Drill", "grid_width": 8, "grid_height": 8,
            "objectives": [{"type": "collect_sample", "target_x": 2, "target_y": 0, "priority": 1}],
        })
        mission = r.json()
        await client.post(f"/api/v1/missions/{mission['id']}/start")
        rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": mission["id"], "name": "D"})).json()
        await _set_health(rover["id"], D, 5)
        plan = (await client.post("/api/v1/planning/auto", json={
            "mission_id": mission["id"], "rover_id": rover["id"], "start_x": 0, "start_y": 0, "planner": "astar",
        })).json()
        assert any(s["command"]["type"] == "collect_sample" for s in plan["steps"])
        await client.post("/api/v1/simulation/run", json={"mission_id": mission["id"], "plan_id": plan["id"]})
        for _ in range(100):
            if not (await client.get(f"/api/v1/simulation/{mission['id']}/status")).json()["running"]:
                break
            await asyncio.sleep(0.05)
        assert (await client.get(f"/api/v1/samples/mission/{mission['id']}")).json() == []
        after = (await client.get(f"/api/v1/simulation/rovers/{rover['id']}")).json()
        assert after["samples_collected"] == 0

    async def test_claude_context_for_instruments(self, client: AsyncClient):
        _, rover_id, _ = await _mission(client)
        await _set_health(rover_id, C, 45)
        async with AsyncSessionLocal() as session:
            data = await app.state.explainability_service.explain_instruments(session, rover_id)
        cam = next(i for i in data["instruments"] if i["kind"] == "camera")
        assert cam["status"] == "degraded" and cam["fault_chance_per_use_pct"] > 0
        assert data["rule_based_recommendations"][0]["instrument"] == "camera"
