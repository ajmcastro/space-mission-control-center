import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Rocket, Activity, CheckCircle2, XCircle, Bot, BatteryMedium, TriangleAlert, Plus, Satellite, Search,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useMissions, useRovers } from '@/hooks/useMissions';
import { telemetryApi } from '@/services/api';
import { MissionCard } from '@/components/MissionCard';
import { OperationsMetrics } from '@/components/OperationsMetrics';
import { useAllMissionMetrics } from '@/hooks/useMetrics';
import { AnomalyAlert } from '@/components/AnomalyAlert';
import { Badge, Button, EmptyState, Input, Meter, Panel, PanelHeader, Segmented, Skeleton } from '@/components/ui/primitives';
import { ROVER_STATE_TONE, batteryTone, humanize, tone, type Tone } from '@/theme/semantic';
import type { Mission, MissionStatus } from '@/types';

function Kpi({ label, value, sub, icon: Icon, t }: { label: string; value: string | number; sub?: string; icon: LucideIcon; t: Tone }) {
  return (
    <div className="kpi" style={tone(t)}>
      <div className="kpi-head">
        <span className="kpi-icon"><Icon size={15} /></span>
        <span className="eyebrow">{label}</span>
      </div>
      <div className="kpi-value">{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

type Filter = 'all' | 'active' | 'draft' | 'done';
const FILTER_MATCH: Record<Filter, (s: MissionStatus) => boolean> = {
  all: () => true,
  active: s => s === 'active' || s === 'paused',
  draft: s => s === 'draft' || s === 'planned',
  done: s => s === 'completed' || s === 'failed' || s === 'aborted',
};

export function Dashboard() {
  const navigate = useNavigate();
  const { data: missions = [], isLoading } = useMissions();
  const { data: rovers = [] } = useRovers();
  const { data: anomalies = [] } = useQuery({
    queryKey: ['anomalies'],
    queryFn: () => telemetryApi.getAnomalies(),
    refetchInterval: 5000,
  });
  const { data: metrics = [] } = useAllMissionMetrics();
  const metricsById = useMemo(() => Object.fromEntries(metrics.map(m => [m.mission_id, m])), [metrics]);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');

  const count = (f: (m: Mission) => boolean) => missions.filter(f).length;
  const active = count(m => m.status === 'active');
  const completed = count(m => m.status === 'completed');
  const failed = count(m => m.status === 'failed' || m.status === 'aborted');
  const avgBattery = rovers.length ? Math.round(rovers.reduce((s, r) => s + r.battery_pct, 0) / rovers.length) : 0;
  const pending = anomalies.filter(a => a.resolution === 'pending');

  const shown = useMemo(() => missions
    .filter(m => FILTER_MATCH[filter](m.status))
    .filter(m => !query || `${m.name} ${m.description}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at)), [missions, filter, query]);

  const missionName = (id: string | null) => missions.find(m => m.id === id)?.name;
  const recentAnomalies = [...anomalies].sort((a, b) => b.detected_at.localeCompare(a.detected_at));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow" style={{ color: 'var(--accent)' }}>Saturn system · Enceladus south polar terrain</div>
          <h1 style={{ marginTop: 4 }}>Surface operations</h1>
          <p>Live status of every mission, rover and fault on the surface.</p>
        </div>
        <div style={{ marginLeft: 'auto' }}>
          <Button variant="primary" icon={Plus} onClick={() => navigate('/planner')}>New mission</Button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: 20 }}>
        <Kpi label="Missions" value={missions.length} sub={`${active} active`} icon={Rocket} t="accent" />
        <Kpi label="Active" value={active} sub="running on the surface" icon={Activity} t="ok" />
        <Kpi label="Completed" value={completed} sub="all objectives met" icon={CheckCircle2} t="violet" />
        <Kpi label="Failed" value={failed} sub="failed or aborted" icon={XCircle} t={failed ? 'danger' : 'neutral'} />
        <Kpi label="Rovers" value={rovers.length} sub="deployed across missions" icon={Bot} t="info" />
        <Kpi label="Fleet battery" value={`${avgBattery}%`} sub="average charge" icon={BatteryMedium} t={rovers.length ? batteryTone(avgBattery) : 'neutral'} />
        <Kpi label="Anomalies" value={pending.length} sub={`${anomalies.length} detected in total`} icon={TriangleAlert} t={pending.length ? 'warn' : 'neutral'} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 360px', gap: 16, alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <Panel>
            <PanelHeader
              title="Missions"
              icon={Rocket}
              meta={`${shown.length} shown`}
              actions={
                <>
                  <div style={{ position: 'relative', width: 200 }}>
                    <Search size={13} className="faint" style={{ position: 'absolute', left: 9, top: 7 }} />
                    <Input compact placeholder="Filter missions" value={query} onChange={e => setQuery(e.target.value)} style={{ paddingLeft: 28 }} />
                  </div>
                  <Segmented<Filter>
                    value={filter}
                    onChange={setFilter}
                    options={[
                      { value: 'all', label: 'All' },
                      { value: 'active', label: 'Active' },
                      { value: 'draft', label: 'Draft' },
                      { value: 'done', label: 'Finished' },
                    ]}
                  />
                </>
              }
            />
            <div className="panel-body">
              {isLoading ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
                  {[0, 1, 2].map(i => <Skeleton key={i} height={136} style={{ borderRadius: 12 }} />)}
                </div>
              ) : missions.length === 0 ? (
                <EmptyState
                  icon={Satellite}
                  title="No missions yet"
                  action={<Button variant="primary" icon={Plus} onClick={() => navigate('/planner')}>Plan your first mission</Button>}
                >
                  Create a mission with objectives, start it, then deploy rovers to explore the terrain.
                </EmptyState>
              ) : shown.length === 0 ? (
                <EmptyState icon={Search} title="No missions match">Try a different filter or search term.</EmptyState>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
                  {shown.map(m => <MissionCard key={m.id} mission={m} metrics={metricsById[m.id]} />)}
                </div>
              )}
            </div>
          </Panel>
          <OperationsMetrics metrics={metrics} onOpen={id => navigate(`/missions/${id}`)} />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Panel>
            <PanelHeader title="Fleet" icon={Bot} meta={`${rovers.length} rovers`} />
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {rovers.length === 0 && <div className="muted" style={{ fontSize: 12 }}>No rovers deployed yet.</div>}
              {rovers.slice(0, 8).map(r => {
                const bt = batteryTone(r.battery_pct);
                return (
                  <Link key={r.id} to={r.mission_id ? `/missions/${r.mission_id}` : '/'} style={{ textDecoration: 'none', color: 'inherit' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '4px 10px', alignItems: 'center' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 12.5 }}>{r.name}</div>
                        <div className="faint" style={{ fontSize: 10.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {missionName(r.mission_id) ?? 'Unassigned'}
                        </div>
                      </div>
                      <Badge tone={ROVER_STATE_TONE[r.state]}>{humanize(r.state)}</Badge>
                      <Meter value={r.battery_pct} tone={bt} height={4} />
                      <span className="mono" style={{ fontSize: 10.5, color: `var(--c-${bt})`, textAlign: 'right' }}>{r.battery_pct.toFixed(0)}%</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Anomaly feed" icon={TriangleAlert} meta={pending.length ? `${pending.length} active` : undefined} />
            <div className="panel-body">
              <AnomalyAlert anomalies={recentAnomalies} maxVisible={8} rovers={rovers} compact />
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
