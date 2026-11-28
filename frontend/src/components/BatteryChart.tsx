import { useMemo } from 'react';
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid,
} from 'recharts';
import { BatteryCharging } from 'lucide-react';
import type { TelemetryEvent, Rover } from '@/types';
import { useThemeColors } from '@/hooks/useThemeColors';
import { EmptyState } from '@/components/ui/primitives';

interface Props {
  rovers: Rover[];
  /** Polled events (HTTP): always populated after plans run, regardless of WebSocket state. */
  telemetryEvents: TelemetryEvent[];
  /** WebSocket buffer: live events not yet persisted. */
  telemetryBuffer: Record<string, TelemetryEvent[]>;
  height?: number;
}

const MAX_POINTS = 160;
const LOW_BATTERY_PCT = 20;

export function BatteryChart({ rovers, telemetryEvents, telemetryBuffer, height = 280 }: Props) {
  const c = useThemeColors();

  const { data, count } = useMemo(() => {
    const seen = new Set<string>();
    const merged: TelemetryEvent[] = [];
    for (const ev of [...telemetryEvents, ...Object.values(telemetryBuffer).flat()]) {
      if (ev.battery_pct == null || seen.has(ev.id)) continue;
      seen.add(ev.id);
      merged.push(ev);
    }
    merged.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    if (merged.length === 0) return { data: [], count: 0 };

    // Step-hold each rover's last known value on a shared, downsampled time axis.
    const step = Math.max(1, Math.ceil(merged.length / MAX_POINTS));
    const last: Record<string, number> = {};
    const rows: Record<string, number | string>[] = [];
    merged.forEach((ev, i) => {
      last[ev.rover_id] = ev.battery_pct!;
      if (i % step !== 0 && i !== merged.length - 1) return;
      const row: Record<string, number | string> = { t: new Date(ev.timestamp).getTime() };
      rovers.forEach(r => { if (last[r.id] != null) row[r.id] = +last[r.id].toFixed(1); });
      rows.push(row);
    });
    return { data: rows, count: merged.length };
  }, [rovers, telemetryEvents, telemetryBuffer]);

  if (rovers.length === 0 || data.length === 0) {
    return (
      <EmptyState icon={BatteryCharging} title="No battery telemetry yet">
        Execute a plan to start streaming power telemetry.
      </EmptyState>
    );
  }

  const fmt = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  return (
    <div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 10, fontSize: 11.5 }}>
        {rovers.map((r, i) => (
          <span key={r.id} className="legend-item sec">
            <span className="swatch" style={{ background: c.rovers[i % 4], border: 0 }} /> {r.name}
          </span>
        ))}
        <span className="muted mono" style={{ marginLeft: 'auto', fontSize: 10.5 }}>{count} samples</span>
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart data={data} margin={{ top: 6, right: 12, left: -18, bottom: 0 }}>
          <defs>
            {rovers.map((r, i) => (
              <linearGradient key={r.id} id={`bat-${r.id}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={c.rovers[i % 4]} stopOpacity={0.28} />
                <stop offset="100%" stopColor={c.rovers[i % 4]} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke={c.border} strokeDasharray="2 4" vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={fmt}
            tick={{ fontSize: 10, fill: c['text-muted'] }} stroke={c.border} minTickGap={40} />
          <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 10, fill: c['text-muted'] }} stroke={c.border} width={52} />
          <ReferenceLine y={LOW_BATTERY_PCT} stroke={c['c-danger']} strokeDasharray="4 4" strokeOpacity={0.7}
            label={{ value: 'low battery', position: 'insideTopRight', fill: c['c-danger'], fontSize: 10 }} />
          <Tooltip
            labelFormatter={v => fmt(Number(v))}
            formatter={(v, key) => [`${v}%`, rovers.find(r => r.id === key)?.name ?? key]}
            contentStyle={{ background: c.surface, border: `1px solid ${c['border-strong']}`, borderRadius: 8, fontSize: 11.5, color: c.text }}
            labelStyle={{ color: c['text-muted'], marginBottom: 4 }}
            cursor={{ stroke: c['border-strong'] }}
          />
          {rovers.map((r, i) => (
            <Area key={r.id} type="monotone" dataKey={r.id} name={r.name}
              stroke={c.rovers[i % 4]} strokeWidth={2} fill={`url(#bat-${r.id})`}
              dot={false} isAnimationActive={false} connectNulls />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
