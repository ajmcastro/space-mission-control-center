# API Workflows

[← Back to README](../README.md)

Runnable `curl` workflows for exercising the mission-control backend, grouped by the version that introduced each feature. Start the backend first (`make dev` or `make dev-backend`). Later sections reuse the `BASE`, `MISSION_ID`, `ROVER_ID` and `PLAN_ID` variables set in the first one, and some need a rover that has driven for a while (samples, anomalies, checkpoints) before they return anything. The examples use `curl` and `python3` for JSON. For interactive endpoint discovery, run the backend and open `http://localhost:8000/docs`.

## V1 — Single-Rover Mission

```bash
BASE=http://localhost:8000/api/v1

# 1. Create a mission with objectives
MISSION=$(curl -s -X POST $BASE/missions/ -H "Content-Type: application/json" -d '{
  "name": "Alpha Geyser Survey",
  "description": "Investigate active geyser zone in grid sector Alpha",
  "grid_width": 20,
  "grid_height": 20,
  "objectives": [
    {"type": "reach_waypoint", "target_x": 8, "target_y": 6, "priority": 1},
    {"type": "collect_sample",  "target_x": 12, "target_y": 10, "priority": 2},
    {"type": "return_to_base",  "target_x": 0,  "target_y": 0,  "priority": 3}
  ]
}')
MISSION_ID=$(echo $MISSION | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# 2. Start the mission
curl -s -X POST $BASE/missions/$MISSION_ID/start | python3 -m json.tool

# 3. Spawn a rover
ROVER=$(curl -s -X POST $BASE/simulation/rovers -H "Content-Type: application/json" -d "{
  \"mission_id\": \"$MISSION_ID\",
  \"name\": \"Enc-Rover-Alpha\",
  \"start_x\": 0,
  \"start_y\": 0
}")
ROVER_ID=$(echo $ROVER | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# 4. Generate a plan: planner may be "astar" or "rl"
PLAN=$(curl -s -X POST $BASE/planning/auto -H "Content-Type: application/json" -d "{
  \"mission_id\": \"$MISSION_ID\",
  \"rover_id\": \"$ROVER_ID\",
  \"planner\": \"astar\"
}")
PLAN_ID=$(echo $PLAN | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# 5. Execute asynchronously
curl -s -X POST $BASE/simulation/run -H "Content-Type: application/json" -d "{
  \"mission_id\": \"$MISSION_ID\",
  \"plan_id\": \"$PLAN_ID\"
}"

# 6. Simulation status
curl -s $BASE/simulation/$MISSION_ID/status | python3 -m json.tool

# 7. Recent telemetry
curl -s "$BASE/telemetry/events/$MISSION_ID?limit=20" | python3 -m json.tool

# 8. Structured plan explanation
curl -s $BASE/explain/plan/$PLAN_ID | python3 -m json.tool

# 9. Mission summary
curl -s $BASE/explain/mission/$MISSION_ID | python3 -m json.tool
```

## V3 — Multi-Rover + RL + Claude

Create and start a mission as above, then spawn at least two rovers.

```bash
BASE=http://localhost:8000/api/v1

spawn() {
  curl -s -X POST $BASE/simulation/rovers -H "Content-Type: application/json" \
    -d "{\"mission_id\": \"$MISSION_ID\", \"name\": \"$1\", \"start_x\": 0, \"start_y\": 0}" \
    | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])"
}
ROVER_ID_1=$(spawn Enc-Rover-Beta)
ROVER_ID_2=$(spawn Enc-Rover-Gamma)
```

### RL planning for one rover

```bash
curl -s -X POST $BASE/planning/auto -H "Content-Type: application/json" -d "{
  \"mission_id\": \"$MISSION_ID\",
  \"rover_id\": \"$ROVER_ID\",
  \"planner\": \"rl\"
}" | python3 -m json.tool
```

### Multi-agent coordination

The coordinator returns one plan per rover. Set `"optimize_science": true` to assign objectives by science ROI instead of travel cost.

```bash
PLAN_IDS=$(curl -s -X POST $BASE/planning/multi-agent -H "Content-Type: application/json" -d "{
  \"mission_id\": \"$MISSION_ID\",
  \"rover_ids\": [\"$ROVER_ID_1\", \"$ROVER_ID_2\"],
  \"optimize_science\": false
}" | python3 -c "import sys,json; print(' '.join(p['id'] for p in json.load(sys.stdin)))")
```

Execute each rover plan; they run concurrently:

```bash
for PLAN_ID in $PLAN_IDS; do
  curl -s -X POST $BASE/simulation/run -H "Content-Type: application/json" \
    -d "{\"mission_id\": \"$MISSION_ID\", \"plan_id\": \"$PLAN_ID\"}"
done
```

### Claude explanation

Requires `ANTHROPIC_API_KEY`.

```bash
curl -sN "$BASE/explain/llm/plan/$PLAN_ID" | grep '^data:' | head -5
```

## V4 — Autonomy, Dynamic Environment, and Communications

V4 adds fog of war, Fault Protection, dynamic terrain, science-value maps, AEGIS-style target selection, and communication-window gating.

### Inspect fog-of-war progress

```bash
ENV_ID=$(curl -s $BASE/missions/$MISSION_ID | \
  python3 -c "import sys,json; print(json.load(sys.stdin)['environment_id'])")

curl -s $BASE/missions/$MISSION_ID/environment | python3 -c "
import sys, json
env = json.load(sys.stdin)
cells = [c for row in env['grid']['cells'] for c in row]
revealed = sum(c['revealed'] for c in cells)
print(f\"{revealed}/{len(cells)} cells revealed | sim_tick={env['sim_tick']} | night={env['is_night']}\")
"
```

### Observe anomalies, FPS, and terrain events

Fault Protection and terrain events are background/probabilistic behaviors rather than direct request/response actions.

```bash
watch -n 2 "curl -s $BASE/telemetry/anomalies/$MISSION_ID | python3 -m json.tool"
```

FPS decisions and terrain changes are stored as `mission_event` telemetry, with the bus event in the payload (`fps.rule_triggered`, `fps.safe_mode_entered`, `terrain.geyser_eruption`, `terrain.geyser_dormancy`, `terrain.ice_fracture`, `terrain.frost_cycle_start`, `terrain.frost_cycle_end`, `terrain.wind_changed`):

```bash
curl -s "$BASE/telemetry/events/$MISSION_ID?types=mission_event&limit=50" | python3 -m json.tool
```

### Resolve anomalies

Resolution is uplink-gated. It restores a stuck, comm-lost or safe-mode rover to idle (a `low_battery` resolution also recharges it).

```bash
ANOMALY_ID=$(curl -s $BASE/telemetry/anomalies/$MISSION_ID | python3 -c "import sys,json; print(json.load(sys.stdin)[0]['id'])")
curl -s -X PATCH $BASE/telemetry/anomalies/$ANOMALY_ID/resolve \
  -H "Content-Type: application/json" -d '{"resolution": "ignored"}' | python3 -m json.tool

# Dismiss every pending anomaly of the mission
curl -s -X POST $BASE/telemetry/anomalies/$MISSION_ID/dismiss-all | python3 -m json.tool
```

### Science-value heatmap

```bash
curl -s $BASE/planning/environments/$ENV_ID/science-heatmap | python3 -m json.tool
```

### Change rover autonomy

Ground-control autonomy changes are communication-window gated.

```bash
curl -s -X PATCH $BASE/simulation/rovers/$ROVER_ID/autonomy \
  -H "Content-Type: application/json" \
  -d '{"level": "fully_autonomous"}' | python3 -m json.tool
```

Supported levels are `supervised`, `semi_autonomous` and `fully_autonomous`.

A supervised rover that runs out of objectives proposes an AEGIS target and waits:

```bash
curl -s $BASE/simulation/rovers/$ROVER_ID/aegis-proposal | python3 -m json.tool
curl -s -X POST $BASE/simulation/rovers/$ROVER_ID/aegis-proposal/approve | python3 -m json.tool   # or /reject
```

### Send a rover to a ground-selected target (V6)

Validated immediately (`409` with a reason if the mission is not active, the rover is busy, or the cell is outside the grid or impassable), then delivered through the communication-window gate.

```bash
curl -s -X POST $BASE/simulation/rovers/$ROVER_ID/target \
  -H "Content-Type: application/json" \
  -d '{"x": 12, "y": 10}' | python3 -m json.tool
```

The response is an `UplinkResult`: `delivered: true` when the route started now, or `delivered: false` with the queued `ground_target` uplink.

### Inspect communication status and queued uplinks

```bash
curl -s $BASE/comm/status | python3 -m json.tool
curl -s $BASE/comm/$MISSION_ID/queue | python3 -m json.tool
```

## V5 — Sample Chain of Custody

Every executed `collect_sample` command registers a sample. List the registry and its summary:

```bash
curl -s $BASE/samples/mission/$MISSION_ID | python3 -m json.tool
curl -s $BASE/samples/mission/$MISSION_ID/summary | python3 -m json.tool
SAMPLE_ID=$(curl -s $BASE/samples/mission/$MISSION_ID | python3 -c "import json,sys; print(json.load(sys.stdin)[0]['id'])")
```

Command an onboard analysis. It is uplink-gated (`UplinkResult`, kind `analyse_sample`) and validated first (`409` with a reason if the sample is not `collected` or the rover is disabled). Results arrive after `SAMPLE_ANALYSIS_SECONDS` once the rover is parked; a rover whose battery would dip below its reserve rests first (a `sol.ended` / `sol.started` pair):

```bash
curl -s -X POST $BASE/samples/$SAMPLE_ID/analyse | python3 -m json.tool
curl -s $BASE/samples/$SAMPLE_ID | python3 -m json.tool   # state, analysis, custody
```

Archive an analysed sample with an optional note (`409` until it is analysed):

```bash
curl -s -X POST $BASE/samples/$SAMPLE_ID/archive \
  -H "Content-Type: application/json" \
  -d '{"note": "Priority sample for return"}' | python3 -m json.tool
```

Claude science brief for the whole sample set (requires `ANTHROPIC_API_KEY`):

```bash
curl -sN "$BASE/explain/llm/samples/$MISSION_ID" | grep '^data:' | head -5
```

## V5 — Opportunistic Science

Each rover has a deviation budget (max cells off its route for an onboard detour; `0` disables). Changing it is uplink-gated:

```bash
curl -s -X PATCH $BASE/simulation/rovers/$ROVER_ID/deviation-budget \
  -H "Content-Type: application/json" \
  -d '{"budget": 2}' | python3 -m json.tool
```

Detours taken while a plan runs are stored as `opportunistic_science` telemetry and listed in the plan explanation:

```bash
curl -s "$BASE/telemetry/events/$MISSION_ID?limit=2000" \
  | python3 -c "import json,sys; [print(e['payload']) for e in json.load(sys.stdin) if e['type']=='opportunistic_science']"
curl -s $BASE/explain/plan/$PLAN_ID | python3 -c "import json,sys; print(json.dumps(json.load(sys.stdin)['deviations'], indent=2))"
```

## V5 — Shared Hazard Maps

Terrain-caused anomalies from any rover are recorded on the mission's shared hazard map; every planner adds the penalty to A* cost.

```bash
# Aggregated cells (penalty, marks, anomaly types, reporting rovers) and raw marks
curl -s $BASE/hazards/mission/$MISSION_ID | python3 -m json.tool

# Plans record what they steered around; reroutes made while driving are listed too
curl -s $BASE/explain/plan/$PLAN_ID \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print(json.dumps({k: d[k] for k in ('hazard_avoidance', 'hazard_reroutes')}, indent=2))"

# Reroutes, marks and clears are hazard_event telemetry; `types=` returns only the newest events of those types
curl -s "$BASE/telemetry/events/$MISSION_ID?types=hazard_event&limit=50" | python3 -m json.tool
curl -s "$BASE/telemetry/events/$MISSION_ID?limit=2000" \
  | python3 -c "import json,sys; [print(e['payload']) for e in json.load(sys.stdin) if e['type']=='hazard_event']"

# Clear the map (not uplink-gated)
curl -s -X DELETE $BASE/hazards/mission/$MISSION_ID | python3 -m json.tool
```

## V5 — Instrument Health

```bash
# Instrument health, fault chance per use, uses left before degrading, recommendations
curl -s $BASE/simulation/rovers/$ROVER_ID/instruments | python3 -m json.tool

# Recalibrate the spectrometer (uplink-gated; the rover must be parked)
curl -s -X POST $BASE/simulation/rovers/$ROVER_ID/instruments/spectrometer/maintain | python3 -m json.tool

# Claude maintenance brief (SSE)
curl -N $BASE/explain/llm/instruments/$ROVER_ID
```

## V5 — Operations Metrics

```bash
# KPIs for every mission (as shown on the Dashboard)
curl -s $BASE/metrics/missions | python3 -m json.tool

# One mission with a per-rover breakdown
curl -s $BASE/metrics/missions/$MISSION_ID \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print({k: d[k] for k in ('science_return_rate','plan_adherence_pct','uptime_pct','coverage_pct')})"

```

## V5 — Resource-Aware Scheduling

```bash
# Tighten a rover's budget (uplink-gated)
curl -s -X PATCH $BASE/simulation/rovers/$ROVER_ID/resource-budget \
  -H "Content-Type: application/json" -d '{"max_steps_per_sol": 12, "battery_reserve_pct": 25}' | python3 -m json.tool

# A new plan carries its sol forecast
curl -s -X POST $BASE/planning/auto -H "Content-Type: application/json" \
  -d "{\"mission_id\": \"$MISSION_ID\", \"rover_id\": \"$ROVER_ID\", \"start_x\": 0, \"start_y\": 0}" \
  | python3 -c "import json,sys; print(json.dumps(json.load(sys.stdin)['metadata']['sol_plan'], indent=2))"

# Sols, rests, deferrals and refusals while executing
curl -s "$BASE/telemetry/events/$MISSION_ID?limit=2000" \
  | python3 -c "import json,sys; [print(e['payload']) for e in json.load(sys.stdin) if e['type']=='sol_event']"
```

## V5 — Multi-Mission Fleet View

```bash
# Every active mission at once: summary, compact maps with live rovers, alert roll-up
curl -s $BASE/fleet/overview | python3 -c "
import json, sys
d = json.load(sys.stdin)
print(d['summary'])
for a in d['alerts'][:5]:
    print(a['severity'], a['type'], a['mission_name'], a['rover_name'])"
```

Each mission's `terrain` is a list of rows of one-letter codes: `F` flat, `R` rocky, `I` ice, `C` crater, `G` active geyser, `D` dormant geyser and `X` crevasse. A lower-case code means the cell is still under fog of war.

## V5 — Mission Replay & What-If

```bash
# Checkpoints (automatic at plan start, sol end and completion; or save one now)
curl -s $BASE/replay/missions/$MISSION_ID/checkpoints | python3 -m json.tool
CHECKPOINT_ID=$(curl -s -X POST $BASE/replay/missions/$MISSION_ID/checkpoints -H "Content-Type: application/json" \
  -d '{"label": "Before the ridge"}' | python3 -c "import json,sys; print(json.load(sys.stdin)['id'])")

# Branch from a checkpoint with a different strategy and budget, and run it
# strategy: multi_agent | multi_agent_science | astar | rl
BRANCH=$(curl -s -X POST $BASE/replay/checkpoints/$CHECKPOINT_ID/branch -H "Content-Type: application/json" \
  -d '{"strategy": "multi_agent_science", "max_steps_per_sol": 15, "deviation_budget": 0}' \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['mission']['id'])")

# Branches of a mission, and a side-by-side comparison
curl -s $BASE/replay/missions/$MISSION_ID/branches | python3 -m json.tool
curl -s "$BASE/replay/compare?a=$MISSION_ID&b=$BRANCH" \
  | python3 -c "import json,sys; [print(k['label'], k['a'], '->', k['b'], k['better']) for k in json.load(sys.stdin)['kpis']]"
```

## V7 — Autonomy Depth, Exploration and Simulation Fidelity

### Uplink delivery estimates and the contact watchdog

```bash
# Each queued command has estimated_delivery_at, delivery_attempts and last_error
curl -s $BASE/comm/$MISSION_ID/queue \
  | python3 -c "import json,sys; [print(u['kind'], 'due', u['estimated_delivery_at'], 'attempts', u['delivery_attempts']) for u in json.load(sys.stdin)]"

# Contact watchdog: last heard, seconds silent, out of contact, pending recovery command
curl -s $BASE/telemetry/contact/$MISSION_ID | python3 -m json.tool
```

### Exploration map and science coverage

```bash
# One digit per cell (0 uncharted, 1 charted, 2 traversed, 3 sampled, 4 analysed)
curl -s $BASE/metrics/missions/$MISSION_ID/exploration \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['counts'], d['science_coverage_pct']); print('\n'.join(d['levels']))"
```

### Edit the terrain

Not uplink-gated: it changes the simulated world. The whole batch is refused (`409` with the reason) if any edit would wall in the base site, a rover or an objective, put a sample in a crevasse, or set a geyser state on another terrain.

```bash
curl -s -X PATCH $BASE/missions/$MISSION_ID/environment/cells -H "Content-Type: application/json" -d '{"edits": [
  {"x": 6, "y": 3, "terrain": "crevasse"},
  {"x": 9, "y": 9, "terrain": "geyser", "geyser_active": false},
  {"x": 4, "y": 7, "has_sample": true}
]}' | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['applied'], 'live' if d['live'] else 'stored', 'blocking', d['blocking'])"
```

### Wind, vent forecasts and route physics

The environment carries the mission wind, each cell's plume fallout and (with `TERRAIN_GEYSER_MODEL=pressure`) a forecast for every vent. While rovers drive, `GET …/environment` returns the shared live environment, so pressure and forecasts are current.

```bash
curl -s $BASE/missions/$MISSION_ID/environment | python3 -c "
import sys, json
env = json.load(sys.stdin)
w = env['wind']
print(f\"wind toward {w['direction_deg']:.0f}° at {w['speed']:.2f} (tick {env['sim_tick']})\")
for f in env['geyser_forecast']:
    print(f\"  vent ({f['x']},{f['y']}) {'erupting' if f['active'] else 'dormant'} p={f['pressure']:.2f}, \"
          f\"{'dormant' if f['active'] else 'erupts'} in {f['ticks_until']} ticks (~{f['eta_seconds']} s)\")
print(sum(c['fallout'] > 0 for row in env['grid']['cells'] for c in row), 'cells under fallout')
"

# What slope, turns and fallout did to a plan's route (also in GET /explain/plan/{id} → physics)
curl -s $BASE/planning/$PLAN_ID | python3 -c "import json,sys; print(json.load(sys.stdin)['metadata'].get('physics'))"
```

### Trained RL policy

`RL_POLICY` (default `trained`) picks the policy; `rl_policy` overrides it for one request (`422` for anything other than `heuristic` or `trained`). The plan records it in `metadata.policy_kind`.

```bash
curl -s $BASE/planning/policies | python3 -m json.tool   # default policy, both policies, the model's fit

curl -s -X POST $BASE/planning/auto -H "Content-Type: application/json" -d "{
  \"mission_id\": \"$MISSION_ID\",
  \"rover_id\": \"$ROVER_ID\",
  \"planner\": \"rl\",
  \"rl_policy\": \"trained\"
}" | python3 -c "import json,sys; p=json.load(sys.stdin); print(p['metadata']['policy_kind'], len(p['steps']), 'steps')"
```

The planners are compared offline, without the server or the database, by `make benchmark`; `make train-rl` refits the model (see [Mission Planning → Benchmark](mission-planning.md#benchmark)).

## Important API Groups

| Method / group | Purpose |
|---|---|
| `/api/v1/missions` | Mission CRUD (`PATCH …/{id}` edits name and description, `DELETE` removes the mission and everything it recorded); `POST …/{id}/start` and `…/complete`; `GET …/{id}/environment` (live while rovers drive; wind, fallout, vent forecasts); `PATCH …/{id}/environment/cells` (terrain editor) |
| `/api/v1/planning/auto` | A* or RL plan for one rover (`rl_policy`: heuristic or trained) |
| `/api/v1/planning/policies` | The RL policies, the default (`RL_POLICY`) and the trained model's fit |
| `/api/v1/planning/manual` | Plan through given waypoints |
| `/api/v1/planning/multi-agent` | Distribute objectives across rovers and plan each (`optimize_science` for science ROI) |
| `/api/v1/planning/{plan_id}` | One plan |
| `/api/v1/planning/mission/{mission_id}` | A mission's current plan (`/all` for every plan) |
| `/api/v1/planning/environments/{id}/science-heatmap` | Science-value map |
| `/api/v1/simulation/rovers` | Spawn and list rovers; `GET …/{rover_id}` for one |
| `/api/v1/simulation/run` | Execute a plan |
| `/api/v1/simulation/{mission_id}/status` · `/stop` | Execution status; stop every rover of the mission |
| `/api/v1/simulation/rovers/{rover_id}/autonomy` | Set the autonomy level (uplink-gated) |
| `/api/v1/simulation/rovers/{rover_id}/aegis-proposal` | Supervised AEGIS proposal; `/approve` and `/reject` (uplink-gated) |
| `/api/v1/simulation/rovers/{rover_id}/target` | Send a rover to a ground-selected cell (uplink-gated) |
| `/api/v1/simulation/rovers/{rover_id}/deviation-budget` | Set the opportunistic-science deviation budget (uplink-gated) |
| `/api/v1/simulation/rovers/{rover_id}/resource-budget` | Set drive steps per sol and battery reserve (uplink-gated) |
| `/api/v1/simulation/rovers/{rover_id}/instruments` | Instrument health and maintenance recommendations |
| `/api/v1/simulation/rovers/{rover_id}/instruments/{kind}/maintain` | Recalibrate an instrument (uplink-gated) |
| `/api/v1/telemetry/events/{mission_id}` | Telemetry history (`limit`, `types=` filter) |
| `/api/v1/telemetry/ws/{mission_id}` | Live telemetry WebSocket |
| `/api/v1/telemetry/contact/{mission_id}` | Contact watchdog: when ground last heard from each rover, and who is out of contact |
| `/api/v1/telemetry/anomalies` | All anomalies; `/{mission_id}` for one mission |
| `/api/v1/telemetry/anomalies/{anomaly_id}/resolve` | Resolve an anomaly (uplink-gated) |
| `/api/v1/telemetry/anomalies/{mission_id}/dismiss-all` | Dismiss every pending anomaly of a mission (uplink-gated) |
| `/api/v1/explain/plan/{id}` · `/mission/{id}` · `/anomaly/{id}` | Structured explanations |
| `/api/v1/explain/llm/{subject}/{id}` | Claude explanation over SSE (`plan`, `mission`, `anomaly`, `samples`, `instruments`) |
| `/api/v1/comm/status` | Current uplink-window state |
| `/api/v1/comm/{mission_id}/queue` | Pending uplinks |
| `/api/v1/samples/mission/{mission_id}` | Sample registry for a mission (`/summary` for counts, flags and top samples) |
| `/api/v1/samples/{sample_id}` | One sample with its analysis and custody log |
| `/api/v1/samples/{sample_id}/analyse` | Command an onboard analysis (uplink-gated) |
| `/api/v1/samples/{sample_id}/archive` | Archive an analysed sample |
| `/api/v1/hazards/mission/{mission_id}` | `GET` the shared hazard map; `DELETE` clears it |
| `/api/v1/metrics/missions` | Operations KPIs for every mission (`/{mission_id}` for one, with per-rover breakdown) |
| `/api/v1/metrics/missions/{mission_id}/exploration` | Per-cell exploration level and science coverage |
| `/api/v1/fleet/overview` | Every active mission's map, rovers and alerts, plus a fleet summary |
| `/api/v1/replay/missions/{mission_id}/checkpoints` | List or save mission checkpoints |
| `/api/v1/replay/checkpoints/{checkpoint_id}/branch` | Branch a what-if mission from a checkpoint and run it |
| `/api/v1/replay/missions/{mission_id}/branches` | What-if branches of a mission |
| `/api/v1/replay/compare` | Compare two missions (`?a=…&b=…`) |
| `/health` | Liveness check |

Ground-control operations such as anomaly resolution, autonomy-level changes, AEGIS proposal approval/rejection, ground-selected targets, sample analyses, deviation-budget and resource-budget changes and instrument recalibrations are gated by the communication window. When it is closed, the action is queued and delivered when the next window opens.

For the authoritative endpoint schemas and current request/response models, use the generated OpenAPI documentation.
