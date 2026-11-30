import { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Play, Pause, SkipBack, SkipForward, StepBack, StepForward, History, SatelliteDish, GitBranch, Moon, Flag } from 'lucide-react';
import { telemetryApi } from '@/services/api';
import { useCommStatus } from '@/hooks/useComm';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useThemeColors } from '@/hooks/useThemeColors';
import { batteryTone, toneVar } from '@/theme/semantic';
import { Button, Callout, EmptyState, Kbd, Segmented, Skeleton, Stat } from '@/components/ui/primitives';
import { GridMap } from './GridMap';
import { positionalEvents, replayRovers } from '@/lib/replay';
import type { Rover, Environment, TelemetryEvent, CheckpointSummary } from '@/types';
import { uplinkTicks, type UplinkTick } from '@/lib/uplink';

const BAND_SEGMENTS = 160;

/** Comm window state at a timestamp, from the same wall-clock schedule the backend uses
 * (see services/comm_service/windows.py). */
function isWindowOpenAt(timestampMs: number, slotSeconds: number, windowDurationSeconds: number): boolean {
  return (timestampMs / 1000) % slotSeconds < windowDurationSeconds;
}

function CommWindowBands({ events, slotSeconds, windowDurationSeconds, cursor, uplinks }: {
  events: TelemetryEvent[]; slotSeconds: number; windowDurationSeconds: number; cursor: number; uplinks: UplinkTick[];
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
    <div title="Uplink window state across the replay (green = window open; ticks: ground commands expected and delivered)" style={{ position: 'relative', display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', gap: 1 }}>
      {buckets.map((open, i) => (
        <div key={i} style={{ flex: 1, background: open ? 'var(--c-ok)' : 'color-mix(in srgb, var(--c-warn) 30%, transparent)' }} />
      ))}
      {uplinks.map((u, i) => (
        <div key={i} className={`uplink-tick${u.delivered ? ' delivered' : ''}`} title={u.title}
          style={{ left: `calc(${events.length > 1 ? (u.step / (events.length - 1)) * 100 : 0}% - 1.5px)` }} />
      ))}
      <div style={{ position: 'absolute', top: 0, bottom: 0, left: `calc(${pos}% - 1px)`, width: 2, background: 'var(--text)' }} />
    </div>
  );
}

/** Sol number for a rover at a timestamp: 1 + the sols it had started by then. */
function solAt(starts: string[], ts: string): number {
  let n = 1;
  for (const s of starts) if (s <= ts) n += 1;
  return n;
}

interface SolRun { sol: number; from: number; to: number }

/** One lane per rover: its sols across the replay, with a notch at every rest/charge phase. */
export function SolLanes({ events, solEvents, rovers, roverColors, cursor }: {
  events: TelemetryEvent[]; solEvents: TelemetryEvent[]; rovers: Rover[]; roverColors: Record<string, string>; cursor: number;
}) {
  const lanes = useMemo(() => rovers.map(r => {
    const starts = solEvents
      .filter(e => e.rover_id === r.id && e.payload.event_type === 'sol.started')
      .map(e => e.timestamp).sort();
    const runs: SolRun[] = [];
    events.forEach((e, i) => {
      const sol = solAt(starts, e.timestamp);
      const lastRun = runs[runs.length - 1];
      if (lastRun && lastRun.sol === sol) lastRun.to = i;
      else runs.push({ sol, from: i, to: i });
    });
    return { rover: r, runs, rests: starts.length };
  }).filter(l => l.rests > 0), [events, solEvents, rovers]);

  if (lanes.length === 0) return null;
  const n = Math.max(1, events.length);
  const pos = events.length > 1 ? (cursor / (events.length - 1)) * 100 : 0;
  return (
    <div className="sol-lanes" aria-label="Sols per rover">
      {lanes.map(({ rover, runs, rests }) => (
        <div key={rover.id} className="sol-lane" title={`${rover.name}: ${rests} rest/charge phase${rests === 1 ? '' : 's'}`}>
          <span className="sol-lane-name" style={{ color: roverColors[rover.id] }}>{rover.name}</span>
          <div className="sol-track">
            {runs.map((run, i) => (
              <div key={i} className="sol-run" data-odd={run.sol % 2 === 1 || undefined}
                style={{ width: `${((run.to - run.from + 1) / n) * 100}%` }}
                title={`Sol ${run.sol}`}>
                {i > 0 && <span className="sol-rest" title={`Rest/charge phase before sol ${run.sol}`}><Moon size={8} /></span>}
                <span className="sol-label">Sol {run.sol}</span>
              </div>
            ))}
            <div className="sol-cursor" style={{ left: `calc(${pos}% - 1px)` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

interface Detour { step: number; event: TelemetryEvent }

/** Detours shown for this many replay steps after the rover decided to take them. */
const DETOUR_HIGHLIGHT_STEPS = 14;

function DetourMarkers({ detours, last, cursor, onJump, roverColors }: {
  detours: Detour[]; last: number; cursor: number; onJump: (step: number) => void; roverColors: Record<string, string>;
}) {
  if (detours.length === 0) return null;
  return (
    <div className="detour-track" aria-label="Opportunistic science detours">
      {detours.map((d, i) => {
        const p = d.event.payload as { x: number; y: number; reason: string };
        const left = last > 0 ? (d.step / last) * 100 : 0;
        const active = cursor >= d.step && cursor < d.step + DETOUR_HIGHLIGHT_STEPS;
        return (
          <button key={i} className="detour-marker" data-active={active || undefined}
            style={{ left: `${left}%`, ['--rover' as string]: roverColors[d.event.rover_id] ?? 'var(--c-violet)' }}
            title={`Detour to (${p.x}, ${p.y}): ${p.reason}`} aria-label={`Jump to detour to (${p.x}, ${p.y})`}
            onClick={() => onJump(d.step)}>
            <GitBranch size={10} />
          </button>
        );
      })}
    </div>
  );
}

/** Saved checkpoints as flags on the replay axis; clicking one selects it for a what-if branch. */
export function CheckpointMarkers({ checkpoints, events, selectedId, onSelect }: {
  checkpoints: CheckpointSummary[]; events: TelemetryEvent[]; selectedId: string | null; onSelect: (id: string) => void;
}) {
  if (checkpoints.length === 0 || events.length === 0) return null;
  const last = Math.max(1, events.length - 1);
  return (
    <div className="detour-track checkpoint-track" aria-label="Saved checkpoints">
      {checkpoints.map(cp => {
        const i = events.findIndex(e => e.timestamp >= cp.created_at);
        const step = i === -1 ? last : i;
        return (
          <button key={cp.id} className="detour-marker checkpoint-marker" data-active={cp.id === selectedId || undefined}
            style={{ left: `${(step / last) * 100}%` }} title={`Checkpoint: ${cp.label}`}
            aria-label={`Select checkpoint ${cp.label}`} onClick={() => onSelect(cp.id)}>
            <Flag size={10} />
          </button>
        );
      })}
    </div>
  );
}

interface Props {
  missionId: string;
  rovers: Rover[];
  environment: Environment | null;
  targetCells?: [number, number][];
  checkpoints?: CheckpointSummary[];
  selectedCheckpointId?: string | null;
  onSelectCheckpoint?: (id: string) => void;
  /** Reports the timestamp under the replay cursor (for "branch from here"). */
  onCursorTime?: (timestamp: string | null) => void;
}

const SPEEDS = [
  { label: '0.5×', ms: 1000 },
  { label: '1×', ms: 500 },
  { label: '2×', ms: 250 },
  { label: '5×', ms: 100 },
  { label: '10×', ms: 50 },
];

export function TimelinePlayer({
  missionId, rovers, environment, targetCells = [], checkpoints = [], selectedCheckpointId = null, onSelectCheckpoint, onCursorTime,
}: Props) {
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

  const events = useMemo(() => positionalEvents(rawEvents), [rawEvents]);
  const solEvents = useMemo(() => rawEvents.filter(e => e.type === 'sol_event'), [rawEvents]);
  const uplinks = useMemo(() => uplinkTicks(rawEvents, events), [rawEvents, events]);
  const detours = useMemo<Detour[]>(() => {
    const times = events.map(e => e.timestamp);
    return rawEvents
      .filter(e => e.type === 'opportunistic_science')
      .map(e => {
        const i = times.findIndex(t => t >= e.timestamp);
        return { step: i === -1 ? Math.max(0, times.length - 1) : i, event: e };
      });
  }, [rawEvents, events]);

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
  const currentTs = current?.timestamp ?? null;
  useEffect(() => { onCursorTime?.(currentTs); }, [currentTs, onCursorTime]);

  const step = (d: number) => { setPlaying(false); setStepIdx(i => Math.max(0, Math.min(last, i + d))); };
  useHotkeys({
    ' ': () => setPlaying(p => !p),
    arrowleft: () => step(-1),
    arrowright: () => step(1),
    home: () => step(-Infinity),
    end: () => step(Infinity),
  }, events.length > 0);

  // The 2D replay shows positions only, so every rover is drawn as idle.
  const virtualRovers = useMemo(
    () => replayRovers(rovers, events, cIdx).map(r => ({ ...r, state: 'idle' as const })),
    [rovers, events, cIdx],
  );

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
  const activeDetour = [...detours].reverse().find(d => cIdx >= d.step && cIdx < d.step + DETOUR_HIGHLIGHT_STEPS);
  const detourCells: [number, number][] = activeDetour
    ? [[(activeDetour.event.payload as { x: number }).x, (activeDetour.event.payload as { y: number }).y]]
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 12 }}>
        <Stat label="Step" value={<>{cIdx + 1}<span className="muted"> / {events.length}</span></>} />
        <Stat label="Time" value={current ? new Date(current.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'} />
        <Stat label="Rover" value={<span style={{ color: currentRover ? roverColors[currentRover.id] : undefined }}>{currentRover?.name ?? '—'}</span>} />
        <Stat label="Position" value={current ? `${current.x}, ${current.y}` : '—'} />
        <Stat label="Battery" value={current?.battery_pct != null
          ? <span style={{ color: toneVar(batteryTone(current.battery_pct)) }}>{current.battery_pct.toFixed(1)}%</span> : '—'} />
        {current && solEvents.length > 0 && (
          <Stat label="Sol" value={<span style={{ display: 'inline-flex', gap: 5, alignItems: 'center', color: 'var(--c-violet)' }}><Moon size={13} />{solAt(
            solEvents.filter(e => e.rover_id === current.rover_id && e.payload.event_type === 'sol.started').map(e => e.timestamp),
            current.timestamp,
          )}</span>} />
        )}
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
          <CommWindowBands events={events} cursor={cIdx} uplinks={uplinks}
            slotSeconds={commStatus.slot_seconds} windowDurationSeconds={commStatus.window_duration_seconds} />
        )}
        {onSelectCheckpoint && (
          <CheckpointMarkers checkpoints={checkpoints} events={events} selectedId={selectedCheckpointId}
            onSelect={id => {
              onSelectCheckpoint(id);
              const cp = checkpoints.find(c => c.id === id);
              const i = cp ? events.findIndex(e => e.timestamp >= cp.created_at) : -1;
              if (cp) { setPlaying(false); setStepIdx(i === -1 ? last : i); }
            }} />
        )}
        <SolLanes events={events} solEvents={solEvents} rovers={rovers} roverColors={roverColors} cursor={cIdx} />
        <DetourMarkers detours={detours} last={last} cursor={cIdx} roverColors={roverColors}
          onJump={s => { setPlaying(false); setStepIdx(s); }} />
      </div>

      {activeDetour && (() => {
        const p = activeDetour.event.payload as { x: number; y: number; reason: string; off_path: number; budget: number; extra_steps: number; battery_cost: number; rejoin: [number, number] };
        const who = rovers.find(r => r.id === activeDetour.event.rover_id)?.name ?? 'Rover';
        return (
          <Callout tone="violet" icon={GitBranch}>
            <b>{who} detoured for opportunistic science</b> to ({p.x}, {p.y}): {p.reason}.
            <span className="muted"> {p.off_path}/{p.budget} cells off route · {p.extra_steps} extra step{p.extra_steps === 1 ? "" : "s"} · detour ~{p.battery_cost} battery · rejoins at ({p.rejoin[0]}, {p.rejoin[1]}).</span>
          </Callout>
        );
      })()}

      {environment && (
        <div className="map-surface">
          <GridMap environment={environment} rovers={virtualRovers} targetCells={[...targetCells, ...detourCells]} roverColors={roverColors} maxCellSize={30} />
        </div>
      )}
    </div>
  );
}
