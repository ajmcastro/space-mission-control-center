import React, { Suspense } from 'react';
import { Box } from 'lucide-react';
import { EmptyState, Skeleton } from '@/components/ui/primitives';
import type { Environment, Rover } from '@/types';

const TerrainCanvas = React.lazy(() =>
  import('@/components/TerrainCanvas').then(m => ({ default: m.TerrainCanvas })),
);

export function ThreeDTab({ env, rovers, allWaypoints, targetCells }: {
  env: Environment | undefined;
  rovers: Rover[];
  allWaypoints: [number, number][];
  targetCells: [number, number][];
}) {
  if (!env) return <div style={{ padding: 16 }}><Skeleton height="100%" /></div>;
  return (
    <div style={{ height: '100%', minHeight: 520, position: 'relative' }}>
      <Suspense fallback={<EmptyState icon={Box} title="Loading 3D renderer…" />}>
        <TerrainCanvas environment={env} rovers={rovers} highlightPath={allWaypoints} targetCells={targetCells} />
      </Suspense>
    </div>
  );
}
