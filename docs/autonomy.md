# Autonomy

[← Back to README](../README.md)

## Overview

Autonomy in Enceladus Mission Control Center is built around a simple principle: the rover should continue making bounded local decisions even when ground control cannot immediately intervene.

The main autonomy mechanisms are:

- Fault Protection System (FPS);
- AEGIS-style autonomous science targeting;
- dynamic replanning;
- configurable autonomy levels;
- opportunistic science detours within a deviation budget;
- the shared hazard map and hazard reroutes;
- resource-aware execution: rest/charge phases between sols, and deferring or refusing activities that would break the budget (see [Digital Twin](digital-twin.md#resource-budgets-and-sols));
- communication-window-independent onboard execution;
- on the ground side, the contact watchdog that notices a silent rover and uplinks a recovery command.

## Fault Protection System

The `FaultProtectionEngine` evaluates anomalies during execution and applies anomaly-specific recovery rules.

The general escalation pattern is:

```text
Detect anomaly
      │
      ▼
Apply rule
      │
      ├── Retry
      ├── Reverse
      ├── Replan
      └── Safe mode
```

Recovery state is tracked per rover so repeated failures can escalate rather than retrying forever.

### Anomaly Behavior

| Anomaly | Trigger / source | Immediate effect | FPS response |
|---|---|---|---|
| `wheel_stuck` | Rocky/crater terrain; probability influenced by elevation/slope stress | Rover becomes `STUCK` | Retry, then reverse, then safe mode. On a steep slope (\|elevation\| ≥ `FPS_STEEP_SLOPE`) the first one reverses at once and replans from the previous cell |
| `comm_loss` | Probabilistic | Rover becomes `COMM_LOST` | Wait/retry, then safe mode |
| `energy_spike` | Probabilistic; more likely below 60 K | Battery drain | Continue after drain |
| `geyser_proximity` | Probabilistic on an active geyser cell (high severity), or under plume fallout downwind of an erupting vent (medium, `TERRAIN_FALLOUT_HAZARD_PROB` × fallout) | Rover becomes `STUCK` | Replan around the hazard, or safe mode if no route exists |
| `low_battery` | Battery below `FPS_SAFE_MODE_BATTERY_PCT` (15 %) when the rover starts an activity (an idle rover raises none) | Critical alert; the activity does not run, so the rover stays where it is | Safe mode |
| `path_blocked` | Terrain event blocks planned path | Route invalidated | Replan or safe mode |
| `sensor_fault` | A degraded instrument in use (see [Instrument Health](digital-twin.md#instrument-health)) | Instrument wears further; analysis may be provisional | Continue |
| `unknown` | Generic fallback | — | Retry, then safe mode |

An FPS replan runs A* from the rover's position through its incomplete objectives, in priority order. It adds a sample collection at each sample objective, so a replan never silently drops planned sampling.

**Scope:** when the plan came from the multi-agent coordinator, the replan covers only the objectives assigned to that rover (`plan.metadata.assigned_objectives`), plus any objective AEGIS created for it during the run. So a rover recovering from an anomaly never drives to another rover's work. Single-rover plans (A*, RL, ground targets) have no assignment and replan through all incomplete objectives.

**Nothing left:** when none of the rover's objectives is left to do, the replan is empty and the rover simply stops, instead of entering safe mode.

**Anomaly-rate limit:** before any per-type rule, the rover counts anomalies of medium severity or worse in the current sol (`SolState.anomalies_this_sol`). Reaching `FPS_SOL_ANOMALY_LIMIT` (default 3) puts it in safe mode with the reason "N anomalies this sol (limit L)", even if each fault on its own would only have been retried. The count restarts at every rest and when ground brings the rover out of safe mode. Low-severity energy spikes are not counted, and `0` turns the limit off. The rover card shows the count against the limit once there is one.

<p align="center">
  <img src="../images/35.MissionFpsSolLimit.png" alt="Anomaly-rate safe mode: one rover at 2 of 3 anomalies this sol, another in safe mode at 3 of 3" width="900">
</p>

**Steep slopes:** retrying a stuck wheel on a steep slope mostly digs it in, so the first `wheel_stuck` on a cell with |elevation| ≥ `FPS_STEEP_SLOPE` (default 0.6) skips the retries. The rover backs off to its previous cell, then replans the rest of its objectives from there; the shared hazard map already penalises the cell, so the new route tends to avoid it. If no route exists, it retries the original step. Later anomalies in the same streak follow the normal retry ladder.

Anomalies have severity levels:

```text
low
medium
high
critical
```

## Safe Mode

Safe mode is the final protective response for conditions where continuing normal execution would be unsafe.

Examples include:

- critically low battery;
- repeated unrecoverable anomalies;
- too many anomalies in one sol (`FPS_SOL_ANOMALY_LIMIT`);
- no feasible path around a hazard.

The rover can remain protected until a suitable recovery or ground-control action occurs.

When ground resolves the anomaly and the rover returns to service, the backend publishes `fps.safe_mode_exited`, or `rover.state_changed` when the rover was stuck or comm-lost. Both are stored as `state_change` telemetry, so the operations metrics can measure how long the rover was down.

## Configurable FPS Parameters

```bash
FPS_WHEEL_STUCK_RETRY_LIMIT=2     # retries before reversing to the previous cell
FPS_COMM_LOSS_RETRY_LIMIT=2       # wait cycles before safe mode on comm loss
FPS_SAFE_MODE_BATTERY_PCT=15.0    # battery % below which low_battery puts the rover in safe mode
FPS_SOL_ANOMALY_LIMIT=3           # medium-or-worse anomalies in one sol that force safe mode (0 = off)
FPS_STEEP_SLOPE=0.6               # |elevation| at which a stuck wheel reverses and replans at once
```

These allow experiments with different fault-tolerance policies without changing code.

## AEGIS-Style Target Selection

The project models autonomous science targeting inspired by AEGIS-style rover autonomy.

When the assigned objective list is exhausted, the rover (`services/simulation_service/aegis.py`) scores every candidate cell, with each signal normalised to 0–1:

| Signal | Weight |
|---|---|
| Science value | 40 % |
| Unexplored terrain | 30 % |
| Collectable sample | 15 % |
| Elevation (geological interest) | 10 % |
| Distance (slightly favours farther cells) | 5 % |

The best candidate that A* can reach becomes a new rover-generated objective.

## Autonomy Levels

Each rover supports three conceptual autonomy levels.

### `supervised`

The rover proposes a science target and pauses for ground-control approval or rejection.

This provides human-in-the-loop autonomy.

### `semi_autonomous`

The rover may self-direct within already revealed terrain.

This allows local autonomy while limiting action to known areas.

### `fully_autonomous`

The rover may select reachable targets including unexplored/fogged terrain.

This models the strongest onboard autonomy mode.

## AEGIS Events and Control

The system publishes autonomy events such as:

```text
aegis.target_selected    # a semi- or fully autonomous rover picked its own objective
aegis.target_proposed    # a supervised rover is waiting for approval
```

The API supports:

```text
PATCH /api/v1/simulation/rovers/{rover_id}/autonomy
GET   /api/v1/simulation/rovers/{rover_id}/aegis-proposal
POST  /api/v1/simulation/rovers/{rover_id}/aegis-proposal/approve
POST  /api/v1/simulation/rovers/{rover_id}/aegis-proposal/reject
POST  /api/v1/simulation/rovers/{rover_id}/target        # ground-selected target (V6)
```

A ground-selected target is the manual counterpart to an AEGIS proposal: the operator picks a cell in the 3D view and the rover plans and drives there once the uplink delivers the command.

Ground-control autonomy changes and proposal decisions are subject to communication-window gating. Onboard execution itself is not.

## Autonomous Objective Limit

The number of objectives each rover may generate for itself is capped:

```bash
AEGIS_MAX_AUTO_OBJECTIVES=10
```

`0` turns AEGIS off: rovers then stop when their assigned objectives are done.

## Opportunistic Science

Between ground commands a rover may take a short, bounded detour for science it notices on the way, without asking the ground. This mirrors the opportunistic targeting real rovers use to avoid losing a nearby target to the uplink round trip.

After every clean `MOVE` the rover (`services/simulation_service/opportunistic.py`) looks at terrain its sensors have already revealed for:

- a **collectable sample**, or
- a **high-science feature** (`science_value ≥ OPPORTUNISTIC_MIN_SCIENCE`, active geysers excluded).

A candidate is accepted only if:

- every cell of the detour stays within the rover's **deviation budget**: the maximum Chebyshev distance from the remaining route, set per rover (0–5 in the UI, `0` disables; default `OPPORTUNISTIC_DEVIATION_BUDGET`);
- it is not a mission objective and has not already been visited by a detour on this mission;
- the battery covers the detour **and** the rest of the plan while keeping `OPPORTUNISTIC_BATTERY_RESERVE_PCT` in reserve;
- the plan has not already used `OPPORTUNISTIC_MAX_PER_PLAN` detours.

The best candidate (sample bonus + science value − a penalty per extra cell) is spliced into the running plan: drive out, collect the sample (or image and survey the feature), then rejoin the route at the closest upcoming waypoint. The rover never rejoins past the next planned non-`MOVE` step, so sampling at objectives is unaffected, and a detour never triggers another detour.

Each decision is published as `science.opportunistic` and stored as `opportunistic_science` telemetry with the target, the reason, the distance off route, the budget, extra steps, battery cost and the rejoin point. Samples collected this way are flagged `opportunistic` in the sample registry. The plan explanation (`GET /explain/plan/{id}`) lists the deviations and adds them to the Claude context, so Claude can explain why the rover left its route.

The deviation budget is changed from the rover card or with `PATCH /api/v1/simulation/rovers/{id}/deviation-budget`, which is uplink-gated (`set_deviation_budget`). Changes made while the rover is driving are applied to the running plan immediately once delivered.

## Shared Hazard Maps

Each mission keeps one **hazard map** shared by its whole fleet, so terrain that caught one rover is avoided by the next.

### Recording hazards

`services/hazard_service/` subscribes to `anomaly.detected` on the anomaly stream. It never receives a direct call from the simulation. Each terrain-caused anomaly becomes a `HazardMark` at the rover's cell, with a penalty set by type and scaled by severity (×0.75 low … ×1.5 critical):

| Anomaly | Base penalty |
|---|---|
| `wheel_stuck` | 8.0 |
| `path_blocked` | 6.0 |
| `geyser_proximity` | 5.0 |
| `energy_spike`, `sensor_fault`, `unknown` | 0.5 |
| `comm_loss`, `low_battery` | 0 (not caused by the terrain) |

Penalties are in A* cost units: a flat cell costs 1, rocky 2.5 and a crater 3, times the slope factor of the step (up to about ×2 on a steep climb, down to ×0.7 on a descent). A stuck wheel therefore outweighs a short detour over rough ground.

- **Spread to neighbours:** each mark adds its full penalty to its own cell and `HAZARD_SPREAD_FACTOR` of it to the eight neighbours, because soft regolith or a vent's fallout zone rarely ends at a cell boundary.
- **Cap:** the summed penalty per cell is capped at `HAZARD_MAX_PENALTY`.
- **Persistence:** marks are stored in `hazard_marks`, so the map survives replans and restarts.
- **Change notices:** every new mark publishes `hazard.marked`.

### Planning with it

The hazard service owns a single penalty dict per mission and attaches it to every grid of that mission (`Grid.attach_hazards`). A* adds `grid.hazard_at(x, y)` to each step's cost; it is planning cost only, not battery cost. Because every grid shares that same dict, every planner sees a new mark immediately:

- ground plans (A*, RL, multi-agent coordinator, whose cost matrix now prefers rovers that need not cross hazards);
- FPS replans;
- AEGIS targets and ground-selected targets;
- opportunistic detours, which never enter cells at or above `HAZARD_REROUTE_THRESHOLD`.

Each A* plan records `metadata.hazard_avoidance`: how many hazard cells were known, which ones the route steered around compared with the terrain-only route, which low-penalty ones it still crosses, and the extra steps that cost.

### Dynamic replanning

While driving, the rover compares the map's version before each `MOVE`. When it has changed, `services/simulation_service/hazard_reroute.py::find_reroute` looks at the stretch ahead: consecutive `MOVE`s up to the next non-`MOVE` step or uncompleted objective cell.

If a cell in that stretch now carries at least `HAZARD_REROUTE_THRESHOLD` penalty, the rover re-plans the stretch with hazard-aware A* and splices the new path in. The new path must lower total hazard exposure and add no more than `HAZARD_REROUTE_MAX_EXTRA_STEPS`. Objectives and planned sampling are never skipped, because the stretch ends before them.

Each reroute:

- publishes `hazard.rerouted`, stored as `hazard_event` telemetry, with the cells avoided, the rovers whose marks caused it, extra steps and exposure before and after;
- increments `Rover.hazard_reroutes`;
- appears in the plan explanation (`hazard_reroutes`) and in Claude's context.

### Ground control

`GET /api/v1/hazards/mission/{id}` returns the aggregated cells (penalty, mark count, anomaly types, reporting rovers) and the raw marks. `DELETE` clears the map, for example after a terrain change invalidates it.

Clearing is a ground planning action and is not uplink-gated. Set `HAZARD_MAPS=false` to stop recording.

## Dynamic Terrain and Autonomous Replanning

The environment can change while a plan is running.

Examples:

- geyser activation/dormancy;
- ice-fracture propagation;
- night frost increasing movement cost;
- the wind moving plume fallout.

When a terrain change invalidates the current route, the rover can autonomously replan. A fracture, or an edit that adds a crevasse or active vent, on the remaining route always does. With pressure-model geysers an eruption only counts if the vent will still be erupting (within the forecast margin) when the rover reaches it, judged from its position along the route; a vent far ahead has usually gone dormant again by then, and planners already timed the crossing for a dormant spell.

This creates a closed-loop autonomy pattern:

```text
Sense / receive event
        │
        ▼
Evaluate current plan
        │
        ▼
Plan still valid?
   │          │
  yes         no
   │          │
Continue    Replan
```

## Contact Watchdog

The onboard `comm_loss` anomaly is the rover noticing its own link problem. The contact watchdog is the other side: **ground** noticing that a rover has gone quiet (`services/telemetry_service/watchdog.py`).

- **Who it watches:** rovers of active missions that should be transmitting: a plan loop is driving them, or they are left `moving` or `sampling`. Resting, analysing, safe-mode and idle rovers are not expected to talk.
- **When it fires:** when nothing has arrived from such a rover for `WATCHDOG_TIMEOUT_SECONDS` (default 10, about 20 steps). The silence is counted from the later of its last onboard event and the moment it became expected to transmit, so a plan that has just started gets the full timeout.
- **What it does:** publishes `rover.contact_lost` (stored as `state_change` telemetry) and sends a `contact_recovery` command through the uplink gate. On delivery, a rover whose plan loop is still running is left alone; one whose loop died (an unhandled error, or a server restart mid-plan that left it "moving") is reset to idle and resumes its remaining objectives from where it is.
- **Restored:** the next onboard event, or the rover leaving the watched states, publishes `rover.contact_restored`. A recovery command that has not gone out yet is withdrawn.

The rover card, mission header and Fleet view show who is out of contact and since when, and out-of-contact time counts as downtime in the operations metrics. `GET /api/v1/telemetry/contact/{mission_id}` returns the watchdog's view of each rover.

<p align="center">
  <img src="../images/36.MissionContactLost.png" alt="A rover flagged out of contact, with its recovery command queued" width="900">
</p>

## Ground Control vs Onboard Autonomy

Communication windows constrain **ground intervention**, not onboard rover execution.

That distinction is important:

- a rover keeps executing its onboard plan while Earth is out of contact;
- FPS continues protecting the rover;
- autonomous target selection can continue according to the configured autonomy level;
- opportunistic detours stay within the deviation budget the ground last uplinked;
- hazard reroutes happen onboard as soon as any rover's anomaly updates the shared hazard map;
- worn instruments keep working (and faulting) onboard until ground uplinks a recalibration; offline instruments are simply not used;
- ground actions are queued until an uplink window becomes available.

See [Communications](communications.md) for the communication model.
