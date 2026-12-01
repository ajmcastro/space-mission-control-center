# Digital Twin and Environment Simulation

[← Back to README](../README.md)

## Rover Digital Twin

Each simulated rover has an operational state that evolves as commands execute.

Important state includes:

- position, battery and rover state (`idle`, `moving`, `sampling`, `analysing`, `charging`, `stuck`, `comm_lost`, `safe_mode` or `error`);
- path history and mission association;
- autonomy level and the count of AEGIS objectives it generated;
- anomaly streak and safe-mode reason (fault-protection state);
- deviation budget, opportunistic detours and hazard reroutes;
- science instruments (see [Instrument Health](#instrument-health));
- resource budget and sol state (see [Resource Budgets and Sols](#resource-budgets-and-sols)).

The digital twin provides the state on which planning, telemetry, fault protection, visualization, and explainability operate.

## Command Execution

Plans are executed asynchronously, step by step.

Commands are `MOVE`, `COLLECT_SAMPLE`, `TRANSMIT`, `WAIT`, `CHARGE` and `ABORT`. Planners produce `MOVE` and `COLLECT_SAMPLE`; opportunistic feature surveys use `WAIT`.

Execution updates rover state, consumes resources, produces telemetry, and may trigger environment or anomaly behavior.

The simulation step delay is configurable:

```bash
SIM_STEP_DELAY_SECONDS=0.5
```

## Physics-Aware Terrain

The environment is a grid containing per-cell information such as:

- terrain type;
- elevation;
- reveal state;
- vent pressure (geysers) and plume fallout;
- hazard/science information.

Terrain and elevation are generated procedurally, seeded by the environment id. The rover start cell (0, 0) is always flat, and a mission's objective cells are never impassable crevasses (`mission_service/store.py::generate_env`, `keep_passable`); an objective cell that would have been a crevasse is flat ground instead.

The driving rules live in `core/models/physics.py` (pure functions shared by every planner, the battery model and the terrain engine):

- **Directional slope:** a step costs the destination's terrain cost times a slope factor from the elevation *difference* between the two cells. Climbing adds `PHYSICS_UPHILL_COST` per unit of elevation gained; descending removes `PHYSICS_DOWNHILL_RELIEF` per unit lost, never below `PHYSICS_DOWNHILL_FLOOR`. Level ground costs the terrain alone, at any height.
- **Turns:** a change of heading adds `PHYSICS_TURN_COST` (in flat-cell units) per 90°, a reversal twice that, so A* searches over (cell, heading) and plans prefer straight runs. The executor charges the turn from the rover's previous cell.
- **Fallout:** planners add `PHYSICS_FALLOUT_COST` × the cell's fallout; the battery does not pay for it, the camera does (see [Instrument Health](#instrument-health)).

```bash
PHYSICS_UPHILL_COST=1.5
PHYSICS_DOWNHILL_RELIEF=0.5
PHYSICS_DOWNHILL_FLOOR=0.7
PHYSICS_TURN_COST=0.25
PHYSICS_FALLOUT_COST=1.0
PHYSICS_ELEVATION_COST_FACTOR=0.5   # slope stress on wheel-stuck probability
PHYSICS_THERMAL_ANOMALY_SCALE=1.0
```

Slope stress (|elevation|) still raises wheel-stuck probability, and ambient temperature can influence anomaly probabilities. Each plan records what the physics did to its route in `plan.metadata.physics` (turns, climb, descent, fallout steps, vent crossings), shown in the Explain tab and given to Claude.

<p align="center">
  <img src="../images/40.MissionTerrainPhysics.png" alt="Map tab with vent pressure rings, downwind fallout, wind and the next-eruption forecast" width="900">
</p>

## Battery Model

Movement consumes battery according to the rover's move cost × the directional step cost above (terrain × slope + turn), × `TERRAIN_FROST_COST_FACTOR` on flat and ice cells at night.

Representative configuration:

```bash
ROVER_BATTERY_CAPACITY=1000.0
ROVER_MOVE_COST=10.0       # per cell, multiplied by the directional step cost
ROVER_SAMPLE_COST=25.0     # per COLLECT_SAMPLE
SAMPLE_ANALYSIS_COST=40.0  # per onboard analysis
```

Battery state is exposed through telemetry and charts and is also used by safety/autonomy behavior.

## Resource Budgets and Sols

Each rover carries a **resource budget** (`Rover.budget`, persisted as JSON):

- **Sample slots:** the sealed-sample cache capacity (`RESOURCE_SAMPLE_SLOTS`). Collected, analysing and analysed samples each hold a slot; archiving a sample frees it.
- **Drive steps per sol:** `SOL_MAX_STEPS` by default.
- **Battery reserve:** a percentage no activity may dip below, `RESOURCE_BATTERY_RESERVE_PCT` by default.

It also tracks where it is in its working day (`Rover.sol_state`): the current sol, drive steps taken this sol, rests, deferrals and refusals, and the anomalies counted towards the Fault Protection rate limit (see [Autonomy](autonomy.md#anomaly-behavior)).

Before every activity the rover checks the budget (`services/simulation_service/scheduling.py`). That covers plan steps, and also the ground-commanded onboard analyses and recalibrations of a parked rover (`SimulationService.rest_before`):

| Situation | What the rover does |
|---|---|
| The sol's drive-step budget is used up | **Defers**: ends the sol with a rest/charge phase, then drives in the next sol |
| The activity would take the battery below the reserve | **Defers**: rests (an RTG trickle charge of `SOL_RECHARGE`, lasting `SOL_REST_SECONDS`) as many sols as needed, then acts |
| The sample cache is full | **Refuses** the sample (no amount of rest frees a slot), and carries on with the plan |
| The activity costs more than the battery can hold above the reserve | **Refuses** it |

So a rover no longer fails mid-drive for lack of battery, and its battery stays above the reserve, short of the critical low-battery safe-mode threshold. The one exception is an energy-spike anomaly, which drains 10% of capacity at once after the check. Analyses and recalibrations follow the same rule: before V7 they only checked that the battery covered their cost, so a parked rover could be analysed down to almost nothing without entering safe mode.

While resting, the rover is in the `charging` state. The plan loop publishes these events, all stored as `sol_event` telemetry:
- `sol.ended`: the sol number, drive steps, the reason for resting and the battery level;
- `sol.started`: the new sol number and the battery recharged;
- `activity.deferred` and `activity.refused`.

**Sol planning:** every plan made by A*, RL or the multi-agent coordinator carries a forecast in `plan.metadata.sol_plan`, worked out from the rover's current battery, sol and cache:
- the plan's steps grouped into sols, with each sol's drive steps, expected battery use and why it ends;
- the number of rests;
- samples that would be refused;
- the expected end battery.

The plan explanation, Claude's context and the Explain tab show this forecast.

Ground changes the step budget and reserve with `PATCH /api/v1/simulation/rovers/{id}/resource-budget` (uplink-gated, `set_resource_budget`). Changes made while the rover is driving apply to the running plan once delivered.

## Fog of War

The environment can start partially unknown.

```bash
FOG_OF_WAR=true
SENSOR_RANGE=2
```

`SENSOR_RANGE` is the Chebyshev radius revealed around the rover.

Fogged cells hide terrain details, elevation, and samples, while objectives can remain visible as uncharted targets.

Both the 2D and 3D views progressively reveal terrain as rovers explore. The exploration overlay (key `E`) goes one step further and shows, per cell, whether it is only charted or has been traversed, sampled or analysed, with the science-coverage KPI (`GET /api/v1/metrics/missions/{id}/exploration`).

## Dynamic Terrain Events

The simulation contains background terrain behavior.

While rovers drive, they share one live copy of the mission's environment (`services/simulation_service/live_env.py`), so every rover sees the same fog of war and terrain state. Terrain events follow a single mission clock: one tick per `SIM_STEP_DELAY_SECONDS` of driving, however many rovers are active. The clock (`sim_tick`) and the day/night state are saved with the environment and carry over between plans. A terrain change on any rover's tick is checked against every rover's remaining route.

### Editing the terrain

The Map tab's **terrain editor** (`⇧T`) paints cells with a brush: flat, ice, rocky, crater, active or dormant geyser, crevasse, or add / remove a sample. Changes are previewed (uncharted terrain is shown while editing) and applied together with a two-step **Apply** through `PATCH /api/v1/missions/{id}/environment/cells`. It edits the simulated world rather than commanding a rover, so it is not uplink-gated.

- **Allowed:** draft, planned, active and paused missions. Finished missions keep their terrain as part of the record.
- **Kept passable:** the base site, every rover's cell and every objective cell cannot become a crevasse. The whole batch is refused (409, with the reason) if any edit breaks a rule.
- **Effects:** science values and the active-geyser list are recomputed. While rovers are driving, the edit lands in the environment they share: a new crevasse or active vent on a rover's remaining route triggers the same path-blocked replan as a fracture or eruption.
- **Record:** each request is stored as a `terrain.edited` mission event, and checkpoints capture the edited terrain.

<p align="center">
  <img src="../images/39.MissionTerrainEditor.png" alt="Terrain editor with pending changes on the map" width="900">
</p>

### Geyser cycles

Geysers alternate between erupting and dormant. `TERRAIN_GEYSER_MODEL` picks how:

- **`pressure`** (default): every vent builds pressure each tick at its own rate (a fixed spread around `TERRAIN_GEYSER_PRESSURE_RATE`, derived from its position, so vents are out of step), erupts at 1.0, vents for `TERRAIN_GEYSER_ERUPTION_TICKS` and goes dormant at 0. The cycle is deterministic, so each vent's next change is **forecast** (`Environment.geyser_forecast`: next change tick, ticks and seconds until it, the next eruption). Planners price a vent as erupting if a rover would reach it during an eruption or within `TERRAIN_GEYSER_FORECAST_MARGIN` ticks of one (the step count along the route stands in for ticks), and a driving rover only treats an eruption on its route as a block if the vent will still be erupting when it gets there.
- **`random`**: every `TERRAIN_GEYSER_CYCLE_TICKS` each vent flips with `TERRAIN_GEYSER_FLIP_PROB`, as before V7. No forecasts; every eruption on a route blocks it.

```bash
TERRAIN_GEYSER_MODEL=pressure
TERRAIN_GEYSER_PRESSURE_RATE=0.05
TERRAIN_GEYSER_ERUPTION_TICKS=6
TERRAIN_GEYSER_FORECAST_MARGIN=2
TERRAIN_GEYSER_CYCLE_TICKS=15     # random model
TERRAIN_GEYSER_FLIP_PROB=0.35     # random model
```

Geyser state affects hazards, fallout and science value. The 2D map draws a pressure ring around each dormant vent that fills towards its next eruption; the hover card and the Map tab's **Next eruption** stat give the forecast. The terrain editor restarts a vent's cycle: an active vent starts at full pressure, a dormant one empty.

### Wind and plume fallout

A mission-wide wind (`Environment.wind`: direction the wind blows toward, 0° = +x, 90° = +y; speed 0–1; stored in the `environments.wind` column) drifts by up to `TERRAIN_WIND_DRIFT_DEG` every `TERRAIN_WIND_DRIFT_TICKS` (a `terrain.wind_changed` event). Each erupting vent drops **fallout** (`Cell.fallout`, 0–1) on the cells downwind of it, up to `TERRAIN_FALLOUT_RANGE` × speed cells away, fading with distance and half as much either side of the plume axis. Fallout is recomputed whenever the wind or a vent changes.

Under fallout a drive step can raise a `geyser_proximity` anomaly (`TERRAIN_FALLOUT_HAZARD_PROB` × fallout) and wears the camera faster (× 1 + `TERRAIN_FALLOUT_CAMERA_WEAR` × fallout); planners steer around it. The 2D map dots fallout cells, the Map tab shows the wind, and in 3D the plumes lean and drift with it.

```bash
TERRAIN_WIND_DRIFT_TICKS=20
TERRAIN_WIND_DRIFT_DEG=45
TERRAIN_FALLOUT_RANGE=3
TERRAIN_FALLOUT_HAZARD_PROB=0.08
TERRAIN_FALLOUT_CAMERA_WEAR=4.0
```

Environments saved before V7 get their seeded wind and vent phases the first time they are read.

<p align="center">
  <img src="../images/41.Mission3DWindPlumes.png" alt="3D view with plumes leaning downwind and the wind in the scene HUD" width="900">
</p>

### Ice fractures

Crevasses can spread into neighboring flat/ice cells.

```bash
TERRAIN_FRACTURE_PROB_PER_TICK=0.004
```

If a fracture blocks a planned route, the rover may need to replan.

### Frost / day-night cycle

A simulated day/night cycle changes movement cost.

```bash
TERRAIN_FROST_PERIOD_TICKS=20
TERRAIN_FROST_COST_FACTOR=1.4
```

During night frost, flat/ice movement can become more expensive.

## Science Value

Cells can carry a science score based on geological/contextual signals.

Implemented factors include:

- geyser proximity;
- ice/water-interface relevance;
- crater proximity.

The score is clamped to `[0, 10]` and can be recomputed as the environment changes.

The frontend can display a science heatmap and the planner can use science return when coordinating rover objectives.

## Anomaly Injection

The `AnomalyEngine` injects probabilistic failures during execution.

Some probabilities are physics-informed. For example:

- slope/elevation can affect wheel-stuck likelihood;
- extreme temperature can influence energy anomalies;
- active geyser proximity, and plume fallout downwind of an erupting vent, can create hazards;
- a degraded science instrument can raise a `sensor_fault` when it is used (see below).

Fault recovery is handled separately by the Fault Protection System.

## Instrument Health

Every rover carries three science instruments (`Rover.instruments`, persisted as JSON on the rover row): a **camera**, a **drill** and a **spectrometer**. Each has a health percentage, a recoverable ceiling, use and fault counts, and a recalibration count. The rules live in `services/simulation_service/instruments.py` (pure functions); the executor, the anomaly engine and the sample service apply them.

### Wear

Wear is in health %, scaled by `INSTRUMENT_WEAR_SCALE`:

| Source | Camera | Drill | Spectrometer |
|---|---|---|---|
| Drive step (`MOVE`) | 0.15 × (1 + `TERRAIN_FALLOUT_CAMERA_WEAR` × fallout) | | |
| Sample bore (`COLLECT_SAMPLE`) | | 4.0 × terrain factor (ice 0.8, flat 1.0, geyser 1.2, crater 1.4, rocky 1.5) | |
| Feature survey (opportunistic `WAIT`) | 1.0 | | 0.8 |
| Onboard sample analysis | | | 3.0 |
| `geyser_proximity` anomaly (plume fallout) | 6.0 | | 2.0 |
| `energy_spike` anomaly (electronics stress) | 1.5 | | 3.0 |
| `sensor_fault` raised by the instrument | +5.0 to that instrument | | |

### Status and effects

- **Nominal:** health is at least `INSTRUMENT_DEGRADED_THRESHOLD`; no faults.
- **Degraded:** health is below the degraded threshold.
  - Each use can raise a `sensor_fault`. The chance rises linearly from 0 at the threshold towards `INSTRUMENT_FAULT_PROB_MAX` at 0 %.
  - A fault names the instrument (`Anomaly.instrument`), wears it a further 5 %, and is handled by FPS as `CONTINUE`.
  - Analyses run on a degraded spectrometer, or one that faults during the run, are marked `provisional` and record the spectrometer's health.
- **Offline:** health is at or below `INSTRUMENT_CRITICAL_THRESHOLD`. The instrument is not used, so it raises no faults:
  - an offline drill cannot collect samples (the command fails);
  - an offline spectrometer refuses analyses (`409`);
  - opportunistic detours skip samples when the drill is offline, and skip feature surveys when the camera or spectrometer is offline.

Crossing into degraded or offline publishes `instrument.status_changed`, stored as `instrument_event` telemetry.

### Maintenance

Ground recalibrates one instrument at a time:

- **Command:** `POST /api/v1/simulation/rovers/{id}/instruments/{kind}/maintain`, which goes through the uplink gate as `instrument_maintenance`. The rover must be parked and not disabled.
- **Cost:** it draws `INSTRUMENT_MAINTENANCE_COST` battery; if that would take the battery below the reserve, the rover rests first.
- **Effect:** it restores `INSTRUMENT_MAINTENANCE_RESTORE` health, but never above the instrument's ceiling. The ceiling then drops by `INSTRUMENT_CEILING_LOSS`, with a floor at the degraded threshold, so instruments age over a mission.
- **Event:** it publishes `instrument.maintained`.

`GET /api/v1/simulation/rovers/{id}/instruments` returns the instruments with the sensor-fault chance per use, the uses left before each degrades, the thresholds and rule-based recommendations:

| Priority | When |
|---|---|
| High | The instrument is offline |
| Medium | The instrument is degraded |
| Low | It will degrade within about 4 uses, or its ceiling has fallen to 80 % or less |

The Claude subject `instruments` (`GET /api/v1/explain/llm/instruments/{rover_id}`) turns the same data, the recent sensor faults and the remaining objectives into a maintenance brief.

See [Autonomy](autonomy.md).

## Telemetry

Each executed command emits one telemetry event, typed by command:

| Command | Telemetry type |
|---|---|
| `MOVE` | `position` |
| `COLLECT_SAMPLE` | `sample_collected` |
| `CHARGE`, `ABORT` | `state_change` |
| `WAIT` | `heartbeat` |
| `TRANSMIT` | `command_ack` |

The event persistence listener also records important non-command events, each stored as a telemetry type:

| Telemetry type | Covers |
|---|---|
| `anomaly_detected` | Anomalies |
| `mission_event` | FPS decisions, replans, terrain changes (eruptions, dormancy, fractures, frost, `terrain.wind_changed`, edits), mission lifecycle, plan execution starts, checkpoints and branches, and any other bus event without a type of its own (uplinks queued and delivered, AEGIS proposals and selections) |
| `state_change` | Safe-mode entry and exit, ground recoveries (`rover.state_changed`), and contact lost / restored (`rover.contact_lost`, `rover.contact_restored`) |
| `science_event` | Sample analysis start, results and archiving |
| `opportunistic_science` | Onboard detours |
| `hazard_event` | Hazard-map marks, reroutes and clears |
| `instrument_event` | Instrument status changes and recalibrations |
| `sol_event` | Sol ends and starts, deferred and refused activities |

The frontend provides:

- live telemetry;
- rover/type filters;
- paginated event history;
- battery charts;
- anomaly history;
- timeline playback with sol lanes, detour markers and checkpoint flags.

## Timeline Playback

Past telemetry can be replayed step by step with:

- play/pause;
- scrubber;
- speed control;
- communication-window bands, sol lanes, detour markers and checkpoint flags.

The 3D tab replays the same frames (`lib/replay.ts`) with the rovers driving their recorded routes. Checkpoints and what-if branches are described in [Mission Planning → Mission Replay and What-If Analysis](mission-planning.md#mission-replay-and-what-if-analysis).

This allows post-mission analysis to use the same event history that supported live mission operations.
