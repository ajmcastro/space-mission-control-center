# Mission Planning

[← Back to README](../README.md)

## Overview

The planning subsystem supports several complementary approaches:

1. A* terrain-aware path planning, with directional slope, turn, fallout and forecast-aware vent costs.
2. A greedy reinforcement-learning-style value-function planner, with a hand-tuned heuristic policy and a policy trained to imitate A*.
3. Multi-agent objective distribution.
4. Science-value-aware coordination.

The goal is to make different planning strategies observable and comparable inside the same mission-control simulation; `make benchmark` compares them on fixed maps (see [Benchmark](#benchmark)).

## Planner Interface

Single-rover planners share one contract, `PlannerInterface.plan(request, grid, objectives) -> Plan` (`planning_service/service.py`). `PlanningService.create_plan` picks the planner from `request.planner` (`astar` or `rl`); the multi-agent coordinator sits on top and calls A* per rover. This keeps planner selection separate from mission and simulation logic, so a new planner needs no change to the execution system.

A plan consists of ordered `PlanStep` objects, each with a command (`MOVE` or `COLLECT_SAMPLE` from the planners), an expected battery cost and a rationale. `plan.metadata` carries planner-specific detail: the coordinator and assigned objectives, hazard avoidance, the sol forecast and the route physics (`physics`: turns, climb, descent, fallout steps, vent crossings). A manual plan (`POST /planning/manual`) is one `MOVE` per given waypoint, in order.

## A* Planner

A* provides the deterministic baseline.

It searches the terrain grid while accounting for movement costs rather than treating every cell as equivalent. Environment state therefore affects the selected path.

The search state is (cell, heading), and a step costs `core/models/physics.py::planning_cost`:

```text
step(from → to) = terrain_cost(to, erupting on arrival?) × slope_factor(elev(to) − elev(from))
                + turn_cost(previous heading → new heading)
                + fallout(to) × PHYSICS_FALLOUT_COST
                + hazard_penalty(to)
```

- **Slope** is directional: climbing costs `1 + rise × PHYSICS_UPHILL_COST`, descending `1 − drop × PHYSICS_DOWNHILL_RELIEF` (at least `PHYSICS_DOWNHILL_FLOOR`).
- **Turns** cost `PHYSICS_TURN_COST` per 90° (a reversal twice that), so plans prefer straight runs. A plan's first step counts the turn from the cell the rover arrived from, and each leg carries its heading into the next.
- **Vents** cost as erupting if the forecast (`TERRAIN_GEYSER_MODEL=pressure`) has them erupting within `TERRAIN_GEYSER_FORECAST_MARGIN` ticks of the step the rover would reach them, and as dormant otherwise; later legs are offset by the steps before them. With `random` geysers the current state is used.
- The heuristic is Manhattan distance × the cheapest possible step, so it stays admissible with downhill relief.

Battery estimates (`PlanStep.estimated_battery_cost`) use the same rule without fallout or hazards: `ROVER_MOVE_COST × (terrain × slope + turn)`, which is what the executor draws (× frost at night).

Each step's cost also includes the mission's **shared hazard-map** penalty (`grid.hazard_at(x, y)`). That penalty comes from earlier anomalies reported by any rover, and it is planning cost only: battery estimates stay terrain-based. Pass `use_hazards=False` to get the terrain-only route. The A* planner does this for each leg and records the comparison in `plan.metadata["hazard_avoidance"]`, persisted with the plan. The RL value function subtracts the same penalty, and the multi-agent cost matrix includes it. See [Autonomy → Shared Hazard Maps](autonomy.md#shared-hazard-maps).

A* is useful for:

- deterministic route generation;
- validating environment constraints;
- comparison with learned policies;
- replanning after hazards or terrain changes.

## RL Value-Function Planner

The RL planner walks greedily: from where it stands it steps to the best-scoring passable neighbour it has not visited yet (a forced step towards the nearest objective when it is boxed in), until every objective is reached or `RL_EPISODE_BUDGET` steps are used. Two **policies** score the neighbours. `RL_POLICY` picks the default (`trained`), a plan request can override it (`"rl_policy": "heuristic" | "trained"`), `GET /api/v1/planning/policies` lists both, and each plan records which one ran in `metadata.policy_kind` (the UI badge reads `rl · trained`).

### Trained policy (default)

A linear value model estimates the remaining cost from a cell to the nearest objective, ĥ(cell), and the planner steps to the neighbour with the lowest

```text
planning_cost(here → cell) + hazard_penalty(cell) + ĥ(cell)
```

`services/planning_service/policy.py` holds the model. Its features, computed in O(1) from 2D prefix sums built once per plan, are the Manhattan distance to the goal, the distance × the mean terrain cost and × the share of impassable cells in the bounding box between cell and goal, the cell's impassable neighbours, the climb to the goal and the cell's own terrain cost. It is fitted (ridge regression in closed form, NumPy only) to **A*'s exact cost-to-go**: a reverse Dijkstra from sampled goals over the same planning cost A* uses, without turns, on 40 generated maps (`train-00` … `train-39`, 24 000 cells; R² ≈ 0.96, mean error ≈ 1.2 cost units). The weights are committed as `services/planning_service/policies/value_v1.json`; `make train-rl` rebuilds them byte for byte (`uv run python -m tools.train_rl --envs … --l2 …` to experiment). Retrain after changing the physics defaults, since the training targets use them.

### Heuristic policy

A hand-tuned reward.

Conceptually:

```text
V(cell) =
    target attraction
  - directional step cost
  - geyser penalty
```

The current value function is:

```text
V(cell) = (w_target / (1 + dist_to_nearest_obj))
        - w_terrain × (planning_cost(here → cell) + hazard_penalty(cell))
        - w_geyser  × [cell is a vent forecast to erupt on arrival]
```

`planning_cost` is the same directional slope + turn + fallout cost A* uses, so the old `|elevation|` penalty is gone: a level plateau costs no more than the plain.

Weights are configurable:

```bash
RL_WEIGHT_TARGET=2.0
RL_WEIGHT_TERRAIN=1.0
RL_WEIGHT_GEYSER=3.0
RL_EPISODE_BUDGET=500
```

Interpretation:

- increase `RL_WEIGHT_TARGET` to make the policy more aggressive toward objectives;
- increase `RL_WEIGHT_TERRAIN` to favor easier terrain;
- increase `RL_WEIGHT_GEYSER` to strengthen geyser avoidance;
- `RL_EPISODE_BUDGET` caps the number of steps the greedy policy may take; objectives not reached by then are left out of the plan.

### Benchmark

`make benchmark` (`backend/tools/benchmark.py`) plans with A\*, the heuristic policy and the trained policy on the same 20 seeded maps (`bench-00` … `bench-19`, never used in training), each with three objectives and eight synthetic hazard marks, without the database or the simulation loop, and prints a Markdown table (`--out FILE` also writes it; `--envs`, `--objectives`, `--seed` change the set). With the default settings:

| Planner | Success | Steps | Battery | Hazard exposure | Plan ms |
|---|---:|---:|---:|---:|---:|
| A* | 100% (20/20) | 44.6 | 606 | 0.39 | 12.8 |
| RL (heuristic) | 90% (18/20) | 140.9 | 2112 | 11.25 | 2.9 |
| RL (trained) | 100% (20/20) | 40.5 | 604 | 1.28 | 1.5 |

Success is reaching every objective; steps, battery (the executor's rule, without frost) and hazard exposure (hazard penalties entered + fallout + 1 per vent entered while forecast to erupt) are means over successful episodes; plan ms is wall time and varies by machine. A\* visits objectives in priority order while the RL policies head for the nearest one, which is why the trained policy can take fewer steps than A\*; A\* still keeps the lowest hazard exposure. The tests require the trained policy to succeed at least as often as the heuristic on these seeds.

## Multi-Agent Coordination

For missions with multiple rovers, the coordinator distributes objectives before generating rover-specific plans.

The baseline strategy uses greedy distance assignment (`POST /planning/multi-agent`, which returns one plan per rover):

```text
Mission objectives
       │
       ▼
Objective coordinator
   ┌───┼───┐
   ▼   ▼   ▼
  R1  R2   R3
   │   │    │
   ▼   ▼    ▼
 Plan Plan  Plan
```

Each rover can then execute its plan independently and concurrently.

This models a practical multi-agent pattern: centralized task allocation followed by decentralized execution.

The assignment holds during execution too. Each plan records `metadata.assigned_objectives`, and a Fault Protection replan of that rover stays within them (see [Autonomy](autonomy.md#anomaly-behavior)).

## Science-Value Optimization

The coordinator also supports a science-oriented mode.

Each terrain cell can carry a science-value score derived from factors including:

- geyser proximity;
- ice/water-interface relevance;
- crater proximity.

Scores are clamped to `[0, 10]` and can change as geyser state changes.

Instead of assigning objectives only by shortest travel distance, science optimization can use a return-on-investment concept:

```text
science ROI = science value / estimated battery cost
```

This changes the planning question from:

> Which rover can reach the objective most cheaply?

to:

> Which allocation is likely to maximize scientific return for the available energy?

Set `optimize_science: true` on the multi-agent request ("Maximize science" in the UI). The plan's `metadata.coordinator` records `greedy_science_roi` or `greedy_distance`.

The heatmap is available through:

```text
GET /api/v1/planning/environments/{id}/science-heatmap
```

## Dynamic Replanning

Planning is not assumed to be final once execution starts.

Replanning may be triggered when:

- a geyser eruption blocks a planned route (with the pressure model, only if the vent will still be erupting when the rover arrives);
- an ice fracture changes terrain, or the terrain editor adds a crevasse or active vent on the route;
- Fault Protection decides that the current path is unsafe;
- an anomaly requires recovery;
- AEGIS selects a new science target;
- another rover's anomaly adds a hazard ahead on the route (shared hazard map, `hazard_reroute.py`).

Every plan also carries a **sol forecast** (`plan.metadata.sol_plan`, from `scheduling.py::plan_sols`). It shows how the steps split into sols under the rover's resource budget, where it must rest to recharge, and which samples a full cache would refuse. During execution the rover applies the same rules, deferring activities to the next sol instead of failing mid-drive. See [Digital Twin → Resource Budgets and Sols](digital-twin.md#resource-budgets-and-sols).

The rover therefore participates in a loop:

```text
Plan → Execute → Observe → Detect change → Replan → Continue
```

## Mission Replay and What-If Analysis

`services/replay_service/` lets operators ask "what if the fleet had been planned differently from here?"

**Checkpoints** (`checkpoints` table):
- **Contents:** a full snapshot of the mission:
  - the environment (terrain, fog of war, geyser state);
  - every rover (position, battery, sol, instruments, budgets);
  - the objectives and their completion;
  - the sample registry and the shared hazard map marks.
- **Automatic capture:** the replay service listens on the bus and saves one on `plan.execution_started`, `sol.ended` and `mission.completed`. Snapshots of the same kind for the same mission within 2 s are deduplicated.
- **Manual capture:** `POST /replay/missions/{id}/checkpoints`, a ground-side record that is not uplink-gated.

**Branching** (`POST /replay/checkpoints/{id}/branch`):
- **Cloning:** the snapshot becomes a new active mission linked by `branch_of` and `branch_checkpoint_id`, with:
  - new IDs for the environment, rovers, samples, hazard marks and objectives;
  - completed objectives kept;
  - rovers caught mid-activity reset to idle.
- **Overrides:** optional changes to the deviation budget, steps per sol and battery reserve are applied to every rover.
- **Strategies:**
  - `multi_agent` coordinator;
  - `multi_agent_science` (science ROI);
  - `astar` or `rl` (each rover plans every remaining objective).
- **Running:** with `auto_run`, the branch is planned and started at once. A `replay.mission_branched` event is recorded on the source mission.

**Comparing** (`GET /replay/compare?a=…&b=…`):
- the two missions' operations metrics with deltas, and which side did better for each KPI where that has a meaning;
- both final maps, with full rover tracks;
- the checkpoint where the branch diverged.

`GET /replay/missions/{id}/branches` lists a mission's branches.

The simulation is stochastic (anomalies, terrain events), so a branch is one sampled outcome rather than a deterministic replay. Comparing several branches from the same checkpoint gives a feel for the spread.

## AEGIS and Planning

AEGIS-style autonomy extends planning beyond human-assigned objectives.

When assigned objectives are exhausted, autonomous rovers score candidate cells (science value, unexplored terrain, samples, elevation, distance) and plan an A* route to the best reachable one. See [Autonomy → AEGIS-Style Target Selection](autonomy.md#aegis-style-target-selection) for the weights, autonomy levels and approval behavior.

## Adding a Planner

Create the planner under `backend/services/planning_service/`, add a `PlannerType` value and dispatch it in `PlanningService.create_plan`. A* (`AStarPlanner`) and RL (`rl_planner.py`) are the reference implementations. The step-by-step guide, with a code skeleton, is in [Development → Adding a Planner](development.md#adding-a-planner).
