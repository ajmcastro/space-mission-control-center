import type { TelemetryEvent, UplinkCommand, UplinkKind } from '@/types';

export const UPLINK_KIND_LABEL: Record<UplinkKind, string> = {
  resolve_anomaly: 'Anomaly resolution',
  set_autonomy: 'Autonomy level',
  aegis_approve: 'AEGIS approval',
  aegis_reject: 'AEGIS rejection',
  ground_target: 'Ground target',
  analyse_sample: 'Sample analysis',
  set_deviation_budget: 'Deviation budget',
  instrument_maintenance: 'Instrument recalibration',
  set_resource_budget: 'Resource budget',
  contact_recovery: 'Contact recovery',
};

/** Milliseconds until the uplink is expected to be delivered (0 once due); null without an estimate. */
export function msUntilDelivery(uplink: Pick<UplinkCommand, 'estimated_delivery_at'>, nowMs: number): number | null {
  if (!uplink.estimated_delivery_at) return null;
  return Math.max(0, new Date(uplink.estimated_delivery_at).getTime() - nowMs);
}

/** `m:ss` countdown, rounded up so it never shows 0:00 before delivery. */
export function formatCountdown(ms: number): string {
  const total = Math.ceil(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** "delivers in 0:42", or "delivering now" once the estimate has passed. */
export function deliveryLabel(uplink: Pick<UplinkCommand, 'estimated_delivery_at'>, nowMs: number): string {
  const ms = msUntilDelivery(uplink, nowMs);
  if (ms == null) return 'awaiting the next window';
  return ms <= 0 ? 'delivering now' : `delivers in ${formatCountdown(ms)}`;
}

/** Sentence for a "queued" toast, from the uplink the gated endpoint returned. */
export function queuedToastBody(uplink: UplinkCommand | null): string {
  if (!uplink?.estimated_delivery_at) return 'Uplink window is closed. It will be sent at the next window.';
  const ms = msUntilDelivery(uplink, Date.now()) ?? 0;
  const at = new Date(uplink.estimated_delivery_at).toLocaleTimeString();
  return `Uplink window is closed. It will be delivered ${ms > 0 ? `in ${formatCountdown(ms)}, at ${at}` : 'now'}.`;
}

/** The queued command that will be delivered first. */
export function nextDelivery(queue: UplinkCommand[]): UplinkCommand | undefined {
  return [...queue]
    .filter(u => u.estimated_delivery_at)
    .sort((a, b) => new Date(a.estimated_delivery_at!).getTime() - new Date(b.estimated_delivery_at!).getTime())[0];
}

export interface UplinkTick { step: number; delivered: boolean; title: string }

/** Ground commands on the replay: where each queued one was expected, and where it was delivered. */
export function uplinkTicks(rawEvents: TelemetryEvent[], events: TelemetryEvent[]): UplinkTick[] {
  const times = events.map(e => new Date(e.timestamp).getTime());
  const stepAt = (ms: number) => { const i = times.findIndex(t => t >= ms); return i === -1 ? null : i; };
  const ticks: UplinkTick[] = [];
  for (const e of rawEvents) {
    const kind = String(e.payload.kind ?? '') as UplinkKind;
    const label = UPLINK_KIND_LABEL[kind] ?? 'Ground command';
    if (e.payload.event_type === 'comm.uplink_queued' && e.payload.estimated_delivery_at) {
      const due = new Date(String(e.payload.estimated_delivery_at));
      const step = stepAt(due.getTime());
      if (step != null) ticks.push({ step, delivered: false, title: `${label} queued at ${new Date(e.timestamp).toLocaleTimeString()}, expected at ${due.toLocaleTimeString()}` });
    } else if (e.payload.event_type === 'comm.uplink_delivered') {
      const step = stepAt(new Date(e.timestamp).getTime());
      if (step != null) ticks.push({ step, delivered: true, title: `${label} delivered at ${new Date(e.timestamp).toLocaleTimeString()}` });
    }
  }
  return ticks;
}

/** "0:42 silent" style duration for the contact watchdog. */
export function formatSilence(seconds: number | null | undefined): string {
  if (seconds == null) return '—';
  return formatCountdown(seconds * 1000);
}
