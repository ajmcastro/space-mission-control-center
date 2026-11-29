import type { LucideIcon } from 'lucide-react';
import { tone, type Tone } from '@/theme/semantic';

/** A headline number with an icon, label and one-line context, toned by its meaning. */
export function Kpi({ label, value, sub, icon: Icon, t, title }: {
  label: string; value: string | number; sub?: string; icon: LucideIcon; t: Tone; title?: string;
}) {
  return (
    <div className="kpi" style={tone(t)} title={title}>
      <div className="kpi-head">
        <span className="kpi-icon"><Icon size={15} /></span>
        <span className="eyebrow">{label}</span>
      </div>
      <div className="kpi-value">{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}
