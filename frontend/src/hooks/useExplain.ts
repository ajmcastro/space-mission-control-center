import { useState, useCallback, useEffect, useRef } from 'react';
import { explainApi, type ExplainSubject } from '@/services/api';

export function useLLMExplain(
  subject: ExplainSubject,
  id: string | null,
) {
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const esRef = useRef<EventSource | null>(null);

  // `forId` starts a brief for a subject chosen in the same click, before `id` re-renders.
  const trigger = useCallback((forId?: string) => {
    const target = forId ?? id;
    if (!target) return;

    // Close any previous stream.
    if (esRef.current) {
      esRef.current.close();
    }

    setText('');
    setError(null);
    setLoading(true);

    const es = explainApi.llmStream(subject, target);
    esRef.current = es;

    es.onmessage = (ev) => {
      if (ev.data === '[DONE]') {
        setLoading(false);
        es.close();
        return;
      }
      try {
        const parsed = JSON.parse(ev.data) as { text: string };
        setText(prev => prev + parsed.text);
      } catch {
        // ignore malformed frames
      }
    };

    es.onerror = () => {
      setError('Stream error — check server logs.');
      setLoading(false);
      es.close();
    };
  }, [subject, id]);

  useEffect(() => () => esRef.current?.close(), []);

  const reset = useCallback(() => {
    if (esRef.current) esRef.current.close();
    setText('');
    setError(null);
    setLoading(false);
  }, []);

  return { text, loading, error, trigger, reset };
}
