import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Gauge } from 'lucide-react';
import type { MissionMetrics } from '@/types';
import { Badge, Checkbox, EmptyState, Meter, Panel, PanelHeader, Stat } from '@/components/ui/primitives';
import { MISSION_STATUS_TONE, adherenceTone, toneVar, uptimeTone, type Tone } from '@/theme/semantic';
import { KPI_HELP } from '@/lib/metrics';

type SortKey = 'name' | 'science' | 'adherence' | 'uptime' | 'coverage' | 'sciCoverage' | 'samples' | 'anomalies';

const VALUE: Record<SortKey, (m: MissionMetrics) => number | string | null> = {
  name: m => m.name.toLowerCase(),
  science: m => m.science_return_rate,
  adherence: m => m.plan_adherence_pct,
  uptime: m => m.uptime_pct,
  coverage: m => m.coverage_pct,
  sciCoverage: m => m.science_coverage_pct,
  samples: m => m.samples,
  anomalies: m => m.anomalies,
};

function Bar({ value, t, suffix = '%', max = 100, digits = 0 }: { value: number | null; t: Tone; suffix?: string; max?: number; digits?: number }) {
  if (value == null) return <span className="faint">—</span>;
  return (
    <span className="ops-bar">
      <Meter value={(value / max) * 100} tone={t} height={4} />
      <span className="mono" style={{ color: toneVar(t) }}>{value.toFixed(digits)}{suffix}</span>
    </span>
  );
}

function duration(s: number | null): string {
  if (s == null) return '—';
  return s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
}

/** Fleet-wide operations KPIs and a sortable per-mission table. */
export function OperationsMetrics({ metrics, onOpen }: { metrics: MissionMetrics[]; onOpen: (missionId: string) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'science', desc: true });
  const [showIdle, setShowIdle] = useState(false);

  const active = metrics.filter(m => m.has_activity);
  const fleet = useMemo(() => {
    const consumed = active.reduce((s, m) => s + m.battery_consumed, 0);
    const samples = active.reduce((s, m) => s + m.samples, 0);
    const executed = active.reduce((s, m) => s + m.executed_steps, 0);
    const onPlan = active.reduce((s, m) => s + m.on_plan_steps, 0);
    const roverS = active.reduce((s, m) => s + m.rover_seconds, 0);
    const downS = active.reduce((s, m) => s + m.downtime_seconds, 0);
    const visited = active.reduce((s, m) => s + m.cells_visited, 0);
    const cells = active.reduce((s, m) => s + m.total_cells, 0);
    const devs = active.reduce((s, m) => s + m.deviations.detours + m.deviations.hazard_reroutes + m.deviations.replans + m.deviations.recovery_moves, 0);
    return {
      science: consumed ? (samples * 1000) / consumed : null,
      adherence: executed ? (onPlan * 100) / executed : null,
      uptime: roverS ? ((roverS - downS) * 100) / roverS : null,
      coverage: cells ? (visited * 100) / cells : null,
      // Missions' grids differ in total science value, so the fleet figure is a plain mean.
      sciCoverage: (() => {
        const v = active.map(m => m.science_coverage_pct).filter((x): x is number => x != null);
        return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
      })(),
      samples, devs,
    };
  }, [active]);

  const rows = useMemo(() => {
    const list = showIdle ? metrics : active;
    const get = VALUE[sort.key];
    return [...list].sort((a, b) => {
      const va = get(a), vb = get(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const cmp = va < vb ? -1 : va > vb ? 1 : 0;
      return sort.desc ? -cmp : cmp;
    });
  }, [metrics, active, showIdle, sort]);

  const head = (key: SortKey, label: string, help?: string, align: 'left' | 'right' = 'left') => (
    <th style={{ textAlign: align }} title={help} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button onClick={() => setSort(s => ({ key, desc: s.key === key ? !s.desc : key !== 'name' }))}>
        {label}
        {sort.key === key && (sort.desc ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
      </button>
    </th>
  );

  return (
    <Panel>
      <PanelHeader
        title="Operations metrics"
        icon={Gauge}
        meta={`${active.length} of ${metrics.length} missions operating`}
        actions={<Checkbox label="Show missions without operations" checked={showIdle} onChange={setShowIdle} />}
      />
      <div className="panel-body">
        {active.length === 0 && !showIdle ? (
          <EmptyState icon={Gauge} title="No surface operations yet">
            Metrics appear once a rover executes its first command.
          </EmptyState>
        ) : (
          <>
            <div className="ops-summary">
              <span title={KPI_HELP.science}><Stat label="Fleet science return" tone="violet" value={fleet.science == null ? '—' : `${fleet.science.toFixed(1)} / charge`} /></span>
              <span title={KPI_HELP.adherence}><Stat label="Plan adherence" tone={adherenceTone(fleet.adherence)} value={fleet.adherence == null ? '—' : `${fleet.adherence.toFixed(0)}%`} /></span>
              <span title={KPI_HELP.uptime}><Stat label="Uptime" tone={uptimeTone(fleet.uptime)} value={fleet.uptime == null ? '—' : `${fleet.uptime.toFixed(1)}%`} /></span>
              <span title={KPI_HELP.coverage}><Stat label="Coverage" tone="info" value={fleet.coverage == null ? '—' : `${fleet.coverage.toFixed(0)}%`} /></span>
              <span title={`${KPI_HELP.scienceCoverage} (mean across missions)`}><Stat label="Science coverage" tone="violet" value={fleet.sciCoverage == null ? '—' : `${fleet.sciCoverage.toFixed(0)}%`} /></span>
              <Stat label="Samples" value={fleet.samples} />
              <span title="Detours, hazard reroutes, replans and recovery moves made onboard"><Stat label="Onboard deviations" value={fleet.devs} /></span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="dtable ops-table">
                <thead>
                  <tr>
                    {head('name', 'Mission')}
                    {head('science', 'Science / charge', KPI_HELP.science)}
                    {head('adherence', 'Plan adherence', KPI_HELP.adherence)}
                    {head('uptime', 'Uptime', KPI_HELP.uptime)}
                    {head('coverage', 'Coverage', KPI_HELP.coverage)}
                    {head('sciCoverage', 'Science cov.', KPI_HELP.scienceCoverage)}
                    {head('samples', 'Samples', undefined, 'right')}
                    {head('anomalies', 'Anomalies', 'Anomalies detected, and the mean time to resolve them', 'right')}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(m => (
                    <tr key={m.mission_id} data-idle={!m.has_activity} onClick={() => onOpen(m.mission_id)}
                      tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') onOpen(m.mission_id); }}>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, maxWidth: 260 }}>
                          <Badge tone={MISSION_STATUS_TONE[m.status] ?? 'neutral'}>{m.status}</Badge>
                          <span className="truncate" style={{ color: 'var(--text)', fontWeight: 600 }}>{m.name}</span>
                        </span>
                      </td>
                      <td><Bar value={m.science_return_rate} t="violet" suffix="" max={Math.max(10, ...metrics.map(x => x.science_return_rate ?? 0))} digits={1} /></td>
                      <td title={m.has_activity ? `${m.on_plan_steps} of ${m.executed_steps} commands on plan · ${m.deviations.detours} detours, ${m.deviations.hazard_reroutes} reroutes, ${m.deviations.replans} replans` : undefined}>
                        <Bar value={m.plan_adherence_pct} t={adherenceTone(m.plan_adherence_pct)} />
                      </td>
                      <td title={m.has_activity ? `${duration(m.downtime_seconds)} down of ${duration(m.rover_seconds)} rover time` : undefined}>
                        <Bar value={m.uptime_pct} t={uptimeTone(m.uptime_pct)} digits={m.uptime_pct != null && m.uptime_pct < 100 ? 1 : 0} />
                      </td>
                      <td title={m.coverage_pct != null ? `${m.cells_visited} of ${m.total_cells} cells visited · ${m.charted_pct ?? 0}% charted` : undefined}>
                        <Bar value={m.coverage_pct} t="info" />
                      </td>
                      <td><Bar value={m.science_coverage_pct} t="violet" /></td>
                      <td className="mono" style={{ textAlign: 'right' }}>{m.samples}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {m.anomalies}{m.mttr_seconds != null && <span className="faint"> · {duration(m.mttr_seconds)}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
