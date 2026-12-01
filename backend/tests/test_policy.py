"""Trained RL policy and planner benchmark (V7 stage 8)."""
import json

import numpy as np
import pytest

from core.config import settings
from core.models.environment import Cell, Grid, TerrainType
from core.models.mission import Objective, ObjectiveType
from services.planning_service.astar import astar
from services.planning_service.policy import (
    DEFAULT_MODEL, FEATURES, FeatureField, ValueModel, cost_to_go, fit, load_model, save_model, train,
)
from services.planning_service.rl_planner import RLPlanner
from services.planning_service.schemas import PlanRequest
from tools import benchmark


def grid_of(layout: list[str]) -> Grid:
    kinds = {".": TerrainType.FLAT, "#": TerrainType.CREVASSE, "R": TerrainType.ROCKY}
    return Grid(width=len(layout[0]), height=len(layout), cells=[
        [Cell(x=x, y=y, terrain=kinds[ch]) for x, ch in enumerate(row)] for y, row in enumerate(layout)
    ])


class TestCostToGo:
    def test_matches_astar_without_turn_costs(self, monkeypatch):
        monkeypatch.setattr(settings, "physics_turn_cost", 0.0)
        grid = grid_of([
            "..R..",
            ".##R.",
            "...#.",
            "R....",
        ])
        ctg = cost_to_go(grid, (4, 0))
        for start in [(0, 0), (0, 3), (2, 2), (4, 3)]:
            _, cost = astar(grid, start, (4, 0))
            assert ctg[start] == pytest.approx(cost)
        assert (1, 1) not in ctg          # a crevasse is never a start

    def test_hazards_count_like_in_astar(self):
        grid = grid_of(["...."])
        grid.attach_hazards({(2, 0): 5.0})
        assert cost_to_go(grid, (3, 0))[(0, 0)] == pytest.approx(3.0 + 5.0)


class TestFeatures:
    def test_corridor_features(self):
        grid = grid_of([
            "....",
            ".##.",
            "....",
        ])
        f = dict(zip(FEATURES, FeatureField(grid).features((0, 0), (3, 2))))
        assert f["distance"] == 5
        assert f["corridor_cost"] == pytest.approx(5 * 1.0)          # every passable cell is flat
        assert f["corridor_blocked"] == pytest.approx(5 * 2 / 12)    # 2 crevasses in a 4×3 box
        assert f["blocked_neighbours"] == 2                         # off-grid left and above
        assert f["terrain"] == 1.0


class TestTraining:
    def test_training_is_deterministic(self):
        a = train(["tiny-a", "tiny-b"], goals_per_env=2, cells_per_goal=30)
        b = train(["tiny-a", "tiny-b"], goals_per_env=2, cells_per_goal=30)
        assert a.weights == b.weights and a.bias == b.bias and a.meta["fit"] == b.meta["fit"]

    def test_fit_recovers_a_linear_target(self):
        rng = np.random.default_rng(0)
        x = rng.normal(size=(400, len(FEATURES))) * 3 + 10
        y = x @ np.arange(1, len(FEATURES) + 1) + 2.0
        model = fit(x, y, l2=1e-6)
        assert model.meta["fit"]["r2"] > 0.999
        assert model.predict(list(x[0])) == pytest.approx(y[0], rel=1e-3)

    def test_json_round_trip_and_feature_check(self, tmp_path):
        model = fit(np.eye(len(FEATURES)) * 3 + 1, np.arange(len(FEATURES), dtype=float))
        path = tmp_path / "m.json"
        save_model(model, path)
        loaded = load_model(path)
        assert loaded.weights == pytest.approx(model.weights, abs=1e-6)
        data = json.loads(path.read_text())
        data["features"] = ["distance"]
        with pytest.raises(ValueError, match="do not match"):
            ValueModel.from_json(data)

    def test_committed_model_is_a_good_fit(self):
        model = load_model(DEFAULT_MODEL)
        assert model.features == FEATURES and model.meta["fit"]["r2"] > 0.9


class TestTrainedPolicy:
    async def test_plan_records_the_policy(self):
        grid = grid_of(["......", ".####.", "......"])
        obj = Objective(type=ObjectiveType.REACH_WAYPOINT, target_x=5, target_y=2, priority=1)
        req = PlanRequest(mission_id="m", rover_id="r", start_x=0, start_y=0, rl_policy="trained")
        plan = await RLPlanner().plan(req, grid, [obj])
        assert plan.metadata["policy_kind"] == "trained" and plan.metadata["policy"] == "value_v1"
        assert plan.waypoints[-1] == (5, 2)
        heuristic = await RLPlanner().plan(req.model_copy(update={"rl_policy": "heuristic"}), grid, [obj])
        assert heuristic.metadata["policy_kind"] == "heuristic"

    def test_setting_selects_the_default(self, monkeypatch):
        req = PlanRequest(mission_id="m", rover_id="r")
        monkeypatch.setattr(settings, "rl_policy", "heuristic")
        assert RLPlanner().policy_for(req) == "heuristic"
        monkeypatch.setattr(settings, "rl_policy", "nope")
        with pytest.raises(ValueError, match="unknown RL policy"):
            RLPlanner().policy_for(req)


class TestBenchmark:
    def test_trained_policy_is_at_least_as_successful_as_the_heuristic(self):
        results = benchmark.run(n_envs=20, n_objectives=3)
        trained, heuristic = results["rl_trained"], results["rl_heuristic"]
        assert trained.success_rate >= heuristic.success_rate
        assert results["astar"].success_rate == 100.0
        # And it gets there for less battery than the heuristic wandering does.
        assert trained.mean(trained.battery) < heuristic.mean(heuristic.battery)

    def test_benchmark_is_deterministic_and_renders_markdown(self):
        a = benchmark.run(n_envs=3, n_objectives=2)
        b = benchmark.run(n_envs=3, n_objectives=2)
        for name in benchmark.PLANNERS:
            assert (a[name].successes, a[name].steps, a[name].battery) == (b[name].successes, b[name].steps, b[name].battery)
        table = benchmark.markdown(a, 3, 2)
        assert "| RL (trained) |" in table and table.count("\n|") == 5   # header, separator, three planners
