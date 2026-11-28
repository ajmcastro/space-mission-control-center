import { Link } from 'react-router-dom';
import { formatDistanceToNowStrict } from 'date-fns';
import { Bot, Target, ArrowUpRight } from 'lucide-react';
import type { Mission } from '@/types';
import { MISSION_STATUS_TONE, tone } from '@/theme/semantic';
import { Badge, Meter } from '@/components/ui/primitives';

export function MissionCard({ mission }: { mission: Mission }) {
  const t = MISSION_STATUS_TONE[mission.status] ?? 'neutral';
  const done = mission.objectives.filter(o => o.completed).length;

  return (
    <Link to={`/missions/${mission.id}`} className="mission-card" style={tone(t)}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 650, fontSize: 14, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {mission.name}
          </div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 2, minHeight: 17, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {mission.description || 'No description'}
          </div>
        </div>
        <Badge tone={t}>{mission.status}</Badge>
      </div>

      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 5 }}>
          <span className="muted">{done}/{mission.objectives.length} objectives</span>
          <span className="mono" style={{ fontWeight: 600, color: 'var(--text)' }}>{mission.progress_pct}%</span>
        </div>
        <Meter value={mission.progress_pct} tone={t} />
      </div>

      <div className="mono faint" style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 10.5 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Bot size={12} /> {mission.rover_ids.length}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Target size={12} /> {mission.objectives.length}</span>
        <span>{formatDistanceToNowStrict(new Date(mission.created_at), { addSuffix: true })}</span>
        <ArrowUpRight size={14} className="mission-card-go" style={{ marginLeft: 'auto' }} />
      </div>
    </Link>
  );
}
