import { useEffect, useMemo, useState } from 'react';
import Markdown from 'react-markdown';
import {
  Wrench, SatelliteDish, Sparkles, Square, RefreshCw, CircleCheck, Activity, ListChecks, CircleAlert,
} from 'lucide-react';
import { useLLMExplain } from '@/hooks/useExplain';
import { useUplinkQueue } from '@/hooks/useComm';
import { UplinkEta } from '@/components/UplinkEta';
import { queuedToastBody } from '@/lib/uplink';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useInstrumentReport, useMaintainInstrument } from '@/hooks/useInstruments';
import { useUIStore, toast, type Command } from '@/store/uiStore';
import { Badge, Button, Callout, EmptyState, Kbd, Meter, Select, Stat } from '@/components/ui/primitives';
import {
  INSTRUMENT_ICON, INSTRUMENT_LABEL, INSTRUMENT_STATUS_TONE, toneVar, type Tone,
} from '@/theme/semantic';
import type { Anomaly, Instrument, InstrumentKind, InstrumentReport, Rover, UplinkCommand } from '@/types';

const PRIORITY_TONE: Record<string, Tone> = { high: 'danger', medium: 'warn', low: 'info' };
const BUSY = new Set(['moving', 'sampling', 'analysing']);
const DISABLED = new Set(['safe_mode', 'error', 'comm_lost', 'stuck']);

function clock(iso: string | null): string {
  return iso ? new Date(iso).toISOString().slice(11, 19) : '—';
}

export function InstrumentsTab({ missionId, rovers, roverColors, anomalies }: {
  missionId: string; rovers: Rover[]; roverColors: Record<string, string>; anomalies: Anomaly[];
}) {
  const [roverId, setRoverId] = useState<string | null>(rovers[0]?.id ?? null);
  useEffect(() => { if (!roverId && rovers[0]) setRoverId(rovers[0].id); }, [rovers, roverId]);
  const rover = rovers.find(r => r.id === roverId) ?? rovers[0];
  const { data: report } = useInstrumentReport(rover?.id ?? null);
  const { data: queue = [] } = useUplinkQueue(missionId);
  const maintainMut = useMaintainInstrument(missionId);
  const brief = useLLMExplain('instruments', rover?.id ?? null);
  useEffect(() => { brief.reset(); }, [rover?.id]);  // a brief belongs to one rover

  const queued = useMemo(() => new Map(queue
    .filter(q => q.kind === 'instrument_maintenance' && !q.delivered && q.rover_id === rover?.id)
    .map(q => [String(q.payload.instrument), q] as const)), [queue, rover?.id]);
  const faults = useMemo(
    () => anomalies.filter(a => a.type === 'sensor_fault' && a.rover_id === rover?.id).slice().reverse(),
    [anomalies, rover?.id],
  );

  const blocker = (inst: Instrument): string | null => {
    if (!rover || !report) return 'Loading';
    if (queued.has(inst.kind)) return 'Already queued for the next uplink window';
    if (DISABLED.has(rover.state)) return `Rover is ${rover.state.replace('_', ' ')}; recover it first`;
    if (BUSY.has(rover.state)) return 'Rover must be parked; wait until it is idle';
    if (rover.battery < report.maintenance_cost) return `Needs ${report.maintenance_cost} battery units`;
    if (inst.health >= inst.ceiling) return 'Already at its recoverable ceiling';
    return null;
  };

  const recalibrate = (kind: InstrumentKind) => {
    if (!rover) return;
    maintainMut.mutate({ roverId: rover.id, kind }, {
      onSuccess: r => {
        const res = r.result as { maintained?: boolean; reason?: string; health_after?: number } | null;
        if (!r.delivered) {
          toast({ tone: 'warn', icon: SatelliteDish, title: `${INSTRUMENT_LABEL[kind]} recalibration queued`, body: queuedToastBody(r.uplink) });
        } else if (res?.maintained) {
          toast({ tone: 'ok', icon: Wrench, title: `${INSTRUMENT_LABEL[kind]} recalibrated`, body: `${rover.name}: health now ${res.health_after?.toFixed(0)} %.` });
        } else {
          toast({ tone: 'danger', icon: CircleAlert, title: 'Recalibration refused onboard', body: res?.reason ?? 'Unknown reason' });
        }
      },
      onError: (e: unknown) => {
        const detail = (e as { response?: { data?: { detail?: string } } }).response?.data?.detail;
        toast({ tone: 'danger', icon: CircleAlert, title: 'Cannot recalibrate', body: detail ?? 'Request failed' });
      },
    });
  };

  // Keyboard + palette
  useHotkeys({ i: () => { if (rover && !brief.loading) brief.trigger(); } });
  const registerCommands = useUIStore(s => s.registerCommands);
  const unregisterCommands = useUIStore(s => s.unregisterCommands);
  useEffect(() => {
    if (!rover || !report) return;
    const cmds: Command[] = [
      ...report.instruments.map(inst => ({
        id: `maintain-${inst.kind}`, group: 'Instruments', label: `Recalibrate ${rover.name} ${INSTRUMENT_LABEL[inst.kind].toLowerCase()}`,
        icon: Wrench, disabled: !!blocker(inst), run: () => recalibrate(inst.kind),
      })),
      { id: 'instruments-brief', group: 'Instruments', label: `Maintenance brief for ${rover.name} from Claude`, icon: Sparkles, shortcut: ['I'], run: () => brief.trigger() },
    ];
    registerCommands('instruments', cmds);
    return () => unregisterCommands('instruments');
  }, [rover, report, queued]);

  if (!rover) {
    return <EmptyState icon={Activity} title="No rovers deployed">Deploy a rover to track its instrument health.</EmptyState>;
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(320px, 1fr)', minHeight: 0, height: '100%' }}>
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
          {rovers.length > 1 && (
            <Select compact value={rover.id} onChange={e => setRoverId(e.target.value)} style={{ width: 170 }} aria-label="Rover">
              {rovers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          )}
          <span className="muted" style={{ fontSize: 11.5, marginLeft: 'auto' }}>
            Recalibration needs the rover parked, costs {report?.maintenance_cost ?? '—'} battery and is sent through the uplink window
          </span>
        </div>

        <div style={{ overflow: 'auto', flex: 1, padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="instrument-grid">
            {(report?.instruments ?? rover.instruments).map(inst => (
              <InstrumentCard key={inst.kind} inst={inst} report={report} blocker={blocker(inst)}
                queued={queued.get(inst.kind)} busy={maintainMut.isPending} onRecalibrate={() => recalibrate(inst.kind)} />
            ))}
          </div>

          {rovers.length > 1 && (
            <section className="sample-section">
              <div className="eyebrow">Fleet instrument health</div>
              <table className="dtable fleet-health">
                <thead><tr><th>Rover</th>{(['camera', 'drill', 'spectrometer'] as InstrumentKind[]).map(k => <th key={k}>{INSTRUMENT_LABEL[k]}</th>)}<th style={{ textAlign: 'right' }}>Faults</th></tr></thead>
                <tbody>
                  {rovers.map(r => (
                    <tr key={r.id} onClick={() => setRoverId(r.id)} aria-selected={r.id === rover.id} style={{ cursor: 'pointer' }}>
                      <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 8, height: 8, borderRadius: 2, background: roverColors[r.id] }} />{r.name}
                      </span></td>
                      {r.instruments.map(i => (
                        <td key={i.kind}>
                          <span className="instrument-mini">
                            <Meter value={i.health} tone={INSTRUMENT_STATUS_TONE[i.status]} height={4} />
                            <span className="mono" style={{ color: toneVar(INSTRUMENT_STATUS_TONE[i.status]), width: 26, textAlign: 'right' }}>{i.health.toFixed(0)}</span>
                          </span>
                        </td>
                      ))}
                      <td className="mono" style={{ textAlign: 'right' }}>{r.instruments.reduce((n, i) => n + i.faults, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className="sample-section">
            <div className="eyebrow">Sensor faults · {rover.name}</div>
            {faults.length === 0
              ? <span className="muted" style={{ fontSize: 12 }}>No sensor faults recorded. Instruments only fault once they are degraded.</span>
              : faults.slice(0, 12).map(a => {
                const Icon = a.instrument ? INSTRUMENT_ICON[a.instrument] : CircleAlert;
                return (
                  <div key={a.id} className="deviation-row">
                    <span className="mono faint">{clock(a.detected_at)}</span>
                    <Icon size={13} style={{ color: 'var(--c-warn)', flexShrink: 0 }} />
                    <span className="sec truncate" title={a.description}>{a.description}</span>
                    <span className="mono muted" style={{ marginLeft: 'auto' }}>({a.x},{a.y})</span>
                  </div>
                );
              })}
          </section>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: '1px solid var(--border)' }}>
          <ListChecks size={14} style={{ color: 'var(--accent)' }} />
          <span style={{ fontWeight: 650 }}>Maintenance</span>
          <span style={{ marginLeft: 'auto' }}>
            {brief.loading
              ? <Button size="sm" tone="warn" icon={Square} onClick={brief.reset}>Stop</Button>
              : <Button size="sm" variant="primary" icon={brief.text ? RefreshCw : Sparkles} onClick={brief.trigger}>{brief.text ? 'Regenerate' : 'Ask Claude'}</Button>}
          </span>
        </div>
        <div style={{ overflow: 'auto', flex: 1, padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <section className="sample-section">
            <div className="eyebrow">Recommended actions</div>
            {!report?.recommendations.length
              ? <Callout tone="ok" icon={CircleCheck}>All instruments nominal. No maintenance needed yet.</Callout>
              : report.recommendations.map((r, i) => {
                const Icon = INSTRUMENT_ICON[r.instrument];
                return (
                  <div key={i} className="recommendation" style={{ ['--tone' as string]: toneVar(PRIORITY_TONE[r.priority]) }}>
                    <Icon size={15} style={{ color: 'var(--tone)', flexShrink: 0, marginTop: 1 }} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 650, fontSize: 12.5 }}>{r.action}</div>
                      <div className="muted" style={{ fontSize: 11.5 }}>{r.reason}</div>
                    </div>
                    <Badge tone={PRIORITY_TONE[r.priority]}>{r.priority}</Badge>
                  </div>
                );
              })}
          </section>

          <section className="sample-section">
            <div className="eyebrow">Claude maintenance brief</div>
            {brief.error && <p style={{ color: 'var(--c-danger)', margin: 0, fontSize: 12 }}>{brief.error}</p>}
            {!brief.text && !brief.loading && !brief.error && (
              <span className="muted" style={{ fontSize: 12 }}>
                Claude reads {rover.name}'s instrument health, fault history and remaining objectives, then recommends what to recalibrate, when, and what to avoid until then. Press <Kbd>I</Kbd>.
              </span>
            )}
            {brief.text && (
              <div className="prose">
                <Markdown>{brief.text}</Markdown>
                {brief.loading
                  ? <span style={{ color: 'var(--accent)' }}>▌</span>
                  : <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, borderTop: '1px solid var(--border)', paddingTop: 8, marginTop: 10 }}>
                      <CircleCheck size={13} style={{ color: 'var(--c-ok)' }} /> Brief complete
                    </div>}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function InstrumentCard({ inst, report, blocker, queued, busy, onRecalibrate }: {
  inst: Instrument; report: InstrumentReport | undefined; blocker: string | null; queued: UplinkCommand | undefined; busy: boolean;
  onRecalibrate: () => void;
}) {
  const Icon = INSTRUMENT_ICON[inst.kind];
  const t = INSTRUMENT_STATUS_TONE[inst.status];
  const chance = report?.fault_chance[inst.kind] ?? 0;
  const left = report?.uses_until_degraded[inst.kind];
  return (
    <div className="instrument-card" style={{ ['--tone' as string]: toneVar(t) }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="instrument-icon"><Icon size={16} /></span>
        <span style={{ fontWeight: 650 }}>{INSTRUMENT_LABEL[inst.kind]}</span>
        <span style={{ marginLeft: 'auto' }}><Badge tone={t}>{inst.status}</Badge></span>
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
        <span className="mono instrument-health">{inst.health.toFixed(0)}<small>%</small></span>
        <span className="muted mono" style={{ fontSize: 11 }}>of {inst.ceiling.toFixed(0)} % ceiling</span>
      </div>
      <div className="health-track">
        <Meter value={inst.health} tone={t} height={7} />
        {report && <>
          <span className="health-mark" style={{ left: `${report.degraded_threshold}%` }} title={`Degraded below ${report.degraded_threshold} %`} />
          <span className="health-mark" data-critical style={{ left: `${report.offline_threshold}%` }} title={`Offline at ${report.offline_threshold} %`} />
        </>}
        {inst.ceiling < 100 && <span className="health-ceiling" style={{ left: `${inst.ceiling}%` }} title="Recoverable ceiling" />}
      </div>
      <div className="instrument-stats">
        <Stat label="Uses" value={inst.uses} />
        <Stat label="Faults" value={inst.faults} tone={inst.faults ? 'warn' : undefined} />
        <Stat label="Risk" value={`${(chance * 100).toFixed(0)}%`} tone={chance > 0 ? 'warn' : undefined} />
        <Stat label="Recals" value={inst.maintenance_count} />
      </div>
      <div className="muted mono" style={{ fontSize: 10.5 }}>
        {inst.status === 'nominal' && left != null ? `~${left} uses to degraded · ` : ''}last used {clock(inst.last_used_at)}
      </div>
      {queued
        ? <Badge tone="warn" icon={SatelliteDish}>recalibration queued · <UplinkEta uplink={queued} /></Badge>
        : (
          <span title={blocker ?? 'Restore health up to the recoverable ceiling'}>
            <Button size="sm" block icon={Wrench} tone={inst.status === 'nominal' ? undefined : t}
              disabled={!!blocker || busy} onClick={onRecalibrate}>
              Recalibrate
            </Button>
          </span>
        )}
    </div>
  );
}
