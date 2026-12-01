"""Fit the RL planner's value model to A*'s cost-to-go (`make train-rl`).

NumPy only, deterministic: the same environments, goals and cells are sampled every run,
so the committed weights in services/planning_service/policies/value_v1.json can be
reproduced exactly. The training environments (`train-NN`) never overlap the benchmark
seeds (`bench-NN`).

    uv run python -m tools.train_rl [--envs 40] [--l2 1.0] [--out PATH]
"""
import argparse
import logging
from pathlib import Path

import structlog

from services.planning_service.policy import DEFAULT_MODEL, FEATURES, save_model, train


def main() -> None:
    structlog.configure(wrapper_class=structlog.make_filtering_bound_logger(logging.WARNING))
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--envs", type=int, default=40, help="generated training environments")
    ap.add_argument("--goals", type=int, default=4, help="goals sampled per environment")
    ap.add_argument("--cells", type=int, default=150, help="cells sampled per goal")
    ap.add_argument("--l2", type=float, default=1.0, help="ridge penalty")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--out", type=Path, default=DEFAULT_MODEL)
    args = ap.parse_args()

    env_ids = [f"train-{i:02d}" for i in range(args.envs)]
    model = train(env_ids, l2=args.l2, seed=args.seed, goals_per_env=args.goals, cells_per_goal=args.cells)
    model.meta |= {"goals_per_env": args.goals, "cells_per_goal": args.cells}
    save_model(model, args.out)
    fit = model.meta["fit"]
    print(f"Trained on {fit['samples']} cells from {args.envs} environments: MAE {fit['mae']}, R² {fit['r2']}")
    for name, w in zip(FEATURES, model.weights):
        print(f"  {name:<20} {w:+.3f}")
    print(f"Saved {args.out}")


if __name__ == "__main__":
    main()
