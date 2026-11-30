import { useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { SatelliteDish } from 'lucide-react';
import type { Anomaly, Rover, UplinkCommand } from '@/types';
import { UplinkEta } from '@/components/UplinkEta';
import { ANOMALY_ICON, SEVERITY_TONE, humanize, resolveActionLabel, tone } from '@/theme/semantic';
import type { TerrainField } from './heightfield';

const SEVERITY_COLOR: Record<string, string> = {
  low: '#3ddc97', medium: '#f5b544', high: '#fb923c', critical: '#ff6161',
};

function AnomalyMarker({ a, field, roverName, onResolve, index }: {
  a: Anomaly; field: TerrainField; roverName?: string; onResolve?: (id: string) => void; index: number;
}) {
  const gem = useRef<THREE.Mesh>(null);
  const [open, setOpen] = useState(false);
  const base = field.cellToWorld(a.x, a.y);
  const color = SEVERITY_COLOR[a.severity] ?? '#f5b544';
  const Icon = ANOMALY_ICON[a.type] ?? ANOMALY_ICON.unknown;

  useFrame(({ clock }) => {
    if (!gem.current) return;
    const t = clock.elapsedTime + index;
    gem.current.position.y = 1.55 + Math.sin(t * 2) * 0.08;
    gem.current.rotation.y = t * 1.4;
  });

  return (
    <group position={base}>
      <mesh ref={gem} raycast={() => null}>
        <octahedronGeometry args={[0.1, 0]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.4} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.75, 0]} raycast={() => null}>
        <cylinderGeometry args={[0.008, 0.008, 1.5, 6]} />
        <meshBasicMaterial color={color} transparent opacity={0.45} toneMapped={false} />
      </mesh>
      <Html position={[0, 2.05, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'auto' }}>
        <div className="anomaly-pin" style={tone(SEVERITY_TONE[a.severity])} data-open={open}>
          <button className="anomaly-pin-head" onClick={() => setOpen(o => !o)} aria-expanded={open}>
            <Icon size={12} /> {humanize(a.type)}
          </button>
          {open && (
            <div className="anomaly-pin-body">
              <div>{a.description}</div>
              <div className="mono faint" style={{ fontSize: 10, marginTop: 3 }}>{roverName ?? a.rover_id.slice(0, 8)} · ({a.x}, {a.y}) · {a.severity}</div>
              {onResolve && (
                <button className="btn btn-sm" style={{ marginTop: 6 }} onClick={() => { onResolve(a.id); setOpen(false); }}>
                  {resolveActionLabel(a.type)}
                </button>
              )}
            </div>
          )}
        </div>
      </Html>
    </group>
  );
}

/** Floating markers over cells with unresolved anomalies; click a label to inspect or resolve. */
export function AnomalyMarkers({ field, anomalies, rovers, onResolve }: {
  field: TerrainField; anomalies: Anomaly[]; rovers: Rover[]; onResolve?: (id: string) => void;
}) {
  // One marker per cell: the most severe pending anomaly there.
  const order = { critical: 0, high: 1, medium: 2, low: 3 } as Record<string, number>;
  const byCell = new Map<string, Anomaly>();
  for (const a of anomalies) {
    if (a.resolution !== 'pending') continue;
    const k = `${a.x},${a.y}`;
    const cur = byCell.get(k);
    if (!cur || order[a.severity] < order[cur.severity]) byCell.set(k, a);
  }
  return (
    <group>
      {[...byCell.values()].map((a, i) => (
        <AnomalyMarker key={a.id} a={a} field={field} index={i} onResolve={onResolve}
          roverName={rovers.find(r => r.id === a.rover_id)?.name} />
      ))}
    </group>
  );
}

/** Ground targets waiting in the uplink queue, drawn as pulsing rings with a label. */
export function QueuedTargets({ field, targets }: {
  field: TerrainField; targets: { id: string; x: number; y: number; roverName: string; color: string; uplink: UplinkCommand }[];
}) {
  return (
    <group>
      {targets.map((t, i) => <QueuedTarget key={t.id} field={field} index={i} {...t} />)}
    </group>
  );
}

function QueuedTarget({ field, x, y, roverName, color, index, uplink }: {
  field: TerrainField; x: number; y: number; roverName: string; color: string; index: number; uplink: UplinkCommand;
}) {
  const ring = useRef<THREE.Mesh>(null);
  const p = field.cellToWorld(x, y);
  useFrame(({ clock }) => {
    if (!ring.current) return;
    const s = (clock.elapsedTime * 0.9 + index * 0.3) % 1;
    ring.current.scale.setScalar(0.6 + s * 0.6);
    (ring.current.material as THREE.MeshBasicMaterial).opacity = 1 - s;
  });
  return (
    <group position={[p.x, p.y, p.z]}>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.1, 0]} raycast={() => null}>
        <ringGeometry args={[0.38, 0.46, 40]} />
        <meshBasicMaterial color={color} transparent depthWrite={false} toneMapped={false} />
      </mesh>
      <Html position={[0, 0.9, 0]} center zIndexRange={[20, 0]}>
        <div className="anomaly-pin" style={{ ['--tone' as string]: 'var(--c-warn)' }}>
          <span className="anomaly-pin-head" style={{ cursor: 'default' }}>
            <SatelliteDish size={12} /> {roverName} · <UplinkEta uplink={uplink} />
          </span>
        </div>
      </Html>
    </group>
  );
}
