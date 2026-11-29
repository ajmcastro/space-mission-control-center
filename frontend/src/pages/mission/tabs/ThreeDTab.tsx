import React, { Suspense } from 'react';
import { Box } from 'lucide-react';
import { EmptyState, Skeleton } from '@/components/ui/primitives';
import type { MapPath } from '@/components/GridMap';
import type { Anomaly, Environment, Objective, Rover } from '@/types';

const SCENE_ROVER_COLORS = ['#5cc8ff', '#3ddc97', '#fb923c', '#f472b6'];

const TerrainCanvas = React.lazy(() =>
  import('@/components/TerrainCanvas').then(m => ({ default: m.TerrainCanvas })),
);

export function ThreeDTab({ missionId, env, rovers, paths, objectives, anomalies, onResolveAnomaly, branchOf = null }: {
  missionId: string;
  env: Environment | undefined;
  rovers: Rover[];
  paths: MapPath[];
  objectives: Objective[];
  anomalies: Anomaly[];
  onResolveAnomaly: (id: string) => void;
  branchOf?: string | null;
}) {
  // The scene is always lit like space, so routes use the bright palette in either UI theme.
  const sceneColors = Object.fromEntries(rovers.map((r, i) => [r.id, SCENE_ROVER_COLORS[i % 4]]));
  const scenePaths = paths.map(p => ({ ...p, color: sceneColors[p.key] ?? p.color }));
  if (!env) return <div style={{ padding: 16 }}><Skeleton height="100%" /></div>;
  return (
    <div style={{ height: '100%', minHeight: 520, position: 'relative' }}>
      <Suspense fallback={<EmptyState icon={Box} title="Loading 3D renderer…" />}>
        <TerrainCanvas missionId={missionId} environment={env} rovers={rovers} paths={scenePaths} objectives={objectives}
          roverColors={sceneColors} anomalies={anomalies} onResolveAnomaly={onResolveAnomaly} branchOf={branchOf} />
      </Suspense>
    </div>
  );
}
