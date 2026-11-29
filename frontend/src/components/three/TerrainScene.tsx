import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { useQuery } from '@tanstack/react-query';
import {
  Route, Sparkles, CloudFog, Flame, Moon, Sun, Mountain, Eye, Scan, RotateCcw, MousePointer2,
  Car, Camera, Crosshair, History, Play, Pause, X, Send, TriangleAlert, Gauge, Construction,
} from 'lucide-react';
import type { Anomaly, Environment, Objective, Rover } from '@/types';
import type { MapPath } from '@/components/GridMap';
import { CellDetails } from '@/components/GridMap';
import { Kbd, Select } from '@/components/ui/primitives';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useCommStatus, useUplinkQueue } from '@/hooks/useComm';
import { useHazardMap } from '@/hooks/useHazards';
import { simulationApi, telemetryApi } from '@/services/api';
import { toast } from '@/store/uiStore';
import { batteryTone, humanize, tone, toneVar } from '@/theme/semantic';
import { positionalEvents, replayRovers } from '@/lib/replay';
import { createTerrainField, shapeSignature, type TerrainField } from './heightfield';
import { Terrain } from './Terrain';
import { Sky } from './Sky';
import { Geysers } from './Geysers';
import { FogOfWar } from './FogOfWar';
import { CellCursor, HazardOverlay, Objectives, Routes, Samples, ScienceOverlay, WheelTracks } from './Overlays';
import { Rover3D, type RoverHandle } from './Rover3D';
import { AnomalyMarkers, QueuedTargets } from './Markers';
import { QUALITY, QualityContext, initialQuality, storeQuality, type QualityLevel } from './quality';

export interface TerrainSceneProps {
  missionId: string;
  environment: Environment;
  rovers: Rover[];
  paths: MapPath[];
  objectives: Objective[];
  roverColors: Record<string, string>;
  anomalies?: Anomaly[];
  onResolveAnomaly?: (id: string) => void;
}

type CameraMode = 'overview' | 'top' | 'horizon' | 'chase' | 'mast';
type Layers = { routes: boolean; science: boolean; hazards: boolean; fog: boolean; plumes: boolean; anomalies: boolean };
type Registry = Map<string, RoverHandle>;

const LAYER_KEY = 'mc-3d-layers';
const DEFAULT_LAYERS: Layers = { routes: true, science: false, hazards: true, fog: true, plumes: true, anomalies: true };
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
  useEffect(() => {
    const p = presetPose('overview', field);
    camera.position.copy(p.pos);
    controls.current?.target.copy(p.target);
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
  return (
    <div className="mastcam">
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
      </div>
    </div>
  );
}

interface Hover { cell: [number, number] | null; rover: Rover | null; x: number; y: number }

export function TerrainScene({
  missionId, environment, rovers, paths, objectives, roverColors, anomalies = [], onResolveAnomaly,
}: TerrainSceneProps) {
  const { grid } = environment;
  const shapeKey = shapeSignature(grid);
  // The field is rebuilt only when the terrain shape changes, not on every 2s poll.
  const field = useMemo(() => createTerrainField(grid), [shapeKey]);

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
  const hazardCells = hazardMap?.cells ?? [];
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
        : { tone: 'warn', icon: Send, title: 'Target queued for uplink', body: `${selected.name} will receive it when the next comm window opens.` });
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
            field={field} grid={grid} isNight={environment.is_night} shapeKey={shapeKey}
            onHoverCell={onHoverCell} onLeave={() => setHover(h => (h?.rover ? h : null))}
            onPick={targeting ? cell => setPick(cell) : undefined}
          />
          {layers.science && <ScienceOverlay field={field} grid={grid} />}
          {layers.hazards && hazardCells.length > 0 && <HazardOverlay field={field} grid={grid} cells={hazardCells} />}
          {layers.fog && <FogOfWar field={field} grid={grid} />}
          {layers.plumes && <Geysers field={field} grid={grid} />}
          <WheelTracks field={field} rovers={shownRovers} />
          <Samples field={field} grid={grid} />
          <Objectives field={field} grid={grid} objectives={objectives} />
          {layers.routes && !replay.on && <Routes field={field} plans={paths} />}
          {shownRovers.map(r => (
            <Rover3D
              key={r.id} rover={r} field={field} accent={roverColors[r.id] ?? '#5cc8ff'}
              commOpen={!!comm?.open} selected={r.id === selected?.id && mode !== 'mast'}
              onSelect={rv => setSelectedId(rv.id)} onHover={onHoverRover} onLeave={() => setHover(null)}
              register={register}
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

      <div className="scene-hud tl" role="toolbar" aria-label="Scene layers">
        <button className="chip" aria-pressed={layers.routes} onClick={() => toggle('routes')} title="Planned routes (R)"><Route size={13} /> Routes</button>
        <button className="chip" aria-pressed={layers.science} style={tone('warn')} onClick={() => toggle('science')} title="Science heatmap (H)"><Sparkles size={13} /> Science</button>
        <button className="chip" aria-pressed={layers.hazards} style={tone('orange')} onClick={() => toggle('hazards')} title="Shared hazard map (Z)"><Construction size={13} /> Hazards</button>
        <button className="chip" aria-pressed={layers.fog} style={tone('info')} onClick={() => toggle('fog')} title="Fog of war (F)"><CloudFog size={13} /> Fog</button>
        <button className="chip" aria-pressed={layers.plumes} style={tone('violet')} onClick={() => toggle('plumes')} title="Geyser plumes"><Flame size={13} /> Plumes</button>
        <button className="chip" aria-pressed={layers.anomalies} style={tone('danger')} onClick={() => toggle('anomalies')} title="Anomaly markers"><TriangleAlert size={13} /> Anomalies</button>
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
        <div className="scene-hud bc">
          <button className="btn btn-sm btn-primary btn-icon" onClick={() => setReplay(r => ({ ...r, playing: !r.playing, idx: r.idx >= lastFrame ? 0 : r.idx }))} aria-label={replay.playing ? 'Pause' : 'Play'}>
            {replay.playing ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <input type="range" min={0} max={lastFrame} value={Math.min(replay.idx, lastFrame)} style={{ width: 280, accentColor: 'var(--accent)' }}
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
