import type { CheckpointReason, Rover, TelemetryEvent } from '@/types';

/** Telemetry events that carry a position, oldest first: the frames of a replay. */
export function positionalEvents(raw: TelemetryEvent[]): TelemetryEvent[] {
  return raw
    .filter(e => e.x != null && e.y != null)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

/**
 * Rover snapshots as of replay frame `idx`: last known position and battery, the path
 * driven so far, and a state inferred from the frame (moving if it just changed cell).
 */
export function replayRovers(rovers: Rover[], events: TelemetryEvent[], idx: number): Rover[] {
  const slice = events.slice(0, idx + 1);
  return rovers.map(r => {
    const mine = slice.filter(e => e.rover_id === r.id);
    const last = mine[mine.length - 1];
    const prev = mine[mine.length - 2];
    const path: [number, number][] = mine
      .filter((e, i, arr) => i === 0 || e.x !== arr[i - 1].x || e.y !== arr[i - 1].y)
      .map(e => [e.x!, e.y!]);
    const justMoved = !!(last && prev && (last.x !== prev.x || last.y !== prev.y) && slice[slice.length - 1]?.rover_id === r.id);
    return {
      ...r,
      x: last?.x ?? r.x,
      y: last?.y ?? r.y,
      battery: last?.battery ?? r.battery,
      battery_pct: last?.battery_pct ?? r.battery_pct,
      state: justMoved ? 'moving' as const : last?.type === 'sample_collected' ? 'sampling' as const : 'idle' as const,
      path_history: path,
    };
  });
}

/** Short labels for why a checkpoint was saved (What-if analysis, V5). */
export const CHECKPOINT_REASON_LABEL: Record<CheckpointReason, string> = {
  plan_started: 'Plan start', sol_ended: 'Sol end', mission_completed: 'Completed', manual: 'Ground',
};
