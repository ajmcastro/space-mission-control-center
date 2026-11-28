import { useEffect, useSyncExternalStore } from 'react';

export type ThemePreference = 'dark' | 'light' | 'system';
export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'mc-theme';
const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: light)') : null;
const listeners = new Set<() => void>();

function readPreference(): ThemePreference {
  // ?theme=light|dark overrides the stored preference (used for screenshots and shared links).
  const forced = new URLSearchParams(window.location.search).get('theme');
  if (forced === 'light' || forced === 'dark') return forced;
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch { /* storage unavailable */ }
  return 'dark';
}

function resolve(pref: ThemePreference): Theme {
  if (pref === 'system') return media?.matches ? 'light' : 'dark';
  return pref;
}

let preference: ThemePreference = readPreference();

function apply() {
  document.documentElement.setAttribute('data-theme', resolve(preference));
}

function setPreference(next: ThemePreference) {
  preference = next;
  try { localStorage.setItem(STORAGE_KEY, next); } catch { /* storage unavailable */ }
  apply();
  listeners.forEach(l => l());
}

media?.addEventListener('change', () => {
  if (preference === 'system') { apply(); listeners.forEach(l => l()); }
});

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Theme preference shared by every component; "system" follows macOS appearance. */
export function useTheme() {
  const snapshot = useSyncExternalStore(subscribe, () => `${preference}:${resolve(preference)}`);
  const [pref, theme] = snapshot.split(':') as [ThemePreference, Theme];

  useEffect(() => { apply(); }, []);

  const toggle = () => setPreference(theme === 'dark' ? 'light' : 'dark');

  return { preference: pref, theme, isDark: theme === 'dark', setPreference, toggle };
}
