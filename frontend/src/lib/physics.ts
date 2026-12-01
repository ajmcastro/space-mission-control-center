import type { Environment, GeyserForecast } from '@/types';

/** Compass point the wind blows toward. Grid +x is east and +y is south (down the map). */
export function windCompass(directionDeg: number): string {
  const points = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
  return points[Math.round((((directionDeg % 360) + 360) % 360) / 45) % 8];
}

export function windStrength(speed: number): string {
  return speed < 0.3 ? 'light' : speed < 0.65 ? 'moderate' : 'strong';
}

export function forecastAt(env: Environment, x: number, y: number): GeyserForecast | undefined {
  return env.geyser_forecast?.find(f => f.x === x && f.y === y);
}

/** The charted dormant vent that erupts soonest, if the pressure model is on. */
export function nextEruption(env: Environment): GeyserForecast | undefined {
  return (env.geyser_forecast ?? [])
    .filter(f => !f.active && env.grid.cells[f.y]?.[f.x]?.revealed)
    .sort((a, b) => a.ticks_until - b.ticks_until)[0];
}

export function formatEta(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const m = Math.floor(seconds / 60), s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** "erupts in 6 ticks (~3 s)" or "goes dormant in 2 ticks (~1 s)". */
export function forecastText(f: GeyserForecast): string {
  const t = `${f.ticks_until} tick${f.ticks_until === 1 ? '' : 's'}`;
  return `${f.active ? 'Goes dormant' : 'Erupts'} in ${t} (~${formatEta(f.eta_seconds)})`;
}
