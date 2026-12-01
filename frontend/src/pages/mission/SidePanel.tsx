import { useState } from 'react';
import { Route, Play, Loader2, CircleCheck, Circle, Bot as BotIcon } from 'lucide-react';
import { RoverStatus } from '@/components/RoverStatus';
import { AnomalyAlert } from '@/components/AnomalyAlert';
import { Badge, Button, Count, EmptyState, Section, Segmented } from '@/components/ui/primitives';
import { OBJECTIVE_ICON, humanize } from '@/theme/semantic';
import type { Anomaly, Mission, Plan, Rover } from '@/types';
import { useRlPolicies } from '@/hooks/useMissions';
import { plannerLabel } from '@/lib/planner';

type PlannerChoice = 'astar' | 'rl';
const EXECUTING = ['moving', 'sampling', 'stuck', 'safe_mode'];

function PlanControls({ rover, mission, plan, onPlan, onRun, planPending, runPending }: {
  rover: Rover; mission: Mission; plan: Plan | null;
  onPlan: (roverId: string, planner: PlannerChoice) => void; onRun: (planId: string) => void;
  planPending: boolean; runPending: boolean;
}) {
  const [planner, setPlanner] = useState<PlannerChoice>('astar');
  const { data: policies } = useRlPolicies();
  const rlPolicy = policies?.policies.find(p => p.id === policies.default);
  const executing = EXECUTING.includes(rover.state);
  const canPlan = mission.status === 'active' && !executing;
  const canRun = mission.status === 'active' && !!plan && !executing;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span className="eyebrow" style={{ fontSize: 9.5 }}>Planner</span>
        <span style={{ marginLeft: 'auto' }}>
          <Segmented<PlannerChoice>
            value={planner}
            onChange={setPlanner}
            disabled={!canPlan || planPending}
            options={[
              { value: 'astar', label: 'A*', title: 'Optimal path search with slope-aware costs' },
              {
                value: 'rl', label: 'RL', tone: 'violet',
                title: rlPolicy
                  ? `RL planner, ${rlPolicy.label.toLowerCase()} policy (RL_POLICY): ${rlPolicy.description}`
                    + (rlPolicy.model ? ` · fitted on ${rlPolicy.model.environments} maps, R² ${rlPolicy.model.fit.r2}` : '')
                  : 'Greedy value-function planner',
              },
            ]}
          />
        </span>
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <Button size="sm" icon={planPending ? Loader2 : Route} onClick={() => onPlan(rover.id, planner)} disabled={!canPlan || planPending} style={{ flex: 1 }}>
          {planPending ? 'Planning…' : plan ? 'Replan' : 'Plan route'}
        </Button>
        <Button size="sm" variant="primary" icon={executing ? Loader2 : Play} onClick={() => plan && onRun(plan.id)} disabled={!canRun || runPending} style={{ flex: 1 }}>
          {executing ? 'Executing…' : runPending ? 'Starting…' : 'Execute'}
        </Button>
      </div>
      {plan && (
        <div className="mono muted" style={{ fontSize: 10.5, display: 'flex', gap: 8, alignItems: 'center' }}>
          <Badge tone={plan.planner === 'rl' ? 'violet' : 'accent'}>{plannerLabel(plan)}</Badge>
          <span><b className="sec">{plan.total_commands}</b> cmds</span>
          <span>battery <b style={{ color: 'var(--c-warn)' }}>{plan.estimated_total_battery.toFixed(1)}</b></span>
        </div>
      )}
    </div>
  );
}

interface Props {
  mission: Mission;
  rovers: Rover[];
  plansByRover: Record<string, Plan>;
  samplesHeld?: Record<string, number>;
  anomalies: Anomaly[];
  selectedRoverId: string | null;
  onSelectRover: (id: string) => void;
  onPlan: (roverId: string, planner: PlannerChoice) => void;
  onRun: (planId: string) => void;
  planPendingFor: string | undefined;
  runPendingFor: string | undefined;
  onResolve: (id: string) => void;
  onDismissAll: () => void;
  dismissing: boolean;
  onShowAnomalies: () => void;
}

export function SidePanel(p: Props) {
  const pending = p.anomalies
    .filter(a => a.resolution === 'pending')
    .sort((a, b) => b.detected_at.localeCompare(a.detected_at));
  const done = p.mission.objectives.filter(o => o.completed).length;

  return (
    <>
      <Section id="rovers" title="Rovers" count={<span className="mono faint" style={{ fontSize: 11 }}>{p.rovers.length}/4</span>}>
        {p.rovers.length === 0 ? (
          <EmptyState icon={BotIcon} title="No rovers deployed">
            {p.mission.status === 'active' ? 'Deploy a rover from the toolbar to begin exploring.' : 'Start the mission, then deploy rovers.'}
          </EmptyState>
        ) : p.rovers.map((r, i) => (
          <RoverStatus key={r.id} rover={r} index={i} missionId={p.mission.id} samplesHeld={p.samplesHeld?.[r.id] ?? 0}
            selected={p.selectedRoverId === r.id} onSelect={() => p.onSelectRover(r.id)}>
            <PlanControls rover={r} mission={p.mission} plan={p.plansByRover[r.id] ?? null}
              onPlan={p.onPlan} onRun={p.onRun}
              planPending={p.planPendingFor === r.id}
              runPending={!!p.runPendingFor && p.runPendingFor === p.plansByRover[r.id]?.id} />
          </RoverStatus>
        ))}
      </Section>

      <Section id="anomalies" title="Active anomalies" count={<Count n={pending.length} />}
        actions={pending.length > 1 ? (
          <Button size="sm" variant="ghost" onClick={p.onDismissAll} disabled={p.dismissing}>
            {p.dismissing ? 'Dismissing…' : 'Dismiss all'}
          </Button>
        ) : undefined}>
        <AnomalyAlert anomalies={pending} maxVisible={4} onResolve={p.onResolve} rovers={p.rovers} />
        <Button size="sm" variant="ghost" block onClick={p.onShowAnomalies} style={{ color: 'var(--accent)' }}>
          View full anomaly history
        </Button>
      </Section>

      <Section id="objectives" title="Objectives" count={<span className="mono faint" style={{ fontSize: 11 }}>{done}/{p.mission.objectives.length}</span>}>
        {p.mission.objectives.map((o, i) => {
          const Icon = OBJECTIVE_ICON[o.type];
          return (
            <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 10, opacity: o.completed ? 0.6 : 1 }}>
              {o.completed
                ? <CircleCheck size={16} style={{ color: 'var(--c-ok)', flexShrink: 0 }} />
                : <Circle size={16} className="faint" style={{ flexShrink: 0 }} />}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5, textTransform: 'capitalize' }}>
                  <Icon size={13} className="muted" /> {humanize(o.type)}
                </div>
                {o.description && <div className="muted" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.description}</div>}
              </div>
              <span className="mono faint" style={{ fontSize: 10.5, textAlign: 'right' }}>
                #{i + 1}<br />({o.target_x},{o.target_y})
              </span>
            </div>
          );
        })}
      </Section>
    </>
  );
}
