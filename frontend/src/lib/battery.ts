import type { Rover } from '@/types';

/** Battery units below which no activity may take the rover (its reserve). */
export function reserveUnits(rover: Rover): number {
  return rover.spec.max_battery * rover.budget.battery_reserve_pct / 100;
}

/** The rover rests (recharging) before this activity, so it never dips below its reserve. */
export function restsFirst(rover: Rover, cost: number): boolean {
  return cost > 0 && rover.battery - cost < reserveUnits(rover);
}

/** Why an activity can never run, or null: only when it costs more than the battery holds above the reserve. */
export function neverAffordable(rover: Rover, cost: number, activity: string): string | null {
  return cost > rover.spec.max_battery - reserveUnits(rover)
    ? `${activity} costs ${cost.toFixed(0)} battery units, more than ${rover.name} can hold above its reserve`
    : null;
}
