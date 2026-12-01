# CLAUDE.md — Agent Instructions for Enceladus Mission Control

This file tells Claude Code how to work in this repository. Read it before making any changes.

---

## Project Layout

```
space-missions-control-center/
├── backend/          Python / FastAPI (uv-managed)
├── frontend/         React + TypeScript (npm / Vite)
├── infra/            Docker Compose stack
├── Makefile          All developer commands (single source of truth)
├── README.md         Human-facing documentation
└── CLAUDE.md         This file
```

---

## Mandatory Documentation Rule

**After every change that affects developer workflow, update the relevant docs before considering the task done.**

| What changed | What to update |
|---|---|
| New `make` target or modified command | `Makefile` + `docs/development.md` → Make Targets + the Developer Commands table in `README.md` |
| New backend dependency (`uv add`) | `backend/pyproject.toml` (automatic) + Prerequisites in `docs/development.md` / `README.md` if it's a new tool |
| New frontend dependency (`npm install`) | `frontend/package.json` (automatic) + Prerequisites if it adds a new tool |
| New API endpoint | `docs/api-workflows.md` → a workflow example + Important API Groups table; the REST paragraph in `README.md` |
| New environment variable / config key | `backend/.env.example` + `docs/development.md` → Configuration |
| New service or major module | `README.md` → Project Structure tree, System Architecture diagram and Core Services table; `docs/architecture.md` → overview diagram + Service Responsibilities |
| New domain model | `docs/architecture.md` → Domain Models table |
| New anomaly type | `docs/autonomy.md` → Anomaly Behavior table |
| New planner type | `docs/development.md` / `docs/mission-planning.md` → Adding a Planner |
| New telemetry / event type | `docs/digital-twin.md` → Telemetry table; `docs/architecture.md` → persisted events list |
| Feature completed | `README.md` → Highlights, the Mission Control UI section and Key Capabilities; `docs/development.md` → Roadmap (`[ ]` → `[x]`) + Features Backlog "✅ Implemented"; CLAUDE.md current state |
| New future work planned | `docs/development.md` → Not yet built + CLAUDE.md → Possible future work |
| Dev workflow changes | `README.md` → Quick Start; `docs/development.md` |
| Visible UI change | Re-capture affected screenshots in `images/` (dark) and `images/light/` (light) at 1600×1000; use `?theme=light` and `?tab=<id>` URLs |

Docs-only fixes (typos, clarifications) do not require code changes.

---

## Package Management

### Backend — always use `uv`, never `pip`

```bash
# Add a dependency
cd backend && uv add <package>

# Add a dev-only dependency
cd backend && uv add --dev <package>

# Sync environment from lock file (after git pull)
cd backend && uv sync

# Run anything in the managed venv
cd backend && uv run <command>
```

Do NOT use `pip install`, `pip freeze`, `pipenv`, or `poetry`.

### Frontend — use `npm`

```bash
cd frontend && npm install <package>
cd frontend && npm run dev | build | lint   # build runs the strict TypeScript check
```

`npm run lint` uses the flat config in `frontend/eslint.config.js` (typescript-eslint recommended, React hooks, React refresh). Keep it free of errors **and warnings**. Don't silence `react-hooks/exhaustive-deps`: to rebuild something only when content changes (3D geometry, textures, the 2 s polls hand back new objects every time), pass the value through `useKeyed(value, key)` (`hooks/useKeyed.ts`; the key must cover everything you read) and depend on the result. A suppression is only for a genuinely one-off effect, with a comment saying why (the camera's mount-only pose in `TerrainScene`, the theme cache key in `useThemeColors`).

---

## Running the Project

Always use `make` targets from the project root — they encode the correct paths and flags.

```bash
make env-check      # verify tools are installed
make install        # uv sync + npm install
make dev            # start backend + frontend
make test           # run all backend tests
make benchmark      # compare A*, heuristic RL and trained RL (Markdown table)
make train-rl       # refit the RL value model (writes policies/value_v1.json)
make docker-up      # start full Docker stack
make help           # full target list
```

Never run backend commands outside the `backend/` directory — `uv` resolves the venv from `pyproject.toml` location.

---

## Code Conventions

### Python (backend)

- **Strong typing everywhere** — all function signatures must have type annotations.
- **Pydantic v2** for all domain models (`model_dump`, `model_validate`, `@computed_field`).
- **Async-first** — all service methods and FastAPI handlers must be `async def`.
- **No comments unless the WHY is non-obvious** — well-named identifiers are documentation.
- **No print() statements** — use `structlog` (`log = structlog.get_logger(__name__)`).
- All new services get a `router.py` (FastAPI), `service.py` (business logic), and optionally `schemas.py` (request models) and `store.py` (persistence).
- New routers must be registered in `main.py` under `app.include_router(...)` with `prefix="/api/v1"`.

### TypeScript (frontend)

- **Strict mode** — `tsconfig.json` has `"strict": true`, honour it.
- All API types live in `src/types/index.ts` — mirror backend Pydantic models.
- Data fetching uses **React Query** hooks in `src/hooks/`.
- Global state uses **Zustand** in `src/store/missionStore.ts`.
- Direct API calls belong in `src/services/api.ts`, not in components.
- **Design system, not ad-hoc styles** — colours come only from CSS tokens in `src/styles/globals.css` (both `[data-theme="dark"]` and `[data-theme="light"]` must be defined for any new token). Never hard-code a hex value for UI chrome; map domain states to tones in `src/theme/semantic.ts`. Terrain colours live in `src/theme/terrain.ts` and are shared by 2D and 3D.
- Build UI from `src/components/ui/primitives.tsx` (`Button`, `Badge`, `Panel`, `Section`, `Field`, `Segmented`, `Meter`, `Stat`, `EmptyState`, …) and the CSS classes beside them. Libraries that need literal colours (Recharts, WebGL) read them via `useThemeColors()`.
- Icons come from `lucide-react`; no emoji in the UI.
- User feedback goes through `toast()` from `src/store/uiStore.ts`; new page actions should also be registered as command-palette commands with `useCommandSet(owner, commands)` (`hooks/useCommandSet.ts`: `run` always calls the latest handler, and the palette re-registers only when labels or disabled flags change) and, where useful, given a shortcut listed in `components/shell/ShortcutsHelp.tsx`.
- 3D code lives in `src/components/three/`; terrain shape and placement must go through `TerrainField` (`heightAt`, `cellToWorld`) so everything stays on the surface. Avoid GLSL reserved words (`active`, `input`, `output`, …) as identifiers.
- Mission workspace code lives in `src/pages/mission/` — one file per tab in `tabs/`; keep `MissionView.tsx` for data and actions only.
- Verify every UI change in **both** themes before considering it done.

---

## Testing

```bash
make test           # all tests
make test-unit      # unit only (fast, no server)
make test-api       # API integration (starts app lifespan)
make test-verbose   # with full output
```

- Every new service method needs at least one test.
- Every new API endpoint needs at least one integration test in `tests/test_mission_api.py`.
- New pathfinding or simulation logic goes in `tests/test_astar.py` or `tests/test_simulation.py`.
- Tests use `pytest-asyncio` in `asyncio_mode = "auto"`.
- API tests trigger the FastAPI lifespan via `app.router.lifespan_context(app)`.
- WebSocket endpoints are tested with a sync test using `fastapi.testclient.TestClient` (httpx's ASGI transport has no WebSocket support); seed data with `tc.portal.call(...)`.
- Gated endpoints: force the uplink window with `monkeypatch.setattr(settings, "comm_window_duration_seconds", …)` (`0.0` closed, `settings.comm_slot_seconds` open) and assert both the delivered and the queued result.
- Terrain is generated from the environment id, so pass a fixed `environment_id` when a test needs particular terrain. Objective cells are never crevasses (`generate_env(keep_passable=…)`), but other fixed cells can be.
- Database start-up (fresh, behind, unversioned databases) is tested in `tests/test_schema.py` against temporary SQLite files via `init_schema(url)`.
- Tests run against a throwaway SQLite **file** (`tests/conftest.py`), not `:memory:`; SQLite file databases use `NullPool` (`core/database.py`) because an aiosqlite connection is bound to the event loop that opened it and pytest-asyncio gives each test its own loop.
- A test that drives a background loop's step by hand (for example `ContactWatchdog.check_once(now=...)`) must stop that loop first, or the real one runs between the test's steps: the watchdog tests call `app.state.watchdog.stop_polling()` in their `client` fixture (bus listeners keep running).
- Background tasks must shut down cleanly inside the lifespan: cancel **and await** them (see `lifespan` in `main.py` and `SimulationService.shutdown()`), and never let a cancellation interrupt a DB write. A task left pending at loop teardown hangs the whole test run.

---

## Event Bus

All rover actions, telemetry, and mission lifecycle events must go through the `EventBus`, never via direct function calls between services.

```python
await self._bus.publish(MissionEvent(
    type=EventType.SOME_EVENT,
    stream=settings.some_stream,
    mission_id=mission.id,
    payload={...},
))
```

The bus is `InMemoryEventBus` by default. Do **not** hard-code Redis anywhere — use `settings.redis_url` and the abstraction in `core/events/`.

---

## Adding a New Feature — Checklist

1. **Domain model** — add/extend in `core/models/`, re-export from `core/models/__init__.py`, mirror type in `frontend/src/types/index.ts`.
2. **Service logic** — `services/<name>_service/service.py`.
3. **API endpoint** — `services/<name>_service/router.py`, register in `main.py`.
4. **Dependency** — add to `api/deps.py` if a new service singleton is needed.
5. **Test** — at minimum one unit test + one API test.
6. **Makefile** — add a target if the feature introduces a new dev command.
7. **README** — update every table that applies (see Mandatory Documentation Rule above).
8. **`.env.example`** — add any new config keys with sensible defaults.

---

## Architecture Constraints (do not violate without discussion)

- All 11 services (mission, planning, simulation, telemetry, explainability, comm, samples, hazards, metrics, fleet, replay) run in **one FastAPI process**. Do not split into microservices.
- Persistent state goes through the repositories in `core/repositories/` (SQLAlchemy async). SQLite is the default `DATABASE_URL`; PostgreSQL is activated by env var. Schema changes need an Alembic migration (`make migrate-create`, then review it): the backend applies pending migrations on every start and stamps fresh databases at head (`core/schema.py`), so a migration that is missing or wrong breaks every existing database, not just yours. `alembic/env.py` imports all models via `core.db_models`; register new ORM modules there.
- Short-lived runtime state (the uplink queue, AEGIS proposals, running plan loops, `SimulationService._live`, the live environments and the contact watchdog's last-heard times) stays in memory by design.
- The event bus abstraction must be preserved: `InMemoryEventBus` by default, `RedisStreamBus` with `USE_REDIS=true`, chosen in `main.py`'s lifespan.
- Rover actions, telemetry and lifecycle events travel on the bus. Services are wired to each other in `main.py`'s lifespan (`wire`, `wire_hazards`) only where one must query another (hazard penalties, uplink counts, whether a rover is executing) or carry out a ground action (the uplink dispatcher, sample analysis holding a rover, replay branches re-planning and running). Keep new wiring to those cases and publish everything else as events.

---

## Current Architecture State (V4, V5, the V6 UI/3D overhaul and V7 complete)

All V1–V4 features are shipped. The system runs as a single FastAPI process with SQLite (dev) or PostgreSQL (prod).

### What is in production
- **Persistence** — SQLAlchemy async ORM + Alembic migrations (`core/db_models/`, `core/repositories/`)
- **Event bus** — `InMemoryEventBus` by default; `USE_REDIS=true` activates `RedisStreamBus`; broadcast pub-sub: each `subscribe()` call gets its own independent queue so multiple concurrent consumers (WebSocket forwarder, DB persist listener) all receive every event without stealing from each other
- **Planning** — A* (`astar.py`), greedy RL value-function (`rl_planner.py`), multi-agent objective distribution (`multi_agent_planner.py`)
- **Physics** — elevation map per environment, slope-adjusted movement cost, temperature-aware anomaly probability
- **Explainability** — structured logs + Claude API streaming SSE (`ANTHROPIC_API_KEY` optional)
- **Frontend shell** — navigation rail (Dashboard, Fleet view, Planner) + status bar (uplink countdown, DSN link, UTC clock), ⌘K command palette, `?` shortcuts overlay, toasts; dark / light / system themes from shared design tokens
- **Frontend pages** — Dashboard (mission KPI strips, Operations metrics panel), Fleet view (`/fleet`), Mission Planner, Mission View, Compare outcomes (`/compare`)
- **Frontend tabs** (mission workspace, `?tab=` in URL, keys `1`–`9`) — Map (hill-shaded 2D SVG, route lines, tracks, science and hazard overlays) · 3D (React Three Fiber heightfield scene with Saturn sky, plumes, fog of war, procedural rovers with rest phases and instrument lights, rover status panel, live detour / reroute marks, chase/mast cameras, send-to-target, 3D replay with sol lanes and checkpoints, Original-tracks layer for branches, quality presets) · Telemetry (filter by rover/type, paginated 50/page, up to 2 000 events) · Charts (per-rover stats + battery area chart) · Timeline (playback with uplink bands, sol lanes, detour markers, checkpoint flags, What-if panel) · Explain (step table + Claude panel side by side: plan analysis or mission briefing) · Anomalies (full history, sort + filter, Claude explanation per anomaly beside the list) · Samples (sample registry, analysis, custody log, Claude science brief) · Instruments (health, recalibration, fault log, recommendations, Claude maintenance brief); resizable side panel with rover cards (instrument meters, sol / budget / cache row), active anomalies and objectives

### V4 (complete)
- **Fog of War** — `Cell.revealed` field; `Grid.reveal_around()` reveals cells in a Chebyshev radius; simulation service reveals cells on spawn and after every move; `CELLS_REVEALED` event published on the bus; frontend polls environment every 2s; 2D and 3D maps render fogged cells as uniform dark blocks; objectives visible as uncharted markers in fog; `FOG_OF_WAR=false` disables globally
- **Fault Protection System** — `FaultProtectionEngine` in `services/simulation_service/fault_protection.py`; called after every anomaly in `_run_plan_loop`; decision table maps anomaly type + streak to CONTINUE / RETRY / REVERSE / REPLAN / SAFE_MODE; `RoverState.SAFE_MODE` added (cyan in UI); safe-mode reason shown in rover panel; anomaly resolution endpoint exits safe mode and resets rover to IDLE; configurable via `FPS_*` env vars
- **Dynamic Terrain Events** — `TerrainEventEngine` in `services/simulation_service/terrain_events.py`; called every sim step; geyser eruption/dormancy cycles (`TERRAIN_GEYSER_*`); ice fracture propagation (`TERRAIN_FRACTURE_PROB_PER_TICK`); Enceladus day/night frost cycle (`TERRAIN_FROST_*`); `Cell.geyser_active` field; `Environment.sim_tick` and `Environment.is_night`; FPS auto-replans on path-blocking terrain changes; 2D/3D maps show dormant geyser colour, frost overlay, and day/night status bar
- **Telemetry richness** — executor emits correct `TelemetryType` per command type (POSITION / SAMPLE_COLLECTED / STATE_CHANGE / HEARTBEAT / COMMAND_ACK); `_event_persist_listener` in `main.py` subscribes to all three bus streams (telemetry, anomaly, mission) and persists anomaly, FPS, terrain, and lifecycle events to the DB so they appear in the Telemetry tab alongside position rows; skips noisy TELEMETRY_EMITTED / CELLS_REVEALED / ROVER_MOVED events
- **Explain tab & Claude context** — `_build_llm_context()` enriched: full step sequence (MOVE runs compressed, non-MOVE steps with target/cost/rationale), objectives with completion status, command-type breakdown, night-cycle state; system prompt updated for bullet-point analysis; Explain tab UI: command-type filter, 30-step pagination, battery cost column, non-MOVE step highlighting
- **Objective completion bug fix** — terrain-replan block in `_run_plan_loop` was missing `continue`, causing `idx += 1` to skip `pending[0]` after every terrain replan (manifested as `return_to_base` not being marked when the new plan had only one step); added `continue`; also added post-loop final objective check as a safety net
- **Science Value Map** — `Cell.science_value: float` field; `compute_science_scores(grid)` in `core/models/environment.py` computes per-cell scores from geyser proximity (Chebyshev decay, max 5.0), ice-water interface bonus (ICE adjacent to geyser, +3.0), and crater proximity (+2.0/+0.75); scores computed at environment generation time (`store.py`) and recomputed after every geyser eruption/dormancy event in `terrain_events.py`; `MultiAgentCoordinator.plan_all()` gains `optimize_science: bool` — when `True` uses science ROI (science_value / battery_cost) instead of travel cost for assignment; `MultiAgentPlanRequest` gains `optimize_science` field; metadata tag `"coordinator"` set to `"greedy_science_roi"` or `"greedy_distance"`; `GET /api/v1/planning/environments/{id}/science-heatmap` exposes raw scores; `GridMap` gains `showScienceOverlay` prop (teal→amber heat gradient); "Science overlay" toggle and "Maximize science" checkbox in MissionView
- **AEGIS Autonomous Target Selection** — `AutonomyLevel` enum (`supervised` / `semi_autonomous` / `fully_autonomous`) on `Rover`; `aegis_objectives_generated` counter; `services/simulation_service/aegis.py` scores all passable cells (science_value 40%, unexplored 30%, sample 15%, geology 10%, distance 5%) and picks the highest-scoring reachable cell via A* reachability check; after plan exhaustion `_run_plan_loop` checks autonomy level: `fully_autonomous`/`semi_autonomous` call `_aegis_extend()` (appends auto `Objective` to mission + re-enters execution loop), `supervised` stores proposal in `_aegis_proposals[rover_id]` and emits `AEGIS_TARGET_PROPOSED`; `PATCH /api/v1/simulation/rovers/{id}/autonomy` · `GET /api/v1/simulation/rovers/{id}/aegis-proposal` · approve/reject endpoints; `AEGIS_MAX_AUTO_OBJECTIVES` env var caps self-generated objectives; `RoverStatus` component shows 3-button autonomy selector + inline proposal approval card polling every 3 s
- **Communication Windows** — new `comm_service` (`services/comm_service/`): `windows.py` is a pure wall-clock schedule (`COMM_SLOT_SECONDS` apart, `COMM_WINDOW_DURATION_SECONDS` long), independent of any mission's sim tick so a queued command is always eventually delivered even if the triggering rover later enters safe mode; `CommWindowService.gate()` executes a ground-control action immediately if the window is open, otherwise queues it as an in-memory `UplinkCommand` (`core/models/comm.py`, keyed per mission) and publishes `UPLINK_QUEUED`; a background task in `main.py` (`_comm_uplink_flusher`, 1s poll) delivers queued commands via `flush_ready()` and publishes `UPLINK_DELIVERED`; gates the ground-intervention endpoints — anomaly resolve/dismiss-all (`telemetry_service`), rover autonomy PATCH, AEGIS approve/reject and (V6) ground-selected targets (`simulation_service`) and (V5) sample analysis (`sample_service`) — all now return `UplinkResult` (`{delivered, uplink, result}`) instead of the bare resolved object; the onboard plan execution loop itself is never gated, only ground intervention on an already-running rover; anomaly-resolution side effects were extracted from the router into `services/telemetry_service/service.py::resolve_anomaly()` so both the direct endpoint and the uplink dispatcher share one implementation; `GET /api/v1/comm/status` and `GET /api/v1/comm/{mission_id}/queue` expose schedule + pending queue; frontend: `useCommStatus`/`useUplinkQueue` hooks, mission-header uplink badge, per-action "queued" notices in `RoverStatus`/`MissionView`, and comm-window bands + an open/closed indicator in the Timeline tab (computed client-side from the same schedule formula against each event's timestamp)

### V6 — UI/UX and 3D overhaul (complete)
Staged; stop after each stage for the user to test, then commit and push to `main` only when the user says so. Full list in `docs/development.md` → Roadmap → V6.
1. ~~Design system and layout~~ (done) — tokens, primitives, shell, command palette, shortcuts, toasts, mission workspace split, 2D map and planner redesign
2. ~~3D terrain and atmosphere~~ (done) — `components/three/`: heightfield terrain, Saturn/starfield sky, day/night lighting with Saturnshine, geyser plumes, shader fog of war, draped routes, beacons and science heatmap, camera presets
3. ~~3D rover and camera modes~~ (done) — `three/Rover3D.tsx` procedural rocker-bogie rover animated from telemetry, wheel ruts, chase/mast cameras with HUD, Send to target via uplink-gated `POST /simulation/rovers/{id}/target` (`UplinkKind.GROUND_TARGET`), 3D anomaly markers, 3D replay (`lib/replay.ts`), quality presets (`three/quality.ts`, High on Apple Silicon)
4. ~~V5 features in 3D~~ (done) — `Rover3D` rest-phase pose + RTG glow, instrument `StatusLight`s and `Sparks` (`lastFault` prop, faults under 15 s old); `RoverHud` (sol, steps/budget, battery vs reserve, cache, instruments; hidden during replay); mast-cam static when the camera is degraded, offline card when offline; `Overlays.tsx::DecisionMarks` (detours and hazard reroutes from `GET /telemetry/events/{id}?types=…`, fading after 12 s live or 14 replay frames) and `GhostTracks` ('Original' layer when `branchOf` is set); the replay bar reuses `SolLanes` / `CheckpointMarkers` from `TimelinePlayer`, with 'Branch from here' → `?tab=timeline&checkpoint=` (read by `MissionView`). Fixed alongside: `Rover.collect_sample()` returns the rover to idle

### V5 (complete)
Features Backlog items, in priority order. Full descriptions in `docs/development.md` → Roadmap → V5 and → Features Backlog; rationale in → V5 Priority Summary.
1. ~~Sample Chain of Custody (#8)~~ (done) — `core/models/sample.py` (`Sample`, `SampleState`, `SampleAnalysis`, `CustodyEntry`; `transition()` enforces `collected → analysing → analysed → archived` and appends custody), `samples` table + `SampleRepository`; the executor registers a sample on every `COLLECT_SAMPLE` (`services/sample_service/analysis.py::new_sample`) and now persists the cleared `has_sample` flag; `services/sample_service/` (router, service, schemas, `analysis.py` deterministic vent-driven chemistry + significance); analysis is uplink-gated (`UplinkKind.ANALYSE_SAMPLE`) and runs as a tracked task that waits until the rover is parked (`SimulationService.is_executing`), holds it (`hold_rover`/`release_rover`, honoured at the top of `_run_plan_loop`), runs one analysis per rover at a time, sets `RoverState.ANALYSING` and draws `SAMPLE_ANALYSIS_COST`; `SampleService.shutdown()` cancels and awaits tasks (a cancelled run still writes its result, shielded); `SAMPLE_ANALYSIS_STARTED/ANALYSED/ARCHIVED` events persisted as `TelemetryType.SCIENCE_EVENT`; Claude subject `samples` with its own system prompt; frontend `tabs/SamplesTab.tsx` + `hooks/useSamples.ts`
2. ~~Opportunistic Science (#4)~~ (done) — `services/simulation_service/opportunistic.py::find_opportunity` (pure; revealed sample / high-science cells within `Rover.deviation_budget` Chebyshev cells of the remaining route window, battery reserve vs rest of plan, rejoin at the closest upcoming waypoint never past the next non-MOVE step) called after each clean MOVE in `_drive_plan`; detour steps carry `payload.opportunistic` (no nested detours; samples get `Sample.opportunistic`); `SimulationService._investigated` (per mission) and `OPPORTUNISTIC_MAX_PER_PLAN` cap repeats; `EventType.OPPORTUNISTIC_SCIENCE` → `TelemetryType.OPPORTUNISTIC_SCIENCE`; `PATCH /simulation/rovers/{id}/deviation-budget` gated as `UplinkKind.SET_DEVIATION_BUDGET`; `SimulationService._live` holds the running loop's `Rover` so ground setters (autonomy, budget) update it instead of being overwritten; deviations exposed via `GET /explain/plan/{id}` (`deviations` + Claude context); UI in `RoverStatus`, `TimelinePlayer` (detour markers), `ExplainTab`, `useMissionNotifications`
3. ~~Dynamic Replanning with Shared Hazard Maps (#5)~~ (done) — `core/models/hazard.py` (`HazardMark`, `HazardCell`, `HAZARD_PENALTY` by anomaly type × `SEVERITY_FACTOR`, `compute_penalties` spreads `HAZARD_SPREAD_FACTOR` to the 8 neighbours, capped at `HAZARD_MAX_PENALTY`), `hazard_marks` table + `HazardRepository`; `services/hazard_service/` (`HazardMapService`: a bus subscriber on the anomaly stream, dedupes by `anomaly_id` because the executor and the plan loop both publish `ANOMALY_DETECTED`; owns one penalty dict per mission that is updated in place and attached to every `Grid` via `Grid.attach_hazards` (private attr, never serialised); `version()` bumps on every change; `start()`/`shutdown()` cancel and await the listener and shielded writes; router `GET`/`DELETE /hazards/mission/{id}`); wired into `PlanningService`/`SimulationService` with `wire_hazards()` (reads only — writes come over the bus); A* adds `grid.hazard_at()` to step cost (`use_hazards=False` for the terrain-only baseline), so A*, RL, multi-agent, FPS, AEGIS, ground targets and opportunistic detours (which skip cells ≥ `HAZARD_REROUTE_THRESHOLD`) all avoid hazards; `AStarPlanner._note_hazards` writes `plan.metadata.hazard_avoidance` (plans now persist `metadata`); `_drive_plan` re-checks the stretch ahead when the map version changes and splices `hazard_reroute.py::find_reroute` (threshold, `HAZARD_REROUTE_MAX_EXTRA_STEPS`, stops before objective / non-MOVE steps), `Rover.hazard_reroutes`, `EventType.HAZARD_MARKED/REROUTED/CLEARED` → `TelemetryType.HAZARD_EVENT`; explain plan adds `hazard_avoidance` + `hazard_reroutes` to the response and Claude context; Alembic `e5f8b2c3d4a7`; frontend `hooks/useHazards.ts`, `GridMap` `hazards`/`showHazardOverlay`, `three/Overlays.tsx::HazardOverlay` (3D layer, key `Z`), Map-tab stat + two-step clear, rover-card reroute badge, toasts, Explain-tab hazard section
4. ~~Instrument Health Dashboard (#9)~~ (done) — `core/models/instrument.py` (`Instrument`, `InstrumentKind` camera/drill/spectrometer, computed `status` nominal/degraded/offline from `INSTRUMENT_DEGRADED_THRESHOLD`/`INSTRUMENT_CRITICAL_THRESHOLD`, `InstrumentReport`), `Rover.instruments` (JSON column, `Rover.instrument(kind)`), `Anomaly.instrument`; `services/simulation_service/instruments.py` holds all rules as pure functions (wear tables per command/terrain/anomaly scaled by `INSTRUMENT_WEAR_SCALE`, `fault_probability` only while degraded so an offline instrument never faults, `maintain` restores up to a ceiling that drops per recalibration, `recommend`); `AnomalyEngine.check` raises `SENSOR_FAULT` for the instrument a command uses (`instrument_for`), the executor applies wear and publishes `INSTRUMENT_STATUS_CHANGED` via `publish_instrument_changes`, refuses `COLLECT_SAMPLE` with an offline drill; `SampleService` refuses analysis with an offline spectrometer and marks degraded results `provisional`; opportunistic detours skip samples/features whose instruments are offline; `SimulationService.instrument_report/validate_maintenance/maintain_instrument`, routes `GET /simulation/rovers/{id}/instruments` and uplink-gated `POST …/instruments/{kind}/maintain` (`UplinkKind.INSTRUMENT_MAINTENANCE`); Claude subject `instruments`; Alembic `f6a9c3d4e5b8`; frontend `tabs/InstrumentsTab.tsx` (key `9`), `hooks/useInstruments.ts`, rover-card mini meters, toasts
5. ~~Operations Metrics Dashboard (#13)~~ (done) — read-only `services/metrics_service/` (`kpis.py` pure functions: `battery_consumed`, `rate_per`, `pct`, `covered_seconds` interval merge, `downtime_intervals`; `service.py` `MetricsService.all_missions/for_mission` aggregates telemetry, anomalies, persisted plan step command ids, samples and the environment; `schemas.py` `MissionMetrics`/`RoverMetrics`/`Deviations`); routes `GET /api/v1/metrics/missions` and `/metrics/missions/{id}`; `telemetry_service.resolve_anomaly(..., bus=)` publishes `SAFE_MODE_EXITED` / `ROVER_STATE_CHANGED` when ground restores a rover (passed by the comm dispatcher) so downtime ends are measured; frontend `hooks/useMetrics.ts`, `lib/metrics.ts` (KPI definitions), KPI strip in `MissionCard`, `components/OperationsMetrics.tsx` panel on the Dashboard, `adherenceTone`/`uptimeTone` in `theme/semantic.ts`
6. ~~Resource-Aware Mission Scheduling (#2)~~ (done) — `core/models/resources.py` (`ResourceBudget`, `SolState`; defaults from `SOL_MAX_STEPS`, `RESOURCE_BATTERY_RESERVE_PCT`, `RESOURCE_SAMPLE_SLOTS`) on `Rover.budget` / `Rover.sol_state` (JSON columns, Alembic `a7b1c2d3e4f5`); pure rules in `services/simulation_service/scheduling.py` (`activity_cost`, `rest_reason`, `can_ever_afford`, `apply_rest`, `plan_sols`); `SimulationService._resource_gate` runs before every activity in both plan loops: defers via `_rest` (`RoverState.CHARGING`, `SOL_REST_SECONDS`, `SOL_RECHARGE`, publishes `SOL_ENDED`/`SOL_STARTED`/`ACTIVITY_DEFERRED`) or refuses via `_refuse` (`ACTIVITY_REFUSED`: full cache — `SampleRepository.count_held`, archive frees a slot — or unaffordable cost); drive steps counted after each completed MOVE; `PlanningService._forecast_sols` writes `plan.metadata.sol_plan`; uplink-gated `PATCH /simulation/rovers/{id}/resource-budget` (`UplinkKind.SET_RESOURCE_BUDGET`, updates `_live`); frontend rover-card resources row + budget selects, Timeline `SolLanes`, Explain sol forecast
7. ~~Multi-Mission Fleet View (#14)~~ (done) — read-only `services/fleet_service/` (`FleetService.overview`, `encode_terrain` one-letter rows with lower case for fog, `wire(comm)` for queued uplink counts; schemas `FleetOverview`/`FleetMission`/`FleetRover`/`FleetAlert`/`FleetSummary`), `GET /api/v1/fleet/overview`; frontend `pages/Fleet.tsx` at `/fleet` (rail link, `G F`, palette), `components/FleetMiniMap.tsx`, `hooks/useFleet.ts` (2 s poll), shared `components/Kpi.tsx`
8. ~~Mission Replay & What-If Analysis (#12)~~ (done) — `core/models/checkpoint.py` (`Checkpoint`, `CheckpointReason`), `checkpoints` table + `CheckpointRepository` (list defers the large `state` column), `Mission.branch_of` / `branch_checkpoint_id` (Alembic `b8c2d3e4f5a6`); `services/replay_service/` (`ReplayService`: bus listeners on the mission and telemetry streams capture snapshots on `PLAN_EXECUTION_STARTED` / `SOL_ENDED` / `MISSION_COMPLETED`, shielded writes, cancel+await on shutdown; `branch()` clones state with fresh ids and re-plans via the wired planning service, then `simulation.run_plan`; `compare()` builds KPI deltas from `MetricsService` and maps via `fleet_service.encode_terrain`); mission delete removes checkpoints; frontend `components/WhatIfPanel.tsx` beside the Timeline (`.timeline-layout`), checkpoint flags in `TimelinePlayer`, `pages/Compare.tsx` at `/compare`, `hooks/useReplay.ts`, branch banner in `MissionHeader`, `what-if` badge on `MissionCard`. Also fixed while building it: FPS replans now keep `COLLECT_SAMPLE` at sample objectives (`fault_protection._replan_commands`), and plan loops re-read the mission before marking objectives (`SimulationService._refresh_mission` / `_mark_reached`) so concurrent rovers no longer overwrite each other's completions or report the mission complete twice — never save a plan loop's stale `Mission` copy without refreshing it first. FPS replans are scoped to the rover's own objectives (`SimulationService._replan_scope`, from `plan.metadata.assigned_objectives` plus AEGIS objectives the rover created; all objectives for uncoordinated plans), and `_replan_commands` returns `[]` (stop) rather than `None` (safe mode) when nothing is left in scope

### V7 — autonomy depth, exploration and simulation fidelity (complete)
Staged like V6: stop after each stage for the user to test, then commit and push only when the user says so. Full plan in `docs/development.md` → Roadmap → V7 and → V7 Priority Summary.
1. ~~Shared live environment (bug fix)~~ (done) — `services/simulation_service/live_env.py::LiveEnvironments` (`SimulationService._envs`): one `Environment` per mission shared by every running plan loop (`acquire`/`release` per rover), a wall-clock mission terrain clock (`tick_due`, one tick per `SIM_STEP_DELAY_SECONDS`), and a terrain-change log each loop reads through its own cursor (`unseen`) so another rover's tick still triggers its path-blocked check; ticks go through `SimulationService._terrain_step`. Any code that reads or writes a mission's environment while rovers may be driving must use `self._envs.current()` / `self._envs.save()`, never a fresh `EnvironmentRepository().get()` copy. Do not add a Python lock around saves (it deadlocks against SQLite's write lock). Also fixed: `environments.sim_tick` / `is_night` are now persisted (Alembic `c9d4e5f6a7b8`)
2. ~~Uplink delivery estimates~~ (done) — `UplinkCommand.estimated_delivery_at` / `delivery_attempts` / `last_error`, from `comm_service/windows.py::next_delivery_at` (next window opening, or the next flusher poll, `FLUSH_POLL_SECONDS`, after a failed attempt while the window is open; no light delay, since delivery does not apply one); `comm.uplink_queued` carries the estimate. Frontend `lib/uplink.ts`, `hooks/useNow.ts`, `components/UplinkEta.tsx` (live "delivers in m:ss"): mission-header badge, rover-card queued list, Samples / Instruments badges, 3D queued targets, queued toasts, Timeline band ticks (expected and delivered)
3. ~~Anomaly-rate safe mode and slope-aware wheel-stuck~~ (done) — `FaultProtectionEngine.handle` counts medium-or-worse anomalies into `SolState.anomalies_this_sol` (reset by `apply_rest` and by the ground safe-mode exit); `_decide` checks `FPS_SOL_ANOMALY_LIMIT` first (0 = off), then a first `wheel_stuck` at |elevation| ≥ `FPS_STEEP_SLOPE` returns `REVERSE` with `replan_after`, which both plan loops honour via `_replan_after_reverse`; `SolState.anomaly_limit` is a computed field for the rover-card chip (shown once the count is above 0)
4. ~~Contact watchdog~~ (done) — `services/telemetry_service/watchdog.py::ContactWatchdog` (part of the telemetry service): onboard-event allowlist on the bus sets last-heard per rover; `check_once(now)` every second flags rovers that should transmit (plan loop driving them, or `moving`/`sampling`; never charging, analysing, safe mode, error) after `WATCHDOG_TIMEOUT_SECONDS` counted from max(last heard, expected-since); publishes `rover.contact_lost` / `rover.contact_restored` (`state_change` telemetry) and gates `UplinkKind.CONTACT_RECOVERY`, delivered by `SimulationService.recover_contact` (leaves a live loop alone, resumes a dead one); restore cancels an undelivered recovery (`CommWindowService.cancel`). `GET /telemetry/contact/{mission_id}`, fleet `out_of_contact`, downtime via `kpis.paired_intervals`; frontend `hooks/useContact.ts`, rover card / header / fleet badges, toasts. The watchdog shuts down before the simulation service
5. ~~Exploration map~~ (done) — `services/metrics_service/exploration.py` (pure: levels 0 uncharted … 4 analysed, `science_coverage_pct` = science value of traversed or sampled cells over all charted science value), `GET /metrics/missions/{id}/exploration` (`ExplorationMap`, rows of digits), `MissionMetrics.science_coverage_pct` (also a Compare KPI); frontend palette in `theme/terrain.ts` (`EXPLORATION_LEVELS`), `useExploration`, GridMap overlay + Map-tab checkbox and stat, `three/Overlays.tsx::ExplorationOverlay` ("Explore" chip), key `E` in 2D and 3D, mission-card "Sci cov" and an Operations-panel column
6. ~~Per-mission environment editing~~ (done) — `SimulationService.edit_environment` behind `PATCH /missions/{id}/environment/cells` (not uplink-gated: simulation authoring); validates the whole batch first (finished missions, base / rover / objective cells kept passable, no sample in a crevasse, geyser state only on geysers), merges same-cell edits per field, recomputes science scores and geyser lists, writes the live environment when rovers drive and records `terrain.edited` changes (`blocks` for a new crevasse or active vent) that the plan loop's path-blocked check treats like a fracture; frontend `lib/terrainEdit.ts`, `components/TerrainEditor.tsx`, Map-tab button, `⇧T`
7. ~~Physics-based terrain~~ (done) — pure rules in `core/models/physics.py`, used by every planner, battery estimate, the executor and the terrain engine (never compute a move cost from the cell alone: use `drive_units` / `drive_battery` / `path_battery` for battery and `planning_cost` for planners, passing the previous cell for the turn): directional slope (`PHYSICS_UPHILL_COST` / `_DOWNHILL_RELIEF` / `_DOWNHILL_FLOOR`; `Cell.terrain_cost` replaced `movement_cost`), turn cost (`PHYSICS_TURN_COST`; A* state is (cell, heading), `astar(..., came_from_cell=, ticks_elapsed=)`), fallout planning cost; `TERRAIN_GEYSER_MODEL=pressure|random` with `Cell.geyser_pressure`, per-vent seeded rate and phase, computed `Environment.geyser_forecast`, forecast-aware vent pricing (`erupting_near`, `TERRAIN_GEYSER_FORECAST_MARGIN`) and `SimulationService._blocks_route` (an eruption the rover outlives before arriving does not block); `Environment.wind` (`environments.wind`, Alembic `d1e2f3a4b5c6`), drift → `terrain.wind_changed`, `Cell.fallout` via `compute_fallout` (recompute after any vent or wind change, including edits), fallout `geyser_proximity` anomalies and camera wear; legacy environments get seeded wind and vent phases on read; `GET /missions/{id}/environment` serves the live environment; `plan.metadata.physics`. Frontend `lib/physics.ts`, map pressure rings / fallout dots / Wind and Next eruption stats, wind-leaning 3D plumes and HUD chip, Explain-tab Terrain physics row. Also fixed: `_run_plan_loop` commits after the plan so a final sample's rover save is not rolled back
8. ~~Trained RL policy and planner benchmark~~ (done) — `services/planning_service/policy.py` (features from prefix sums, A* cost-to-go targets by reverse Dijkstra, closed-form ridge, `ValueModel` JSON), weights in `services/planning_service/policies/value_v1.json`; `backend/tools/train_rl.py` (`make train-rl`, deterministic, retrain after changing physics defaults) and `backend/tools/benchmark.py` (`make benchmark`, seeds `bench-NN` disjoint from `train-NN`); `RL_POLICY=trained` (default) or `heuristic`, overridable per request (`PlanRequest.rl_policy`); plans record `metadata.policy_kind`; `GET /api/v1/planning/policies` must stay declared before `GET /planning/{plan_id}`. Frontend `useRlPolicies`, `lib/planner.ts::plannerLabel`. Tests in `tests/test_policy.py` require the trained policy to succeed at least as often as the heuristic on the benchmark seeds

### Possible future work
Beyond V7: see `docs/development.md` → Not yet built and the README's Potential Future Work. Add new items there.
