"""Resource-Aware Scheduling (V5) — sols, rest/charge phases and budget checks.

A rover works in sols. Before each activity the plan loop asks `rest_reason`:
- the sol's drive-step budget (`budget.max_steps_per_sol`) is used up, or
- the activity would leave less than `budget.battery_reserve_pct` of battery;
either way the activity is deferred: the rover rests (an RTG trickle-charge phase that
restores `SOL_RECHARGE`), the next sol starts, and the activity runs then. Sampling is
refused outright when the sealed-sample cache (`budget.sample_slots`) is full, since no
amount of rest frees a slot (archiving a sample does). Nothing therefore fails mid-drive
for lack of battery.
"""
from core.config import settings
from core.models.command import Command, CommandType
from core.models import physics
from core.models.environment import Environment
from core.models.plan import PlanStep
from core.models.rover import Rover

MAX_RESTS_PER_ACTIVITY = 6


def activity_cost(rover: Rover, env: Environment, command: Command) -> float:
    if command.type == CommandType.MOVE and command.target_x is not None and command.target_y is not None:
        to = (command.target_x, command.target_y)
        if not env.grid.get_cell(*to):
            return 0.0
        prev = rover.path_history[-1] if rover.path_history else None
        return physics.drive_battery(rover.spec.move_cost_per_cell, env, (rover.x, rover.y), to, prev)
    if command.type == CommandType.COLLECT_SAMPLE:
        return rover.spec.sample_cost
    return 0.0


def reserve_units(rover: Rover) -> float:
    return rover.spec.max_battery * rover.budget.battery_reserve_pct / 100.0


def rest_reason(rover: Rover, command: Command, cost: float) -> str | None:
    """Why the rover must rest before this activity, or None if it can go now."""
    if command.type == CommandType.MOVE and rover.sol_state.steps_this_sol >= rover.budget.max_steps_per_sol:
        return "step budget"
    if cost > 0 and rover.battery - cost < reserve_units(rover):
        return "battery reserve"
    return None


def can_ever_afford(rover: Rover, cost: float) -> bool:
    return cost <= rover.spec.max_battery - reserve_units(rover)


def needs_rest_for(rover: Rover, cost: float) -> bool:
    """Whether a ground-commanded activity (analysis, recalibration) would take the battery
    below the reserve; the rover rests first, as it does before plan activities."""
    return cost > 0 and rover.battery - cost < reserve_units(rover)


def unaffordable_reason(rover: Rover, cost: float, activity: str) -> str | None:
    if can_ever_afford(rover, cost):
        return None
    return (f"{activity} costs {cost:.0f} battery units, more than the rover can hold above its "
            f"{rover.budget.battery_reserve_pct:.0f}% reserve")


def apply_rest(rover: Rover) -> float:
    """Close the current sol with a rest/charge phase. Returns the battery gained."""
    before = rover.battery
    rover.battery = min(rover.spec.max_battery, rover.battery + settings.sol_recharge)
    rover.sol_state.sol += 1
    rover.sol_state.steps_this_sol = 0
    rover.sol_state.anomalies_this_sol = 0
    rover.sol_state.rests += 1
    return round(rover.battery - before, 1)


def plan_sols(steps: list[PlanStep], rover: Rover, samples_held: int) -> dict:
    """Forecast how a plan splits into sols for this rover, from its current battery and sol."""
    battery = rover.battery
    sol = rover.sol_state.sol
    in_sol = rover.sol_state.steps_this_sol
    held = samples_held
    reserve = reserve_units(rover)
    sols: list[dict] = []
    current = {"sol": sol, "first_step": 0, "drive_steps": 0, "battery_used": 0.0}
    refused = 0

    def close(reason: str, at: int) -> None:
        nonlocal battery, sol, in_sol, current
        current["last_step"] = at - 1
        current["rest_reason"] = reason
        current["battery_used"] = round(current["battery_used"], 1)
        sols.append(current)
        battery = min(rover.spec.max_battery, battery + settings.sol_recharge)
        sol += 1
        in_sol = 0
        current = {"sol": sol, "first_step": at, "drive_steps": 0, "battery_used": 0.0}

    for i, step in enumerate(steps):
        cmd = step.command
        cost = step.estimated_battery_cost or (rover.spec.sample_cost if cmd.type == CommandType.COLLECT_SAMPLE else 0.0)
        if cmd.type == CommandType.COLLECT_SAMPLE and held >= rover.budget.sample_slots:
            refused += 1
            continue
        if cmd.type == CommandType.MOVE and in_sol >= rover.budget.max_steps_per_sol:
            close("step budget", i)
        rests = 0
        while cost > 0 and battery - cost < reserve and rests < MAX_RESTS_PER_ACTIVITY:
            close("battery reserve", i)
            rests += 1
        battery -= cost
        current["battery_used"] += cost
        if cmd.type == CommandType.MOVE:
            in_sol += 1
            current["drive_steps"] += 1
        if cmd.type == CommandType.COLLECT_SAMPLE:
            held += 1
    current["last_step"] = len(steps) - 1
    current["rest_reason"] = None
    current["battery_used"] = round(current["battery_used"], 1)
    sols.append(current)
    return {
        "sols": sols,
        "predicted_sols": len(sols),
        "rests": len(sols) - 1,
        "refused_samples": refused,
        "end_battery_pct": round(battery / rover.spec.max_battery * 100, 1),
        "max_steps_per_sol": rover.budget.max_steps_per_sol,
        "battery_reserve_pct": rover.budget.battery_reserve_pct,
        "sample_slots": rover.budget.sample_slots,
        "samples_held": samples_held,
    }
