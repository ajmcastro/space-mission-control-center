import { useEffect } from 'react';
import { X, Info } from 'lucide-react';
import { useUIStore, type Toast } from '@/store/uiStore';
import { tone } from '@/theme/semantic';

function ToastItem({ t }: { t: Toast }) {
  const dismiss = useUIStore(s => s.dismissToast);
  useEffect(() => {
    const h = setTimeout(() => dismiss(t.id), t.durationMs);
    return () => clearTimeout(h);
  }, [t.id, t.durationMs, dismiss]);
  const Icon = t.icon ?? Info;
  return (
    <div className="toast" role="status" style={tone(t.tone)}>
      <Icon size={16} className="icon" />
      <div style={{ minWidth: 0 }}>
        <div className="title">{t.title}</div>
        {t.body && <div className="body">{t.body}</div>}
      </div>
      <button className="btn btn-ghost btn-sm btn-icon close" onClick={() => dismiss(t.id)} aria-label="Dismiss notification">
        <X size={13} />
      </button>
    </div>
  );
}

export function Toaster() {
  const toasts = useUIStore(s => s.toasts);
  return (
    <div className="toaster" aria-live="polite">
      {toasts.map(t => <ToastItem key={t.id} t={t} />)}
    </div>
  );
}
