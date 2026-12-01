"""Contact watchdog (V7 stage 4): ground notices when a rover that should be transmitting goes quiet."""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient, ASGITransport

from core.config import settings
from core.database import AsyncSessionLocal
from core.models.rover import RoverState
from core.models.telemetry import TelemetryEvent, TelemetryType
from core.repositories import RoverRepository, TelemetryRepository
from main import app
from services.metrics_service.kpis import Interval, paired_intervals


@pytest.fixture
async def client():
    async with app.router.lifespan_context(app):
        # These tests drive check_once(now=...) themselves; the app's own once-a-second pass
        # against the real clock would otherwise run between their steps and change state.
        await app.state.watchdog.stop_polling()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            yield ac


def _window(monkeypatch, open_: bool) -> None:
    monkeypatch.setattr(settings, "comm_window_duration_seconds", settings.comm_slot_seconds if open_ else 0.0)


async def _silent_rover(client: AsyncClient, state: RoverState = RoverState.MOVING, silent_for: float = 30.0) -> tuple[str, str]:
    """An active mission whose rover was last heard `silent_for` seconds ago and is left in `state`."""
    m = (await client.post("/api/v1/missions/", json={
        "name": "Watchdog", "objectives": [{"type": "reach_waypoint", "target_x": 3, "target_y": 0, "priority": 1}],
    })).json()
    await client.post(f"/api/v1/missions/{m['id']}/start")
    rover = (await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": "Quiet"})).json()
    async with AsyncSessionLocal() as session:
        await TelemetryRepository().append(session, TelemetryEvent(
            type=TelemetryType.POSITION, mission_id=m["id"], rover_id=rover["id"], x=0, y=0,
            timestamp=datetime.now(timezone.utc) - timedelta(seconds=silent_for)))
        repo = RoverRepository()
        r = await repo.get(session, rover["id"])
        r.state = state
        await repo.save(session, r)
        await session.commit()
    # The rover's spawn was heard just now; make the watchdog rely on the stored telemetry.
    app.state.watchdog._heard.pop(rover["id"], None)
    return m["id"], rover["id"]


async def _events(client: AsyncClient, mission_id: str, kind: str) -> list[dict]:
    rows = (await client.get(f"/api/v1/telemetry/events/{mission_id}", params={"types": "state_change", "limit": 100})).json()
    return [e["payload"] for e in rows if e["payload"].get("event_type") == kind]


class TestContactWatchdog:
    async def test_dead_loop_is_flagged_recovered_and_restored(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "watchdog_timeout_seconds", 5.0)
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.01)
        monkeypatch.setattr(settings, "aegis_max_auto_objectives", 0)
        _window(monkeypatch, open_=False)
        mission_id, rover_id = await _silent_rover(client)
        wd, comm = app.state.watchdog, app.state.comm_service

        t0 = datetime.now(timezone.utc)
        await wd.check_once(now=t0)                          # starts the silence clock
        await wd.check_once(now=t0 + timedelta(seconds=6))   # past the timeout
        await wd.check_once(now=t0 + timedelta(seconds=7))   # a further pass must not queue a second recovery
        status = wd.status_of(rover_id)
        assert status.out_of_contact and status.seconds_silent >= 6 and status.expected_to_transmit
        # last_heard_at is what the rover really sent last (30 s ago), not the silence baseline.
        assert (datetime.now(timezone.utc) - datetime.fromisoformat(str(status.last_heard_at))).total_seconds() >= 29
        queued = [u for u in comm.queue_for(mission_id) if u.kind.value == "contact_recovery"]
        assert len(queued) == 1 and status.recovery_uplink_id == queued[0].id
        await asyncio.sleep(0.1)
        lost = await _events(client, mission_id, "rover.contact_lost")
        assert len(lost) == 1 and lost[0]["state"] == "moving"

        # The uplink window opens: no plan loop is alive, so the rover is reset and resumes.
        _window(monkeypatch, open_=True)
        await comm.flush_ready()
        for _ in range(100):
            await asyncio.sleep(0.05)
            if not wd.status_of(rover_id).out_of_contact or not app.state.simulation_service.is_executing(rover_id):
                break
        for _ in range(100):
            if (await _events(client, mission_id, "rover.contact_restored")):
                break
            await asyncio.sleep(0.05)
        restored = await _events(client, mission_id, "rover.contact_restored")
        assert restored and rover_id not in wd._lost
        rows = (await client.get(f"/api/v1/telemetry/events/{mission_id}", params={"types": "mission_event", "limit": 100})).json()
        delivered = [e["payload"] for e in rows if e["payload"].get("event_type") == "comm.uplink_delivered"
                     and e["payload"].get("kind") == "contact_recovery"]
        assert delivered and delivered[0]["result"]["recovered"] is True and delivered[0]["result"]["resumed_steps"] > 0

    async def test_live_but_silent_loop_is_left_alone(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "watchdog_timeout_seconds", 5.0)
        _window(monkeypatch, open_=True)
        mission_id, rover_id = await _silent_rover(client)
        sim = app.state.simulation_service
        monkeypatch.setattr(sim, "is_executing", lambda rid: rid == rover_id)
        async with AsyncSessionLocal() as session:
            result = await sim.recover_contact(session, mission_id, rover_id)
        assert result == {"recovered": False, "reason": "plan loop still running; waiting for telemetry"}
        async with AsyncSessionLocal() as session:
            assert (await RoverRepository().get(session, rover_id)).state == RoverState.MOVING

    @pytest.mark.parametrize("state", [RoverState.IDLE, RoverState.CHARGING, RoverState.ANALYSING, RoverState.SAFE_MODE])
    async def test_quiet_states_are_not_flagged(self, client: AsyncClient, monkeypatch, state):
        monkeypatch.setattr(settings, "watchdog_timeout_seconds", 5.0)
        _, rover_id = await _silent_rover(client, state=state)
        await app.state.watchdog.check_once()
        status = app.state.watchdog.status_of(rover_id)
        assert not status.out_of_contact and not status.expected_to_transmit

    async def test_fresh_telemetry_restores_contact(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "watchdog_timeout_seconds", 5.0)
        _window(monkeypatch, open_=False)
        mission_id, rover_id = await _silent_rover(client)
        wd = app.state.watchdog
        t0 = datetime.now(timezone.utc)
        await wd.check_once(now=t0)
        await wd.check_once(now=t0 + timedelta(seconds=6))
        assert wd.status_of(rover_id).out_of_contact
        await wd.heard(rover_id, mission_id, datetime.now(timezone.utc))
        assert rover_id not in wd._lost
        await wd.check_once()
        assert not wd.status_of(rover_id).out_of_contact

    async def test_contact_api_and_fleet_view(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "watchdog_timeout_seconds", 5.0)
        _window(monkeypatch, open_=False)
        mission_id, rover_id = await _silent_rover(client)
        t0 = datetime.now(timezone.utc)
        await app.state.watchdog.check_once(now=t0)
        await app.state.watchdog.check_once(now=t0 + timedelta(seconds=6))
        contact = (await client.get(f"/api/v1/telemetry/contact/{mission_id}")).json()
        assert [c["rover_id"] for c in contact] == [rover_id] and contact[0]["out_of_contact"] is True
        fleet = (await client.get("/api/v1/fleet/overview")).json()
        card = next(m for m in fleet["missions"] if m["mission_id"] == mission_id)
        assert card["rovers"][0]["out_of_contact"] is True and card["rovers_needing_attention"] == 1
        assert fleet["summary"]["rovers_out_of_contact"] >= 1


def test_paired_intervals_close_on_the_next_end_and_stay_open_without_one():
    t = lambda s: datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=s)  # noqa: E731
    got = paired_intervals([t(10), t(100)], [t(40)], now=t(130))
    assert got == [Interval(t(10), t(40)), Interval(t(100), t(130))]


class TestWatchdogTiming:
    async def test_a_plan_that_just_started_gets_the_full_timeout(self, client: AsyncClient, monkeypatch):
        """A rover created long ago that starts driving is not flagged before its first telemetry is due."""
        monkeypatch.setattr(settings, "watchdog_timeout_seconds", 5.0)
        _, rover_id = await _silent_rover(client, silent_for=120.0)
        wd = app.state.watchdog
        t0 = datetime.now(timezone.utc)
        await wd.check_once(now=t0)
        assert not wd.status_of(rover_id).out_of_contact
        await wd.check_once(now=t0 + timedelta(seconds=6))
        assert wd.status_of(rover_id).out_of_contact

    async def test_executing_rover_idle_between_steps_is_still_watched(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "watchdog_timeout_seconds", 5.0)
        _, rover_id = await _silent_rover(client, state=RoverState.IDLE)
        monkeypatch.setattr(app.state.simulation_service, "is_executing", lambda rid: rid == rover_id)
        await app.state.watchdog.check_once()
        assert app.state.watchdog.status_of(rover_id).expected_to_transmit

    async def test_restored_contact_cancels_the_queued_recovery(self, client: AsyncClient, monkeypatch):
        monkeypatch.setattr(settings, "watchdog_timeout_seconds", 5.0)
        _window(monkeypatch, open_=False)
        mission_id, rover_id = await _silent_rover(client)
        wd, comm = app.state.watchdog, app.state.comm_service
        t0 = datetime.now(timezone.utc)
        await wd.check_once(now=t0)
        await wd.check_once(now=t0 + timedelta(seconds=6))
        assert [u.kind.value for u in comm.queue_for(mission_id)] == ["contact_recovery"]
        await wd.heard(rover_id, mission_id, datetime.now(timezone.utc))
        assert comm.queue_for(mission_id) == []
