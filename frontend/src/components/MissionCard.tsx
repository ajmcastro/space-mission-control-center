import { Link } from 'react-router-dom';
import { formatDistanceToNowStrict } from 'date-fns';
import { Bot, Target, ArrowUpRight, GitFork } from 'lucide-react';
import type { Mission, MissionMetrics } from '@/types';
import { MISSION_STATUS_TONE, adherenceTone, tone, toneVar, uptimeTone, type Tone } from '@/theme/semantic';
import { Badge, Meter } from '@/components/ui/primitives';
import { KPI_HELP } from '@/lib/metrics';

function MiniKpi({ label, value, t, help }: { label: string; value: string; t: Tone; help: string }) {
  return (
    <div className="mini-kpi" title={help}>
      <span className="eyebrow">{label}</span>
      <span className="mono" style={{ color: toneVar(t) }}>{value}</span>
    </div>
  );
}

const fmt = (v: number | null, suffix = '%', digits = 0) => (v == null ? '—' : `${v.toFixed(digits)}${suffix}`);

export function MissionCard({ mission, metrics }: { mission: Mission; metrics?: MissionMetrics }) {
  const t = MISSION_STATUS_TONE[mission.status] ?? 'neutral';
  const done = mission.objectives.filter(o => o.completed).length;

  return (
    <Link to={`/missions/${mission.id}`} className="mission-card" style={tone(t)}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 650, fontSize: 14, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {mission.name}
          </div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 2, minHeight: 17, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {mission.description || 'No description'}
          </div>
        </div>
        {mission.branch_of && <Badge tone="violet" icon={GitFork}>what-if</Badge>}
        <Badge tone={t}>{mission.status}</Badge>
      </div>

      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 5 }}>
          <span className="muted">{done}/{mission.objectives.length} objectives</span>
          <span className="mono" style={{ fontWeight: 600, color: 'var(--text)' }}>{mission.progress_pct}%</span>
        </div>
        <Meter value={mission.progress_pct} tone={t} />
      </div>

      {metrics?.has_activity && (
        <div className="mini-kpis">
          <MiniKpi label="Science" value={fmt(metrics.science_return_rate, '/chg', 1)} t="violet" help={KPI_HELP.science} />
          <MiniKpi label="On plan" value={fmt(metrics.plan_adherence_pct)} t={adherenceTone(metrics.plan_adherence_pct)} help={KPI_HELP.adherence} />
          <MiniKpi label="Uptime" value={fmt(metrics.uptime_pct)} t={uptimeTone(metrics.uptime_pct)} help={KPI_HELP.uptime} />
          <MiniKpi label="Coverage" value={fmt(metrics.coverage_pct)} t="info" help={KPI_HELP.coverage} />
          <MiniKpi label="Sci cov" value={fmt(metrics.science_coverage_pct)} t="violet" help={KPI_HELP.scienceCoverage} />
        </div>
      )}

      <div className="mono faint" style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 10.5 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Bot size={12} /> {mission.rover_ids.length}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Target size={12} /> {mission.objectives.length}</span>
        <span>{formatDistanceToNowStrict(new Date(mission.created_at), { addSuffix: true })}</span>
        <ArrowUpRight size={14} className="mission-card-go" style={{ marginLeft: 'auto' }} />
      </div>
    </Link>
  );
}
