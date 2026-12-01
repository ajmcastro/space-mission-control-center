# Architecture

[← Back to README](../README.md)

## Overview

Enceladus Mission Control Center is a full-stack autonomous mission-control simulation. A React/TypeScript frontend communicates with a unified FastAPI backend using REST, WebSockets, and Server-Sent Events (SSE). The backend separates the following responsibilities while sharing domain models, repositories, persistence and an abstract event bus: mission lifecycle, planning, simulation, telemetry, explainability, communication windows, sample custody, the shared hazard map, operations metrics, the fleet view and mission replay.

```text
┌──────────────────────────────────────────────────────────────────────┐
│                          Frontend (React + TS)                        │
│ Dashboard · Fleet · Planner · Compare · Map (2D/3D) · Telemetry ·   │
│ Charts · Timeline + What-if · Explain · Anomalies · Samples ·        │
│ Instruments                                                          │
└───────────────────────────┬──────────────────────────────────────────┘
                            │ REST + WebSocket + SSE
┌───────────────────────────▼──────────────────────────────────────────┐
│                         FastAPI Backend                              │
│                                                                      │
│ mission_service   planning_service   simulation_service              │
│ telemetry_service   explainability_service   comm_service            │
│ sample_service   hazard_service   metrics_service                    │
│ fleet_service    replay_service                                      │
│                                                                      │
│                  Abstract Event Bus                                  │
│          InMemoryEventBus ↔ RedisStreamBus                           │
└──────────────────────┬──────────────────────────┬────────────────────┘
                       │                          │
                       ▼                          ▼
            Redis Streams (optional)   SQLite (dev) / PostgreSQL
```

## Domain Models

| Model | Description |
|---|---|
| `Mission` | Top-level mission container: status, objectives, rover list |
| `Objective` | Typed goal with target coordinates and priority |
| `Rover` | Digital twin: position, battery, state, path history, autonomy level, deviation budget, detour and hazard-reroute counts, science instruments, resource budget and sol state |
| `Plan` | Ordered command sequence produced by a planner, with metadata (coordinator, hazard avoidance, sol forecast, route physics) |
| `PlanStep` | Command plus battery estimate and rationale |
| `Command` | Typed action: `MOVE`, `COLLECT_SAMPLE`, `TRANSMIT`, `WAIT`, `CHARGE` or `ABORT` |
| `TelemetryEvent` | Timestamped rover/mission event |
| `Anomaly` | Detected failure with type, severity, and recovery information |
| `Environment` | Grid world with terrain, geysers, temperature and pressure, plus the simulation tick, day/night state, wind and (computed) per-vent eruption forecasts |
| `Grid` / `Cell` | Terrain representation with terrain cost, elevation, geyser state and pressure, plume fallout, reveal state and science value; the mission's hazard penalties are attached to the grid at planning time |
| `Wind` / `GeyserForecast` | The mission wind (direction it blows toward, speed, tick of the last change) and one vent's forecast (state, pressure, next change and next eruption ticks, seconds until it); driving and vent rules are pure functions in `core/models/physics.py` |
| `UplinkCommand` | Ground command queued until an uplink window opens, with its estimated delivery time and failed delivery attempts |
| `Sample` | Registered sample: catalogue code, rover, site, terrain, vent distance, sim tick, lifecycle state, analysis and chain of custody |
| `SampleAnalysis` | Onboard instrument results (water ice, salinity, silica, organics, phosphate, H₂, pH), significance 0–10 and habitability flags |
| `CustodyEntry` | One custody-log entry: time, state, actor and note |
| `HazardMark` | One terrain-caused anomaly on the shared hazard map: cell, anomaly type, severity, rover, penalty |
| `Instrument` | A science instrument (camera, drill, spectrometer): health, recoverable ceiling, uses, faults, recalibrations; status nominal / degraded / offline |
| `Checkpoint` | Full mission snapshot (environment, rovers, objectives, samples, hazard marks) with a reason and label; `Mission.branch_of` / `branch_checkpoint_id` link a what-if branch to its source |
| `ResourceBudget` / `SolState` | Per-rover budget (sample slots, drive steps per sol, battery reserve) and position in the working day (sol, steps this sol, rests, deferrals, refusals) |
| `HazardCell` | Aggregated hazard at a cell: planning penalty, mark count, anomaly types and reporting rovers |

## Service Responsibilities

| Service | API prefix | Responsibility |
|---|---|---|
| Mission | `/api/v1/missions` | Mission CRUD, lifecycle, objectives, environment/elevation generation; serves the environment (the live one while rovers drive) and the terrain editor endpoint |
| Planning | `/api/v1/planning` | A*, RL (heuristic or trained value-model policy, `policy.py`), multi-agent planning, science-value optimization; offline tools in `backend/tools/` (benchmark, training) |
| Simulation | `/api/v1/simulation` | Rover spawn, plan execution, anomalies, FPS, AEGIS, opportunistic science, hazard reroutes, instrument health and recalibration, terrain events; owns the live environment that a mission's running rovers share, and applies terrain-editor changes to it (served under `/api/v1/missions/{id}/environment/cells`) |
| Telemetry | `/api/v1/telemetry` | Event history, WebSocket streaming, anomaly resolution, the contact watchdog |
| Explainability | `/api/v1/explain` | Structured decision context and Claude streaming explanations |
| Communications | `/api/v1/comm` | Communication-window schedule and queued uplinks |
| Samples | `/api/v1/samples` | Sample registry and summary, uplink-gated onboard analysis, archiving |
| Replay | `/api/v1/replay` | Mission checkpoints (captured from bus events or on demand), what-if branches cloned from a checkpoint and re-planned, and side-by-side comparison |
| Fleet | `/api/v1/fleet` | Read-only snapshot of every active mission: compact terrain maps with live rover positions and trails, a cross-mission resource summary and an alert roll-up |
| Metrics | `/api/v1/metrics` | Read-only operations KPIs per mission (science return, plan adherence, uptime, coverage, science coverage) aggregated from telemetry, anomalies, plans, samples and the environment, and the per-cell exploration map |
| Hazards | `/api/v1/hazards` | Shared per-mission hazard map built from anomaly events; penalties used by every planner |

## Backend Layers

The backend follows a layered structure:

```text
FastAPI routers
      │
      ▼
Service / domain logic
      │
      ├──────── Planning / simulation engines
      │
      ▼
Repositories
      │
      ▼
SQLAlchemy ORM
      │
      ▼
SQLite (development) / PostgreSQL
```

Pydantic domain models remain API-facing while SQLAlchemy models represent persistence. Repository classes perform the translation between those layers.

## Event-Driven Architecture

The event bus is abstracted behind `core/events/bus.py`.

Two implementations are available:

- `InMemoryEventBus` — default lightweight development implementation.
- `RedisStreamBus` — Redis Streams implementation enabled with `USE_REDIS=true`.

The in-memory implementation uses broadcast pub/sub semantics: each subscriber receives an independent copy of the event stream. This prevents concurrent consumers such as WebSocket forwarding and persistence listeners from stealing messages from one another.

A background event-persistence listener subscribes to telemetry, anomaly, and mission streams and persists important operational events, including:

- anomalies;
- FPS decisions;
- terrain changes (eruptions and dormancy, fractures, frost, wind changes);
- mission lifecycle events;
- sample analysis and archive events (stored as `science_event` telemetry);
- opportunistic science detours (stored as `opportunistic_science` telemetry);
- hazard-map marks, reroutes and clears (stored as `hazard_event` telemetry);
- instrument status changes and recalibrations (stored as `instrument_event` telemetry);
- sol ends and starts, deferred and refused activities (stored as `sol_event` telemetry);
- contact lost and restored, from the contact watchdog (stored as `state_change` telemetry);
- terrain-editor changes (`terrain.edited`, stored as `mission_event` telemetry).

The hazard service has its own subscriber on the anomaly stream: it turns each `anomaly.detected` into a hazard mark (deduplicated by anomaly id, since the executor and the plan loop both publish it).

If Redis is configured but unavailable, the application falls back to the in-memory bus and logs a warning.

## Persistence

Local development uses SQLite by default. PostgreSQL can be selected through `DATABASE_URL`.

SQLAlchemy asynchronous sessions provide persistence and Alembic manages schema migrations. On startup, `core/schema.py` creates a fresh database from the ORM models (stamped at the latest revision) or applies pending migrations to an existing one, so a clone or a `git pull` needs no manual database step. See [Development → Database and Migrations](development.md#database-and-migrations).

Short-lived runtime state stays in memory by design: the uplink queue, AEGIS proposals, running plan loops, the live environments rovers share and the contact watchdog's last-heard times.

```bash
make migrate
make migrate-create MSG="describe schema change"
make migrate-rollback
make migrate-history
```

## Frontend Architecture

The frontend is built with React and TypeScript and uses:

- Vite for development/build tooling;
- TanStack Query for server-state queries and mutations;
- Zustand for global mission state;
- Axios for REST access;
- WebSockets for telemetry;
- SSE for streamed Claude explanations;
- Recharts for telemetry visualization;
- Three.js / React Three Fiber / Drei for 3D terrain;
- Lucide icons and self-hosted Inter / JetBrains Mono fonts (Fontsource).

Major UI surfaces:
- **Pages:** the Dashboard (with mission KPI strips and the Operations metrics panel), the Fleet view (`/fleet`), the Mission Planner, the Mission View and Compare outcomes (`/compare`).
- **Mission View tabs:** 2D map (science, hazard and exploration overlays, vent pressure and fallout, wind and eruption forecast, terrain editor), 3D terrain, telemetry, charts, timeline playback with the What-if panel, explainability, anomaly history, the sample registry and instrument health.

### Design system

All colour comes from CSS custom properties defined per theme in `src/styles/globals.css` (`<html data-theme="dark|light">`). Components never hard-code a theme-specific colour:

| Layer | Location | Purpose |
|---|---|---|
| Tokens | `styles/globals.css` | Surfaces, text, accent, semantic tones (`--c-ok`, `--c-warn`, `--c-danger`, …), rover palette (`--rover-1..4`), shadows; component classes (`.btn`, `.badge`, `.panel`, `.tabs`, `.dtable`, …) |
| Semantic mapping | `theme/semantic.ts` | Maps domain states to tones: rover state, mission status, anomaly severity, autonomy level; anomaly and objective icons |
| Terrain palette | `theme/terrain.ts` | Physical surface colours shared by the 2D and 3D maps (identical in both themes), hill shading, science heatmap, exploration levels, fallout and vent-pressure colours |
| Primitives | `components/ui/primitives.tsx` | `Button`, `Badge`, `Panel`, `Section`, `Field`, `Input`, `Select`, `Segmented`, `Meter`, `Stat`, `EmptyState`, `Callout`, `Pagination`, … |
| Literal colours | `hooks/useThemeColors.ts` | Resolved token values for libraries that cannot read CSS variables (Recharts, SVG presentation attributes, WebGL) |

`hooks/useTheme.ts` stores the preference (`dark`, `light` or `system`) in `localStorage`; `?theme=light|dark` in the URL overrides it without persisting (used for screenshots).

### Application shell and UI state

- `components/shell/AppShell.tsx` — navigation rail, top status bar (uplink window countdown, DSN link, UTC clock), global hotkeys and global commands.
- `components/shell/CommandPalette.tsx` — ⌘K palette. Pages contribute context commands with `useCommandSet(owner, commands)` (`hooks/useCommandSet.ts`), which registers them through `useUIStore().registerCommands`, removes them on unmount, always runs the latest handler and re-registers only when what the palette shows changes.
- `components/shell/Toaster.tsx` — toast stack; call `toast({...})` from `store/uiStore.ts` anywhere, including mutation callbacks.
- `hooks/useHotkeys.ts` — global shortcuts; plain keys are ignored while typing in form fields.
- `hooks/useKeyed.ts` — keeps a value until its content key changes, so memos and effects (3D geometry, textures) rebuild only when what they draw changes, not on every 2 s poll.

### 3D scene

`components/three/` renders the 3D tab (lazy-loaded through `components/TerrainCanvas.tsx` so Three.js ships in its own chunk):

| File | Responsibility |
|---|---|
| `heightfield.ts` | `createTerrainField(grid)` — continuous height function from cell elevations plus per-terrain relief and procedural noise; surroundings beyond the grid; `buildSurface` / `paintTerrain` (blended vertex colours, night frost, darkened uncharted ground); `drapePath` for surface-following lines. Cell `(x, y)` sits at world `(x − W/2 + 0.5, h, y − H/2 + 0.5)`, matching the 2D map orientation. |
| `Terrain.tsx` | Terrain mesh (geometry rebuilt only when terrain shape changes; colours repainted when fog, vents or night change), tileable bump texture, operating-area boundary, pointer → cell picking |
| `Sky.tsx` | Black sky, stars, procedural Saturn and rings, Sun with shadows, Saturnshine and hemisphere fill, eased day/night transitions |
| `Geysers.tsx` | GPU particle plumes (one draw call) for active and dormant vents, leaning and drifting with the mission wind |
| `FogOfWar.tsx` | Two shader cloud shells over uncharted cells, driven by a per-cell reveal mask texture |
| `Overlays.tsx` | Science heatmap and shared hazard map drapes (hazard pylons at marked cells), animated route ribbons, wheel-rut ribbons, objective beacons, instanced samples, hover cursor, `DecisionMarks` (detours and hazard reroutes), `GhostTracks` (a branch's original-mission tracks) and `ExplorationOverlay` (characterisation levels) |
| `Rover3D.tsx` | Procedural rocker-bogie rover (shared materials, primitives only) and its telemetry-driven animation: driving and steering, terrain pitch/roll, wheel spin, arm deployment while sampling, high-gain antenna tracking Saturn during uplink windows, state beacon, safe-mode ring, night headlight; rest-phase pose with RTG glow, instrument status lights and sensor-fault sparks |
| `Markers.tsx` | Floating anomaly markers with inspect/resolve labels (drei `Html`), queued ground-target markers |
| `quality.ts` | Low / Medium / High presets (pixel ratio, shadows and map size, terrain resolution, particle and fog budgets, stars, rover lights); High is the default when the WebGL renderer reports an Apple GPU |
| `TerrainScene.tsx` | Canvas, quality context, camera rig (presets, chase, mast camera), layer toggles, send-to-target flow, 3D replay (sol lanes, checkpoint flags, Branch from here), rover status panel, mast-cam HUD (static or offline card for a worn camera), live decision marks, FPS readout and hover card |

Shaders share the GLSL noise in `noise.ts`. Replay frames come from `lib/replay.ts`, shared with the 2D Timeline tab. The scene uses a fixed bright rover palette in both UI themes because it is always lit like space.

### Mission workspace

`pages/mission/MissionView.tsx` owns data fetching and actions; presentation is split into `MissionHeader`, `SidePanel` (rover cards with plan controls, active anomalies, objectives) and one component per tab in `pages/mission/tabs/`. The active tab is stored in the URL (`?tab=`). `useMissionNotifications` turns these into toasts: new anomalies, safe-mode entries, opportunistic detours, new hazards and hazard reroutes, instrument status changes, refused activities, rovers losing and regaining contact, and completed objectives. `useAnomalyActions` wraps anomaly resolution through the uplink gate. The Samples tab (`tabs/SamplesTab.tsx`) reads the registry through `hooks/useSamples.ts`, shows queued and commanded analyses from the uplink queue, and streams the Claude science brief through `useLLMExplain('samples', missionId)`.

Other tabs and panels:
- **Instruments tab** (`tabs/InstrumentsTab.tsx`, `hooks/useInstruments.ts`): per-instrument health, recalibration through the uplink, the fleet table, the sensor-fault log, recommendations and a Claude maintenance brief.
- **Timeline tab:** places `components/WhatIfPanel.tsx` beside `TimelinePlayer`, which reports its cursor time and draws checkpoint flags (`hooks/useReplay.ts`).
- **Rover cards:** carry instrument mini meters and the sol, step-budget and sample-cache row with budget controls.

## Real-Time Interfaces

The system deliberately uses different interfaces for different traffic patterns:

- **REST** for mission-control operations and queries.
- **WebSockets** for real-time telemetry.
- **SSE** for progressively streamed AI explanations.

## API Reference

The full OpenAPI specification is available while the backend is running:

```text
http://localhost:8000/openapi.json
```

Interactive Swagger documentation:

```text
http://localhost:8000/docs
```

Key API groups are:

```text
/api/v1/missions      /api/v1/comm
/api/v1/planning      /api/v1/samples
/api/v1/simulation    /api/v1/hazards
/api/v1/telemetry     /api/v1/metrics
/api/v1/explain       /api/v1/fleet
                      /api/v1/replay
```

See [API Workflows](api-workflows.md) for complete runnable examples.
