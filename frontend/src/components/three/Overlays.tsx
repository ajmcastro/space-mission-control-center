import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import type { Line2 } from 'three-stdlib';
import type { Grid, Objective, Rover } from '@/types';
import { scienceOverlayColor } from '@/theme/terrain';
import { buildSurface, drapePath, type TerrainField } from './heightfield';

// ─── Science heatmap ──────────────────────────────────────────────────────────

/** Science value draped over revealed terrain as a smoothly filtered colour texture. */
export function ScienceOverlay({ field, grid }: { field: TerrainField; grid: Grid }) {
  const W = grid.width, H = grid.height;
  const geo = useMemo(() => buildSurface(field, -W / 2, W / 2, -H / 2, H / 2, 0.05, 3), [field, W, H]);
  useEffect(() => () => geo.dispose(), [geo]);

  const key = grid.cells.map(r => r.map(c => `${c.revealed ? 1 : 0}${c.science_value.toFixed(1)}`).join(',')).join(';');
  const texture = useMemo(() => {
    const data = new Uint8Array(W * H * 4);
    grid.cells.forEach((row, y) => row.forEach((c, x) => {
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
  }, [key, W, H]);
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

export function Routes({ field, plans, rovers, colors }: {
  field: TerrainField;
  plans: { key: string; color: string; points: [number, number][] }[];
  rovers: Rover[];
  colors: Record<string, string>;
}) {
  const planned = useMemo(
    () => plans.filter(p => p.points.length > 1).map(p => ({ ...p, pts: drapePath(field, p.points, 0.14) })),
    [plans, field],
  );
  const tracks = useMemo(
    () => rovers.filter(r => r.path_history.length > 1).map(r => ({ id: r.id, pts: drapePath(field, r.path_history, 0.07) })),
    [rovers, field],
  );
  return (
    <group>
      {tracks.map(t => <Line key={`t-${t.id}`} points={t.pts} color={colors[t.id] ?? '#ffffff'} lineWidth={4} transparent opacity={0.4} depthWrite={false} />)}
      {planned.map(p => <AnimatedRoute key={`p-${p.key}`} points={p.pts} color={p.color} />)}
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
      <mesh material={material} position={[0, 2.6, 0]} raycast={() => null}>
        <cylinderGeometry args={[0.07, 0.26, 5.2, 16, 1, true]} />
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
      o.position.set(p.x + 0.18, p.y + 0.18, p.z - 0.12);
      o.rotation.set(0.3, i * 1.7, 0.2);
      o.scale.set(0.16, 0.3, 0.16);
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

// ─── Rovers (interim markers; Stage 3 replaces them with full rover models) ─────

function RoverMarker({ rover, field, color, onHover, onLeave }: {
  rover: Rover; field: TerrainField; color: string;
  onHover: (r: Rover, e: ThreeEvent<PointerEvent>) => void; onLeave: () => void;
}) {
  const group = useRef<THREE.Group>(null);
  const target = useMemo(() => field.cellToWorld(rover.x, rover.y), [field, rover.x, rover.y]);
  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    // Glide between telemetry updates instead of teleporting.
    g.position.lerp(target, Math.min(1, dt * 3));
    g.position.y = field.heightAt(g.position.x, g.position.z);
  });
  return (
    <group ref={group} position={target} onPointerMove={e => { e.stopPropagation(); onHover(rover, e); }} onPointerOut={onLeave}>
      <mesh position={[0, 0.32, 0]} castShadow>
        <boxGeometry args={[0.62, 0.26, 0.82]} />
        <meshStandardMaterial color="#d9dde2" roughness={0.45} metalness={0.55} />
      </mesh>
      <mesh position={[0, 0.47, 0.05]} castShadow>
        <boxGeometry args={[0.7, 0.03, 0.6]} />
        <meshStandardMaterial color="#1d2a4a" roughness={0.3} metalness={0.7} />
      </mesh>
      <mesh position={[0.18, 0.75, -0.3]} castShadow>
        <cylinderGeometry args={[0.03, 0.03, 0.5, 8]} />
        <meshStandardMaterial color="#c9ccd1" metalness={0.6} roughness={0.4} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.06, 0]} raycast={() => null}>
        <ringGeometry args={[0.6, 0.72, 48]} />
        <meshBasicMaterial color={color} transparent opacity={0.85} toneMapped={false} depthWrite={false} />
      </mesh>
    </group>
  );
}

export function RoverMarkers({ field, rovers, colors, onHover, onLeave }: {
  field: TerrainField; rovers: Rover[]; colors: Record<string, string>;
  onHover: (r: Rover, e: ThreeEvent<PointerEvent>) => void; onLeave: () => void;
}) {
  return (
    <group>
      {rovers.map(r => <RoverMarker key={r.id} rover={r} field={field} color={colors[r.id] ?? '#5cc8ff'} onHover={onHover} onLeave={onLeave} />)}
    </group>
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
