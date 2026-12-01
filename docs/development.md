# Development Guide

[← Back to README](../README.md)

## Prerequisites

| Tool | Version | Notes |
|---|---|---|
| uv | >= 0.5 | Installs Python 3.12+ on demand (`backend/.python-version`, `requires-python` in `pyproject.toml`) |
| Node.js + npm | >= 20 | Frontend |
| make, curl, lsof | | Used by the Make targets |
| Docker + Compose | Optional | PostgreSQL + Redis stack only |

Verify the environment:

```bash
make env-check
```

## Install

```bash
make install
```

This runs `uv sync` (into `backend/.venv`) and `npm install`, and creates `backend/.env` from `backend/.env.example` the first time. The defaults work as they are; add `ANTHROPIC_API_KEY` to enable the Claude features (see [Claude Integration](#claude-integration)).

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
Frontend: http://localhost:5173   (Vite proxies /api, including the WebSocket, to the backend)
Backend:  http://localhost:8000
Swagger:  http://localhost:8000/docs
```

The first start creates the SQLite database (`backend/mission_control.db`); see [Database and Migrations](#database-and-migrations).

## Make Targets

| Target | Description |
|---|---|
| `make help` | Show all targets |
| `make env-check` | Verify required tools |
| `make install` | Install backend and frontend dependencies (`install-backend` / `install-frontend` for one side) |
| `make dev` | Stop anything on the dev ports, then start backend and frontend |
| `make dev-backend` | FastAPI with hot reload on port 8000 |
| `make dev-frontend` | Vite dev server on port 5173 |
| `make stop` | Kill any process on the backend and frontend ports |
| `make restart` | `stop`, then `dev` |
| `make test` | Run all backend tests |
| `make test-verbose` | Run all tests with full output |
| `make test-unit` | Every test file except the API integration tests (A\*, simulation, AEGIS, comm windows, samples, opportunistic science, hazard maps, instrument health, operations metrics and exploration, scheduling, fleet view, replay, contact watchdog, terrain physics, RL policy and benchmark, database start-up) |
| `make test-api` | API integration tests (`tests/test_mission_api.py`) |
| `make test-astar` | A\* pathfinding tests only |
| `make test-sim` | Simulation and anomaly-engine tests only |
| `make benchmark` | Compare A\*, the heuristic RL policy and the trained one on 20 seeded maps; prints a Markdown table (`backend/tools/benchmark.py`) |
| `make train-rl` | Refit the RL value model to A\* cost-to-go (NumPy, deterministic) and write `services/planning_service/policies/value_v1.json` |
| `make test-watch` | Re-run tests on file change (needs `pytest-watch`: `cd backend && uv add --dev pytest-watch`) |
| `make lint` | Lint the backend with Ruff and the frontend with ESLint (`lint-backend` / `lint-frontend` for one side; Ruff needs `cd backend && uv add --dev ruff`, and its findings do not fail the target) |
| `make typecheck` | Type-check the backend with mypy (needs `cd backend && uv add --dev mypy`) |
| `make build` | Build the frontend for production (`tsc` type check, then `vite build`) |
| `make docker-up` | Start the Docker stack in the foreground (Docker must be running) |
| `make docker-up-d` | Start the Docker stack detached |
| `make docker-down` | Stop containers (volumes kept) |
| `make docker-down-v` | Stop containers and delete volumes (destructive) |
| `make docker-logs` | Tail all container logs (`docker-logs-backend` for the backend only) |
| `make docker-ps` | Show container status |
| `make docker-rebuild` | Rebuild images and dependency volumes from scratch, then start (after dependency changes) |
| `make docker-shell-backend` | Open a shell in the running backend container |
| `make openapi-dump` | Save the OpenAPI spec to `openapi.json` (server must be running) |
| `make add-backend-dep PKG=x` | Add a backend package through uv |
| `make migrate` | Apply pending migrations (the backend also does this on every start) |
| `make migrate-create MSG="..."` | Generate a migration |
| `make migrate-rollback` | Roll back one migration |
| `make migrate-history` | Show migration history |
| `make clean` | Remove Python caches and the frontend build output (`clean-backend` / `clean-frontend` for one side) |
| `make clean-all` | Also remove the virtual environment and `node_modules` |

`make help` is the authoritative complete command reference.

## Docker Stack

```bash
make docker-up-d
```

The Docker Compose stack (`infra/docker-compose.yml`) contains:

- **PostgreSQL 16** (`mission` / `mission`, database `mission_control`, port 5432, data in the `postgres-data` volume);
- **Redis 7** (port 6379), used as the event bus: the backend runs with `USE_REDIS=true`;
- **the FastAPI backend** (port 8000), built from `backend/Dockerfile` with `uv sync --frozen --no-dev` into `/opt/venv` on the image's Python 3.12 (the container ignores `backend/.python-version`, which pins the local dev version); it creates or migrates the PostgreSQL schema on startup. The source is mounted, so code changes need only a restart (`docker compose -f infra/docker-compose.yml restart backend`); dependency changes need `make docker-rebuild`;
- **the frontend** Vite dev server (port 5173), whose `/api` proxy points at the backend container (`VITE_API_BASE`). Its packages are installed once with `npm ci` into a container volume, so `package-lock.json` is never rewritten; after a dependency change, run `make docker-rebuild`.

The container environment overrides `DATABASE_URL`, `REDIS_URL` and `USE_REDIS`; other settings come from `backend/.env` when present (for example `ANTHROPIC_API_KEY`). The first start builds the image and installs the frontend packages, so it takes a few minutes.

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

Every endpoint, including the telemetry WebSocket, has at least one integration test in `tests/test_mission_api.py`. Uplink-gated endpoints are tested with the window forced open and closed.

Tests use a throwaway SQLite file created by `tests/conftest.py` and removed at the end of the session; your development database is never touched. Each test runs the FastAPI lifespan on its own event loop, so background tasks must be cancelled and awaited on shutdown (see `lifespan` in `main.py`); a task left pending at loop teardown makes the run hang.

Lint and type-check (Ruff and mypy are optional dev tools, see the table above):

```bash
make lint
make typecheck
cd frontend && npm run lint    # ESLint: typescript-eslint, React hooks, React refresh (eslint.config.js); any warning fails
cd frontend && npm run build   # TypeScript strict-mode check + production build
```

## Configuration

Settings are environment-driven through `backend/core/config.py` (Pydantic settings, case-insensitive, read from `backend/.env`). `backend/.env.example` lists every key with its default; `make install` copies it to `backend/.env` when that file does not exist yet.

### Core infrastructure

```bash
DATABASE_URL=sqlite+aiosqlite:///./mission_control.db   # or postgresql+asyncpg://user:pass@host/db
USE_REDIS=false                        # true activates RedisStreamBus
REDIS_URL=redis://localhost:6379/0
REDIS_STREAM_MAXLEN=10000              # approximate cap per Redis stream
DEBUG=false
LOG_LEVEL=INFO
CORS_ORIGINS=["http://localhost:5173","http://localhost:3000"]   # JSON list
```

The bus stream names (`TELEMETRY_STREAM`, `MISSION_STREAM`, `COMMAND_STREAM`, `ANOMALY_STREAM`) can be overridden too, but rarely need to be.

### Simulation

```bash
SIM_STEP_DELAY_SECONDS=0.5             # wall-clock delay per executed step
COMM_DELAY_SECONDS=2.5                 # simulated one-way light delay (capped at 0.1 s per command so runs stay responsive)
MAX_ROVERS_PER_MISSION=4
DEFAULT_GRID_WIDTH=20
DEFAULT_GRID_HEIGHT=20
ROVER_BATTERY_CAPACITY=1000.0
ROVER_MOVE_COST=10.0                   # battery per cell, multiplied by the directional step cost (terrain × slope + turn)
ROVER_SAMPLE_COST=25.0                 # battery per COLLECT_SAMPLE
ROVER_COMM_COST=5.0                    # reserved for TRANSMIT; no command draws it yet
PHYSICS_ELEVATION_COST_FACTOR=0.5      # slope stress (|elevation|) on wheel-stuck probability
PHYSICS_THERMAL_ANOMALY_SCALE=1.0      # energy-spike multiplier below 60 K (probability × 2 × this)
PHYSICS_UPHILL_COST=1.5                # extra step cost per unit of elevation climbed
PHYSICS_DOWNHILL_RELIEF=0.5            # step cost reduction per unit of elevation descended
PHYSICS_DOWNHILL_FLOOR=0.7             # lowest slope factor on a descent
PHYSICS_TURN_COST=0.25                 # extra cost (flat-cell units) per 90° turn; a reversal costs double
PHYSICS_FALLOUT_COST=1.0               # planning cost of a cell under full plume fallout
```

### RL planner

```bash
RL_EPISODE_BUDGET=500
RL_WEIGHT_TARGET=2.0
RL_WEIGHT_TERRAIN=1.0
RL_WEIGHT_GEYSER=3.0
RL_POLICY=trained                      # heuristic | trained (policies/value_v1.json, rebuilt by make train-rl)
```

### Fog of war and autonomy

```bash
FOG_OF_WAR=true
SENSOR_RANGE=2
FPS_WHEEL_STUCK_RETRY_LIMIT=2
FPS_COMM_LOSS_RETRY_LIMIT=2
FPS_SAFE_MODE_BATTERY_PCT=15.0        # below this battery % a low_battery anomaly puts the rover in safe mode
FPS_SOL_ANOMALY_LIMIT=3                # medium-or-worse anomalies in one sol that force safe mode (0 = off)
FPS_STEEP_SLOPE=0.6                    # |elevation| at which a stuck wheel reverses and replans instead of retrying
AEGIS_MAX_AUTO_OBJECTIVES=10           # self-generated objectives per rover; 0 turns AEGIS off
WATCHDOG_TIMEOUT_SECONDS=10            # silence from a rover that should be transmitting before ground flags it out of contact
```

### Dynamic terrain

```bash
TERRAIN_GEYSER_MODEL=pressure          # pressure (predictable cycles with forecasts) | random (coin flips)
TERRAIN_GEYSER_PRESSURE_RATE=0.05      # mean pressure a dormant vent gains per tick (erupts at 1.0)
TERRAIN_GEYSER_ERUPTION_TICKS=6        # ticks a vent erupts before going dormant
TERRAIN_GEYSER_FORECAST_MARGIN=2       # ticks either side of a forecast eruption planners treat a vent as active
TERRAIN_GEYSER_CYCLE_TICKS=15          # random model: ticks between flips
TERRAIN_GEYSER_FLIP_PROB=0.35          # random model: flip probability per vent per cycle
TERRAIN_WIND_DRIFT_TICKS=20            # ticks between wind changes
TERRAIN_WIND_DRIFT_DEG=45              # largest change of wind direction per drift
TERRAIN_FALLOUT_RANGE=3                # downwind reach of plume fallout (cells) at full wind speed
TERRAIN_FALLOUT_HAZARD_PROB=0.08       # geyser_proximity chance per step under full fallout
TERRAIN_FALLOUT_CAMERA_WEAR=4.0        # extra camera wear per drive step under full fallout
TERRAIN_FRACTURE_PROB_PER_TICK=0.004
TERRAIN_FROST_PERIOD_TICKS=20
TERRAIN_FROST_COST_FACTOR=1.4
```

### Communications

```bash
COMM_SLOT_SECONDS=60                   # seconds between uplink window openings
COMM_WINDOW_DURATION_SECONDS=15        # how long each window stays open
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
ANTHROPIC_API_KEY=                     # optional; without it the Claude endpoints return a fallback message
CLAUDE_MODEL=claude-sonnet-4-6
CLAUDE_MAX_TOKENS=4096
```

## Database and Migrations

Local development uses SQLite (`backend/mission_control.db`); PostgreSQL is selected with `DATABASE_URL`. The schema is managed by Alembic (`backend/alembic/versions/`), and the backend brings the database up to date on every start (`core/schema.py`):

| Database found at startup | What happens |
|---|---|
| None, or empty | Every table is created from the ORM models and Alembic is stamped at the latest revision |
| Managed by Alembic, behind | Pending migrations are applied (`alembic upgrade head`) |
| Managed by Alembic, current | Nothing |
| Tables but no Alembic version (created by a version from before automatic migrations) | Stamped at the latest revision if every model column exists; otherwise the missing tables are created and a `schema_unversioned` warning names the missing columns |

So after a `git pull` you only restart the backend. For the last case, back the database up and delete it (it is recreated empty), or stamp the revision it matches with `cd backend && uv run alembic stamp <revision>` and run `make migrate`.

```bash
make migrate                                       # apply pending migrations by hand
make migrate-create MSG="add user preferences table"   # autogenerate from the ORM models
make migrate-rollback                              # one step back
make migrate-history
```

When you change an ORM model in `core/db_models/`, generate a migration, review it (SQLite needs `batch_alter_table`, which `env.py` enables) and commit it with the model change. `alembic/env.py` imports every model through `core.db_models`, so autogenerate sees the whole schema.

## Redis Event Bus

Enable Redis Streams without code changes:

```bash
USE_REDIS=true
REDIS_URL=redis://localhost:6379/0
```

If Redis is unreachable, the application falls back to `InMemoryEventBus`.

## Adding a Planner

1. Create `backend/services/planning_service/my_planner.py`. A single-rover planner follows `PlannerInterface` (in `planning_service/service.py`):

```python
from core.models.environment import Grid
from core.models.mission import Objective
from core.models.plan import Plan, PlannerType
from .schemas import PlanRequest


class MyPlanner:
    async def plan(self, request: PlanRequest, grid: Grid, objectives: list[Objective]) -> Plan:
        plan = Plan(mission_id=request.mission_id, rover_id=request.rover_id, planner=PlannerType.MY_PLANNER)
        # Add steps with plan.add_step(command, cost=..., rationale=...).
        # Score steps with core.models.physics.planning_cost(grid, frm, to, prev, ticks_ahead)
        # plus grid.hazard_at(x, y), and estimate battery with physics.drive_units(...) ×
        # the rover's move cost, so slope, turns, vents, fallout and hazards count.
        return plan
```

2. Add a value to `PlannerType` in `core/models/plan.py` (for example `MY_PLANNER = "my_planner"`) and mirror it in `frontend/src/types/index.ts`.
3. Instantiate the planner in `PlanningService.__init__` and dispatch on `request.planner` in `PlanningService.create_plan`. That method already attaches the hazard map to the grid, writes the sol forecast (`plan.metadata.sol_plan`), persists the plan and publishes `plan.created`.
4. Add unit tests and, if it should be selectable, expose it in the planner selector on the rover card.

`astar.py` (`AStarPlanner`, in `service.py`) and `rl_planner.py` are the reference implementations. To try a planner against the others, add it to `PLANNERS` in `backend/tools/benchmark.py` and run `make benchmark`. A new RL value model only needs the `ValueModel` JSON format in `policy.py`: write it to `services/planning_service/policies/` and load it in `RLPlanner`, as `make train-rl` does for `value_v1.json`.

## Adding an Anomaly Type

1. Add the value to `AnomalyType` in `core/models/anomaly.py` and mirror it in `frontend/src/types/index.ts`.
2. Raise it in `simulation_service/anomaly_engine.py` (`check`) and apply its immediate effect in `apply`.
3. Give it a Fault Protection rule in `simulation_service/fault_protection.py::_decide` (anything unhandled falls through to retry-once-then-safe-mode).
4. Set its hazard-map penalty in `HAZARD_PENALTY` (`core/models/hazard.py`); use `0` if it is not caused by the terrain.
5. Add instrument wear in `simulation_service/instruments.py` if it should wear an instrument.
6. Add impact and recommendation text in `explainability_service/service.py` (`_anomaly_impact`, `_anomaly_recommendations`). Recommend only real ground actions (the list in `_OPERATIONS_FACTS`), never commands ground cannot send; a test checks the texts for invented ones.
7. Add an icon in `ANOMALY_ICON` (`frontend/src/theme/semantic.ts`).
8. Add tests, and a row in the Anomaly Behavior table of [Autonomy](autonomy.md#anomaly-behavior).

## Claude Integration

Claude is wired in `explainability_service/service.py`. To activate it:

```bash
# backend/.env
ANTHROPIC_API_KEY=sk-ant-...
CLAUDE_MODEL=claude-sonnet-4-6   # default
```

`GET /api/v1/explain/llm/{subject}/{id}` streams a Server-Sent Events response. Without a key it returns a plain-text fallback message instead of an error. The subjects are:

| Subject | Id | Used by | System prompt |
|---|---|---|---|
| `plan` | plan id | **Analyze plan** in the Explain tab | Mission analyst |
| `mission` | mission id | **Mission briefing** in the Explain tab | Flight director (objectives, rovers, samples by state, the vents near each remaining objective and where their fallout drifts) |
| `anomaly` | anomaly id | **Explain** on an anomaly in the Anomalies tab | Fault protection engineer (the rover's telemetry around detection, its state now and its anomaly history) |
| `samples` | mission id | **Science brief** in the Samples tab | Planetary scientist |
| `instruments` | rover id | **Maintenance brief** in the Instruments tab | Instrument engineer (the context labels every figure with its unit, lists the rover's pending anomalies and what a recalibration requires) |

Every subject's system prompt ends with the same **operating facts** (`with_operating_facts`):
- the rovers are RTG-powered; battery returns only through an automatic rest phase or a `low_battery` resolution, which recharges to full;
- safe mode ends when ground resolves the anomaly behind it (there is no "safe mode anomaly");
- rest phases are inserted by the rover while it executes, never plan steps, and an idle or safe-mode rover does not rest;
- fallout is recomputed automatically, so terrain edits and hazard-map clears do not change it;
- battery changes only when the rover acts or recharges (no drain while idle or in safe mode), and instrument health % is unrelated to battery %;
- the exact list of ground actions (ground cannot uplink `MOVE`, `CHARGE` or `WAIT`; AEGIS approvals only when a proposal is listed; dismissing and resolving an anomaly are the same action);
- which ground actions wait for an uplink window and which take effect at once (planning and executing, terrain edits, hazard-map clears);
- what the autonomy level governs (only what happens once a plan's objectives run out) and what the deviation budget counts (cells off the route, not detours; hazard reroutes are separate);
- that the battery reserve never triggers safe mode (the low-battery threshold does), and that only terrain-caused anomalies mark the hazard map;
- the coordinate convention (x east, y south), and that battery figures are units, with a plan's figure an estimate rather than the rover's charge. Keep it in step with the system when you add a ground action, so Claude never recommends one that does not exist.

The response is rendered as GitHub-flavoured Markdown (`components/ClaudeMarkdown.tsx`: `react-markdown` with `remark-gfm`, so tables, task lists and strikethrough work), styled by the `.prose` class in `styles/globals.css`; wide tables scroll inside their own box.

For plans, `_build_llm_context()` and `explain_plan()` assemble the user message:

- the mission, planner (and RL policy), command count and the plan's estimated battery use (recomputed from the route for older plans saved without step estimates);
- the rover: state, position, battery against capacity, sol and drive steps against the budget, reserve, autonomy level, deviation budget, safe-mode reason, instruments that are not nominal and its pending anomalies;
- the objectives with type, target, priority and completion;
- the environment (grid size, vents and how many are erupting, temperature, night cycle, the wind as a map direction only, since a raw angle reads as a compass bearing, how many cells are under fallout and which (with their density), and each vent's forecast);
- a command-type breakdown (for example `move×47, collect_sample×3`);
- the step sequence, capped at 120 entries, with each run of `MOVE`s compressed to its first and last cell and other steps shown with target, battery cost and rationale;
- the shared hazard map's marked cells, with the anomaly type and reporting rover (or that there are none);
- the planner metadata (coordinator, assigned objectives, hazard avoidance, sol forecast, route physics: turns, climb, descent, fallout steps, vent crossings);
- opportunistic detours and hazard reroutes recorded while the plan ran.

The other subjects send structured JSON. The mission explanation carries:
- the objectives list, and every rover through the same `rover_summary` as the plan context;
- anomalies split into pending and resolved;
- samples by state, the number of hazard-map cells, and the environment through the same `environment_summary` as the plan context (vents and forecasts, wind, fallout cells).

The anomaly explanation adds the rover's current state and its last ten anomalies, so Claude can see what led up to this one, and notes that readings in the description date from detection. The science brief explains the sample lifecycle (an archived sample is already analysed) and what a null spectrometer health means.

Extend those functions to feed Claude more context. The LLM is an explanation layer only; it never changes operational state.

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
- [x] **Claude mission briefing and anomaly explanations in the UI** — the Explain tab's Claude panel switches between **Plan analysis** and **Mission briefing**; each anomaly row has **Explain**, streamed beside the list; `I` and palette commands for both; shared `components/ClaudeBrief.tsx`, and `useLLMExplain().trigger(id)` starts a brief for a subject picked in the same click. Screenshots 07 and 08 re-captured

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

### V5 (complete)

The eight remaining Features Backlog items, implemented in this priority order. See the Features Backlog section below for what each one does and the V5 Priority Summary table for why they were ordered this way.

- [x] **Sample Chain of Custody** (#8) — `Sample` registered by the executor on every `COLLECT_SAMPLE` (catalogue code, rover, site, terrain, elevation, cell science value, nearest-vent distance, sim tick, day/night); lifecycle `collected → analysing → analysed → archived` with an append-only custody log; `sample_service` with uplink-gated onboard analysis (`UplinkKind.ANALYSE_SAMPLE`, waits for the rover to park, holds it from new plans, one run per rover, `SAMPLE_ANALYSIS_COST` battery, `SAMPLE_ANALYSIS_SECONDS`), deterministic vent-driven chemistry (salts, silica, H₂, organics, phosphate, pH) with a 0–10 significance score and habitability flags, and ground-side archiving; `samples` table (Alembic `c3d9e1f2a4b5`); `SAMPLE_ANALYSIS_STARTED` / `SAMPLE_ANALYSED` / `SAMPLE_ARCHIVED` events persisted as `science_event` telemetry; rover state `analysing`; **Samples** tab (registry table with filters and sort, lifecycle stepper, composition meters, custody timeline, `J`/`K`/`A`/`I` shortcuts, palette commands including *Analyse all collected samples*) and a Claude **Science brief** (`GET /explain/llm/samples/{mission_id}`). Also fixed: a collected cell's `has_sample` flag is now persisted immediately so a cell cannot be sampled twice
- [x] **Opportunistic Science** (#4) — per-rover `deviation_budget` (0–5, uplink-gated `PATCH /simulation/rovers/{id}/deviation-budget`, `UplinkKind.SET_DEVIATION_BUDGET`); after every clean MOVE `opportunistic.py::find_opportunity` scans revealed cells for a sample or a high-science feature within the budget, checks the battery reserve against the rest of the plan and splices a drive-out / collect-or-survey / rejoin detour into the running plan (never past the next non-MOVE step, capped per plan, one visit per cell per mission); `science.opportunistic` event stored as `opportunistic_science` telemetry; `Rover.opportunistic_detours`, `Sample.opportunistic` (Alembic `d4e7a1b2c3f6`); deviations in `GET /explain/plan/{id}` and the Claude context; UI: budget selector and detour count on the rover card, toast on each detour, Timeline detour markers with a callout and map highlight, Explain-tab deviation list, opportunistic marker in the sample registry. Also fixed: ground changes to a rover that is executing a plan (autonomy level, deviation budget) are applied to the running loop's rover object instead of being overwritten by its next save
- [x] **Dynamic Replanning with Shared Hazard Maps** (#5) — `services/hazard_service/` subscribes to `anomaly.detected` (deduplicated by anomaly id) and turns each terrain-caused anomaly into a `HazardMark` (penalty by type × severity, spread to the 8 neighbours, capped per cell) stored in `hazard_marks` (Alembic `e5f8b2c3d4a7`, which also persists `plans.metadata` and adds `rovers.hazard_reroutes`); one penalty dict per mission is attached to every `Grid` (`attach_hazards` / `hazard_at`) so A*, RL, the multi-agent cost matrix, FPS replans, AEGIS/ground targets and opportunistic detours all plan with it; A* plans record `metadata.hazard_avoidance` against the terrain-only route; driving rovers re-check the stretch ahead whenever the map's version changes and splice a hazard-aware reroute (`hazard_reroute.py::find_reroute`, threshold + max extra steps, never past an objective or non-MOVE step), published as `hazard.rerouted` and stored as `hazard_event` telemetry naming the source rovers; `GET`/`DELETE /api/v1/hazards/mission/{id}`; explain plan exposes `hazard_avoidance` and `hazard_reroutes` and adds both to the Claude context; UI: 2D hazard overlay with hover details (`Z`), 3D hazard layer with warning pylons, Known-hazards stat and two-step clear on the Map tab, reroute badge on the rover card, toasts for new hazards and reroutes, Explain-tab hazard section
- [x] **Instrument Health Dashboard** (#9) — `core/models/instrument.py` (`Instrument` camera / drill / spectrometer with health, ceiling, uses, faults, recalibrations; status nominal / degraded / offline from `INSTRUMENT_*_THRESHOLD`), persisted as `rovers.instruments` JSON plus `anomalies.instrument` (Alembic `f6a9c3d4e5b8`); `services/simulation_service/instruments.py` (pure wear tables per command, terrain and anomaly, `fault_probability`, `maintain`, `recommend`); the anomaly engine raises `sensor_fault` (naming the instrument) for degraded instruments in use, the executor applies use and anomaly wear and refuses sampling with an offline drill, the sample service refuses analysis with an offline spectrometer and marks degraded-spectrometer results provisional, opportunistic detours skip what offline instruments cannot do; `instrument.status_changed` / `instrument.maintained` → `instrument_event` telemetry; `GET /simulation/rovers/{id}/instruments` (health, fault chance, uses to degraded, recommendations) and uplink-gated `POST …/instruments/{kind}/maintain` (`UplinkKind.INSTRUMENT_MAINTENANCE`); Claude subject `instruments` with a maintenance-engineer prompt; UI: Instruments tab (key `9`) with instrument cards, threshold and ceiling marks, recalibrate, fleet table, sensor-fault log, recommendations and Claude brief (`I`), mini meters on rover cards, status-change toasts, provisional-analysis callout in Samples
- [x] **Operations Metrics Dashboard** (#13) — read-only `services/metrics_service/` (`kpis.py` pure maths: battery consumed from telemetry drops, interval merging for downtime; `service.py` aggregates telemetry, anomalies, plans, samples and the environment); science return = samples per full charge consumed, plan adherence = executed commands that were steps of a persisted plan vs onboard deviations (detours, hazard reroutes, replans, FPS reverse moves), uptime = rover operating span minus stuck / comm-loss / safe-mode intervals, coverage = cells visited / grid cells, plus objectives, anomalies, MTTR and a per-rover breakdown; `GET /api/v1/metrics/missions` and `/metrics/missions/{id}`; anomaly resolution now publishes `fps.safe_mode_exited` / `rover.state_changed` when ground restores a rover, giving downtime a measured end; UI: KPI strip on every mission card and a sortable Operations metrics panel with fleet-weighted KPIs on the Dashboard
- [x] **Resource-Aware Mission Scheduling** (#2) — `core/models/resources.py` (`ResourceBudget`: sample slots, max drive steps per sol, battery reserve %; `SolState`: sol, steps this sol, rests, deferrals, refusals) persisted as rover JSON columns (Alembic `a7b1c2d3e4f5`); `services/simulation_service/scheduling.py` (pure `activity_cost`, `rest_reason`, `apply_rest`, `plan_sols`); the plan loop gates every activity (`_resource_gate`): step budget or battery reserve → defer with a rest/charge phase (`charging` state, `SOL_RECHARGE`, `SOL_REST_SECONDS`) and the next sol, full sample cache (archive frees a slot) or unaffordable cost → refuse; opportunistic sample detours skip a full cache; `sol.ended` / `sol.started` / `activity.deferred` / `activity.refused` → `sol_event` telemetry; plans carry a `sol_plan` forecast (explain + Claude context); uplink-gated `PATCH /simulation/rovers/{id}/resource-budget`; UI: rover-card sol / steps / cache row, reserve marker and budget selects, Timeline sol lanes with rest notches, Explain-tab sol forecast, refusal toasts
- [x] **Multi-Mission Fleet View** (#14) — read-only `services/fleet_service/` with `GET /api/v1/fleet/overview`: every active mission as a compact card (one-letter terrain rows with fog in lower case and dormant geysers, objectives, rovers with state, battery, sol and a 12-cell trail, pending and critical anomaly counts, rovers needing ground, queued uplinks via the wired comm service), a fleet summary (rovers by state, alerts, samples / analyses / detours as science events, queued uplinks, mean battery) and an alert roll-up of every pending anomaly sorted by severity then recency; missions needing attention sort first; UI: `/fleet` page (rail link, `G F`, palette command) with summary tiles, `FleetMiniMap` SVG mini-maps polling every 2 s, and an alert roll-up (critical & high / all) that opens the mission's Anomalies tab; `Kpi` extracted to `components/Kpi.tsx`
- [x] **Mission Replay & What-If Analysis** (#12) — `services/replay_service/`: `Checkpoint` snapshots (environment, rovers, objectives, samples, hazard marks) in a `checkpoints` table, captured by a bus listener on `plan.execution_started` (new event from `SimulationService.run_plan`), `sol.ended` and `mission.completed` (deduplicated within 2 s) or on demand; `POST /replay/checkpoints/{id}/branch` clones a checkpoint into a new mission linked by `Mission.branch_of` / `branch_checkpoint_id` (Alembic `b8c2d3e4f5a6`), applies budget overrides and re-plans with `multi_agent`, `multi_agent_science`, `astar` or `rl`, then runs it; `GET /replay/compare` returns both missions' metrics with KPI deltas and better-side flags, both final maps and the divergence checkpoint; UI: checkpoint flags on the Timeline scrubber, What-if panel (save checkpoint, branch form, branch list), branch banner in the mission header, `what-if` badge on mission cards, `/compare` page. Also fixed: FPS replans keep sampling at sample objectives, and concurrent rover loops re-read the mission before marking objectives so they no longer overwrite each other's completions; FPS replans of a coordinated rover stay within its assigned objectives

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

### V7 — Autonomy depth, exploration and simulation fidelity (complete)

The items that were left out of the earlier versions, plus one bug they depend on. Staged like V6: stop after each stage for testing, and commit and push only when asked. Each stage follows the documentation rule in `CLAUDE.md`, adds unit and API tests, and re-captures screenshots in both themes when the UI changes. Order and rationale are in the V7 Priority Summary below.

- [x] **Stage 1: shared live environment (bug fix)**
  - **Problem:** every running plan loop loads its own copy of the mission's `Environment` (`SimulationService._run_plan_loop`), ticks terrain events on it and saves the whole grid. With two or more rovers the last save wins: cells one rover revealed disappear from the saved map (65 of rover A's cells in a two-rover test run), and each loop runs its own geyser and frost cycle, so the rovers see different terrain.
  - **Fix:** one live `Environment` per mission shared by all its running loops, dropped when the last loop ends. Terrain ticks advance a single mission clock, so geyser and frost cycles no longer speed up with the number of rovers.
  - **Tests:** two concurrent rovers leave a saved map that contains both rovers' reveals; one mission tick per step; terrain changes seen by both loops.
  - **Delivered as:** `services/simulation_service/live_env.py` (`LiveEnvironments`: `acquire` / `release` per rover, `current` for ground reads that prefer the live object, `save`, the `tick_due` mission clock, and a terrain-change log read through per-rover cursors with `unseen`). Both plan loops tick through `SimulationService._terrain_step`; changes from another rover's tick still run each loop's path-blocked check. Rover spawn, AEGIS approval and ground targets read the live environment while rovers drive. Saves take no Python lock: a loop holding an uncommitted SQLite write while waiting for a lock held by a loop that waits on that write deadlocked in testing.
  - **Also fixed:** `environments.sim_tick` and `environments.is_night` were never persisted (Alembic `c9d4e5f6a7b8`), so every plan restarted the terrain clock at tick 0 in daytime and the saved environment never showed night. The clock now carries over between plans.
- [x] **Stage 2: uplink delivery estimates**
  - **Backend:** `UplinkCommand.estimated_delivery_at`, set by `CommWindowService.gate()` from the window schedule and moved on when a delivery fails and is retried. Returned by `GET /comm/{mission_id}/queue` and in every queued `UplinkResult`.
  - **Frontend:** "delivers in mm:ss" on queued notices (rover cards, Samples, Instruments, 3D target markers) and on the mission-header uplink badge; queued uplinks drawn at their delivery time on the Timeline's window bands.
  - **Tests:** schedule maths with an explicit `now`; API test for the field on a queued action.
  - **Delivered as:** `UplinkCommand.estimated_delivery_at`, `delivery_attempts` and `last_error`; `windows.next_delivery_at(now, poll_seconds)` (the next window opening, or the flusher's next poll while a window is open); `comm_service.FLUSH_POLL_SECONDS`, also used by the flusher in `main.py`. A failed delivery records the error and is re-estimated for the next poll. `comm.uplink_queued` carries the estimate, so the Timeline can mark it. The estimate leaves out the simulated light delay that was first planned: uplink delivery does not apply it, so adding it would make the countdown wrong. Frontend: `lib/uplink.ts` (labels, countdown, toast text, `uplinkTicks`), `hooks/useNow.ts`, `components/UplinkEta.tsx`; countdowns on the mission-header badge, a queued-command list on the rover card, Samples and Instruments badges, 3D queued-target labels and every queued toast; expected and delivered ticks on the Timeline's window band. Screenshot `34.MissionUplinkQueue.png`.
- [x] **Stage 3: anomaly-rate safe mode and slope-aware wheel-stuck rules**
  - **Backend:** `SolState.anomalies_this_sol` (JSON column, no migration), reset by `apply_rest`. A new first rule in `FaultProtectionEngine._decide`: the rover enters safe mode when it reaches `FPS_SOL_ANOMALY_LIMIT` anomalies of medium severity or worse in one sol (default 3, `0` disables). A `wheel_stuck` on a slope at or above `FPS_STEEP_SLOPE` (default 0.6) skips the retries: reverse, then replan (the hazard map already penalises the cell).
  - **Frontend:** the rover card's resources row shows anomalies this sol against the limit; the safe-mode reason names the rule.
  - **Tests:** FPS decision tests for both rules; an API test that the counter resets after a rest.
  - **Docs:** Autonomy → Anomaly Behavior and Configurable FPS Parameters.
  - **Delivered as:** `FaultProtectionEngine.handle` counts medium-or-worse anomalies into `SolState.anomalies_this_sol` (reset by `apply_rest` and by the ground safe-mode exit in `telemetry_service.resolve_anomaly`); `_decide` checks the sol limit first, then the steep-slope case, which returns `REVERSE` with `FPSResult.replan_after`. Both plan loops call `SimulationService._replan_after_reverse` (via the new public `FaultProtectionEngine.replan_commands`) after backing off, and keep the original step if no route exists. `SolState.anomaly_limit` is a computed field, so the rover card can show the count against the limit without a separate config endpoint; the chip appears only once a counted anomaly has happened this sol. Tests cover both rules, the resets and a plan-loop run that backs off a steep cell, replans and reaches its objective. Screenshot `35.MissionFpsSolLimit.png`.
- [x] **Stage 4: contact watchdog**
  - **Backend:** a ground-side watchdog (polling every second, cancelled and awaited on shutdown) flags a rover as out of contact when its mission is active, it should be transmitting, and nothing has arrived from it for `WATCHDOG_TIMEOUT_SECONDS` (default 10, about 20 steps). It publishes `rover.contact_lost` and queues a `contact_recovery` uplink (new `UplinkKind`). On delivery, a rover whose plan loop is still alive is left alone; one whose loop died (for example an unhandled exception) is reset to idle and resumes its plan from its position. New telemetry publishes `rover.contact_restored`. Both events are `state_change` telemetry. This is ground-detected silence, distinct from the onboard `comm_loss` anomaly.
  - **Frontend:** an "out of contact" badge and time since last telemetry on the rover card, fleet view and mission header; toasts on loss and restore.
  - **Metrics:** out-of-contact intervals count as downtime.
  - **Tests:** a seeded rover with stale telemetry is flagged and gets one recovery uplink (no duplicates); recovery resumes a dead loop; fresh telemetry clears the flag.
  - **Delivered as:** `services/telemetry_service/watchdog.py` (`ContactWatchdog`, owned by the telemetry service, not a new service): bus listeners on the three streams record the last onboard event per rover (an allowlist, so ground-originated events do not count), and `check_once(now)` runs every second from its own task (started and cancelled+awaited in `main.py`, before the simulation shuts down). Silence is counted from the later of the last onboard event and the moment the rover became expected to transmit, so a plan that has just started gets the full timeout; a driving rover that reports `idle` between steps is still watched. The startup fallback reads the newest stored onboard telemetry (`TelemetryRepository.latest_at`). Restoring contact cancels a recovery uplink that has not gone out yet (`CommWindowService.cancel`); a mission that is no longer active clears its flags. `SimulationService.recover_contact` resumes a dead loop with an A* replan of the rover's remaining assigned objectives (`plan.metadata.recovery`). `GET /api/v1/telemetry/contact/{mission_id}`; fleet rovers carry `out_of_contact` / `seconds_silent` and the summary `rovers_out_of_contact`; `metrics_service.kpis.paired_intervals` adds lost → restored intervals to downtime. Frontend `hooks/useContact.ts`; rover-card "no contact" badge and callout (time since the last real transmission), mission-header badge, toasts on loss and restore, Fleet badge, mini-map ring and Need-ground tile. Found while verifying live: a rover created long before its plan started was flagged at once, which led to the expected-since baseline. Screenshot `36.MissionContactLost.png`.
- [x] **Stage 5: exploration map and science coverage**
  - **Backend:** each cell gets a characterisation level: uncharted → charted (revealed) → traversed (on a rover path) → sampled → analysed. Exposed by `GET /api/v1/metrics/missions/{id}/exploration` (levels as compact rows, like the fleet terrain encoding) with a new KPI, `science_coverage_pct`: the science value of traversed or sampled cells over the science value of all charted cells. The KPI joins `MissionMetrics`, the Dashboard panel and the Compare page.
  - **Frontend:** an Exploration overlay on the 2D map (key `E`) and a matching 3D layer, with a legend; the KPI on mission cards.
  - **Tests:** level assignment from paths, reveals and samples; KPI maths; API test.
  - **Delivered as:** pure `services/metrics_service/exploration.py` (`exploration_levels`, `science_coverage_pct`, `encode_levels`, `level_counts`; traversed cells come from the rovers' `path_history`, sampled and analysed from the registry, with archived counted as analysed); `MetricsService.exploration` and `GET /api/v1/metrics/missions/{id}/exploration` (`ExplorationMap`); `MissionMetrics.science_coverage_pct` and a "Science coverage" row in the replay Compare KPIs. Frontend: `EXPLORATION_LEVELS` / `explorationColor` / `decodeExploration` in `theme/terrain.ts` (shared by 2D and 3D, same in both themes), `useExploration` in `hooks/useMetrics.ts`, GridMap `exploration` / `showExplorationOverlay` with legend entries, a Map-tab checkbox and Science coverage stat, `three/Overlays.tsx::ExplorationOverlay` (hard cell edges) behind an "Explore" layer chip, key `E` in both, a palette command; "Sci cov" on mission cards (now five mini KPIs) and a sortable column plus fleet mean in the Operations panel. Screenshots `37.MissionExplorationMap.png`, `38.Mission3DExploration.png`; 01, 03, 20, 21, 24, 28 and 29 re-captured.
- [x] **Stage 6: per-mission environment editing** (needs stage 1)
  - **Backend:** `PATCH /api/v1/missions/{id}/environment/cells` with a list of edits (terrain type, sample present, geyser active or dormant). Draft missions can be edited freely. On active missions an edit is a simulation-authoring action, not ground control, so it is not uplink-gated: it is applied to the shared live environment and published as `terrain.edited` (stored as `mission_event` telemetry), and a change on a planned route goes through the existing path-blocked check, so FPS replans. Validation keeps (0, 0), rover cells and objective cells passable. Science scores are recomputed; checkpoints capture the edited terrain.
  - **Frontend:** an Edit terrain mode on the Map tab: a brush palette (terrain types, sample, geyser toggle), a pending-edit preview, undo, and a two-step apply; palette command and shortcut.
  - **Tests:** validation rules, science recompute, an edit on an active route triggers a replan, API tests.
  - **Delivered as:** `SimulationService.edit_environment` (it owns the live environment) behind `PATCH /api/v1/missions/{id}/environment/cells` in the missions router (`CellEdit`, `EditCellsRequest` of 1–400 edits, `EditCellsResult`). All edits are validated before any is applied (409 with the reason): finished missions are refused; the base site, rover cells (live positions included) and objective cells cannot become crevasses; a crevasse cannot hold a sample; only geysers have an active/dormant state. Edits of one cell merge field by field. A new geyser starts active; a crevasse drops its sample. Science scores and the active-geyser lists are recomputed. While rovers drive, each edit also enters the live terrain-change log as `terrain.edited` with `blocks` set for a new crevasse or active vent, which the plan loop's path-blocked check now treats like a fracture or eruption; one `terrain.edited` event per request is stored as `mission_event` telemetry. Frontend: `lib/terrainEdit.ts` (brushes, merge, preview, the client-side passability check), `components/TerrainEditor.tsx` (brush palette, pending count, undo, discard, two-step apply), GridMap `editedCells` outlines, the Map-tab "Edit terrain" button (disabled for finished missions), `⇧T` and a palette command, `useEditEnvironment`. The preview shows uncharted terrain while editing. Screenshot `39.MissionTerrainEditor.png`; 03, 20, 21 and 37 re-captured for the new toolbar button.
- [x] **Stage 7: physics-based terrain**
  - **Slopes:** movement cost and battery use from the elevation difference between cells, so uphill costs more than downhill. This replaces today's `|elevation|` term in A*, RL and the battery model.
  - **Geyser pressure:** each vent builds pressure per tick, erupts above a threshold for a set duration, then vents and goes dormant, so cycles become predictable (`TERRAIN_GEYSER_MODEL=pressure`, with `random` keeping today's coin flips). The next eruption tick is forecast per vent and planners avoid vents due to erupt while a rover passes.
  - **Wind:** a mission wind vector that drifts on the terrain clock; plume fallout reaches downwind cells, raising `geyser_proximity` risk and camera wear there; 3D plumes lean with the wind.
  - **Momentum:** a battery cost for changes of direction, so plans prefer straighter routes.
  - **Storage:** new cell fields live in the grid JSON; the wind state needs an `environments` column (Alembic migration).
  - **Tests:** directional cost, the pressure cycle and forecast, downwind fallout, turn cost.
  - **Delivered as:** pure `core/models/physics.py` shared by every planner, the battery model and the terrain engine: `slope_factor` (`PHYSICS_UPHILL_COST`, `PHYSICS_DOWNHILL_RELIEF`, `PHYSICS_DOWNHILL_FLOOR`), `turn_units` (`PHYSICS_TURN_COST`), `drive_units` / `drive_battery` (terrain × slope + turn, frost at night) and `planning_cost` (plus fallout × `PHYSICS_FALLOUT_COST`, and vents priced by whether they erupt on arrival). `Cell.movement_cost` became `Cell.terrain_cost` (no slope). A* searches over (cell, heading), takes the cell the rover arrived from and how far into the future a leg starts, and keeps an admissible heuristic (Manhattan × the cheapest step); every battery estimate (A*, manual, RL, AEGIS, FPS, opportunistic detours, hazard reroutes, the sol scheduler and the executor) uses the same rule. Geysers: `TERRAIN_GEYSER_MODEL=pressure` (default; per-vent rate and phase seeded from position, `TERRAIN_GEYSER_PRESSURE_RATE`, `TERRAIN_GEYSER_ERUPTION_TICKS`) or `random`; `Cell.geyser_pressure`, computed `Environment.geyser_forecast` (`GeyserForecast`), `TERRAIN_GEYSER_FORECAST_MARGIN`; the plan loop's path-blocked check (`SimulationService._blocks_route`) ignores an eruption the rover will outlive before it arrives. Wind: `Environment.wind` (`Wind`, new `environments.wind` JSON column, Alembic `d1e2f3a4b5c6`), drift every `TERRAIN_WIND_DRIFT_TICKS` by up to `TERRAIN_WIND_DRIFT_DEG` (`terrain.wind_changed`, `mission_event` telemetry), `Cell.fallout` from `compute_fallout` (`TERRAIN_FALLOUT_RANGE` × speed, fading, half either side), fallout `geyser_proximity` anomalies (`TERRAIN_FALLOUT_HAZARD_PROB`) and camera wear (`TERRAIN_FALLOUT_CAMERA_WEAR`). Older environments get their seeded wind and vent phases when first read. `GET /missions/{id}/environment` now serves the shared live environment while rovers drive. Plans record `metadata.physics` (turns, climb, descent, fallout steps, vent crossings), returned by `GET /explain/plan/{id}` and given to Claude with the wind and vent forecasts. Frontend: `lib/physics.ts`, fallout dots and vent pressure rings on the 2D map with forecast and fallout lines in the hover card, Wind and Next eruption stats on the Map tab, plumes that lean and drift with the wind in 3D plus a wind chip in the scene HUD, a Terrain physics row in the Explain tab. Also fixed: a plan loop whose last activity was a sample at an already-reached objective never committed the final rover save, so the rover stayed `sampling` with the old sample count. Screenshots `40.MissionTerrainPhysics.png`, `41.Mission3DWindPlumes.png`; 03, 04, 06–15, 20, 21 and 37–39 re-captured.
- [x] **Stage 8: trained RL policy and planner benchmark**
  - **Benchmark:** `make benchmark` (`backend/tools/benchmark.py`) runs A*, the heuristic RL policy and the trained policy on a fixed set of seeded environments and objective sets, without the database, and reports success rate, steps, battery and hazard exposure as a Markdown table.
  - **Training:** `make train-rl` fits a small model with NumPy only (no new ML dependency) on per-cell features, trained to imitate A*'s cost-to-go on generated environments. The weights are committed as JSON under `services/planning_service/policies/`.
  - **Planner:** `RLPlanner._value()` uses the trained model when `RL_POLICY=trained`, otherwise the heuristic, and the plan records which one ran.
  - **Tests:** deterministic training on a tiny set; the trained policy's success rate on the benchmark seeds is at least the heuristic's.
  - **Delivered as:** `services/planning_service/policy.py` (`FeatureField`: six features from 2D prefix sums — distance, distance × corridor terrain cost, distance × corridor blocked share, impassable neighbours, climb to the goal, own terrain cost; `cost_to_go`, a reverse Dijkstra over A*'s planning cost without turns; `fit`, closed-form ridge on standardised features; `ValueModel` JSON with the fit's MAE and R²; `train`), weights in `policies/value_v1.json` (40 maps `train-NN`, 24 000 cells, R² 0.962, MAE 1.2), `tools/train_rl.py` (`make train-rl`, byte-identical reruns) and `tools/benchmark.py` (`make benchmark`: 20 maps `bench-NN`, 3 objectives, 8 synthetic hazard marks each; success, steps, battery, hazard exposure, plan ms). `RLPlanner` takes `RL_POLICY` (default `trained`) or `PlanRequest.rl_policy`; the trained policy steps to the neighbour with the lowest planning cost + hazard + ĥ. Plans record `metadata.policy` / `policy_kind`, step rationales name the policy and Claude's context includes it. `GET /api/v1/planning/policies` (declared before `/{plan_id}`). Frontend: `useRlPolicies`, `lib/planner.ts::plannerLabel` (`rl · trained` badges on the rover card and Explain tab), the RL option's tooltip names the default policy and the model's fit; the segment itself still reads "RL", so no existing screenshot changes. Result with the defaults: A* 100 % / 606 battery / 0.39 exposure, heuristic RL 90 % / 2112 / 11.25, trained RL 100 % / 604 / 1.28 (see [Mission Planning → Benchmark](mission-planning.md#benchmark)).

---

## Features Backlog

Features grounded in real planetary rover operations software (MER, MSL Curiosity, Mars 2020 Perseverance and proposed ocean-world mission concepts). All fourteen are implemented: the six marked ★ in V4, the other eight in V5 (see the Roadmap above). Each entry describes what was built. Ideas from the original proposals that were not built then were delivered in [V7](#v7--autonomy-depth-exploration-and-simulation-fidelity-complete).

---

### 🤖 Rover Autonomy & Self-Directed Operations

#### ★ 1. AEGIS-style Onboard Target Selection — ✅ Implemented
Real precedent: Perseverance uses AEGIS (Autonomous Exploration for Gathering Increased Science) to pick and fire on science targets without an Earth uplink. Here:
- When its objectives run out, a rover scores every passable cell (science value 40 %, unexplored 30 %, collectable sample 15 %, elevation 10 %, distance 5 %) and checks the best one is reachable.
- A per-rover **autonomy level**: `supervised` (propose the target and wait for approval), `semi_autonomous` (self-direct within revealed terrain), `fully_autonomous` (any reachable cell, including fog).
- Rovers **generate their own objectives**, up to `AEGIS_MAX_AUTO_OBJECTIVES`.

#### 2. Resource-Aware Mission Scheduling (MEXEM / SEQGEN-style) — ✅ Implemented
JPL's SEQGEN tool schedules activities around resource windows. Here:
- A **resource budget** per rover: sample cache slots, drive steps per sol and a battery reserve.
- The rover **defers** an activity to the next sol (resting to recharge) when it would exceed the step budget or the reserve, and **refuses** one that can never fit (full cache, or a cost larger than the battery above the reserve), instead of failing mid-execution.
- **Sol planning**: every plan carries a forecast of how its steps split into sols; the Timeline shows sol lanes with rest notches.

#### ★ 3. Fault Protection System (FPS) — ✅ Implemented
Every real rover has a tiered fault response system (modelled on Curiosity's FPS):
- **Fault rules** per anomaly type and repeat count: retry, reverse to the previous cell, replan around the hazard, continue, or safe mode (see [Autonomy → Anomaly Behavior](autonomy.md#anomaly-behavior)).
- **Safe mode** on critically low battery, a persistent stuck wheel or comm loss, or a hazard with no route around it; the rover waits for ground to resolve the anomaly.

#### 4. Opportunistic Science — ✅ Implemented
Rovers deviate slightly from their planned path to collect a sample or survey a high-science feature, without waiting for a ground command:
- A **deviation budget** (max cells off the route, 0–5 per rover, default 3), changed through the uplink.
- A detour must leave a battery reserve after the rest of the plan and rejoins the route before the next non-move step.
- Deviations are logged as `opportunistic_science` telemetry, marked on the Timeline and listed in the Explain tab, and Claude can explain why the rover deviated.

---

### 🗺️ Planning & Path Intelligence

#### 5. Dynamic Replanning with Shared Hazard Maps — ✅ Implemented
- Every terrain-caused anomaly adds a penalty to a **hazard map** shared by the mission's fleet, spread a little to the neighbouring cells.
- The map is persisted, so it survives replans and restarts, and is shown as an overlay on the 2D and 3D maps.
- Every planner (A*, RL, multi-agent coordinator, FPS, AEGIS, ground targets, detours) adds the penalty, so Rover 2 avoids cells that caught Rover 1. A rover already driving reroutes when a new mark lands on the stretch ahead.

#### ★ 6. Communication Windows & Uplink Scheduling — ✅ Implemented
Enceladus is ~1.3 billion km from Earth, a fundamental operational constraint:
- Configurable **comm windows**: one opens every `COMM_SLOT_SECONDS` and stays open for `COMM_WINDOW_DURATION_SECONDS` (60 s and 15 s by default).
- Ground commands issued outside a window are held in an **uplink queue** and delivered when the next one opens; the status bar counts down to it.
- Rovers execute their onboard plan autonomously between windows; only ground intervention is gated.
- The Timeline shows comm windows as bands, so events can be read against ground availability.

#### ★ 7. Science Value Map & Coverage Optimisation — ✅ Implemented
- Each cell carries a **science value** score (higher near geysers, at ice-water interfaces and around craters), recomputed when geysers change state.
- A **science-ROI coordinator** assigns objectives to maximise science per unit of battery, as an alternative to distance-only assignment ("Maximize science").
- A **science heatmap** overlay on the 2D and 3D maps; coverage (cells visited) is reported as an operations KPI.

---

### 🧪 Science Operations

#### 8. Sample Chain of Custody — ✅ Implemented
Real missions track every sample from collection through analysis:
- Samples carry a catalogue code, collection time, location, terrain, nearest-vent distance and a lifecycle state (`collected → analysing → analysed → archived`) with an append-only custody log.
- A **Samples** tab: the registry with filters and sort, the lifecycle, composition results and custody timeline.
- An onboard analysis costs battery and time, runs once the rover is parked, and produces a science event; samples can also be held or archived.
- Claude writes a science brief on the significance of the sample set.

#### 9. Instrument Health Dashboard — ✅ Implemented
Rovers carry science instruments that degrade with use and anomaly events:
- Each rover has a camera, a drill and a spectrometer with a **health percentage** that wears per use and with plume and electronics anomalies.
- A degraded instrument can raise `sensor_fault` anomalies; an offline one is not used until it is recalibrated through the uplink, and each recalibration lowers the recoverable ceiling.
- An **Instruments** tab with health, recommendations and a Claude maintenance brief, plus mini meters on the rover cards.

---

### 🌍 Environment & Simulation Fidelity

#### ★ 10. Dynamic Terrain Events — ✅ Implemented
Enceladus is one of the most geologically active bodies in the Solar System, so the environment changes during a mission:
- **Geyser eruption cycles**: geysers switch between active and dormant, since V7 on predictable pressure cycles that are forecast per vent (planners time vent crossings for dormant spells). Active vents are costly to cross, raise `geyser_proximity` anomalies and drop fallout downwind; dormant ones are cheap to cross and keep their science value.
- **Ice fracture propagation**: crevasses spread to adjacent flat or ice cells, closing off planned routes and forcing a replan.
- **Surface frost**: flat and ice cells cost more to cross during the simulated night (a compressed version of Enceladus's ~33-hour rotation).
- Terrain events are recorded as mission events and appear in the Telemetry tab; the map status bar shows day or night.

#### ★ 11. Fog of War / Terrain Feature Discovery — ✅ Implemented
- Cells start unrevealed until a rover comes within sensor range (`SENSOR_RANGE`, Chebyshev radius).
- The 2D and 3D maps reveal terrain progressively; uncharted cells are drawn dark and featureless, with objectives still marked.
- The science value of a cell cannot be used by detours or semi-autonomous AEGIS until it is revealed, creating an exploration vs. exploitation trade-off.

---

### 📡 Ground Operations

#### 12. Mission Replay & What-If Analysis — ✅ Implemented
- Missions save **checkpoints** automatically (plan start, each sol end, completion) or on demand.
- "What if the fleet had been planned differently from here?": branch a new mission from a checkpoint with another strategy or budget, run it, and **compare** the outcomes side by side with KPI deltas.
- Useful for post-mission analysis, operator training and comparing planner performance. The Timeline and the 3D view both replay the recorded traverse.

#### 13. Operations Metrics Dashboard — ✅ Implemented
Real missions track engineering and science efficiency KPIs:
- **Science return rate**: samples collected per full battery charge consumed.
- **Plan adherence**: share of executed commands that were planned, as opposed to onboard detours, reroutes and replans.
- **Uptime**: share of operating time rovers were not stuck, out of contact or in safe mode.
- **Terrain coverage**: share of grid cells visited at least once, and **science coverage** (V7): the share of charted science value that rovers have reached, with a per-cell exploration map.
- Shown on every mission card and in the Operations metrics panel on the Dashboard.

#### 14. Multi-Mission Fleet View — ✅ Implemented
Simultaneous oversight of every active mission on a **Fleet** page:
- Mini-maps of every active mission with live rover positions and trails.
- A cross-mission summary: rovers by state, pending anomalies, science events, queued uplinks and mean battery.
- An alert roll-up of pending anomalies across all missions, with one-click navigation to the affected mission.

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

All eight items are implemented. They were ordered by a mix of implementation cost and payoff: small, self-contained additions to existing systems first; multi-mission and checkpoint/branching infrastructure last, since both needed new cross-cutting plumbing.

| Priority | Feature | Rationale |
|---|---|---|
| 1 | ~~Sample Chain of Custody (#8)~~ ✅ | Small, self-contained extension of the existing sample-collection mechanic; immediate visible science-ops payoff |
| 2 | ~~Opportunistic Science (#4)~~ ✅ | Builds directly on the AEGIS autonomy work shipped in V4; scoped to a deviation-budget check in the executor |
| 3 | ~~Dynamic Replanning with Shared Hazard Maps (#5)~~ ✅ | Meaningfully improves the multi-agent coordination in place since V3; moderate complexity, no new subsystems |
| 4 | ~~Instrument Health Dashboard (#9)~~ ✅ | Adds depth to the existing anomaly / `sensor_fault` system; additive UI, no changes to the core execution loop |
| 5 | ~~Operations Metrics Dashboard (#13)~~ ✅ | Pure aggregation over data already collected (telemetry, anomalies, objectives); low risk, high stakeholder visibility |
| 6 | ~~Resource-Aware Mission Scheduling (#2)~~ ✅ | Bigger structural change: touches the planner and adds sol-level scheduling |
| 7 | ~~Multi-Mission Fleet View (#14)~~ ✅ | Needed new cross-mission aggregation endpoints; valuable but orthogonal to the per-mission core loop |
| 8 | ~~Mission Replay & What-If Analysis (#12)~~ ✅ | Highest cost: needed a mission / rover / environment checkpoint system and branching re-simulation |

### V7 Priority Summary

All eight stages are implemented, in this order: a data-loss bug first, then small rule and presentation changes, then new write paths, with the physics and the trained planner last because they touch the most code.

| Priority | Feature | Rationale |
|---|---|---|
| 1 | ~~Shared live environment~~ ✅ | A data-loss bug in every multi-rover mission, and a prerequisite for environment editing and the physics stage |
| 2 | ~~Uplink delivery estimates~~ ✅ | Smallest item; the schedule is already deterministic, so it is mostly presentation |
| 3 | ~~Anomaly-rate safe mode and slope rules~~ ✅ | Pure Fault Protection rules plus one counter; no new subsystem |
| 4 | ~~Contact watchdog~~ ✅ | A new background task, uplink kind and two events; it also catches loops that die silently |
| 5 | ~~Exploration map and science coverage~~ ✅ | Built from data already recorded (reveals, paths, samples); a new overlay and KPI |
| 6 | ~~Per-mission environment editing~~ ✅ | A new write path into live terrain, with validation and replanning; needs stage 1 |
| 7 | ~~Physics-based terrain~~ ✅ | Touches planning cost, battery, terrain events and 3D at once; needs a migration |
| 8 | ~~Trained RL policy and planner benchmark~~ ✅ | Highest cost: a training pipeline, committed weights and a benchmark harness |

### Not yet built

Everything previously listed here was delivered in V7 above. Smaller candidates:

- **Schema drift:** four columns (`checkpoints.label`, `.summary`, `.state`, `hazard_marks.rover_name`) are nullable in the migrations but `NOT NULL` in the models; a migration could tighten them (`uv run alembic check` lists them).
- **Frontend config type-check:** `vite.config.ts` uses Node globals without `@types/node`, so `tsc -p tsconfig.node.json` reports errors (the build does not check that file).

Larger directions (CI, richer communication models, ROS 2 integration and others) are in the README's [Potential Future Work](../README.md#potential-future-work).

## Contributor / Agent Instructions

See [`../CLAUDE.md`](../CLAUDE.md) for repository-specific contribution and AI-agent instructions, including package-management, testing, and documentation-update conventions.
