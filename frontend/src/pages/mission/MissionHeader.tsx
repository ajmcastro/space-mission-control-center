import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Pencil, Play, Plus, Network, Trash2, Check, X, Sparkles, PanelRight, GitFork, Scale, SatelliteDish, WifiOff } from 'lucide-react';
import { useDeleteMission, useMission, useUpdateMission } from '@/hooks/useMissions';
import { useUplinkQueue } from '@/hooks/useComm';
import { useContact } from '@/hooks/useContact';
import { UplinkEta } from '@/components/UplinkEta';
import { UPLINK_KIND_LABEL, nextDelivery } from '@/lib/uplink';
import { MISSION_STATUS_TONE } from '@/theme/semantic';
import { Badge, Button, Checkbox, Input, Meter, Textarea } from '@/components/ui/primitives';
import type { Mission, Rover } from '@/types';

export const MAX_ROVERS = 4;

interface Props {
  mission: Mission;
  rovers: Rover[];
  onStart: () => void;
  starting: boolean;
  onSpawn: (name: string) => void;
  spawning: boolean;
  onCoordinate: () => void;
  coordinating: boolean;
  optimizeScience: boolean;
  setOptimizeScience: (v: boolean) => void;
  sideOpen: boolean;
  toggleSide: () => void;
}

export function MissionHeader(p: Props) {
  const { mission, rovers } = p;
  const navigate = useNavigate();
  const updateMission = useUpdateMission();
  const deleteMission = useDeleteMission();
  const { data: queue = [] } = useUplinkQueue(mission.id);
  const { data: contacts = [] } = useContact(mission.id);
  const lost = contacts.filter(c => c.out_of_contact);
  const { data: source } = useMission(mission.branch_of ?? '');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [roverName, setRoverName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const t = MISSION_STATUS_TONE[mission.status] ?? 'neutral';
  const done = mission.objectives.filter(o => o.completed).length;
  const canStart = mission.status === 'draft' || mission.status === 'planned';
  const canSpawn = mission.status === 'active' && rovers.length < MAX_ROVERS;
  const nextName = `Enc-Rover-${rovers.length + 1}`;

  const save = () => updateMission.mutate(
    { id: mission.id, payload: { name, description: desc } },
    { onSuccess: () => setEditing(false) },
  );

  return (
    <div style={{ padding: '14px 16px 12px', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 280 }}>
          {editing ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 520 }}>
              <Input value={name} onChange={e => setName(e.target.value)} placeholder="Mission name" autoFocus
                onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }}
                style={{ fontSize: 16, fontWeight: 650, height: 36 }} />
              <Textarea value={desc} onChange={e => setDesc(e.target.value)} placeholder="Description (optional)" rows={2} />
              <div style={{ display: 'flex', gap: 6 }}>
                <Button size="sm" variant="primary" icon={Check} onClick={save} disabled={updateMission.isPending || !name.trim()}>
                  {updateMission.isPending ? 'Saving…' : 'Save'}
                </Button>
                <Button size="sm" variant="ghost" icon={X} onClick={() => setEditing(false)}>Cancel</Button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <h1 style={{ fontSize: 19, fontWeight: 700, letterSpacing: '-0.02em' }}>{mission.name}</h1>
                <Badge tone={t} large>{mission.status}</Badge>
                <Button size="sm" variant="ghost" iconOnly icon={Pencil} aria-label="Edit mission name and description"
                  onClick={() => { setName(mission.name); setDesc(mission.description ?? ''); setEditing(true); }} />
              </div>
              {mission.description && <p className="muted" style={{ margin: '3px 0 0', fontSize: 12.5 }}>{mission.description}</p>}
              {mission.branch_of && (
                <div className="branch-banner">
                  <GitFork size={13} />
                  <span>What-if branch of <Link to={`/missions/${mission.branch_of}?tab=timeline`}>{source?.name ?? 'the original mission'}</Link></span>
                  <Link to={`/compare?a=${mission.branch_of}&b=${mission.id}`} className="btn btn-sm btn-secondary" style={{ marginLeft: 4 }}>
                    <Scale size={13} /> Compare with original
                  </Link>
                </div>
              )}
            </>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <div style={{ minWidth: 170 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5, fontSize: 11.5 }}>
              <span className="muted">{done}/{mission.objectives.length} objectives</span>
              <span className="mono" style={{ fontWeight: 700 }}>{mission.progress_pct}%</span>
            </div>
            <Meter value={mission.progress_pct} tone={mission.progress_pct >= 100 ? 'violet' : 'ok'} />
          </div>
          {lost.length > 0 && (
            <Badge tone="danger" icon={WifiOff}
              title={`Ground has not heard from: ${lost.map(c => rovers.find(r => r.id === c.rover_id)?.name ?? 'a rover').join(', ')}`}>
              {lost.length} out of contact
            </Badge>
          )}
          {queue.length > 0 && (() => {
            const next = nextDelivery(queue) ?? queue[0];
            const lines = queue.map(u => `${UPLINK_KIND_LABEL[u.kind]} for ${rovers.find(r => r.id === u.rover_id)?.name ?? 'a rover'}`);
            return (
              <Badge tone="warn" icon={SatelliteDish} title={`Ground commands waiting for the uplink window:\n${lines.join('\n')}`}>
                {queue.length} queued · <UplinkEta uplink={next} prefix="next " />
              </Badge>
            );
          })()}
          <Button variant="ghost" iconOnly icon={PanelRight} onClick={p.toggleSide}
            aria-label={p.sideOpen ? 'Hide side panel' : 'Show side panel'} title="Toggle side panel  \" />
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {canStart && (
          <Button variant="primary" icon={Play} onClick={p.onStart} disabled={p.starting}>
            {p.starting ? 'Starting…' : 'Start mission'}
          </Button>
        )}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <Input value={roverName} onChange={e => setRoverName(e.target.value)} placeholder={nextName}
            style={{ width: 150 }} disabled={!canSpawn} aria-label="New rover name"
            onKeyDown={e => { if (e.key === 'Enter' && canSpawn) { p.onSpawn(roverName || nextName); setRoverName(''); } }} />
          <Button icon={Plus} tone="info" disabled={!canSpawn || p.spawning}
            title={mission.status !== 'active' ? 'Start the mission first' : rovers.length >= MAX_ROVERS ? 'Maximum of 4 rovers' : undefined}
            onClick={() => { p.onSpawn(roverName || nextName); setRoverName(''); }}>
            Deploy rover
          </Button>
        </div>
        {rovers.length >= 2 && (
          <>
            <div className="topbar-sep" />
            <Button icon={Network} tone={p.optimizeScience ? 'warn' : 'cyan'} onClick={p.onCoordinate}
              disabled={mission.status !== 'active' || p.coordinating}>
              {p.coordinating ? 'Coordinating…' : 'Coordinate all rovers'}
            </Button>
            <Checkbox label={<><Sparkles size={12} /> Maximize science</>} checked={p.optimizeScience} onChange={p.setOptimizeScience} tone="warn" />
          </>
        )}
        <span className="mono faint" style={{ marginLeft: 'auto', fontSize: 11 }}>{rovers.length}/{MAX_ROVERS} rovers</span>
        {confirmDelete ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--c-danger)', fontWeight: 600 }}>Delete mission and all its data?</span>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button size="sm" tone="danger" icon={Trash2} disabled={deleteMission.isPending}
              onClick={() => deleteMission.mutate(mission.id, { onSuccess: () => navigate('/') })}>
              {deleteMission.isPending ? 'Deleting…' : 'Delete'}
            </Button>
          </span>
        ) : (
          <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setConfirmDelete(true)} style={{ color: 'var(--c-danger)' }}>Delete</Button>
        )}
      </div>
    </div>
  );
}
