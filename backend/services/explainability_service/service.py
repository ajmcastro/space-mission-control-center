"""
Explainability service — structured decision logs and LLM-ready summaries.

V1: rule-based structured explanations from plan steps and telemetry.
V3: Claude API streaming explanations via explain_with_claude().
"""
import json
import math
from typing import AsyncIterator, Literal
import structlog
from sqlalchemy.ext.asyncio import AsyncSession

from core.config import settings
from core.models import physics
from services.sample_service.analysis import VENT_REACH_CELLS
from services.simulation_service.instruments import fault_probability, recommend, uses_until_degraded
from core.repositories import (
    MissionRepository,
    PlanRepository,
    TelemetryRepository,
    AnomalyRepository,
    EnvironmentRepository,
    SampleRepository,
    RoverRepository,
    HazardRepository,
)

log = structlog.get_logger(__name__)

# Facts about the simulated rover and ground segment that every analysis must respect, so
# Claude does not recommend capabilities the system does not have.
_OPERATIONS_FACTS = (
    "Operating facts (do not contradict them): "
    "Rovers are powered by an RTG, not solar panels. Battery comes back in two ways only: an automatic rest/charge "
    "phase restores {recharge:.0f} units, and resolving a low_battery anomaly recharges the rover to full "
    "({capacity:.0f} units) and returns it to idle. Before each activity the rover first rests as many times as "
    "the activity needs to fit above its battery reserve; only then does it check its battery, and below "
    "{safe_pct:.0f}% it raises a critical low_battery anomaly instead of acting and enters safe mode. So a parked "
    "rover with a low battery rests back up when it is next tasked and raises no anomaly; low_battery comes from "
    "energy spikes (or a reserve set below the threshold). An idle rover raises nothing until it next acts. "
    "Safe mode is not an anomaly of its own: it ends when ground resolves the anomaly that caused it (see the "
    "safe-mode reason and the rover's pending anomalies). "
    "Plans contain only MOVE and COLLECT_SAMPLE steps; rest/charge phases are not plan steps. The rover inserts them "
    "itself before any activity (a plan step, an onboard analysis or a recalibration) that would exceed its drive "
    "steps per sol or take its battery below the reserve, so activities never run the battery under the reserve. "
    "A rover with nothing to do, or in safe mode, does not rest. A rest uses no drive steps: it ends the sol, and the "
    "next sol starts with the full drive-step budget. A flat drive step costs about {move:.0f} units (more uphill, on "
    "rough ground or when turning) and a sample {sample:.0f}, so one rest covers many steps; a rover just above its "
    "reserve rests once and then carries on. "
    "Battery changes only when the rover acts (driving, sampling, an onboard analysis, a recalibration) or "
    "recharges; it does not drain while the rover is idle, waiting or in safe mode (there are no heater or comms draws). "
    "Instrument health % and battery % are unrelated: the instrument thresholds (degraded, offline) apply to "
    "instrument health only. "
    "Plume fallout follows the wind and the erupting vents and is recomputed automatically. A rover acting on a "
    "fallout cell may raise a medium geyser_proximity anomaly (more likely at higher density) and wears its camera; "
    "a parked rover is unaffected. "
    "Editing the terrain is scenario authoring (terrain types, samples, vent state), not an operational fix: it "
    "cannot mark or flag hazards, and there is no manual hazard marking; clearing the shared hazard map removes "
    "anomaly marks. Neither changes fallout. "
    "Recommend approving an AEGIS target only if the context lists a pending proposal. "
    "Dismissing and resolving an anomaly are the same ground action with the same effect; the anomaly stays in the "
    "history, marked resolved, and nothing is deleted. "
    "Sample analysis is onboard only, by the rover's spectrometer; there is no lab. A sample goes collected -> "
    "analysing -> analysed -> archived: an archived sample has already been analysed, and only collected samples "
    "can still be analysed. "
    "An energy spike is a random thermal power fault (about a 3% chance per drive or sampling step, doubled below 60 K); it is "
    "not caused by the terrain, slope or vents, does not cluster at a place, and predicts nothing about the cells "
    "around it. It drains 10% of capacity at once, after the rover's budget check, so it can take a rover below "
    "its reserve, and the rover carries on. "
    "The autonomy level only decides what a rover does once its plan's objectives run out (supervised: "
    "propose an AEGIS target and wait; semi or fully autonomous: pick one itself); every rover executes its "
    "plan the same way, with no ground checkpoints. "
    "The deviation budget is how many cells an onboard science detour may stray from the planned route, "
    "not a number of detours; it does not limit hazard reroutes, which are separate. "
    "The battery reserve is a floor the rover keeps by resting before activities; it never triggers safe mode, "
    "only the low-battery threshold does. "
    "The shared hazard map is marked automatically from anomalies: wheel_stuck, path_blocked and geyser_proximity "
    "add strong marks, energy_spike and sensor_fault only a token one, and low_battery and comm_loss none. Marks "
    "are listed in the context when they exist; do not tell ground to review or add them. "
    "Ground cannot uplink MOVE, CHARGE or WAIT commands. The only ground actions are: resolve or dismiss "
    "anomalies (which returns a stuck, comm-lost or safe-mode rover to service), generate a new plan (A*, RL or "
    "multi-rover coordination) and execute it, send a rover to a target cell, approve or reject an AEGIS target, "
    "change a rover's autonomy level, deviation budget, drive steps per sol or battery reserve, command an onboard "
    "sample analysis, recalibrate an instrument, edit the terrain, and clear the shared hazard map. These wait for "
    "the next uplink window: resolving or dismissing anomalies, autonomy, deviation-budget and resource-budget "
    "changes, AEGIS decisions, ground targets, sample analyses and recalibrations. Generating or executing a plan, "
    "editing the terrain and clearing the hazard map take effect at once. "
    "Coordinates are (x, y) cells: x grows to the east, y grows to the south (down the map). "
    "Battery figures are in battery units, not watts. "
    "A plan's battery figure is what its steps are estimated to use, not the rover's charge; use the "
    "rover's own battery line for its state of charge. "
    "If a figure contradicts these facts (older missions were recorded before some rules existed), say it is "
    "inconsistent with current rules and do not invent a cause or a mechanism for it; then reason from the current "
    "rules about what the rover will do next (it is still safe to task)."
)

_SYSTEM_PROMPT = (
    "You are an expert mission controller for the Enceladus rover program on Saturn's moon. "
    "Explain the following mission data in clear, concise language for ground operators. "
    "Cover: planner strategy, key non-MOVE operations (sample collection, analyses, rest phases), "
    "any opportunistic science deviations the rover made on its own and why, "
    "how the shared hazard map shaped the route and any hazard reroutes (which rover's anomaly it learned from), "
    "how the plan splits into sols under the rover's resource budget (rest/charge phases, refused samples), "
    "battery budget risks, terrain or geyser hazards, objective completion status, and "
    "recommended next actions, choosing only from the ground actions listed in the operating facts. "
    "Use bullet points for clarity. Be technically precise."
)

_MISSION_SYSTEM_PROMPT = (
    "You are the flight director for the Enceladus rover program on Saturn's moon. You receive the current "
    "state of one mission: objectives, each rover's state, the anomaly counts, the sample registry by state, "
    "the shared hazard map and the terrain (vents, wind, fallout). Brief the ground team on where the mission "
    "stands: progress and what is left, each rover's condition and readiness, the risks that matter for the "
    "remaining objectives, and recommended next actions, choosing only from the ground actions listed in the "
    "operating facts. Report only what the data shows; for anything it does not cover, say it is not in the "
    "data rather than guessing. Use short sections and bullet points. Be technically precise."
)

_ANOMALY_SYSTEM_PROMPT = (
    "You are the fault protection engineer for an Enceladus rover. You receive one anomaly: its type, "
    "severity, description and where it was detected, the onboard impact and the rule-based ground "
    "recommendations, the rover's state now and its recent anomaly history. Explain to the ground team what "
    "happened and why (only causes the data and the operating facts support; events far apart in time or "
    "place are not one cascade), what the onboard fault protection did, the rover's condition now, and the "
    "recovery steps in order, choosing only from the ground actions listed in the operating facts. Keep it "
    "focused on this anomaly: no planner, science or sol-budget review beyond what the recovery needs. Use "
    "short sections and bullet points; be specific with numbers."
)

_SAMPLES_SYSTEM_PROMPT = (
    "You are the lead astrobiologist on the Enceladus rover science team. You receive the mission's "
    "sample registry: where each sample was collected, its terrain and distance to the nearest geyser "
    "vent, and onboard analysis results (water ice, salinity, silica, organics, phosphate, H2, pH). "
    "Summarise the scientific significance of the set for the science team: what the chemistry says "
    "about the subsurface ocean and hydrothermal activity, which samples matter most and why, gaps "
    "in coverage, and which unanalysed samples or new sites to prioritise next. Use short sections "
    "and bullet points. Do not overstate: chemistry consistent with habitability is not evidence of life."
)

_INSTRUMENTS_SYSTEM_PROMPT = (
    "You are the payload operations engineer for an Enceladus rover. You receive the health of its "
    "science instruments (camera, drill, spectrometer): health %, recoverable ceiling, uses, sensor "
    "faults, recalibrations, the rule-based recommendations, recent sensor-fault anomalies and the "
    "remaining mission work. Write maintenance recommendations for the ground team: which instrument "
    "to recalibrate first and when (recalibration needs the rover parked, costs battery and lowers "
    "the ceiling each time), what to avoid until then, how the remaining objectives are affected, and "
    "the risk if nothing is done. Use short sections and bullet points; be specific with numbers."
)


def _route_battery(plan, env) -> float | None:
    """Battery for a plan whose steps were saved without estimates (older plans), from its
    MOVE targets: each step from the previous target, with slope and turns; the first step,
    whose start is not recorded, counts the destination's terrain only. Frost applies if it is night now."""
    if env is None:
        return None
    route = [(s.command.target_x, s.command.target_y) for s in plan.steps
             if s.command.type.value == "move" and s.command.target_x is not None]
    if not route:
        return None
    first = env.grid.get_cell(*route[0])
    total = settings.rover_move_cost * (first.terrain_cost if first else 1.0)
    total += sum(physics.path_battery(settings.rover_move_cost, env, route))
    return total


def environment_summary(env) -> list[str]:
    """The terrain state Claude needs: vents and their forecasts, wind as a map direction,
    and which cells are under plume fallout."""
    lines = [f"Grid: {env.grid.width}x{env.grid.height}"]
    vents = [c for row in env.grid.cells for c in row if c.terrain.value == "geyser"]
    lines.append(f"Geyser vents: {len(vents)} ({sum(c.geyser_active for c in vents)} erupting now)")
    lines.append(f"Temperature: {env.temperature_k:.0f} K")
    lines.append(f"Night cycle active: {env.is_night}")
    fallout = [c for row in env.grid.cells for c in row if c.fallout > 0]
    lines.append(
        f"Wind: blowing toward the {physics.compass_toward(env.wind.direction_deg)} of the map, strength "
        f"{env.wind.speed:.2f} of 1; fallout lands on the {physics.compass_toward(env.wind.direction_deg)} side of "
        f"erupting vents (downwind); {len(fallout)} cell(s) under plume fallout"
    )
    if fallout:
        lines.append("  Fallout cells (x,y:density): " + ", ".join(
            f"({c.x},{c.y}):{c.fallout:.2f}" for c in sorted(fallout, key=lambda c: -c.fallout)[:40]))
    for f in env.geyser_forecast:
        lines.append(
            f"  vent ({f.x},{f.y}) {'erupting' if f.active else 'dormant'}, "
            f"{'goes dormant' if f.active else 'erupts'} in {f.ticks_until} tick(s)"
        )
    return lines


def rover_summary(rover, pending_anomalies=()) -> list[str]:
    """The rover as Claude should see it now: state, charge against capacity and thresholds,
    budgets, safe-mode reason, worn instruments and the anomalies ground still has to resolve."""
    sol, budget = rover.sol_state, rover.budget
    lines = [
        f"Rover {rover.name}: state {rover.state.value}, at ({rover.x},{rover.y}), "
        f"battery {rover.battery:.0f}/{rover.spec.max_battery:.0f} units ({rover.battery_pct:.1f}%), "
        f"RTG-powered; sol {sol.sol}, {sol.steps_this_sol}/{budget.max_steps_per_sol} drive steps this sol, "
        f"battery reserve {budget.battery_reserve_pct:.0f}% (low-battery safe mode below "
        f"{settings.fps_safe_mode_battery_pct:.0f}%), autonomy {rover.autonomy_level.value}, "
        f"deviation budget {rover.deviation_budget} cell(s) off the route, {rover.samples_collected} sample(s) collected; "
        f"so far {sol.rests} rest phase(s), {rover.opportunistic_detours} opportunistic detour(s), "
        f"{rover.hazard_reroutes} hazard reroute(s)"
    ]
    if rover.safe_mode_reason:
        lines.append(f"  Safe-mode reason: {rover.safe_mode_reason} (ground resolves the anomaly to restore it)")
    worn = [f"{i.kind.value} {i.status.value} ({i.health:.0f}%)" for i in rover.instruments if i.status.value != "nominal"]
    lines.append("  Instruments not nominal: " + ", ".join(worn) if worn
                 else "  Instruments: camera, drill and spectrometer all nominal")
    lines.append(
        "  Pending anomalies (ground resolves these): " + "; ".join(
            f"{a.type.value} ({a.severity.value}) at ({a.x},{a.y}): {a.description}" for a in pending_anomalies
        ) if pending_anomalies else "  Pending anomalies: none"
    )
    return lines


def _event_line(e) -> str:
    what = e.payload.get("event_type") or e.payload.get("command_type") or e.type.value
    extra = ", ".join(f"{k} {e.payload[k]}" for k in ("kind", "anomaly_type", "action", "reason") if k in e.payload)
    where = f" at ({e.x},{e.y})" if e.x is not None else ""
    battery = f", battery {e.battery:.0f}" if e.battery is not None else ""
    return f"{e.timestamp.isoformat()} {e.type.value}: {what}{where}{battery}" + (f" ({extra})" if extra else "")


def _bearing(dx: int, dy: int) -> float:
    return math.degrees(math.atan2(dy, dx)) % 360


def objective_vent_risks(env, objectives, reach: int = 4) -> list[str]:
    """For each pending objective, the vents within `reach` cells: where they lie from the
    objective, their forecast, and whether the wind carries their fallout toward it."""
    forecasts = {(f.x, f.y): f for f in env.geyser_forecast}
    wind = env.wind.direction_deg
    lines = []
    for o in objectives:
        cell = env.grid.get_cell(o.target_x, o.target_y)
        parts = []
        for (vx, vy), f in sorted(forecasts.items()):
            d = max(abs(vx - o.target_x), abs(vy - o.target_y))
            if d == 0 or d > reach:
                continue
            side = physics.compass_toward(_bearing(vx - o.target_x, vy - o.target_y))
            toward = abs((_bearing(o.target_x - vx, o.target_y - vy) - wind + 180) % 360 - 180) <= 45
            parts.append(
                f"vent ({vx},{vy}) {d} cell(s) to the {side}, {'erupting, goes dormant' if f.active else 'erupts'} "
                f"in {f.ticks_until} tick(s); its fallout drifts {'toward' if toward else 'away from'} the objective"
            )
        fallout = f"under fallout now ({cell.fallout:.2f})" if cell and cell.fallout > 0 else "no fallout now"
        lines.append(f"({o.target_x},{o.target_y}) {o.type.value}: {fallout}; "
                     + ("; ".join(parts) if parts else f"no vent within {reach} cells"))
    return lines


def with_operating_facts(system: str) -> str:
    facts = _OPERATIONS_FACTS.format(
        recharge=settings.sol_recharge, capacity=settings.rover_battery_capacity,
        safe_pct=settings.fps_safe_mode_battery_pct, move=settings.rover_move_cost,
        sample=settings.rover_sample_cost,
    )
    return f"{system}\n\n{facts}"


class ExplainabilityService:

    def __init__(self) -> None:
        self._missions = MissionRepository()
        self._plans = PlanRepository()
        self._telemetry = TelemetryRepository()
        self._anomalies = AnomalyRepository()
        self._environments = EnvironmentRepository()
        self._samples = SampleRepository()
        self._rovers = RoverRepository()

    async def explain_plan(self, session: AsyncSession, plan_id: str) -> dict:
        plan = await self._plans.get(session, plan_id)
        if not plan:
            return {"error": "Plan not found"}

        mission = await self._missions.get(session, plan.mission_id)
        env = None
        if mission:
            env = await self._environments.get(session, mission.environment_id)

        explanations = []
        for step in plan.steps:
            cmd = step.command
            explanations.append({
                "sequence": step.sequence,
                "command": cmd.type.value,
                "target": {"x": cmd.target_x, "y": cmd.target_y},
                "estimated_battery_cost": step.estimated_battery_cost,
                "rationale": step.rationale,
            })

        deviations = await self._opportunistic_deviations(session, plan.mission_id, plan.rover_id)
        rover = await self._rovers.get(session, plan.rover_id)
        pending = [
            a for a in await self._anomalies.get_for_mission(session, plan.mission_id)
            if a.rover_id == plan.rover_id and a.resolution.value == "pending"
        ]
        marks = await HazardRepository().list_for_mission(session, plan.mission_id)
        context = self._build_llm_context(plan, mission, env, rover, pending, marks)
        if deviations:
            context += "\nOpportunistic deviations made onboard without a ground command " \
                       "(explain why the rover left its planned route each time):\n" + "\n".join(
                f"  - at {d['timestamp']} from {tuple(d['from'])} to ({d['x']},{d['y']}): {d['kind']} — "
                f"{d['reason']}; {d['off_path']} cell(s) off route within a budget of {d['budget']}; "
                f"{d['extra_steps']} extra step(s), ~{d['battery_cost']} battery; rejoined at {tuple(d['rejoin'])}"
                for d in deviations
            )
        sol_plan = plan.metadata.get("sol_plan")
        if sol_plan:
            context += (
                f"\nResource-aware sol forecast (budget {sol_plan['max_steps_per_sol']} drive steps per sol, "
                f"{sol_plan['battery_reserve_pct']:.0f}% battery reserve, {sol_plan['samples_held']}/{sol_plan['sample_slots']} "
                f"sample slots in use): {sol_plan['predicted_sols']} sol(s), {sol_plan['rests']} rest/charge phase(s), "
                f"{sol_plan['refused_samples']} sample(s) refused for a full cache, ending at {sol_plan['end_battery_pct']}% battery.\n"
                + "\n".join(
                    f"  - sol {s['sol']}: steps {s['first_step']}-{s['last_step']}, {s['drive_steps']} drive steps, "
                    f"~{s['battery_used']} battery" + (f", then rest ({s['rest_reason']})" if s['rest_reason'] else "")
                    for s in sol_plan["sols"]
                )
            )
        physics_summary = plan.metadata.get("physics")
        if physics_summary:
            context += (
                f"\nTerrain physics along the planned route: {physics_summary['turns']} turn(s) "
                f"(each costs extra battery), {physics_summary['climb']:.2f} elevation climbed and "
                f"{physics_summary['descent']:.2f} descended (climbing costs more than descending), "
                f"{physics_summary['fallout_steps']} step(s) under plume fallout, "
                f"{physics_summary['vent_crossings']} vent crossing(s) timed for forecast dormancy.\n"
            )
        reroutes = await self._hazard_reroutes(session, plan.mission_id, plan.rover_id)
        avoidance = plan.metadata.get("hazard_avoidance")
        if avoidance and avoidance.get("known_hazard_cells"):
            context += (
                f"\nShared hazard map at planning time: {avoidance['known_hazard_cells']} cell(s) carried a "
                f"penalty from earlier anomalies; the plan steered around {len(avoidance['avoided'])} of them "
                f"({', '.join(str(tuple(c)) for c in avoidance['avoided']) or 'none'}) for "
                f"{avoidance['extra_steps']} extra step(s) and still crosses "
                f"{len(avoidance['crossed'])} lower-penalty cell(s).\n"
            )
        if reroutes:
            context += "\nHazard reroutes made while driving (explain what the rover learned from the " \
                       "shared hazard map and from which rover):\n" + "\n".join(
                f"  - at {r['timestamp']} from {tuple(r['from'])}: avoided "
                f"{', '.join(str(tuple(c)) for c in r['avoided'])} marked by {', '.join(r['sources']) or 'unknown'}; "
                f"{r['extra_steps']} extra step(s); hazard exposure {r['exposure_before']} -> {r['exposure_after']}"
                for r in reroutes
            )
        return {
            "plan_id": plan_id,
            "mission_id": plan.mission_id,
            "planner": plan.planner.value,
            "total_steps": plan.total_commands,
            "estimated_battery_usage": plan.estimated_total_battery,
            "objectives_count": len(mission.objectives) if mission else 0,
            "steps": explanations,
            "deviations": deviations,
            "hazard_avoidance": avoidance,
            "hazard_reroutes": reroutes,
            "sol_plan": sol_plan,
            "physics": physics_summary,
            "llm_context": context,
        }

    async def _opportunistic_deviations(
        self, session: AsyncSession, mission_id: str, rover_id: str
    ) -> list[dict]:
        events = await self._telemetry.get_of_type(session, mission_id, "opportunistic_science", rover_id)
        return [
            {"timestamp": e.timestamp.isoformat(), **{k: v for k, v in e.payload.items() if k != "event_type"}}
            for e in events
        ]

    async def _hazard_reroutes(
        self, session: AsyncSession, mission_id: str, rover_id: str
    ) -> list[dict]:
        events = await self._telemetry.get_of_type(session, mission_id, "hazard_event", rover_id)
        return [
            {"timestamp": e.timestamp.isoformat(), **{k: v for k, v in e.payload.items() if k != "event_type"}}
            for e in events
            if e.payload.get("event_type") == "hazard.rerouted"
        ]

    async def explain_mission(self, session: AsyncSession, mission_id: str) -> dict:
        mission = await self._missions.get(session, mission_id)
        if not mission:
            return {"error": "Mission not found"}

        anomalies = await self._anomalies.get_for_mission(session, mission_id)
        telemetry = await self._telemetry.get_for_mission(session, mission_id, limit=200)

        completed_objs = [o for o in mission.objectives if o.completed]
        pending_objs = [o for o in mission.objectives if not o.completed]
        open_anomalies = [a for a in anomalies if a.resolution.value == "pending"]
        rovers = await self._rovers.list_for_mission(session, mission_id)
        samples = await self._samples.list_for_mission(session, mission_id)
        marks = await HazardRepository().list_for_mission(session, mission_id)
        env = await self._environments.get(session, mission.environment_id)

        return {
            "mission_id": mission_id,
            "name": mission.name,
            "status": mission.status.value,
            "progress_pct": mission.progress_pct,
            "objectives": {
                "total": len(mission.objectives),
                "completed": len(completed_objs),
                "pending": len(pending_objs),
                "list": [
                    {"type": o.type.value, "target": [o.target_x, o.target_y], "priority": o.priority,
                     "completed": o.completed}
                    for o in sorted(mission.objectives, key=lambda o: o.priority)
                ],
            },
            "rovers": [
                "\n".join(rover_summary(r, [a for a in open_anomalies if a.rover_id == r.id])) for r in rovers
            ],
            "anomalies": {
                "total": len(anomalies),
                "pending": len(open_anomalies),
                "resolved": len(anomalies) - len(open_anomalies),
                "note": "only pending anomalies need ground action; resolved ones are history",
                "by_severity": self._count_by(anomalies, "severity"),
                "by_type": self._count_by(anomalies, "type"),
            },
            "samples": {
                "total": len(samples),
                "by_state": self._count_by(samples, "state"),
                "can_be_analysed_now": sum(s.state.value == "collected" for s in samples),
            },
            "shared_hazard_map_marked_cells": len({(m.x, m.y) for m in marks}),
            "environment": "\n".join(environment_summary(env)) if env else None,
            "pending_objectives_and_nearby_vents": objective_vent_risks(env, pending_objs) if env else [],
            "telemetry_events": len(telemetry),
            "rover_count": len(rovers),
            "decision_log": await self._build_decision_log(session, mission_id),
        }

    async def explain_anomaly(self, session: AsyncSession, anomaly_id: str) -> dict:
        a = await self._anomalies.get(session, anomaly_id)
        if a is None:
            return {"error": "Anomaly not found"}
        rover = await self._rovers.get(session, a.rover_id) if a.rover_id else None
        history = [o for o in await self._anomalies.get_for_mission(session, a.mission_id)
                   if o.rover_id == a.rover_id] if rover else []
        others = [o for o in history if o.resolution.value == "pending"]
        samples = [s for s in await self._samples.list_for_mission(session, a.mission_id)
                   if s.rover_id == a.rover_id] if rover else []
        trail = await self._telemetry.around(session, a.rover_id, a.detected_at) if rover else []
        untracked = max(0, rover.samples_collected - len(samples)) if rover else 0
        return {
            "anomaly_id": anomaly_id,
            "type": a.type.value,
            "severity": a.severity.value,
            "description": a.description,
            "description_note": "readings in the description are from detection time; the rover's current state is below",
            "location_at_detection": {"x": a.x, "y": a.y},
            "detected_at": a.detected_at.isoformat(),
            "resolution": a.resolution.value,
            "impact_analysis": self._anomaly_impact(a),
            "recommended_actions": self._anomaly_recommendations(a),
            "rover_now": "\n".join(rover_summary(rover, others)) if rover else None,
            "rover_anomaly_history": [
                f"{o.detected_at.isoformat()} {o.type.value} ({o.severity.value}, {o.resolution.value}) "
                f"at ({o.x},{o.y}): {o.description}"
                for o in history[-10:]
            ],
            "rover_samples": {
                "by_state": self._count_by(samples, "state"),
                "can_be_analysed_now": sum(s.state.value == "collected" for s in samples),
                **({"not_in_registry": untracked,
                    "note": "collected before the sample registry existed: not tracked and cannot be analysed"}
                   if untracked else {}),
            },
            "rover_activity_around_detection": [_event_line(e) for e in trail],
            "activity_note": "the rover's telemetry just before and after detection (battery in units); use it for "
                             "what the rover was doing, and do not infer causes from events far earlier. These are past events: "
                             "a proposal or uplink in them is not pending now",
        }

    async def explain_samples(self, session: AsyncSession, mission_id: str) -> dict:
        mission = await self._missions.get(session, mission_id)
        if not mission:
            return {"error": "Mission not found"}
        samples = await self._samples.list_for_mission(session, mission_id)
        if not samples:
            return {"error": "No samples have been collected on this mission yet."}
        env = await self._environments.get(session, mission.environment_id)
        terrain_cells: dict[str, int] = {}
        for row in env.grid.cells if env else []:
            for c in row:
                terrain_cells[c.terrain.value] = terrain_cells.get(c.terrain.value, 0) + 1
        return {
            "mission": mission.name,
            "grid": f"{env.grid.width}x{env.grid.height} cells, x 0-{env.grid.width - 1} west to east, "
                    f"y 0-{env.grid.height - 1} north to south" if env else None,
            "terrain_types_on_the_map": terrain_cells,
            "samples_by_terrain": self._count_by(samples, "terrain"),
            "samples_by_geyser_distance_cells": {
                str(d): sum(s.geyser_distance == d for s in samples)
                for d in sorted({s.geyser_distance for s in samples if s.geyser_distance is not None})
            },
            "field_notes": {
                "state": "lifecycle collected -> analysing -> analysed -> archived. Each sample is analysed once: an "
                         "analysed or archived sample cannot be analysed again (archived means catalogued after "
                         "analysis). Only 'collected' samples can still be analysed, onboard, by the collecting "
                         "rover's spectrometer",
                "readings": "in this simulation the readings depend only on the distance to the nearest vent (closer: "
                            "more salts, silica, organics, phosphate, H2 and a higher pH; no vent signal at "
                            f"{VENT_REACH_CELLS} cells or more), the terrain (water-ice fraction by terrain; crater adds "
                            "organics) and per-sample natural variation. Night, spectrometer health and collection "
                            "time do not change the readings; terrain types are only those listed in "
                            "terrain_types_on_the_map. Crevasse cells are impassable and hold no samples",
                "spectrometer": f"degraded below {settings.instrument_degraded_threshold:.0f}% health (results marked "
                                f"provisional), offline at or below {settings.instrument_critical_threshold:.0f}%",
                "analysis.spectrometer_health": "the spectrometer's health when the analysis ran; null for analyses made "
                                                "before instrument health was tracked, which are not provisional",
                "analysis.provisional": "true when the spectrometer was degraded or faulted during the run",
                "geyser_distance_cells": "Chebyshev distance in grid cells to the nearest vent at collection time",
            },
            "samples": [
                {
                    "code": s.code,
                    "rover": s.rover_name,
                    "location": [s.x, s.y],
                    "terrain": s.terrain.value,
                    "geyser_distance_cells": s.geyser_distance,
                    "cell_science_value": s.science_value,
                    "collected_at_night": s.night,
                    "state": s.state.value,
                    "analysis": s.analysis.model_dump() if s.analysis else None,
                }
                for s in samples
            ],
        }

    async def explain_instruments(self, session: AsyncSession, rover_id: str) -> dict:
        rover = await self._rovers.get(session, rover_id)
        if not rover:
            return {"error": "Rover not found"}
        mission = await self._missions.get(session, rover.mission_id) if rover.mission_id else None
        faults = [
            a for a in await self._anomalies.get_for_mission(session, rover.mission_id or "")
            if a.rover_id == rover_id and a.type.value == "sensor_fault"
        ]
        pending = [o for o in (mission.objectives if mission else []) if not o.completed]
        open_anomalies = [
            a for a in await self._anomalies.get_for_mission(session, rover.mission_id or "")
            if a.rover_id == rover_id and a.resolution.value == "pending"
        ]
        return {
            "rover": rover.name,
            "state": rover.state.value,
            "safe_mode_reason": rover.safe_mode_reason,
            "battery_units": round(rover.battery, 1),
            "battery_capacity_units": rover.spec.max_battery,
            "battery_pct": rover.battery_pct,
            "pending_anomalies": [
                {"type": a.type.value, "severity": a.severity.value, "description": a.description}
                for a in open_anomalies
            ],
            "instruments": [
                {
                    **i.model_dump(mode="json"),
                    "fault_chance_per_use_pct": round(fault_probability(i) * 100, 1),
                    "uses_until_degraded": uses_until_degraded(i),
                }
                for i in rover.instruments
            ],
            "field_notes": {
                "health": "instrument health %, not battery",
                "uses_until_degraded": "typical uses before health drops below the degraded threshold; the instrument "
                                       "keeps working after that, but each use may raise a sensor fault",
                "use": "one use is one command: a drive step for the camera, one sample bore (one COLLECT_SAMPLE) "
                       "for the drill, one onboard analysis or feature survey for the spectrometer",
            },
            "instrument_health_thresholds_pct": {"degraded_below": settings.instrument_degraded_threshold,
                                                 "offline_at_or_below": settings.instrument_critical_threshold},
            "recalibration": {"battery_cost_units": settings.instrument_maintenance_cost,
                              "restores_health_pct": settings.instrument_maintenance_restore,
                              "ceiling_loss_pct": settings.instrument_ceiling_loss,
                              "requires": "the rover parked (no plan running) and not in safe mode, stuck or comm-lost; "
                                          "if the cost would take the battery below the reserve, the rover rests first; "
                                          "checked again when the uplink delivers it"},
            "rule_based_recommendations": [r.model_dump() for r in recommend(rover)],
            "recent_sensor_faults": [
                {"at": a.detected_at.isoformat(), "instrument": a.instrument, "description": a.description}
                for a in faults[-10:]
            ],
            "remaining_objectives": [
                {"type": o.type.value, "target": [o.target_x, o.target_y]} for o in pending
            ],
            "samples_collected": rover.samples_collected,
        }

    async def explain_with_claude(
        self,
        session: AsyncSession,
        subject: Literal["plan", "mission", "anomaly", "samples", "instruments"],
        subject_id: str,
    ) -> AsyncIterator[str]:
        """Stream a natural-language explanation from Claude. Yields text chunks."""
        if not settings.anthropic_api_key:
            yield "Claude API key not configured. Set ANTHROPIC_API_KEY in your .env file."
            return

        # Build structured context for Claude.
        system = _SYSTEM_PROMPT
        if subject == "samples":
            data = await self.explain_samples(session, subject_id)
            context = json.dumps(data, default=str)
            system = _SAMPLES_SYSTEM_PROMPT
        elif subject == "instruments":
            data = await self.explain_instruments(session, subject_id)
            context = json.dumps(data, default=str)
            system = _INSTRUMENTS_SYSTEM_PROMPT
        elif subject == "plan":
            data = await self.explain_plan(session, subject_id)
            context = data.get("llm_context", json.dumps(data, default=str))
        elif subject == "mission":
            data = await self.explain_mission(session, subject_id)
            system = _MISSION_SYSTEM_PROMPT
            context = json.dumps({k: v for k, v in data.items() if k != "decision_log"}, default=str)
        else:
            data = await self.explain_anomaly(session, subject_id)
            system = _ANOMALY_SYSTEM_PROMPT
            context = json.dumps(data, default=str)

        if "error" in data:
            yield data["error"]
            return

        system = with_operating_facts(system)
        log.info("claude_explain_start", subject=subject, subject_id=subject_id)

        try:
            import anthropic
            client = anthropic.AsyncAnthropic(api_key=settings.anthropic_api_key)
            async with client.messages.stream(
                model=settings.claude_model,
                max_tokens=settings.claude_max_tokens,
                system=system,
                messages=[{"role": "user", "content": context}],
            ) as stream:
                async for chunk in stream.text_stream:
                    yield chunk
        except Exception as exc:
            log.error("claude_explain_error", subject=subject, subject_id=subject_id, exc_info=exc)
            yield f"Claude API error: {exc}"

    # ── Internal helpers ────────────────────────────────────────────────────

    def _build_llm_context(self, plan, mission, env, rover=None, pending_anomalies=(), hazard_marks=()) -> str:
        moves = sum(1 for s in plan.steps if s.command.type.value == "move")
        planned = plan.estimated_total_battery
        battery_line = f"Planned battery use (sum of this plan's step estimates, not the rover's charge): {planned:.1f} units"
        if planned == 0 and moves:
            recomputed = _route_battery(plan, env)
            battery_line = (
                "Planned battery use (not the rover's charge): about "
                f"{recomputed:.0f} units, recomputed from the route because this plan's steps carry no estimates"
                if recomputed is not None else
                battery_line + " — no estimates were recorded for this plan's steps, so this is unknown, not zero"
            )
        lines = [
            f"Mission: {mission.name if mission else 'unknown'}",
            f"Planner: {plan.planner.value}" + (
                f" ({plan.metadata['policy_kind']} policy {plan.metadata.get('policy')})"
                if plan.metadata.get("policy_kind") else ""
            ),
            f"Total commands: {plan.total_commands}",
            battery_line,
        ]
        if rover is not None:
            lines.extend(rover_summary(rover, pending_anomalies))
        if mission:
            completed = sum(1 for o in mission.objectives if o.completed)
            lines.append(f"Objectives: {len(mission.objectives)} ({completed} completed)")
            for o in mission.objectives:
                status = "✓" if o.completed else "○"
                lines.append(
                    f"  {status} [{o.type.value}] target=({o.target_x},{o.target_y})"
                    f" priority={o.priority}"
                )
        if env:
            lines.extend(environment_summary(env))

        if hazard_marks:
            by_cell: dict[tuple[int, int], list[str]] = {}
            for mk in hazard_marks:
                by_cell.setdefault((mk.x, mk.y), []).append(f"{mk.anomaly_type.value} by {mk.rover_name or 'a rover'}")
            lines.append(f"Shared hazard map: {len(by_cell)} marked cell(s): " + "; ".join(
                f"({x},{y}) {', '.join(v)}" for (x, y), v in list(by_cell.items())[:20]))
        else:
            lines.append("Shared hazard map: no marked cells")

        # Step-type breakdown
        from collections import Counter
        type_counts = Counter(s.command.type.value for s in plan.steps)
        lines.append("Command breakdown: " + ", ".join(
            f"{t}×{n}" for t, n in sorted(type_counts.items())
        ))

        # Full step list (capped at 120 to stay within token budget).
        # Non-MOVE steps are always included; MOVE steps are summarised in runs.
        MAX_STEPS = 120
        step_lines: list[str] = []
        move_run = 0  # consecutive MOVE steps being compressed
        run_cells: list[tuple] = []

        def _flush_run() -> None:
            nonlocal move_run
            if move_run:
                where = f" from {run_cells[0]} to {run_cells[-1]}" if run_cells else ""
                step_lines.append(f"    ... {move_run} MOVE step(s){where} ...")
                move_run = 0
                run_cells.clear()

        for step in plan.steps[:MAX_STEPS]:
            cmd = step.command
            t = cmd.type.value
            if t == "move":
                move_run += 1
                if cmd.target_x is not None:
                    run_cells.append((cmd.target_x, cmd.target_y))
            else:
                _flush_run()
                target = (
                    f"({cmd.target_x},{cmd.target_y})"
                    if cmd.target_x is not None else "—"
                )
                cost = f"{step.estimated_battery_cost:.1f} units"
                note = f" [{step.rationale}]" if step.rationale else ""
                step_lines.append(
                    f"  #{step.sequence:>3} {t:<16} target={target:<12} cost={cost}{note}"
                )
        _flush_run()

        if plan.total_commands > MAX_STEPS:
            step_lines.append(f"  ... ({plan.total_commands - MAX_STEPS} more steps truncated)")

        if step_lines:
            lines.append("Step sequence:")
            lines.extend(step_lines)

        if hasattr(plan, "metadata") and plan.metadata:
            lines.append(f"Planner metadata: {json.dumps(plan.metadata)}")
        return "\n".join(lines)

    async def _build_decision_log(self, session: AsyncSession, mission_id: str) -> list[dict]:
        events = await self._telemetry.get_for_mission(session, mission_id, limit=500)
        decision_log = []
        for e in events:
            if e.payload.get("command_type") in ("move", "collect_sample"):
                decision_log.append({
                    "timestamp": e.timestamp.isoformat(),
                    "action": e.payload.get("command_type"),
                    "position": {"x": e.x, "y": e.y},
                    "battery_pct": e.battery_pct,
                })
        return decision_log[-50:]

    def _count_by(self, items: list, field: str) -> dict:
        counts: dict = {}
        for item in items:
            val = getattr(item, field)
            key = val.value if hasattr(val, "value") else str(val)
            counts[key] = counts.get(key, 0) + 1
        return counts

    def _anomaly_impact(self, anomaly) -> str:
        from core.models.anomaly import AnomalyType
        impact_map = {
            AnomalyType.WHEEL_STUCK: "Rover halted. Mission progress paused until recovery.",
            AnomalyType.COMM_LOSS: "Command uplink interrupted. Rover operating on last known state.",
            AnomalyType.ENERGY_SPIKE: "Battery reduced by 10% of capacity. Remaining range decreased.",
            AnomalyType.LOW_BATTERY: "Rover enters safe mode below the low-battery threshold and stays there until ground resolves this anomaly.",
            AnomalyType.GEYSER_PROXIMITY: "Vent eruption or plume fallout. Rover halted for safety.",
            AnomalyType.SENSOR_FAULT: "Science data may be unreliable.",
            AnomalyType.PATH_BLOCKED: "Current route is impassable. Replanning required.",
            AnomalyType.UNKNOWN: "Unknown impact. Manual review required.",
        }
        return impact_map.get(anomaly.type, "Unknown impact")

    def _anomaly_recommendations(self, anomaly) -> list[str]:
        from core.models.anomaly import AnomalyType
        # Only real ground actions; the onboard Fault Protection response comes first.
        recs_map = {
            AnomalyType.WHEEL_STUCK: [
                "Fault protection retries, then reverses to the previous cell (at once, with a replan, on a steep slope)",
                "If the rover ends in safe mode, resolve this anomaly, then generate and execute a new plan",
                "The cell is now on the shared hazard map, so new plans avoid it",
            ],
            AnomalyType.COMM_LOSS: [
                "Fault protection waits for the link; repeated losses put the rover in safe mode",
                "Resolve this anomaly to return a comm-lost or safe-mode rover to idle",
            ],
            AnomalyType.ENERGY_SPIKE: [
                "No action needed: the rover continues, and later rest phases recover the charge",
            ],
            AnomalyType.LOW_BATTERY: [
                "Resolve this anomaly: it recharges the rover to full and returns it to idle",
                "Then generate and execute a new plan for the remaining objectives",
            ],
            AnomalyType.GEYSER_PROXIMITY: [
                "Fault protection replans around the vent, or enters safe mode if no route exists",
                "If the rover is in safe mode, resolve this anomaly and replan; planners time vent crossings with the eruption forecasts",
            ],
            AnomalyType.PATH_BLOCKED: [
                "Fault protection replans automatically; with no route the rover enters safe mode",
                "Then change the objectives or edit the terrain, resolve this anomaly and replan",
            ],
            AnomalyType.SENSOR_FAULT: [
                "Recalibrate the instrument from the Instruments tab once the rover is parked",
                "Analyses run on a degraded spectrometer are marked provisional",
            ],
            AnomalyType.UNKNOWN: ["Review the telemetry, then resolve this anomaly to return the rover to idle"],
        }
        return recs_map.get(anomaly.type, ["Manual review required"])
