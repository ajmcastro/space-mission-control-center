"""Tests for the Multi-Mission Fleet View (V5): terrain encoding and the fleet overview API."""
import pytest
from httpx import AsyncClient, ASGITransport

from core.database import AsyncSessionLocal
from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
from core.models.environment import Cell, Environment, Grid, TerrainType
from core.models.rover import RoverState
from core.repositories import AnomalyRepository, RoverRepository
from services.fleet_service.service import encode_terrain
from main import app


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac


def test_encode_terrain_marks_fog_and_dormant_geysers():
    cells = [[
        Cell(x=0, y=0, terrain=TerrainType.FLAT, revealed=True),
        Cell(x=1, y=0, terrain=TerrainType.GEYSER, revealed=True, geyser_active=False),
        Cell(x=2, y=0, terrain=TerrainType.CRATER, revealed=False),
    ]]
    env = Environment(id="e", grid=Grid(width=3, height=1, cells=cells))
    assert encode_terrain(env) == ["FDc"]


async def _active_mission(client: AsyncClient, name: str) -> tuple[str, str]:
    m = (await client.post("/api/v1/missions/", json={"name": name, "grid_width": 8, "grid_height": 6})).json()
    await client.post(f"/api/v1/missions/{m['id']}/start")
    rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": f"{name}-R"})).json()
    return m["id"], rover["id"]


async def _anomaly(mission_id: str, rover_id: str, severity: AnomalySeverity) -> str:
    async with AsyncSessionLocal() as session:
        a = Anomaly(type=AnomalyType.WHEEL_STUCK, severity=severity, mission_id=mission_id, rover_id=rover_id,
                    x=1, y=1, description=f"{severity.value} test")
        await AnomalyRepository().append(session, a)
        await session.commit()
        return a.id


class TestFleetOverview:
    async def test_overview_rolls_up_active_missions(self, client: AsyncClient):
        a_id, a_rover = await _active_mission(client, "Fleet-A")
        b_id, b_rover = await _active_mission(client, "Fleet-B")
        draft = (await client.post("/api/v1/missions/", json={"name": "Fleet-Draft"})).json()["id"]
        low = await _anomaly(a_id, a_rover, AnomalySeverity.LOW)
        critical = await _anomaly(b_id, b_rover, AnomalySeverity.CRITICAL)
        async with AsyncSessionLocal() as session:
            repo = RoverRepository()
            r = await repo.get(session, b_rover)
            r.state = RoverState.SAFE_MODE
            await repo.save(session, r)
            await session.commit()

        data = (await client.get("/api/v1/fleet/overview")).json()
        ids = [m["mission_id"] for m in data["missions"]]
        assert a_id in ids and b_id in ids and draft not in ids
        # Missions needing attention come first.
        assert ids.index(b_id) < ids.index(a_id)
        b = next(m for m in data["missions"] if m["mission_id"] == b_id)
        assert b["critical_anomalies"] == 1 and b["rovers_needing_attention"] == 1
        assert len(b["terrain"]) == 6 and len(b["terrain"][0]) == 8
        assert b["rovers"][0]["state"] == "safe_mode"

        mine = [x for x in data["alerts"] if x["mission_id"] in (a_id, b_id)]
        assert [x["anomaly_id"] for x in mine] == [critical, low]
        assert mine[0]["mission_name"] == "Fleet-B" and mine[0]["rover_name"] == "Fleet-B-R"
        s = data["summary"]
        assert s["active_missions"] >= 2 and s["critical_anomalies"] >= 1
        assert s["rovers_by_state"].get("safe_mode", 0) >= 1
