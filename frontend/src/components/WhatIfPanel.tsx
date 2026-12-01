import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Flag, GitFork, Save, Play, ArrowUpRight, Scale, Info } from 'lucide-react';
import { useBranch, useBranches, useSaveCheckpoint } from '@/hooks/useReplay';
import { toast } from '@/store/uiStore';
import { Badge, Button, Callout, EmptyState, Input, Panel, PanelHeader, Segmented, Select } from '@/components/ui/primitives';
import { MISSION_STATUS_TONE, ROVER_STATE_TONE, humanize, toneVar } from '@/theme/semantic';
import type { BranchResult, BranchStrategy, CheckpointSummary } from '@/types';
import { CHECKPOINT_REASON_LABEL } from '@/lib/replay';

const STRATEGIES: { value: BranchStrategy; label: string; title: string }[] = [
  { value: 'multi_agent', label: 'Coordinator', title: 'Distribute the remaining objectives across rovers by travel cost' },
  { value: 'multi_agent_science', label: 'Science ROI', title: 'Distribute objectives by science return per battery' },
  { value: 'astar', label: 'A* each', title: 'Every rover plans all remaining objectives with A*' },
  { value: 'rl', label: 'RL each', title: 'Every rover plans with the RL planner (its default policy, RL_POLICY)' },
];

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** Checkpoints for this mission, branching into a what-if mission, and the branches made so far. */
export function WhatIfPanel({ missionId, checkpoints, selectedId, onSelect, cursorTime }: {
  missionId: string;
  checkpoints: CheckpointSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Timestamp at the replay cursor; with no explicit pick, the latest checkpoint at or before it is used. */
  cursorTime: string | null;
}) {
  const save = useSaveCheckpoint(missionId);
  const branch = useBranch(missionId);
  const { data: branches = [] } = useBranches(missionId);
  const [label, setLabel] = useState('');
  const [strategy, setStrategy] = useState<BranchStrategy>('multi_agent');
  const [steps, setSteps] = useState('keep');
  const [reserve, setReserve] = useState('keep');
  const [detour, setDetour] = useState('keep');
  const [name, setName] = useState('');
  const [last, setLast] = useState<BranchResult | null>(null);

  const selected = useMemo(() => {
    if (selectedId) return checkpoints.find(c => c.id === selectedId) ?? null;
    if (!checkpoints.length) return null;
    if (!cursorTime) return checkpoints[checkpoints.length - 1];
    return [...checkpoints].reverse().find(c => c.created_at <= cursorTime) ?? checkpoints[0];
  }, [checkpoints, selectedId, cursorTime]);

  const saveNow = () => save.mutate(label.trim(), {
    onSuccess: cp => { setLabel(''); onSelect(cp.id); toast({ tone: 'ok', icon: Save, title: 'Checkpoint saved', body: cp.label }); },
  });

  const runBranch = () => {
    if (!selected) return;
    branch.mutate({
      checkpointId: selected.id,
      req: {
        strategy,
        name: name.trim() || undefined,
        max_steps_per_sol: steps === 'keep' ? undefined : Number(steps),
        battery_reserve_pct: reserve === 'keep' ? undefined : Number(reserve),
        deviation_budget: detour === 'keep' ? undefined : Number(detour),
      },
    }, {
      onSuccess: r => {
        setLast(r);
        setName('');
        toast({
          tone: 'violet', icon: GitFork, title: 'What-if branch created',
          body: r.started ? `${r.mission.name} is running from “${selected.label}”.` : `${r.mission.name} is ready; nothing left to plan from this checkpoint.`,
        });
      },
    });
  };

  return (
    <Panel>
      <PanelHeader title="What-if analysis" icon={GitFork} meta={`${checkpoints.length} checkpoint${checkpoints.length === 1 ? '' : 's'}`} />
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <Input compact placeholder="Label (optional)" value={label} onChange={e => setLabel(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') saveNow(); }} aria-label="Checkpoint label" />
          <Button size="sm" icon={Save} onClick={saveNow} disabled={save.isPending}>Save checkpoint</Button>
        </div>

        {!selected ? (
          <EmptyState icon={Flag} title="No checkpoints yet">
            Checkpoints are saved automatically when a plan starts, at every sol end and when the mission completes, or now with Save checkpoint.
          </EmptyState>
        ) : (
          <>
            <div className="checkpoint-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Flag size={14} style={{ color: 'var(--c-violet)' }} />
                <span style={{ fontWeight: 650 }} className="truncate">{selected.label}</span>
                <Badge tone="violet">{CHECKPOINT_REASON_LABEL[selected.reason]}</Badge>
                <span className="mono faint" style={{ marginLeft: 'auto', fontSize: 11 }}>{clock(selected.created_at)}</span>
              </div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                {selected.summary.objectives_done}/{selected.summary.objectives_total} objectives · {selected.summary.samples} samples · {selected.summary.hazard_marks} hazard marks
              </div>
              {selected.summary.rovers.map(r => (
                <div key={r.name} className="checkpoint-rover">
                  <span className="truncate">{r.name}</span>
                  <span className="mono muted">({r.x}, {r.y})</span>
                  <span className="mono muted">sol {r.sol}</span>
                  <span className="mono" style={{ color: toneVar(ROVER_STATE_TONE[r.state] ?? 'neutral') }}>{humanize(r.state)}</span>
                  <span className="mono" style={{ textAlign: 'right' }}>{r.battery_pct.toFixed(0)}%</span>
                </div>
              ))}
              {!selectedId && cursorTime && <span className="faint" style={{ fontSize: 10.5 }}>Latest checkpoint before the replay cursor. Pick another flag on the timeline to change it.</span>}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="eyebrow">Replan from here with</span>
              <Segmented<BranchStrategy> block value={strategy} onChange={setStrategy}
                options={STRATEGIES.map(s => ({ value: s.value, label: s.label, title: s.title }))} />
              <div className="whatif-budget">
                <label><span className="eyebrow">Steps / sol</span>
                  <Select compact value={steps} onChange={e => setSteps(e.target.value)}>
                    <option value="keep">Keep</option>{[10, 15, 20, 30, 40].map(n => <option key={n} value={n}>{n}</option>)}
                  </Select></label>
                <label><span className="eyebrow">Reserve</span>
                  <Select compact value={reserve} onChange={e => setReserve(e.target.value)}>
                    <option value="keep">Keep</option>{[10, 15, 20, 30].map(n => <option key={n} value={n}>{n}%</option>)}
                  </Select></label>
                <label><span className="eyebrow">Detours</span>
                  <Select compact value={detour} onChange={e => setDetour(e.target.value)}>
                    <option value="keep">Keep</option>{[0, 1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n === 0 ? 'Off' : n}</option>)}
                  </Select></label>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <Input compact placeholder="Branch name (optional)" value={name} onChange={e => setName(e.target.value)} aria-label="Branch name" />
                <Button size="sm" variant="primary" icon={Play} onClick={runBranch} disabled={branch.isPending}>
                  {branch.isPending ? 'Branching…' : 'Branch & run'}
                </Button>
              </div>
              <span className="faint" style={{ display: 'flex', gap: 5, fontSize: 10.5 }}>
                <Info size={11} style={{ flexShrink: 0, marginTop: 1 }} /> Anomalies and terrain events are random, so a branch shows one possible outcome.
              </span>
              {last && (
                <Callout tone="violet" icon={GitFork}>
                  <b>{last.mission.name}</b>{' '}
                  <Link to={`/missions/${last.mission.id}?tab=map`}>Open</Link> · <Link to={`/compare?a=${missionId}&b=${last.mission.id}`}>Compare</Link>
                </Callout>
              )}
            </div>
          </>
        )}

        {branches.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className="eyebrow">Branches of this mission</span>
            {branches.map(b => (
              <div key={b.mission_id} className="branch-row">
                <GitFork size={13} className="muted" style={{ flexShrink: 0 }} />
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span className="truncate" style={{ display: 'block', fontWeight: 600, fontSize: 12 }}>{b.name}</span>
                  <span className="faint truncate" style={{ display: 'block', fontSize: 10.5 }}>from “{b.checkpoint_label ?? 'checkpoint'}” · {b.progress_pct.toFixed(0)}% objectives</span>
                </span>
                <Badge tone={MISSION_STATUS_TONE[b.status] ?? 'neutral'}>{b.status}</Badge>
                <Link to={`/compare?a=${missionId}&b=${b.mission_id}`} className="btn btn-ghost btn-sm btn-icon" aria-label={`Compare ${b.name} with this mission`} title="Compare"><Scale size={13} /></Link>
                <Link to={`/missions/${b.mission_id}`} className="btn btn-ghost btn-sm btn-icon" aria-label={`Open ${b.name}`} title="Open"><ArrowUpRight size={13} /></Link>
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}
