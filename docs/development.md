# Development Guide

[← Back to README](../README.md)

## Prerequisites

| Tool | Version |
|---|---|
| Python | >= 3.12 |
| uv | >= 0.5 |
| Node.js | >= 20 |
| Docker + Compose | Optional |

Verify the environment:

```bash
make env-check
```

## Install

```bash
make install
```

This runs the backend `uv` installation and frontend `npm` installation and creates `backend/.env` from the example when needed.

## Run Locally

```bash
make dev
```

Or:

```bash
make dev-backend
make dev-frontend
```

Default endpoints:

```text
Frontend: http://localhost:5173
Backend:  http://localhost:8000
Swagger:  http://localhost:8000/docs
```

## Make Targets

| Target | Description |
|---|---|
| `make help` | Show all targets |
| `make env-check` | Verify required tools |
| `make install` | Install backend and frontend dependencies |
| `make dev` | Start backend and frontend |
| `make dev-backend` | FastAPI with hot reload |
| `make dev-frontend` | Vite dev server |
| `make test` | Run backend tests |
| `make test-verbose` | Run tests with full output |
| `make test-unit` | Unit tests (A\*, simulation, AEGIS, comm windows, samples, opportunistic science, hazard maps, instrument health, operations metrics, scheduling, fleet view, replay) |
| `make test-api` | API integration tests |
| `make lint` | Run Ruff |
| `make build` | Build frontend |
| `make docker-up` | Start Docker stack in foreground |
| `make docker-up-d` | Start Docker stack detached |
| `make docker-down` | Stop containers |
| `make docker-down-v` | Stop and delete volumes |
| `make docker-logs` | Tail container logs |
| `make docker-rebuild` | Rebuild and restart |
| `make openapi-dump` | Dump OpenAPI spec |
| `make add-backend-dep PKG=x` | Add backend package through uv |
| `make migrate` | Apply migrations |
| `make migrate-create MSG="..."` | Generate migration |
| `make migrate-rollback` | Roll back one migration |
| `make migrate-history` | Show migration history |
| `make clean` | Remove build artifacts |
| `make clean-all` | Also remove virtual environment and node_modules |

`make help` is the authoritative complete command reference.

## Docker Stack

```bash
make docker-up-d
```

The Docker Compose stack contains:

- frontend;
- FastAPI backend;
- PostgreSQL;
- Redis.

Useful operations:

```bash
make docker-logs
make docker-down
make docker-down-v
make docker-rebuild
```

## Testing

```bash
make test
make test-verbose
make test-unit
make test-api
```

Direct pytest execution:

```bash
cd backend
uv run pytest -v
```

Tests use a throwaway SQLite file created by `tests/conftest.py` and removed at the end of the session; your development database is never touched. Each test runs the FastAPI lifespan on its own event loop, so background tasks must be cancelled and awaited on shutdown (see `lifespan` in `main.py`); a task left pending at loop teardown makes the run hang.

Lint:

```bash
make lint
```

## Configuration

Settings are environment-driven through `backend/core/config.py`.

### Core infrastructure

```bash
DATABASE_URL=...
REDIS_URL=redis://localhost:6379/0
USE_REDIS=false
DEBUG=false
```

### Simulation

```bash
SIM_STEP_DELAY_SECONDS=0.5
COMM_DELAY_SECONDS=2.5
ROVER_BATTERY_CAPACITY=1000.0
ROVER_MOVE_COST=10.0
PHYSICS_ELEVATION_COST_FACTOR=0.5
PHYSICS_THERMAL_ANOMALY_SCALE=1.0
```

### RL planner

```bash
RL_EPISODE_BUDGET=500
RL_WEIGHT_TARGET=2.0
RL_WEIGHT_TERRAIN=1.0
RL_WEIGHT_GEYSER=3.0
```

### Fog of war and autonomy

```bash
FOG_OF_WAR=true
SENSOR_RANGE=2
FPS_WHEEL_STUCK_RETRY_LIMIT=2
FPS_COMM_LOSS_RETRY_LIMIT=2
FPS_SAFE_MODE_BATTERY_PCT=10.0
AEGIS_MAX_AUTO_OBJECTIVES=10
```

### Dynamic terrain

```bash
TERRAIN_GEYSER_CYCLE_TICKS=15
TERRAIN_GEYSER_FLIP_PROB=0.35
TERRAIN_FRACTURE_PROB_PER_TICK=0.004
TERRAIN_FROST_PERIOD_TICKS=20
TERRAIN_FROST_COST_FACTOR=1.4
```

### Communications

```bash
COMM_SLOT_SECONDS=60
COMM_WINDOW_DURATION_SECONDS=15
```

### Sample chain of custody

```bash
SAMPLE_ANALYSIS_COST=40       # battery units drawn by one onboard analysis
SAMPLE_ANALYSIS_SECONDS=4     # instrument run time before results are available
```

### Opportunistic science

```bash
OPPORTUNISTIC_DEVIATION_BUDGET=3       # default per-rover budget: max cells off the route (0 = off)
OPPORTUNISTIC_MIN_SCIENCE=6.0          # science value a feature needs to justify a detour
OPPORTUNISTIC_MAX_PER_PLAN=3           # detours allowed per plan execution
OPPORTUNISTIC_BATTERY_RESERVE_PCT=25   # battery % kept after the detour and the rest of the plan
```

### Shared hazard maps

```bash
HAZARD_MAPS=true                       # record terrain-caused anomalies on a shared per-mission hazard map
HAZARD_SPREAD_FACTOR=0.25              # share of a mark's penalty applied to its 8 neighbouring cells
HAZARD_MAX_PENALTY=20                  # cap on the summed planning penalty at one cell
HAZARD_REROUTE_THRESHOLD=3             # penalty ahead on its route that makes a driving rover reroute
HAZARD_REROUTE_MAX_EXTRA_STEPS=6       # longest detour a hazard reroute may add
```

### Instrument health

```bash
INSTRUMENT_WEAR_SCALE=1.0              # multiplier on all instrument wear (use and anomalies)
INSTRUMENT_DEGRADED_THRESHOLD=60       # health % below which an instrument may raise sensor faults
INSTRUMENT_CRITICAL_THRESHOLD=25       # health % at or below which it is offline until recalibrated
INSTRUMENT_FAULT_PROB_MAX=0.35         # sensor-fault chance per use as health approaches 0 %
INSTRUMENT_MAINTENANCE_COST=30         # battery drawn by one recalibration
INSTRUMENT_MAINTENANCE_RESTORE=35      # health % a recalibration restores (up to the ceiling)
INSTRUMENT_CEILING_LOSS=5              # recoverable ceiling lost per recalibration
```

### Resource-aware scheduling

```bash
SOL_MAX_STEPS=20                       # default drive steps per sol before a rest/charge phase
SOL_REST_SECONDS=3                     # wall-clock length of a simulated rest phase
SOL_RECHARGE=250                       # battery units an RTG rest phase restores
RESOURCE_BATTERY_RESERVE_PCT=20        # default battery % no activity may dip below
RESOURCE_SAMPLE_SLOTS=6                # sealed-sample cache capacity per rover
```

### Claude

```bash
ANTHROPIC_API_KEY=...
CLAUDE_MODEL=claude-sonnet-4-6
CLAUDE_MAX_TOKENS=4096
```

If the API key is absent, the explainability integration falls back gracefully rather than preventing mission execution.

## Database Migrations

```bash
make migrate
make migrate-create MSG="add user preferences table"
make migrate-rollback
make migrate-history
```

Local development uses SQLite by default; PostgreSQL is selected with `DATABASE_URL`.

## Redis Event Bus

Enable Redis Streams without code changes:

```bash
USE_REDIS=true
REDIS_URL=redis://localhost:6379/0
```

If Redis is unreachable, the application falls back to `InMemoryEventBus`.

## Adding a Planner

1. Create `backend/services/planning_service/my_planner.py` and implement `PlannerInterface`:

```python
from .schemas import PlanRequest
from core.models.plan import Plan
from core.models.environment import Grid

class MyPlanner:
    async def plan(self, request: PlanRequest, grid: Grid, objectives: list) -> Plan:
        # Your planning logic here
        ...
```

2. Add a value to `PlannerType` in `core/models/plan.py` (e.g. `MY_PLANNER = "my_planner"`).
3. Instantiate and dispatch in `PlanningService.__init__` / `create_plan` in `planning_service/service.py`.
4. The existing A* and RL planners (`astar.py`, `rl_planner.py`) are good reference implementations.

## Adding an Anomaly Type

1. Add to `AnomalyType` in `core/models/anomaly.py`
2. Add detection logic in `simulation_service/anomaly_engine.py`
3. Add FPS behavior when needed.
4. Add impact/recommendation text in `explainability_service/service.py`
5. Add tests.
6. Update documentation.

## Claude Integration

Claude is already wired in `explainability_service/service.py`. To activate it:

```bash
# backend/.env
ANTHROPIC_API_KEY=sk-ant-...
CLAUDE_MODEL=claude-sonnet-4-6   # default
```

The `GET /api/v1/explain/llm/{subject}/{id}` endpoint streams a Server-Sent Events response. In the UI, click **Analyze plan** in the Explain tab. If the key is absent, the endpoint returns a plain-text fallback message — no errors or crashes.

The streamed response is rendered as Markdown using `react-markdown` styled by the `.prose` class in `styles/globals.css` (see `pages/mission/tabs/ExplainTab.tsx`).

`_build_llm_context()` in `explainability_service/service.py` builds the user message sent to Claude. It now includes: mission name and planner type; objectives list with type, target, priority, and completion status; command-type breakdown (e.g. `move×47, collect_sample×3`); the full step sequence capped at 120 entries (MOVE runs compressed to `... N MOVE step(s) ...`, non-MOVE steps shown with target coordinates, battery cost, and rationale); and environment data (grid size, geyser count, temperature, night-cycle status). Extend it here to feed Claude additional context.

The LLM context contains structured mission information such as:

- mission and planner;
- objectives and completion state;
- command-type breakdown;
- compressed plan-step sequence;
- battery cost and rationale;
- environment information.

The LLM is an explanation layer rather than the source of operational state.

## Roadmap

### V1 (complete)
- [x] Mission CRUD + environment generation
- [x] A* pathfinding with terrain costs
- [x] Rover digital twin (battery, position, path history)
- [x] Sequential command execution with comm delay
- [x] Anomaly injection and basic recovery
- [x] REST API with OpenAPI docs
- [x] WebSocket telemetry streaming
- [x] Explainability API
- [x] React UI: Dashboard, Planner, Mission View, SVG Grid Map
- [x] Light/dark theme switch with localStorage persistence
- [x] Auto-generate objectives in Mission Planner (quadrant-spread waypoints)
- [x] Map hover tooltips (terrain, rover state, battery, path/objective tags)
- [x] Anomaly resolution workflow (Dismiss button → PATCH endpoint)
- [x] Telemetry WebSocket push wired via event bus listener
- [x] Plan step expansion (Show all / Show fewer toggle)
- [x] 24 unit + integration tests

### V2 (complete)
- [x] SQLAlchemy async persistence (SQLite dev / PostgreSQL prod via `DATABASE_URL`)
- [x] Repository pattern — `core/db_models/` ORM tables + `core/repositories/` data access layer
- [x] Alembic migrations (`make migrate`, `make migrate-create`)
- [x] Redis Streams event bus — set `USE_REDIS=true` to activate `RedisStreamBus` (auto-falls back to in-memory)
- [x] Telemetry charts — battery % over time per rover (Charts tab in Mission View, powered by Recharts)
- [x] Multi-rover coordination — spawn up to 4 rovers per mission, each with an independent A* plan running concurrently
- [x] Mission inline edit (name, description) and cascade delete from Mission View
- [x] Anomaly recovery side-effects — dismiss comm_loss restores rover to IDLE; dismiss low_battery recharges to 100%
- [x] Plan resume from rover's current position after comm loss / low battery recovery
- [x] Timeline playback (step-by-step replay of past telemetry with scrubber, play/pause, and speed control)

### V3 (complete)
- [x] Reinforcement Learning planner — greedy value-function policy; select A* or RL per-rover in the UI; hot-swap ready for trained weights
- [x] Multi-agent planning — "Coordinate All Rovers" distributes objectives across rovers via greedy distance assignment, generates independent A* plans per rover
- [x] Claude API integration — streaming SSE explanation in the Explain tab; set `ANTHROPIC_API_KEY` to activate; falls back gracefully if unset; response rendered as Markdown (headings, lists, bold, code, blockquotes) via `react-markdown`
- [x] Physics-based terrain — elevation map (multi-octave noise), slope-adjusted movement cost, temperature-aware anomaly probability
- [x] 3D visualization — React Three Fiber terrain canvas, per-cell meshes with elevation extrusion, location-pin rover markers with bob animation and shadow ring, hover tooltips (lazy-loaded in "3D" tab)
- [x] Anomalies tab — full anomaly history with sort (newest / oldest / severity) and filter (status / type / severity) controls; sidebar shows only active anomalies newest-first with direct dismiss actions; Anomalies tab button shows live badge count

### V4 (complete)
- [x] **Fog of War / terrain discovery** — cells start unknown until a rover enters sensor range (Chebyshev radius, default 2); map fills in progressively in both 2D and 3D views; fogged cells hide terrain type, elevation, and samples; objectives remain visible as uncharted markers; set `FOG_OF_WAR=false` to disable
- [x] **Fault Protection System** — tiered autonomous fault response per anomaly type (retry → reverse → replan → safe mode); `FaultProtectionEngine` runs after every anomaly in the execution loop; rover enters `safe_mode` state on critical faults, exits when ground control resolves the anomaly; configurable retry/replan thresholds via env vars
- [x] **Dynamic terrain events** — geyser eruption cycles (active ↔ dormant per configurable probability); ice fracture propagation (crevasse spreads to adjacent flat/ice cells); surface frost (day/night cycle multiplies flat/ice movement costs); all changes published on event bus; FPS auto-replans when fracture/eruption blocks planned path; 2D and 3D maps reflect live terrain state; frost/night status shown in map status bar
- [x] **Telemetry enrichment** — executor emits the correct `TelemetryType` per command (POSITION / SAMPLE_COLLECTED / STATE_CHANGE / HEARTBEAT / COMMAND_ACK); `_event_persist_listener` in `main.py` persists anomaly, FPS, terrain, and mission-lifecycle bus events to the DB so all event types appear in the Telemetry tab; `InMemoryEventBus` upgraded to broadcast pub-sub (each subscriber gets its own queue, multiple concurrent listeners no longer steal events from each other); Telemetry tab updated with rover/type filters, 50-row pagination, up to 2 000 events, and colour-coded event-type badges
- [x] **Explain tab improvements** — `_build_llm_context()` now sends Claude the full step sequence (MOVE runs compressed, non-MOVE steps shown with target, battery cost, and rationale), the objectives list with completion status, command-type breakdown, and night-cycle state; system prompt updated to request bullet-point analysis; Explain tab UI gains a command-type filter dropdown, 30-step pagination with « ‹ / › » controls, battery cost column, and visual highlighting for non-MOVE steps
- [x] **Objective completion bug fix** — terrain-replan block in `_run_plan_loop` was missing a `continue` statement, causing `idx += 1` to run after resetting `idx = 0`, which skipped the first (sometimes only) step of the new plan; added `continue` to match the FPS-anomaly replan path; also added a final post-loop objective check as a safety net so the rover's ending position is always compared against remaining objectives before the mission-completion test runs
- [x] **Science Value Map + coverage optimiser** — per-cell science scores computed from geyser proximity (up to 5.0, Chebyshev-distance decay), ice-water interface bonus (ICE cells adjacent to geysers +3.0), and crater proximity (+2.0 at the crater, +0.75 in the ejecta ring), clamped to [0, 10]; scores are recomputed whenever geyser eruption/dormancy events fire; multi-agent coordinator gains an `optimize_science` mode that assigns objectives to maximise science ROI (science_value / battery_cost) rather than minimising travel; 2D map gains a "Science overlay" toggle rendering a teal→lime→amber heatmap; cell hover tooltips show the science score; `GET /api/v1/planning/environments/{id}/science-heatmap` exposes scores for external consumers; "Maximize science" checkbox in the rover control panel switches the coordinator into science-ROI mode
- [x] **AEGIS-style autonomous target selection** — when the assigned objective list is exhausted, rovers autonomously score every reachable cell (science value, unexplored bonus, sample presence, elevation gradient, distance) and self-generate the best target; three per-rover autonomy levels: `supervised` (propose target, pause for ground-control approval/rejection via UI), `semi_autonomous` (self-direct within already-revealed terrain), `fully_autonomous` (explore any reachable cell including uncharted fog); `AEGIS_MAX_AUTO_OBJECTIVES` env var caps the number of self-generated objectives per run; `PATCH /api/v1/simulation/rovers/{id}/autonomy` sets level; `GET /api/v1/simulation/rovers/{id}/aegis-proposal` + approve/reject endpoints for supervised workflow; `AEGIS_TARGET_SELECTED` and `AEGIS_TARGET_PROPOSED` events published on the mission stream; rover panel shows autonomy selector buttons and inline proposal approval card
- [x] **Communication windows** — configurable uplink windows (`COMM_SLOT_SECONDS` apart, `COMM_WINDOW_DURATION_SECONDS` long); ground-control interventions (anomaly resolution, autonomy level changes, AEGIS proposal approve/reject) are gated by the window and held in an in-memory uplink queue when closed, delivered automatically by a background flusher once the next window opens; the onboard plan execution loop itself is never gated — rovers keep executing their current plan autonomously regardless of window state; `GET /api/v1/comm/status` and `GET /api/v1/comm/{mission_id}/queue` expose the schedule and pending queue; Timeline tab renders comm window bands beneath the scrubber and an open/closed indicator for the current replay position; rover panel and mission header show a live "queued" notice / uplink badge

### V6 — UI/UX and 3D overhaul (complete)

Delivered in stages, each reviewed before the next starts.

- [x] **Stage 1: design system and layout** — dark/light/system themes built from shared CSS design tokens with readable contrast in both modes; design-system primitives (`components/ui/`); operations-console shell with navigation rail and live status bar (uplink countdown, DSN link, UTC clock); full-height mission workspace with URL-addressable tabs and a resizable, collapsible side panel; `MissionView` split into `pages/mission/` (header, side panel, one file per tab); command palette (⌘K) with page-contributed commands; keyboard shortcuts with a `?` help overlay; toast notifications for anomalies, safe mode, objectives, mission completion and queued uplinks; hill-shaded, width-fitting 2D map with per-rover route lines, tracks and animated geyser eruptions; clickable target grid in the Mission Planner; Lucide icons and self-hosted Inter / JetBrains Mono fonts; screenshots in both themes
- [x] **Stage 2: 3D terrain and atmosphere** — continuous heightfield terrain (`components/three/heightfield.ts`) with crevasse trenches, crater bowls, vent mounds and rubble, blended frost-aware surface colours and a tileable bump texture; surrounding landscape beyond the operating area; black airless sky with stars, procedural Saturn and rings on the horizon (full phase and Saturnshine at local night); low Sun with soft shadows and eased day/night transitions; GPU particle plumes over active and dormant geysers; shader-driven drifting fog of war over uncharted cells; draped animated route ribbons, tracks, science heatmap, objective beacons and sample crystals; Overview / Top / Horizon camera presets, layer toggles and 3D hover details
- [x] **Stage 3: 3D rover and camera modes** — procedural six-wheel rocker-bogie rover (`components/three/Rover3D.tsx`) with warm electronics box, RTG, mast camera, high-gain antenna and robotic arm, animated from telemetry (driving, steering, terrain pitch/roll, wheel spin, arm deployment while sampling, antenna tracking Saturn during uplink windows, state beacon, safe-mode ring, night headlight); wheel-rut ribbons; chase camera and mast camera with HUD; **Send to target** from the 3D view through a new uplink-gated `POST /api/v1/simulation/rovers/{id}/target` (`UplinkKind.GROUND_TARGET`, validated with `409` reasons, recorded as a mission objective); floating 3D anomaly markers with inspect/resolve; 3D replay sharing `lib/replay.ts` with the Timeline tab; Low / Medium / High quality presets with FPS readout, High by default on Apple Silicon
- [x] **Stage 4: V5 features in 3D** — the V5 operations features in the 3D scene:
  - **Sols and rest phases:** a rover in the `charging` rest phase stows its mast and arm, dims its lights and shows a slow RTG glow pulse. A HUD chip on the selected rover shows the sol, drive steps used this sol against its budget, the battery reserve and the sample cache. The 3D replay scrubber gets the Timeline's sol lanes and rest notches.
  - **Instrument health on the rover model:** the camera head, drill turret and spectrometer housing carry status lights (nominal / degraded / offline) driven by `Rover.instruments`. A sensor fault plays a short spark burst on the faulting part. The mast-camera HUD shows image noise when the camera is degraded and a "camera offline" card when it is offline. The hover card lists instrument health.
  - **Live detours and hazard reroutes:** when an `opportunistic_science` or `hazard.rerouted` event arrives (polled telemetry), the scene draws the detour leg to the target as a violet ribbon with a pulsing target marker, or the reroute as an orange ribbon with the avoided cells crossed out. These fade after a few seconds. The 3D replay shows the same markers at the matching frames.
  - **Checkpoints and what-if in 3D:** checkpoint flags on the 3D replay scrubber. A "Branch from here" action opens the What-if panel on the Timeline tab with that checkpoint selected (`?tab=timeline&checkpoint=<id>`). For a branch mission, an optional "Original tracks" layer draws the source mission's rover tracks as translucent ribbons, so the two outcomes can be compared on the terrain.
  - **Delivered as:** `Rover3D` (rest-phase pose and RTG glow, `StatusLight`s, `Sparks` driven by a `lastFault` prop for sensor faults under 15 s old), `RoverHud` and the replay bar in `TerrainScene` (reusing `SolLanes` / `CheckpointMarkers` from `TimelinePlayer`), `DecisionMarks` and `GhostTracks` in `Overlays.tsx`, mast-cam static and offline card. Live decisions come from `GET /telemetry/events/{id}?types=opportunistic_science,hazard_event` (the newest matching events, returned oldest first). Also fixed: collecting a sample now returns the rover to idle (a plan ending on a sample left it 'sampling' and refusing new commands), and layer chips go icon-only in narrow scenes.
  - **Constraints:** everything goes through `TerrainField` (`heightAt`, `cellToWorld`) and the existing layer toggles, respects the Low / Medium / High quality presets (instanced meshes, no extra shadow casters on Low), uses no GLSL reserved words, and is verified in both themes with re-captured 3D screenshots.


### V5 (complete)

All eight Features Backlog items planned for V5 are implemented, in this priority order. See the Features Backlog section below for full descriptions and the V5 Priority Summary table for rationale.

- [x] **Sample Chain of Custody** (#8) — `Sample` registered by the executor on every `COLLECT_SAMPLE` (catalogue code, rover, site, terrain, elevation, cell science value, nearest-vent distance, sim tick, day/night); lifecycle `collected → analysing → analysed → archived` with an append-only custody log; `sample_service` with uplink-gated onboard analysis (`UplinkKind.ANALYSE_SAMPLE`, waits for the rover to park, holds it from new plans, one run per rover, `SAMPLE_ANALYSIS_COST` battery, `SAMPLE_ANALYSIS_SECONDS`), deterministic vent-driven chemistry (salts, silica, H₂, organics, phosphate, pH) with a 0–10 significance score and habitability flags, and ground-side archiving; `samples` table (Alembic `c3d9e1f2a4b5`); `SAMPLE_ANALYSIS_STARTED` / `SAMPLE_ANALYSED` / `SAMPLE_ARCHIVED` events persisted as `science_event` telemetry; rover state `analysing`; **Samples** tab (registry table with filters and sort, lifecycle stepper, composition meters, custody timeline, `J`/`K`/`A`/`I` shortcuts, palette commands including *Analyse all collected samples*) and a Claude **Science brief** (`GET /explain/llm/samples/{mission_id}`). Also fixed: a collected cell's `has_sample` flag is now persisted immediately so a cell cannot be sampled twice
- [x] **Opportunistic Science** (#4) — per-rover `deviation_budget` (0–5, uplink-gated `PATCH /simulation/rovers/{id}/deviation-budget`, `UplinkKind.SET_DEVIATION_BUDGET`); after every clean MOVE `opportunistic.py::find_opportunity` scans revealed cells for a sample or a high-science feature within the budget, checks the battery reserve against the rest of the plan and splices a drive-out / collect-or-survey / rejoin detour into the running plan (never past the next non-MOVE step, capped per plan, one visit per cell per mission); `science.opportunistic` event stored as `opportunistic_science` telemetry; `Rover.opportunistic_detours`, `Sample.opportunistic` (Alembic `d4e7a1b2c3f6`); deviations in `GET /explain/plan/{id}` and the Claude context; UI: budget selector and detour count on the rover card, toast on each detour, Timeline detour markers with a callout and map highlight, Explain-tab deviation list, opportunistic marker in the sample registry. Also fixed: ground changes to a rover that is executing a plan (autonomy level, deviation budget) are applied to the running loop's rover object instead of being overwritten by its next save
- [x] **Dynamic Replanning with Shared Hazard Maps** (#5) — `services/hazard_service/` subscribes to `anomaly.detected` (deduplicated by anomaly id) and turns each terrain-caused anomaly into a `HazardMark` (penalty by type × severity, spread to the 8 neighbours, capped per cell) stored in `hazard_marks` (Alembic `e5f8b2c3d4a7`, which also persists `plans.metadata` and adds `rovers.hazard_reroutes`); one penalty dict per mission is attached to every `Grid` (`attach_hazards` / `hazard_at`) so A*, RL, the multi-agent cost matrix, FPS replans, AEGIS/ground targets and opportunistic detours all plan with it; A* plans record `metadata.hazard_avoidance` against the terrain-only route; driving rovers re-check the stretch ahead whenever the map's version changes and splice a hazard-aware reroute (`hazard_reroute.py::find_reroute`, threshold + max extra steps, never past an objective or non-MOVE step), published as `hazard.rerouted` and stored as `hazard_event` telemetry naming the source rovers; `GET`/`DELETE /api/v1/hazards/mission/{id}`; explain plan exposes `hazard_avoidance` and `hazard_reroutes` and adds both to the Claude context; UI: 2D hazard overlay with hover details (`Z`), 3D hazard layer with warning pylons, Known-hazards stat and two-step clear on the Map tab, reroute badge on the rover card, toasts for new hazards and reroutes, Explain-tab hazard section
- [x] **Instrument Health Dashboard** (#9) — `core/models/instrument.py` (`Instrument` camera / drill / spectrometer with health, ceiling, uses, faults, recalibrations; status nominal / degraded / offline from `INSTRUMENT_*_THRESHOLD`), persisted as `rovers.instruments` JSON plus `anomalies.instrument` (Alembic `f6a9c3d4e5b8`); `services/simulation_service/instruments.py` (pure wear tables per command, terrain and anomaly, `fault_probability`, `maintain`, `recommend`); the anomaly engine raises `sensor_fault` (naming the instrument) for degraded instruments in use, the executor applies use and anomaly wear and refuses sampling with an offline drill, the sample service refuses analysis with an offline spectrometer and marks degraded-spectrometer results provisional, opportunistic detours skip what offline instruments cannot do; `instrument.status_changed` / `instrument.maintained` → `instrument_event` telemetry; `GET /simulation/rovers/{id}/instruments` (health, fault chance, uses to degraded, recommendations) and uplink-gated `POST …/instruments/{kind}/maintain` (`UplinkKind.INSTRUMENT_MAINTENANCE`); Claude subject `instruments` with a maintenance-engineer prompt; UI: Instruments tab (key `9`) with instrument cards, threshold and ceiling marks, recalibrate, fleet table, sensor-fault log, recommendations and Claude brief (`I`), mini meters on rover cards, status-change toasts, provisional-analysis callout in Samples
- [x] **Operations Metrics Dashboard** (#13) — read-only `services/metrics_service/` (`kpis.py` pure maths: battery consumed from telemetry drops, interval merging for downtime; `service.py` aggregates telemetry, anomalies, plans, samples and the environment); science return = samples per full charge consumed, plan adherence = executed commands that were steps of a persisted plan vs onboard deviations (detours, hazard reroutes, replans, FPS reverse moves), uptime = rover operating span minus stuck / comm-loss / safe-mode intervals, coverage = cells visited / grid cells, plus objectives, anomalies, MTTR and a per-rover breakdown; `GET /api/v1/metrics/missions` and `/metrics/missions/{id}`; anomaly resolution now publishes `fps.safe_mode_exited` / `rover.state_changed` when ground restores a rover, giving downtime a measured end; UI: KPI strip on every mission card and a sortable Operations metrics panel with fleet-weighted KPIs on the Dashboard
- [x] **Resource-Aware Mission Scheduling** (#2) — `core/models/resources.py` (`ResourceBudget`: sample slots, max drive steps per sol, battery reserve %; `SolState`: sol, steps this sol, rests, deferrals, refusals) persisted as rover JSON columns (Alembic `a7b1c2d3e4f5`); `services/simulation_service/scheduling.py` (pure `activity_cost`, `rest_reason`, `apply_rest`, `plan_sols`); the plan loop gates every activity (`_resource_gate`): step budget or battery reserve → defer with a rest/charge phase (`charging` state, `SOL_RECHARGE`, `SOL_REST_SECONDS`) and the next sol, full sample cache (archive frees a slot) or unaffordable cost → refuse; opportunistic sample detours skip a full cache; `sol.ended` / `sol.started` / `activity.deferred` / `activity.refused` → `sol_event` telemetry; plans carry a `sol_plan` forecast (explain + Claude context); uplink-gated `PATCH /simulation/rovers/{id}/resource-budget`; UI: rover-card sol / steps / cache row, reserve marker and budget selects, Timeline sol lanes with rest notches, Explain-tab sol forecast, refusal toasts
- [x] **Multi-Mission Fleet View** (#14) — read-only `services/fleet_service/` with `GET /api/v1/fleet/overview`: every active mission as a compact card (one-letter terrain rows with fog in lower case and dormant geysers, objectives, rovers with state, battery, sol and a 12-cell trail, pending and critical anomaly counts, rovers needing ground, queued uplinks via the wired comm service), a fleet summary (rovers by state, alerts, samples / analyses / detours as science events, queued uplinks, mean battery) and an alert roll-up of every pending anomaly sorted by severity then recency; missions needing attention sort first; UI: `/fleet` page (rail link, `G F`, palette command) with summary tiles, `FleetMiniMap` SVG mini-maps polling every 2 s, and an alert roll-up (critical & high / all) that opens the mission's Anomalies tab; `Kpi` extracted to `components/Kpi.tsx`
- [x] **Mission Replay & What-If Analysis** (#12) — `services/replay_service/`: `Checkpoint` snapshots (environment, rovers, objectives, samples, hazard marks) in a `checkpoints` table, captured by a bus listener on `plan.execution_started` (new event from `SimulationService.run_plan`), `sol.ended` and `mission.completed` (deduplicated within 2 s) or on demand; `POST /replay/checkpoints/{id}/branch` clones a checkpoint into a new mission linked by `Mission.branch_of` / `branch_checkpoint_id` (Alembic `b8c2d3e4f5a6`), applies budget overrides and re-plans with `multi_agent`, `multi_agent_science`, `astar` or `rl`, then runs it; `GET /replay/compare` returns both missions' metrics with KPI deltas and better-side flags, both final maps and the divergence checkpoint; UI: checkpoint flags on the Timeline scrubber, What-if panel (save checkpoint, branch form, branch list), branch banner in the mission header, `what-if` badge on mission cards, `/compare` page. Also fixed: FPS replans keep sampling at sample objectives, and concurrent rover loops re-read the mission before marking objectives so they no longer overwrite each other's completions; FPS replans of a coordinated rover stay within its assigned objectives

---

## Features Backlog

Candidate features grounded in real planetary rover operations software (MER, MSL Curiosity, Mars 2020 Perseverance, and proposed ocean-world mission concepts). V4 priorities are marked ★ — all six are now implemented (see Roadmap → V4 above). Everything else below is still backlog.

---

### 🤖 Rover Autonomy & Self-Directed Operations

#### ★ 1. AEGIS-style Onboard Target Selection — ✅ Implemented
Real precedent: Perseverance uses AEGIS (Autonomous Exploration for Gathering Increased Science) to autonomously identify and laser-fire on targets without an Earth uplink. For Enceladus this means:
- Rovers score adjacent cells each step for scientific value (geyser proximity, sample density, unexplored territory, elevation gradient).
- A configurable **autonomy level** per rover: `supervised` (propose targets, wait for approval), `semi-autonomous` (act within a pre-approved zone), `fully autonomous` (self-directed within resource budgets).
- Rovers **generate their own objectives** when the human-assigned list is exhausted, prioritising unexplored terrain and high-science cells.

#### 2. Resource-Aware Mission Scheduling (MEXEM / SEQGEN-style) — ✅ Implemented
JPL's SEQGEN tool schedules activities around resource windows. Here:
- A **resource budget model** per rover: battery capacity, sample storage slots, max steps per sol.
- Rover refuses or defers activities that would violate budgets rather than failing mid-execution.
- **Sol planning** — groups commands into sols with a rest/charge phase between them; Timeline shows sol boundaries as coloured bands.

#### ★ 3. Fault Protection System (FPS) — ✅ Implemented
Every real rover has a tiered fault response system (modelled on Curiosity's FPS):
- **Fault rules** defined per anomaly type: e.g. `if wheel_stuck AND slope > 0.6 → attempt_reverse THEN replan`.
- **Safe mode** trigger — if battery drops below a critical threshold or 3+ anomalies occur in one sol, rover autonomously halts, stops non-essential systems, and waits for ground contact.
- **Watchdog** — if no telemetry for N steps, simulation marks rover as `contact_lost` and queues a recovery uplink for the next comm window.

#### 4. Opportunistic Science — ✅ Implemented
Rovers deviate slightly from their planned path to collect a sample or investigate a newly detected feature — without waiting for a ground command:
- A **deviation budget** (e.g. max 3 cells off-path) configurable per rover.
- Deviations logged as `opportunistic_science` events in telemetry, visible in the Timeline tab.
- Claude can explain why a rover deviated from its original plan.

---

### 🗺️ Planning & Path Intelligence

#### 5. Dynamic Replanning with Shared Hazard Maps — ✅ Implemented
- Rovers build a shared **hazard map** from their traversal history — cells where anomalies occurred accumulate a cost penalty for future planning.
- The hazard map persists across replans and is visible as an overlay on the 2D/3D map.
- The multi-agent coordinator uses the shared hazard map so Rover 2 avoids cells that caused Rover 1 to get stuck.

#### ★ 6. Communication Windows & Uplink Scheduling — ✅ Implemented
Enceladus is ~1.3 billion km from Earth — a fundamental operational constraint:
- Configurable **comm windows** (e.g. two uplink windows per sol, each 20 minutes).
- Commands queued outside a window are held in an **uplink queue** with estimated delivery timestamps.
- Rovers execute their onboard plan autonomously between windows; ground can only intervene during an open window.
- Timeline shows comm windows as coloured bands; anomalies detected between windows are surfaced at the next uplink.

#### ★ 7. Science Value Map & Coverage Optimisation — ✅ Implemented
- Each cell carries a **science value** score (higher near geysers, ice-water interfaces, craters, and unexplored regions).
- A **coverage optimiser** (greedy or RL-based) assigns objectives to maximise total science return per unit of battery spent — replacing the current distance-only multi-agent assignment.
- A **coverage heatmap** overlay in the 2D/3D map shows which areas have been scientifically characterised vs. unexplored.

---

### 🧪 Science Operations

#### 8. Sample Chain of Custody — ✅ Implemented
Real missions track every sample from collection through analysis:
- Samples carry an ID, collection timestamp, location, terrain type, and analysis state (`collected → analysed → archived`).
- A **Sample Registry** tab — table of all collected samples with full metadata, sortable and filterable.
- Samples can be "analysed" (costs battery, takes time, generates a science event) or held for later.
- Claude can summarise the scientific significance of the sample set.

#### 9. Instrument Health Dashboard — ✅ Implemented
Rovers carry science instruments that degrade with use and anomaly events:
- Each rover has instruments (spectrometer, camera, drill) with a **health percentage** that degrades per use and with fault events.
- Instruments below a health threshold become unreliable, increasing the probability of `sensor_fault` anomalies.
- Instrument health is visible per rover in the sidebar panel, with maintenance recommendations from Claude.

---

### 🌍 Environment & Simulation Fidelity

#### ★ 10. Dynamic Terrain Events — ✅ Implemented
Enceladus is one of the most geologically active bodies in the Solar System — the environment should change during a mission:
- **Geyser eruption cycles** — geyser cells activate and deactivate on a schedule or probabilistically; active geysers are impassable, dormant ones are high-science targets.
- **Ice fracture propagation** — crevasse cells can spread to adjacent flat or ice cells over time, closing off previously planned routes.
- **Surface frost** — terrain costs increase during the Enceladus "night" (~32-hour rotation period), reducing battery efficiency and movement speed.
- All events appear in the Timeline and trigger anomaly alerts.

#### ★ 11. Fog of War / Terrain Feature Discovery — ✅ Implemented
- Cells start as `unknown` until a rover enters sensor range (configurable radius).
- The 2D and 3D maps reveal terrain progressively as rovers explore — unknown cells are shown dark and featureless.
- Scientific value of a cell cannot be assessed until it is revealed, creating a meaningful exploration vs. exploitation trade-off.
- Directly incentivises coverage-optimising planners and the AEGIS target-selection feature.

---

### 📡 Ground Operations

#### 12. Mission Replay & What-If Analysis — ✅ Implemented
- Load a completed mission and replay it from any point, then branch off with different planning decisions.
- "What if Rover 2 had gone left instead of right?" — re-runs the simulation from a saved checkpoint with a different plan.
- Useful for post-mission analysis, operator training, and comparing planner performance.

#### 13. Operations Metrics Dashboard — ✅ Implemented
Real missions track engineering and science efficiency KPIs:
- **Science return rate** — samples collected per unit battery consumed.
- **Plan adherence** — percentage of planned steps executed without deviation or replan.
- **Uptime** — percentage of mission time rovers were active vs. stuck / in safe mode.
- **Terrain coverage** — percentage of grid cells visited at least once.
- Displayed on the Dashboard per mission, alongside existing mission status cards.

#### 14. Multi-Mission Fleet View — ✅ Implemented
Extend the Dashboard to support simultaneous mission oversight:
- A **fleet overview map** showing all active missions on their respective grids simultaneously, with live rover positions.
- Cross-mission resource summary: total active rovers, total pending anomalies, total science events across the fleet.
- Alert roll-up: a single view for every critical anomaly across all running missions, with one-click navigation to the affected mission.

---

### V4 Priority Summary

| Priority | Feature | Rationale |
|---|---|---|
| ★ 1 | ~~Fog of War / terrain discovery (#11)~~ ✅ | Changes every session's exploration dynamic; minimal backend changes |
| ★ 2 | ~~Fault Protection System (#3)~~ ✅ | Closes the gap between current "dismiss anomaly" and real autonomous recovery |
| ★ 3 | ~~Dynamic terrain events (#10)~~ ✅ | Makes long missions feel alive; Enceladus's active geology is the core narrative |
| ★ 4 | ~~Science Value Map + coverage optimiser (#7)~~ ✅ | Replaces distance-only multi-agent assignment with scientifically motivated planning |
| ★ 5 | ~~AEGIS-style target selection (#1)~~ ✅ | The headline autonomy feature — rovers that pursue their own science goals |
| ★ 6 | ~~Communication windows (#6)~~ ✅ | The most authentic Enceladus-specific constraint; fundamentally changes the planning rhythm |

### V5 Priority Summary

All remaining Features Backlog items — none started. Ordered by a mix of implementation cost and payoff: small, self-contained additions to existing systems first; multi-mission and checkpoint/branching infrastructure last since both need new cross-cutting plumbing this codebase doesn't have yet.

| Priority | Feature | Rationale |
|---|---|---|
| 1 | Sample Chain of Custody (#8) | Small, self-contained extension of the existing sample-collection mechanic; immediate visible science-ops payoff |
| 2 | Opportunistic Science (#4) | Builds directly on the AEGIS autonomy work just shipped in V4; scoped to a deviation budget check in the executor |
| 3 | Dynamic Replanning with Shared Hazard Maps (#5) | Meaningfully improves multi-agent coordination already in place since V3; moderate complexity, no new subsystems |
| 4 | Instrument Health Dashboard (#9) | Adds depth to the existing anomaly/`sensor_fault` system; additive UI, no changes to core execution loop |
| 5 | Operations Metrics Dashboard (#13) | Pure aggregation over data already collected (telemetry, anomalies, objectives); low risk, high stakeholder visibility |
| 6 | Resource-Aware Mission Scheduling (#2) | Bigger structural change — touches the planner and adds sol-level scheduling; more invasive than the above |
| 7 | Multi-Mission Fleet View (#14) | Needs new cross-mission aggregation endpoints; valuable but orthogonal to the per-mission core loop |
| 8 | Mission Replay & What-If Analysis (#12) | Highest cost — needs a mission/rover/environment checkpoint system and branching re-simulation, well beyond today's simple Timeline replay |


## Contributor / Agent Instructions

See [`../CLAUDE.md`](../CLAUDE.md) for repository-specific contribution and AI-agent instructions, including package-management, testing, and documentation-update conventions.
