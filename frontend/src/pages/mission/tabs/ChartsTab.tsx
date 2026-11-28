import { BatteryChart } from '@/components/BatteryChart';
import { Meter, Stat } from '@/components/ui/primitives';
import { batteryTone } from '@/theme/semantic';
import type { Rover, TelemetryEvent } from '@/types';

export function ChartsTab({ rovers, events, buffer, roverColors }: {
  rovers: Rover[];
  events: TelemetryEvent[];
  buffer: Record<string, TelemetryEvent[]>;
  roverColors: Record<string, string>;
}) {
  return (
    <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
      {rovers.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
          {rovers.map(r => (
            <div key={r.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: `2px solid ${roverColors[r.id]}` }}>
              <div style={{ fontWeight: 650 }}>{r.name}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                <Stat label="Distance" value={r.total_distance.toFixed(1)} />
                <Stat label="Samples" value={r.samples_collected} />
                <Stat label="Faults" value={r.anomalies_encountered} tone={r.anomalies_encountered ? 'warn' : undefined} />
              </div>
              <Meter value={r.battery_pct} tone={batteryTone(r.battery_pct)} segmented />
            </div>
          ))}
        </div>
      )}
      <div className="card" style={{ padding: 14 }}>
        <div className="eyebrow" style={{ marginBottom: 10 }}>Battery state of charge</div>
        <BatteryChart rovers={rovers} telemetryEvents={events} telemetryBuffer={buffer} height={320} />
      </div>
    </div>
  );
}
