import { formatDistanceToNowStrict } from 'date-fns';
import { ShieldCheck, Sparkles } from 'lucide-react';
import type { Anomaly, Rover } from '@/types';
import {
  ANOMALY_ICON, RESOLUTION_LABEL, SEVERITY_TONE, humanize, resolveActionLabel, tone, toneVar,
} from '@/theme/semantic';
import { Badge, Button, EmptyState } from '@/components/ui/primitives';

interface Props {
  anomalies: Anomaly[];
  maxVisible?: number;
  onResolve?: (id: string) => void;
  rovers?: Rover[];
  compact?: boolean;
}

export function AnomalyRow({ a, onResolve, onExplain, selected, roverName, compact }: {
  a: Anomaly; onResolve?: (id: string) => void; onExplain?: (id: string) => void; selected?: boolean;
  roverName?: string; compact?: boolean;
}) {
  const t = SEVERITY_TONE[a.severity] ?? 'neutral';
  const resolved = a.resolution !== 'pending';
  const Icon = ANOMALY_ICON[a.type] ?? ANOMALY_ICON.unknown;
  return (
    <div
      className="card"
      style={{
        ...tone(t),
        display: 'flex', gap: 10, alignItems: 'flex-start',
        borderLeft: `3px solid ${resolved ? 'var(--border-strong)' : toneVar(t)}`,
        opacity: resolved && !selected ? 0.62 : 1,
        ...(selected ? { outline: '1px solid var(--accent)', outlineOffset: -1 } : {}),
      }}
    >
      <div style={{
        width: 28, height: 28, borderRadius: 7, flexShrink: 0, display: 'grid', placeItems: 'center',
        color: resolved ? 'var(--text-muted)' : 'var(--tone)',
        background: resolved ? 'var(--surface-hover)' : 'color-mix(in srgb, var(--tone) 14%, transparent)',
      }}>
        <Icon size={15} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 650, textTransform: 'capitalize' }}>{humanize(a.type)}</span>
          <Badge tone={resolved ? 'neutral' : t}>{resolved ? RESOLUTION_LABEL[a.resolution] ?? a.resolution : a.severity}</Badge>
        </div>
        {!compact && <div className="sec" style={{ fontSize: 11.5, marginTop: 3 }}>{a.description}</div>}
        <div className="mono faint" style={{ fontSize: 10.5, marginTop: 4 }}>
          {roverName && <>{roverName} · </>}({a.x}, {a.y}) · {formatDistanceToNowStrict(new Date(a.detected_at), { addSuffix: true })}
          {a.resolved_at && <> · resolved {new Date(a.resolved_at).toLocaleTimeString()}</>}
        </div>
      </div>
      {onExplain && (
        <Button size="sm" variant="ghost" icon={Sparkles} onClick={() => onExplain(a.id)} style={{ flexShrink: 0 }}
          title="Ask Claude what happened and how to recover">
          Explain
        </Button>
      )}
      {!resolved && onResolve && (
        <Button size="sm" onClick={() => onResolve(a.id)} style={{ flexShrink: 0 }}>
          {resolveActionLabel(a.type)}
        </Button>
      )}
    </div>
  );
}

export function AnomalyAlert({ anomalies, maxVisible = 5, onResolve, rovers = [], compact }: Props) {
  const visible = anomalies.slice(0, maxVisible);
  if (visible.length === 0) {
    return (
      <EmptyState icon={ShieldCheck} title="All systems nominal">
        No active anomalies. Fault protection is monitoring every rover.
      </EmptyState>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {visible.map(a => (
        <AnomalyRow key={a.id} a={a} onResolve={onResolve} compact={compact}
          roverName={rovers.find(r => r.id === a.rover_id)?.name} />
      ))}
      {anomalies.length > maxVisible && (
        <div className="muted" style={{ fontSize: 11, textAlign: 'center' }}>+{anomalies.length - maxVisible} more</div>
      )}
    </div>
  );
}
