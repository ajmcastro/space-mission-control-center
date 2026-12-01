import { useMemo, useState } from 'react';
import { FilterX, ShieldCheck, Sparkles } from 'lucide-react';
import { AnomalyRow } from '@/components/AnomalyAlert';
import { ClaudeBrief } from '@/components/ClaudeBrief';
import { useLLMExplain } from '@/hooks/useExplain';
import { useCommandSet } from '@/hooks/useCommandSet';
import { useHotkeys } from '@/hooks/useHotkeys';
import { Button, EmptyState, Select } from '@/components/ui/primitives';
import { SEVERITY_ORDER, humanize } from '@/theme/semantic';
import type { Anomaly, Rover } from '@/types';

type Sort = 'time_desc' | 'time_asc' | 'severity';
type Status = 'all' | 'pending' | 'resolved';

export function AnomaliesTab({ anomalies, rovers, onResolve, onDismissAll, dismissing }: {
  anomalies: Anomaly[]; rovers: Rover[];
  onResolve: (id: string) => void; onDismissAll: () => void; dismissing: boolean;
}) {
  const [sort, setSort] = useState<Sort>('time_desc');
  const [status, setStatus] = useState<Status>('all');
  const [type, setType] = useState('all');
  const [severity, setSeverity] = useState('all');
  const [rover, setRover] = useState('all');
  const [explainId, setExplainId] = useState<string | null>(null);
  const brief = useLLMExplain('anomaly', explainId);

  const types = useMemo(() => Array.from(new Set(anomalies.map(a => a.type))), [anomalies]);
  const pendingCount = anomalies.filter(a => a.resolution === 'pending').length;
  const filtered = useMemo(() => anomalies
    .filter(a => status === 'all' || (status === 'pending') === (a.resolution === 'pending'))
    .filter(a => type === 'all' || a.type === type)
    .filter(a => severity === 'all' || a.severity === severity)
    .filter(a => rover === 'all' || a.rover_id === rover)
    .sort((a, b) => {
      if (sort === 'severity') return (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
      return sort === 'time_desc' ? b.detected_at.localeCompare(a.detected_at) : a.detected_at.localeCompare(b.detected_at);
    }), [anomalies, status, type, severity, rover, sort]);

  const filtering = status !== 'all' || type !== 'all' || severity !== 'all' || rover !== 'all';
  const explained = anomalies.find(a => a.id === explainId) ?? null;
  // The anomaly to explain from the keyboard or the palette: the selected one, else the newest active one.
  const target = explained ?? [...anomalies].filter(a => a.resolution === 'pending')
    .sort((a, b) => b.detected_at.localeCompare(a.detected_at))[0] ?? null;
  const explain = (id: string) => {
    setExplainId(id);
    brief.trigger(id);
  };
  useHotkeys({ i: () => { if (target && !brief.loading) explain(target.id); } });
  useCommandSet('anomalies', [
    { id: 'anomaly-explain', group: 'Anomalies', label: target ? `Explain the ${humanize(target.type)} anomaly with Claude` : 'Explain an anomaly with Claude',
      icon: Sparkles, shortcut: ['I'], disabled: !target, run: () => target && explain(target.id) },
  ]);
  const roverName = (id: string | null | undefined) => rovers.find(r => r.id === id)?.name;

  const bySeverity = (['critical', 'high', 'medium', 'low'] as const).map(s => [s, anomalies.filter(a => a.severity === s).length] as const);

  if (anomalies.length === 0) {
    return <EmptyState icon={ShieldCheck} title="No anomalies recorded">Fault protection has not detected any issues on this mission.</EmptyState>;
  }

  return (
    <div className="anomalies-layout">
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 14px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
          <Select compact value={sort} onChange={e => setSort(e.target.value as Sort)} style={{ width: 130 }} aria-label="Sort">
            <option value="time_desc">Newest first</option>
            <option value="time_asc">Oldest first</option>
            <option value="severity">By severity</option>
          </Select>
          <Select compact value={status} onChange={e => setStatus(e.target.value as Status)} style={{ width: 130 }} aria-label="Status">
            <option value="all">Any status</option>
            <option value="pending">Active only</option>
            <option value="resolved">Resolved only</option>
          </Select>
          <Select compact value={severity} onChange={e => setSeverity(e.target.value)} style={{ width: 130 }} aria-label="Severity">
            <option value="all">Any severity</option>
            {bySeverity.map(([s, n]) => <option key={s} value={s}>{s} ({n})</option>)}
          </Select>
          <Select compact value={type} onChange={e => setType(e.target.value)} style={{ width: 150 }} aria-label="Type">
            <option value="all">Any type</option>
            {types.map(t => <option key={t} value={t}>{humanize(t)}</option>)}
          </Select>
          {rovers.length > 1 && (
            <Select compact value={rover} onChange={e => setRover(e.target.value)} style={{ width: 150 }} aria-label="Rover">
              <option value="all">Any rover</option>
              {rovers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          )}
          {filtering && (
            <Button size="sm" variant="ghost" icon={FilterX} onClick={() => { setStatus('all'); setType('all'); setSeverity('all'); setRover('all'); }}>Clear</Button>
          )}
          <span className="mono muted" style={{ marginLeft: 'auto', fontSize: 11 }}>{filtered.length} shown · {pendingCount} active</span>
          {pendingCount > 1 && (
            <Button size="sm" tone="danger" onClick={onDismissAll} disabled={dismissing}>{dismissing ? 'Dismissing…' : 'Dismiss all active'}</Button>
          )}
        </div>
        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 6, overflow: 'auto' }}>
          {filtered.length === 0
            ? <EmptyState icon={FilterX} title="No anomalies match the filters" />
            : filtered.map(a => (
              <AnomalyRow key={a.id} a={a} onResolve={onResolve} onExplain={explain} selected={a.id === explainId}
                roverName={roverName(a.rover_id)} />
            ))}
        </div>
      </div>
      <ClaudeBrief
        llm={brief}
        title={explained ? `Claude · ${humanize(explained.type)}` : 'Claude'}
        extra={explained && (
          <span className="mono muted" style={{ fontSize: 11 }}>
            {roverName(explained.rover_id) && <>{roverName(explained.rover_id)} · </>}({explained.x}, {explained.y})
          </span>
        )}
        action="Explain"
        disabled={!explained}
        emptyTitle={explained ? `Ask Claude about this ${humanize(explained.type)} anomaly` : 'Pick an anomaly to explain'}
        emptyText={explained
          ? 'Claude reads the anomaly, what the rover was doing around it, its state now and its anomaly history, then explains what happened, what fault protection did and how to recover.'
          : 'Press Explain on any anomaly (or I for the newest active one). Claude explains what happened, what fault protection did and the recovery steps, choosing only real ground actions.'}
        doneLabel="Explanation complete"
      />
    </div>
  );
}
