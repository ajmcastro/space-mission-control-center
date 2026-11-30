import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { formatDistanceToNowStrict } from 'date-fns';
import { Satellite, Bot, ShieldAlert, TriangleAlert, FlaskConical, SatelliteDish, BatteryMedium, Moon, ArrowUpRight, Globe2, WifiOff } from 'lucide-react';
import { useFleetOverview } from '@/hooks/useFleet';
import { useThemeColors } from '@/hooks/useThemeColors';
import { Kpi } from '@/components/Kpi';
import { FleetMiniMap } from '@/components/FleetMiniMap';
import { Badge, Button, EmptyState, Meter, Panel, PanelHeader, Segmented, Skeleton } from '@/components/ui/primitives';
import {
  ANOMALY_ICON, MISSION_STATUS_TONE, ROVER_STATE_TONE, SEVERITY_TONE, batteryTone, humanize, toneVar,
} from '@/theme/semantic';
import type { FleetAlert, FleetMission } from '@/types';

type AlertFilter = 'urgent' | 'all';
const URGENT = new Set(['critical', 'high']);

function MissionTile({ m, roverColors }: { m: FleetMission; roverColors: string[] }) {
  const urgent = m.critical_anomalies > 0 || m.rovers_needing_attention > 0;
  return (
    <Link to={`/missions/${m.mission_id}`} className="fleet-tile" data-urgent={urgent || undefined}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span className="truncate" style={{ fontWeight: 650, color: 'var(--text)', flex: 1 }}>{m.name}</span>
        {m.is_night && <span title="Night on this site"><Moon size={13} className="muted" /></span>}
        <Badge tone={MISSION_STATUS_TONE[m.status] ?? 'neutral'}>{m.status}</Badge>
      </div>
      <FleetMiniMap mission={m} roverColors={roverColors} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
        <span className="muted" style={{ flex: 1 }}><Meter value={m.progress_pct} tone={MISSION_STATUS_TONE[m.status] ?? 'accent'} height={4} /></span>
        <span className="mono" style={{ color: 'var(--text)' }}>{m.progress_pct.toFixed(0)}%</span>
      </div>
      <div className="fleet-rovers">
        {m.rovers.length === 0 && <span className="faint" style={{ fontSize: 11 }}>No rovers deployed</span>}
        {m.rovers.map((r, i) => (
          <span key={r.id} className="fleet-rover" title={`${r.name}: ${humanize(r.state)} · sol ${r.sol}`}>
            <span className="fleet-rover-dot" style={{ background: roverColors[i % roverColors.length] }} />
            <span className="truncate">{r.name}</span>
            {r.out_of_contact
              ? <Badge tone="danger" icon={WifiOff}>no contact</Badge>
              : <Badge tone={ROVER_STATE_TONE[r.state] ?? 'neutral'}>{humanize(r.state)}</Badge>}
            <span className="mono" style={{ color: toneVar(batteryTone(r.battery_pct)) }}>{r.battery_pct.toFixed(0)}%</span>
          </span>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {m.critical_anomalies > 0 && <Badge tone="danger" icon={TriangleAlert}>{m.critical_anomalies} critical</Badge>}
        {m.pending_anomalies > m.critical_anomalies && <Badge tone="warn">{m.pending_anomalies - m.critical_anomalies} other</Badge>}
        {m.rovers_needing_attention > 0 && <Badge tone="cyan" icon={ShieldAlert}>{m.rovers_needing_attention} need ground</Badge>}
        {m.queued_uplinks > 0 && <Badge tone="warn" icon={SatelliteDish}>{m.queued_uplinks} queued</Badge>}
        {!urgent && m.pending_anomalies === 0 && <span className="faint" style={{ fontSize: 11 }}>Nominal</span>}
        <ArrowUpRight size={14} className="mission-card-go" style={{ marginLeft: 'auto' }} />
      </div>
    </Link>
  );
}

function AlertRow({ a, onOpen }: { a: FleetAlert; onOpen: () => void }) {
  const Icon = ANOMALY_ICON[a.type];
  const t = SEVERITY_TONE[a.severity];
  return (
    <button className="fleet-alert" onClick={onOpen} style={{ ['--tone' as string]: toneVar(t) }}
      aria-label={`${a.severity} ${humanize(a.type)} on ${a.rover_name}, ${a.mission_name}. Open the mission.`}>
      <Icon size={15} style={{ color: 'var(--tone)', flexShrink: 0, marginTop: 1 }} />
      <span style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontWeight: 650, color: 'var(--text)' }}>{humanize(a.type)}</span>
          <Badge tone={t}>{a.severity}</Badge>
        </span>
        <span className="muted truncate" style={{ display: 'block', fontSize: 11.5 }}>{a.description}</span>
        <span className="faint mono" style={{ display: 'block', fontSize: 10.5 }}>
          {a.mission_name} · {a.rover_name} · ({a.x}, {a.y}) · {formatDistanceToNowStrict(new Date(a.detected_at.endsWith('Z') ? a.detected_at : `${a.detected_at}Z`), { addSuffix: true })}
        </span>
      </span>
      <ArrowUpRight size={14} className="faint" />
    </button>
  );
}

export function Fleet() {
  const navigate = useNavigate();
  const colors = useThemeColors();
  const { data, isLoading } = useFleetOverview();
  const [filter, setFilter] = useState<AlertFilter>('urgent');

  const alerts = useMemo(
    () => (data?.alerts ?? []).filter(a => filter === 'all' || URGENT.has(a.severity)),
    [data?.alerts, filter],
  );
  const s = data?.summary;
  const states = Object.entries(s?.rovers_by_state ?? {}).filter(([, n]) => n);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow" style={{ color: 'var(--accent)' }}>Saturn system · every active mission</div>
          <h1 style={{ marginTop: 4 }}>Fleet view</h1>
          <p>All running missions at once: live rover positions, fleet resources and one roll-up of every open alert.</p>
        </div>
      </div>

      {isLoading || !s ? <Skeleton height={110} /> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 20 }}>
          <Kpi label="Active missions" value={s.active_missions} sub="running on the surface" icon={Satellite} t="accent" />
          <Kpi label="Active rovers" value={s.active_rovers} sub={states.map(([k, n]) => `${n} ${humanize(k)}`).join(' · ') || 'none deployed'} icon={Bot} t="info" />
          <Kpi label="Need ground" value={s.rovers_needing_attention} sub={s.rovers_out_of_contact ? `${s.rovers_out_of_contact} out of contact · safe mode, stuck or comm lost` : 'safe mode, stuck, comm lost or out of contact'} icon={ShieldAlert} t={s.rovers_needing_attention ? 'cyan' : 'neutral'} />
          <Kpi label="Open alerts" value={s.pending_anomalies} sub={`${s.critical_anomalies} critical or high`} icon={TriangleAlert} t={s.critical_anomalies ? 'danger' : s.pending_anomalies ? 'warn' : 'neutral'} />
          <Kpi label="Science events" value={s.science_events} sub={`${s.samples_collected} samples · ${s.samples_analysed} analysed · ${s.opportunistic_detours} detours`} icon={FlaskConical} t="violet" />
          <Kpi label="Queued uplinks" value={s.queued_uplinks} sub="waiting for a comm window" icon={SatelliteDish} t={s.queued_uplinks ? 'warn' : 'neutral'} />
          <Kpi label="Fleet battery" value={s.mean_battery_pct == null ? '—' : `${s.mean_battery_pct.toFixed(0)}%`} sub="mean across active rovers" icon={BatteryMedium} t={s.mean_battery_pct == null ? 'neutral' : batteryTone(s.mean_battery_pct)} />
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 380px', gap: 16, alignItems: 'start' }}>
        <Panel>
          <PanelHeader title="Fleet overview map" icon={Globe2} meta={data ? `${data.missions.length} active` : undefined} />
          <div className="panel-body">
            {isLoading ? (
              <div className="fleet-grid">{[0, 1, 2].map(i => <Skeleton key={i} height={300} style={{ borderRadius: 12 }} />)}</div>
            ) : !data?.missions.length ? (
              <EmptyState icon={Satellite} title="No active missions"
                action={<Button variant="primary" onClick={() => navigate('/planner')}>Plan a mission</Button>}>
                Start a mission and deploy rovers to watch them here.
              </EmptyState>
            ) : (
              <div className="fleet-grid">
                {data.missions.map(m => <MissionTile key={m.mission_id} m={m} roverColors={colors.rovers} />)}
              </div>
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Alert roll-up" icon={TriangleAlert} meta={data ? `${data.alerts.length} open` : undefined}
            actions={
              <Segmented<AlertFilter> value={filter} onChange={setFilter} options={[
                { value: 'urgent', label: 'Critical & high' },
                { value: 'all', label: 'All' },
              ]} />
            } />
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {alerts.length === 0
              ? <EmptyState icon={TriangleAlert} title={filter === 'urgent' ? 'No critical alerts' : 'No open alerts'}>
                  {filter === 'urgent' && data?.alerts.length ? `${data.alerts.length} lower-severity alert${data.alerts.length === 1 ? '' : 's'} open.` : 'Every running mission is nominal.'}
                </EmptyState>
              : alerts.map(a => (
                <AlertRow key={a.anomaly_id} a={a} onOpen={() => navigate(`/missions/${a.mission_id}?tab=anomalies`)} />
              ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}
