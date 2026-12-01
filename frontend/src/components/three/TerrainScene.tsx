import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useKeyed } from '@/hooks/useKeyed';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Route, Sparkles, CloudFog, Flame, Moon, Sun, Mountain, Eye, Scan, RotateCcw, MousePointer2, Car, Camera, Crosshair, History, Play, Pause, X, Send, TriangleAlert, Gauge, Construction, GitFork, Package, CameraOff, Compass, ArrowRight } from 'lucide-react';
import type { Anomaly, Environment, InstrumentKind, Objective, Rover, TelemetryEvent } from '@/types';
import type { MapPath } from '@/components/GridMap';
import { CellDetails } from '@/components/GridMap';
import { Kbd, Select } from '@/components/ui/primitives';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useCommStatus, useUplinkQueue } from '@/hooks/useComm';
import { queuedToastBody } from '@/lib/uplink';
import { useHazardMap } from '@/hooks/useHazards';
import { useSamples } from '@/hooks/useSamples';
import { useCheckpoints } from '@/hooks/useReplay';
import { CheckpointMarkers, SolLanes } from '@/components/TimelinePlayer';
import { simulationApi, telemetryApi } from '@/services/api';
import { toast } from '@/store/uiStore';
import { INSTRUMENT_ICON, INSTRUMENT_LABEL, INSTRUMENT_STATUS_TONE, ROVER_STATE_TONE, batteryTone, humanize, tone, toneVar } from '@/theme/semantic';
import { positionalEvents, replayRovers } from '@/lib/replay';
import { createTerrainField, shapeSignature, type TerrainField } from './heightfield';
import { Terrain } from './Terrain';
import { Sky } from './Sky';
import { forecastAt, windCompass, windStrength } from '@/lib/physics';
import { Geysers } from './Geysers';
import { FogOfWar } from './FogOfWar';
import {
  CellCursor, DecisionMarks, ExplorationOverlay, GhostTracks, HazardOverlay, Objectives, Routes, Samples, ScienceOverlay, WheelTracks,
  type DecisionMark,
} from './Overlays';
import { Rover3D, type RoverFault, type RoverHandle } from './Rover3D';
import { AnomalyMarkers, QueuedTargets } from './Markers';
import { QUALITY, QualityContext, initialQuality, storeQuality, type QualityLevel } from './quality';
import { useExploration } from '@/hooks/useMetrics';
import { decodeExploration } from '@/theme/terrain';

export interface TerrainSceneProps {
  missionId: string;
  environment: Environment;
  rovers: Rover[];
  paths: MapPath[];
  objectives: Objective[];
  roverColors: Record<string, string>;
  anomalies?: Anomaly[];
  onResolveAnomaly?: (id: string) => void;
  /** For a what-if branch: the original mission, whose rover tracks can be drawn for comparison. */
  branchOf?: string | null;
}

type CameraMode = 'overview' | 'top' | 'horizon' | 'chase' | 'mast';
type Layers = { routes: boolean; science: boolean; hazards: boolean; exploration: boolean; fog: boolean; plumes: boolean; anomalies: boolean; original: boolean };
type Registry = Map<string, RoverHandle>;

const LAYER_KEY = 'mc-3d-layers';
const DEFAULT_LAYERS: Layers = { routes: true, science: false, hazards: true, exploration: false, fog: true, plumes: true, anomalies: true, original: true };
const DECISION_TYPES = ['opportunistic_science', 'hazard_event'];
const LIVE_DECISION_SECONDS = 12;      // how long a live detour / reroute stays drawn
const REPLAY_DECISION_FRAMES = 14;     // … and for how many frames in the 3D replay
const FAULT_SPARK_SECONDS = 15;        // only animate sensor faults this recent
const GHOST_COLORS = ['#a855f7', '#d946ef', '#8b5cf6', '#c026d3'];

/** An opportunistic-science or hazard-reroute telemetry event as a 3D decision mark (or null for other events). */
function toDecision(e: TelemetryEvent, fade: number): DecisionMark | null {
  const p = e.payload as Record<string, unknown>;
  const cell = (v: unknown) => (Array.isArray(v) && v.length === 2 ? [Number(v[0]), Number(v[1])] as [number, number] : undefined);
  const from = cell(p.from);
  if (!from) return null;
  if (e.type === 'opportunistic_science') {
    return { id: e.id, kind: 'detour', from, target: [Number(p.x), Number(p.y)], rejoin: cell(p.rejoin), fade };
  }
  if (e.type === 'hazard_event' && p.event_type === 'hazard.rerouted') {
    return { id: e.id, kind: 'reroute', from, end: cell(p.end), avoided: (p.avoided as unknown[] ?? []).map(cell).filter(Boolean) as [number, number][], fade };
  }
  return null;
}

/** The selected rover's resources and instrument health, over the scene. */
function RoverHud({ rover, color, samplesHeld }: { rover: Rover; color: string; samplesHeld: number }) {
  const { budget, sol_state: sol } = rover;
  const bt = batteryTone(rover.battery_pct);
  return (
    <div className="scene-hud rover-hud" aria-label={`${rover.name} status`}>
      <div className="rover-hud-row">
        <span className="rover-hud-dot" style={{ background: color }} />
        <b>{rover.name}</b>
        <span className="mono" style={{ marginLeft: 'auto', color: toneVar(ROVER_STATE_TONE[rover.state] ?? 'neutral') }}>
          {rover.state === 'charging' ? `resting · sol ${sol.sol}` : humanize(rover.state)}
        </span>
      </div>
      <div className="rover-hud-row" title={`Drive steps this sol: ${sol.steps_this_sol} of ${budget.max_steps_per_sol}`}>
        <Moon size={11} /> <span className="mono">Sol {sol.sol}</span>
        <span className="rover-hud-bar"><span style={{ width: `${Math.min(100, (sol.steps_this_sol / budget.max_steps_per_sol) * 100)}%`, background: 'var(--c-violet)' }} /></span>
        <span className="mono muted">{sol.steps_this_sol}/{budget.max_steps_per_sol}</span>
      </div>
      <div className="rover-hud-row" title={`Battery ${rover.battery_pct.toFixed(1)} % · reserve ${budget.battery_reserve_pct} %`}>
        <Gauge size={11} />
        <span className="rover-hud-bar">
          <span style={{ width: `${rover.battery_pct}%`, background: toneVar(bt) }} />
          <i style={{ left: `${budget.battery_reserve_pct}%` }} />
        </span>
        <span className="mono" style={{ color: toneVar(bt) }}>{rover.battery_pct.toFixed(0)}%</span>
        <span className="mono muted" title={`Sample cache: ${samplesHeld} of ${budget.sample_slots} slots`} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
          <Package size={11} />{samplesHeld}/{budget.sample_slots}
        </span>
      </div>
      <div className="rover-hud-row">
        {rover.instruments.map(i => {
          const Icon = INSTRUMENT_ICON[i.kind];
          const t = INSTRUMENT_STATUS_TONE[i.status];
          return (
            <span key={i.kind} className="rover-hud-inst" title={`${INSTRUMENT_LABEL[i.kind]}: ${i.health.toFixed(0)} %, ${i.status}`} style={{ color: toneVar(t) }}>
              <Icon size={11} /><span className="mono">{i.health.toFixed(0)}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
const REPLAY_SPEEDS = [{ label: '1×', ms: 400 }, { label: '2×', ms: 200 }, { label: '5×', ms: 80 }];

function loadLayers(): Layers {
  try { return { ...DEFAULT_LAYERS, ...JSON.parse(localStorage.getItem(LAYER_KEY) ?? '{}') }; } catch { return DEFAULT_LAYERS; }
}

function presetPose(mode: CameraMode, field: TerrainField): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const span = Math.max(field.width, field.height);
  switch (mode) {
    case 'top':
      return { pos: new THREE.Vector3(0, span * 1.35, span * 0.02), target: new THREE.Vector3(0, 0, 0) };
    case 'horizon':
      return { pos: new THREE.Vector3(span * 0.18, 2.4, span * 0.62), target: new THREE.Vector3(-span * 0.14, 1.5, -span * 0.3) };
    default:
      return { pos: new THREE.Vector3(span * 0.32, span * 0.62, span * 0.82), target: new THREE.Vector3(0, 0, 0) };
  }
}

/**
 * Drives the camera: eases to fixed presets (then hands back to orbit controls), or
 * follows the selected rover from behind (chase) or through its mast camera.
 */
function CameraRig({ field, mode, nonce, registry, roverId }: {
  field: TerrainField; mode: CameraMode; nonce: number; registry: React.MutableRefObject<Registry>; roverId: string | null;
}) {
  const controls = useRef<OrbitControlsImpl>(null);
  const camera = useThree(s => s.camera) as THREE.PerspectiveCamera;
  const goal = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const span = Math.max(field.width, field.height);
  const follow = mode === 'chase' || mode === 'mast';
  const tmp = useMemo(() => ({ p: new THREE.Vector3(), d: new THREE.Vector3(), look: new THREE.Vector3(), q: new THREE.Quaternion() }), []);

  useEffect(() => { if (!follow) goal.current = presetPose(mode, field); }, [mode, nonce, field, follow]);
  // Initial pose on mount only: re-running it when the terrain reshapes (a fracture or an
  // edit rebuilds `field`) would yank the camera away from where the operator put it.
  useEffect(() => {
    const p = presetPose('overview', field);
    camera.position.copy(p.pos);
    controls.current?.target.copy(p.target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    camera.fov = mode === 'mast' ? 62 : 42;
    camera.near = mode === 'mast' ? 0.02 : 0.1;
    camera.updateProjectionMatrix();
    // Leaving a follow mode: orbit around where we were looking.
    if (!follow && controls.current) controls.current.target.copy(tmp.look.lengthSq() ? tmp.look : new THREE.Vector3());
  }, [mode, follow, camera, tmp]);

  useFrame((_, dt) => {
    const c = controls.current;
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 4);
    if (follow) {
      const h = roverId ? registry.current.get(roverId) : undefined;
      if (!h) return;
      if (mode === 'chase') {
        h.root.getWorldPosition(tmp.p);
        const heading = h.root.rotation.y;
        tmp.d.set(Math.sin(heading), 0, Math.cos(heading));
        const want = tmp.p.clone().addScaledVector(tmp.d, -2.8).add(new THREE.Vector3(0, 1.8, 0));
        // Stay above any ridge between the camera and the rover so it is never hidden.
        for (let s = 0.25; s < 1; s += 0.25) {
          const x = THREE.MathUtils.lerp(want.x, tmp.p.x, s), z = THREE.MathUtils.lerp(want.z, tmp.p.z, s);
          want.y = Math.max(want.y, field.heightAt(x, z) + 0.9 + (1 - s) * 0.6);
        }
        camera.position.lerp(want, k);
        tmp.look.lerp(tmp.p.clone().addScaledVector(tmp.d, 1.4).add(new THREE.Vector3(0, 0.3, 0)), k);
        camera.lookAt(tmp.look);
      } else {
        h.mastHead.getWorldPosition(tmp.p);
        h.mastHead.getWorldQuaternion(tmp.q);
        tmp.d.set(0, -0.12, 1).normalize().applyQuaternion(tmp.q);
        camera.position.copy(tmp.p).addScaledVector(tmp.d, 0.07);
        tmp.look.copy(camera.position).addScaledVector(tmp.d, 10);
        camera.lookAt(tmp.look);
      }
      return;
    }
    const g = goal.current;
    if (!g || !c) return;
    camera.position.lerp(g.pos, k);
    c.target.lerp(g.target, k);
    tmp.look.copy(c.target);
    c.update();
    if (camera.position.distanceTo(g.pos) < 0.05 && c.target.distanceTo(g.target) < 0.05) goal.current = null;
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enabled={!follow}
      enableDamping
      dampingFactor={0.08}
      minDistance={2}
      maxDistance={span * 2.6}
      maxPolarAngle={Math.PI / 2 - 0.04}
      onStart={() => { goal.current = null; }}
    />
  );
}

function FpsProbe({ onSample }: { onSample: (fps: number) => void }) {
  const acc = useRef({ frames: 0, time: 0 });
  useFrame((_, dt) => {
    acc.current.frames += 1;
    acc.current.time += dt;
    if (acc.current.time >= 1) {
      onSample(Math.round(acc.current.frames / acc.current.time));
      acc.current = { frames: 0, time: 0 };
    }
  });
  return null;
}

/** Live readouts over the mast-camera view, sampled from the rover's 3D pose. */
function MastcamHud({ rover, registry }: { rover: Rover; registry: React.MutableRefObject<Registry> }) {
  const [pose, setPose] = useState({ heading: 0, pitch: 0, roll: 0 });
  useEffect(() => {
    const h = setInterval(() => {
      const r = registry.current.get(rover.id)?.root;
      if (!r) return;
      const deg = (v: number) => (v * 180) / Math.PI;
      setPose({ heading: (deg(Math.PI - r.rotation.y) + 360) % 360, pitch: -deg(r.rotation.x), roll: deg(r.rotation.z) });
    }, 150);
    return () => clearInterval(h);
  }, [rover.id, registry]);
  const bt = batteryTone(rover.battery_pct);
  const cam = rover.instruments.find(i => i.kind === 'camera');
  return (
    <div className="mastcam">
      {cam?.status === 'degraded' && <div className="mastcam-noise" style={{ opacity: Math.min(0.55, (60 - cam.health) / 60 + 0.12) }} />}
      {cam?.status === 'offline' && (
        <div className="mastcam-offline">
          <CameraOff size={28} />
          <b>MASTCAM OFFLINE</b>
          <span>Camera health {cam.health.toFixed(0)} %. Recalibrate it from the Instruments tab.</span>
        </div>
      )}
      <div className="mastcam-frame" />
      <div className="mastcam-cross" />
      <div className="mastcam-label" style={{ top: 72, left: 40 }}><span className="mastcam-rec" />MASTCAM-L · {rover.name.toUpperCase()}</div>
      <div className="mastcam-label" style={{ top: 72, right: 40 }}>{new Date().toISOString().slice(11, 19)} UTC</div>
      <div className="mastcam-label" style={{ bottom: 100, left: 40, lineHeight: 1.6 }}>
        HDG {pose.heading.toFixed(0).padStart(3, '0')}°<br />
        PITCH {pose.pitch >= 0 ? '+' : ''}{pose.pitch.toFixed(1)}° · ROLL {pose.roll >= 0 ? '+' : ''}{pose.roll.toFixed(1)}°
      </div>
      <div className="mastcam-label" style={{ bottom: 100, right: 40, textAlign: 'right', lineHeight: 1.6 }}>
        POS {rover.x},{rover.y} · {humanize(rover.state).toUpperCase()}<br />
        <span style={{ color: toneVar(bt) }}>BATT {rover.battery_pct.toFixed(1)}%</span>
        {cam && cam.status !== 'nominal' && <><br /><span style={{ color: toneVar(INSTRUMENT_STATUS_TONE[cam.status]) }}>CAM {cam.status.toUpperCase()} {cam.health.toFixed(0)}%</span></>}
      </div>
    </div>
  );
}

interface Hover { cell: [number, number] | null; rover: Rover | null; x: number; y: number }

export function TerrainScene({
  missionId, environment, rovers, paths, objectives, roverColors, anomalies = [], onResolveAnomaly, branchOf = null,
}: TerrainSceneProps) {
  const navigate = useNavigate();
  const { grid } = environment;
  // The field is rebuilt only when the terrain shape changes, not on every 2s poll.
  const shaped = useKeyed(grid, shapeSignature(grid));
  const field = useMemo(() => createTerrainField(shaped), [shaped]);

  const [layers, setLayers] = useState<Layers>(loadLayers);
  const [mode, setMode] = useState<CameraMode>('overview');
  const [nonce, setNonce] = useState(0);
  const [hover, setHover] = useState<Hover | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(rovers[0]?.id ?? null);
  const [targeting, setTargeting] = useState(false);
  const [pick, setPick] = useState<[number, number] | null>(null);
  const [sending, setSending] = useState(false);
  const [quality, setQuality] = useState<QualityLevel>(initialQuality);
  const [fps, setFps] = useState(0);
  const [replay, setReplay] = useState({ on: false, idx: 0, playing: false, speed: 200 });
  const registry = useRef<Registry>(new Map());
  const register = useCallback((id: string, h: RoverHandle | null) => {
    if (h) registry.current.set(id, h); else registry.current.delete(id);
  }, []);

  const { data: comm } = useCommStatus();
  const { data: hazardMap } = useHazardMap(missionId);
  const { data: exploration } = useExploration(missionId, layers.exploration);
  const explorationLevels = useMemo(() => exploration ? decodeExploration(exploration.levels) : null, [exploration]);
  const hazardCells = useMemo(() => hazardMap?.cells ?? [], [hazardMap]);
  const hazardAt = useMemo(() => new Map(hazardCells.map(c => [`${c.x},${c.y}`, c])), [hazardCells]);
  const { data: queue = [] } = useUplinkQueue(missionId);
  const { data: rawEvents = [] } = useQuery({
    queryKey: ['telemetry-timeline', missionId],
    queryFn: () => telemetryApi.getEvents(missionId, 5000),
    enabled: replay.on,
    staleTime: 30_000,
  });
  const frames = useMemo(() => positionalEvents(rawEvents), [rawEvents]);
  const lastFrame = Math.max(0, frames.length - 1);
  const solEvents = useMemo(() => rawEvents.filter(e => e.type === 'sol_event'), [rawEvents]);
  const { data: checkpoints = [] } = useCheckpoints(missionId);
  const [replayCheckpoint, setReplayCheckpoint] = useState<string | null>(null);
  const { data: samples = [] } = useSamples(missionId);
  const samplesHeld = (roverId: string) => samples.filter(s => s.rover_id === roverId && s.state !== 'archived').length;

  // Live onboard decisions (detours, hazard reroutes), drawn for a few seconds after they happen.
  const { data: decisionEvents = [] } = useQuery({
    queryKey: ['decision-events', missionId],
    queryFn: () => telemetryApi.getLatestOfTypes(missionId, DECISION_TYPES, 30),
    refetchInterval: 2000,
    enabled: !replay.on,
  });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(h); }, []);

  // A what-if branch can show the original mission's tracks for comparison.
  const { data: sourceRovers = [] } = useQuery({
    queryKey: ['rovers', branchOf],
    queryFn: () => simulationApi.listRovers(branchOf!),
    enabled: !!branchOf,
    staleTime: 30_000,
  });

  useEffect(() => {
    if (!replay.on || !replay.playing) return;
    const h = setInterval(() => setReplay(r => {
      if (r.idx >= lastFrame) return { ...r, playing: false };
      return { ...r, idx: r.idx + 1 };
    }), replay.speed);
    return () => clearInterval(h);
  }, [replay.on, replay.playing, replay.speed, lastFrame]);

  const shownRovers = useMemo(
    () => (replay.on && frames.length ? replayRovers(rovers, frames, Math.min(replay.idx, lastFrame)) : rovers),
    [replay.on, replay.idx, rovers, frames, lastFrame],
  );
  const selected = rovers.find(r => r.id === selectedId) ?? rovers[0] ?? null;
  const shownSelected = shownRovers.find(r => r.id === selected?.id) ?? null;

  const decisions = useMemo<DecisionMark[]>(() => {
    if (replay.on) {
      const idx = Math.min(replay.idx, lastFrame);
      const ts = frames[idx]?.timestamp;
      if (!ts) return [];
      return rawEvents
        .filter(e => DECISION_TYPES.includes(e.type) && e.timestamp <= ts)
        .map(e => {
          const at = frames.findIndex(f => f.timestamp >= e.timestamp);
          return toDecision(e, ((idx - (at === -1 ? idx : at)) / REPLAY_DECISION_FRAMES));
        })
        .filter((m): m is DecisionMark => !!m && m.fade < 1);
    }
    return decisionEvents
      .map(e => toDecision(e, (now - Date.parse(e.timestamp.endsWith('Z') ? e.timestamp : `${e.timestamp}Z`)) / 1000 / LIVE_DECISION_SECONDS))
      .filter((m): m is DecisionMark => !!m && m.fade >= 0 && m.fade < 1);
  }, [replay.on, replay.idx, lastFrame, frames, rawEvents, decisionEvents, now]);

  const faults = useMemo(() => {
    const out: Record<string, RoverFault> = {};
    if (replay.on) return out;
    for (const a of anomalies) {
      if (a.type !== 'sensor_fault' || !a.instrument) continue;
      const age = (now - Date.parse(a.detected_at.endsWith('Z') ? a.detected_at : `${a.detected_at}Z`)) / 1000;
      if (age >= 0 && age < FAULT_SPARK_SECONDS) out[a.rover_id] = { id: a.id, instrument: a.instrument as InstrumentKind };
    }
    return out;
  }, [anomalies, now, replay.on]);

  // Original tracks share one violet (matching the "Original" chip) so they never read as this branch's routes.
  const ghostTracks = useMemo(() => sourceRovers.map((r, i) => ({
    key: r.id, color: GHOST_COLORS[i % GHOST_COLORS.length],
    cells: [...r.path_history, [r.x, r.y] as [number, number]],
  })), [sourceRovers]);

  useEffect(() => { if (!selectedId && rovers[0]) setSelectedId(rovers[0].id); }, [rovers, selectedId]);
  useEffect(() => { if ((mode === 'chase' || mode === 'mast') && !selected) setMode('overview'); }, [mode, selected]);

  const toggle = (k: keyof Layers) => setLayers(l => {
    const next = { ...l, [k]: !l[k] };
    try { localStorage.setItem(LAYER_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
    return next;
  });
  const goTo = (m: CameraMode) => {
    if ((m === 'chase' || m === 'mast') && !selected) return;
    setMode(m);
    setNonce(n => n + 1);
  };
  const changeQuality = (q: QualityLevel) => { setQuality(q); storeQuality(q); };
  const startReplay = () => setReplay(r => ({ ...r, on: !r.on, idx: 0, playing: !r.on }));

  useHotkeys({
    r: () => toggle('routes'),
    h: () => toggle('science'),
    z: () => toggle('hazards'),
    e: () => toggle('exploration'),
    f: () => toggle('fog'),
    o: () => goTo('overview'),
    t: () => goTo('top'),
    v: () => goTo('horizon'),
    c: () => goTo('chase'),
    m: () => goTo('mast'),
    x: () => { setTargeting(t => !t); setPick(null); },
    b: startReplay,
    escape: () => { setTargeting(false); setPick(null); if (mode === 'chase' || mode === 'mast') goTo('overview'); },
  });

  const sendTarget = async () => {
    if (!pick || !selected) return;
    setSending(true);
    try {
      const res = await simulationApi.sendToTarget(selected.id, pick[0], pick[1]);
      toast(res.delivered
        ? { tone: 'ok', icon: Send, title: `${selected.name} is heading to (${pick[0]}, ${pick[1]})`, body: 'Route planned with A* and executing.' }
        : { tone: 'warn', icon: Send, title: 'Target queued for uplink', body: `${selected.name}: ${queuedToastBody(res.uplink)}` });
      setPick(null);
      setTargeting(false);
    } catch (err) {
      const detail = (err as { response?: { data?: { detail?: string } } }).response?.data?.detail;
      toast({ tone: 'danger', icon: TriangleAlert, title: 'Target rejected', body: detail ?? 'The backend refused the target.' });
    } finally {
      setSending(false);
    }
  };

  const span = Math.max(field.spanX, field.spanZ);
  const shadowExtent = Math.max(field.width, field.height) * 0.75 + 4;
  const pathCells = useMemo(() => new Set(paths.flatMap(p => p.points.map(([x, y]) => `${x},${y}`))), [paths]);
  const targetCells = useMemo(() => new Set(objectives.map(o => `${o.target_x},${o.target_y}`)), [objectives]);
  const queuedTargets = queue
    .filter(u => u.kind === 'ground_target' && !u.delivered)
    .map(u => ({
      id: u.id, x: Number(u.payload.x), y: Number(u.payload.y),
      roverName: rovers.find(r => r.id === u.rover_id)?.name ?? 'Rover',
      color: roverColors[u.rover_id] ?? '#f5b544',
      uplink: u,
    }));

  const onHoverCell = (cell: [number, number] | null, x: number, y: number) => setHover(h => (h?.rover ? h : { cell, rover: null, x, y }));
  const onHoverRover = (r: Rover, e: ThreeEvent<PointerEvent>) => setHover({ cell: [r.x, r.y], rover: r, x: e.nativeEvent.clientX, y: e.nativeEvent.clientY });

  const hc = hover?.cell ? grid.cells[hover.cell[1]]?.[hover.cell[0]] : null;
  const roverAtCell = hover?.cell ? shownRovers.find(r => r.x === hover.cell![0] && r.y === hover.cell![1]) : undefined;
  const shownRover = hover?.rover ?? roverAtCell;
  const q = QUALITY[quality];
  const followMode = mode === 'chase' || mode === 'mast';

  return (
    <div className={`scene${targeting ? ' targeting' : ''}`} onMouseLeave={() => setHover(null)}>
      <Canvas
        key={`${q.shadows}`}
        shadows={q.shadows ? 'soft' : false}
        dpr={[1, q.maxDpr]}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ fov: 42, near: 0.1, far: 3000 }}
        onPointerMissed={() => setHover(null)}
      >
        <QualityContext.Provider value={q}>
          <Sky isNight={environment.is_night} shadowExtent={shadowExtent} fogNear={span * 0.55} fogFar={span * 1.6} />
          <CameraRig field={field} mode={mode} nonce={nonce} registry={registry} roverId={selected?.id ?? null} />
          <Terrain
            field={field} grid={grid} isNight={environment.is_night}
            onHoverCell={onHoverCell} onLeave={() => setHover(h => (h?.rover ? h : null))}
            onPick={targeting ? cell => setPick(cell) : undefined}
          />
          {layers.science && <ScienceOverlay field={field} grid={grid} />}
          {layers.hazards && hazardCells.length > 0 && <HazardOverlay field={field} grid={grid} cells={hazardCells} />}
          {layers.exploration && explorationLevels && <ExplorationOverlay field={field} grid={grid} levels={explorationLevels} />}
          {layers.fog && <FogOfWar field={field} grid={grid} />}
          {layers.plumes && <Geysers field={field} grid={grid} wind={environment.wind} />}
          <WheelTracks field={field} rovers={shownRovers} />
          <Samples field={field} grid={grid} />
          <Objectives field={field} grid={grid} objectives={objectives} />
          {layers.routes && !replay.on && <Routes field={field} plans={paths} />}
          {branchOf && layers.original && <GhostTracks field={field} tracks={ghostTracks} />}
          {mode !== 'mast' && <DecisionMarks field={field} marks={decisions} />}
          {shownRovers.map(r => (
            <Rover3D
              key={r.id} rover={r} field={field} accent={roverColors[r.id] ?? '#5cc8ff'}
              commOpen={!!comm?.open} selected={r.id === selected?.id && mode !== 'mast'}
              onSelect={rv => setSelectedId(rv.id)} onHover={onHoverRover} onLeave={() => setHover(null)}
              register={register} lastFault={faults[r.id] ?? null}
            />
          ))}
          {layers.anomalies && !replay.on && mode !== 'mast' && (
            <AnomalyMarkers field={field} anomalies={anomalies} rovers={rovers} onResolve={onResolveAnomaly} />
          )}
          {mode !== 'mast' && <QueuedTargets field={field} targets={queuedTargets} />}
          {mode !== 'mast' && <CellCursor field={field} cell={pick ?? hover?.cell ?? null} />}
          <FpsProbe onSample={setFps} />
        </QualityContext.Provider>
      </Canvas>

      {mode === 'mast' && shownSelected && <MastcamHud rover={shownSelected} registry={registry} />}
      {mode !== 'mast' && !replay.on && shownSelected && (
        <RoverHud rover={shownSelected} color={roverColors[shownSelected.id] ?? '#5cc8ff'} samplesHeld={samplesHeld(shownSelected.id)} />
      )}

      <div className="scene-hud tl" role="toolbar" aria-label="Scene layers">
        <button className="chip" aria-pressed={layers.routes} onClick={() => toggle('routes')} title="Planned routes (R)"><Route size={13} /> Routes</button>
        <button className="chip" aria-pressed={layers.science} style={tone('warn')} onClick={() => toggle('science')} title="Science heatmap (H)"><Sparkles size={13} /> Science</button>
        <button className="chip" aria-pressed={layers.hazards} style={tone('orange')} onClick={() => toggle('hazards')} title="Shared hazard map (Z)"><Construction size={13} /> Hazards</button>
        <button className="chip" aria-pressed={layers.exploration} style={tone('violet')} onClick={() => toggle('exploration')} title="Exploration: charted, traversed, sampled and analysed cells (E)"><Compass size={13} /> Explore</button>
        <button className="chip" aria-pressed={layers.fog} style={tone('info')} onClick={() => toggle('fog')} title="Fog of war (F)"><CloudFog size={13} /> Fog</button>
        <button className="chip" aria-pressed={layers.plumes} style={tone('violet')} onClick={() => toggle('plumes')} title="Geyser plumes"><Flame size={13} /> Plumes</button>
        <button className="chip" aria-pressed={layers.anomalies} style={tone('danger')} onClick={() => toggle('anomalies')} title="Anomaly markers"><TriangleAlert size={13} /> Anomalies</button>
        {branchOf && (
          <button className="chip" aria-pressed={layers.original} style={tone('violet')} onClick={() => toggle('original')} title="Original mission's rover tracks, for comparison with this what-if branch">
            <GitFork size={13} /> Original
          </button>
        )}
      </div>

      <div className="scene-hud tr" role="toolbar" aria-label="Camera">
        <button className="chip" aria-pressed={mode === 'overview'} onClick={() => goTo('overview')} title="Overview (O)"><Mountain size={13} /> Overview</button>
        <button className="chip" aria-pressed={mode === 'top'} onClick={() => goTo('top')} title="Top-down (T)"><Scan size={13} /> Top</button>
        <button className="chip" aria-pressed={mode === 'horizon'} onClick={() => goTo('horizon')} title="Horizon (V)"><Eye size={13} /> Horizon</button>
        <span className="topbar-sep" style={{ height: 18 }} />
        <button className="chip" aria-pressed={mode === 'chase'} onClick={() => goTo('chase')} disabled={!selected} title="Chase camera (C)"><Car size={13} /> Chase</button>
        <button className="chip" aria-pressed={mode === 'mast'} onClick={() => goTo('mast')} disabled={!selected} title="Mast camera (M)"><Camera size={13} /> Mastcam</button>
        {rovers.length > 1 && (
          <Select compact value={selected?.id ?? ''} onChange={e => setSelectedId(e.target.value)} style={{ width: 140 }} aria-label="Followed rover">
            {rovers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
        )}
        <button className="chip" onClick={() => goTo(followMode ? 'overview' : mode)} title="Reset camera" aria-label="Reset camera"><RotateCcw size={13} /></button>
      </div>

      <div className="scene-hud bl">
        <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: environment.is_night ? 'var(--c-info)' : 'var(--c-warn)', fontWeight: 600 }}>
          {environment.is_night ? <Moon size={13} /> : <Sun size={13} />}{environment.is_night ? 'Night · Saturnshine' : 'Day'}
        </span>
        <span className="mono muted" style={{ fontSize: 11 }}>tick {environment.sim_tick}</span>
        {environment.wind && (
          <span className="mono muted" style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
            title={`Wind toward ${environment.wind.direction_deg.toFixed(0)}° at ${environment.wind.speed.toFixed(2)}: plumes lean and drop fallout downwind`}>
            <ArrowRight size={12} style={{ transform: `rotate(${environment.wind.direction_deg}deg)`, transition: 'transform 600ms ease' }} />
            wind {windCompass(environment.wind.direction_deg)} {windStrength(environment.wind.speed)}
          </span>
        )}
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Gauge size={13} className="muted" />
          <span className="seg" role="group" aria-label="Render quality">
            {(['low', 'medium', 'high'] as QualityLevel[]).map(l => (
              <button key={l} aria-pressed={quality === l} onClick={() => changeQuality(l)} style={{ height: 20, padding: '0 8px', fontSize: 11 }}>
                {l === 'medium' ? 'Med' : l[0].toUpperCase() + l.slice(1)}
              </button>
            ))}
          </span>
          <span className="mono" style={{ fontSize: 11, minWidth: 48, color: fps >= 50 ? 'var(--c-ok)' : fps >= 30 ? 'var(--c-warn)' : 'var(--c-danger)' }}>{fps} fps</span>
        </span>
      </div>

      <div className="scene-hud br" role="toolbar" aria-label="Operations">
        <button className="chip" aria-pressed={targeting} style={tone('accent')} onClick={() => { setTargeting(t => !t); setPick(null); }} disabled={!selected || replay.on}
          title="Click a cell to send the selected rover there (X)">
          <Crosshair size={13} /> Send to target
        </button>
        <button className="chip" aria-pressed={replay.on} style={tone('violet')} onClick={startReplay} title="Replay recorded traverse in 3D (B)">
          <History size={13} /> Replay
        </button>
      </div>

      {targeting && (
        <div className="scene-hud tc">
          {pick ? (
            <>
              <span style={{ fontSize: 12, padding: '0 4px' }}>
                Send <b style={{ color: roverColors[selected?.id ?? ''] }}>{selected?.name}</b> to <b className="mono">({pick[0]}, {pick[1]})</b>?
                <span className="muted"> {comm?.open ? 'Uplink open: sends now.' : 'Uplink closed: will queue.'}</span>
              </span>
              <button className="btn btn-sm btn-primary" onClick={sendTarget} disabled={sending}><Send size={12} /> {sending ? 'Sending…' : 'Send'}</button>
              <button className="btn btn-sm btn-ghost" onClick={() => setPick(null)}>Change</button>
            </>
          ) : (
            <span style={{ fontSize: 12, padding: '0 4px' }}>
              <Crosshair size={12} style={{ verticalAlign: -2 }} /> Click a cell to send <b style={{ color: roverColors[selected?.id ?? ''] }}>{selected?.name}</b> there
            </span>
          )}
          <button className="btn btn-sm btn-ghost btn-icon" onClick={() => { setTargeting(false); setPick(null); }} aria-label="Cancel targeting"><X size={13} /></button>
        </div>
      )}

      {replay.on && (
        <div className="scene-hud bc replay-hud">
          <div className="replay-controls">
            <button className="btn btn-sm btn-primary btn-icon" onClick={() => setReplay(r => ({ ...r, playing: !r.playing, idx: r.idx >= lastFrame ? 0 : r.idx }))} aria-label={replay.playing ? 'Pause' : 'Play'}>
              {replay.playing ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <input type="range" min={0} max={lastFrame} value={Math.min(replay.idx, lastFrame)} style={{ flex: 1, accentColor: 'var(--accent)' }}
              onChange={e => setReplay(r => ({ ...r, playing: false, idx: Number(e.target.value) }))} aria-label="Replay position" />
            <span className="mono muted" style={{ fontSize: 11, minWidth: 150 }}>
              {frames.length === 0 ? 'no telemetry yet' : `${Math.min(replay.idx, lastFrame) + 1}/${frames.length} · ${new Date(frames[Math.min(replay.idx, lastFrame)].timestamp).toLocaleTimeString()}`}
            </span>
            <span className="seg" role="group" aria-label="Replay speed">
              {REPLAY_SPEEDS.map(s => (
                <button key={s.ms} aria-pressed={replay.speed === s.ms} onClick={() => setReplay(r => ({ ...r, speed: s.ms }))} style={{ height: 20, padding: '0 8px', fontSize: 11 }}>{s.label}</button>
              ))}
            </span>
            <button className="btn btn-sm btn-ghost btn-icon" onClick={() => setReplay(r => ({ ...r, on: false, playing: false }))} aria-label="Exit replay"><X size={13} /></button>
          </div>
          <SolLanes events={frames} solEvents={solEvents} rovers={rovers} roverColors={roverColors} cursor={Math.min(replay.idx, lastFrame)} />
          <CheckpointMarkers checkpoints={checkpoints} events={frames} selectedId={replayCheckpoint}
            onSelect={id => {
              setReplayCheckpoint(id);
              const cp = checkpoints.find(c => c.id === id);
              const i = cp ? frames.findIndex(f => f.timestamp >= cp.created_at) : -1;
              setReplay(r => ({ ...r, playing: false, idx: i === -1 ? lastFrame : i }));
            }} />
          {replayCheckpoint && (() => {
            const cp = checkpoints.find(c => c.id === replayCheckpoint);
            return cp ? (
              <div className="replay-checkpoint">
                <span className="truncate"><b>{cp.label}</b> <span className="muted">· {cp.summary.objectives_done}/{cp.summary.objectives_total} objectives</span></span>
                <button className="btn btn-sm btn-secondary" onClick={() => navigate(`/missions/${missionId}?tab=timeline&checkpoint=${cp.id}`)}>
                  <GitFork size={12} /> Branch from here
                </button>
              </div>
            ) : null;
          })()}
        </div>
      )}

      {!followMode && (
        <div className="scene-hint">
          <MousePointer2 size={12} /> drag to orbit · right-drag to pan · scroll to zoom · <Kbd>C</Kbd><Kbd>M</Kbd> follow rover · <Kbd>?</Kbd> keys
        </div>
      )}

      {hover && hover.cell && hc && mode !== 'mast' && (
        <div className="hovercard" style={{ left: hover.x + 16, top: hover.y + 16 }}>
          <CellDetails
            x={hover.cell[0]} y={hover.cell[1]}
            terrain={hc.terrain} revealed={hc.revealed} elevation={hc.elevation ?? 0}
            geyserActive={hc.geyser_active} science={hc.science_value ?? 0} sample={hc.has_sample}
            forecast={hc.revealed ? forecastAt(environment, hover.cell[0], hover.cell[1]) : undefined}
            fallout={hc.revealed ? hc.fallout ?? 0 : 0}
            hazard={layers.hazards ? hazardAt.get(`${hover.cell[0]},${hover.cell[1]}`) : undefined}
            isTarget={targetCells.has(`${hover.cell[0]},${hover.cell[1]}`)}
            isPath={pathCells.has(`${hover.cell[0]},${hover.cell[1]}`)}
            night={environment.is_night}
            rover={shownRover} roverColor={shownRover ? roverColors[shownRover.id] : undefined}
          />
        </div>
      )}
    </div>
  );
}
