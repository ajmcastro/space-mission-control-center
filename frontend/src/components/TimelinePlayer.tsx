import { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Play, Pause, SkipBack, SkipForward, StepBack, StepForward, History, SatelliteDish } from 'lucide-react';
import { telemetryApi } from '@/services/api';
import { useCommStatus } from '@/hooks/useComm';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useThemeColors } from '@/hooks/useThemeColors';
import { batteryTone, toneVar } from '@/theme/semantic';
import { Button, EmptyState, Kbd, Segmented, Skeleton, Stat } from '@/components/ui/primitives';
import { GridMap } from './GridMap';
import type { Rover, Environment, TelemetryEvent } from '@/types';

const BAND_SEGMENTS = 160;

/** Comm window state at a timestamp, from the same wall-clock schedule the backend uses
 * (see services/comm_service/windows.py). */
function isWindowOpenAt(timestampMs: number, slotSeconds: number, windowDurationSeconds: number): boolean {
  return (timestampMs / 1000) % slotSeconds < windowDurationSeconds;
}

function CommWindowBands({ events, slotSeconds, windowDurationSeconds, cursor }: {
  events: TelemetryEvent[]; slotSeconds: number; windowDurationSeconds: number; cursor: number;
}) {
  const buckets = useMemo(() => {
    if (events.length === 0) return [];
    const n = Math.min(BAND_SEGMENTS, events.length);
    const size = events.length / n;
    return Array.from({ length: n }, (_, i) => {
      const e = events[Math.min(events.length - 1, Math.floor(i * size))];
      return isWindowOpenAt(new Date(e.timestamp).getTime(), slotSeconds, windowDurationSeconds);
    });
  }, [events, slotSeconds, windowDurationSeconds]);
  if (buckets.length === 0) return null;
  const pos = events.length > 1 ? (cursor / (events.length - 1)) * 100 : 0;
  return (
    <div title="Uplink window state across the replay (green = window open)" style={{ position: 'relative', display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', gap: 1 }}>
      {buckets.map((open, i) => (
        <div key={i} style={{ flex: 1, background: open ? 'var(--c-ok)' : 'color-mix(in srgb, var(--c-warn) 30%, transparent)' }} />
      ))}
      <div style={{ position: 'absolute', top: 0, bottom: 0, left: `calc(${pos}% - 1px)`, width: 2, background: 'var(--text)' }} />
    </div>
  );
}

interface Props {
  missionId: string;
  rovers: Rover[];
  environment: Environment | null;
  targetCells?: [number, number][];
}

const SPEEDS = [
  { label: '0.5×', ms: 1000 },
  { label: '1×', ms: 500 },
  { label: '2×', ms: 250 },
  { label: '5×', ms: 100 },
  { label: '10×', ms: 50 },
];

export function TimelinePlayer({ missionId, rovers, environment, targetCells = [] }: Props) {
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(250);
  const colors = useThemeColors();

  const { data: rawEvents = [], isLoading } = useQuery({
    queryKey: ['telemetry-timeline', missionId],
    queryFn: () => telemetryApi.getEvents(missionId, 5000),
    staleTime: 30_000,
  });
  const { data: commStatus } = useCommStatus();

  const events = useMemo(
    () => [...rawEvents].filter(e => e.x != null && e.y != null).sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
    [rawEvents],
  );

  useEffect(() => {
    if (!playing) return;
    const h = setInterval(() => {
      setStepIdx(i => {
        if (i >= events.length - 1) { setPlaying(false); return i; }
        return i + 1;
      });
    }, speedMs);
    return () => clearInterval(h);
  }, [playing, speedMs, events.length]);

  const last = Math.max(0, events.length - 1);
  const cIdx = Math.min(stepIdx, last);
  const current = events[cIdx] ?? null;
  const currentRover = rovers.find(r => r.id === current?.rover_id);

  const step = (d: number) => { setPlaying(false); setStepIdx(i => Math.max(0, Math.min(last, i + d))); };
  useHotkeys({
    ' ': () => setPlaying(p => !p),
    arrowleft: () => step(-1),
    arrowright: () => step(1),
    home: () => step(-Infinity),
    end: () => step(Infinity),
  }, events.length > 0);

  const virtualRovers = useMemo((): Rover[] => {
    const slice = events.slice(0, cIdx + 1);
    return rovers.map(r => {
      const mine = slice.filter(e => e.rover_id === r.id);
      const lastEv = mine[mine.length - 1];
      const path: [number, number][] = mine
        .filter((e, i, arr) => i === 0 || e.x !== arr[i - 1].x || e.y !== arr[i - 1].y)
        .map(e => [e.x!, e.y!]);
      return {
        ...r,
        x: lastEv?.x ?? r.x,
        y: lastEv?.y ?? r.y,
        battery: lastEv?.battery ?? r.battery,
        battery_pct: lastEv?.battery_pct ?? r.battery_pct,
        state: 'idle' as const,
        path_history: path,
      };
    });
  }, [rovers, events, cIdx]);

  if (isLoading) return <Skeleton height={320} />;
  if (events.length === 0) {
    return (
      <EmptyState icon={History} title="Nothing to replay yet">
        Execute a plan; every rover move is recorded and can be replayed here.
      </EmptyState>
    );
  }

  const open = current && commStatus
    ? isWindowOpenAt(new Date(current.timestamp).getTime(), commStatus.slot_seconds, commStatus.window_duration_seconds)
    : null;
  const roverColors = Object.fromEntries(rovers.map((r, i) => [r.id, colors.rovers[i % 4]]));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 12 }}>
        <Stat label="Step" value={<>{cIdx + 1}<span className="muted"> / {events.length}</span></>} />
        <Stat label="Time" value={current ? new Date(current.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'} />
        <Stat label="Rover" value={<span style={{ color: currentRover ? roverColors[currentRover.id] : undefined }}>{currentRover?.name ?? '—'}</span>} />
        <Stat label="Position" value={current ? `${current.x}, ${current.y}` : '—'} />
        <Stat label="Battery" value={current?.battery_pct != null
          ? <span style={{ color: toneVar(batteryTone(current.battery_pct)) }}>{current.battery_pct.toFixed(1)}%</span> : '—'} />
        {open !== null && (
          <Stat label="Uplink" value={<span style={{ display: 'inline-flex', gap: 5, alignItems: 'center', color: open ? 'var(--c-ok)' : 'var(--c-warn)' }}><SatelliteDish size={13} />{open ? 'Open' : 'Closed'}</span>} />
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <Button size="sm" variant="ghost" iconOnly icon={SkipBack} onClick={() => step(-Infinity)} disabled={cIdx === 0} aria-label="Jump to start" />
        <Button size="sm" variant="ghost" iconOnly icon={StepBack} onClick={() => step(-1)} disabled={cIdx === 0} aria-label="Previous step" />
        <Button variant="primary" icon={playing ? Pause : Play} onClick={() => setPlaying(p => !p)} style={{ minWidth: 92 }}>
          {playing ? 'Pause' : cIdx >= last ? 'Replay' : 'Play'}
        </Button>
        <Button size="sm" variant="ghost" iconOnly icon={StepForward} onClick={() => step(1)} disabled={cIdx >= last} aria-label="Next step" />
        <Button size="sm" variant="ghost" iconOnly icon={SkipForward} onClick={() => step(Infinity)} disabled={cIdx >= last} aria-label="Jump to end" />
        <Segmented
          value={String(speedMs)}
          onChange={v => setSpeedMs(Number(v))}
          options={SPEEDS.map(s => ({ value: String(s.ms), label: s.label }))}
        />
        <span className="muted" style={{ marginLeft: 'auto', fontSize: 11, display: 'flex', gap: 5, alignItems: 'center' }}>
          <Kbd>space</Kbd> play · <Kbd>←</Kbd><Kbd>→</Kbd> step
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <input
          type="range" min={0} max={last} value={cIdx}
          onChange={e => { setPlaying(false); setStepIdx(Number(e.target.value)); }}
          style={{ width: '100%', accentColor: 'var(--accent)' }}
          aria-label="Timeline position"
        />
        {commStatus && (
          <CommWindowBands events={events} cursor={cIdx}
            slotSeconds={commStatus.slot_seconds} windowDurationSeconds={commStatus.window_duration_seconds} />
        )}
      </div>

      {environment && (
        <div className="map-surface">
          <GridMap environment={environment} rovers={virtualRovers} targetCells={targetCells} roverColors={roverColors} maxCellSize={30} />
        </div>
      )}
    </div>
  );
}
