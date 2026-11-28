import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  Route, Sparkles, CloudFog, Flame, Moon, Sun, Mountain, Eye, Scan, RotateCcw, MousePointer2,
} from 'lucide-react';
import type { Environment, Objective, Rover } from '@/types';
import type { MapPath } from '@/components/GridMap';
import { CellDetails } from '@/components/GridMap';
import { Kbd } from '@/components/ui/primitives';
import { useHotkeys } from '@/hooks/useHotkeys';
import { tone } from '@/theme/semantic';
import { createTerrainField, shapeSignature, type TerrainField } from './heightfield';
import { Terrain } from './Terrain';
import { Sky } from './Sky';
import { Geysers } from './Geysers';
import { FogOfWar } from './FogOfWar';
import { CellCursor, Objectives, RoverMarkers, Routes, Samples, ScienceOverlay } from './Overlays';

export interface TerrainSceneProps {
  environment: Environment;
  rovers: Rover[];
  paths: MapPath[];
  objectives: Objective[];
  roverColors: Record<string, string>;
}

type CameraPreset = 'overview' | 'top' | 'horizon';
type Layers = { routes: boolean; science: boolean; fog: boolean; plumes: boolean };

const LAYER_KEY = 'mc-3d-layers';
const DEFAULT_LAYERS: Layers = { routes: true, science: false, fog: true, plumes: true };

function loadLayers(): Layers {
  try { return { ...DEFAULT_LAYERS, ...JSON.parse(localStorage.getItem(LAYER_KEY) ?? '{}') }; } catch { return DEFAULT_LAYERS; }
}

function presetPose(preset: CameraPreset, field: TerrainField): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const span = Math.max(field.width, field.height);
  switch (preset) {
    case 'top':
      return { pos: new THREE.Vector3(0, span * 1.35, span * 0.02), target: new THREE.Vector3(0, 0, 0) };
    case 'horizon':
      // Low, looking across the terrain towards Saturn on the horizon.
      return { pos: new THREE.Vector3(span * 0.18, 2.4, span * 0.62), target: new THREE.Vector3(-span * 0.14, 1.5, -span * 0.3) };
    default:
      return { pos: new THREE.Vector3(span * 0.32, span * 0.62, span * 0.82), target: new THREE.Vector3(0, 0, 0) };
  }
}

/** Eases the camera to a preset pose, then hands control back to the orbit controls. */
function CameraRig({ field, preset, nonce }: { field: TerrainField; preset: CameraPreset; nonce: number }) {
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();
  const goal = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const span = Math.max(field.width, field.height);

  useEffect(() => { goal.current = presetPose(preset, field); }, [preset, nonce, field]);
  useEffect(() => {
    const p = presetPose('overview', field);
    camera.position.copy(p.pos);
    controls.current?.target.copy(p.target);
  }, []);

  useFrame((_, dt) => {
    const g = goal.current, c = controls.current;
    if (!g || !c) return;
    const k = 1 - Math.exp(-dt * 3.5);
    camera.position.lerp(g.pos, k);
    c.target.lerp(g.target, k);
    c.update();
    if (camera.position.distanceTo(g.pos) < 0.05 && c.target.distanceTo(g.target) < 0.05) goal.current = null;
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={3}
      maxDistance={span * 2.6}
      maxPolarAngle={Math.PI / 2 - 0.04}
      onStart={() => { goal.current = null; }}
    />
  );
}

interface Hover { cell: [number, number] | null; rover: Rover | null; x: number; y: number }

export function TerrainScene({ environment, rovers, paths, objectives, roverColors }: TerrainSceneProps) {
  const { grid } = environment;
  const shapeKey = shapeSignature(grid);
  // The field is rebuilt only when the terrain shape changes, not on every 2s poll.
  const field = useMemo(() => createTerrainField(grid), [shapeKey]);
  const [layers, setLayers] = useState<Layers>(loadLayers);
  const [preset, setPreset] = useState<CameraPreset>('overview');
  const [nonce, setNonce] = useState(0);
  const [hover, setHover] = useState<Hover | null>(null);

  const toggle = (k: keyof Layers) => setLayers(l => {
    const next = { ...l, [k]: !l[k] };
    try { localStorage.setItem(LAYER_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
    return next;
  });
  const goTo = (p: CameraPreset) => { setPreset(p); setNonce(n => n + 1); };

  useHotkeys({
    r: () => toggle('routes'),
    h: () => toggle('science'),
    f: () => toggle('fog'),
    o: () => goTo('overview'),
    t: () => goTo('top'),
    v: () => goTo('horizon'),
  });

  const span = Math.max(field.spanX, field.spanZ);
  const shadowExtent = Math.max(field.width, field.height) * 0.75 + 4;
  const pathCells = useMemo(() => new Set(paths.flatMap(p => p.points.map(([x, y]) => `${x},${y}`))), [paths]);
  const targetCells = useMemo(() => new Set(objectives.map(o => `${o.target_x},${o.target_y}`)), [objectives]);

  const onHoverCell = (cell: [number, number] | null, x: number, y: number) => setHover(h => (h?.rover ? h : { cell, rover: null, x, y }));
  const onHoverRover = (r: Rover, e: ThreeEvent<PointerEvent>) => setHover({ cell: [r.x, r.y], rover: r, x: e.nativeEvent.clientX, y: e.nativeEvent.clientY });

  const hc = hover?.cell ? grid.cells[hover.cell[1]]?.[hover.cell[0]] : null;
  const roverAtCell = hover?.cell ? rovers.find(r => r.x === hover.cell![0] && r.y === hover.cell![1]) : undefined;
  const shownRover = hover?.rover ?? roverAtCell;

  return (
    <div className="scene" onMouseLeave={() => setHover(null)}>
      <Canvas
        shadows="soft"
        dpr={[1, 2]}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ fov: 42, near: 0.1, far: 3000 }}
        onPointerMissed={() => setHover(null)}
      >
        <Sky isNight={environment.is_night} shadowExtent={shadowExtent} fogNear={span * 0.55} fogFar={span * 1.6} />
        <CameraRig field={field} preset={preset} nonce={nonce} />
        <Terrain field={field} grid={grid} isNight={environment.is_night} shapeKey={shapeKey}
          onHoverCell={onHoverCell} onLeave={() => setHover(h => (h?.rover ? h : null))} />
        {layers.science && <ScienceOverlay field={field} grid={grid} />}
        {layers.fog && <FogOfWar field={field} grid={grid} />}
        {layers.plumes && <Geysers field={field} grid={grid} />}
        <Samples field={field} grid={grid} />
        <Objectives field={field} grid={grid} objectives={objectives} />
        {layers.routes && <Routes field={field} plans={paths} rovers={rovers} colors={roverColors} />}
        <RoverMarkers field={field} rovers={rovers} colors={roverColors} onHover={onHoverRover} onLeave={() => setHover(null)} />
        <CellCursor field={field} cell={hover?.cell ?? null} />
      </Canvas>

      <div className="scene-hud tl" role="toolbar" aria-label="Scene layers">
        <button className="chip" aria-pressed={layers.routes} onClick={() => toggle('routes')} title="Planned routes and tracks (R)"><Route size={13} /> Routes</button>
        <button className="chip" aria-pressed={layers.science} style={tone('warn')} onClick={() => toggle('science')} title="Science heatmap (H)"><Sparkles size={13} /> Science</button>
        <button className="chip" aria-pressed={layers.fog} style={tone('info')} onClick={() => toggle('fog')} title="Fog of war (F)"><CloudFog size={13} /> Fog of war</button>
        <button className="chip" aria-pressed={layers.plumes} style={tone('violet')} onClick={() => toggle('plumes')} title="Geyser plumes"><Flame size={13} /> Plumes</button>
      </div>

      <div className="scene-hud tr" role="toolbar" aria-label="Camera">
        <button className="chip" aria-pressed={preset === 'overview'} onClick={() => goTo('overview')} title="Overview (O)"><Mountain size={13} /> Overview</button>
        <button className="chip" aria-pressed={preset === 'top'} onClick={() => goTo('top')} title="Top-down (T)"><Scan size={13} /> Top</button>
        <button className="chip" aria-pressed={preset === 'horizon'} onClick={() => goTo('horizon')} title="Horizon view (V)"><Eye size={13} /> Horizon</button>
        <button className="chip" onClick={() => goTo(preset)} title="Reset camera" aria-label="Reset camera"><RotateCcw size={13} /></button>
      </div>

      <div className="scene-hud bl">
        <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: environment.is_night ? 'var(--c-info)' : 'var(--c-warn)', fontWeight: 600 }}>
          {environment.is_night ? <Moon size={13} /> : <Sun size={13} />}{environment.is_night ? 'Night · Saturnshine' : 'Day · low sun'}
        </span>
        <span className="mono muted" style={{ fontSize: 11 }}>tick {environment.sim_tick}</span>
        <span className="mono muted" style={{ fontSize: 11 }}>{environment.temperature_k.toFixed(0)} K</span>
      </div>

      <div className="scene-hint">
        <MousePointer2 size={12} /> drag to orbit · right-drag to pan · scroll to zoom · <Kbd>O</Kbd><Kbd>T</Kbd><Kbd>V</Kbd> views
      </div>

      {hover && hover.cell && hc && (
        <div className="hovercard" style={{ left: hover.x + 16, top: hover.y + 16 }}>
          <CellDetails
            x={hover.cell[0]} y={hover.cell[1]}
            terrain={hc.terrain} revealed={hc.revealed} elevation={hc.elevation ?? 0}
            geyserActive={hc.geyser_active} science={hc.science_value ?? 0} sample={hc.has_sample}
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
