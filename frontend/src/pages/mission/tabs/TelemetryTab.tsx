import { useMemo, useState } from 'react';
import { Radio, FilterX } from 'lucide-react';
import { Badge, Button, EmptyState, Pagination, Select } from '@/components/ui/primitives';
import { batteryTone, humanize, toneVar, type Tone } from '@/theme/semantic';
import type { Rover, TelemetryEvent } from '@/types';

const EVENT_TONE: Record<string, Tone> = {
  position: 'accent', battery: 'warn', state_change: 'violet', sample_collected: 'ok',
  command_ack: 'neutral', heartbeat: 'neutral', anomaly_detected: 'danger', mission_event: 'orange',
  science_event: 'cyan', opportunistic_science: 'violet', hazard_event: 'orange', instrument_event: 'warn', sol_event: 'violet',
};

const PAGE_SIZE = 50;

export function TelemetryTab({ events, rovers, roverColors }: {
  events: TelemetryEvent[]; rovers: Rover[]; roverColors: Record<string, string>;
}) {
  const [rover, setRover] = useState('all');
  const [type, setType] = useState('all');
  const [page, setPage] = useState(0);

  const types = useMemo(() => Array.from(new Set(events.map(e => e.type))).sort(), [events]);
  const filtered = useMemo(() => events
    .filter(e => rover === 'all' || e.rover_id === rover)
    .filter(e => type === 'all' || e.type === type)
    .slice().reverse(), [events, rover, type]);

  if (rovers.length === 0 || events.length === 0) {
    return (
      <EmptyState icon={Radio} title={rovers.length === 0 ? 'No rovers deployed' : 'No telemetry yet'}>
        {rovers.length === 0 ? 'Deploy a rover to start the telemetry downlink.' : 'Execute a plan to start streaming telemetry.'}
      </EmptyState>
    );
  }

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safe = Math.min(page, pageCount - 1);
  const rows = filtered.slice(safe * PAGE_SIZE, (safe + 1) * PAGE_SIZE);
  const nameOf = (id: string) => rovers.find(r => r.id === id)?.name ?? id.slice(0, 8);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 14px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
        <Select compact value={rover} onChange={e => { setRover(e.target.value); setPage(0); }} style={{ width: 160 }} aria-label="Filter by rover">
          <option value="all">All rovers</option>
          {rovers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Select>
        <Select compact value={type} onChange={e => { setType(e.target.value); setPage(0); }} style={{ width: 170 }} aria-label="Filter by event type">
          <option value="all">All event types</option>
          {types.map(t => <option key={t} value={t}>{humanize(t)}</option>)}
        </Select>
        {(rover !== 'all' || type !== 'all') && (
          <Button size="sm" variant="ghost" icon={FilterX} onClick={() => { setRover('all'); setType('all'); setPage(0); }}>Clear</Button>
        )}
        <span className="mono muted" style={{ marginLeft: 'auto', fontSize: 11 }}>{filtered.length.toLocaleString()} events · newest first</span>
      </div>
      <div style={{ overflow: 'auto' }}>
        <table className="dtable mono">
          <thead>
            <tr><th>Time</th><th>Rover</th><th>Type</th><th>Pos</th><th>Battery</th><th>Payload</th></tr>
          </thead>
          <tbody>
            {rows.map(ev => {
              const payload = Object.entries(ev.payload ?? {})
                .filter(([k]) => k !== 'command_id' && k !== 'command_type')
                .map(([k, v]) => `${k}=${String(v).slice(0, 30)}`).join('  ');
              return (
                <tr key={ev.id}>
                  <td className="muted">{new Date(ev.timestamp).toLocaleTimeString()}</td>
                  <td style={{ color: roverColors[ev.rover_id] ?? 'var(--text)', fontWeight: 600 }}>{nameOf(ev.rover_id)}</td>
                  <td><Badge tone={EVENT_TONE[ev.type] ?? 'neutral'}>{humanize(ev.type)}</Badge></td>
                  <td>{ev.x != null ? `${ev.x},${ev.y}` : '—'}</td>
                  <td style={{ color: ev.battery_pct != null ? toneVar(batteryTone(ev.battery_pct)) : undefined }}>
                    {ev.battery_pct != null ? `${ev.battery_pct.toFixed(1)}%` : '—'}
                  </td>
                  <td className="truncate faint" title={payload}>{payload}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && <EmptyState icon={FilterX} title="No events match the filters" />}
      </div>
      <Pagination page={safe} pageCount={pageCount} onChange={setPage} />
    </div>
  );
}
