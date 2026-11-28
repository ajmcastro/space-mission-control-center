import { useMemo } from 'react';
import { useTheme } from './useTheme';

const TOKENS = [
  'bg', 'bg-elev', 'surface', 'surface-2', 'border', 'border-strong',
  'text', 'text-sec', 'text-muted', 'text-faint', 'accent',
  'c-ok', 'c-warn', 'c-danger', 'c-info', 'c-violet', 'c-cyan', 'c-orange', 'c-neutral',
  'rover-1', 'rover-2', 'rover-3', 'rover-4',
] as const;

export type ThemeColors = Record<(typeof TOKENS)[number], string> & { rovers: string[] };

/** Resolved token values for libraries that need literal colours (Recharts, canvas, WebGL). */
export function useThemeColors(): ThemeColors {
  const { theme } = useTheme();
  return useMemo(() => {
    const cs = getComputedStyle(document.documentElement);
    const out = {} as ThemeColors;
    TOKENS.forEach(t => { out[t] = cs.getPropertyValue(`--${t}`).trim(); });
    out.rovers = [out['rover-1'], out['rover-2'], out['rover-3'], out['rover-4']];
    return out;
    // theme is the cache key: tokens change only when data-theme changes.
  }, [theme]);
}
