import { useEffect, useRef } from 'react';
import { Ban, CheckCircle2, GitBranch, Route, Shield, Target, Construction, Wrench, WifiOff, Wifi } from 'lucide-react';
import { toast } from '@/store/uiStore';
import { ANOMALY_ICON, SEVERITY_TONE, humanize } from '@/theme/semantic';
import type { Anomaly, ContactStatus, HazardMap, Mission, Rover } from '@/types';
import { formatSilence } from '@/lib/uplink';

/**
 * Raises toasts for events the operator should notice without watching every panel:
 * new anomalies, rovers entering safe mode, opportunistic detours, hazards added to the shared map,
 * hazard reroutes, instruments turning degraded or offline, rovers going out of contact and back,
 * completed objectives and mission completion.
 * The first loaded snapshot is the baseline, so opening a mission never replays old events as toasts.
 */
export function useMissionNotifications(
  mission: Mission | undefined, rovers: Rover[], anomalies: Anomaly[], ready: boolean, hazards?: HazardMap,
  contacts?: ContactStatus[],
) {
  const lostContact = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!ready || !contacts) return;
    const now = new Set(contacts.filter(c => c.out_of_contact).map(c => c.rover_id));
    if (!lostContact.current) { lostContact.current = now; return; }
    for (const c of contacts) {
      const name = rovers.find(r => r.id === c.rover_id)?.name ?? 'Rover';
      if (c.out_of_contact && !lostContact.current.has(c.rover_id)) {
        toast({ tone: 'danger', icon: WifiOff, title: `Lost contact with ${name}`, body: `No telemetry for ${formatSilence(c.seconds_silent)}. A recovery command is going out through the uplink.`, durationMs: 9000 });
      } else if (!c.out_of_contact && lostContact.current.has(c.rover_id)) {
        toast({ tone: 'ok', icon: Wifi, title: `Contact restored with ${name}` });
      }
    }
    lostContact.current = now;
  }, [contacts, rovers, ready]);

  const seenAnomalies = useRef<Set<string> | null>(null);
  const roverStates = useRef<Map<string, string> | null>(null);
  const roverDetours = useRef<Map<string, number> | null>(null);
  const roverReroutes = useRef<Map<string, number> | null>(null);
  const seenMarks = useRef<Set<string> | null>(null);
  const instrumentStatus = useRef<Map<string, string> | null>(null);
  const roverRefusals = useRef<Map<string, number> | null>(null);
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
    if (!ready) return;
    if (!roverReroutes.current) { roverReroutes.current = new Map(rovers.map(r => [r.id, r.hazard_reroutes])); return; }
    for (const r of rovers) {
      const prev = roverReroutes.current.get(r.id) ?? 0;
      if (r.hazard_reroutes > prev) {
        toast({ tone: 'orange', icon: Route, title: `${r.name} rerouted around a known hazard`, body: 'The shared hazard map flagged terrain ahead on its route. See the Explain tab for which rover reported it.' });
      }
      roverReroutes.current.set(r.id, r.hazard_reroutes);
    }
  }, [rovers, ready]);

  useEffect(() => {
    if (!ready) return;
    const entries = rovers.flatMap(r => r.instruments.map(i => [`${r.id}:${i.kind}`, i.status] as [string, string]));
    if (!instrumentStatus.current) { instrumentStatus.current = new Map(entries); return; }
    for (const r of rovers) {
      for (const i of r.instruments) {
        const key = `${r.id}:${i.kind}`;
        const prev = instrumentStatus.current.get(key);
        if (prev && prev !== i.status && i.status !== 'nominal') {
          toast({
            tone: i.status === 'offline' ? 'danger' : 'warn', icon: Wrench,
            title: `${r.name} ${i.kind} ${i.status}`,
            body: i.status === 'offline'
              ? `Health ${i.health.toFixed(0)} %. It is out of use until recalibrated (Instruments tab).`
              : `Health ${i.health.toFixed(0)} %. It may now raise sensor faults; schedule a recalibration.`,
            durationMs: i.status === 'offline' ? 8000 : 5000,
          });
        }
        instrumentStatus.current.set(key, i.status);
      }
    }
  }, [rovers, ready]);

  useEffect(() => {
    if (!ready) return;
    if (!roverRefusals.current) { roverRefusals.current = new Map(rovers.map(r => [r.id, r.sol_state.refusals])); return; }
    for (const r of rovers) {
      const prev = roverRefusals.current.get(r.id) ?? 0;
      if (r.sol_state.refusals > prev) {
        toast({ tone: 'warn', icon: Ban, title: `${r.name} refused an activity`, body: 'It would break the rover\'s resource budget (for example a full sample cache). See the Telemetry tab for the reason.' });
      }
      roverRefusals.current.set(r.id, r.sol_state.refusals);
    }
  }, [rovers, ready]);

  // Only a cell's first hazard is news; repeat anomalies there already raise their own anomaly toast.
  useEffect(() => {
    if (!hazards) return;
    const marked = hazards.cells.filter(c => c.marks > 0);
    if (!seenMarks.current) { seenMarks.current = new Set(marked.map(c => `${c.x},${c.y}`)); return; }
    if (!hazards.marks.length) { seenMarks.current.clear(); return; }
    const fresh = marked.filter(c => !seenMarks.current!.has(`${c.x},${c.y}`));
    fresh.forEach(c => seenMarks.current!.add(`${c.x},${c.y}`));
    if (fresh.length) {
      const c = fresh[0];
      toast({
        tone: 'danger', icon: Construction,
        title: fresh.length > 1 ? `${fresh.length} new hazards on the shared map` : `New hazard mapped at (${c.x}, ${c.y})`,
        body: `${c.types.map(humanize).join(', ')}${c.rovers.length ? ` reported by ${c.rovers.join(', ')}` : ''}. Every rover now plans around it.`,
      });
    }
  }, [hazards]);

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
