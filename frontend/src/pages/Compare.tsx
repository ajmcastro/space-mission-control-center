import { Link, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Equal, Flag, GitFork, Scale } from 'lucide-react';
import { useCompare, useBranches } from '@/hooks/useReplay';
import { useThemeColors } from '@/hooks/useThemeColors';
import { FleetMiniMap } from '@/components/FleetMiniMap';
import { Badge, EmptyState, Panel, PanelHeader, Select, Skeleton } from '@/components/ui/primitives';
import { MISSION_STATUS_TONE } from '@/theme/semantic';
import { CHECKPOINT_REASON_LABEL } from '@/lib/replay';
import type { CompareSide, KpiDelta } from '@/types';

function fmt(v: number | null, unit: string): string {
  if (v == null) return '—';
  const digits = Math.abs(v) < 10 && !Number.isInteger(v) ? 1 : 0;
  const suffix = unit === '%' ? '%' : unit === '/charge' ? '/chg' : unit ? ` ${unit}` : '';
  return `${v.toFixed(digits)}${suffix}`;
}

function DeltaCell({ k }: { k: KpiDelta }) {
  if (k.delta == null) return <span className="faint">—</span>;
  const tone = k.better === 'b' ? 'ok' : k.better === 'a' ? 'danger' : 'neutral';
  const Icon = k.delta > 0 ? ArrowUp : k.delta < 0 ? ArrowDown : Equal;
  return (
    <span className="mono" style={{ color: `var(--c-${tone})`, display: 'inline-flex', alignItems: 'center', gap: 3 }}
      title={k.better === 'b' ? 'The branch did better' : k.better === 'a' ? 'The original did better' : k.better === 'same' ? 'No difference' : 'No better or worse direction'}>
      <Icon size={12} />{k.delta > 0 ? '+' : ''}{fmt(k.delta, k.unit)}
    </span>
  );
}

function SideCard({ side, label, roverColors }: { side: CompareSide; label: string; roverColors: string[] }) {
  return (
    <div className="compare-side">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span className="compare-tag">{label}</span>
        <Link to={`/missions/${side.mission_id}`} className="truncate" style={{ fontWeight: 650, flex: 1 }}>{side.name}</Link>
        {side.branch_of && <Badge tone="violet" icon={GitFork}>what-if</Badge>}
        <Badge tone={MISSION_STATUS_TONE[side.status] ?? 'neutral'}>{side.status}</Badge>
      </div>
      <FleetMiniMap mission={side.map} roverColors={roverColors} />
      <div className="muted" style={{ fontSize: 11.5 }}>
        {side.objectives_done}/{side.objectives_total} objectives · {side.metrics.samples} samples · {side.metrics.executed_steps} commands
      </div>
    </div>
  );
}

/** Side-by-side comparison of a mission and a what-if branch (or any two missions). */
export function Compare() {
  const [params, setParams] = useSearchParams();
  const a = params.get('a');
  const b = params.get('b');
  const colors = useThemeColors();
  const { data, isLoading, error } = useCompare(a, b);
  const { data: branches = [] } = useBranches(a);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow" style={{ color: 'var(--accent)' }}>Mission replay · what-if analysis</div>
          <h1 style={{ marginTop: 4 }}>Compare outcomes</h1>
          <p>The original mission against a branch replanned from one of its checkpoints. The simulation is stochastic, so a branch is one possible outcome.</p>
        </div>
        {branches.length > 1 && (
          <div style={{ marginLeft: 'auto' }}>
            <Select value={b ?? ''} onChange={e => setParams({ a: a ?? '', b: e.target.value })} aria-label="Branch to compare" style={{ width: 280 }}>
              {branches.map(br => <option key={br.mission_id} value={br.mission_id}>{br.name}</option>)}
            </Select>
          </div>
        )}
      </div>

      {!a || !b ? (
        <EmptyState icon={Scale} title="Pick two missions">Open a mission's Timeline tab, branch from a checkpoint, then choose Compare.</EmptyState>
      ) : isLoading ? <Skeleton height={420} /> : error || !data ? (
        <EmptyState icon={Scale} title="Could not compare">One of these missions no longer exists.</EmptyState>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 420px', gap: 16, alignItems: 'start' }}>
          <Panel>
            <PanelHeader title="Final state" icon={Scale}
              meta={data.diverged_at ? undefined : 'Not a branch of each other'} />
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {data.diverged_at && (
                <div className="branch-banner">
                  <Flag size={13} />
                  <span>Diverged at <b>{data.diverged_at.label}</b> ({CHECKPOINT_REASON_LABEL[data.diverged_at.reason]},{' '}
                    {new Date(data.diverged_at.created_at).toLocaleTimeString()}) with {data.diverged_at.summary.objectives_done}/{data.diverged_at.summary.objectives_total} objectives done.</span>
                </div>
              )}
              <div className="compare-maps">
                <SideCard side={data.a} label="A" roverColors={colors.rovers} />
                <SideCard side={data.b} label="B" roverColors={colors.rovers} />
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="KPI deltas" icon={Scale} meta="B minus A" />
            <div className="panel-body" style={{ overflowX: 'auto' }}>
              <table className="dtable compare-table">
                <thead><tr><th>KPI</th><th style={{ textAlign: 'right' }}>A</th><th style={{ textAlign: 'right' }}>B</th><th style={{ textAlign: 'right' }}>Δ</th></tr></thead>
                <tbody>
                  {data.kpis.map(k => (
                    <tr key={k.key}>
                      <td>{k.label}</td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: k.better === 'a' ? 700 : undefined }}>{fmt(k.a, k.unit)}</td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: k.better === 'b' ? 700 : undefined }}>{fmt(k.b, k.unit)}</td>
                      <td style={{ textAlign: 'right' }}><DeltaCell k={k} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="faint" style={{ fontSize: 11, margin: '10px 0 0' }}>
                Green: the branch did better. Red: the original did better. Plan adherence and commands have no better direction.
              </p>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
