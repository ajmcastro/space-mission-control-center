import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClaudeBrief } from '@/components/ClaudeBrief';
import { ClipboardList, Sparkles, Route, GitBranch, Construction, Moon, Mountain } from 'lucide-react';
import { useLLMExplain } from '@/hooks/useExplain';
import { useCommandSet } from '@/hooks/useCommandSet';
import { useHotkeys } from '@/hooks/useHotkeys';
import { explainApi } from '@/services/api';
import { Badge, EmptyState, Pagination, Segmented, Select, Stat } from '@/components/ui/primitives';
import { humanize } from '@/theme/semantic';
import { plannerLabel } from '@/lib/planner';
import type { HazardAvoidance, HazardReroute, OpportunisticDeviation, Plan, Rover, RoutePhysics, SolPlan } from '@/types';

const PAGE_SIZE = 30;

type BriefMode = 'plan' | 'mission';

export function ExplainTab({ missionId, rovers, plansByRover, roverId, setRoverId }: {
  missionId: string;
  rovers: Rover[];
  plansByRover: Record<string, Plan>;
  roverId: string | null;
  setRoverId: (id: string) => void;
}) {
  const rover = rovers.find(r => r.id === roverId) ?? rovers[0];
  const plan = rover ? plansByRover[rover.id] ?? null : null;
  const planBrief = useLLMExplain('plan', plan?.id ?? null);
  const missionBrief = useLLMExplain('mission', missionId);
  const [chosenMode, setMode] = useState<BriefMode>('plan');
  const mode: BriefMode = plan ? chosenMode : 'mission';
  const llm = mode === 'plan' ? planBrief : missionBrief;
  const brief = (m: BriefMode) => {
    setMode(m);
    const target = m === 'plan' ? planBrief : missionBrief;
    if (!target.loading) target.trigger();
  };
  useHotkeys({ i: () => { if (!llm.loading) llm.trigger(); } });
  useCommandSet('explain', [
    { id: 'explain-plan', group: 'Explain', label: `Plan analysis for ${rover?.name ?? 'the rover'} from Claude`, icon: Sparkles, shortcut: ['I'], disabled: !plan, run: () => brief('plan') },
    { id: 'explain-mission', group: 'Explain', label: 'Mission briefing from Claude', icon: ClipboardList, run: () => brief('mission') },
  ]);
  const { data: explained } = useQuery({
    queryKey: ['explain-plan', plan?.id],
    queryFn: () => explainApi.plan(plan!.id) as Promise<{
      deviations?: OpportunisticDeviation[]; hazard_avoidance?: HazardAvoidance | null; hazard_reroutes?: HazardReroute[];
      sol_plan?: SolPlan | null; physics?: RoutePhysics | null;
    }>,
    enabled: !!plan,
    refetchInterval: 5000,
  });
  const deviations = explained?.deviations ?? [];
  const reroutes = explained?.hazard_reroutes ?? [];
  const avoidance = explained?.hazard_avoidance?.known_hazard_cells ? explained.hazard_avoidance : null;
  const solPlan = explained?.sol_plan ?? (plan?.metadata.sol_plan as SolPlan | undefined) ?? null;
  const physics = explained?.physics ?? (plan?.metadata.physics as RoutePhysics | undefined) ?? null;
  const [typeFilter, setTypeFilter] = useState('all');
  const [page, setPage] = useState(0);

  const steps = useMemo(() => plan?.steps ?? [], [plan]);
  const types = useMemo(() => Array.from(new Set(steps.map(s => s.command.type))).sort(), [steps]);
  const filtered = typeFilter === 'all' ? steps : steps.filter(s => s.command.type === typeFilter);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safe = Math.min(page, pageCount - 1);
  const rows = filtered.slice(safe * PAGE_SIZE, (safe + 1) * PAGE_SIZE);

  const header = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
      {rovers.length > 1 && (
        <Select compact value={rover?.id ?? ''} onChange={e => { setRoverId(e.target.value); setPage(0); setTypeFilter('all'); }} style={{ width: 170 }} aria-label="Rover">
          {rovers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Select>
      )}
      {plan && (
        <>
          <Select compact value={typeFilter} onChange={e => { setTypeFilter(e.target.value); setPage(0); }} style={{ width: 160 }} aria-label="Command type">
            <option value="all">All commands</option>
            {types.map(t => <option key={t} value={t}>{humanize(t)}</option>)}
          </Select>
          <span className="mono muted" style={{ marginLeft: 'auto', fontSize: 11 }}>
            {filtered.length} step{filtered.length === 1 ? '' : 's'}{typeFilter !== 'all' && ` of ${steps.length}`}
          </span>
        </>
      )}
    </div>
  );

  const claude = (
    <ClaudeBrief
      llm={llm}
      title="Claude"
      extra={
        <Segmented<BriefMode>
          value={mode}
          onChange={setMode}
          options={[
            ...(plan ? [{ value: 'plan' as const, label: 'Plan analysis', title: `Review ${rover?.name ?? 'the rover'}'s plan` }] : []),
            { value: 'mission' as const, label: 'Mission briefing', title: 'Where the whole mission stands' },
          ]}
        />
      }
      action={mode === 'plan' ? 'Analyze plan' : 'Brief me'}
      emptyTitle={mode === 'plan' ? 'Ask Claude to review this plan' : 'Ask Claude for a mission briefing'}
      emptyText={mode === 'plan'
        ? 'Claude reads the full step sequence, objectives, terrain state and any onboard detours, then explains the route, why the rover deviated, its risks and its battery budget.'
        : 'Claude reads the objectives, every rover\'s state, the anomalies, the sample registry, the hazard map and the vents near the remaining objectives, then says where the mission stands and what ground should do next.'}
      doneLabel={mode === 'plan' ? 'Analysis complete' : 'Briefing complete'}
    />
  );

  if (!plan) {
    return (
      <div className="explain-layout">
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: '1px solid var(--border)' }}>
          {rovers.length > 1 && header}
          <EmptyState icon={Route} title={`No plan for ${rover?.name ?? 'this rover'} yet`}>
            Generate a route from the rover card to see each step and why the planner chose it.
          </EmptyState>
        </div>
        {claude}
      </div>
    );
  }

  return (
    <div className="explain-layout">
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: '1px solid var(--border)' }}>
        {header}
        <div style={{ display: 'flex', gap: 24, padding: '12px 14px', borderBottom: '1px solid var(--border)' }}>
          <Stat label="Planner" value={<Badge tone={plan.planner === 'rl' ? 'violet' : 'accent'}>{plannerLabel(plan)}</Badge>} />
          <Stat label="Commands" value={plan.total_commands} />
          <Stat label="Est. battery" value={plan.estimated_total_battery.toFixed(1)} tone="warn" />
          <Stat label="Waypoints" value={plan.waypoints.length} />
          <Stat label="Onboard detours" value={deviations.length} tone={deviations.length ? 'violet' : undefined} />
          <Stat label="Hazard reroutes" value={reroutes.length} tone={reroutes.length ? 'orange' : undefined} />
        </div>
        {physics && (
          <div className="deviations physics-notes">
            <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Mountain size={12} style={{ color: 'var(--c-info)' }} /> Terrain physics
              <span className="muted" style={{ textTransform: 'none', letterSpacing: 0, marginLeft: 6 }}>
                uphill costs more than downhill · each turn costs battery · planners avoid fallout and vents due to erupt
              </span>
            </div>
            <div className="physics-stats">
              <span title="Changes of heading along the planned route; straighter routes are cheaper"><b className="mono">{physics.turns}</b> turn{physics.turns === 1 ? '' : 's'}</span>
              <span title="Total elevation gained, step by step"><b className="mono">↑{physics.climb.toFixed(2)}</b> climbed</span>
              <span title="Total elevation lost, step by step"><b className="mono">↓{physics.descent.toFixed(2)}</b> descended</span>
              <span title="Steps through plume fallout downwind of an erupting vent" style={physics.fallout_steps ? { color: 'var(--c-info)' } : undefined}>
                <b className="mono">{physics.fallout_steps}</b> fallout step{physics.fallout_steps === 1 ? '' : 's'}
              </span>
              <span title="Vent cells crossed, each timed for a forecast dormant spell"><b className="mono">{physics.vent_crossings}</b> vent crossing{physics.vent_crossings === 1 ? '' : 's'}</span>
            </div>
          </div>
        )}
        {solPlan && (
          <div className="deviations sol-notes">
            <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Moon size={12} style={{ color: 'var(--c-violet)' }} /> Sol forecast
              <span className="muted" style={{ textTransform: 'none', letterSpacing: 0, marginLeft: 6 }}>
                {solPlan.max_steps_per_sol} steps/sol · {solPlan.battery_reserve_pct}% reserve · cache {solPlan.samples_held}/{solPlan.sample_slots}
              </span>
            </div>
            <div className="sol-forecast">
              {solPlan.sols.map(s => (
                <div key={s.sol} className="sol-forecast-item" title={s.rest_reason ? `Rest after: ${s.rest_reason}` : 'Final sol of this plan'}>
                  <span className="mono" style={{ fontWeight: 700 }}>Sol {s.sol}</span>
                  <span className="muted mono">steps {s.first_step}–{s.last_step} · {s.drive_steps} drives · ~{s.battery_used.toFixed(0)} bat</span>
                  {s.rest_reason && <Badge tone="violet">rest: {s.rest_reason}</Badge>}
                </div>
              ))}
            </div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              {solPlan.predicted_sols} sol{solPlan.predicted_sols === 1 ? '' : 's'}, {solPlan.rests} rest/charge phase{solPlan.rests === 1 ? '' : 's'}, ends near {solPlan.end_battery_pct.toFixed(0)}% battery
              {solPlan.refused_samples > 0 && <span style={{ color: 'var(--c-warn)' }}> · {solPlan.refused_samples} sample{solPlan.refused_samples === 1 ? '' : 's'} would be refused (cache full)</span>}
            </div>
          </div>
        )}
        {(avoidance || reroutes.length > 0) && (
          <div className="deviations hazard-notes">
            <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Construction size={12} style={{ color: 'var(--c-orange)' }} /> Shared hazard map
            </div>
            {avoidance && (
              <div className="deviation-row">
                <Badge tone="orange">planned</Badge>
                <span className="sec truncate">
                  {avoidance.known_hazard_cells} hazard cell{avoidance.known_hazard_cells === 1 ? '' : 's'} known when planned;
                  {' '}steered around {avoidance.avoided.length}
                  {avoidance.avoided.length > 0 && <span className="mono"> ({avoidance.avoided.map(c => `${c[0]},${c[1]}`).join(' · ')})</span>}
                  {avoidance.crossed.length > 0 && <>, still crosses {avoidance.crossed.length} low-penalty cell{avoidance.crossed.length === 1 ? '' : 's'}</>}
                </span>
                <span className="mono muted" style={{ marginLeft: 'auto' }}>+{avoidance.extra_steps} steps</span>
              </div>
            )}
            {reroutes.map((r, i) => (
              <div key={i} className="deviation-row">
                <span className="mono faint">{new Date(r.timestamp).toISOString().slice(11, 19)}</span>
                <Badge tone="orange">reroute</Badge>
                <span className="mono">({r.from[0]},{r.from[1]}) → ({r.end[0]},{r.end[1]})</span>
                <span className="sec truncate" title={`Exposure ${r.exposure_before} → ${r.exposure_after}`}>
                  around {r.avoided.map(c => `(${c[0]},${c[1]})`).join(', ')}
                  {r.sources.length > 0 && <> · reported by {r.sources.join(', ')}</>}
                </span>
                <span className="mono muted" style={{ marginLeft: 'auto' }}>+{r.extra_steps} steps</span>
              </div>
            ))}
          </div>
        )}
        {deviations.length > 0 && (
          <div className="deviations">
            <div className="eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <GitBranch size={12} style={{ color: 'var(--c-violet)' }} /> Opportunistic deviations from this plan
            </div>
            {deviations.map((d, i) => (
              <div key={i} className="deviation-row">
                <span className="mono faint">{new Date(d.timestamp).toISOString().slice(11, 19)}</span>
                <Badge tone="violet">{d.kind}</Badge>
                <span className="mono">({d.from[0]},{d.from[1]}) → ({d.x},{d.y}) → ({d.rejoin[0]},{d.rejoin[1]})</span>
                <span className="sec truncate" title={d.reason}>{d.reason}</span>
                <span className="mono muted" style={{ marginLeft: 'auto' }}>+{d.extra_steps} steps · {d.battery_cost}</span>
              </div>
            ))}
          </div>
        )}
        <div style={{ overflow: 'auto', flex: 1 }}>
          <table className="dtable mono">
            <thead><tr><th>#</th><th>Command</th><th>Target</th><th style={{ textAlign: 'right' }}>Cost</th><th>Rationale</th></tr></thead>
            <tbody>
              {rows.map(s => {
                const major = s.command.type !== 'move';
                return (
                  <tr key={s.sequence} style={major ? { background: 'color-mix(in srgb, var(--c-warn) 7%, transparent)' } : undefined}>
                    <td className="faint">{s.sequence}</td>
                    <td><Badge tone={major ? 'warn' : 'accent'}>{humanize(s.command.type)}</Badge></td>
                    <td>{s.command.target_x != null ? `${s.command.target_x},${s.command.target_y}` : ''}</td>
                    <td style={{ textAlign: 'right' }}>{s.estimated_battery_cost > 0 ? s.estimated_battery_cost.toFixed(1) : ''}</td>
                    <td className="truncate" style={{ color: major ? 'var(--text)' : undefined }} title={s.rationale}>{s.rationale}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Pagination page={safe} pageCount={pageCount} onChange={setPage} />
      </div>

      {claude}
    </div>
  );
}
