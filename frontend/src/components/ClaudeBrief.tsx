import type { ReactNode } from 'react';
import { CircleCheck, RefreshCw, Sparkles, Square } from 'lucide-react';
import { ClaudeMarkdown } from '@/components/ClaudeMarkdown';
import { Button, EmptyState } from '@/components/ui/primitives';
import type { useLLMExplain } from '@/hooks/useExplain';

type Stream = ReturnType<typeof useLLMExplain>;

/** A streamed Claude brief: header with title and Start / Stop / Regenerate, then the text. */
export function ClaudeBrief({ llm, title, extra, action, emptyTitle, emptyText, doneLabel = 'Analysis complete', disabled }: {
  llm: Stream;
  title: ReactNode;
  extra?: ReactNode;
  action: string;
  emptyTitle: string;
  emptyText: ReactNode;
  doneLabel?: string;
  disabled?: boolean;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
        <Sparkles size={15} style={{ color: 'var(--accent)' }} />
        <span style={{ fontWeight: 650 }}>{title}</span>
        {extra}
        <span style={{ marginLeft: 'auto' }}>
          {llm.loading
            ? <Button size="sm" tone="warn" icon={Square} onClick={llm.reset}>Stop</Button>
            : <Button size="sm" variant="primary" icon={llm.text ? RefreshCw : Sparkles} onClick={() => llm.trigger()} disabled={disabled}>
                {llm.text ? 'Regenerate' : action}
              </Button>}
        </span>
      </div>
      <div style={{ padding: 14, overflow: 'auto', flex: 1 }}>
        {llm.error && <p style={{ color: 'var(--c-danger)', margin: 0, fontSize: 12 }}>{llm.error}</p>}
        {!llm.text && !llm.loading && !llm.error && <EmptyState icon={Sparkles} title={emptyTitle}>{emptyText}</EmptyState>}
        {llm.text && (
          <div className="prose">
            <ClaudeMarkdown>{llm.text}</ClaudeMarkdown>
            {llm.loading
              ? <span style={{ color: 'var(--accent)' }}>▌</span>
              : <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, borderTop: '1px solid var(--border)', paddingTop: 8, marginTop: 10 }}>
                  <CircleCheck size={13} style={{ color: 'var(--c-ok)' }} /> {doneLabel}
                </div>}
          </div>
        )}
      </div>
    </div>
  );
}
