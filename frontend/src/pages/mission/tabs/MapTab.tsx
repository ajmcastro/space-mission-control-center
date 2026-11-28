import { Moon, Sun, Thermometer, Gauge, Eye, Sparkles, Type } from 'lucide-react';
import { GridMap, type MapPath } from '@/components/GridMap';
import { Checkbox, Skeleton, Stat } from '@/components/ui/primitives';
import type { Environment, Rover } from '@/types';

interface Props {
  env: Environment | undefined;
  rovers: Rover[];
  paths: MapPath[];
  allWaypoints: [number, number][];
  targetCells: [number, number][];
  roverColors: Record<string, string>;
  scienceOverlay: boolean;
  setScienceOverlay: (v: boolean) => void;
  terrainLabels: boolean;
  setTerrainLabels: (v: boolean) => void;
}

export function MapTab(p: Props) {
  const { env } = p;
  if (!env) return <div style={{ padding: 16 }}><Skeleton height={420} /></div>;
  const revealed = env.grid.cells.flat().filter(c => c.revealed).length;
  const total = env.grid.width * env.grid.height;

  return (
    <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 22, flexWrap: 'wrap' }}>
        <Stat label="Sim tick" value={env.sim_tick} />
        <Stat label="Local time" tone={env.is_night ? 'info' : 'warn'} value={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            {env.is_night ? <Moon size={13} /> : <Sun size={13} />}{env.is_night ? 'Night' : 'Day'}
          </span>
        } />
        <Stat label="Surface temp" value={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Thermometer size={13} className="muted" />{env.temperature_k.toFixed(0)} K</span>} />
        <Stat label="Pressure" value={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Gauge size={13} className="muted" />{env.pressure_pa.toExponential(1)} Pa</span>} />
        <Stat label="Charted" value={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Eye size={13} className="muted" />{Math.round((revealed / total) * 100)}%</span>} />
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 16 }}>
          <Checkbox label={<><Type size={12} /> Terrain labels</>} checked={p.terrainLabels} onChange={p.setTerrainLabels} />
          <Checkbox label={<><Sparkles size={12} /> Science overlay</>} checked={p.scienceOverlay} onChange={p.setScienceOverlay} tone="warn" />
        </div>
      </div>
      <div className="map-surface">
        <GridMap
          environment={env}
          rovers={p.rovers}
          paths={p.paths}
          highlightPath={p.allWaypoints}
          targetCells={p.targetCells}
          roverColors={p.roverColors}
          showScienceOverlay={p.scienceOverlay}
          showTerrainLabels={p.terrainLabels}
          maxCellSize={40}
        />
      </div>
    </div>
  );
}
