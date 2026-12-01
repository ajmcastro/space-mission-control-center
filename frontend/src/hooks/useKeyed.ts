import { useRef } from 'react';

/**
 * Returns `value` from the first render with the current `key`, and keeps returning that
 * same object until the key changes. Lets memos and effects depend on content rather
 * than identity: the 2 s polls hand back a new grid every time, but GPU geometry and
 * textures should only rebuild when what they draw actually changed. The key must
 * cover everything the consumer reads from the value.
 */
export function useKeyed<T>(value: T, key: string): T {
  const ref = useRef<{ key: string; value: T } | null>(null);
  if (ref.current === null || ref.current.key !== key) ref.current = { key, value };
  return ref.current.value;
}
