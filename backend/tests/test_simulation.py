"""Unit tests for rover simulation and anomaly engine."""
import pytest
from core.models.rover import Rover, RoverState
from core.models.environment import Grid, Cell, TerrainType, Environment
from core.models.command import Command, CommandType
from core.models.mission import Mission
from services.simulation_service.anomaly_engine import AnomalyEngine
from core.models.anomaly import AnomalyType
from core.config import settings


def flat_env(width: int = 5, height: int = 5) -> Environment:
    cells = [[Cell(x=x, y=y, terrain=TerrainType.FLAT) for x in range(width)] for y in range(height)]
    grid = Grid(width=width, height=height, cells=cells)
    return Environment(id="test-env", grid=grid)


def make_rover(mission_id: str = "m1") -> Rover:
    return Rover(name="Test", mission_id=mission_id, x=0, y=0)


class TestRoverModel:
    def test_initial_state(self):
        rover = make_rover()
        assert rover.state == RoverState.IDLE
        assert rover.battery_pct == 100.0
        assert rover.is_operational

    def test_move_reduces_battery(self):
        rover = make_rover()
        initial_battery = rover.battery
        rover.move_to(1, 0, cost=10.0)
        assert rover.battery == initial_battery - 10.0
        assert rover.x == 1
        assert rover.y == 0
        assert rover.total_distance == 1

    def test_path_history_tracks_moves(self):
        rover = make_rover()
        rover.move_to(1, 0, cost=10.0)
        rover.move_to(2, 0, cost=10.0)
        assert (0, 0) in rover.path_history
        assert (1, 0) in rover.path_history

    def test_collect_sample_reduces_battery(self):
        rover = make_rover()
        rover.collect_sample()
        assert rover.battery < rover.spec.max_battery
        assert rover.samples_collected == 1

    def test_stuck_state_not_operational(self):
        rover = make_rover()
        rover.state = RoverState.STUCK
        assert not rover.is_operational


class TestAnomalyEngine:
    def test_no_anomaly_on_flat_safe_terrain(self):
        """With all probabilities at 0, no anomaly should fire."""
        engine = AnomalyEngine(
            wheel_stuck_prob=0.0,
            energy_spike_prob=0.0,
            comm_loss_prob=0.0,
            geyser_hazard_prob=0.0,
        )
        rover = make_rover()
        env = flat_env()
        cmd = Command(mission_id="m1", rover_id=rover.id, type=CommandType.MOVE, target_x=1, target_y=0)
        anomaly = engine.check(rover, cmd, env)
        assert anomaly is None

    def test_low_battery_always_triggers(self):
        engine = AnomalyEngine(
            wheel_stuck_prob=0.0,
            energy_spike_prob=0.0,
            comm_loss_prob=0.0,
            geyser_hazard_prob=0.0,
        )
        rover = make_rover()
        rover.battery = rover.spec.max_battery * (settings.fps_safe_mode_battery_pct - 1) / 100
        env = flat_env()
        cmd = Command(mission_id="m1", rover_id=rover.id, type=CommandType.MOVE, target_x=1, target_y=0)
        anomaly = engine.check(rover, cmd, env)
        assert anomaly is not None
        assert anomaly.type == AnomalyType.LOW_BATTERY

    def test_wheel_stuck_applies_state(self):
        engine = AnomalyEngine(wheel_stuck_prob=1.0, energy_spike_prob=0.0, comm_loss_prob=0.0)
        rover = make_rover()

        # Put rover on rocky terrain
        cells = [[Cell(x=0, y=0, terrain=TerrainType.ROCKY)]]
        grid = Grid(width=1, height=1, cells=cells)
        env = Environment(id="rocky", grid=grid)
        cmd = Command(mission_id="m1", rover_id=rover.id, type=CommandType.MOVE, target_x=0, target_y=0)

        anomaly = engine.check(rover, cmd, env)
        assert anomaly is not None
        assert anomaly.type == AnomalyType.WHEEL_STUCK
        engine.apply(rover, anomaly)
        assert rover.state == RoverState.STUCK


def test_fps_replan_keeps_sampling_at_sample_objectives():
    from core.models.command import CommandType
    from core.models.environment import Grid
    from core.models.mission import Objective, ObjectiveType
    from core.models.rover import Rover
    from services.simulation_service.fault_protection import FaultProtectionEngine

    grid = Grid.create_empty(6, 3)
    rover = Rover(name="R", mission_id="m", x=0, y=0)
    objectives = [
        Objective(type=ObjectiveType.COLLECT_SAMPLE, target_x=3, target_y=0, priority=1),
        Objective(type=ObjectiveType.REACH_WAYPOINT, target_x=5, target_y=2, priority=2),
    ]
    cmds = FaultProtectionEngine()._replan_commands(rover, objectives, grid)
    kinds = [c.type for c in cmds]
    assert kinds.count(CommandType.COLLECT_SAMPLE) == 1
    i = kinds.index(CommandType.COLLECT_SAMPLE)
    assert (cmds[i].target_x, cmds[i].target_y) == (3, 0)
    assert (cmds[i - 1].target_x, cmds[i - 1].target_y) == (3, 0)   # collected on arrival, before moving on


async def test_concurrent_rovers_keep_each_others_objectives(monkeypatch):
    """Two plan loops each hold a Mission copy; neither may overwrite the other's completions."""
    import asyncio
    from httpx import AsyncClient, ASGITransport
    from core.config import settings
    from core.database import AsyncSessionLocal
    from core.models.environment import TerrainType
    from core.repositories import EnvironmentRepository
    from main import app

    for k, v in {"sim_step_delay_seconds": 0.0, "comm_delay_seconds": 0.0, "sol_rest_seconds": 0.0,
                 "terrain_fracture_prob_per_tick": 0.0, "terrain_geyser_flip_prob": 0.0,
                 "opportunistic_deviation_budget": 0}.items():
        monkeypatch.setattr(settings, k, v)
    async with app.router.lifespan_context(app):
        monkeypatch.setattr(app.state.simulation_service._executor._anomaly_engine, "check", lambda *a, **k: None)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            m = (await client.post("/api/v1/missions/", json={
                "name": "Pair", "grid_width": 12, "grid_height": 6,
                "objectives": [
                    {"type": "reach_waypoint", "target_x": 10, "target_y": 0, "priority": 1},
                    {"type": "reach_waypoint", "target_x": 2, "target_y": 5, "priority": 2},
                ],
            })).json()
            async with AsyncSessionLocal() as session:
                repo = EnvironmentRepository()
                env = await repo.get(session, m["environment_id"])
                for row in env.grid.cells:
                    for c in row:
                        c.terrain, c.elevation, c.has_sample = TerrainType.FLAT, 0.0, False
                        c.fallout = 0.0
                await repo.save(session, env)
                await session.commit()
            await client.post(f"/api/v1/missions/{m['id']}/start")
            rovers = [(await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": f"P{i}"})).json() for i in range(2)]
            plans = (await client.post("/api/v1/planning/multi-agent", json={"mission_id": m["id"], "rover_ids": [r["id"] for r in rovers]})).json()
            for p in plans:
                await client.post("/api/v1/simulation/run", json={"mission_id": m["id"], "plan_id": p["id"]})
            for _ in range(200):
                if not (await client.get(f"/api/v1/simulation/{m['id']}/status")).json()["running"]:
                    break
                await asyncio.sleep(0.05)
            await asyncio.sleep(0.1)
            mission = (await client.get(f"/api/v1/missions/{m['id']}")).json()
            assert all(o["completed"] for o in mission["objectives"]) and mission["status"] == "completed"
            events = (await client.get(f"/api/v1/telemetry/events/{m['id']}", params={"limit": 500})).json()
            assert sum(1 for e in events if e["payload"].get("event_type") == "mission.completed") == 1


def test_fps_replan_with_nothing_left_stops_instead_of_safe_mode():
    from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
    from core.models.environment import Grid
    from core.models.mission import Objective, ObjectiveType
    from core.models.rover import Rover
    from services.simulation_service.fault_protection import FaultProtectionEngine, FPSAction

    rover = Rover(name="R", mission_id="m", x=2, y=0)
    done = Objective(type=ObjectiveType.REACH_WAYPOINT, target_x=2, target_y=0, completed=True)
    anomaly = Anomaly(type=AnomalyType.GEYSER_PROXIMITY, severity=AnomalySeverity.HIGH,
                      mission_id="m", rover_id=rover.id, x=2, y=0)
    result = FaultProtectionEngine().handle(rover, anomaly, [done], Grid.create_empty(4, 2))
    assert result.action == FPSAction.REPLAN and result.new_commands == []


async def test_fps_replan_stays_within_the_rovers_assignment(monkeypatch):
    """A coordinated rover that replans must not drive to objectives assigned to another rover."""
    import asyncio
    from httpx import AsyncClient, ASGITransport
    from core.config import settings
    from core.database import AsyncSessionLocal
    from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
    from core.models.environment import TerrainType
    from core.repositories import EnvironmentRepository
    from main import app

    for k, v in {"sim_step_delay_seconds": 0.0, "comm_delay_seconds": 0.0, "sol_rest_seconds": 0.0,
                 "terrain_fracture_prob_per_tick": 0.0, "terrain_geyser_flip_prob": 0.0,
                 "opportunistic_deviation_budget": 0, "hazard_maps": False}.items():
        monkeypatch.setattr(settings, k, v)
    fired: set[str] = set()

    def one_geyser_halt(rover, command, env):
        # Halt the first rover once, on its first command, so FPS replans it.
        if rover.name == "P0" and "P0" not in fired:
            fired.add("P0")
            return Anomaly(type=AnomalyType.GEYSER_PROXIMITY, severity=AnomalySeverity.HIGH,
                           mission_id=rover.mission_id, rover_id=rover.id, x=rover.x, y=rover.y,
                           description="test geyser halt")
        return None

    async with app.router.lifespan_context(app):
        monkeypatch.setattr(app.state.simulation_service._executor._anomaly_engine, "check", one_geyser_halt)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            m = (await client.post("/api/v1/missions/", json={
                "name": "Scoped", "grid_width": 12, "grid_height": 6,
                "objectives": [
                    {"type": "reach_waypoint", "target_x": 10, "target_y": 0, "priority": 1},
                    {"type": "reach_waypoint", "target_x": 2, "target_y": 5, "priority": 2},
                ],
            })).json()
            async with AsyncSessionLocal() as session:
                repo = EnvironmentRepository()
                env = await repo.get(session, m["environment_id"])
                for row in env.grid.cells:
                    for c in row:
                        c.terrain, c.elevation, c.has_sample = TerrainType.FLAT, 0.0, False
                        c.fallout = 0.0
                await repo.save(session, env)
                await session.commit()
            await client.post(f"/api/v1/missions/{m['id']}/start")
            rovers = [(await client.post("/api/v1/simulation/rovers", json={"mission_id": m["id"], "name": f"P{i}"})).json() for i in range(2)]
            plans = (await client.post("/api/v1/planning/multi-agent", json={"mission_id": m["id"], "rover_ids": [r["id"] for r in rovers]})).json()
            by_rover = {p["rover_id"]: p for p in plans}
            p0 = rovers[0]
            own = by_rover[p0["id"]]["metadata"]["assigned_objectives"]
            others = [o for o in m["objectives"] if o["id"] not in own]
            assert own and others   # the coordinator split the work
            for p in plans:
                await client.post("/api/v1/simulation/run", json={"mission_id": m["id"], "plan_id": p["id"]})
            for _ in range(200):
                if not (await client.get(f"/api/v1/simulation/{m['id']}/status")).json()["running"]:
                    break
                await asyncio.sleep(0.05)

            events = (await client.get(f"/api/v1/telemetry/events/{m['id']}", params={"limit": 500})).json()
            assert any(e["payload"].get("event_type") == "replan.triggered" and e["rover_id"] == p0["id"] for e in events)
            after = (await client.get(f"/api/v1/simulation/rovers/{p0['id']}")).json()
            visited = {tuple(c) for c in after["path_history"]} | {(after["x"], after["y"])}
            for o in others:
                assert (o["target_x"], o["target_y"]) not in visited
            mission = (await client.get(f"/api/v1/missions/{m['id']}")).json()
            assert all(o["completed"] for o in mission["objectives"])


def test_rover_is_idle_after_collecting_a_sample():
    from core.models.rover import Rover, RoverState
    rover = Rover(name="R", state=RoverState.SAMPLING)
    rover.collect_sample()
    assert rover.state == RoverState.IDLE and rover.samples_collected == 1


class TestObjectiveTerrain:
    """Mission objectives are never generated inside an impassable crevasse."""

    @staticmethod
    def _env_with_crevasse_at(x: int, y: int) -> str:
        from services.mission_service.store import generate_env
        for i in range(2000):
            env_id = f"crevasse-{i}"
            if generate_env(env_id).grid.cells[y][x].terrain == TerrainType.CREVASSE:
                return env_id
        raise AssertionError("no seed with a crevasse at the target")

    def test_objective_cells_stay_passable_and_the_rest_is_unchanged(self):
        from services.mission_service.store import generate_env
        env_id = self._env_with_crevasse_at(3, 3)
        plain = generate_env(env_id)
        kept = generate_env(env_id, keep_passable=[(3, 3), (99, 99)])  # out-of-grid targets are ignored
        assert kept.grid.cells[3][3].terrain == TerrainType.FLAT and kept.grid.cells[3][3].passable
        changed = [(c.x, c.y) for row_a, row_b in zip(plain.grid.cells, kept.grid.cells)
                   for c, d in zip(row_a, row_b) if c.terrain != d.terrain]
        assert changed == [(3, 3)]


class TestLiveEnvironments:
    """One shared Environment per mission while its rovers drive (V7 stage 1)."""

    @staticmethod
    async def _saved_mission():
        from uuid import uuid4
        from core.database import AsyncSessionLocal, create_tables
        from core.repositories import EnvironmentRepository
        await create_tables()
        from services.mission_service.store import generate_env
        env = generate_env(f"live-{uuid4()}")
        mission = Mission(name="live", environment_id=env.id)
        async with AsyncSessionLocal() as session:
            await EnvironmentRepository().save(session, env)
            await session.commit()
        return mission

    async def test_rovers_share_one_object_until_the_last_releases(self):
        from core.database import AsyncSessionLocal
        from services.simulation_service.live_env import LiveEnvironments
        envs, mission = LiveEnvironments(), await self._saved_mission()
        async with AsyncSessionLocal() as session:
            a = await envs.acquire(session, mission, "rover-a")
            b = await envs.acquire(session, mission, "rover-b")
        assert a is b is envs.get(mission.id)
        envs.release(mission.id, "never-acquired")   # ignored: not a user
        envs.release(mission.id, "rover-a")
        assert envs.get(mission.id) is b
        envs.release(mission.id, "rover-b")
        assert envs.get(mission.id) is None

    async def test_terrain_changes_reach_every_rover_once(self):
        from core.database import AsyncSessionLocal
        from core.events import EventType
        from services.simulation_service.live_env import LiveEnvironments
        from services.simulation_service.terrain_events import TerrainChange
        envs, mission = LiveEnvironments(), await self._saved_mission()
        async with AsyncSessionLocal() as session:
            await envs.acquire(session, mission, "rover-a")
            await envs.acquire(session, mission, "rover-b")
        change = TerrainChange(event_type=EventType.ICE_FRACTURE, x=3, y=4, description="crack")
        envs.record(mission.id, [change])
        assert envs.unseen(mission.id, "rover-a") == [change]
        assert envs.unseen(mission.id, "rover-a") == []
        assert envs.unseen(mission.id, "rover-b") == [change]

    async def test_one_tick_per_step_duration_however_many_rovers(self, monkeypatch):
        from core.config import settings
        from core.database import AsyncSessionLocal
        from services.simulation_service.live_env import LiveEnvironments
        envs, mission = LiveEnvironments(), await self._saved_mission()
        async with AsyncSessionLocal() as session:
            await envs.acquire(session, mission, "rover-a")
            await envs.acquire(session, mission, "rover-b")
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 60.0)
        assert envs.tick_due(mission.id) is True    # rover A's step ticks the mission clock
        assert envs.tick_due(mission.id) is False   # rover B's step in the same interval does not
        monkeypatch.setattr(settings, "sim_step_delay_seconds", 0.0)
        assert envs.tick_due(mission.id) is True

    async def test_saves_persist_the_shared_object(self):
        from core.database import AsyncSessionLocal
        from core.repositories import EnvironmentRepository
        from services.simulation_service.live_env import LiveEnvironments
        envs, mission = LiveEnvironments(), await self._saved_mission()
        async with AsyncSessionLocal() as session:
            env = await envs.acquire(session, mission, "rover-a")
            env.grid.reveal_around(10, 10, 1)
            await envs.save(session, mission.id, env)
        async with AsyncSessionLocal() as session:
            saved = await EnvironmentRepository().get(session, mission.environment_id)
        assert saved.grid.cells[10][10].revealed and saved.grid.cells[11][9].revealed

    async def test_terrain_clock_survives_a_reload(self):
        from core.database import AsyncSessionLocal
        from core.repositories import EnvironmentRepository
        mission = await self._saved_mission()
        async with AsyncSessionLocal() as session:
            repo = EnvironmentRepository()
            env = await repo.get(session, mission.environment_id)
            env.sim_tick, env.is_night = 37, True
            await repo.save(session, env)
            await session.commit()
        async with AsyncSessionLocal() as session:
            again = await EnvironmentRepository().get(session, mission.environment_id)
        assert (again.sim_tick, again.is_night) == (37, True)


class TestFaultProtectionV7:
    """Anomaly-rate safe mode and slope-aware wheel-stuck rules (V7 stage 3)."""

    @staticmethod
    def _anomaly(rover, kind="sensor_fault", severity="medium"):
        from core.models.anomaly import Anomaly, AnomalySeverity, AnomalyType
        return Anomaly(type=AnomalyType(kind), severity=AnomalySeverity(severity),
                       mission_id="m", rover_id=rover.id, x=rover.x, y=rover.y)

    def test_safe_mode_at_the_sol_anomaly_limit(self, monkeypatch):
        from core.config import settings
        from services.simulation_service.fault_protection import FaultProtectionEngine, FPSAction
        monkeypatch.setattr(settings, "fps_sol_anomaly_limit", 3)
        fps, rover, grid = FaultProtectionEngine(), make_rover(), flat_env().grid
        results = []
        for _ in range(3):
            results.append(fps.handle(rover, self._anomaly(rover), [], grid))
            fps.reset_streak(rover)   # a clean step between faults: only the sol count builds up
        assert [r.action for r in results] == [FPSAction.CONTINUE, FPSAction.CONTINUE, FPSAction.SAFE_MODE]
        assert rover.sol_state.anomalies_this_sol == 3
        assert results[-1].reason.startswith("3 anomalies this sol (limit 3)")

    def test_low_severity_does_not_count_and_zero_disables(self, monkeypatch):
        from core.config import settings
        from services.simulation_service.fault_protection import FaultProtectionEngine, FPSAction
        fps, rover, grid = FaultProtectionEngine(), make_rover(), flat_env().grid
        monkeypatch.setattr(settings, "fps_sol_anomaly_limit", 1)
        assert fps.handle(rover, self._anomaly(rover, "energy_spike", "low"), [], grid).action == FPSAction.CONTINUE
        assert rover.sol_state.anomalies_this_sol == 0
        monkeypatch.setattr(settings, "fps_sol_anomaly_limit", 0)
        for _ in range(5):
            assert fps.handle(rover, self._anomaly(rover), [], grid).action == FPSAction.CONTINUE

    def test_rest_resets_the_sol_count(self):
        from services.simulation_service.scheduling import apply_rest
        rover = make_rover()
        rover.sol_state.anomalies_this_sol = 2
        apply_rest(rover)
        assert rover.sol_state.anomalies_this_sol == 0 and rover.sol_state.sol == 2

    def test_steep_wheel_stuck_reverses_and_replans(self, monkeypatch):
        from core.config import settings
        from services.simulation_service.fault_protection import FaultProtectionEngine, FPSAction
        monkeypatch.setattr(settings, "fps_steep_slope", 0.6)
        fps, grid = FaultProtectionEngine(), flat_env().grid
        rover = make_rover()
        rover.x, rover.y = 2, 2
        grid.cells[2][2].elevation = -0.7
        first = fps.handle(rover, self._anomaly(rover, "wheel_stuck"), [], grid)
        assert first.action == FPSAction.REVERSE and first.replan_after and "steep slope" in first.reason
        # A second stuck wheel in the same streak goes back to the normal retry ladder.
        assert fps.handle(rover, self._anomaly(rover, "wheel_stuck"), [], grid).action == FPSAction.RETRY

    def test_gentle_wheel_stuck_still_retries(self):
        from services.simulation_service.fault_protection import FaultProtectionEngine, FPSAction
        fps, grid, rover = FaultProtectionEngine(), flat_env().grid, make_rover()
        grid.cells[0][0].elevation = 0.3
        result = fps.handle(rover, self._anomaly(rover, "wheel_stuck"), [], grid)
        assert result.action == FPSAction.RETRY and not result.replan_after

    def test_sol_state_reports_the_limit(self, monkeypatch):
        from core.config import settings
        monkeypatch.setattr(settings, "fps_sol_anomaly_limit", 4)
        dumped = make_rover().model_dump(mode="json")["sol_state"]
        assert dumped["anomalies_this_sol"] == 0 and dumped["anomaly_limit"] == 4
        assert Rover.model_validate(make_rover().model_dump(mode="json")).sol_state.anomaly_limit == 4


class TestLowBatteryStopsTheActivity:
    async def test_rover_below_the_threshold_does_not_move(self):
        from core.events.memory_bus import InMemoryEventBus
        from core.models.anomaly import AnomalyType
        from core.models.command import Command, CommandStatus, CommandType
        from core.models.rover import Rover
        from services.simulation_service.executor import CommandExecutor

        cells = [[Cell(x=x, y=y, terrain=TerrainType.FLAT, revealed=True) for x in range(4)] for y in range(4)]
        env = Environment(id="low-env", grid=Grid(width=4, height=4, cells=cells))
        rover = Rover(name="Low", mission_id="m", x=0, y=0)
        rover.battery = rover.spec.max_battery * 0.10
        executor = CommandExecutor(InMemoryEventBus())
        executor._anomaly_engine = AnomalyEngine(
            wheel_stuck_prob=0.0, energy_spike_prob=0.0, comm_loss_prob=0.0, geyser_hazard_prob=0.0)
        cmd = Command(type=CommandType.MOVE, mission_id="m", rover_id=rover.id, target_x=1, target_y=0)
        done, anomaly = await executor.execute(cmd, rover, env, session=None)
        assert anomaly is not None and anomaly.type == AnomalyType.LOW_BATTERY
        assert done.status == CommandStatus.FAILED and (rover.x, rover.y) == (0, 0)
        assert rover.battery == rover.spec.max_battery * 0.10

