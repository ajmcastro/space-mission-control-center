import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Check, Construction, GitBranch, Shield, X, Battery, BatteryWarning } from 'lucide-react';
import type { Rover, AutonomyLevel, AegisProposal, UplinkResult } from '@/types';
import { simulationApi } from '@/services/api';
import { toast } from '@/store/uiStore';
import {
  INSTRUMENT_ICON, INSTRUMENT_LABEL, INSTRUMENT_STATUS_TONE,
  AUTONOMY_META, ROVER_STATE_TONE, batteryTone, humanize, roverColorVar, toneVar,
} from '@/theme/semantic';
import { Badge, Button, Callout, Meter, Segmented, Stat } from '@/components/ui/primitives';

interface Props {
  rover: Rover;
  index?: number;
  missionId?: string;
  selected?: boolean;
  onSelect?: () => void;
  children?: ReactNode;
}

const DEVIATION_OPTIONS = [0, 1, 2, 3, 4, 5];

function notifyQueued(result: UplinkResult, action: string) {
  if (!result.delivered) {
    toast({ tone: 'warn', title: `${action} queued`, body: 'Uplink window is closed. The command will be sent at the next window.' });
  }
}

export function RoverStatus({ rover, index = 0, missionId, selected, onSelect, children }: Props) {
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
          <Badge tone={stateTone}>{humanize(rover.state)}</Badge>
        </span>
      </div>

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
        <Meter value={rover.battery_pct} tone={bTone} segmented />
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
