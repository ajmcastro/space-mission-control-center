import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import type { InstrumentKind, InstrumentStatus, Rover } from '@/types';
import type { TerrainField } from './heightfield';
import { SATURN_DIR } from './Sky';
import { useQuality } from './quality';

/**
 * Procedural six-wheel rocker-bogie rover, ~0.75 cells long. Built from primitives
 * (no external assets) and animated from telemetry: it drives between cells, steers,
 * pitches and rolls with the terrain, spins its wheels, deploys its arm while
 * sampling, aims its high-gain antenna at Saturn while the uplink window is open,
 * and shows its state on a mast beacon. It also shows the V5 operations state (V6 stage 4):
 * a rest phase between sols (mast down, antenna stowed, lights off, RTG glow), status lights
 * on its three science instruments, and a spark burst on the part that raised a sensor fault.
 *
 * Local frame: +Z forward, +Y up, +X to the rover's left.
 */

export interface RoverHandle {
  root: THREE.Group;
  mastHead: THREE.Object3D;
}

const WHEEL_R = 0.09;
const WHEEL_W = 0.07;
const TRACK = 0.31;                    // half distance between left and right wheels
const AXLES = [0.27, 0, -0.27];        // front, middle, rear wheel z
const DRIVE_SPEED = 1.5;               // cells per second while catching up to telemetry

const STATE_LAMP: Record<string, string> = {
  idle: '#3ddc97', moving: '#6aa6ff', sampling: '#f5b544', charging: '#a78bfa',
  stuck: '#ff6161', comm_lost: '#fb923c', error: '#ff6161', safe_mode: '#22d3ee',
};

const INSTRUMENT_LIGHT: Record<InstrumentStatus, string> = { nominal: '#3ddc97', degraded: '#f5b544', offline: '#ff6161' };

/** Last sensor fault to animate: a new `id` replays the spark burst on that instrument. */
export interface RoverFault { id: string; instrument: InstrumentKind }

const SPARK_COUNT = 14;
const SPARK_LIFE = 0.9;

/** A short burst of sparks at its parent's origin, replayed whenever `trigger` changes. */
function Sparks({ trigger }: { trigger: string | null }) {
  const points = useRef<THREE.Points>(null);
  const start = useRef(-10);
  const pending = useRef(false);
  const dirs = useMemo(() => Array.from({ length: SPARK_COUNT }, () =>
    new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8 + 0.2, Math.random() - 0.5).normalize()), []);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SPARK_COUNT * 3), 3));
    return g;
  }, []);
  const mat = useMemo(() => new THREE.PointsMaterial({
    color: '#ffd27a', size: 0.035, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  }), []);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  useEffect(() => { if (trigger) pending.current = true; }, [trigger]);
  useFrame(({ clock }) => {
    const p = points.current;
    if (!p) return;
    if (pending.current) { start.current = clock.elapsedTime; pending.current = false; }
    const age = clock.elapsedTime - start.current;
    p.visible = age >= 0 && age < SPARK_LIFE;
    if (!p.visible) return;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const r = 0.05 + age * 0.4;
    dirs.forEach((d, i) => pos.setXYZ(i, d.x * r, d.y * r - age * age * 0.25, d.z * r));
    pos.needsUpdate = true;
    mat.opacity = 1 - age / SPARK_LIFE;
  });
  return <points ref={points} geometry={geo} material={mat} visible={false} raycast={() => null} />;
}

/** A small status light whose colour, and pulse, follow an instrument's status. */
function StatusLight({ material, position }: { material: THREE.MeshStandardMaterial; position: [number, number, number] }) {
  return (
    <mesh position={position} material={material} raycast={() => null}>
      <sphereGeometry args={[0.011, 10, 8]} />
    </mesh>
  );
}

// Shared materials: one set for every rover keeps draw-state changes low.
const M = {
  body:  new THREE.MeshStandardMaterial({ color: '#e8e5de', roughness: 0.5, metalness: 0.15 }),
  foil:  new THREE.MeshStandardMaterial({ color: '#c9a04a', roughness: 0.32, metalness: 0.9 }),
  dark:  new THREE.MeshStandardMaterial({ color: '#2a2e35', roughness: 0.45, metalness: 0.7 }),
  alu:   new THREE.MeshStandardMaterial({ color: '#b9bfc8', roughness: 0.35, metalness: 0.85 }),
  tire:  new THREE.MeshStandardMaterial({ color: '#6b7078', roughness: 0.55, metalness: 0.6 }),
  lens:  new THREE.MeshStandardMaterial({ color: '#0b1220', roughness: 0.05, metalness: 0.2, emissive: '#3b6ea8', emissiveIntensity: 0.6 }),
  rtg:   new THREE.MeshStandardMaterial({ color: '#4a4e56', roughness: 0.55, metalness: 0.6, emissive: '#3a1c0a', emissiveIntensity: 0.25 }),
  dish:  new THREE.MeshStandardMaterial({ color: '#f1efe9', roughness: 0.4, metalness: 0.2, side: THREE.DoubleSide }),
};

/** A box spanning two points, used for suspension beams and arm links. */
function Beam({ from, to, thickness = 0.028, material = M.alu }: {
  from: [number, number, number]; to: [number, number, number]; thickness?: number; material?: THREE.Material;
}) {
  const { position, quaternion, length } = useMemo(() => {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
    const dir = b.clone().sub(a);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.clone().normalize());
    return { position: a.add(b).multiplyScalar(0.5), quaternion: q, length: dir.length() };
  }, [from, to]);
  return (
    <mesh position={position} quaternion={quaternion} material={material} castShadow>
      <boxGeometry args={[thickness, thickness, length]} />
    </mesh>
  );
}

const grouserGeo = new THREE.BoxGeometry(WHEEL_W * 1.02, 0.012, 0.02);
const wheelGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, WHEEL_W, 24);
const hubGeo = new THREE.CylinderGeometry(WHEEL_R * 0.45, WHEEL_R * 0.45, WHEEL_W * 1.08, 12);

function Wheel({ position, spin }: { position: [number, number, number]; spin: React.MutableRefObject<THREE.Group[]> }) {
  return (
    <group position={position} ref={g => { if (g && !spin.current.includes(g)) spin.current.push(g); }}>
      <mesh geometry={wheelGeo} material={M.tire} rotation-z={Math.PI / 2} castShadow />
      <mesh geometry={hubGeo} material={M.dark} rotation-z={Math.PI / 2} />
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i / 12) * Math.PI * 2;
        return <mesh key={i} geometry={grouserGeo} material={M.dark} position={[0, Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R]} rotation-x={-a} />;
      })}
    </group>
  );
}

function Suspension({ side, spin }: { side: 1 | -1; spin: React.MutableRefObject<THREE.Group[]> }) {
  const x = TRACK * side;
  const pivot: [number, number, number] = [0.25 * side, 0.27, 0.03];
  const bogie: [number, number, number] = [x, 0.19, -0.135];
  return (
    <group>
      {AXLES.map(z => <Wheel key={z} position={[x, WHEEL_R, z]} spin={spin} />)}
      <Beam from={pivot} to={[x, 0.2, AXLES[0]]} />
      <Beam from={[x, 0.2, AXLES[0]]} to={[x, WHEEL_R, AXLES[0]]} thickness={0.022} />
      <Beam from={pivot} to={bogie} />
      <Beam from={bogie} to={[x, 0.16, AXLES[1]]} />
      <Beam from={bogie} to={[x, 0.16, AXLES[2]]} />
      <Beam from={[x, 0.16, AXLES[1]]} to={[x, WHEEL_R, AXLES[1]]} thickness={0.022} />
      <Beam from={[x, 0.16, AXLES[2]]} to={[x, WHEEL_R, AXLES[2]]} thickness={0.022} />
      <mesh position={pivot} rotation-z={Math.PI / 2} material={M.dark}>
        <cylinderGeometry args={[0.035, 0.035, 0.05, 12]} />
      </mesh>
    </group>
  );
}

export function Rover3D({
  rover, field, accent, commOpen, selected, onSelect, onHover, onLeave, register, lastFault = null,
}: {
  rover: Rover;
  lastFault?: RoverFault | null;
  field: TerrainField;
  accent: string;
  commOpen: boolean;
  selected: boolean;
  onSelect: (r: Rover) => void;
  onHover: (r: Rover, e: ThreeEvent<PointerEvent>) => void;
  onLeave: () => void;
  register: (id: string, handle: RoverHandle | null) => void;
}) {
  const q = useQuality();
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const hga = useRef<THREE.Group>(null);
  const shoulder = useRef<THREE.Group>(null);
  const elbow = useRef<THREE.Group>(null);
  const lamp = useRef<THREE.MeshStandardMaterial>(null);
  const beacon = useRef<THREE.Mesh>(null);
  const selRing = useRef<THREE.Mesh>(null);
  const headlight = useRef<THREE.SpotLight>(null);
  const wheels = useRef<THREE.Group[]>([]);
  const rtgGlow = useRef<THREE.Mesh>(null);

  // Per-rover instrument lights (colours differ per rover, so these cannot be shared).
  const lights = useMemo(() => ({
    camera: new THREE.MeshStandardMaterial({ toneMapped: false }),
    drill: new THREE.MeshStandardMaterial({ toneMapped: false }),
    spectrometer: new THREE.MeshStandardMaterial({ toneMapped: false }),
  }), []);
  const glowMat = useMemo(() => new THREE.MeshBasicMaterial({
    color: '#a78bfa', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  }), []);
  useEffect(() => () => { Object.values(lights).forEach(m => m.dispose()); glowMat.dispose(); }, [lights, glowMat]);
  const status = useMemo(() => Object.fromEntries((rover.instruments ?? []).map(i => [i.kind, i.status])) as Partial<Record<InstrumentKind, InstrumentStatus>>,
    [rover.instruments]);
  const sparkFor = (kind: InstrumentKind) => (lastFault?.instrument === kind ? lastFault.id : null);

  const sim = useRef({ pos: field.cellToWorld(rover.x, rover.y), heading: 0, pitch: 0, roll: 0, travelled: 0, arm: 0, init: false });
  const target = useMemo(() => field.cellToWorld(rover.x, rover.y), [field, rover.x, rover.y]);
  const accentMat = useMemo(() => new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 0.45, roughness: 0.4 }), [accent]);
  useEffect(() => () => accentMat.dispose(), [accentMat]);

  useEffect(() => {
    if (root.current && head.current) register(rover.id, { root: root.current, mastHead: head.current });
    return () => register(rover.id, null);
  }, [rover.id, register]);

  // Face the first planned direction on spawn rather than a fixed default.
  useEffect(() => {
    const h = rover.path_history;
    if (!sim.current.init && h.length > 1) {
      const [ax, ay] = h[h.length - 2], [bx, by] = h[h.length - 1];
      sim.current.heading = Math.atan2(bx - ax, by - ay);
    }
    sim.current.init = true;
  }, [rover.path_history]);

  const lightTarget = useMemo(() => new THREE.Object3D(), []);
  const tmpDir = useMemo(() => new THREE.Vector3(), []);
  const aim = useMemo(() => new THREE.Vector3(), []);

  useFrame(({ clock }, dt) => {
    const s = sim.current, g = root.current;
    if (!g || !body.current) return;
    const t = clock.elapsedTime;
    dt = Math.min(dt, 0.1);

    // Drive towards the latest telemetry position.
    tmpDir.set(target.x - s.pos.x, 0, target.z - s.pos.z);
    const dist = tmpDir.length();
    if (dist > 4) { s.pos.copy(target); }
    else if (dist > 0.002) {
      // Catch up faster when far behind (e.g. during fast replay).
      const step = Math.min(dist, Math.max(DRIVE_SPEED, dist * 3) * dt);
      tmpDir.multiplyScalar(step / dist);
      s.pos.add(tmpDir);
      s.travelled += step;
      const want = Math.atan2(target.x - s.pos.x + tmpDir.x, target.z - s.pos.z + tmpDir.z);
      let diff = want - s.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      s.heading += diff * Math.min(1, dt * 7);
    }

    // Settle on the terrain: pitch and roll from the wheel contact heights.
    const sinH = Math.sin(s.heading), cosH = Math.cos(s.heading);
    const fx = sinH * 0.27, fz = cosH * 0.27, lx = cosH * TRACK, lz = -sinH * TRACK;
    const hF = field.heightAt(s.pos.x + fx, s.pos.z + fz), hB = field.heightAt(s.pos.x - fx, s.pos.z - fz);
    const hL = field.heightAt(s.pos.x + lx, s.pos.z + lz), hR = field.heightAt(s.pos.x - lx, s.pos.z - lz);
    const k = Math.min(1, dt * 6);
    s.pitch += (-Math.atan2(hF - hB, 0.54) - s.pitch) * k;
    s.roll += (Math.atan2(hL - hR, TRACK * 2) - s.roll) * k;
    const stuck = rover.state === 'stuck';
    g.position.set(s.pos.x, (hF + hB + hL + hR) / 4 - 0.01, s.pos.z);
    g.rotation.set(s.pitch, s.heading, s.roll + (stuck ? Math.sin(t * 40) * 0.01 : 0), 'YXZ');

    // Wheels roll with distance travelled (and spin in place when stuck).
    const spin = s.travelled / WHEEL_R + (stuck ? t * 6 : 0);
    for (const w of wheels.current) w.rotation.x = spin;

    // Arm deploys while sampling.
    s.arm += ((rover.state === 'sampling' ? 1 : 0) - s.arm) * Math.min(1, dt * 2.5);
    if (shoulder.current) shoulder.current.rotation.x = THREE.MathUtils.lerp(-1.75, 0.55, s.arm);
    if (elbow.current) elbow.current.rotation.x = THREE.MathUtils.lerp(2.75, 0.95, s.arm);

    // Mast camera scans while idle, looks ahead while driving, and tips down to rest between sols.
    const resting = rover.state === 'charging';
    if (head.current) {
      const scan = rover.state === 'idle' ? Math.sin(t * 0.4 + rover.x) * 0.8 : 0;
      head.current.rotation.y += (scan - head.current.rotation.y) * Math.min(1, dt * 2);
      head.current.rotation.x += ((resting ? 0.75 : 0) - head.current.rotation.x) * Math.min(1, dt * 1.5);
    }

    // RTG glow pulses slowly while the rover recharges in its rest phase.
    if (rtgGlow.current) {
      const target = resting ? 0.22 + Math.sin(t * 1.6) * 0.1 : 0;
      glowMat.opacity += (target - glowMat.opacity) * Math.min(1, dt * 3);
      rtgGlow.current.visible = glowMat.opacity > 0.01;
    }

    // Instrument status lights: steady when nominal, pulsing when degraded, a dim blink when offline.
    (['camera', 'drill', 'spectrometer'] as InstrumentKind[]).forEach((kind, i) => {
      const st = status[kind] ?? 'nominal';
      const m = lights[kind];
      m.color.set(INSTRUMENT_LIGHT[st]);
      m.emissive.set(INSTRUMENT_LIGHT[st]);
      m.emissiveIntensity = st === 'nominal' ? 1.2
        : st === 'degraded' ? 0.6 + (Math.sin(t * 3 + i) * 0.5 + 0.5) * 1.6
        : (Math.sin(t * 1.2 + i) > 0.6 ? 1.4 : 0.15);
    });

    // High-gain antenna: track Saturn (relay) during the uplink window, stow otherwise (and while resting).
    if (hga.current) {
      if (commOpen && !resting && rover.state !== 'comm_lost') {
        hga.current.getWorldPosition(aim);
        aim.addScaledVector(SATURN_DIR, 50);
        hga.current.lookAt(aim);
      } else {
        hga.current.rotation.x += (-Math.PI / 2 - hga.current.rotation.x) * Math.min(1, dt * 2);
        hga.current.rotation.y *= 1 - Math.min(1, dt * 2);
        hga.current.rotation.z *= 1 - Math.min(1, dt * 2);
      }
    }

    // Status beacon.
    const blink = rover.state === 'safe_mode' || rover.state === 'stuck' || rover.state === 'error';
    if (lamp.current) {
      lamp.current.color.set(STATE_LAMP[rover.state] ?? '#ffffff');
      lamp.current.emissive.set(STATE_LAMP[rover.state] ?? '#ffffff');
      lamp.current.emissiveIntensity = blink ? (Math.sin(t * 6) > 0 ? 3 : 0.3) : 1.6;
    }
    if (beacon.current) {
      beacon.current.visible = rover.state === 'safe_mode';
      const p = (t * 0.8) % 1;
      beacon.current.scale.setScalar(0.5 + p * 1.6);
      (beacon.current.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.7;
    }
    if (selRing.current) {
      selRing.current.visible = selected;
      selRing.current.rotation.z = t * 0.6;
    }
    if (headlight.current) headlight.current.intensity = rover.state === 'safe_mode' || resting ? 0 : 6;
  });

  return (
    <group
      ref={root}
      onClick={e => { e.stopPropagation(); onSelect(rover); }}
      onPointerMove={e => { e.stopPropagation(); onHover(rover, e); }}
      onPointerOut={onLeave}
    >
      <group ref={body}>
        <Suspension side={1} spin={wheels} />
        <Suspension side={-1} spin={wheels} />

        {/* Warm electronics box with foil and accent stripes */}
        <mesh position={[0, 0.31, 0]} material={M.body} castShadow receiveShadow>
          <boxGeometry args={[0.44, 0.14, 0.56]} />
        </mesh>
        <mesh position={[0, 0.235, 0]} material={M.foil} castShadow>
          <boxGeometry args={[0.4, 0.02, 0.5]} />
        </mesh>
        <mesh position={[0.222, 0.31, 0]} material={accentMat}>
          <boxGeometry args={[0.006, 0.03, 0.5]} />
        </mesh>
        <mesh position={[-0.222, 0.31, 0]} material={accentMat}>
          <boxGeometry args={[0.006, 0.03, 0.5]} />
        </mesh>
        <mesh position={[0, 0.388, 0.01]} material={M.dark} castShadow receiveShadow>
          <boxGeometry args={[0.47, 0.016, 0.6]} />
        </mesh>
        {/* Hazard cameras */}
        {[-0.08, 0.08].map(x => (
          <mesh key={x} position={[x, 0.29, 0.285]} rotation-x={Math.PI / 2} material={M.lens}>
            <cylinderGeometry args={[0.014, 0.014, 0.02, 10]} />
          </mesh>
        ))}

        {/* Radioisotope power source at the rear */}
        <group position={[0, 0.38, -0.33]} rotation-x={-0.95}>
          <mesh material={M.rtg} castShadow>
            <cylinderGeometry args={[0.055, 0.055, 0.24, 16]} />
          </mesh>
          <mesh ref={rtgGlow} material={glowMat} visible={false} raycast={() => null}>
            <sphereGeometry args={[0.1, 16, 12]} />
          </mesh>
          {Array.from({ length: 8 }, (_, i) => (
            <mesh key={i} rotation-y={(i / 8) * Math.PI * 2} material={M.dark} castShadow>
              <boxGeometry args={[0.15, 0.2, 0.006]} />
            </mesh>
          ))}
        </group>

        {/* Remote-sensing mast and camera head */}
        <mesh position={[0.13, 0.57, 0.2]} material={M.alu} castShadow>
          <cylinderGeometry args={[0.017, 0.022, 0.36, 10]} />
        </mesh>
        <group ref={head} position={[0.13, 0.77, 0.2]}>
          <mesh material={M.body} castShadow>
            <boxGeometry args={[0.15, 0.06, 0.07]} />
          </mesh>
          {[-0.04, 0.04].map(x => (
            <mesh key={x} position={[x, 0, 0.04]} rotation-x={Math.PI / 2} material={M.lens}>
              <cylinderGeometry args={[0.016, 0.016, 0.02, 12]} />
            </mesh>
          ))}
          <mesh position={[0, 0.048, -0.01]}>
            <sphereGeometry args={[0.014, 12, 8]} />
            <meshStandardMaterial ref={lamp} toneMapped={false} />
          </mesh>
          <StatusLight material={lights.camera} position={[0.064, 0.02, 0.03]} />
          <group position={[0, 0, 0.05]}><Sparks trigger={sparkFor('camera')} /></group>
        </group>

        {/* Spectrometer housing on the deck, with its status light */}
        <mesh position={[-0.15, 0.42, 0.18]} material={M.dark} castShadow>
          <boxGeometry args={[0.09, 0.045, 0.08]} />
        </mesh>
        <mesh position={[-0.15, 0.43, 0.222]} rotation-x={Math.PI / 2} material={M.lens}>
          <cylinderGeometry args={[0.012, 0.012, 0.01, 10]} />
        </mesh>
        <StatusLight material={lights.spectrometer} position={[-0.12, 0.45, 0.18]} />
        <group position={[-0.15, 0.45, 0.2]}><Sparks trigger={sparkFor('spectrometer')} /></group>

        {/* Low-gain antenna */}
        <mesh position={[-0.18, 0.5, 0.18]} material={M.alu}>
          <cylinderGeometry args={[0.006, 0.006, 0.22, 6]} />
        </mesh>

        {/* High-gain antenna on a two-axis gimbal */}
        <mesh position={[-0.13, 0.43, -0.12]} material={M.dark}>
          <cylinderGeometry args={[0.018, 0.024, 0.08, 10]} />
        </mesh>
        <group ref={hga} position={[-0.13, 0.49, -0.12]} rotation-x={-Math.PI / 2}>
          <mesh rotation-x={-Math.PI / 2} position={[0, 0, -0.01]} material={M.dish} castShadow>
            <sphereGeometry args={[0.14, 24, 8, 0, Math.PI * 2, 0, 0.62]} />
          </mesh>
          <mesh position={[0, 0, 0.05]} rotation-x={Math.PI / 2} material={M.alu}>
            <cylinderGeometry args={[0.005, 0.005, 0.1, 6]} />
          </mesh>
        </group>

        {/* Robotic arm: shoulder → upper arm → elbow → forearm → turret */}
        <group ref={shoulder} position={[-0.05, 0.27, 0.3]}>
          <mesh position={[0, 0, 0.1]} material={M.alu} castShadow>
            <boxGeometry args={[0.03, 0.03, 0.2]} />
          </mesh>
          <group ref={elbow} position={[0, 0, 0.2]}>
            <mesh position={[0, 0, 0.09]} material={M.alu} castShadow>
              <boxGeometry args={[0.026, 0.026, 0.18]} />
            </mesh>
            <group position={[0, 0, 0.19]}>
              <mesh material={M.dark} castShadow>
                <cylinderGeometry args={[0.035, 0.035, 0.05, 12]} />
              </mesh>
              <mesh position={[0, -0.045, 0]} material={M.alu}>
                <coneGeometry args={[0.012, 0.05, 8]} />
              </mesh>
              <StatusLight material={lights.drill} position={[0.036, 0.012, 0]} />
              <group position={[0, -0.07, 0]}><Sparks trigger={sparkFor('drill')} /></group>
            </group>
          </group>
        </group>

        {q.roverLights && (
          <>
            <primitive object={lightTarget} position={[0, -0.4, 2.5]} />
            <spotLight ref={headlight} target={lightTarget} position={[0, 0.34, 0.3]} angle={0.55} penumbra={0.6} distance={6} decay={1.5} color="#e6f0ff" />
          </>
        )}
      </group>

      {/* Safe-mode beacon and selection ring sit on the ground plane */}
      <mesh ref={beacon} rotation-x={-Math.PI / 2} position={[0, 0.05, 0]} raycast={() => null}>
        <ringGeometry args={[0.5, 0.56, 48]} />
        <meshBasicMaterial color="#22d3ee" transparent depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={selRing} rotation-x={-Math.PI / 2} position={[0, 0.04, 0]} raycast={() => null}>
        <ringGeometry args={[0.52, 0.55, 48, 1]} />
        <meshBasicMaterial color={accent} transparent opacity={0.7} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}
