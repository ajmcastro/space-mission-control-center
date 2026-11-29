import { useEffect, useRef } from 'react';
import { CheckCircle2, GitBranch, Shield, Target } from 'lucide-react';
import { toast } from '@/store/uiStore';
import { ANOMALY_ICON, SEVERITY_TONE, humanize } from '@/theme/semantic';
import type { Anomaly, Mission, Rover } from '@/types';

/**
 * Raises toasts for events the operator should notice without watching every panel:
 * new anomalies, rovers entering safe mode, opportunistic detours, completed objectives and mission completion.
 * The first loaded snapshot is the baseline, so opening a mission never replays old events as toasts.
 */
export function useMissionNotifications(
  mission: Mission | undefined, rovers: Rover[], anomalies: Anomaly[], ready: boolean,
) {
  const seenAnomalies = useRef<Set<string> | null>(null);
  const roverStates = useRef<Map<string, string> | null>(null);
  const roverDetours = useRef<Map<string, number> | null>(null);
  const doneObjectives = useRef<Set<string> | null>(null);
  const missionStatus = useRef<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    if (!seenAnomalies.current) { seenAnomalies.current = new Set(anomalies.map(a => a.id)); return; }
    for (const a of anomalies) {
      if (seenAnomalies.current.has(a.id)) continue;
      seenAnomalies.current.add(a.id);
      if (a.resolution !== 'pending') continue;
      const rover = rovers.find(r => r.id === a.rover_id);
      toast({
        tone: SEVERITY_TONE[a.severity],
        icon: ANOMALY_ICON[a.type],
        title: `${a.severity === 'critical' ? 'Critical: ' : ''}${humanize(a.type)}${rover ? ` · ${rover.name}` : ''}`,
        body: a.description,
        durationMs: a.severity === 'critical' || a.severity === 'high' ? 8000 : 5000,
      });
    }
  }, [anomalies, rovers, ready]);

  useEffect(() => {
    if (!ready) return;
    if (!roverStates.current) { roverStates.current = new Map(rovers.map(r => [r.id, r.state])); return; }
    for (const r of rovers) {
      const prev = roverStates.current.get(r.id);
      if (prev !== 'safe_mode' && r.state === 'safe_mode') {
        toast({ tone: 'cyan', icon: Shield, title: `${r.name} entered safe mode`, body: r.safe_mode_reason ?? 'Awaiting ground intervention.', durationMs: 8000 });
      }
      roverStates.current.set(r.id, r.state);
    }
  }, [rovers, ready]);

  useEffect(() => {
    if (!ready) return;
    if (!roverDetours.current) { roverDetours.current = new Map(rovers.map(r => [r.id, r.opportunistic_detours])); return; }
    for (const r of rovers) {
      const prev = roverDetours.current.get(r.id) ?? 0;
      if (r.opportunistic_detours > prev) {
        toast({ tone: 'violet', icon: GitBranch, title: `${r.name} took an opportunistic detour`, body: 'It left its route on its own to collect or survey nearby science. See the Timeline or Explain tab.' });
      }
      roverDetours.current.set(r.id, r.opportunistic_detours);
    }
  }, [rovers, ready]);

  useEffect(() => {
    if (!mission) return;
    if (!doneObjectives.current) {
      doneObjectives.current = new Set(mission.objectives.filter(o => o.completed).map(o => o.id));
      missionStatus.current = mission.status;
      return;
    }
    for (const o of mission.objectives) {
      if (o.completed && !doneObjectives.current.has(o.id)) {
        doneObjectives.current.add(o.id);
        toast({ tone: 'ok', icon: Target, title: 'Objective complete', body: `${humanize(o.type)} at (${o.target_x}, ${o.target_y})` });
      }
    }
    if (missionStatus.current !== 'completed' && mission.status === 'completed') {
      toast({ tone: 'violet', icon: CheckCircle2, title: 'Mission complete', body: `${mission.name}: all objectives achieved.`, durationMs: 10000 });
    }
    missionStatus.current = mission.status;
  }, [mission]);
}
