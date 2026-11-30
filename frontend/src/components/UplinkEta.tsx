import type { UplinkCommand } from '@/types';
import { useNow } from '@/hooks/useNow';
import { deliveryLabel } from '@/lib/uplink';

/** Live "delivers in m:ss" for a queued uplink; the title shows the clock time and any failed attempts. */
export function UplinkEta({ uplink, prefix = '' }: { uplink: UplinkCommand; prefix?: string }) {
  const now = useNow();
  const at = uplink.estimated_delivery_at ? new Date(uplink.estimated_delivery_at).toLocaleTimeString() : null;
  const retry = uplink.delivery_attempts > 0
    ? ` · ${uplink.delivery_attempts} failed attempt${uplink.delivery_attempts > 1 ? 's' : ''}${uplink.last_error ? `: ${uplink.last_error}` : ''}`
    : '';
  return (
    <span className="mono" title={`${at ? `Expected at ${at}` : 'Waiting for the next uplink window'}${retry}`}>
      {prefix}{deliveryLabel(uplink, now)}
    </span>
  );
}
