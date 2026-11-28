import { forwardRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import clsx from 'clsx';
import { ChevronDown, ChevronsLeft, ChevronLeft, ChevronRight, ChevronsRight, type LucideIcon } from 'lucide-react';
import { tone as toneStyle, toneVar, type Tone } from '@/theme/semantic';

// ─── Button ─────────────────────────────────────────────────────────────────

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'tone';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  tone?: Tone;
  size?: 'md' | 'sm';
  icon?: LucideIcon;
  iconOnly?: boolean;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', tone, size = 'md', icon: Icon, iconOnly, block, className, style, children, ...rest },
  ref,
) {
  const v = tone && variant === 'secondary' ? 'tone' : variant;
  return (
    <button
      ref={ref}
      type="button"
      className={clsx('btn', `btn-${v}`, size === 'sm' && 'btn-sm', iconOnly && 'btn-icon', block && 'btn-block', className)}
      style={{ ...(tone ? toneStyle(tone) : null), ...style }}
      {...rest}
    >
      {Icon && <Icon size={size === 'sm' ? 13 : 15} strokeWidth={2} />}
      {children}
    </button>
  );
});

// ─── Badge / dot ────────────────────────────────────────────────────────────

export function Badge({ tone = 'neutral', solid, large, children, title, icon: Icon }: {
  tone?: Tone; solid?: boolean; large?: boolean; children: ReactNode; title?: string; icon?: LucideIcon;
}) {
  return (
    <span className={clsx('badge', solid && 'badge-solid', large && 'badge-lg')} style={toneStyle(tone)} title={title}>
      {Icon && <Icon size={11} strokeWidth={2.4} />}
      {children}
    </span>
  );
}

export function Dot({ tone = 'neutral', pulse }: { tone?: Tone; pulse?: boolean }) {
  return <span className={clsx('dot', pulse && 'pulse')} style={toneStyle(tone)} />;
}

export function Count({ n, tone = 'danger' }: { n: number; tone?: Tone }) {
  if (n <= 0) return null;
  return <span className="count" style={toneStyle(tone)}>{n > 99 ? '99+' : n}</span>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

// ─── Panels ─────────────────────────────────────────────────────────────────

export function Panel({ children, className, hud, style }: {
  children: ReactNode; className?: string; hud?: boolean; style?: React.CSSProperties;
}) {
  return <section className={clsx('panel', hud && 'hud', className)} style={style}>{children}</section>;
}

export function PanelHeader({ title, icon: Icon, meta, actions }: {
  title: ReactNode; icon?: LucideIcon; meta?: ReactNode; actions?: ReactNode;
}) {
  return (
    <header className="panel-header">
      {Icon && <Icon size={15} className="muted" />}
      <h2>{title}</h2>
      {meta && <span className="muted" style={{ fontSize: 11.5 }}>{meta}</span>}
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

/** Collapsible side-panel section; open state persists per `id`. */
export function Section({ id, title, count, actions, children, defaultOpen = true }: {
  id: string; title: string; count?: ReactNode; actions?: ReactNode; children: ReactNode; defaultOpen?: boolean;
}) {
  const storageKey = `mc-section-${id}`;
  const [open, setOpen] = useState<boolean>(() => {
    try { const v = localStorage.getItem(storageKey); return v === null ? defaultOpen : v === '1'; } catch { return defaultOpen; }
  });
  const toggle = () => setOpen(o => {
    try { localStorage.setItem(storageKey, o ? '0' : '1'); } catch { /* storage unavailable */ }
    return !o;
  });
  return (
    <section className="panel">
      <div className="panel-header" style={{ borderBottom: open ? undefined : 'none' }}>
        <button className="section-toggle" aria-expanded={open} onClick={toggle}>
          <ChevronDown size={14} className="chev" />
          <h3>{title}</h3>
          {count}
        </button>
        {actions && <div className="actions">{actions}</div>}
      </div>
      {open && <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{children}</div>}
    </section>
  );
}

// ─── Form controls ──────────────────────────────────────────────────────────

export function Field({ label, hint, children, htmlFor }: {
  label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { compact?: boolean }>(
  function Input({ className, compact, ...rest }, ref) {
    return <input ref={ref} className={clsx('input', compact && 'input-sm', className)} {...rest} />;
  },
);

export function Select({ className, compact, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { compact?: boolean }) {
  return <select className={clsx('select', compact && 'select-sm', className)} {...rest}>{children}</select>;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={clsx('textarea', className)} {...rest} />;
}

export function Checkbox({ label, checked, onChange, tone }: {
  label: ReactNode; checked: boolean; onChange: (v: boolean) => void; tone?: Tone;
}) {
  return (
    <label className="check" style={checked && tone ? { color: toneVar(tone), fontWeight: 600 } : undefined}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange, disabled, block }: {
  value: T;
  options: { value: T; label: ReactNode; tone?: Tone; title?: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
  block?: boolean;
}) {
  return (
    <div className={clsx('seg', block && 'seg-block')} role="group">
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          disabled={disabled}
          title={o.title}
          style={o.tone ? toneStyle(o.tone) : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ─── Meters ─────────────────────────────────────────────────────────────────

export function Meter({ value, tone = 'accent', segmented, height }: {
  value: number; tone?: Tone; segmented?: boolean; height?: number;
}) {
  return (
    <div className={clsx('meter', segmented && 'meter-segmented')} style={{ ...toneStyle(tone), height }}>
      <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

// ─── Feedback ───────────────────────────────────────────────────────────────

export function EmptyState({ icon: Icon, title, children, action }: {
  icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon size={20} /></div>
      <h4>{title}</h4>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ width = '100%', height = 14, style }: { width?: number | string; height?: number | string; style?: React.CSSProperties }) {
  return <div className="skeleton" style={{ width, height, ...style }} />;
}

export function Callout({ tone = 'info', icon: Icon, children }: { tone?: Tone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <div className="callout" style={toneStyle(tone)}>
      {Icon && <Icon size={14} />}
      <div style={{ minWidth: 0 }}>{children}</div>
    </div>
  );
}

export function Pagination({ page, pageCount, onChange }: { page: number; pageCount: number; onChange: (p: number) => void }) {
  if (pageCount <= 1) return null;
  const first = page <= 0, last = page >= pageCount - 1;
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '10px 0' }}>
      <Button size="sm" variant="ghost" iconOnly icon={ChevronsLeft} disabled={first} onClick={() => onChange(0)} aria-label="First page" />
      <Button size="sm" variant="ghost" iconOnly icon={ChevronLeft} disabled={first} onClick={() => onChange(page - 1)} aria-label="Previous page" />
      <span className="mono muted" style={{ fontSize: 11, minWidth: 90, textAlign: 'center' }}>
        {page + 1} / {pageCount}
      </span>
      <Button size="sm" variant="ghost" iconOnly icon={ChevronRight} disabled={last} onClick={() => onChange(page + 1)} aria-label="Next page" />
      <Button size="sm" variant="ghost" iconOnly icon={ChevronsRight} disabled={last} onClick={() => onChange(pageCount - 1)} aria-label="Last page" />
    </div>
  );
}

/** Label/value pair used in rover and environment readouts. */
export function Stat({ label, value, tone: t }: { label: string; value: ReactNode; tone?: Tone }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <span className="eyebrow" style={{ fontSize: 9.5 }}>{label}</span>
      <span className="mono" style={{ fontSize: 13, fontWeight: 600, color: t ? toneVar(t) : 'var(--text)' }}>{value}</span>
    </div>
  );
}
