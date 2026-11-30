import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Check, Construction, GitBranch, Shield, X, Battery, BatteryWarning, Moon, Package, SatelliteDish, TriangleAlert, WifiOff } from 'lucide-react';
import type { Rover, AutonomyLevel, AegisProposal, UplinkResult, ContactStatus } from '@/types';
import { simulationApi } from '@/services/api';
import { useUplinkQueue } from '@/hooks/useComm';
import { useContact } from '@/hooks/useContact';
import { useNow } from '@/hooks/useNow';
import { UplinkEta } from '@/components/UplinkEta';
import { UPLINK_KIND_LABEL, formatSilence, queuedToastBody } from '@/lib/uplink';
import { toast } from '@/store/uiStore';
import {
  INSTRUMENT_ICON, INSTRUMENT_LABEL, INSTRUMENT_STATUS_TONE,
  AUTONOMY_META, ROVER_STATE_TONE, batteryTone, humanize, roverColorVar, toneVar,
} from '@/theme/semantic';
import { Badge, Button, Callout, Meter, Segmented, Select, Stat } from '@/components/ui/primitives';

interface Props {
  rover: Rover;
  index?: number;
  missionId?: string;
  selected?: boolean;
  onSelect?: () => void;
  children?: ReactNode;
  /** Samples occupying the rover's cache (collected, analysing or analysed; archiving frees a slot). */
  samplesHeld?: number;
}

const DEVIATION_OPTIONS = [0, 1, 2, 3, 4, 5];
const STEPS_PER_SOL = [10, 15, 20, 30, 40];
const RESERVES = [10, 15, 20, 30];

/** "no telemetry since 7:44:02 PM (0:44 ago)", ticking every second. */
function SilenceSince({ contact }: { contact: ContactStatus }) {
  const now = useNow();
  if (!contact.last_heard_at) return <>no telemetry received yet</>;
  const at = new Date(contact.last_heard_at);
  return <>no telemetry since {at.toLocaleTimeString()} (<span className="mono">{formatSilence((now - at.getTime()) / 1000)}</span> ago)</>;
}

function notifyQueued(result: UplinkResult, action: string) {
  if (!result.delivered) {
    toast({ tone: 'warn', icon: SatelliteDish, title: `${action} queued`, body: queuedToastBody(result.uplink) });
  }
}

export function RoverStatus({ rover, index = 0, missionId, selected, onSelect, children, samplesHeld = 0 }: Props) {
  const qc = useQueryClient();
  const stateTone = ROVER_STATE_TONE[rover.state] ?? 'neutral';
  const bTone = batteryTone(rover.battery_pct);
  const BatteryIcon = rover.battery_pct > 20 ? Battery : BatteryWarning;

  const setAutonomy = useMutation({
    mutationFn: (level: AutonomyLevel) => simulationApi.setAutonomy(rover.id, level),
    onSuccess: (result) => {
      notifyQueued(result, 'Autonomy change');
      qc.invalidateQueries({ queryKey: ['rovers'] });
      qc.invalidateQueries({ queryKey: ['simulation-status'] });
      qc.invalidateQueries({ queryKey: ['comm-queue', missionId] });
    },
  });

  const setBudget = useMutation({
    mutationFn: (budget: number) => simulationApi.setDeviationBudget(rover.id, budget),
    onSuccess: (result) => {
      notifyQueued(result, 'Deviation budget change');
      qc.invalidateQueries({ queryKey: ['rovers'] });
      qc.invalidateQueries({ queryKey: ['comm-queue', missionId] });
    },
  });

  const setResources = useMutation({
    mutationFn: (b: { max_steps_per_sol?: number; battery_reserve_pct?: number }) => simulationApi.setResourceBudget(rover.id, b),
    onSuccess: (result) => {
      notifyQueued(result, 'Resource budget change');
      qc.invalidateQueries({ queryKey: ['rovers'] });
      qc.invalidateQueries({ queryKey: ['comm-queue', missionId] });
    },
  });
  const { budget, sol_state: sol } = rover;
  const cacheFull = samplesHeld >= budget.sample_slots;

  // AEGIS proposals only exist in supervised mode.
  const { data: proposal } = useQuery<AegisProposal>({
    queryKey: ['aegis-proposal', rover.id],
    queryFn: () => simulationApi.getAegisProposal(rover.id),
    enabled: rover.autonomy_level === 'supervised',
    refetchInterval: 3000,
  });

  const approveProposal = useMutation({
    mutationFn: () => simulationApi.approveAegisProposal(rover.id, missionId ?? ''),
    onSuccess: (result) => {
      notifyQueued(result, 'AEGIS approval');
      if (result.delivered) toast({ tone: 'violet', icon: Bot, title: 'AEGIS target approved', body: `${rover.name} is heading to the proposed target.` });
      qc.invalidateQueries({ queryKey: ['aegis-proposal', rover.id] });
      qc.invalidateQueries({ queryKey: ['rovers'] });
      qc.invalidateQueries({ queryKey: ['mission'] });
      qc.invalidateQueries({ queryKey: ['comm-queue', missionId] });
    },
  });

  const rejectProposal = useMutation({
    mutationFn: () => simulationApi.rejectAegisProposal(rover.id),
    onSuccess: (result) => {
      notifyQueued(result, 'AEGIS rejection');
      qc.invalidateQueries({ queryKey: ['aegis-proposal', rover.id] });
      qc.invalidateQueries({ queryKey: ['comm-queue', missionId] });
    },
  });

  const { data: queue = [] } = useUplinkQueue(missionId ?? '');
  const myQueue = queue.filter(u => u.rover_id === rover.id);
  const { data: contacts = [] } = useContact(missionId ?? '');
  const contact = contacts.find(c => c.rover_id === rover.id);

  const color = roverColorVar(index);

  return (
    <div
      className="card"
      onClick={onSelect}
      style={{
        padding: 12, display: 'flex', flexDirection: 'column', gap: 10,
        cursor: onSelect ? 'pointer' : undefined,
        borderColor: selected ? `color-mix(in srgb, ${color} 55%, transparent)` : undefined,
        boxShadow: selected ? `0 0 0 1px color-mix(in srgb, ${color} 35%, transparent)` : undefined,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ width: 10, height: 10, borderRadius: 3, background: color, flexShrink: 0 }} />
        <span style={{ fontWeight: 650, fontSize: 13, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rover.name}</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
          {rover.hazard_reroutes > 0 && (
            <span title="Times this rover changed route to avoid a hazard on the shared map">
              <Badge tone="orange" icon={Construction}>{rover.hazard_reroutes}</Badge>
            </span>
          )}
          {contact?.out_of_contact && <Badge tone="danger" icon={WifiOff}>no contact</Badge>}
          <Badge tone={stateTone}>{humanize(rover.state)}</Badge>
        </span>
      </div>

      {contact?.out_of_contact && (
        <Callout tone="danger" icon={WifiOff}>
          <b>Out of contact:</b> <SilenceSince contact={contact} />.
          <div style={{ opacity: 0.8, marginTop: 2 }}>
            {contact.recovery_uplink_id ? 'A recovery command is queued for the next uplink window.' : 'A recovery command was sent; waiting to hear from the rover.'}
          </div>
        </Callout>
      )}

      {myQueue.length > 0 && (
        <div className="uplink-list" onClick={e => e.stopPropagation()}>
          {myQueue.map(u => (
            <div key={u.id} className="uplink-row">
              <SatelliteDish size={12} />
              <span className="truncate">{UPLINK_KIND_LABEL[u.kind]}</span>
              <span className="uplink-eta"><UplinkEta uplink={u} /></span>
            </div>
          ))}
        </div>
      )}

      {rover.state === 'safe_mode' && rover.safe_mode_reason && (
        <Callout tone="cyan" icon={Shield}>
          <b>Safe mode:</b> {rover.safe_mode_reason}
          <div style={{ opacity: 0.8, marginTop: 2 }}>Resolve the anomaly to restore operations.</div>
        </Callout>
      )}

      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5 }}>
          <BatteryIcon size={13} style={{ color: toneVar(bTone) }} />
          <span className="eyebrow" style={{ fontSize: 9.5 }}>Battery</span>
          <span className="mono" style={{ marginLeft: 'auto', fontWeight: 700, color: toneVar(bTone) }}>{rover.battery_pct.toFixed(1)}%</span>
        </div>
        <div style={{ position: 'relative' }}>
          <Meter value={rover.battery_pct} tone={bTone} segmented />
          <span className="reserve-mark" style={{ left: `${budget.battery_reserve_pct}%` }} title={`Battery reserve ${budget.battery_reserve_pct}%: activities that would dip below it wait for a recharge`} />
        </div>
      </div>

      {rover.state === 'charging' && (
        <Callout tone="violet" icon={Moon}>
          <b>Resting at the end of sol {sol.sol}</b>: recharging before the next sol.
        </Callout>
      )}

      <div className="resource-row" onClick={e => e.stopPropagation()}>
        <span className="resource-chip" title={`${sol.rests} rest/charge phase${sol.rests === 1 ? '' : 's'} so far · ${sol.deferrals} deferral${sol.deferrals === 1 ? '' : 's'} · ${sol.refusals} refusal${sol.refusals === 1 ? '' : 's'}`}>
          <Moon size={11} /> Sol {sol.sol}
        </span>
        <span className="resource-meter" title={`Drive steps this sol: ${sol.steps_this_sol} of ${budget.max_steps_per_sol}`}>
          <Meter value={(sol.steps_this_sol / budget.max_steps_per_sol) * 100} tone="violet" height={4} />
          <span className="mono">{sol.steps_this_sol}/{budget.max_steps_per_sol}</span>
        </span>
        <span className="resource-chip" style={{ color: cacheFull ? 'var(--c-warn)' : undefined }}
          title={cacheFull ? 'Sample cache full: sampling is refused until a sample is archived' : `Sample cache: ${samplesHeld} of ${budget.sample_slots} slots used`}>
          <Package size={11} /> {samplesHeld}/{budget.sample_slots}
        </span>
        {sol.anomaly_limit > 0 && sol.anomalies_this_sol > 0 && (
          <span className="resource-chip"
            style={{ color: sol.anomalies_this_sol >= sol.anomaly_limit ? 'var(--c-danger)' : sol.anomalies_this_sol === sol.anomaly_limit - 1 ? 'var(--c-warn)' : undefined }}
            title={`Anomalies this sol (medium severity or worse): ${sol.anomalies_this_sol} of ${sol.anomaly_limit}. Reaching ${sol.anomaly_limit} puts the rover in safe mode until ground reviews them; the count restarts every sol.`}>
            <TriangleAlert size={11} /> {sol.anomalies_this_sol}/{sol.anomaly_limit}
          </span>
        )}
      </div>
      <div className="resource-edit" onClick={e => e.stopPropagation()}>
        <label>
          <span className="eyebrow" style={{ fontSize: 9 }}>Steps / sol</span>
          <Select compact value={String(budget.max_steps_per_sol)} disabled={setResources.isPending}
            onChange={e => setResources.mutate({ max_steps_per_sol: Number(e.target.value) })} aria-label="Drive steps per sol">
            {[...new Set([...STEPS_PER_SOL, budget.max_steps_per_sol])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}</option>)}
          </Select>
        </label>
        <label>
          <span className="eyebrow" style={{ fontSize: 9 }}>Reserve</span>
          <Select compact value={String(budget.battery_reserve_pct)} disabled={setResources.isPending}
            onChange={e => setResources.mutate({ battery_reserve_pct: Number(e.target.value) })} aria-label="Battery reserve">
            {[...new Set([...RESERVES, budget.battery_reserve_pct])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}%</option>)}
          </Select>
        </label>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
        <Stat label="Position" value={`${rover.x}, ${rover.y}`} />
        <Stat label="Steps" value={rover.steps_taken} />
        <Stat label="Samples" value={rover.samples_collected} />
      </div>

      <div className="instrument-strip" title="Instrument health: see the Instruments tab for maintenance">
        {rover.instruments.map(inst => {
          const Icon = INSTRUMENT_ICON[inst.kind];
          const t = INSTRUMENT_STATUS_TONE[inst.status];
          return (
            <div key={inst.kind} className="instrument-mini" aria-label={`${INSTRUMENT_LABEL[inst.kind]} ${inst.health.toFixed(0)} %, ${inst.status}`}>
              <Icon size={11} style={{ color: toneVar(t), flexShrink: 0 }} />
              <Meter value={inst.health} tone={t} height={4} />
              <span className="mono" style={{ color: toneVar(t) }}>{inst.health.toFixed(0)}</span>
            </div>
          );
        })}
      </div>

      <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span className="eyebrow" style={{ fontSize: 9.5 }}>Autonomy</span>
          {rover.aegis_objectives_generated > 0 && (
            <span style={{ marginLeft: 'auto' }}><Badge tone="violet" icon={Bot}>{rover.aegis_objectives_generated} auto</Badge></span>
          )}
        </div>
        <Segmented<AutonomyLevel>
          block
          value={rover.autonomy_level}
          disabled={setAutonomy.isPending}
          onChange={lvl => setAutonomy.mutate(lvl)}
          options={(Object.keys(AUTONOMY_META) as AutonomyLevel[]).map(lvl => ({
            value: lvl, label: AUTONOMY_META[lvl].label, tone: AUTONOMY_META[lvl].tone, title: AUTONOMY_META[lvl].blurb,
          }))}
        />
        <span className="muted" style={{ fontSize: 11 }}>{AUTONOMY_META[rover.autonomy_level].blurb}</span>
      </div>

      <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span className="eyebrow" style={{ fontSize: 9.5 }}>Opportunistic science</span>
          {rover.opportunistic_detours > 0 && (
            <span style={{ marginLeft: 'auto' }}><Badge tone="violet" icon={GitBranch}>{rover.opportunistic_detours} detour{rover.opportunistic_detours === 1 ? '' : 's'}</Badge></span>
          )}
        </div>
        <Segmented<string>
          block
          value={String(rover.deviation_budget)}
          disabled={setBudget.isPending}
          onChange={v => setBudget.mutate(Number(v))}
          options={DEVIATION_OPTIONS.map(n => ({
            value: String(n), label: n === 0 ? 'Off' : `${n}`, tone: n === 0 ? 'neutral' : 'violet',
            title: n === 0 ? 'Never leave the planned route' : `Stray up to ${n} cell${n === 1 ? '' : 's'} off the route`,
          }))}
        />
        <span className="muted" style={{ fontSize: 11 }}>
          {rover.deviation_budget === 0
            ? 'Sticks to the planned route'
            : `May detour up to ${rover.deviation_budget} cell${rover.deviation_budget === 1 ? '' : 's'} for a sample or feature`}
        </span>
      </div>

      {proposal?.pending && (
        <div onClick={e => e.stopPropagation()}>
          <Callout tone="violet" icon={Bot}>
            <div style={{ fontWeight: 650 }}>AEGIS target proposal</div>
            <div className="mono" style={{ marginTop: 2 }}>({proposal.x}, {proposal.y}) · score {proposal.score?.toFixed(3)}</div>
            <div style={{ opacity: 0.85, marginTop: 2 }}>{proposal.reason}</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <Button size="sm" tone="ok" icon={Check} onClick={() => approveProposal.mutate()} disabled={approveProposal.isPending || !missionId}>
                {approveProposal.isPending ? 'Sending…' : 'Approve'}
              </Button>
              <Button size="sm" tone="danger" icon={X} onClick={() => rejectProposal.mutate()} disabled={rejectProposal.isPending}>
                Reject
              </Button>
            </div>
          </Callout>
        </div>
      )}

      {children && <div onClick={e => e.stopPropagation()}>{children}</div>}
    </div>
  );
}
