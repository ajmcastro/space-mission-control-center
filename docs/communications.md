# Communications

[← Back to README](../README.md)

## Why Communication Windows Matter

A distant planetary rover cannot assume continuous low-latency communication with Earth.

The project models this by separating:

1. **onboard execution**, which continues autonomously; and
2. **ground-control interventions**, which may only be delivered during communication windows.

This distinction is central to the autonomy model.

## Window Schedule

Communication windows are configurable:

```bash
COMM_SLOT_SECONDS=60
COMM_WINDOW_DURATION_SECONDS=15
```

- `COMM_SLOT_SECONDS` controls the interval between uplink openings.
- `COMM_WINDOW_DURATION_SECONDS` controls how long each window remains open.

The current state can be queried through:

```text
GET /api/v1/comm/status
```

The response exposes whether the window is open and timing information for the next transition.

## Uplink Queue

When ground control issues a gated action while the window is closed, the command is placed in an in-memory uplink queue.

```text
Ground-control action
         │
         ▼
 Communication open?
      │        │
     yes       no
      │        │
      ▼        ▼
   Deliver    Queue
                │
                ▼
        Next open window
                │
                ▼
             Deliver
```

Pending commands can be inspected through:

```text
GET /api/v1/comm/{mission_id}/queue
```

A background flusher (`_comm_uplink_flusher` in `main.py`) polls every `FLUSH_POLL_SECONDS` (1 s) and delivers queued actions while a window is open.

### Delivery estimates

Every queued command carries `estimated_delivery_at`: the next window opening, worked out from the same schedule (`windows.next_delivery_at`). If a delivery fails, the command stays queued, `delivery_attempts` and `last_error` record the failure, and the estimate moves to the flusher's next poll (or the next window, if this one has closed).

The UI shows a live "delivers in m:ss" wherever a command waits: the mission-header uplink badge, a list on the rover card, the Samples and Instruments tabs, the 3D queued-target markers and the "queued" toasts. The Timeline marks, on its window band, when each queued command was expected and when it was delivered (`comm.uplink_queued` / `comm.uplink_delivered`, stored as `mission_event` telemetry).

<p align="center">
  <img src="../images/34.MissionUplinkQueue.png" alt="Queued ground commands with their delivery countdown" width="900">
</p>

## Gated Ground-Control Actions

Examples of gated actions include:

- resolving an anomaly (`PATCH /api/v1/telemetry/anomalies/{anomaly_id}/resolve`, kind `resolve_anomaly`) or dismissing all of a mission's anomalies (`POST /api/v1/telemetry/anomalies/{mission_id}/dismiss-all`);
- changing a rover's autonomy level (kind `set_autonomy`);
- approving or rejecting an AEGIS proposal (kinds `aegis_approve`, `aegis_reject`);
- sending a rover to a ground-selected target (`POST /api/v1/simulation/rovers/{rover_id}/target`, kind `ground_target`), as used by **Send to target** in the 3D view;
- commanding an onboard sample analysis (`POST /api/v1/samples/{sample_id}/analyse`, kind `analyse_sample`), as used by **Analyse sample** in the Samples tab;
- changing a rover's opportunistic-science deviation budget (`PATCH /api/v1/simulation/rovers/{rover_id}/deviation-budget`, kind `set_deviation_budget`);
- changing a rover's resource budget, meaning drive steps per sol and battery reserve (`PATCH /api/v1/simulation/rovers/{rover_id}/resource-budget`, kind `set_resource_budget`);
- recovering a rover that has gone quiet (kind `contact_recovery`), sent by the [contact watchdog](autonomy.md#contact-watchdog) rather than by an operator, and withdrawn if the rover is heard from before it goes out;
- recalibrating a science instrument (`POST /api/v1/simulation/rovers/{rover_id}/instruments/{kind}/maintain`, kind `instrument_maintenance`), as used by **Recalibrate** in the Instruments tab. It is validated when submitted (rover parked and not disabled; otherwise `409`) and again on delivery; a rover whose battery would dip below its reserve rests first; if the rover is driving by then, the delivery result reports `maintained: false` with the reason.

Ground targets are validated when submitted (mission active, rover idle, cell inside the grid and passable; otherwise `409`), then delivered through the gate. On delivery the backend plans an A* route, records a `Ground-selected target` objective on the mission and starts execution.

Sample analyses are validated when submitted (sample still `collected`, not already requested, rover not in safe mode / stuck / error / comm loss; otherwise `409`). A rover whose battery would dip below its reserve rests before the analysis starts. Once delivered, the analysis waits onboard until the rover is parked, so a command uplinked while the rover is still driving runs at the end of its route. Archiving a sample is a ground-side registry action and is not gated.

Every gated endpoint returns an `UplinkResult`: `{"delivered": true, "result": …}` when the window was open and the action ran, or `{"delivered": false, "uplink": {…}}` with the queued command. Queuing publishes `comm.uplink_queued`; delivery publishes `comm.uplink_delivered`.

## What Is Not Gated

The rover's onboard execution loop is deliberately **not** blocked by communication windows.

While Earth is out of contact, the rover can continue:

- executing the current plan;
- emitting telemetry locally/system-side;
- responding to anomalies through FPS;
- replanning when required;
- performing AEGIS-style autonomous behavior according to its autonomy level;
- taking opportunistic science detours within its deviation budget;
- rerouting around hazards other rovers add to the shared hazard map.

Clearing the shared hazard map (`DELETE /api/v1/hazards/mission/{id}`) is a ground planning action and is not gated either. Neither is the terrain editor (`PATCH /api/v1/missions/{id}/environment/cells`), which changes the simulated world rather than commanding a rover.

This models the operational reason autonomy is important in deep-space systems.

## Simulated Communication Delay

The project also exposes:

```bash
COMM_DELAY_SECONDS=2.5
```

This represents a configurable simulated one-way delay. The executor waits at most 0.1 s of it per command, so missions stay responsive; the communication windows are what model the operational effect of distance.

The window model and delay model are abstractions designed to make delayed supervision visible in the software architecture; they are not intended as a precise orbital communications simulator.

## Timeline Integration

Communication windows are visualized in the timeline UI.

The replay view can show:

- open/closed periods;
- queued interventions;
- mission events occurring while ground control is unavailable.

This makes it possible to correlate autonomy decisions with communication availability.

## API Example

```bash
BASE=http://localhost:8000/api/v1

# Current communication state
curl -s $BASE/comm/status | python3 -m json.tool

# Pending uplinks for a mission
curl -s $BASE/comm/$MISSION_ID/queue | python3 -m json.tool
```

See [API Workflows](api-workflows.md) for more examples.
