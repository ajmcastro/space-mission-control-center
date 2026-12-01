"""Trained value model for the RL planner (V7 stage 8).

The heuristic RL policy scores a neighbour by attraction to the nearest objective minus
terrain and geyser penalties. The trained policy instead estimates the remaining cost to
the objective, ĥ(cell), with a linear model fitted to imitate A*'s exact cost-to-go on
generated environments, and greedily steps to the neighbour with the lowest
step cost + hazard + ĥ.

Features describe the stretch between a cell and the goal, from 2D prefix sums so each
lookup is O(1):

- `distance`: Manhattan distance to the goal;
- `corridor_cost`: distance × mean terrain cost of the passable cells in the bounding box;
- `corridor_blocked`: distance × the share of impassable cells in the box (walls force detours);
- `blocked_neighbours`: impassable or off-grid 4-neighbours of the cell (dead ends);
- `climb`: elevation the goal sits above the cell (climbing is dearer than descending);
- `terrain`: the cell's own terrain cost.

Training is NumPy only and deterministic: ridge regression in closed form on standardised
features. The weights are committed as JSON in `policies/`; `make train-rl` rebuilds them.
"""
import heapq
import json
import random
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from core.models import physics
from core.models.environment import Grid, TerrainType

Pos = tuple[int, int]

FEATURES = ("distance", "corridor_cost", "corridor_blocked", "blocked_neighbours", "climb", "terrain")
POLICY_DIR = Path(__file__).parent / "policies"
DEFAULT_MODEL = POLICY_DIR / "value_v1.json"


# ── Features ──────────────────────────────────────────────────────────────────

class FeatureField:
    """Per-grid prefix sums for O(1) feature lookups (built once per plan)."""

    def __init__(self, grid: Grid) -> None:
        self.grid = grid
        w, h = grid.width, grid.height
        cost = np.zeros((h, w))
        blocked = np.zeros((h, w))
        self.elev = np.zeros((h, w))
        for row in grid.cells:
            for c in row:
                self.elev[c.y, c.x] = c.elevation
                if c.passable:
                    cost[c.y, c.x] = c.terrain_cost
                else:
                    blocked[c.y, c.x] = 1.0
        self._cost = self._prefix(cost)
        self._blocked = self._prefix(blocked)

    @staticmethod
    def _prefix(a: np.ndarray) -> np.ndarray:
        p = np.zeros((a.shape[0] + 1, a.shape[1] + 1))
        p[1:, 1:] = a.cumsum(0).cumsum(1)
        return p

    @staticmethod
    def _box(p: np.ndarray, a: Pos, b: Pos) -> float:
        x0, x1 = sorted((a[0], b[0]))
        y0, y1 = sorted((a[1], b[1]))
        return float(p[y1 + 1, x1 + 1] - p[y0, x1 + 1] - p[y1 + 1, x0] + p[y0, x0])

    def features(self, cell: Pos, goal: Pos) -> list[float]:
        d = abs(cell[0] - goal[0]) + abs(cell[1] - goal[1])
        area = (abs(cell[0] - goal[0]) + 1) * (abs(cell[1] - goal[1]) + 1)
        blocked = self._box(self._blocked, cell, goal)
        passable = max(1.0, area - blocked)
        mean_cost = self._box(self._cost, cell, goal) / passable
        x, y = cell
        neighbours = [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
        dead = sum(1 for n in neighbours if (c := self.grid.get_cell(*n)) is None or not c.passable)
        here = self.grid.get_cell(*cell)
        return [
            float(d),
            d * mean_cost,
            d * blocked / area,
            float(dead),
            max(0.0, float(self.elev[goal[1], goal[0]] - self.elev[y, x])),
            here.terrain_cost if here and here.passable else 0.0,
        ]


# ── Model ─────────────────────────────────────────────────────────────────────

@dataclass
class ValueModel:
    weights: list[float]
    bias: float
    mean: list[float]
    std: list[float]
    features: tuple[str, ...] = FEATURES
    meta: dict = field(default_factory=dict)

    def predict(self, x: list[float]) -> float:
        z = (np.asarray(x) - np.asarray(self.mean)) / np.asarray(self.std)
        return max(0.0, float(z @ np.asarray(self.weights) + self.bias))

    def to_json(self) -> dict:
        return {"name": self.meta.get("name", "value_v1"), "features": list(self.features),
                "weights": [round(w, 6) for w in self.weights], "bias": round(self.bias, 6),
                "mean": [round(m, 6) for m in self.mean], "std": [round(s, 6) for s in self.std],
                "meta": self.meta}

    @classmethod
    def from_json(cls, data: dict) -> "ValueModel":
        if tuple(data["features"]) != FEATURES:
            raise ValueError(f"policy features {data['features']} do not match {list(FEATURES)}")
        return cls(weights=data["weights"], bias=data["bias"], mean=data["mean"], std=data["std"],
                   features=tuple(data["features"]), meta=data.get("meta", {}) | {"name": data.get("name")})


def fit(x: np.ndarray, y: np.ndarray, l2: float = 1.0, meta: dict | None = None) -> ValueModel:
    """Ridge regression on standardised features (closed form, deterministic)."""
    mean = x.mean(0)
    std = x.std(0)
    std[std < 1e-9] = 1.0
    z = (x - mean) / std
    bias = float(y.mean())
    a = z.T @ z + l2 * np.eye(z.shape[1])
    w = np.linalg.solve(a, z.T @ (y - bias))
    pred = np.maximum(0.0, z @ w + bias)
    stats = {
        "samples": int(len(y)),
        "mae": round(float(np.abs(pred - y).mean()), 4),
        "r2": round(float(1 - ((pred - y) ** 2).sum() / max(1e-9, ((y - y.mean()) ** 2).sum())), 4),
    }
    return ValueModel(weights=w.tolist(), bias=bias, mean=mean.tolist(), std=std.tolist(),
                      meta=(meta or {}) | {"fit": stats, "l2": l2})


_cache: dict[Path, ValueModel] = {}


def load_model(path: Path = DEFAULT_MODEL) -> ValueModel:
    if path not in _cache:
        _cache[path] = ValueModel.from_json(json.loads(path.read_text()))
    return _cache[path]


def save_model(model: ValueModel, path: Path = DEFAULT_MODEL) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(model.to_json(), indent=2) + "\n")
    _cache.pop(path, None)


# ── Training data ─────────────────────────────────────────────────────────────

def cost_to_go(grid: Grid, goal: Pos) -> dict[Pos, float]:
    """Exact cheapest cost from every reachable cell to `goal` (A*'s planning cost, no turns).

    Reverse Dijkstra: the cost of the step c → n is charged when relaxing c from n.
    """
    dist: dict[Pos, float] = {goal: 0.0}
    heap: list[tuple[float, Pos]] = [(0.0, goal)]
    while heap:
        d, (x, y) = heapq.heappop(heap)
        if d > dist.get((x, y), float("inf")):
            continue
        for c in grid.neighbors(x, y):
            prev = (c.x, c.y)
            nd = d + physics.planning_cost(grid, prev, (x, y)) + grid.hazard_at(x, y)
            if nd < dist.get(prev, float("inf")):
                dist[prev] = nd
                heapq.heappush(heap, (nd, prev))
    return dist


def training_set(
    env_ids: list[str], goals_per_env: int = 3, cells_per_goal: int = 120, seed: int = 0,
    width: int = 20, height: int = 20,
) -> tuple[np.ndarray, np.ndarray]:
    """Features and A* cost-to-go for sampled cells of generated environments."""
    from services.mission_service.store import generate_env

    rng = random.Random(seed)
    xs: list[list[float]] = []
    ys: list[float] = []
    for env_id in env_ids:
        env = generate_env(env_id, width, height)
        grid = env.grid
        ff = FeatureField(grid)
        passable = [(c.x, c.y) for row in grid.cells for c in row if c.passable and c.terrain != TerrainType.GEYSER]
        for goal in rng.sample(passable, min(goals_per_env, len(passable))):
            ctg = cost_to_go(grid, goal)
            cells = sorted(ctg)
            for cell in rng.sample(cells, min(cells_per_goal, len(cells))):
                xs.append(ff.features(cell, goal))
                ys.append(ctg[cell])
    return np.asarray(xs, dtype=float), np.asarray(ys, dtype=float)


def train(env_ids: list[str], l2: float = 1.0, seed: int = 0, **kw: int) -> ValueModel:
    x, y = training_set(env_ids, seed=seed, **kw)
    return fit(x, y, l2, meta={"name": "value_v1", "target": "A* cost-to-go (planning cost, no turns)",
                               "environments": len(env_ids), "seed": seed})
