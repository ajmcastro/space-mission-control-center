import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Map as MapIcon, Box, Radio, LineChart, History, Sparkles, TriangleAlert, Play, Plus, Network, PanelRight, Rocket, FlaskConical, Eraser, Construction, Activity, Compass, PencilRuler,
  type LucideIcon,
} from 'lucide-react';
import {
  useMission, useMissionEnvironment, useMissionPlans, useRovers,
  useStartMission, useSpawnRover, useAutoPlan, useRunPlan, useMultiAgentPlan, missionPlansKey,
} from '@/hooks/useMissions';
import { telemetryApi } from '@/services/api';
import { useTelemetrySocket } from '@/hooks/useTelemetry';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useThemeColors } from '@/hooks/useThemeColors';
import { useMissionStore } from '@/store/missionStore';
import { useUIStore, toast, type Command } from '@/store/uiStore';
import { Count, EmptyState, Kbd, Panel, Skeleton } from '@/components/ui/primitives';
import { TimelinePlayer } from '@/components/TimelinePlayer';
import type { MapPath } from '@/components/GridMap';
import { MissionHeader, MAX_ROVERS } from './MissionHeader';
import { SidePanel } from './SidePanel';
import { useAnomalyActions } from './useAnomalyActions';
import { useMissionNotifications } from './useMissionNotifications';
import { MapTab } from './tabs/MapTab';
import { ThreeDTab } from './tabs/ThreeDTab';
import { TelemetryTab } from './tabs/TelemetryTab';
import { ChartsTab } from './tabs/ChartsTab';
import { ExplainTab } from './tabs/ExplainTab';
import { AnomaliesTab } from './tabs/AnomaliesTab';
import { SamplesTab } from './tabs/SamplesTab';
import { InstrumentsTab } from './tabs/InstrumentsTab';
import { useSamples } from '@/hooks/useSamples';
import { useClearHazards, useHazardMap } from '@/hooks/useHazards';
import { useExploration } from '@/hooks/useMetrics';
import { useCheckpoints } from '@/hooks/useReplay';
import { WhatIfPanel } from '@/components/WhatIfPanel';
import { useContact } from '@/hooks/useContact';
import { simulationApi } from '@/services/api';

type TabId = 'map' | '3d' | 'telemetry' | 'charts' | 'timeline' | 'explain' | 'anomalies' | 'samples' | 'instruments';
const TABS: { id: TabId; label: string; icon: LucideIcon }[] = [
  { id: 'map', label: 'Map', icon: MapIcon },
  { id: '3d', label: '3D', icon: Box },
  { id: 'telemetry', label: 'Telemetry', icon: Radio },
  { id: 'charts', label: 'Charts', icon: LineChart },
  { id: 'timeline', label: 'Timeline', icon: History },
  { id: 'explain', label: 'Explain', icon: Sparkles },
  { id: 'anomalies', label: 'Anomalies', icon: TriangleAlert },
  { id: 'samples', label: 'Samples', icon: FlaskConical },
  { id: 'instruments', label: 'Instruments', icon: Activity },
];

const SIDE_MIN = 300, SIDE_MAX = 560, SIDE_DEFAULT = 360;

function useStoredState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try { const s = localStorage.getItem(key); return s === null ? initial : JSON.parse(s) as T; } catch { return initial; }
  });
  const set = (next: T) => {
    setV(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage unavailable */ }
  };
  return [v, set];
}

/** Keyed by mission id so per-mission UI state (notification baselines, selection) resets on navigation. */
export function MissionView() {
  const { id = '' } = useParams<{ id: string }>();
  return <MissionWorkspace key={id} missionId={id} />;
}

function MissionWorkspace({ missionId }: { missionId: string }) {
  const qc = useQueryClient();
  const colors = useThemeColors();

  const { data: mission, isLoading } = useMission(missionId);
  const { data: env } = useMissionEnvironment(missionId);
  const { data: rovers = [], isSuccess: roversLoaded } = useRovers(missionId);
  const { data: plansByRover = {} } = useMissionPlans(missionId);
  const { data: anomalies = [], isSuccess: anomaliesLoaded } = useQuery({
    queryKey: ['anomalies', missionId],
    queryFn: () => telemetryApi.getAnomalies(missionId),
    refetchInterval: 3000,
  });
  const { data: telemetryEvents = [] } = useQuery({
    queryKey: ['telemetry', missionId],
    queryFn: () => telemetryApi.getEvents(missionId, 2000),
    refetchInterval: 2000,
    enabled: !!missionId,
  });
  const { data: samples = [] } = useSamples(missionId);
  const { data: hazardMap } = useHazardMap(missionId);
  const clearHazards = useClearHazards(missionId);
  const { data: checkpoints = [] } = useCheckpoints(missionId);
  // `?checkpoint=<id>` (e.g. "Branch from here" in the 3D replay) preselects a checkpoint on the Timeline.
  const [checkpointId, setCheckpointId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('checkpoint'));
  const [cursorTime, setCursorTime] = useState<string | null>(null);
  const telemetryBuffer = useMissionStore(s => s.telemetryBuffer);
  useTelemetrySocket(missionId);
  const { data: contacts } = useContact(missionId);
  useMissionNotifications(mission, rovers, anomalies, roversLoaded && anomaliesLoaded, hazardMap, contacts);

  const startMission = useStartMission();
  const spawnRover = useSpawnRover();
  const autoPlan = useAutoPlan();
  const runPlan = useRunPlan();
  const multiAgentPlan = useMultiAgentPlan();
  const { resolve, dismissAll } = useAnomalyActions(missionId);

  const [params, setParams] = useSearchParams();
  const [storedTab, setStoredTab] = useStoredState<TabId>('mc-mission-tab', 'map');
  const urlTab = params.get('tab') as TabId | null;
  const tab: TabId = urlTab && TABS.some(t => t.id === urlTab) ? urlTab : storedTab;
  // The active tab lives in the URL (?tab=3d) so views are linkable; the last choice is remembered.
  const setTab = (t: TabId) => {
    setStoredTab(t);
    setParams(prev => { const n = new URLSearchParams(prev); n.set('tab', t); return n; }, { replace: true });
  };
  const [sideOpen, setSideOpen] = useStoredState('mc-side-open', true);
  const [sideWidth, setSideWidth] = useStoredState('mc-side-width', SIDE_DEFAULT);
  const [scienceOverlay, setScienceOverlay] = useState(false);
  const [hazardOverlay, setHazardOverlay] = useStoredState('mc-hazard-overlay', true);
  const [explorationOverlay, setExplorationOverlay] = useStoredState('mc-exploration-overlay', false);
  const [terrainEditor, setTerrainEditor] = useState(false);
  const { data: simStatus } = useQuery({
    queryKey: ['simulation-status', missionId],
    queryFn: () => simulationApi.status(missionId),
    // The editor and the Map tab's eruption forecast both need to know whether rovers drive.
    enabled: !!missionId && (terrainEditor || tab === 'map'),
    refetchInterval: 2000,
  });
  const { data: exploration } = useExploration(missionId, tab === 'map' || tab === '3d');
  const [terrainLabels, setTerrainLabels] = useStoredState('mc-terrain-labels', false);
  const [optimizeScience, setOptimizeScience] = useState(false);
  const [selectedRoverId, setSelectedRoverId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef<{ x: number; w: number } | null>(null);

  const roverColors = useMemo(
    () => Object.fromEntries(rovers.map((r, i) => [r.id, colors.rovers[i % 4]])),
    [rovers, colors.rovers],
  );
  const paths = useMemo<MapPath[]>(() => rovers
    .filter(r => plansByRover[r.id])
    .map(r => ({ key: r.id, color: roverColors[r.id], points: plansByRover[r.id].waypoints as [number, number][] })),
  [rovers, plansByRover, roverColors]);
  const allWaypoints = useMemo(() => paths.flatMap(p => p.points), [paths]);
  const targetCells = useMemo<[number, number][]>(
    () => (mission?.objectives ?? []).map(o => [o.target_x, o.target_y]),
    [mission?.objectives],
  );
  const pendingAnomalies = anomalies.filter(a => a.resolution === 'pending').length;
  const samplesAwaiting = samples.filter(x => x.state === 'collected').length;
  const samplesHeld = useMemo(() => {
    const m: Record<string, number> = {};
    samples.forEach(x => { if (x.state !== 'archived') m[x.rover_id] = (m[x.rover_id] ?? 0) + 1; });
    return m;
  }, [samples]);
  const instrumentAlerts = rovers.reduce((n, r) => n + r.instruments.filter(i => i.status !== 'nominal').length, 0);

  // ── Actions ──────────────────────────────────────────────────────────────
  const handleStart = () => startMission.mutate(missionId, {
    onSuccess: () => toast({ tone: 'ok', icon: Rocket, title: 'Mission started', body: 'Deploy rovers to begin surface operations.' }),
  });
  const handleSpawn = (name: string) => spawnRover.mutate({ mission_id: missionId, name }, {
    onSuccess: () => toast({ tone: 'info', icon: Plus, title: `${name} deployed`, body: 'Landed at the base site (0, 0).' }),
  });
  const handlePlan = (roverId: string, planner: string) => {
    const r = rovers.find(x => x.id === roverId);
    autoPlan.mutate(
      { mission_id: missionId, rover_id: roverId, start_x: r?.x ?? 0, start_y: r?.y ?? 0, planner },
      { onSuccess: () => qc.invalidateQueries({ queryKey: missionPlansKey(missionId) }) },
    );
  };
  const handleCoordinate = () => multiAgentPlan.mutate(
    { mission_id: missionId, rover_ids: rovers.map(r => r.id), optimize_science: optimizeScience },
    { onSuccess: plans => toast({ tone: 'cyan', icon: Network, title: 'Fleet plan ready', body: `${plans.length} rover routes assigned${optimizeScience ? ' by science return' : ''}.` }) },
  );
  const handleRun = (planId: string) => runPlan.mutate({ mission_id: missionId, plan_id: planId });
  const handleClearHazards = () => clearHazards.mutate(undefined, {
    onSuccess: r => toast({ tone: 'neutral', icon: Eraser, title: 'Hazard map cleared', body: `${r.removed} recorded hazard${r.removed === 1 ? '' : 's'} removed. New plans use terrain cost only until rovers report again.` }),
  });

  // ── Keyboard + command palette ───────────────────────────────────────────
  useHotkeys({
    ...Object.fromEntries(TABS.map((t, i) => [String(i + 1), () => setTab(t.id)])),
    '\\': () => setSideOpen(!sideOpen),
    s: () => setScienceOverlay(v => !v),
    z: () => setHazardOverlay(!hazardOverlay),
    e: () => setExplorationOverlay(!explorationOverlay),
    'shift+t': () => { if (!terrainLocked) { setTab('map'); setTerrainEditor(v => !v); } },
  });

  const registerCommands = useUIStore(s => s.registerCommands);
  const unregisterCommands = useUIStore(s => s.unregisterCommands);
  const canStart = mission?.status === 'draft' || mission?.status === 'planned';
  const terrainLocked = ['completed', 'failed', 'aborted'].includes(mission?.status ?? '');
  const canSpawn = mission?.status === 'active' && rovers.length < MAX_ROVERS;
  useEffect(() => {
    if (!mission) return;
    const cmds: Command[] = [
      ...TABS.map((t, i) => ({ id: `tab-${t.id}`, group: 'Mission view', label: `Show ${t.label}`, icon: t.icon, shortcut: [String(i + 1)], run: () => setTab(t.id) })),
      { id: 'side', group: 'Mission view', label: sideOpen ? 'Hide side panel' : 'Show side panel', icon: PanelRight, shortcut: ['\\'], run: () => setSideOpen(!sideOpen) },
      { id: 'science', group: 'Mission view', label: 'Toggle science overlay', icon: Sparkles, shortcut: ['S'], run: () => { setTab('map'); setScienceOverlay(v => !v); } },
      { id: 'hazards', group: 'Mission view', label: 'Toggle hazard overlay', icon: Construction, shortcut: ['Z'], run: () => { setTab('map'); setHazardOverlay(!hazardOverlay); } },
      { id: 'exploration', group: 'Mission view', label: 'Toggle exploration overlay', icon: Compass, shortcut: ['E'], run: () => { setTab('map'); setExplorationOverlay(!explorationOverlay); } },
      { id: 'terrain-editor', group: 'Mission view', label: 'Edit terrain', icon: PencilRuler, shortcut: ['⇧', 'T'], disabled: terrainLocked, run: () => { setTab('map'); setTerrainEditor(true); } },
      { id: 'hazards-clear', group: 'Mission actions', label: 'Clear shared hazard map', icon: Eraser, disabled: !hazardMap?.marks.length, run: handleClearHazards },
      { id: 'start', group: 'Mission actions', label: 'Start mission', icon: Play, disabled: !canStart, run: handleStart },
      { id: 'spawn', group: 'Mission actions', label: `Deploy rover Enc-Rover-${rovers.length + 1}`, icon: Plus, disabled: !canSpawn, run: () => handleSpawn(`Enc-Rover-${rovers.length + 1}`) },
      { id: 'coord', group: 'Mission actions', label: 'Coordinate all rovers', icon: Network, disabled: mission.status !== 'active' || rovers.length < 2, run: handleCoordinate },
      ...rovers.flatMap(r => {
        const plan = plansByRover[r.id];
        return [
          { id: `plan-${r.id}`, group: 'Rovers', label: `Plan route for ${r.name}`, icon: MapIcon, disabled: mission.status !== 'active', run: () => handlePlan(r.id, 'astar') },
          { id: `run-${r.id}`, group: 'Rovers', label: `Execute plan: ${r.name}`, icon: Play, disabled: !plan || mission.status !== 'active', run: () => plan && handleRun(plan.id) },
        ];
      }),
    ];
    registerCommands('mission', cmds);
    return () => unregisterCommands('mission');
    // Handlers close over the latest rovers/plans via the deps below.
  }, [mission, rovers, plansByRover, sideOpen, canStart, canSpawn, optimizeScience, hazardOverlay, explorationOverlay, hazardMap?.marks.length]);

  // ── Side panel resize ────────────────────────────────────────────────────
  useEffect(() => {
    if (!dragging) return;
    const move = (e: MouseEvent) => {
      if (!dragStart.current) return;
      const w = dragStart.current.w + (dragStart.current.x - e.clientX);
      setSideWidth(Math.max(SIDE_MIN, Math.min(SIDE_MAX, w)));
    };
    const up = () => { setDragging(false); dragStart.current = null; };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    document.body.style.cursor = 'col-resize';
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.style.cursor = ''; };
  }, [dragging]);

  if (isLoading) {
    return <div className="page"><Skeleton height={60} /><Skeleton height={480} style={{ marginTop: 16 }} /></div>;
  }
  if (!mission) {
    return <div className="page"><EmptyState icon={TriangleAlert} title="Mission not found">It may have been deleted.</EmptyState></div>;
  }

  return (
    <div className="workspace">
      <MissionHeader
        mission={mission}
        rovers={rovers}
        onStart={handleStart} starting={startMission.isPending}
        onSpawn={handleSpawn} spawning={spawnRover.isPending}
        onCoordinate={handleCoordinate} coordinating={multiAgentPlan.isPending}
        optimizeScience={optimizeScience} setOptimizeScience={setOptimizeScience}
        sideOpen={sideOpen} toggleSide={() => setSideOpen(!sideOpen)}
      />

      <div className="workspace-body">
        <div className="workspace-main" style={{ paddingRight: sideOpen ? 0 : 16 }}>
          <Panel>
            <div className="tabs" role="tablist">
              {TABS.map((t, i) => (
                <button key={t.id} role="tab" className="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
                  <t.icon size={14} />
                  {t.label}
                  {t.id === 'anomalies' && <Count n={pendingAnomalies} />}
                  {t.id === 'samples' && <Count n={samplesAwaiting} tone="warn" />}
                  {t.id === 'instruments' && <Count n={instrumentAlerts} tone="warn" />}
                  <Kbd>{i + 1}</Kbd>
                </button>
              ))}
            </div>
            <div className="tab-body" style={{ overflow: tab === '3d' || tab === 'samples' || tab === 'instruments' ? 'hidden' : undefined }}>
              {tab === 'map' && (
                <MapTab env={env} rovers={rovers} paths={paths} allWaypoints={allWaypoints} targetCells={targetCells}
                  roverColors={roverColors} scienceOverlay={scienceOverlay} setScienceOverlay={setScienceOverlay}
                  hazards={hazardMap} hazardOverlay={hazardOverlay} setHazardOverlay={setHazardOverlay}
                  exploration={exploration} explorationOverlay={explorationOverlay} setExplorationOverlay={setExplorationOverlay}
                  onClearHazards={handleClearHazards} clearingHazards={clearHazards.isPending}
                  terrainLabels={terrainLabels} setTerrainLabels={setTerrainLabels}
                  missionId={missionId} driving={!!simStatus?.running}
                  editLocked={['completed', 'failed', 'aborted'].includes(mission.status) ? `The mission is ${mission.status}; its terrain is part of the record` : null}
                  editing={terrainEditor} setEditing={setTerrainEditor} />
              )}
              {tab === '3d' && <ThreeDTab missionId={missionId} env={env} rovers={rovers} paths={paths} objectives={mission.objectives} branchOf={mission.branch_of ?? null}
                anomalies={anomalies} onResolveAnomaly={id => resolve.mutate(id)} />}
              {tab === 'telemetry' && <TelemetryTab events={telemetryEvents} rovers={rovers} roverColors={roverColors} />}
              {tab === 'charts' && <ChartsTab rovers={rovers} events={telemetryEvents} buffer={telemetryBuffer} roverColors={roverColors} />}
              {tab === 'timeline' && (
                <div className="timeline-layout">
                  <TimelinePlayer missionId={missionId} rovers={rovers} environment={env ?? null} targetCells={targetCells}
                    checkpoints={checkpoints} selectedCheckpointId={checkpointId}
                    onSelectCheckpoint={setCheckpointId} onCursorTime={setCursorTime} />
                  <WhatIfPanel missionId={missionId} checkpoints={checkpoints} selectedId={checkpointId}
                    onSelect={setCheckpointId} cursorTime={cursorTime} />
                </div>
              )}
              {tab === 'explain' && (
                <ExplainTab rovers={rovers} plansByRover={plansByRover} roverId={selectedRoverId} setRoverId={setSelectedRoverId} />
              )}
              {tab === 'samples' && <SamplesTab missionId={missionId} samples={samples} rovers={rovers} roverColors={roverColors} />}
              {tab === 'instruments' && <InstrumentsTab missionId={missionId} rovers={rovers} roverColors={roverColors} anomalies={anomalies} />}
              {tab === 'anomalies' && (
                <AnomaliesTab anomalies={anomalies} rovers={rovers}
                  onResolve={id => resolve.mutate(id)} onDismissAll={() => dismissAll.mutate()} dismissing={dismissAll.isPending} />
              )}
            </div>
          </Panel>
        </div>

        {sideOpen && (
          <aside className="sidepanel" style={{ width: sideWidth }} aria-label="Mission side panel">
            <div
              className={`resizer${dragging ? ' dragging' : ''}`}
              onMouseDown={e => { dragStart.current = { x: e.clientX, w: sideWidth }; setDragging(true); }}
              onDoubleClick={() => setSideWidth(SIDE_DEFAULT)}
              title="Drag to resize · double-click to reset"
            />
            <SidePanel
              mission={mission}
              rovers={rovers}
              plansByRover={plansByRover}
              samplesHeld={samplesHeld}
              anomalies={anomalies}
              selectedRoverId={selectedRoverId}
              onSelectRover={setSelectedRoverId}
              onPlan={handlePlan}
              onRun={handleRun}
              planPendingFor={autoPlan.isPending ? autoPlan.variables?.rover_id : undefined}
              runPendingFor={runPlan.isPending ? runPlan.variables?.plan_id : undefined}
              onResolve={id => resolve.mutate(id)}
              onDismissAll={() => dismissAll.mutate()}
              dismissing={dismissAll.isPending}
              onShowAnomalies={() => setTab('anomalies')}
            />
          </aside>
        )}
      </div>
    </div>
  );
}
