import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Wand2, Plus, X, Rocket, ListChecks, Settings2, Crosshair, ArrowUp, ArrowDown } from 'lucide-react';
import { useCreateMission } from '@/hooks/useMissions';
import { Button, Callout, EmptyState, Field, Input, Panel, PanelHeader, Select, Textarea } from '@/components/ui/primitives';
import { OBJECTIVE_ICON, humanize } from '@/theme/semantic';
import type { ObjectiveType } from '@/types';

interface ObjectiveDraft {
  type: ObjectiveType;
  target_x: number;
  target_y: number;
  description: string;
  priority: number;
}

const OBJECTIVE_TYPES: ObjectiveType[] = [
  'reach_waypoint', 'collect_sample', 'survey_area',
  'investigate_anomaly', 'return_to_base',
];

// ─── Auto-generation ─────────────────────────────────────────────────────────

/**
 * Generate a realistic-feeling objective sequence for an Enceladus mission.
 * Spreads waypoints across grid quadrants, mixes science and navigation types,
 * and always closes with return_to_base at the origin.
 */
function generateObjectives(gridW: number, gridH: number, count: number): ObjectiveDraft[] {
  const margin = 2;
  const w = Math.max(gridW - margin * 2, 1);
  const h = Math.max(gridH - margin * 2, 1);

  const anchors = [
    [0.6, 0.3],
    [0.7, 0.7],
    [0.3, 0.6],
    [0.5, 0.15],
    [0.15, 0.35],
    [0.8, 0.45],
  ];

  const typeSequence: ObjectiveType[] = [
    'reach_waypoint',
    'collect_sample',
    'survey_area',
    'investigate_anomaly',
    'collect_sample',
    'reach_waypoint',
  ];

  const descriptions: Record<ObjectiveType, string[]> = {
    reach_waypoint:      ['Navigate to survey staging area', 'Advance to observation point', 'Reach grid sector checkpoint'],
    collect_sample:      ['Collect subsurface ice core sample', 'Retrieve mineral deposit specimen', 'Gather geyser ejecta sample'],
    survey_area:         ['Wide-angle terrain survey', 'Spectroscopic surface analysis', 'Thermal emission mapping'],
    investigate_anomaly: ['Investigate magnetic field anomaly', 'Assess unexpected heat signature', 'Examine surface fracture pattern'],
    return_to_base:      ['Return to landing site for data uplink'],
  };

  const pick = <T,>(arr: T[], seed: number): T => arr[seed % arr.length];

  const nonReturnCount = Math.max(1, count - 1);
  const result: ObjectiveDraft[] = [];

  for (let i = 0; i < nonReturnCount; i++) {
    const [ax, ay] = anchors[i % anchors.length];
    const jitterX = ((i * 7 + 3) % 5) - 2;
    const jitterY = ((i * 11 + 5) % 5) - 2;
    const x = Math.min(gridW - 1, Math.max(0, Math.round(ax * w + margin + jitterX)));
    const y = Math.min(gridH - 1, Math.max(0, Math.round(ay * h + margin + jitterY)));
    const type = typeSequence[i % typeSequence.length];

    result.push({
      type,
      target_x: x,
      target_y: y,
      description: pick(descriptions[type], i),
      priority: i + 1,
    });
  }

  result.push({
    type: 'return_to_base',
    target_x: 0,
    target_y: 0,
    description: descriptions.return_to_base[0],
    priority: result.length + 1,
  });

  return result;
}


// ─── Target preview ──────────────────────────────────────────────────────────

/** Grid preview of the objective layout; clicking a cell sets the manual target. */
function TargetPreview({ width, height, objectives, cursor, onPick }: {
  width: number; height: number; objectives: ObjectiveDraft[]; cursor: [number, number]; onPick: (x: number, y: number) => void;
}) {
  const cell = Math.max(8, Math.min(18, Math.floor(420 / Math.max(width, height))));
  const W = width * cell, H = height * cell;
  const route = objectives.map(o => `${o.target_x * cell + cell / 2},${o.target_y * cell + cell / 2}`);
  return (
    <div className="map-surface" style={{ padding: 12, display: 'flex', justifyContent: 'center' }}>
      <svg width={W} height={H} style={{ display: 'block', cursor: 'crosshair' }}
        onClick={e => {
          const r = e.currentTarget.getBoundingClientRect();
          onPick(Math.min(width - 1, Math.floor((e.clientX - r.left) / cell)), Math.min(height - 1, Math.floor((e.clientY - r.top) / cell)));
        }}>
        <rect width={W} height={H} rx={4} style={{ fill: 'var(--surface-2)' }} />
        {Array.from({ length: width + 1 }, (_, i) => <line key={`x${i}`} x1={i * cell} y1={0} x2={i * cell} y2={H} style={{ stroke: 'var(--border)' }} strokeWidth={0.5} />)}
        {Array.from({ length: height + 1 }, (_, i) => <line key={`y${i}`} x1={0} y1={i * cell} x2={W} y2={i * cell} style={{ stroke: 'var(--border)' }} strokeWidth={0.5} />)}
        <rect x={0} y={0} width={cell} height={cell} style={{ fill: 'color-mix(in srgb, var(--c-ok) 35%, transparent)' }} />
        {route.length > 0 && (
          <polyline points={[`${cell / 2},${cell / 2}`, ...route].join(' ')} fill="none" style={{ stroke: 'var(--accent)' }} strokeWidth={1.5} strokeDasharray="4 3" opacity={0.7} />
        )}
        {objectives.map((o, i) => (
          <g key={i} transform={`translate(${o.target_x * cell + cell / 2},${o.target_y * cell + cell / 2})`}>
            <circle r={cell * 0.55} style={{ fill: 'var(--c-warn)' }} />
            <text y={3.5} textAnchor="middle" fontSize={Math.max(7, cell * 0.55)} fontWeight={700} fill="#1a1205" fontFamily="var(--font-mono)">{i + 1}</text>
          </g>
        ))}
        <rect x={cursor[0] * cell + 0.75} y={cursor[1] * cell + 0.75} width={cell - 1.5} height={cell - 1.5} rx={2} fill="none" style={{ stroke: 'var(--accent)' }} strokeWidth={1.5} />
      </svg>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export function MissionPlanner() {
  const navigate = useNavigate();
  const createMission = useCreateMission();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [gridW, setGridW] = useState(20);
  const [gridH, setGridH] = useState(20);
  const [objectives, setObjectives] = useState<ObjectiveDraft[]>([]);
  const [objType, setObjType] = useState<ObjectiveType>('reach_waypoint');
  const [objX, setObjX] = useState(5);
  const [objY, setObjY] = useState(5);
  const [objDesc, setObjDesc] = useState('');
  const [autoCount, setAutoCount] = useState(4);

  const renumber = (list: ObjectiveDraft[]) => list.map((o, i) => ({ ...o, priority: i + 1 }));
  const clampGrid = (v: number) => Math.max(5, Math.min(50, v || 5));

  const addObjective = () => {
    setObjectives(renumber([...objectives, {
      type: objType,
      target_x: Math.min(gridW - 1, Math.max(0, objX)),
      target_y: Math.min(gridH - 1, Math.max(0, objY)),
      description: objDesc,
      priority: objectives.length + 1,
    }]));
    setObjDesc('');
  };
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= objectives.length) return;
    const next = [...objectives];
    [next[i], next[j]] = [next[j], next[i]];
    setObjectives(renumber(next));
  };

  const handleCreate = async () => {
    if (!name.trim() || objectives.length === 0) return;
    const mission = await createMission.mutateAsync({
      name: name.trim(), description, grid_width: gridW, grid_height: gridH, objectives,
    });
    navigate(`/missions/${mission.id}`);
  };

  const missing = !name.trim() ? 'Give the mission a name.' : objectives.length === 0 ? 'Add at least one objective.' : null;

  return (
    <div className="page" style={{ maxWidth: 1320 }}>
      <div className="page-head">
        <div>
          <div className="eyebrow" style={{ color: 'var(--accent)' }}>New mission</div>
          <h1 style={{ marginTop: 4 }}>Mission planner</h1>
          <p>Define the survey area and objectives. Rovers are deployed after the mission starts.</p>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
          {missing && <span className="muted" style={{ fontSize: 12 }}>{missing}</span>}
          <Button variant="primary" icon={Rocket} onClick={handleCreate} disabled={!!missing || createMission.isPending}>
            {createMission.isPending ? 'Creating…' : `Create mission · ${objectives.length} objective${objectives.length === 1 ? '' : 's'}`}
          </Button>
        </div>
      </div>

      {createMission.isError && (
        <div style={{ marginBottom: 14 }}><Callout tone="danger">Could not create the mission. Check that the backend is running.</Callout></div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 360px) minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Panel>
            <PanelHeader title="Mission" icon={Settings2} />
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Field label="Name" htmlFor="m-name">
                <Input id="m-name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Baghdad Sulcus geyser survey" autoFocus />
              </Field>
              <Field label="Description">
                <Textarea value={description} onChange={e => setDescription(e.target.value)} rows={3} placeholder="Science goals and context" />
              </Field>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Field label="Grid width" hint="5 – 50 cells">
                  <Input type="number" value={gridW} min={5} max={50} onChange={e => setGridW(clampGrid(+e.target.value))} />
                </Field>
                <Field label="Grid height" hint="5 – 50 cells">
                  <Input type="number" value={gridH} min={5} max={50} onChange={e => setGridH(clampGrid(+e.target.value))} />
                </Field>
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Auto-generate" icon={Wand2} />
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                Spreads waypoints, samples and a science survey across the grid, ending with a return to base.
              </p>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <Field label="Objectives">
                  <Input type="number" value={autoCount} min={2} max={8} onChange={e => setAutoCount(Math.max(2, Math.min(8, +e.target.value)))} style={{ width: 90 }} />
                </Field>
                <Button tone="ok" icon={Wand2} onClick={() => setObjectives(generateObjectives(gridW, gridH, autoCount))}>Generate</Button>
              </div>
            </div>
          </Panel>
        </div>

        <Panel>
          <PanelHeader title="Objectives" icon={ListChecks} meta={`${objectives.length} planned`}
            actions={objectives.length > 0 && <Button size="sm" variant="ghost" onClick={() => setObjectives([])}>Clear all</Button>} />
          <div className="panel-body" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 16 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
              <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="eyebrow">Add objective</div>
                <Field label="Type">
                  <Select value={objType} onChange={e => setObjType(e.target.value as ObjectiveType)}>
                    {OBJECTIVE_TYPES.map(t => <option key={t} value={t}>{humanize(t)}</option>)}
                  </Select>
                </Field>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <Field label="Target X"><Input type="number" value={objX} min={0} max={gridW - 1} onChange={e => setObjX(+e.target.value)} /></Field>
                  <Field label="Target Y"><Input type="number" value={objY} min={0} max={gridH - 1} onChange={e => setObjY(+e.target.value)} /></Field>
                </div>
                <Field label="Description" hint={<><Crosshair size={11} style={{ verticalAlign: -1 }} /> Tip: click the grid to set the target.</>}>
                  <Input value={objDesc} onChange={e => setObjDesc(e.target.value)} placeholder="Optional"
                    onKeyDown={e => { if (e.key === 'Enter') addObjective(); }} />
                </Field>
                <Button icon={Plus} onClick={addObjective}>Add objective</Button>
              </div>

              {objectives.length === 0 ? (
                <EmptyState icon={ListChecks} title="No objectives yet">Auto-generate a sequence, or add objectives one at a time.</EmptyState>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {objectives.map((o, i) => {
                    const Icon = OBJECTIVE_ICON[o.type];
                    return (
                      <div key={i} className="card" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px' }}>
                        <span className="count" style={{ ['--tone' as string]: 'var(--c-warn)', color: '#1a1205' }}>{i + 1}</span>
                        <Icon size={15} className="muted" />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontWeight: 600, textTransform: 'capitalize' }}>
                            {humanize(o.type)} <span className="mono faint" style={{ fontWeight: 400, marginLeft: 4 }}>({o.target_x}, {o.target_y})</span>
                          </div>
                          {o.description && <div className="muted" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.description}</div>}
                        </div>
                        <Button size="sm" variant="ghost" iconOnly icon={ArrowUp} onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" />
                        <Button size="sm" variant="ghost" iconOnly icon={ArrowDown} onClick={() => move(i, 1)} disabled={i === objectives.length - 1} aria-label="Move down" />
                        <Button size="sm" variant="ghost" iconOnly icon={X} onClick={() => setObjectives(renumber(objectives.filter((_, j) => j !== i)))} aria-label="Remove objective" />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="eyebrow">Survey grid · {gridW} × {gridH}</div>
              <TargetPreview width={gridW} height={gridH} objectives={objectives} cursor={[objX, objY]}
                onPick={(x, y) => { setObjX(x); setObjY(y); }} />
              <div className="legend">
                <span className="legend-item"><span className="swatch" style={{ background: 'color-mix(in srgb, var(--c-ok) 35%, transparent)' }} />Landing site</span>
                <span className="legend-item"><span className="swatch" style={{ background: 'var(--c-warn)', borderRadius: '50%' }} />Objective</span>
                <span className="legend-item"><span className="swatch" style={{ border: '1.5px solid var(--accent)', background: 'transparent' }} />Selected target</span>
              </div>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
