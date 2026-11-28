import { useEffect, useRef } from 'react';

export type HotkeyMap = Record<string, (e: KeyboardEvent) => void>;

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** Normalises an event to keys like "mod+k", "shift+l", "1", "?", "\\". */
function keyOf(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.metaKey || e.ctrlKey) parts.push('mod');
  if (e.altKey) parts.push('alt');
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  // "?" and other shifted symbols arrive already shifted; only record shift for letters.
  if (e.shiftKey && /^[a-z]$/.test(k)) parts.push('shift');
  parts.push(k);
  return parts.join('+');
}

/**
 * Global keyboard shortcuts. Plain keys are ignored while the user is typing in a
 * form field; chords with ⌘/Ctrl always fire.
 */
export function useHotkeys(map: HotkeyMap, enabled = true): void {
  const ref = useRef(map);
  ref.current = map;

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const key = keyOf(e);
      const handler = ref.current[key];
      if (!handler) return;
      if (!key.startsWith('mod+') && isTyping(e.target)) return;
      e.preventDefault();
      handler(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
