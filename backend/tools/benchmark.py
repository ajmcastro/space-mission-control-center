"""Planner benchmark (`make benchmark`): A*, the heuristic RL policy and the trained one.

Runs every planner on the same seeded environments and objective sets, without the
database or the simulation loop, and prints a Markdown table:

- success: share of episodes whose plan reaches every objective;
- steps / battery: mean drive steps and battery (the executor's rule: terrain × slope +
  turn, no frost) over successful episodes;
- exposure: mean hazard exposure per successful episode — the shared-hazard penalty of
  every cell entered, plus plume fallout, plus 1 for each vent entered while forecast to
  erupt;
- plan ms: mean planning time.

Each environment also carries a few synthetic hazard marks (seeded), so hazard avoidance
counts. The seeds (`bench-NN`) never overlap the training environments (`train-NN`).

    uv run python -m tools.benchmark [--envs 20] [--objectives 3] [--out results.md]
"""
import argparse
import logging
import asyncio
import random
import time
from dataclasses import dataclass, field
from pathlib import Path

import structlog

from core.config import settings
from core.models import physics
from core.models.command import CommandType
from core.models.environment import Environment, TerrainType
from core.models.mission import Objective, ObjectiveType
from services.mission_service.store import generate_env
from services.planning_service.rl_planner import RLPlanner
from services.planning_service.schemas import PlanRequest
from services.planning_service.service import AStarPlanner

Pos = tuple[int, int]
PLANNERS = ("astar", "rl_heuristic", "rl_trained")
LABELS = {"astar": "A*", "rl_heuristic": "RL (heuristic)", "rl_trained": "RL (trained)"}


@dataclass
class Episode:
    env: Environment
    objectives: list[Objective]
    start: Pos = (0, 0)


@dataclass
class Result:
    planner: str
    success: bool
    steps: int
    battery: float
    exposure: float
    ms: float


@dataclass
class Summary:
    planner: str
    episodes: int = 0
    successes: int = 0
    steps: list[int] = field(default_factory=list)
    battery: list[float] = field(default_factory=list)
    exposure: list[float] = field(default_factory=list)
    ms: list[float] = field(default_factory=list)

    @property
    def success_rate(self) -> float:
        return 100.0 * self.successes / self.episodes if self.episodes else 0.0

    @staticmethod
    def mean(xs: list[float]) -> float:
        return sum(xs) / len(xs) if xs else 0.0


def episodes(n_envs: int, n_objectives: int, seed: int = 0, size: int = 20) -> list[Episode]:
    out: list[Episode] = []
    for i in range(n_envs):
        env_id = f"bench-{i:02d}"
        rng = random.Random(f"{seed}:{env_id}")
        cells = [(x, y) for y in range(size) for x in range(size) if (x, y) != (0, 0)]
        targets = rng.sample(cells, n_objectives)
        env = generate_env(env_id, size, size, keep_passable=targets)
        objectives = [
            Objective(type=ObjectiveType.COLLECT_SAMPLE if k == 0 else ObjectiveType.REACH_WAYPOINT,
                      target_x=x, target_y=y, priority=k + 1)
            for k, (x, y) in enumerate(targets)
        ]
        passable = [(c.x, c.y) for row in env.grid.cells for c in row
                    if c.passable and (c.x, c.y) not in targets and (c.x, c.y) != (0, 0)]
        env.grid.attach_hazards({p: 8.0 for p in rng.sample(passable, 8)})
        out.append(Episode(env=env, objectives=objectives))
    return out


def _planner(name: str):  # type: ignore[no-untyped-def]
    if name == "astar":
        return AStarPlanner(move_cost_per_cell=settings.rover_move_cost)
    return RLPlanner(policy="heuristic" if name == "rl_heuristic" else "trained")


def evaluate(name: str, ep: Episode) -> Result:
    objectives = [o.model_copy(deep=True) for o in ep.objectives]
    req = PlanRequest(mission_id="bench", rover_id="bench", start_x=ep.start[0], start_y=ep.start[1])
    t0 = time.perf_counter()
    plan = asyncio.run(_planner(name).plan(req, ep.env.grid, objectives))
    ms = (time.perf_counter() - t0) * 1000
    route: list[Pos] = [ep.start] + [
        (s.command.target_x, s.command.target_y) for s in plan.steps
        if s.command.type == CommandType.MOVE and s.command.target_x is not None
    ]
    visited = set(route)
    success = all((o.target_x, o.target_y) in visited for o in ep.objectives)
    battery = sum(physics.path_battery(settings.rover_move_cost, ep.env, route))
    grid = ep.env.grid
    exposure = 0.0
    for k, p in enumerate(route[1:], start=1):
        cell = grid.get_cell(*p)
        if cell is None:
            continue
        exposure += grid.hazard_at(*p) + cell.fallout
        if cell.terrain == TerrainType.GEYSER and physics.active_at(cell, k):
            exposure += 1.0
    return Result(name, success, len(route) - 1, battery, exposure, ms)


def run(n_envs: int = 20, n_objectives: int = 3, seed: int = 0) -> dict[str, Summary]:
    summaries = {name: Summary(name) for name in PLANNERS}
    for ep in episodes(n_envs, n_objectives, seed):
        for name in PLANNERS:
            r = evaluate(name, ep)
            s = summaries[name]
            s.episodes += 1
            s.ms.append(r.ms)
            if r.success:
                s.successes += 1
                s.steps.append(r.steps)
                s.battery.append(r.battery)
                s.exposure.append(r.exposure)
    return summaries


def markdown(summaries: dict[str, Summary], n_envs: int, n_objectives: int) -> str:
    lines = [
        f"Planner benchmark: {n_envs} environments (`bench-00` … `bench-{n_envs - 1:02d}`), "
        f"{n_objectives} objectives each, 8 hazard marks per map, geyser model `{settings.terrain_geyser_model}`.",
        "",
        "| Planner | Success | Steps | Battery | Hazard exposure | Plan ms |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for name in PLANNERS:
        s = summaries[name]
        lines.append(
            f"| {LABELS[name]} | {s.success_rate:.0f}% ({s.successes}/{s.episodes}) | {s.mean(s.steps):.1f} | "
            f"{s.mean(s.battery):.0f} | {s.mean(s.exposure):.2f} | {s.mean(s.ms):.1f} |"
        )
    lines += ["", "Steps, battery and exposure are means over each planner's successful episodes."]
    return "\n".join(lines)


def main() -> None:
    structlog.configure(wrapper_class=structlog.make_filtering_bound_logger(logging.WARNING))
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--envs", type=int, default=20)
    ap.add_argument("--objectives", type=int, default=3)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--out", type=Path, help="also write the table to this file")
    args = ap.parse_args()
    table = markdown(run(args.envs, args.objectives, args.seed), args.envs, args.objectives)
    print(table)
    if args.out:
        args.out.write_text(table + "\n")


if __name__ == "__main__":
    main()
