"""Tests for Sample Chain of Custody (V5): model, analysis, collection, analyse/archive flow."""
import asyncio

import pytest
from httpx import AsyncClient, ASGITransport

from core.config import settings
from core.database import AsyncSessionLocal
from core.models.command import Command, CommandType
from core.models.environment import Cell, Environment, Grid, TerrainType
from core.models.rover import Rover, RoverState
from core.models.sample import Sample, SampleState
from core.repositories import EnvironmentRepository, RoverRepository, SampleRepository
from services.sample_service.analysis import analyse, nearest_geyser_distance, new_sample
from services.simulation_service.executor import CommandExecutor
from main import app


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac


def _env(geyser_at: tuple[int, int] | None, sample_terrain: TerrainType = TerrainType.ICE) -> Environment:
    cells = [[Cell(x=x, y=y, terrain=TerrainType.FLAT) for x in range(10)] for y in range(10)]
    cells[0][0] = Cell(x=0, y=0, terrain=sample_terrain, has_sample=True, science_value=6.0)
    if geyser_at:
        gx, gy = geyser_at
        cells[gy][gx] = Cell(x=gx, y=gy, terrain=TerrainType.GEYSER)
    return Environment(id="env-test", name="test", grid=Grid(width=10, height=10, cells=cells))


def _sample(env: Environment, sequence: int = 1) -> Sample:
    rover = Rover(name="Rover-A", mission_id="m-1", x=0, y=0)
    return new_sample(rover, env, sequence)


# ─── Domain model ──────────────────────────────────────────────────────────────

class TestSampleModel:
    def test_new_sample_records_collection_context(self):
        env = _env(geyser_at=(2, 1))
        s = _sample(env, sequence=7)
        assert s.code == "ENC-007"
        assert s.terrain == TerrainType.ICE
        assert s.geyser_distance == 2
        assert s.science_value == 6.0
        assert s.state == SampleState.COLLECTED
        assert len(s.custody) == 1 and s.custody[0].actor == "Rover-A"

    def test_lifecycle_transitions_are_linear(self):
        s = _sample(_env(None))
        with pytest.raises(ValueError):
            s.transition(SampleState.ARCHIVED, actor="ground")
        s.transition(SampleState.ANALYSING, actor="Rover-A")
        s.transition(SampleState.ANALYSED, actor="Rover-A")
        assert s.analysed_at is not None
        s.transition(SampleState.ARCHIVED, actor="ground")
        assert s.archived_at is not None
        assert [c.state for c in s.custody] == [
            SampleState.COLLECTED, SampleState.ANALYSING, SampleState.ANALYSED, SampleState.ARCHIVED,
        ]
        with pytest.raises(ValueError):
            s.transition(SampleState.ANALYSING, actor="Rover-A")

    def test_nearest_geyser_none_without_geysers(self):
        assert nearest_geyser_distance(_env(None), 0, 0) is None


class TestAnalysis:
    def test_analysis_is_deterministic_per_sample(self):
        s = _sample(_env(geyser_at=(1, 1)))
        assert analyse(s) == analyse(s)

    def test_vent_proximity_raises_significance(self):
        near = [analyse(_sample(_env(geyser_at=(1, 0)))) for _ in range(30)]
        far = [analyse(_sample(_env(None))) for _ in range(30)]
        mean = lambda xs: sum(a.significance for a in xs) / len(xs)  # noqa: E731
        assert mean(near) > mean(far) + 2.0
        assert all(0.0 <= a.significance <= 10.0 for a in near + far)
        assert all(not a.h2_detected for a in far)

    def test_far_from_vents_reads_as_background_ice(self):
        a = analyse(_sample(_env(None)))
        assert a.silica_ppm < 60.0
        assert "hydrothermal silica" not in a.flags


# ─── Collection creates a registry record ─────────────────────────────────────

class TestCollection:
    async def test_collect_sample_command_registers_sample(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.0)
        monkeypatch.setattr(settings, "comm_delay_seconds", 0.0)
        r = await client.post("/api/v1/missions/", json={"name": "Collection test", "grid_width": 10, "grid_height": 10})
        mission_id = r.json()["id"]
        r = await client.post("/api/v1/simulation/rovers", json={"mission_id": mission_id, "name": "Collector"})
        rover_id = r.json()["id"]

        executor = CommandExecutor(app.state.event_bus)
        monkeypatch.setattr(executor._anomaly_engine, "check", lambda *a, **k: None)
        async with AsyncSessionLocal() as session:
            mission = (await client.get(f"/api/v1/missions/{mission_id}")).json()
            env = await EnvironmentRepository().get(session, mission["environment_id"])
            rover = await RoverRepository().get(session, rover_id)
            env.grid.cells[0][0].has_sample = True
            cmd = Command(mission_id=mission_id, rover_id=rover_id, type=CommandType.COLLECT_SAMPLE, sequence=0)
            done, _ = await executor.execute(cmd, rover, env, session)
            await session.commit()
        assert done.status.value == "completed"

        env_after = (await client.get(f"/api/v1/missions/{mission_id}/environment")).json()
        assert env_after["grid"]["cells"][0][0]["has_sample"] is False

        r = await client.get(f"/api/v1/samples/mission/{mission_id}")
        samples = r.json()
        assert len(samples) == 1
        assert samples[0]["code"] == "ENC-001"
        assert samples[0]["rover_name"] == "Collector"
        assert samples[0]["state"] == "collected"


# ─── Analyse (uplink-gated) and archive through the API ───────────────────────

async def _mission_with_sample(client: AsyncClient) -> tuple[str, str, str]:
    r = await client.post("/api/v1/missions/", json={"name": "Sample flow", "grid_width": 10, "grid_height": 10})
    mission_id = r.json()["id"]
    await client.post(f"/api/v1/missions/{mission_id}/start")
    r = await client.post("/api/v1/simulation/rovers", json={"mission_id": mission_id, "name": "Analyst"})
    rover_id = r.json()["id"]
    mission = (await client.get(f"/api/v1/missions/{mission_id}")).json()
    async with AsyncSessionLocal() as session:
        env = await EnvironmentRepository().get(session, mission["environment_id"])
        rover = await RoverRepository().get(session, rover_id)
        sample = new_sample(rover, env, 1)
        await SampleRepository().save(session, sample)
        await session.commit()
    return mission_id, rover_id, sample.id


async def _wait_for_state(client: AsyncClient, sample_id: str, state: str) -> dict:
    for _ in range(100):
        data = (await client.get(f"/api/v1/samples/{sample_id}")).json()
        if data["state"] == state:
            return data
        await asyncio.sleep(0.02)
    raise AssertionError(f"sample never reached {state}: {data['state']}")


class TestAnalyseAndArchive:
    async def test_analyse_when_window_open_runs_and_costs_battery(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        monkeypatch.setattr(settings, "sample_analysis_seconds", 0.05)
        mission_id, rover_id, sample_id = await _mission_with_sample(client)
        before = (await client.get(f"/api/v1/simulation/rovers/{rover_id}")).json()["battery"]

        r = await client.post(f"/api/v1/samples/{sample_id}/analyse")
        assert r.status_code == 200
        assert r.json()["delivered"] is True
        assert r.json()["result"]["accepted"] is True

        data = await _wait_for_state(client, sample_id, "analysed")
        assert data["analysis"]["significance"] >= 0
        assert [c["state"] for c in data["custody"]][-2:] == ["analysing", "analysed"]
        rover = (await client.get(f"/api/v1/simulation/rovers/{rover_id}")).json()
        assert rover["battery"] == pytest.approx(before - settings.sample_analysis_cost)
        assert rover["state"] == "idle"

        r = await client.post(f"/api/v1/samples/{sample_id}/analyse")
        assert r.status_code == 409

        r = await client.post(f"/api/v1/samples/{sample_id}/archive", json={"note": "Priority return"})
        assert r.status_code == 200
        assert r.json()["state"] == "archived"
        assert r.json()["custody"][-1]["note"] == "Priority return"

        summary = (await client.get(f"/api/v1/samples/mission/{mission_id}/summary")).json()
        assert summary["total"] == 1
        assert summary["by_state"]["archived"] == 1
        assert summary["top"][0]["id"] == sample_id

    async def test_analyse_queued_when_window_closed(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", 0.0)
        monkeypatch.setattr(settings, "sample_analysis_seconds", 0.05)
        mission_id, _, sample_id = await _mission_with_sample(client)

        r = await client.post(f"/api/v1/samples/{sample_id}/analyse")
        assert r.json()["delivered"] is False
        assert r.json()["uplink"]["kind"] == "analyse_sample"
        assert (await client.get(f"/api/v1/samples/{sample_id}")).json()["state"] == "collected"

        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        await app.state.comm_service.flush_ready()
        await _wait_for_state(client, sample_id, "analysed")

    async def test_analysis_waits_for_rover_to_park(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        monkeypatch.setattr(settings, "sample_analysis_seconds", 0.05)
        _, rover_id, sample_id = await _mission_with_sample(client)
        sim = app.state.simulation_service
        sim._executing[rover_id] = "plan-in-progress"

        await client.post(f"/api/v1/samples/{sample_id}/analyse")
        await asyncio.sleep(0.2)
        assert (await client.get(f"/api/v1/samples/{sample_id}")).json()["state"] == "collected"

        sim._executing.pop(rover_id)
        await _wait_for_state(client, sample_id, "analysed")

    async def test_archive_requires_analysis(self, client: AsyncClient):
        _, _, sample_id = await _mission_with_sample(client)
        r = await client.post(f"/api/v1/samples/{sample_id}/archive", json={})
        assert r.status_code == 409

    async def test_analyse_refused_in_safe_mode(self, client: AsyncClient):
        _, rover_id, sample_id = await _mission_with_sample(client)
        async with AsyncSessionLocal() as session:
            rover = await RoverRepository().get(session, rover_id)
            rover.state = RoverState.SAFE_MODE
            await RoverRepository().save(session, rover)
            await session.commit()
        r = await client.post(f"/api/v1/samples/{sample_id}/analyse")
        assert r.status_code == 409
        assert "safe mode" in r.json()["detail"]

    async def test_two_analyses_on_one_rover_run_one_at_a_time(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        monkeypatch.setattr(settings, "sample_analysis_seconds", 0.1)
        _, rover_id, first = await _mission_with_sample(client)
        async with AsyncSessionLocal() as session:
            env_rover = await RoverRepository().get(session, rover_id)
            mission = await client.get(f"/api/v1/missions/{env_rover.mission_id}")
            env = await EnvironmentRepository().get(session, mission.json()["environment_id"])
            second = new_sample(env_rover, env, 2)
            await SampleRepository().save(session, second)
            await session.commit()
        before = (await client.get(f"/api/v1/simulation/rovers/{rover_id}")).json()["battery"]

        await client.post(f"/api/v1/samples/{first}/analyse")
        await client.post(f"/api/v1/samples/{second.id}/analyse")
        await asyncio.sleep(0.05)
        states = {(await client.get(f"/api/v1/samples/{sid}")).json()["state"] for sid in (first, second.id)}
        assert states == {"analysing", "collected"}

        await _wait_for_state(client, first, "analysed")
        await _wait_for_state(client, second.id, "analysed")
        rover = (await client.get(f"/api/v1/simulation/rovers/{rover_id}")).json()
        assert rover["battery"] == pytest.approx(before - 2 * settings.sample_analysis_cost)


class TestSignificanceScale:
    def test_fully_flagged_sample_is_high_priority(self):
        scores = [analyse(_sample(_env(geyser_at=(1, 0)))) for _ in range(60)]
        full = [a for a in scores if len(a.flags) == 5]
        assert full, "expected some vent-adjacent samples to carry every flag"
        assert all(a.significance >= 7.0 for a in full)


class TestAnalysisKeepsTheReserve:
    """An analysis on a parked rover never takes the battery below its reserve: it rests first."""

    async def _set_battery(self, rover_id: str, units: float) -> None:
        async with AsyncSessionLocal() as session:
            repo = RoverRepository()
            rover = await repo.get(session, rover_id)
            rover.battery = units
            await repo.save(session, rover)
            await session.commit()

    async def test_low_rover_rests_before_analysing(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        monkeypatch.setattr(settings, "sample_analysis_seconds", 0.02)
        monkeypatch.setattr(settings, "sol_rest_seconds", 0.02)
        mission_id, rover_id, sample_id = await _mission_with_sample(client)
        await self._set_battery(rover_id, 210.0)      # reserve 200: a 40-unit analysis would breach it

        r = await client.post(f"/api/v1/samples/{sample_id}/analyse")
        assert r.status_code == 200 and r.json()["delivered"] is True
        await _wait_for_state(client, sample_id, "analysed")
        rover = (await client.get(f"/api/v1/simulation/rovers/{rover_id}")).json()
        reserve = rover["spec"]["max_battery"] * rover["budget"]["battery_reserve_pct"] / 100
        assert rover["battery"] == pytest.approx(210.0 + settings.sol_recharge - settings.sample_analysis_cost)
        assert rover["battery"] >= reserve and rover["sol_state"]["rests"] == 1 and rover["sol_state"]["sol"] == 2
        events = (await client.get(f"/api/v1/telemetry/events/{mission_id}", params={"types": "sol_event"})).json()
        assert any(e["payload"]["event_type"] == "sol.ended" and e["payload"]["reason"] == "battery reserve" for e in events)

    async def test_rover_with_enough_margin_does_not_rest(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds)
        monkeypatch.setattr(settings, "sample_analysis_seconds", 0.02)
        _, rover_id, sample_id = await _mission_with_sample(client)
        await self._set_battery(rover_id, 300.0)
        await client.post(f"/api/v1/samples/{sample_id}/analyse")
        await _wait_for_state(client, sample_id, "analysed")
        rover = (await client.get(f"/api/v1/simulation/rovers/{rover_id}")).json()
        assert rover["battery"] == pytest.approx(300.0 - settings.sample_analysis_cost) and rover["sol_state"]["rests"] == 0
