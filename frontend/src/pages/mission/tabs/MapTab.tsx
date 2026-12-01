import { useEffect, useState } from 'react';
import { Moon, Sun, Thermometer, Gauge, Eye, Sparkles, Type, Construction, Eraser, Compass, PencilRuler, TriangleAlert, ArrowRight, Flame } from 'lucide-react';
import { TerrainEditor } from '@/components/TerrainEditor';
import { useEditEnvironment } from '@/hooks/useMissions';
import { addEdit, mustStayPassable, previewEnvironment, type BrushId } from '@/lib/terrainEdit';
import { toast } from '@/store/uiStore';
import { GridMap, type MapPath } from '@/components/GridMap';
import { Button, Checkbox, Skeleton, Stat } from '@/components/ui/primitives';
import type { CellEdit, Environment, ExplorationMap, HazardMap, Rover } from '@/types';
import { decodeExploration } from '@/theme/terrain';
import { KPI_HELP } from '@/lib/metrics';
import { formatEta, nextEruption, windCompass, windStrength } from '@/lib/physics';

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
  missionId: string;
  /** Why the terrain cannot be edited (finished mission), or null. */
  editLocked: string | null;
  /** Rovers are executing plans right now. */
  driving: boolean;
  editing: boolean;
  setEditing: (v: boolean) => void;
}

export function MapTab(p: Props) {
  const { env } = p;
  const [brush, setBrush] = useState<BrushId>('crevasse');
  const [pending, setPending] = useState<CellEdit[]>([]);
  const editMut = useEditEnvironment(p.missionId);
  const { editing, setEditing } = p;
  useEffect(() => { if (!editing) setPending([]); }, [editing]);
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setEditing(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, setEditing]);

  const paint = (x: number, y: number) => {
    if (brush === 'crevasse') {
      const why = mustStayPassable(x, y, p.rovers, p.targetCells);
      if (why) {
        toast({ tone: 'warn', icon: TriangleAlert, title: `(${x}, ${y}) must stay passable`, body: `It is ${why}.` });
        return;
      }
    }
    setPending(prev => addEdit(prev, x, y, brush));
  };
  const apply = () => editMut.mutate(pending, {
    onSuccess: r => {
      setPending([]);
      toast({
        tone: 'ok', icon: PencilRuler, title: `${r.applied} cell${r.applied === 1 ? '' : 's'} edited`,
        body: r.live && r.blocking.length ? 'Rovers whose route crosses a new crevasse or active vent will replan.' : 'New plans use the edited terrain.',
      });
    },
    onError: (e: unknown) => toast({
      tone: 'danger', icon: TriangleAlert, title: 'Edit refused',
      body: (e as { response?: { data?: { detail?: string } } }).response?.data?.detail ?? 'Check the backend connection.',
    }),
  });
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
  const wind = env.wind;
  const upcoming = nextEruption(env);
  const falloutCells = env.grid.cells.flat().filter(c => c.revealed && c.fallout > 0).length;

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
        {wind && (
          <Stat label="Wind" tone={falloutCells ? 'info' : undefined} value={
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              title={`Blowing toward ${wind.direction_deg.toFixed(0)}° (0° = east, 90° = down the map) at ${wind.speed.toFixed(2)}; ${falloutCells} charted cell${falloutCells === 1 ? '' : 's'} under plume fallout`}>
              <ArrowRight size={13} className="muted" style={{ transform: `rotate(${wind.direction_deg}deg)`, transition: 'transform 600ms ease' }} />
              {windCompass(wind.direction_deg)} · {windStrength(wind.speed)}
            </span>
          } />
        )}
        {upcoming && (
          <Stat label="Next eruption" tone={upcoming.ticks_until <= 3 ? 'danger' : 'violet'} value={
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              title={`Vent (${upcoming.x}, ${upcoming.y}) is at ${Math.round(upcoming.pressure * 100)}% pressure; it erupts at tick ${upcoming.next_change_tick} (the terrain clock runs while rovers drive). Planners route around vents due to erupt when a rover would pass.`}>
              <Flame size={13} className="muted" />({upcoming.x},{upcoming.y}) in {p.driving
                ? `~${formatEta(upcoming.eta_seconds)}`
                : `${upcoming.ticks_until} tick${upcoming.ticks_until === 1 ? '' : 's'}`}
            </span>
          } />
        )}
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
          <span title={p.editLocked ?? 'Change terrain cells (⇧T)'}>
            <Button size="sm" variant={p.editing ? 'primary' : 'ghost'} icon={PencilRuler} disabled={!!p.editLocked}
              onClick={() => p.setEditing(!p.editing)}>
              Edit terrain
            </Button>
          </span>
          {marks > 0 && (
            <Button size="sm" variant={confirmClear ? 'secondary' : 'ghost'} tone={confirmClear ? 'danger' : undefined} icon={Eraser}
              disabled={p.clearingHazards}
              onClick={() => { if (confirmClear) { setConfirmClear(false); p.onClearHazards(); } else setConfirmClear(true); }}>
              {confirmClear ? 'Confirm clear' : 'Clear hazards'}
            </Button>
          )}
        </div>
      </div>
      {p.editing && (
        <TerrainEditor brush={brush} setBrush={setBrush} pending={pending}
          onUndo={() => setPending(prev => prev.slice(0, -1))} onDiscard={() => setPending([])}
          onApply={apply} applying={editMut.isPending} live={p.driving} onClose={() => p.setEditing(false)} />
      )}
      <div className="map-surface">
        <GridMap
          environment={p.editing ? previewEnvironment(env, pending) : env}
          editedCells={p.editing ? pending.map(e => [e.x, e.y] as [number, number]) : []}
          onCellClick={p.editing ? paint : undefined}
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
