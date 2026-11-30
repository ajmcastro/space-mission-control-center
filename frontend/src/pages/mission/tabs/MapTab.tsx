import { useEffect, useState } from 'react';
import { Moon, Sun, Thermometer, Gauge, Eye, Sparkles, Type, Construction, Eraser, Compass } from 'lucide-react';
import { GridMap, type MapPath } from '@/components/GridMap';
import { Button, Checkbox, Skeleton, Stat } from '@/components/ui/primitives';
import type { Environment, ExplorationMap, HazardMap, Rover } from '@/types';
import { decodeExploration } from '@/theme/terrain';
import { KPI_HELP } from '@/lib/metrics';

interface Props {
  env: Environment | undefined;
  rovers: Rover[];
  paths: MapPath[];
  allWaypoints: [number, number][];
  targetCells: [number, number][];
  roverColors: Record<string, string>;
  scienceOverlay: boolean;
  setScienceOverlay: (v: boolean) => void;
  hazards: HazardMap | undefined;
  hazardOverlay: boolean;
  setHazardOverlay: (v: boolean) => void;
  exploration: ExplorationMap | undefined;
  explorationOverlay: boolean;
  setExplorationOverlay: (v: boolean) => void;
  onClearHazards: () => void;
  clearingHazards: boolean;
  terrainLabels: boolean;
  setTerrainLabels: (v: boolean) => void;
}

export function MapTab(p: Props) {
  const { env } = p;
  // Clearing discards what the fleet has learned, so it takes a second click to confirm.
  const [confirmClear, setConfirmClear] = useState(false);
  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClear]);
  if (!env) return <div style={{ padding: 16 }}><Skeleton height={420} /></div>;
  const revealed = env.grid.cells.flat().filter(c => c.revealed).length;
  const total = env.grid.width * env.grid.height;
  const hazardCells = p.hazards?.cells.filter(c => c.marks > 0).length ?? 0;
  const marks = p.hazards?.marks.length ?? 0;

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
        <Stat label="Science coverage" tone={p.exploration?.science_coverage_pct != null ? 'violet' : undefined} value={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title={KPI_HELP.scienceCoverage}>
            <Compass size={13} className="muted" />{p.exploration?.science_coverage_pct != null ? `${p.exploration.science_coverage_pct.toFixed(0)}%` : '—'}
          </span>
        } />
        <Stat label="Known hazards" tone={hazardCells ? 'danger' : undefined} value={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title={`${marks} anomal${marks === 1 ? 'y' : 'ies'} recorded on the shared hazard map`}>
            <Construction size={13} className={hazardCells ? undefined : 'muted'} />{hazardCells} cell{hazardCells === 1 ? '' : 's'}
          </span>
        } />
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 16, alignItems: 'center' }}>
          <Checkbox label={<><Type size={12} /> Terrain labels</>} checked={p.terrainLabels} onChange={p.setTerrainLabels} />
          <Checkbox label={<><Sparkles size={12} /> Science overlay</>} checked={p.scienceOverlay} onChange={p.setScienceOverlay} tone="warn" />
          <Checkbox label={<><Construction size={12} /> Hazard overlay</>} checked={p.hazardOverlay} onChange={p.setHazardOverlay} tone="danger" />
          <Checkbox label={<><Compass size={12} /> Exploration</>} checked={p.explorationOverlay} onChange={p.setExplorationOverlay} tone="violet" />
          {marks > 0 && (
            <Button size="sm" variant={confirmClear ? 'secondary' : 'ghost'} tone={confirmClear ? 'danger' : undefined} icon={Eraser}
              disabled={p.clearingHazards}
              onClick={() => { if (confirmClear) { setConfirmClear(false); p.onClearHazards(); } else setConfirmClear(true); }}>
              {confirmClear ? 'Confirm clear' : 'Clear hazards'}
            </Button>
          )}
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
          hazards={p.hazards?.cells}
          showHazardOverlay={p.hazardOverlay}
          exploration={p.exploration ? decodeExploration(p.exploration.levels) : undefined}
          showExplorationOverlay={p.explorationOverlay}
          showTerrainLabels={p.terrainLabels}
          maxCellSize={40}
        />
      </div>
    </div>
  );
}
