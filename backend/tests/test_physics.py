"""Physics-based terrain (V7): directional slope, turn cost, geyser pressure cycles and
forecasts, wind-driven plume fallout."""
import random

import pytest

from core.config import settings
from core.events import EventType
from core.models import physics
from core.models.command import Command, CommandType
from core.models.environment import Cell, Environment, Grid, TerrainType, Wind
from core.models.instrument import InstrumentKind
from core.models.rover import Rover
from services.planning_service.astar import astar, path_battery_cost
from services.simulation_service.instruments import wear_for_command
from services.simulation_service.terrain_events import TerrainEventEngine


def env_of(width: int, height: int, cells: dict[tuple[int, int], dict] | None = None) -> Environment:
    grid = Grid(width=width, height=height, cells=[
        [Cell(x=x, y=y, **({"terrain": TerrainType.FLAT} | (cells or {}).get((x, y), {}))) for x in range(width)]
        for y in range(height)
    ])
    return Environment(id="physics-env", grid=grid)


def turns(path: list[tuple[int, int]]) -> int:
    return sum(physics.turn_units(path[i - 2], path[i - 1], path[i]) > 0 for i in range(2, len(path)))


class TestDirectionalSlope:
    def test_uphill_costs_more_than_downhill(self):
        env = env_of(2, 1, {(1, 0): {"elevation": 0.4}})
        up = physics.drive_units(env.grid, (0, 0), (1, 0))
        down = physics.drive_units(env.grid, (1, 0), (0, 0))
        assert up == pytest.approx(1.0 + 0.4 * settings.physics_uphill_cost)
        assert down == pytest.approx(1.0 - 0.4 * settings.physics_downhill_relief)
        assert up > 1.0 > down

    def test_descent_never_drops_below_the_floor(self):
        assert physics.slope_factor(-5.0) == settings.physics_downhill_floor

    def test_level_ground_at_any_height_costs_the_terrain_alone(self):
        # The old model charged |elevation|; a plateau is now as cheap as the plain.
        env = env_of(2, 1, {(0, 0): {"elevation": 0.8}, (1, 0): {"elevation": 0.8}})
        assert physics.drive_units(env.grid, (0, 0), (1, 0)) == pytest.approx(1.0)

    def test_astar_route_cost_depends_on_direction(self):
        env = env_of(4, 1, {(1, 0): {"elevation": 0.2}, (2, 0): {"elevation": 0.4}, (3, 0): {"elevation": 0.6}})
        _, up = astar(env.grid, (0, 0), (3, 0))
        _, down = astar(env.grid, (3, 0), (0, 0))
        assert up > down

    def test_battery_uses_the_same_rule(self):
        env = env_of(2, 1, {(1, 0): {"elevation": 0.4}})
        assert physics.drive_battery(10.0, env, (0, 0), (1, 0)) > physics.drive_battery(10.0, env, (1, 0), (0, 0))


class TestTurnCost:
    def test_turn_units(self):
        t = settings.physics_turn_cost
        assert physics.turn_units(None, (1, 1), (2, 1)) == 0.0
        assert physics.turn_units((0, 1), (1, 1), (2, 1)) == 0.0
        assert physics.turn_units((0, 1), (1, 1), (1, 2)) == t
        assert physics.turn_units((0, 1), (1, 1), (0, 1)) == 2 * t

    def test_astar_prefers_the_straightest_route(self):
        env = env_of(6, 6)
        path, _ = astar(env.grid, (0, 0), (4, 4))
        assert path is not None and len(path) == 9 and turns(path) == 1

    def test_without_turn_cost_routes_may_zigzag_but_cost_the_same(self, monkeypatch):
        monkeypatch.setattr(settings, "physics_turn_cost", 0.0)
        env = env_of(6, 6)
        _, cost = astar(env.grid, (0, 0), (4, 4))
        assert cost == pytest.approx(8.0)

    def test_arrival_heading_charges_the_first_turn(self):
        env = env_of(3, 3)
        straight = physics.drive_units(env.grid, (1, 1), (2, 1), prev=(0, 1))
        turned = physics.drive_units(env.grid, (1, 1), (1, 2), prev=(0, 1))
        assert turned - straight == pytest.approx(settings.physics_turn_cost)

    def test_path_battery_counts_turns(self):
        env = env_of(3, 3)
        straight = path_battery_cost([(0, 0), (1, 0), (2, 0)], env.grid, 10.0)
        bent = path_battery_cost([(0, 0), (1, 0), (1, 1)], env.grid, 10.0)
        assert bent - straight == pytest.approx(10.0 * settings.physics_turn_cost)


class TestGeyserPressure:
    def vent(self, active: bool, pressure: float) -> Cell:
        return Cell(x=3, y=4, terrain=TerrainType.GEYSER, geyser_active=active, geyser_pressure=pressure)

    def test_dormant_vent_erupts_at_full_pressure_then_vents(self):
        cell = self.vent(False, 0.0)
        rate = physics.vent_rate(cell)
        ticks_to_erupt = 0
        while not physics.advance_vent(cell):
            ticks_to_erupt += 1
        assert cell.geyser_active and cell.geyser_pressure == 1.0
        assert ticks_to_erupt + 1 == pytest.approx(1.0 / rate, abs=1)
        duration = 0
        while not physics.advance_vent(cell):
            duration += 1
        assert not cell.geyser_active and duration + 1 == settings.terrain_geyser_eruption_ticks

    def test_forecast_matches_the_cycle(self):
        cell = self.vent(False, 0.3)
        fc = physics.forecast(cell, now=100)
        for _ in range(fc.ticks_until - 1):
            assert not physics.advance_vent(cell)
        assert physics.advance_vent(cell) and cell.geyser_active
        assert fc.next_change_tick == 100 + fc.ticks_until == fc.next_eruption_tick

    def test_forecast_while_erupting_gives_dormancy_and_next_eruption(self):
        fc = physics.forecast(self.vent(True, 0.5), now=0)
        assert fc.active and fc.ticks_until == settings.terrain_geyser_eruption_ticks // 2
        assert fc.next_eruption_tick > fc.next_change_tick

    def test_vents_start_out_of_step(self):
        states = {physics.initial_vent_state(Cell(x=x, y=0, terrain=TerrainType.GEYSER)) for x in range(8)}
        assert len(states) > 1

    def test_environment_exposes_forecasts_only_for_the_pressure_model(self, monkeypatch):
        env = env_of(3, 3, {(1, 1): {"terrain": TerrainType.GEYSER, "geyser_active": False, "geyser_pressure": 0.5}})
        [fc] = env.geyser_forecast
        assert (fc.x, fc.y, fc.active) == (1, 1, False) and fc.eta_seconds > 0
        assert "geyser_forecast" in env.model_dump(mode="json")
        monkeypatch.setattr(settings, "terrain_geyser_model", "random")
        assert env.geyser_forecast == []

    def test_terrain_engine_erupts_on_the_forecast_tick(self, monkeypatch):
        monkeypatch.setattr(settings, "terrain_fracture_prob_per_tick", 0.0)
        env = env_of(3, 3, {(1, 1): {"terrain": TerrainType.GEYSER, "geyser_active": False, "geyser_pressure": 0.6}})
        [fc] = env.geyser_forecast
        engine = TerrainEventEngine()
        for _ in range(fc.ticks_until - 1):
            assert not [c for c in engine.tick(env, "m", "r") if c.event_type == EventType.GEYSER_ERUPTION]
        [eruption] = [c for c in engine.tick(env, "m", "r") if c.event_type == EventType.GEYSER_ERUPTION]
        assert env.sim_tick == fc.next_change_tick and eruption.payload["model"] == "pressure"

    def test_random_model_keeps_coin_flips(self, monkeypatch):
        monkeypatch.setattr(settings, "terrain_geyser_model", "random")
        monkeypatch.setattr(settings, "terrain_geyser_flip_prob", 1.0)
        monkeypatch.setattr(settings, "terrain_geyser_cycle_ticks", 1)
        env = env_of(3, 3, {(1, 1): {"terrain": TerrainType.GEYSER, "geyser_active": True}})
        changes = TerrainEventEngine().tick(env, "m", "r")
        assert [c.event_type for c in changes if c.x == 1] == [EventType.GEYSER_DORMANCY]


class TestForecastAwarePlanning:
    """Start (0,1) to goal (4,1) with a vent at (2,1): crossing it is cheapest while it is
    dormant; if it is forecast to erupt when the rover arrives, the detour wins."""

    def plan(self, vent_pressure: float, monkeypatch) -> list[tuple[int, int]]:
        monkeypatch.setattr(settings, "terrain_geyser_forecast_margin", 0)
        env = env_of(5, 3, {(2, 1): {"terrain": TerrainType.GEYSER, "geyser_active": False,
                                     "geyser_pressure": vent_pressure}})
        path, _ = astar(env.grid, (0, 1), (4, 1))
        assert path is not None
        return path

    def test_crosses_a_vent_that_stays_dormant(self, monkeypatch):
        assert (2, 1) in self.plan(0.0, monkeypatch)

    def test_avoids_a_vent_due_to_erupt_on_arrival(self, monkeypatch):
        rate = physics.vent_rate(Cell(x=2, y=1, terrain=TerrainType.GEYSER))
        # Two more ticks of pressure and it erupts: exactly when the rover would step in.
        assert (2, 1) not in self.plan(1.0 - 2 * rate + 1e-4, monkeypatch)

    def test_crosses_a_vent_forecast_to_end_its_eruption_first(self, monkeypatch):
        monkeypatch.setattr(settings, "terrain_geyser_forecast_margin", 0)
        env = env_of(5, 3, {(2, 1): {"terrain": TerrainType.GEYSER, "geyser_active": True,
                                     "geyser_pressure": 1.0 / settings.terrain_geyser_eruption_ticks}})
        path, _ = astar(env.grid, (0, 1), (4, 1))
        assert path is not None and (2, 1) in path


class TestWindFallout:
    def env(self, direction: float, active: bool = True) -> Environment:
        env = env_of(9, 5, {(2, 2): {"terrain": TerrainType.GEYSER, "geyser_active": active, "geyser_pressure": 1.0}})
        env.wind = Wind(direction_deg=direction, speed=1.0)
        physics.compute_fallout(env)
        return env

    def fallout(self, env: Environment, x: int, y: int) -> float:
        return env.grid.cells[y][x].fallout

    def test_fallout_reaches_downwind_and_fades(self):
        env = self.env(0.0)   # blowing toward +x
        line = [self.fallout(env, x, 2) for x in range(3, 3 + settings.terrain_fallout_range)]
        assert all(f > 0 for f in line) and line == sorted(line, reverse=True)
        assert self.fallout(env, 1, 2) == 0.0 and self.fallout(env, 2 + settings.terrain_fallout_range + 1, 2) == 0.0
        # Either side of the plume axis gets half.
        assert self.fallout(env, 3, 1) == pytest.approx(self.fallout(env, 3, 2) / 2, abs=0.01)

    def test_fallout_follows_the_wind(self):
        env = self.env(90.0)  # toward +y
        assert self.fallout(env, 2, 3) > 0 and self.fallout(env, 3, 2) == 0.0

    def test_dormant_vents_drop_nothing(self):
        env = self.env(0.0, active=False)
        assert all(c.fallout == 0 for row in env.grid.cells for c in row)

    def test_wind_speed_sets_the_reach(self):
        assert physics.fallout_reach(Wind(speed=1.0)) == settings.terrain_fallout_range
        assert physics.fallout_reach(Wind(speed=0.1)) == 1

    def test_fallout_raises_planning_cost_but_not_battery(self):
        env = self.env(0.0)
        assert physics.planning_cost(env.grid, (3, 3), (3, 2)) > physics.planning_cost(env.grid, (1, 3), (1, 2))
        assert physics.drive_units(env.grid, (3, 3), (3, 2)) == physics.drive_units(env.grid, (1, 3), (1, 2))

    def test_fallout_wears_the_camera(self):
        env = self.env(0.0)
        clean, dusty = Rover(name="a", x=1, y=2), Rover(name="b", x=3, y=2)
        move = Command(mission_id="m", rover_id="r", type=CommandType.MOVE, target_x=0, target_y=0)
        wear_for_command(clean, move, env)
        wear_for_command(dusty, move, env)
        assert dusty.instrument(InstrumentKind.CAMERA).health < clean.instrument(InstrumentKind.CAMERA).health

    def test_wind_drifts_on_schedule_and_moves_the_fallout(self, monkeypatch):
        monkeypatch.setattr(settings, "terrain_wind_drift_ticks", 3)
        monkeypatch.setattr(settings, "terrain_fracture_prob_per_tick", 0.0)
        monkeypatch.setattr(settings, "terrain_geyser_model", "random")
        monkeypatch.setattr(settings, "terrain_geyser_flip_prob", 0.0)
        monkeypatch.setattr(physics, "drift_wind", lambda w, t, rng=None: Wind(direction_deg=180.0, speed=1.0, changed_tick=t))
        env = self.env(0.0)
        engine = TerrainEventEngine()
        assert not engine.tick(env, "m", "r") and not engine.tick(env, "m", "r")
        [change] = engine.tick(env, "m", "r")
        assert change.event_type == EventType.WIND_CHANGED and env.wind.direction_deg == 180.0
        assert self.fallout(env, 1, 2) > 0 and self.fallout(env, 3, 2) == 0.0

    def test_drift_stays_in_range(self):
        rng = random.Random(7)
        wind = Wind(direction_deg=350.0, speed=0.95)
        for tick in range(200):
            wind = physics.drift_wind(wind, tick, rng)
            assert 0.0 <= wind.direction_deg < 360.0 and 0.1 <= wind.speed <= 1.0


class TestRouteSummary:
    def test_counts_turns_climb_and_fallout(self):
        env = env_of(3, 3, {(1, 0): {"elevation": 0.3, "fallout": 0.5}, (1, 1): {"elevation": 0.1}})
        summary = physics.route_summary(env.grid, [(0, 0), (1, 0), (1, 1)])
        assert summary == {"turns": 1, "climb": 0.3, "descent": 0.2, "fallout_steps": 1, "vent_crossings": 0}


class TestEruptionsOnTheRoute:
    """The plan loop's path-blocked check: under the pressure model an eruption only blocks
    the route if the rover would reach the vent while it is still erupting."""

    def ahead(self, cells: list[tuple[int, int]]):
        from core.models.plan import PlanStep
        return [PlanStep(sequence=i, command=Command(mission_id="m", rover_id="r", type=CommandType.MOVE,
                                                       target_x=x, target_y=y)) for i, (x, y) in enumerate(cells)]

    def check(self, vent_index: int, monkeypatch, model: str = "pressure") -> bool:
        from services.simulation_service.service import SimulationService
        from services.simulation_service.terrain_events import TerrainChange
        monkeypatch.setattr(settings, "terrain_geyser_model", model)
        route = [(x, 0) for x in range(1, 30)]
        vx = route[vent_index][0]
        env = env_of(30, 1, {(vx, 0): {"terrain": TerrainType.GEYSER, "geyser_active": True, "geyser_pressure": 1.0}})
        change = TerrainChange(event_type=EventType.GEYSER_ERUPTION, x=vx, y=0, description="eruption")
        return SimulationService._blocks_route(change, self.ahead(route), env)

    def test_eruption_just_ahead_blocks(self, monkeypatch):
        assert self.check(1, monkeypatch)

    def test_eruption_that_ends_before_arrival_does_not(self, monkeypatch):
        far = settings.terrain_geyser_eruption_ticks + settings.terrain_geyser_forecast_margin + 2
        assert not self.check(far, monkeypatch)

    def test_random_model_still_blocks_anywhere_on_the_route(self, monkeypatch):
        assert self.check(20, monkeypatch, model="random")

    def test_fractures_and_off_route_changes(self):
        from services.simulation_service.service import SimulationService
        from services.simulation_service.terrain_events import TerrainChange
        env = env_of(5, 2)
        ahead = self.ahead([(1, 0), (2, 0)])
        assert SimulationService._blocks_route(TerrainChange(EventType.ICE_FRACTURE, 2, 0, "crack"), ahead, env)
        assert not SimulationService._blocks_route(TerrainChange(EventType.ICE_FRACTURE, 2, 1, "crack"), ahead, env)


class TestCompass:
    def test_grid_convention(self):
        # +x is east and +y is south (down the map), so 216° points west and up the map.
        assert [physics.compass_toward(d) for d in (0, 90, 180, 270, 216, 315, 359)] == [
            "east", "south", "west", "north", "north-west", "north-east", "east"]
