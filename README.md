# Enceladus Mission Control Center

[![Python](https://img.shields.io/badge/Python-3.12+-3776AB.svg?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.136-009688.svg?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-18-61DAFB.svg?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-3D-000000.svg?logo=threedotjs&logoColor=white)](https://threejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1.svg?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D.svg?logo=redis&logoColor=white)](https://redis.io/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED.svg?logo=docker&logoColor=white)](https://www.docker.com/)
[![uv](https://img.shields.io/badge/uv-Python%20Package%20Manager-DE5FE9.svg)](https://docs.astral.sh/uv/)
[![Anthropic](https://img.shields.io/badge/Anthropic-Claude-D97757.svg)](https://www.anthropic.com/)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**A full-stack simulation of an autonomous mission control system for rover operations on Enceladus, Saturn's ocean moon.**

The project combines **digital twins, autonomous mission planning, multi-agent coordination, reinforcement learning, fault protection, delayed communications, real-time telemetry, and AI-assisted explainability** in a full-stack mission-control environment.

It is designed as an educational and portfolio project exploring how software architectures for future autonomous planetary missions might be built.

---

## 🎙️ The Podcast — *Enceladus Mission Control*

This project has a companion weekly podcast, **Enceladus Mission Control**: a rover operations mission on Enceladus, lived from inside the mission control room. Each episode runs a working mission in this simulation and unpacks the real engineering and AI behind it — digital twins, autonomous planning and fault protection, communications delayed by over an hour each way, and how the science and operations teams work together across that distance. New episode every Monday.

- 🎧 [Listen on Spotify](https://open.spotify.com/show/7BeoG6pBgT6oRH0yHx5Noa)
- 🍎 [Listen on Apple Podcasts](https://podcasts.apple.com/us/podcast/enceladus-mission-control/id6853543184)

---

## Highlights

- 🛰️ Mission control for simulated Enceladus rover operations
- 🤖 Autonomous rover planning using **A\*** and **reinforcement learning**, with a value model trained (NumPy only) to imitate A\* and a benchmark that compares the planners
- 🧠 **Multi-agent coordination** for distributing mission objectives across multiple rovers, by travel cost or by science return
- 🌐 Physics-aware **digital twin** simulation
- 🌋 Dynamic terrain with geysers, ice fractures, frost cycles and fog of war, editable from the map even while rovers drive
- ⛰️ **Physics-based terrain**: climbing costs more than descending, turns cost battery, geysers erupt on predictable pressure cycles that planners forecast and avoid, and a drifting wind carries plume fallout downwind
- 🛡️ Autonomous fault detection, protection and recovery, plus a ground-side contact watchdog that notices a silent rover and sends a recovery command
- 🔭 **AEGIS-style science autonomy** for self-directed target selection
- 🔀 **Opportunistic science**: rovers detour on their own, within a per-rover deviation budget, to grab a nearby sample or survey a feature, and every deviation is logged and explainable
- 🚧 **Shared hazard maps**: terrain that stuck or damaged one rover is avoided by every planner, and rovers already driving reroute around it
- 🌗 **Resource-aware scheduling**: per-rover budgets (sample cache, drive steps per sol, battery reserve); rovers rest and recharge between sols or refuse activities rather than fail mid-drive, plans forecast their sols, and the Timeline shows sol lanes
- 📡 Communication windows with queued command uplink and live delivery countdowns
- 🧪 **Sample chain of custody**: every sample registered at collection, analysed onboard via uplink-gated commands and archived by the science team, with a Claude science brief
- 🔧 **Instrument health**: each rover's camera, drill and spectrometer wear with use and anomalies, raise sensor faults when degraded, go offline when worn out, and are recalibrated by uplinked ground commands, with rule-based and Claude maintenance advice
- 📈 **Operations metrics**: science return per battery charge, plan adherence, rover uptime, terrain coverage and science coverage for every mission, with an exploration map of what each cell has yielded
- 🌐 **Multi-mission fleet view**: every active mission at once, with live mini-maps, a fleet-wide resource summary and one roll-up of every open alert
- 🔁 **Mission replay & what-if analysis**: automatic and manual checkpoints; branch any checkpoint into a linked mission with a different planner or budget, run it and compare the outcomes side by side
- 📊 Real-time telemetry over WebSockets, with timeline playback for debriefing
- 🧠 Claude-powered plan analysis, science briefs and maintenance briefs
- 🗺️ Interactive 2D and 3D mission visualization
- 🎛️ Operations-console UI with dark/light themes, command palette (⌘K), keyboard shortcuts and live notifications
- 🐳 Production-like local stack with Docker Compose, PostgreSQL and Redis

---

## Mission Control UI

The interface is designed as an operations console: realistic and data-dense, with restrained HUD accents. It ships with a **dark** and a **light** theme (plus *follow system*), both built from the same design tokens so every panel, badge, chart and map stays readable in either mode.

**Workspace highlights**

- **Global status bar** — live uplink-window countdown, DSN link health, UTC clock and the command palette are always visible.
- **Mission workspace** — mission header with actions, a full-height tabbed view (Map, 3D, Telemetry, Charts, Timeline, Explain, Anomalies, Samples, Instruments) and a resizable, collapsible side panel with rover cards, active anomalies and objectives. The active tab is part of the URL (`?tab=3d`), so views can be bookmarked and shared.
- **Command palette (⌘K)** — jump to any mission, switch tabs, deploy rovers, plan or execute routes, toggle the theme.
- **Keyboard shortcuts** — press `?` for the full list (`1`–`9` switch tabs, `O` / `T` / `V` / `C` / `M` switch 3D cameras, `X` sends a rover to a clicked cell, `B` replays in 3D, `R` / `H` / `Z` / `E` / `F` toggle the 3D routes, heatmap, hazard, exploration and fog layers, `Esc` leaves a rover camera, `J` / `K` / `A` / `I` browse, analyse and brief in the Samples tab, `I` asks Claude for the plan analysis or mission briefing in the Explain tab, an anomaly explanation in the Anomalies tab and a maintenance brief in the Instruments tab, `S` / `Z` / `E` toggle the science, hazard and exploration overlays on the 2D map, `⇧T` opens the terrain editor, `\` toggles the side panel, `G D` / `G F` / `G P` navigate, `⇧L` toggles the theme, `Space` / `←` `→` / `Home` `End` drive timeline playback).
- **Notifications** — toasts for new anomalies, rovers entering safe mode, opportunistic detours, new hazards and reroutes, instrument status changes, refused activities, completed objectives, mission completion and commands queued behind a closed uplink window.

### Dashboard

Fleet-wide KPIs, a filterable mission list, a fleet power summary and the live anomaly feed. Each mission card shows its operations KPIs: science return, plan adherence, uptime and coverage.

<p align="center">
  <img src="images/01.Dashboard.png" alt="Enceladus Mission Control dashboard" width="950">
</p>

The **Operations metrics** panel below the missions has two parts:
- **Fleet summary:** science return, plan adherence, uptime, coverage, samples and onboard deviations, each weighted across the fleet.
- **Mission table:** sortable, one row per mission. Hovering a cell explains it, for example how many commands were on plan and how long rovers were down.

Selecting a row opens the mission.

<p align="center">
  <img src="images/24.DashboardOperations.png" alt="Operations metrics on the Dashboard" width="950">
</p>

### Fleet View

Every active mission at once (`G F`):

- **Fleet summary tiles:** active rovers by state, rovers that need ground, open and critical alerts, science events, queued uplinks and mean battery.
- **Live map per mission:** terrain under fog of war, objectives, rover trails and live positions. A safe-mode or stuck rover pulses red, and missions needing attention sort first with a red outline.
- **Alert roll-up:** every pending anomaly across the fleet, most severe first. Each opens its mission on the Anomalies tab.

<p align="center">
  <img src="images/27.FleetView.png" alt="Multi-mission fleet view" width="950">
</p>

### Mission Planner

Define the survey grid and objectives, auto-generate a balanced objective sequence, reorder it, and click the survey-grid preview to place targets.

<p align="center">
  <img src="images/02.MissionPlanner.png" alt="Mission planner" width="950">
</p>

### Mission Map

Hill-shaded terrain, fog of war, live geyser eruptions, per-rover planned routes and traversed tracks, objectives, samples and an optional science-value heatmap. The map scales to the available width.

Each dormant vent carries a **pressure ring** that fills towards its next eruption, cells under **plume fallout** are dotted, and the stats row shows the **wind** and the **next eruption** among charted vents; hovering a vent gives its pressure and forecast. Planners use the same forecasts: they route around a vent due to erupt as a rover would pass, and steer clear of fallout. See [Digital Twin → Physics-Aware Terrain](docs/digital-twin.md#physics-aware-terrain).

<p align="center">
  <img src="images/03.MissionMap.png" alt="Mission map" width="950">
</p>

The **terrain editor** (`⇧T`) paints cells with a brush (terrain types, active or dormant geysers, samples), previews the result over the true terrain and applies it in one step. It works on draft and running missions alike: rovers already driving replan when a new crevasse or active vent lands on their route, while the base site, rovers and objectives are always kept reachable. See [Digital Twin → Editing the terrain](docs/digital-twin.md#editing-the-terrain).

<p align="center">
  <img src="images/39.MissionTerrainEditor.png" alt="Terrain editor with pending changes on the map" width="950">
</p>

<p align="center">
  <img src="images/40.MissionTerrainPhysics.png" alt="Vent pressure rings, downwind fallout, wind and the next-eruption forecast on the map" width="470">
  <img src="images/41.Mission3DWindPlumes.png" alt="Plumes leaning downwind in the 3D view" width="470">
</p>

The **exploration overlay** (key `E`) shows how far each cell has been characterised: charted only, traversed, sampled, or with a sample analysed onboard. The Map tab reports the mission's **science coverage** beside it: the share of the science value in charted terrain that rovers have reached. The 3D view has the same layer (**Explore**).

<p align="center">
  <img src="images/37.MissionExplorationMap.png" alt="Exploration overlay on the mission map" width="470">
  <img src="images/38.Mission3DExploration.png" alt="Exploration layer in the 3D view" width="470">
</p>

The shared hazard map (key `Z`) tints every cell where an anomaly added planning cost, and outlines the cells where one actually happened. Hovering shows the penalty, the anomaly types and which rovers reported them; the same layer is available in 3D.

<p align="center">
  <img src="images/20.MissionHazardMap.png" alt="Mission map with the shared hazard map overlay" width="950">
</p>

### Real-Time Telemetry

Every telemetry event, filterable by rover and event type, with colour-coded event badges.

<p align="center">
  <img src="images/04.MissionTelemetry.png" alt="Mission telemetry" width="950">
</p>

### Charts

Per-rover distance, samples and fault counts, plus battery state of charge over time with the low-battery threshold.

<p align="center">
  <img src="images/09.MissionCharts.png" alt="Mission charts" width="950">
</p>

### Timeline Playback

Replay recorded rover movement step by step, with uplink-window bands under the scrubber, a sol lane per rover (a notch marks each rest/charge phase), checkpoint flags and a marker for every opportunistic detour; jumping to a detour shows why the rover left its route and highlights the target on the map. The What-if panel beside the player saves checkpoints and branches from them (see [Mission Replay & What-If Analysis](#mission-replay--what-if-analysis)).

<p align="center">
  <img src="images/05.MissionTimelinePlayBack.png" alt="Mission timeline playback" width="950">
</p>

<p align="center">
  <img src="images/18.MissionTimelineDetour.png" alt="Timeline replay at an opportunistic detour" width="950">
</p>

### 3D Surface View

A real-time Three.js / React Three Fiber scene of the operating area:

- **Continuous terrain** — a smoothed heightfield built from the simulation's elevation map, with terrain-specific relief (crevasse trenches, crater bowls with rims, vent mounds, rubble fields) and blended, frost-aware surface materials.
- **Enceladus sky** — no atmosphere, so the sky stays black with stars; the Sun skims the horizon casting long shadows, and Saturn with its rings hangs low on the horizon. At local night Saturn is near full phase and lights the ice with Saturnshine.
- **Live geology** — particle plumes over erupting geysers that lean and drift with the mission wind, faint vapour over dormant vents; the scene HUD shows the wind.
- **Fog of war** — drifting cloud banks over uncharted ground that thin out as rovers reveal terrain.
- **Procedural rovers** — six-wheel rocker-bogie rovers built entirely in code (warm electronics box, radioisotope power source, remote-sensing mast with camera head, high-gain antenna, robotic arm). They are animated from telemetry: they drive and steer between cells, pitch and roll with the terrain, spin their wheels, deploy the arm while sampling, point the high-gain antenna at Saturn while the uplink window is open, and show their state on a mast beacon (with a pulsing ring in safe mode). Wheel ruts are pressed into the frost along each traverse.
- **Cameras** — Overview, Top-down and Horizon presets (`O`, `T`, `V`), a **chase camera** that follows the selected rover (`C`) and a **mast camera** with a live HUD showing heading, pitch, roll, position, state and battery (`M`).
- **Operations from 3D** — **Send to target** (`X`): click any cell to send the selected rover there. The command goes through the uplink gate, so it is queued (and shown as a pulsing marker) while the comm window is closed. Unresolved anomalies float above their cells; click a label to inspect or resolve it.
- **3D replay** (`B`): scrub or play back the recorded traverse with the rovers driving their recorded routes. The replay bar carries the per-rover sol lanes and the mission's checkpoint flags. Picking a flag jumps to it and offers **Branch from here**, which opens the What-if panel on the Timeline with that checkpoint selected.
- **Operations in 3D:**
  - **Rest phases:** a rover resting between sols tips its mast camera down, stows its antenna, switches off its headlight and glows softly at its power source.
  - **Status panel:** the selected rover's panel shows its sol, drive steps against the step budget, battery against the reserve, the sample cache and instrument health.
  - **Instruments on the model:** status lights on the camera, drill and spectrometer, and a spark burst where a sensor fault happens. The mast camera shows static when the camera is degraded and an offline card when it is offline.
  - **Onboard decisions:** detours and hazard reroutes are drawn for a few seconds as they happen (violet out-and-back with a pulsing target; orange with the avoided cells crossed out), and at the matching frames of the replay.
  - **What-if branches:** a branch can overlay the original mission's tracks in violet (**Original** layer).
- **Overlays** — animated route ribbons, objective beacons, sample crystals and a draped science heatmap; hover any point for cell details.
- **Quality presets** — Low / Medium / High with a live FPS readout. High (Retina resolution, 2048 px soft shadows, full particle counts) is the default on Apple Silicon.

<p align="center">
  <img src="images/06.Mission3DPlan.png" alt="3D surface overview" width="950">
</p>

<p align="center">
  <img src="images/13.Mission3DChaseCam.png" alt="Chase camera following a rover" width="470">
  <img src="images/14.Mission3DMastcam.png" alt="Mast camera with HUD" width="470">
  <img src="images/11.Mission3DHorizon.png" alt="3D horizon view with Saturn" width="470">
  <img src="images/12.Mission3DScience.png" alt="3D science heatmap" width="470">
</p>

<p align="center">
  <img src="images/15.Mission3DReplay.png" alt="3D replay of a recorded traverse" width="950">
</p>

<p align="center">
  <img src="images/30.Mission3DRestPhase.png" alt="Rover resting between sols with its status panel" width="470">
  <img src="images/32.Mission3DMastcamDegraded.png" alt="Mast camera with a degraded camera" width="470">
  <img src="images/31.Mission3DReplayDecisions.png" alt="3D replay with sol lanes, checkpoints and a detour" width="470">
  <img src="images/33.Mission3DOriginalTracks.png" alt="What-if branch with the original mission's tracks" width="470">
</p>

### Anomaly History

Every detected fault with its autonomous or ground resolution, filterable by status, severity, type and rover. **Explain** on any anomaly (or `I` for the newest active one) streams Claude's account beside the list: what happened, what fault protection did, the rover's state now and the recovery steps, from the anomaly, the rover's telemetry around it and its anomaly history.

<p align="center">
  <img src="images/07.MissionAnomaliesHistory.png" alt="Mission anomaly history" width="950">
</p>

### Sample Registry

Every sample a rover seals is registered with its site, terrain, distance to the nearest geyser vent, sim tick and day/night state. Ground control commands an onboard analysis through the uplink window; results (water ice, salinity, silica, organics, phosphate, H₂, pH) yield a 0–10 scientific-significance score and habitability flags, and the analysed sample can then be archived. The full chain of custody — collected, commanded, analysing, analysed, archived, with actor and note — is kept per sample. The **Science brief** asks Claude to summarise the significance of the whole set.

<p align="center">
  <img src="images/16.MissionSamples.png" alt="Sample registry with chain of custody" width="950">
</p>

<p align="center">
  <img src="images/17.MissionSamplesBrief.png" alt="Sample registry science brief" width="950">
</p>

### Instrument Health

Per-rover health of the camera, drill and spectrometer: the health %, the recoverable ceiling, uses, sensor faults, the fault risk per use and the degraded and offline thresholds. Recalibrations go out through the uplink window, and a fleet table, the sensor-fault log, ranked maintenance recommendations and a Claude maintenance brief (`I`) sit alongside. Rover cards show the same health as three mini meters.

<p align="center">
  <img src="images/22.MissionInstruments.png" alt="Instrument health with a degraded drill and an offline spectrometer" width="950">
</p>

<p align="center">
  <img src="images/23.MissionInstrumentsFaults.png" alt="Instrument health after recalibration, with the sensor-fault log" width="950">
</p>

### Plan Explanation and Claude Analysis

The full command sequence with per-step rationale and battery cost, side by side with a streamed Claude panel (requires `ANTHROPIC_API_KEY`). Its switch picks **Plan analysis** (the selected rover's route, detours, hazards and sols) or **Mission briefing** (where the whole mission stands: objectives, every rover's readiness, anomalies, samples and the vents near the remaining objectives); `I` starts the selected one.

<p align="center">
  <img src="images/08.MissionExplain.png" alt="Plan explanation and Claude analysis" width="950">
</p>

Onboard detours taken while the plan ran are listed above the step table and included in the Claude context.

<p align="center">
  <img src="images/19.MissionExplainDetours.png" alt="Plan explanation with opportunistic deviations" width="950">
</p>

### Command Palette

<p align="center">
  <img src="images/10.CommandPalette.png" alt="Command palette" width="950">
</p>

### Light Theme

<p align="center">
  <img src="images/light/01.Dashboard.png" alt="Dashboard in light theme" width="470">
  <img src="images/light/02.MissionPlanner.png" alt="Mission planner in light theme" width="470">
  <img src="images/light/03.MissionMap.png" alt="Mission map in light theme" width="470">
  <img src="images/light/04.MissionTelemetry.png" alt="Telemetry in light theme" width="470">
  <img src="images/light/05.MissionTimelinePlayBack.png" alt="Timeline playback in light theme" width="470">
  <img src="images/light/06.Mission3DPlan.png" alt="3D view in light theme" width="470">
  <img src="images/light/07.MissionAnomaliesHistory.png" alt="Anomaly history in light theme" width="470">
  <img src="images/light/08.MissionExplain.png" alt="Plan explanation in light theme" width="470">
  <img src="images/light/09.MissionCharts.png" alt="Charts in light theme" width="470">
  <img src="images/light/10.CommandPalette.png" alt="Command palette in light theme" width="470">
  <img src="images/light/11.Mission3DHorizon.png" alt="3D horizon view in light theme" width="470">
  <img src="images/light/12.Mission3DScience.png" alt="3D science heatmap in light theme" width="470">
  <img src="images/light/13.Mission3DChaseCam.png" alt="Chase camera in light theme" width="470">
  <img src="images/light/14.Mission3DMastcam.png" alt="Mast camera in light theme" width="470">
  <img src="images/light/15.Mission3DReplay.png" alt="3D replay in light theme" width="470">
  <img src="images/light/16.MissionSamples.png" alt="Sample registry in light theme" width="470">
  <img src="images/light/17.MissionSamplesBrief.png" alt="Sample science brief in light theme" width="470">
  <img src="images/light/18.MissionTimelineDetour.png" alt="Timeline detour in light theme" width="470">
  <img src="images/light/19.MissionExplainDetours.png" alt="Explain deviations in light theme" width="470">
  <img src="images/light/20.MissionHazardMap.png" alt="Shared hazard map in light theme" width="470">
  <img src="images/light/21.MissionExplainHazards.png" alt="Explain hazard reroutes in light theme" width="470">
  <img src="images/light/22.MissionInstruments.png" alt="Instrument health in light theme" width="470">
  <img src="images/light/23.MissionInstrumentsFaults.png" alt="Instrument faults in light theme" width="470">
  <img src="images/light/24.DashboardOperations.png" alt="Operations metrics in light theme" width="470">
  <img src="images/light/25.MissionTimelineSols.png" alt="Sol lanes in light theme" width="470">
  <img src="images/light/26.MissionExplainSols.png" alt="Sol forecast in light theme" width="470">
  <img src="images/light/27.FleetView.png" alt="Fleet view in light theme" width="470">
  <img src="images/light/28.MissionWhatIf.png" alt="What-if panel in light theme" width="470">
  <img src="images/light/29.CompareOutcomes.png" alt="Compare outcomes in light theme" width="470">
  <img src="images/light/30.Mission3DRestPhase.png" alt="3D rest phase in light theme" width="470">
  <img src="images/light/31.Mission3DReplayDecisions.png" alt="3D replay decisions in light theme" width="470">
  <img src="images/light/32.Mission3DMastcamDegraded.png" alt="Degraded mast camera in light theme" width="470">
  <img src="images/light/33.Mission3DOriginalTracks.png" alt="Original tracks in light theme" width="470">
  <img src="images/light/34.MissionUplinkQueue.png" alt="Queued uplinks in light theme" width="470">
  <img src="images/light/35.MissionFpsSolLimit.png" alt="Anomaly-rate safe mode in light theme" width="470">
  <img src="images/light/36.MissionContactLost.png" alt="Contact watchdog in light theme" width="470">
  <img src="images/light/37.MissionExplorationMap.png" alt="Exploration overlay in light theme" width="470">
  <img src="images/light/38.Mission3DExploration.png" alt="3D exploration layer in light theme" width="470">
  <img src="images/light/39.MissionTerrainEditor.png" alt="Terrain editor in light theme" width="470">
  <img src="images/light/40.MissionTerrainPhysics.png" alt="Terrain physics on the map in light theme" width="470">
  <img src="images/light/41.Mission3DWindPlumes.png" alt="Wind-blown plumes in light theme" width="470">
</p>

Every screenshot above also exists in the light theme in [`images/light/`](images/light/).

---

## Overview

Long-distance planetary missions cannot depend on continuous human control.

A rover operating on a distant world must be able to:

- interpret high-level mission objectives;
- plan feasible routes;
- react to hazards and failures;
- make local autonomous decisions;
- continue operating when communication with Earth is unavailable;
- expose enough telemetry and reasoning for mission controllers to understand what happened.

**Enceladus Mission Control Center** models those concerns as a complete software system.

The repository combines mission-control software, autonomous planning, a digital-twin simulation, event-driven telemetry, delayed communications, multi-rover coordination, science autonomy, and AI-assisted explainability.

The goal is not to reproduce a specific real-world spacecraft implementation. It is to provide a realistic engineering playground for exploring **space robotics, autonomous systems, agentic architectures, mission planning, and digital twins**.

---

## Autonomous Mission Architecture

At a high level, mission objectives flow through planning and coordination into autonomous rover execution.

```text
                    ┌───────────────────────┐
                    │   Mission Objectives  │
                    └───────────┬───────────┘
                                │
                                ▼
                    ┌───────────────────────┐
                    │    Mission Planning   │
                    │      A*  /  RL        │
                    └───────────┬───────────┘
                                │
                                ▼
                    ┌───────────────────────┐
                    │ Multi-Agent           │
                    │ Coordination          │
                    └───────────┬───────────┘
                                │
                                ▼
                    ┌───────────────────────┐
                    │ Rover Digital Twins   │
                    └───────────┬───────────┘
                                │
                                ▼
                    ┌───────────────────────┐
                    │ Autonomous Execution  │
                    └───────────┬───────────┘
                                │
              ┌─────────────────┼──────────────────┐
              │                 │                  │
              ▼                 ▼                  ▼
       Fault Protection     AEGIS-style       Dynamic
       & Recovery           Science           Replanning
                            Autonomy
              │                 │                  │
              └─────────────────┼──────────────────┘
                                │
                                ▼
                    ┌───────────────────────┐
                    │ Environment / Terrain │
                    │      Simulation       │
                    └───────────┬───────────┘
                                │
                                ▼
                    ┌───────────────────────┐
                    │ Telemetry & Events    │
                    └───────────┬───────────┘
                                │
                                ▼
                    ┌───────────────────────┐
                    │    Mission Control    │
                    │  UI / API / Timeline  │
                    └───────────────────────┘
```

This architecture allows the same mission to be studied from several perspectives:

- **planning** — how should a rover reach its objectives?
- **coordination** — how should work be divided across multiple rovers?
- **autonomy** — what should happen when Earth is unavailable?
- **resilience** — how should the rover respond to failures?
- **simulation** — how does the environment evolve?
- **operations** — what information should mission control receive?
- **explainability** — can autonomous decisions be reconstructed and explained?

---

## Key Capabilities

### Digital Twin Simulation

Each rover is represented by a digital twin containing state such as:

- position, battery and operational state;
- path history and mission relationship;
- autonomy level and fault-protection state;
- deviation budget, detours and hazard reroutes;
- science instruments and their health;
- resource budget and position in the working day (sol).

The simulation engine executes rover plans against the generated Enceladus environment and produces telemetry events as the rover moves, samples targets, waits, charges, or encounters anomalies.

The environment models more than a static grid. Mission execution can be affected by changing terrain and environmental conditions.

---

### A* Mission Planning

The classical planner uses A\* search over (cell, heading) to generate paths through the environment. Each step costs the terrain × a directional slope factor (uphill dearer than downhill) plus a turn cost and any plume fallout, and each vent is priced by whether it is forecast to erupt when the rover arrives. Every plan records the turns, climb, descent, fallout steps and vent crossings it ended up with.

A\* provides a deterministic planning baseline that is useful for:

- validating environment constraints;
- comparing planning strategies;
- generating predictable routes;
- testing replanning behavior.

---

### Reinforcement-Learning Planning

The system also includes a reinforcement-learning-style planner: a greedy policy over a value function, with two policies selected by `RL_POLICY` or per request. The **trained** policy (default) uses a small linear model fitted with NumPy to imitate A\*'s cost-to-go on generated maps (weights committed as JSON, rebuilt by `make train-rl`); the **heuristic** one uses a hand-tuned reward (objective attraction against the same directional step cost as A\*, hazard and forecast-eruption penalties).

`make benchmark` compares the planners on 20 seeded maps. With the defaults, the trained policy reaches every objective (the heuristic 18 of 20) for about the same battery as A\* at a tenth of its planning time, while A\* keeps the lowest hazard exposure. See [Mission Planning → Benchmark](docs/mission-planning.md#benchmark).

This provides an alternative to purely deterministic graph search and allows the project to explore how value functions can influence autonomous mission planning.

The intent is not to claim that RL is always superior to A\*. Instead, the two approaches provide useful contrasting planning strategies inside the same mission-control architecture.

---

### Multi-Agent Rover Coordination

When multiple rovers participate in the same mission, objectives can be distributed across them.

The coordinator assigns each objective to a rover, by travel cost or, in science mode, by science value per unit of battery, then plans each rover's route with A*. The assignment also bounds fault-protection replans, so a recovering rover never takes over another rover's work.

Conceptually:

```text
Mission Objectives
        │
        ▼
Objective Distribution
   ┌────┼────┐
   │    │    │
   ▼    ▼    ▼
Rover A B    C
   │    │    │
   ▼    ▼    ▼
 Plan Plan Plan
```

This turns the system from a single-robot simulator into a small **multi-agent mission execution environment**.

---

### Dynamic Enceladus Environment

The simulated environment is designed to evolve during the mission.

It includes concepts such as:

- geyser activity on predictable pressure cycles, with per-vent eruption forecasts;
- a drifting wind that carries plume fallout downwind;
- ice fractures;
- day/night frost cycles;
- temperature and pressure effects;
- directional slope and turn costs;
- hazards;
- science-value information;
- fog of war.

The rover therefore operates in an environment that is not completely known or static. See [Digital Twin](docs/digital-twin.md#dynamic-terrain-events).

---

### Fog of War

Cells can initially be unrevealed and become known through exploration.

This allows planning and autonomy to operate under incomplete knowledge rather than assuming that the entire environment is available from the beginning.

---

### Autonomous Fault Protection

A distant rover cannot wait for a human operator every time something goes wrong.

The fault-protection subsystem detects anomalies and can trigger autonomous responses such as:

- retrying an operation;
- reversing to the previous cell, and on a steep slope replanning from there at once instead of retrying;
- replanning around a hazard;
- entering safe mode until ground resolves the anomaly, including when too many anomalies pile up in one sol.

Fault handling is recorded in the telemetry/event history so that controllers can later reconstruct why the system responded in a particular way. See [Autonomy](docs/autonomy.md#fault-protection-system).

---

### AEGIS-Style Science Autonomy

The project includes an AEGIS (Autonomous Exploration for Gathering Increased Science) inspired autonomous science capability.

When its assigned work is complete, a rover scores the terrain for science value, unexplored ground and samples, and picks a new objective. A `supervised` rover proposes the target and waits for ground approval; `semi_autonomous` and `fully_autonomous` rovers act on their own, within revealed terrain or anywhere reachable.

This models a useful concept in future robotic exploration: rather than treating the rover purely as a remotely operated vehicle, the rover can make bounded local decisions about what is scientifically interesting.

---

### Opportunistic Science

Rovers can take short detours on their own for science they notice en route: a collectable sample or a high-science feature within their **deviation budget** (max cells off the remaining route, 0–5 per rover, uplink-gated). A detour must leave a battery reserve after the rest of the plan, rejoins the route before the next planned non-move step, and is capped per plan. Every decision is logged as `opportunistic_science` telemetry, shown on the Timeline, listed in the Explain tab and passed to Claude so it can explain why the rover deviated. See [Autonomy](docs/autonomy.md#opportunistic-science).

---

### Shared Hazard Maps

Each mission keeps one hazard map shared by its whole fleet. Every terrain-caused anomaly a rover reports (wheel stuck, path blocked, geyser proximity, and minor ones such as energy spikes or sensor faults) becomes a mark that adds planning cost to its cell, plus a smaller share to the eight neighbours. A* and the multi-agent coordinator plan with that cost, and so do FPS replans, AEGIS targets and opportunistic detours. So terrain that caught one rover steers the next one away.

- **Dynamic replanning:** while a rover drives, it checks whether the map has changed. If a cell ahead of it, before its next objective or planned action, now carries at least `HAZARD_REROUTE_THRESHOLD` penalty, it re-plans that stretch. The new path must lower hazard exposure and add at most `HAZARD_REROUTE_MAX_EXTRA_STEPS`.
- **Explainability:** each reroute is logged as `hazard_event` telemetry naming the rover whose anomaly it learned from, counted on the rover card, and listed in the Explain tab and in Claude's context. Plans also record which hazard cells they steered around when they were made.
- **Persistence:** marks persist across replans and restarts, can be inspected at `GET /api/v1/hazards/mission/{id}` and cleared by ground with `DELETE`.

See [Autonomy](docs/autonomy.md#shared-hazard-maps).

<p align="center">
  <img src="images/21.MissionExplainHazards.png" alt="Plan explanation with a hazard reroute" width="950">
</p>

---

### Resource-Aware Scheduling

Rovers work in **sols**. Each rover has a resource budget: a sample cache with a fixed number of slots, a maximum number of drive steps per sol, and a battery reserve.

- **Deferral:** before every activity the rover checks its budget. When the sol's step budget is spent, or the activity would dip below the reserve, the activity is deferred: the rover ends the sol with a rest/charge phase and continues in the next one.
- **Refusal:** sampling with a full cache is refused, and so is an activity the battery could never afford.
- **Forecasts:** plans forecast how they split into sols (`plan.metadata.sol_plan`).
- **Ground control:** ground can change the step budget and reserve through the uplink.
- **In the UI:** rover cards show the sol, drive steps this sol, the cache and the reserve marker. The Timeline shows each rover's sols as lanes, and the Explain tab shows the forecast.

See [Digital Twin](docs/digital-twin.md#resource-budgets-and-sols).

<p align="center">
  <img src="images/25.MissionTimelineSols.png" alt="Timeline with sol lanes and rest phases" width="950">
</p>

<p align="center">
  <img src="images/26.MissionExplainSols.png" alt="Plan explanation with the sol forecast" width="950">
</p>

---

### Communication Windows

The mission includes constrained communication between ground control and the rover.

Commands issued while a communication window is closed can be queued for a later uplink.

This introduces an important autonomous-systems constraint:

```text
Ground Command
      │
      ▼
Comm Window Open?
   │         │
  Yes        No
   │         │
   ▼         ▼
Apply      Queue
Command    Command
             │
             ▼
       Next Uplink Window
```

Only ground intervention is gated: anomaly resolution, autonomy changes, AEGIS approvals, ground targets, sample analyses, budget changes and instrument recalibrations. The rover keeps executing its onboard plan, so it must be capable of continuing without assuming permanent connectivity to Earth.

Every queued command shows when it will be delivered: a live countdown on the mission header, the rover card, the Samples and Instruments tabs, the 3D target markers and the toasts, and expected and delivered marks on the Timeline. See [Communications](docs/communications.md).

<p align="center">
  <img src="images/34.MissionUplinkQueue.png" alt="Queued ground commands with their delivery countdown" width="950">
</p>

---

### Sample Chain of Custody

Real missions track every sample from collection through analysis. Each `COLLECT_SAMPLE` command registers a `Sample` (catalogue code `ENC-001`, `ENC-002`, …) with its collection context. Its lifecycle is `collected → analysing → analysed → archived`:

- **Analyse** is a ground command gated by the uplink window. Onboard, it waits until the rover is parked (no plan executing), holds the rover so no new plan starts mid-run, rests first if the analysis would take the battery below the reserve, draws `SAMPLE_ANALYSIS_COST` battery and reports after `SAMPLE_ANALYSIS_SECONDS`. One analysis runs per rover at a time.
- **Results** are deterministic per sample and shaped by vent proximity, following the plume chemistry Cassini measured at Enceladus: ocean-sourced salts, hydrothermal silica, molecular hydrogen, organics and phosphate.
- **Archive** is a ground-side curation step with an optional note.
- Every transition is appended to the sample's chain of custody and published on the bus (`sample.analysis_started`, `sample.analysed`, `sample.archived`), so it also appears as a `science_event` in telemetry.

See [Digital Twin](docs/digital-twin.md) and [Communications](docs/communications.md#gated-ground-control-actions).

---

### Instrument Health

Each rover carries a camera, a drill and a spectrometer, each with its own health.

- **Wear:** health drops with use. Drive steps wear the camera, sample bores wear the drill (more on rocky and crater ground), and analyses and feature surveys wear the spectrometer. Anomalies wear instruments too: geyser fallout coats the optics and power spikes stress the electronics.
- **Degraded** (below `INSTRUMENT_DEGRADED_THRESHOLD`): each use can raise a `sensor_fault` naming the instrument, and analyses become provisional.
- **Offline** (at or below `INSTRUMENT_CRITICAL_THRESHOLD`): the instrument is not used. A rover with an offline drill cannot sample, and one with an offline spectrometer cannot analyse.
- **Maintenance:** ground recalibrates an instrument with an uplink-gated command while the rover is parked. It costs battery (the rover rests first rather than dip below its reserve) and restores health up to a ceiling that drops with every recalibration.
- **Advice and telemetry:** recommendations come from rules and from a Claude maintenance brief. Status changes and recalibrations are `instrument_event` telemetry.

See [Digital Twin](docs/digital-twin.md#instrument-health).

---

### Telemetry Streaming

Telemetry events are streamed to the frontend using WebSockets.

Mission controllers can observe:

- rover state;
- mission progress;
- plan execution;
- anomalies;
- environment events;
- autonomous decisions.

Event history is also retained so that live operations and post-mission analysis use the same underlying event stream.

A ground-side **contact watchdog** notices when a rover that should be transmitting goes quiet for `WATCHDOG_TIMEOUT_SECONDS`: it marks the rover out of contact on its card, the mission header and the Fleet view, and sends a recovery command through the uplink that resumes a rover whose plan loop died. See [Autonomy → Contact Watchdog](docs/autonomy.md#contact-watchdog).

<p align="center">
  <img src="images/36.MissionContactLost.png" alt="A rover flagged out of contact, with its recovery command queued" width="950">
</p>

---

### Operations Metrics

Engineering and science efficiency KPIs per mission, computed by `services/metrics_service/` from data the mission already records:

| KPI | Definition |
|---|---|
| Science return | Samples collected per full battery charge consumed (battery drops in telemetry; recharges are not counted) |
| Plan adherence | Share of executed commands that were steps of a ground-approved plan; the rest are onboard deviations (detours, hazard reroutes, FPS replans, recovery moves), counted separately |
| Uptime | Share of each rover's operating span not spent stuck, comm-lost or in safe mode |
| Terrain coverage | Share of grid cells a rover has visited at least once (the share revealed by sensors is reported too, as charted) |
| Science coverage | Share of the science value in charted terrain that sits on cells a rover has traversed or sampled |

Each mission also reports objectives done, samples, anomalies, mean time to resolve them, and a per-rover breakdown.

The APIs are `GET /api/v1/metrics/missions` and `GET /api/v1/metrics/missions/{id}`. When ground brings a rover out of safe mode, stuck or comm-loss, a recovery event is recorded so downtime has a measured end.

---

### Replay and Debriefing

Recorded mission activity can be replayed through the timeline UI, with uplink-window bands, per-rover sol lanes, detour markers and checkpoint flags. Any checkpoint can be branched into a what-if mission and compared with the original.

This is particularly useful for:

- debugging;
- autonomy evaluation;
- anomaly investigation;
- mission debriefing;
- understanding the ordering of environmental and rover events.

---

### Mission Replay & What-If Analysis

**Checkpoints:** each checkpoint is a full snapshot of a mission: terrain and fog, rovers (with sols, instruments and budgets), objective progress, the sample registry and the shared hazard map.
- They are captured automatically when a plan starts executing, at every sol end and when the mission completes.
- Ground can also save one at any moment.
- They appear as flags on the Timeline.

**Branches:** branching clones a checkpoint into a new mission linked to the original, then re-plans it.
- **Strategies:** the fleet coordinator, science-ROI coordination, or independent A* or RL plans for each rover.
- **Overrides:** optional changes to drive steps per sol, battery reserve and detour budget.
- **Running:** the branch runs like any other mission, so every tab works on it.

**Comparison:** `/compare` shows the original and a branch side by side, with both final maps and KPI deltas. Green means the branch did better and red means the original did. Anomalies and terrain events are random, so a branch shows one possible outcome.

The APIs live under `/api/v1/replay`. See [Mission Planning](docs/mission-planning.md#mission-replay-and-what-if-analysis).

<p align="center">
  <img src="images/28.MissionWhatIf.png" alt="Timeline with checkpoints and the what-if panel" width="950">
</p>

<p align="center">
  <img src="images/29.CompareOutcomes.png" alt="Comparing a mission with a what-if branch" width="950">
</p>

---

### AI-Assisted Explainability

The system produces structured decision information independently of any LLM.

When an Anthropic API key is configured, Claude can use that structured context to generate human-readable explanations for:

- mission plans, including the detours, hazard reroutes and sol forecast behind them (**Analyze plan** in the Explain tab);
- where the whole mission stands (**Mission briefing** in the Explain tab) and what happened in an anomaly and how to recover (**Explain** in the Anomalies tab);
- the scientific significance of the collected sample set (**Science brief** in the Samples tab);
- instrument maintenance recommendations for a rover (**Maintenance brief** in the Instruments tab).

LLM output is therefore used as an **explanation layer**, not as the sole source of mission-control truth.

Streaming explanations are delivered using Server-Sent Events.

---

## System Architecture

```text
┌──────────────────────────────────────────────────────────────────────┐
│                         Frontend (React + TS)                         │
│                                                                      │
│ Dashboard · Fleet · Planner · Compare · Map · 3D · Telemetry ·       │
│ Timeline · Explain · Anomalies · Samples · Instruments               │
└───────────────────────────┬──────────────────────────────────────────┘
                            │
                     REST / WebSocket / SSE
                            │
┌───────────────────────────▼──────────────────────────────────────────┐
│                         FastAPI Backend                              │
│                                                                      │
│  Mission Service       Planning Service       Simulation Service     │
│  Mission lifecycle     A* / RL planning       Rover digital twins    │
│                        Multi-agent coord.      Environment execution  │
│                                                                      │
│  Telemetry Service     Explainability         Communication Service  │
│  WebSocket events      Structured decisions   Comm windows           │
│  Event history         Claude streaming       Uplink queue           │
│                                                                      │
│  Sample · Hazard · Metrics · Fleet · Replay services                 │
│  Custody, shared hazard map, KPIs, fleet view, checkpoints/what-if   │
│                                                                      │
│  ┌────────────────────────────────────────────────────────────────┐  │
│  │                        Event Bus                               │  │
│  │       In-memory (default)  ↔  Redis Streams (USE_REDIS)        │  │
│  └────────────────────────────────────────────────────────────────┘  │
└───────────────────────┬───────────────────────────┬───────────────────┘
                        │                           │
                        ▼                           ▼
              Redis Streams (optional)    SQLite (dev) / PostgreSQL
                                                 Persistence
```

### Core Services

| Service | Responsibility |
|---|---|
| Mission service | Mission lifecycle, objectives, rover relationships, environment generation; serves the environment and the terrain editor endpoint |
| Planning service | A\*, RL planning (heuristic or trained policy), multi-agent objective distribution |
| Simulation service | Rover digital twins, plan execution, anomalies, FPS, AEGIS, opportunistic detours, hazard reroutes, instrument wear, sols and resource budgets, environment evolution and terrain physics, terrain edits |
| Telemetry service | Real-time WebSocket telemetry, event history, anomaly resolution and the contact watchdog |
| Explainability service | Structured decision records and Claude-powered explanations |
| Communication service | Communication windows and queued uplink commands |
| Sample service | Sample registry, uplink-gated onboard analysis, archiving and chain of custody |
| Hazard service | Shared per-mission hazard map built from anomaly events; penalties used by every planner |
| Metrics service | Operations KPIs per mission: science return, plan adherence, uptime, coverage |
| Fleet service | One snapshot of every active mission: maps, live rovers, fleet summary, alert roll-up |
| Replay service | Mission checkpoints, what-if branches and side-by-side comparison |

---

## Technology Stack

| Layer | Technology |
|---|---|
| Backend | Python 3.12, FastAPI, Pydantic |
| Simulation | NumPy, custom digital-twin and environment simulation |
| Planning | A\*, reinforcement learning, multi-agent coordination |
| AI explainability | Anthropic Claude |
| Persistence | SQLAlchemy (async), Alembic; SQLite by default, PostgreSQL in Docker |
| Event streaming | In-memory event bus; Redis Streams optional |
| Real-time communication | WebSockets, Server-Sent Events |
| Frontend | React 18, TypeScript, Vite |
| UI system | CSS design tokens (dark / light), Lucide icons, Inter + JetBrains Mono (self-hosted via Fontsource) |
| 3D visualization | Three.js, React Three Fiber, Drei |
| Frontend state/data | Zustand, TanStack Query |
| Charts | Recharts |
| Infrastructure | Docker Compose |
| Python tooling | uv, pytest, pytest-asyncio (Ruff and mypy optional) |
| Frontend tooling | ESLint (typescript-eslint, React hooks), TypeScript strict mode |

---

## Quick Start

### Prerequisites

| Tool | Version | Notes |
|---|---|---|
| [uv](https://docs.astral.sh/uv/) | >= 0.5 | Installs Python 3.12+ for the backend if it is missing |
| Node.js + npm | >= 20 | For the frontend |
| make, curl, lsof | | Present on macOS and most Linux distributions |
| Docker + Compose | Optional | Only for the PostgreSQL + Redis stack |

Nothing else is needed: the default database is a SQLite file and the event bus runs in memory.

### 1. Clone and verify the local environment

```bash
git clone https://github.com/ajmcastro/space-mission-control-center.git
cd space-mission-control-center
make env-check
```

### 2. Install dependencies

```bash
make install
```

This installs:

- backend Python dependencies with `uv` (into `backend/.venv`);
- frontend dependencies with `npm`;
- `backend/.env`, copied from `backend/.env.example` the first time. Every setting has a working default; see [Development → Configuration](docs/development.md#configuration).

**Optional, Claude explanations:** put an [Anthropic API key](https://console.anthropic.com/) in `backend/.env` (`ANTHROPIC_API_KEY=sk-ant-...`) to enable the Claude plan analysis, science brief and maintenance brief. Without it, everything else works and those panels show a short "not configured" message.

### 3. Start the application

```bash
make dev
```

The services are then available at:

- **Frontend:** `http://localhost:5173`
- **Backend API:** `http://localhost:8000`
- **OpenAPI / Swagger:** `http://localhost:8000/docs`

`make dev` stops anything already on ports 8000 and 5173 first; `Ctrl+C` stops both servers (or `make stop` from another terminal). You can also start each server separately:

```bash
make dev-backend
make dev-frontend
```

**Database:** on first start the backend creates `backend/mission_control.db` with the full schema. On every later start it applies any pending migrations, so after a `git pull` you only restart (`make migrate` does the same by hand). To start over, stop the servers and delete that file.

### 4. Fly your first mission

1. **Plan it:** on the Dashboard click **New mission** (or `G P`), name it, click **Generate** under *Auto-generate* (or click the survey grid to place objectives), then **Create mission**.
2. **Start it:** in the mission view, click **Start mission**.
3. **Deploy rovers:** click **Deploy rover** (up to four). Each lands at the base site (0, 0).
4. **Plan routes:** on a rover card pick **A\*** or **RL** and click **Plan route**, or click **Coordinate all rovers** to share the objectives across the fleet (tick **Maximize science** to assign them by science return).
5. **Execute:** click **Execute** on each rover card, then watch the Map and 3D tabs. Telemetry, anomalies, samples and instrument health fill in as the rovers drive.
6. **Intervene:** resolve anomalies, approve AEGIS proposals, change budgets or recalibrate instruments. These go out through the uplink window, so a command may wait for the next window; the countdown is in the top bar.
7. **Debrief:** replay the traverse on the Timeline or in 3D, open the Explain tab for every step's rationale (and **Analyze plan** with Claude), or branch a checkpoint into a what-if mission and compare outcomes.

Press `?` at any time for the keyboard shortcuts and `⌘K` (`Ctrl+K`) for the command palette. The same flow from the command line is in [API Workflows](docs/api-workflows.md).

---

## Docker Compose

A production-like local stack is available with Docker Compose (Docker must be running):

```bash
make docker-up-d
```

It runs the backend against PostgreSQL with the Redis Streams event bus enabled (`USE_REDIS=true`); the schema is created and migrated on startup as above. The frontend container's dev server proxies `/api` to the backend container. The first start builds the backend image and installs the frontend packages, so it takes a few minutes.

Services:

| Service | Address |
|---|---|
| Frontend | `http://localhost:5173` |
| Backend API | `http://localhost:8000` |
| PostgreSQL | `localhost:5432` |
| Redis | `localhost:6379` |

Useful commands:

```bash
make docker-logs
make docker-down
make docker-rebuild
```

To remove containers and volumes:

```bash
make docker-down-v
```

---

## Example Mission Workflow

A typical mission follows this sequence:

```text
Create Mission
      │
      ▼
Define Objectives
      │
      ▼
Start Mission
      │
      ▼
Spawn Rover(s)
      │
      ▼
Select Planner
   A* or RL
      │
      ▼
Generate Plan
      │
      ▼
Execute Plan
      │
      ├───────────────┐
      ▼               ▼
Telemetry       Autonomous Events
      │               │
      └───────┬───────┘
              ▼
      Mission Control UI
              │
              ▼
      Timeline / Debriefing
```

The easiest way to explore this workflow is through the frontend.

The backend also exposes a REST API, WebSocket telemetry interfaces, and SSE endpoints for streamed AI explanations. Interactive API documentation is available from `/docs` while the backend is running.

---

## Documentation

The README provides the high-level project overview. Detailed technical and operational documentation is available in `docs/`:

| Document | Contents |
|---|---|
| [Architecture](docs/architecture.md) | Backend/frontend architecture, domain models, services, persistence, event bus, and real-time interfaces |
| [API Workflows](docs/api-workflows.md) | Runnable `curl` workflows for every feature, from a single-rover mission to what-if branches, and the endpoint table |
| [Mission Planning](docs/mission-planning.md) | A* with directional slope, turn and forecast-aware costs; RL planning with the heuristic and trained policies and the planner benchmark; multi-agent coordination, science-value optimization, sol forecasts, and mission replay / what-if branches |
| [Autonomy](docs/autonomy.md) | Fault Protection System, anomalies and safe mode, AEGIS-style target selection, autonomy levels, opportunistic science, shared hazard maps, the contact watchdog, and onboard vs ground control |
| [Digital Twin](docs/digital-twin.md) | Rover state, terrain physics (slope, turns, geyser pressure cycles, wind and fallout), battery, resource budgets and sols, instrument health, fog of war, terrain editing, dynamic environmental events, and telemetry |
| [Communications](docs/communications.md) | Communication windows, uplink gating and queues, delayed supervision, and event delivery |
| [Development](docs/development.md) | Setup, Make targets, configuration (every setting), the database and migrations, Docker, testing, extension points, Claude integration, roadmap and feature backlog |

For interactive REST API documentation, run the backend and open `http://localhost:8000/docs`.

---

## Project Structure

```text
space-mission-control-center/
│
├── backend/
│   ├── main.py              FastAPI app, lifespan wiring, background listeners
│   ├── api/deps.py          dependency injection for service singletons
│   ├── core/
│   │   ├── models/          Pydantic domain models (mission, rover, plan, sample, hazard, instrument, checkpoint…) and the pure terrain-physics rules (`physics.py`)
│   │   ├── db_models/       SQLAlchemy rows
│   │   ├── repositories/    domain ↔ row translation
│   │   ├── events/          event bus abstraction (in-memory, Redis Streams)
│   │   └── config.py        settings (env vars)
│   ├── services/            one package per service: router.py, service.py, schemas.py
│   │   ├── mission_service/  planning_service/  simulation_service/  telemetry_service/
│   │   ├── explainability_service/  comm_service/  sample_service/  hazard_service/
│   │   └── metrics_service/  fleet_service/  replay_service/
│   ├── tools/               benchmark.py (make benchmark), train_rl.py (make train-rl)
│   ├── alembic/             schema migrations (applied on startup by core/schema.py)
│   ├── tests/               pytest suite (unit tests per subsystem + API integration)
│   ├── .env.example         every setting with its default
│   ├── pyproject.toml
│   └── Dockerfile
│
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── ui/          design-system primitives (Button, Badge, Panel, Meter…)
│   │   │   ├── shell/       app shell, command palette, toasts, shortcuts help
│   │   │   ├── three/       3D scene: terrain, sky, plumes, fog, rovers, cameras, markers
│   │   │   └── …            GridMap, TimelinePlayer, WhatIfPanel, FleetMiniMap, OperationsMetrics, charts
│   │   ├── pages/
│   │   │   ├── Dashboard.tsx, Fleet.tsx, Compare.tsx, MissionPlanner.tsx
│   │   │   └── mission/     mission workspace, side panel, one file per tab
│   │   ├── theme/           semantic tones and terrain palette
│   │   ├── styles/          design tokens (dark / light) and component styles
│   │   ├── lib/             shared logic (telemetry replay, checkpoint labels, KPI definitions)
│   │   ├── hooks/ store/ services/ types/
│   └── package.json
│
├── docs/                    architecture, API workflows, planning, autonomy, digital twin, communications, development
│
├── infra/
│   └── docker-compose.yml
│
├── images/
│   ├── README screenshots (dark theme)
│   └── light/  light-theme screenshots
│
├── Makefile
├── CLAUDE.md
├── LICENSE
└── README.md
```

---

## Developer Commands

The repository exposes common development tasks through `make`.

| Command | Purpose |
|---|---|
| `make help` | Show all available commands |
| `make env-check` | Verify required tools |
| `make install` | Install backend and frontend dependencies |
| `make dev` | Start backend and frontend |
| `make dev-backend` | Start FastAPI with hot reload |
| `make dev-frontend` | Start the Vite development server |
| `make stop` / `make restart` | Stop the dev servers / stop and start them again |
| `make test` | Run backend tests |
| `make test-unit` | Run unit tests |
| `make test-api` | Run API integration tests |
| `make lint` | Lint the backend (Ruff, optional) and the frontend (ESLint) |
| `make build` | Type-check and build the frontend |
| `make docker-up-d` | Start the Docker stack |
| `make docker-down` | Stop the Docker stack |
| `make migrate` | Apply Alembic migrations |
| `make benchmark` | Compare A\*, heuristic RL and trained RL on seeded maps |
| `make train-rl` | Refit the trained RL policy (NumPy) |
| `make openapi-dump` | Export the OpenAPI specification |

Run:

```bash
make help
```

for the complete command reference, or see [Development → Make Targets](docs/development.md#make-targets).

---

## Testing

Run the backend test suite with:

```bash
make test
```

Additional targets are available for more focused validation:

```bash
make test-unit
make test-api
make test-verbose
```

The tests cover areas such as:

- mission planning;
- A\* pathfinding;
- rover simulation;
- autonomous behavior;
- AEGIS-style target selection;
- communication windows;
- sample chain of custody;
- opportunistic science;
- shared hazard maps and dynamic replanning;
- instrument health, sensor faults and maintenance;
- operations metrics (KPI maths and the metrics API);
- resource-aware scheduling (sols, rests, deferral and refusal);
- the multi-mission fleet overview;
- the contact watchdog (silence detection, recovery, restore);
- mission replay checkpoints, what-if branches and comparison;
- the exploration map, terrain editing and uplink delivery estimates;
- terrain physics (directional slope, turns, geyser pressure cycles and forecasts, wind and fallout);
- the trained RL policy (deterministic training, at least the heuristic's success rate on the benchmark);
- database start-up (fresh, outdated and pre-migration databases);
- API behavior (integration tests in `tests/test_mission_api.py`, at least one per endpoint).

Tests run against a throwaway SQLite file, so your development database is never touched.

---

## API and Real-Time Interfaces

The backend exposes several types of interfaces.

### REST

Everything is exposed through versioned FastAPI endpoints under `/api/v1`, grouped by service:

| Prefix | Covers |
|---|---|
| `/missions` | Mission CRUD, start and complete, environment and the terrain editor |
| `/planning` | A* / RL plans (heuristic or trained policy), the RL policies, manual waypoints, multi-agent coordination, science heatmap |
| `/simulation` | Rovers, plan execution, autonomy and AEGIS proposals, ground targets, deviation and resource budgets, instruments |
| `/telemetry` | Event history, the live WebSocket, anomalies and their resolution, contact status |
| `/explain` | Structured explanations and Claude streaming |
| `/comm` | Uplink-window status and queued commands |
| `/samples` | Sample registry, onboard analysis, archiving |
| `/hazards` | The shared hazard map |
| `/metrics` | Operations KPIs and the per-cell exploration map |
| `/fleet` | The multi-mission overview |
| `/replay` | Checkpoints, what-if branches and comparisons |

Ground-control actions are gated by the uplink window and return either the result or the queued command. See [API Workflows](docs/api-workflows.md) for runnable examples and the full endpoint table.

Run the backend and open:

```text
http://localhost:8000/docs
```

for the interactive OpenAPI documentation.

### WebSockets

Telemetry is pushed to connected clients in real time using WebSockets.

### Server-Sent Events

Claude-powered explanations can be streamed progressively using SSE.

This separation keeps operational APIs, high-frequency telemetry, and streamed natural-language explanations on interfaces that fit their communication patterns.

---

## Persistence and Event Streaming

The default development architecture supports lightweight local execution, while the Docker stack adds production-like infrastructure.

### SQLite and PostgreSQL

Mission-control data is persisted through SQLAlchemy's asynchronous interfaces: SQLite by default for local development, PostgreSQL in the Docker stack or whenever `DATABASE_URL` points at one.

Alembic manages schema migrations (`make migrate`).

### Redis Streams

Redis provides the production-like event-streaming implementation (`USE_REDIS=true`).

The event bus is abstracted so that the application uses an in-memory implementation by default and Redis Streams when configured, falling back to in-memory if Redis is unreachable.

This keeps domain logic separated from the concrete event-transport mechanism.

---

## Why Enceladus?

Enceladus is an interesting setting for autonomous-system research because a robotic explorer would operate:

- extremely far from Earth;
- under significant communication delay;
- with intermittent opportunities for ground interaction;
- in a geologically active environment;
- with incomplete knowledge of local terrain;
- under strict energy and safety constraints.

Those characteristics make it a useful scenario for exploring several engineering problems at once:

- autonomous mission planning;
- delayed human supervision;
- fault protection;
- science autonomy;
- digital twins;
- multi-agent coordination;
- explainable autonomous decisions.

The environment is simulated, but the software concerns are representative of real challenges in remote autonomous operations.

---

## Design Principles

### Autonomy with observability

Autonomous behavior should not become opaque behavior.

The system records telemetry, anomalies, mission events, planning information, and structured decisions so that mission controllers can inspect what happened.

### LLMs as an explanation layer

Claude is used to make structured operational information easier for humans to interpret.

Mission execution does not depend on an LLM inventing the system state.

### Multiple planning strategies

A\* and RL coexist intentionally.

The project is designed to compare approaches and make planning behavior visible rather than hiding everything behind a single black-box planner.

### Production-like, not production-claimed

The architecture deliberately includes technologies and patterns commonly found in production systems — persistence, event streaming, migrations, typed APIs, real-time interfaces, containers, and tests — while remaining a simulation and educational project.

---

## Limitations

This project is a software simulation and should not be interpreted as flight-qualified or spacecraft-certified mission-control software.

In particular:

- rover physics are simplified;
- terrain and Enceladus environmental behavior are synthetic models;
- the RL planner is educational rather than a flight-certified policy;
- autonomous fault protection uses simulated failure modes;
- communication windows approximate remote-operation constraints;
- Claude explanations are informational and are not authoritative control decisions;
- the system does not attempt to implement all operational, safety, redundancy, or verification requirements of a real spacecraft mission.

These simplifications are intentional: they keep the repository practical while allowing realistic autonomous-system architecture ideas to be explored end to end.

---

## Potential Future Work

Possible extensions include:

- continuous integration with GitHub Actions;
- a deeper learned planner (a neural value function or a full RL training loop) measured on the existing benchmark;
- richer rover dynamics and power models;
- more realistic orbital communication-window models;
- additional autonomous science strategies;
- explicit multi-agent negotiation and task reallocation;
- richer mission-risk models;
- simulation reproducibility and experiment tracking;
- metrics for autonomy quality and plan robustness;
- OpenTelemetry-based observability;
- distributed backend deployment;
- ROS 2 or robotics-simulator integration;
- integration with higher-fidelity planetary simulation environments.

Smaller, concrete items are tracked in [Development → Not yet built](docs/development.md#not-yet-built).

---

## License

This project is licensed under the **MIT License**.

See [LICENSE](LICENSE) for details.

---

## Author and AI-assisted tools

This project was designed and implemented by **Antonio de Castro**, with AI-assisted development using Claude Code (model Sonnet4.6 / Sonnet5 / Opus 5.5).

---

## Acknowledgements

This project explores the intersection of:

**Space Robotics × Autonomous Systems × Digital Twins × Multi-Agent Systems × AI Engineering**

Enceladus provides the mission scenario; the repository provides a practical environment for experimenting with how autonomous robotic missions can be planned, simulated, monitored, explained, and controlled using a modern software stack.
