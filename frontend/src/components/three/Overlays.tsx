import { useEffect, useMemo, useRef } from 'react';
import { useKeyed } from '@/hooks/useKeyed';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import type { Line2 } from 'three-stdlib';
import type { Grid, HazardCell, Objective, Rover } from '@/types';
import { explorationColor, hazardOverlayColor, scienceOverlayColor } from '@/theme/terrain';
import { buildSurface, drapePath, type TerrainField } from './heightfield';

// ─── Science heatmap ──────────────────────────────────────────────────────────

/** Science value draped over revealed terrain as a smoothly filtered colour texture. */
export function ScienceOverlay({ field, grid }: { field: TerrainField; grid: Grid }) {
  const W = grid.width, H = grid.height;
  const geo = useMemo(() => buildSurface(field, -W / 2, W / 2, -H / 2, H / 2, 0.05, 3), [field, W, H]);
  useEffect(() => () => geo.dispose(), [geo]);

  const scored = useKeyed(grid.cells, grid.cells.map(r => r.map(c => `${c.revealed ? 1 : 0}${c.science_value.toFixed(1)}`).join(',')).join(';'));
  const texture = useMemo(() => {
    const data = new Uint8Array(W * H * 4);
    scored.forEach((row, y) => row.forEach((c, x) => {
      const i = (y * W + x) * 4;
      if (!c.revealed || c.science_value <= 0) return;
      const m = scienceOverlayColor(c.science_value).match(/[\d.]+/g)!.map(Number);
      data.set([m[0], m[1], m[2], Math.round(Math.min(1, m[3] * 1.25) * 255)], i);
    }));
    const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [scored, W, H]);
  useEffect(() => () => texture.dispose(), [texture]);

  // Planar UVs over the operating area.
  useMemo(() => {
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + W / 2) / W, (pos.getZ(i) + H / 2) / H);
    uv.needsUpdate = true;
  }, [geo, W, H]);

  return (
    <mesh geometry={geo} renderOrder={1} raycast={() => null}>
      <meshBasicMaterial map={texture} transparent depthWrite={false} polygonOffset polygonOffsetFactor={-2} toneMapped={false} />
    </mesh>
  );
}

// ─── Exploration map (V7) ─────────────────────────────────────────────────────

/** How far each cell has been characterised (charted → traversed → sampled → analysed), draped
 * over the terrain with hard cell edges so the levels read as a map. */
export function ExplorationOverlay({ field, grid, levels }: { field: TerrainField; grid: Grid; levels: number[][] }) {
  const W = grid.width, H = grid.height;
  const geo = useMemo(() => {
    const g = buildSurface(field, -W / 2, W / 2, -H / 2, H / 2, 0.055, 3);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + W / 2) / W, (pos.getZ(i) + H / 2) / H);
    uv.needsUpdate = true;
    return g;
  }, [field, W, H]);
  useEffect(() => () => geo.dispose(), [geo]);

  // `levels` is memoised by the caller per API response, so it only changes when the map does.
  const texture = useMemo(() => {
    const data = new Uint8Array(W * H * 4);
    levels.forEach((row, y) => row.forEach((level, x) => {
      if (level <= 0) return;
      const m = explorationColor(level).match(/[\d.]+/g)!.map(Number);
      data.set([m[0], m[1], m[2], Math.round(Math.min(1, m[3] * 1.2) * 255)], (y * W + x) * 4);
    }));
    const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
    t.magFilter = THREE.NearestFilter;
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [levels, W, H]);
  useEffect(() => () => texture.dispose(), [texture]);

  return (
    <mesh geometry={geo} renderOrder={1} raycast={() => null}>
      <meshBasicMaterial map={texture} transparent depthWrite={false} polygonOffset polygonOffsetFactor={-2} toneMapped={false} />
    </mesh>
  );
}

// ─── Shared hazard map ───────────────────────────────────────────────────────

/** Hazard penalty draped over the terrain, with a warning pylon where an anomaly actually happened. */
export function HazardOverlay({ field, grid, cells }: { field: TerrainField; grid: Grid; cells: HazardCell[] }) {
  const W = grid.width, H = grid.height;
  const geo = useMemo(() => {
    const g = buildSurface(field, -W / 2, W / 2, -H / 2, H / 2, 0.06, 3);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + W / 2) / W, (pos.getZ(i) + H / 2) / H);
    uv.needsUpdate = true;
    return g;
  }, [field, W, H]);
  useEffect(() => () => geo.dispose(), [geo]);

  const marks = useKeyed(cells, cells.map(c => `${c.x},${c.y},${c.penalty},${c.marks}`).join(';'));
  const texture = useMemo(() => {
    const data = new Uint8Array(W * H * 4);
    for (const c of marks) {
      if (c.x < 0 || c.y < 0 || c.x >= W || c.y >= H) continue;
      const m = hazardOverlayColor(c.penalty).match(/[\d.]+/g)!.map(Number);
      data.set([m[0], m[1], m[2], Math.round(Math.min(1, m[3] * 1.3) * 255)], (c.y * W + c.x) * 4);
    }
    const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [marks, W, H]);
  useEffect(() => () => texture.dispose(), [texture]);

  const marked = useMemo(() => marks.filter(c => c.marks > 0), [marks]);
  const pylons = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const m = pylons.current;
    if (!m) return;
    const o = new THREE.Object3D();
    marked.forEach((c, i) => {
      const p = field.cellToWorld(c.x, c.y);
      o.position.set(p.x - 0.3, p.y + 0.17, p.z - 0.3);
      o.rotation.set(0, 0, 0);
      o.scale.set(0.09, 0.34, 0.09);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.count = marked.length;
    m.instanceMatrix.needsUpdate = true;
  }, [marked, field]);
  useFrame(({ clock }) => {
    const mat = pylons.current?.material as THREE.MeshStandardMaterial | undefined;
    if (mat) mat.emissiveIntensity = 0.7 + Math.sin(clock.elapsedTime * 3.2) * 0.45;
  });

  return (
    <group>
      <mesh geometry={geo} renderOrder={1} raycast={() => null}>
        <meshBasicMaterial map={texture} transparent depthWrite={false} polygonOffset polygonOffsetFactor={-2} toneMapped={false} />
      </mesh>
      {marked.length > 0 && (
        <instancedMesh ref={pylons} args={[undefined, undefined, Math.max(1, marked.length)]} castShadow raycast={() => null}>
          <coneGeometry args={[1, 1, 12]} />
          <meshStandardMaterial color="#ff6b3d" emissive="#ff3b1f" emissiveIntensity={1} roughness={0.5} />
        </instancedMesh>
      )}
    </group>
  );
}

// ─── Routes and tracks ───────────────────────────────────────────────────────

function AnimatedRoute({ points, color }: { points: THREE.Vector3[]; color: string }) {
  const ref = useRef<Line2>(null);
  useFrame((_, dt) => {
    const m = ref.current?.material as unknown as { dashOffset: number } | undefined;
    if (m) m.dashOffset -= dt * 0.9;
  });
  return (
    <>
      <Line points={points} color="#000000" lineWidth={5} transparent opacity={0.18} depthWrite={false} />
      <Line ref={ref} points={points} color={color} lineWidth={2.6} dashed dashSize={0.45} gapSize={0.28} toneMapped={false} />
    </>
  );
}

export function Routes({ field, plans }: {
  field: TerrainField;
  plans: { key: string; color: string; points: [number, number][] }[];
}) {
  const planned = useMemo(
    () => plans.filter(p => p.points.length > 1).map(p => ({ ...p, pts: drapePath(field, p.points, 0.14) })),
    [plans, field],
  );
  return <group>{planned.map(p => <AnimatedRoute key={`p-${p.key}`} points={p.pts} color={p.color} />)}</group>;
}

// ─── Wheel tracks ────────────────────────────────────────────────────────────

const TRACK_OFFSET = 0.31;
const TRACK_WIDTH = 0.075;
const trackMaterial = new THREE.MeshBasicMaterial({
  color: '#1e2833', transparent: true, opacity: 0.42, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -3,
});

/** Twin wheel ruts pressed into the frost along each rover's traversed path. */
function trackGeometry(field: TerrainField, cells: [number, number][]): THREE.BufferGeometry | null {
  const pts = drapePath(field, cells, 0, 0.12);
  if (pts.length < 2) return null;
  const pos: number[] = [];
  const idx: number[] = [];
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const tx = b.x - a.x, tz = b.z - a.z;
      const len = Math.hypot(tx, tz) || 1;
      const lx = tz / len, lz = -tx / len;
      for (const e of [-TRACK_WIDTH / 2, TRACK_WIDTH / 2]) {
        const o = TRACK_OFFSET * side + e;
        const x = pts[i].x + lx * o, z = pts[i].z + lz * o;
        pos.push(x, field.heightAt(x, z) + 0.025, z);
      }
      if (i > 0) {
        const v = base + i * 2;
        idx.push(v - 2, v - 1, v, v - 1, v + 1, v);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export function WheelTracks({ field, rovers }: { field: TerrainField; rovers: Rover[] }) {
  // Tracks only grow, so the path lengths say when a rut needs extending.
  const tracked = useKeyed(rovers, rovers.map(r => `${r.id}:${r.path_history.length}`).join('|'));
  const geos = useMemo(
    () => tracked.map(r => ({ id: r.id, geo: trackGeometry(field, r.path_history) })).filter(t => t.geo),
    [tracked, field],
  );
  useEffect(() => () => geos.forEach(t => t.geo!.dispose()), [geos]);
  return (
    <group>
      {geos.map(t => <mesh key={t.id} geometry={t.geo!} material={trackMaterial} renderOrder={1} raycast={() => null} />)}
    </group>
  );
}

// ─── Objectives ──────────────────────────────────────────────────────────────

const beaconVertex = /* glsl */ `
  varying float vY;
  void main() { vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const beaconFragment = /* glsl */ `
  uniform vec3 uColor; uniform float uTime; uniform float uOpacity;
  varying float vY;
  void main() {
    float band = 0.75 + 0.25 * sin(vY * 30.0 - uTime * 3.0);
    gl_FragColor = vec4(uColor, pow(1.0 - vY, 1.6) * uOpacity * band);
  }
`;

function Beacon({ position, color, index, done, uncharted }: {
  position: THREE.Vector3; color: string; index: number; done: boolean; uncharted: boolean;
}) {
  const ring = useRef<THREE.Mesh>(null);
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: beaconVertex,
    fragmentShader: beaconFragment,
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 }, uOpacity: { value: done ? 0.25 : uncharted ? 0.45 : 0.75 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }), [color, done, uncharted]);
  useEffect(() => () => material.dispose(), [material]);

  useFrame(({ clock }) => {
    material.uniforms.uTime.value = clock.elapsedTime + index;
    if (ring.current) {
      const t = (clock.elapsedTime * 0.6 + index * 0.27) % 1;
      ring.current.scale.setScalar(0.4 + t * 0.9);
      (ring.current.material as THREE.MeshBasicMaterial).opacity = (1 - t) * (done ? 0.25 : 0.8);
    }
  });

  return (
    <group position={position}>
      {/* The beam starts above rover height so a rover parked on the objective stays visible. */}
      <mesh material={material} position={[0, 3.5, 0]} raycast={() => null}>
        <cylinderGeometry args={[0.05, 0.16, 5, 16, 1, true]} />
      </mesh>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.12, 0]} raycast={() => null}>
        <ringGeometry args={[0.42, 0.5, 48]} />
        <meshBasicMaterial color={color} transparent depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.1, 0]} raycast={() => null}>
        <ringGeometry args={[0.28, 0.33, 4, 1, Math.PI / 4]} />
        <meshBasicMaterial color={color} transparent opacity={done ? 0.35 : 0.95} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function Objectives({ field, grid, objectives }: { field: TerrainField; grid: Grid; objectives: Objective[] }) {
  return (
    <group>
      {objectives.map((o, i) => {
        const p = field.cellToWorld(o.target_x, o.target_y);
        const uncharted = !grid.cells[o.target_y]?.[o.target_x]?.revealed;
        return <Beacon key={o.id} position={p} index={i} done={o.completed} uncharted={uncharted} color={o.completed ? '#3ddc97' : '#f5b544'} />;
      })}
    </group>
  );
}

// ─── Samples ─────────────────────────────────────────────────────────────────

/** Collectable samples as small instanced ice-mineral crystals. */
export function Samples({ field, grid }: { field: TerrainField; grid: Grid }) {
  const cells = useMemo(() => {
    const out: [number, number][] = [];
    grid.cells.forEach((row, y) => row.forEach((c, x) => { if (c.has_sample && c.revealed) out.push([x, y]); }));
    return out;
  }, [grid]);
  const ref = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    cells.forEach(([x, y], i) => {
      const p = field.cellToWorld(x, y);
      o.position.set(p.x + 0.22, p.y + 0.09, p.z - 0.18);
      o.rotation.set(0.3, i * 1.7, 0.2);
      o.scale.set(0.07, 0.13, 0.07);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.count = cells.length;
    m.instanceMatrix.needsUpdate = true;
  }, [cells, field]);

  useFrame(({ clock }) => {
    const m = ref.current?.material as THREE.MeshStandardMaterial | undefined;
    if (m) m.emissiveIntensity = 0.9 + Math.sin(clock.elapsedTime * 2.4) * 0.35;
  });

  if (cells.length === 0) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, Math.max(1, cells.length)]} castShadow raycast={() => null}>
      <octahedronGeometry args={[1, 0]} />
      <meshStandardMaterial color="#f5c46a" emissive="#f5a524" emissiveIntensity={1} roughness={0.25} metalness={0.1} />
    </instancedMesh>
  );
}

// ─── Hover cursor ────────────────────────────────────────────────────────────

export function CellCursor({ field, cell }: { field: TerrainField; cell: [number, number] | null }) {
  const pts = useMemo(() => {
    if (!cell) return null;
    const [x, y] = cell;
    const x0 = x - field.width / 2, z0 = y - field.height / 2;
    const corners: [number, number][] = [[x0, z0], [x0 + 1, z0], [x0 + 1, z0 + 1], [x0, z0 + 1], [x0, z0]];
    const out: THREE.Vector3[] = [];
    for (let i = 1; i < corners.length; i++) {
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        const px = corners[i - 1][0] + (corners[i][0] - corners[i - 1][0]) * t;
        const pz = corners[i - 1][1] + (corners[i][1] - corners[i - 1][1]) * t;
        out.push(new THREE.Vector3(px, field.heightAt(px, pz) + 0.08, pz));
      }
    }
    return out;
  }, [cell, field]);
  if (!pts) return null;
  return <Line points={pts} color="#7cd4ff" lineWidth={2} toneMapped={false} depthTest={false} renderOrder={10} />;
}

// ─── Live onboard decisions (V6 stage 4) ─────────────────────────────────────

/** An opportunistic detour or a hazard reroute, drawn for a few seconds after it happens. */
export interface DecisionMark {
  id: string;
  kind: 'detour' | 'reroute';
  from: [number, number];
  target?: [number, number];        // detour target
  rejoin?: [number, number];        // where a detour rejoins the route
  end?: [number, number];           // where a reroute rejoins the plan
  avoided?: [number, number][];     // cells a reroute steered around
  fade: number;                     // 0 = just happened, 1 = gone
}

const DETOUR_COLOR = '#a78bfa';
const REROUTE_COLOR = '#fb923c';

function PulseRing({ position, color, opacity }: { position: THREE.Vector3; color: string; opacity: number }) {
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!ring.current) return;
    const p = (clock.elapsedTime * 0.9) % 1;
    ring.current.scale.setScalar(0.5 + p * 0.9);
    (ring.current.material as THREE.MeshBasicMaterial).opacity = (1 - p) * opacity;
  });
  return (
    <mesh ref={ring} position={[position.x, position.y + 0.1, position.z]} rotation-x={-Math.PI / 2} raycast={() => null}>
      <ringGeometry args={[0.36, 0.44, 40]} />
      <meshBasicMaterial color={color} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function CrossMark({ position, opacity }: { position: THREE.Vector3; opacity: number }) {
  return (
    <group position={[position.x, position.y + 0.12, position.z]} raycast={() => null}>
      {[Math.PI / 4, -Math.PI / 4].map(r => (
        <mesh key={r} rotation-y={r} raycast={() => null}>
          <boxGeometry args={[0.6, 0.03, 0.07]} />
          <meshBasicMaterial color={REROUTE_COLOR} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/** Detours as a violet out-and-back line with a pulsing target; reroutes as an orange line with the avoided cells crossed out. */
export function DecisionMarks({ field, marks }: { field: TerrainField; marks: DecisionMark[] }) {
  return (
    <group>
      {marks.map(m => {
        const opacity = Math.max(0, 1 - m.fade);
        if (opacity <= 0) return null;
        if (m.kind === 'detour' && m.target) {
          const pts = drapePath(field, [m.from, m.target, m.rejoin ?? m.target], 0.18);
          return (
            <group key={m.id}>
              <Line points={pts} color={DETOUR_COLOR} lineWidth={2.4} dashed dashSize={0.25} gapSize={0.15} transparent opacity={opacity} toneMapped={false} />
              <PulseRing position={field.cellToWorld(m.target[0], m.target[1])} color={DETOUR_COLOR} opacity={opacity} />
            </group>
          );
        }
        if (m.kind === 'reroute' && m.end) {
          const pts = drapePath(field, [m.from, m.end], 0.18);
          return (
            <group key={m.id}>
              <Line points={pts} color={REROUTE_COLOR} lineWidth={2.4} dashed dashSize={0.25} gapSize={0.15} transparent opacity={opacity} toneMapped={false} />
              {(m.avoided ?? []).map(([x, y]) => <CrossMark key={`${x},${y}`} position={field.cellToWorld(x, y)} opacity={opacity} />)}
            </group>
          );
        }
        return null;
      })}
    </group>
  );
}

// ─── What-if branches (V6 stage 4) ───────────────────────────────────────────

/** The original mission's rover tracks, drawn translucent over a what-if branch for comparison. */
export function GhostTracks({ field, tracks }: { field: TerrainField; tracks: { key: string; color: string; cells: [number, number][] }[] }) {
  const lines = useMemo(
    () => tracks.filter(t => t.cells.length > 1).map(t => ({ ...t, pts: drapePath(field, t.cells, 0.1) })),
    [tracks, field],
  );
  return (
    <group>
      {lines.map(l => (
        <Line key={l.key} points={l.pts} color={l.color} lineWidth={3.4} transparent opacity={0.78} depthWrite={false} toneMapped={false} />
      ))}
    </group>
  );
}
