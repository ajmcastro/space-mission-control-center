import type { TerrainType } from '@/types';

/**
 * Physical surface colours, shared by the 2D map and the 3D scene. They stay the
 * same in both UI themes because they describe the terrain, not the chrome.
 * Tuned to Cassini imagery: bright water-ice plains, darker rubble, shadowed basins.
 */
export const TERRAIN_COLOR: Record<TerrainType, string> = {
  flat:     '#7d97a8',
  rocky:    '#7b6a5b',
  ice:      '#d6ecf4',
  crater:   '#46525f',
  geyser:   '#a466f2',
  crevasse: '#0a0f15',
};

export const GEYSER_DORMANT_COLOR = '#5d4a80';
export const FOG_COLOR = '#121923';

export const TERRAIN_LABEL: Record<TerrainType, string> = {
  flat: 'Plains', rocky: 'Rocky', ice: 'Ice', crater: 'Crater', geyser: 'Geyser', crevasse: 'Crevasse',
};

export const TERRAIN_DESCRIPTION: Record<TerrainType, string> = {
  flat:     'Frost-covered plains: easy traversal, standard movement cost',
  rocky:    'Ice rubble: rough surface, higher movement cost',
  ice:      'Exposed water ice: slippery, moderate movement cost',
  crater:   'Impact basin: difficult terrain, high movement cost',
  geyser:   'Cryovolcanic vent: hazardous while erupting',
  crevasse: 'Tiger-stripe fracture: impassable',
};

/** Lightens (elevation > 0) or darkens (< 0) a hex colour to fake hill shading. */
export function shade(hex: string, elevation: number, strength = 0.22): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const t = Math.max(-1, Math.min(1, elevation)) * strength;
  const mix = (c: number) => Math.round(t >= 0 ? c + (255 - c) * t : c * (1 + t));
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

/** Science heatmap: teal (low) → lime → amber (high), as an rgba overlay. value in 0–10. */
export function scienceOverlayColor(value: number): string {
  const t = Math.min(1, value / 10);
  let r: number, g: number, b: number;
  if (t < 0.5) {
    const s = t * 2;
    r = 13 + s * 119; g = 148 + s * 56; b = 136 - s * 114;
  } else {
    const s = (t - 0.5) * 2;
    r = 132 + s * 113; g = 204 - s * 46; b = 22 - s * 11;
  }
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${0.18 + t * 0.47})`;
}

/** Text colour that stays legible on top of a given terrain base. */
/** Shared hazard-map penalty (0–20, matching HAZARD_MAX_PENALTY) as an amber→red tint. */
export const HAZARD_MAX_PENALTY = 20;
export function hazardOverlayColor(penalty: number): string {
  const t = Math.min(1, penalty / HAZARD_MAX_PENALTY);
  const r = 249 - t * 10, g = 115 - t * 47, b = 22 + t * 46;
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${(0.2 + t * 0.5).toFixed(2)})`;
}

export function labelOn(terrain: TerrainType): string {
  return terrain === 'ice' || terrain === 'flat' ? 'rgba(8,16,26,0.45)' : 'rgba(255,255,255,0.4)';
}

// ─── Exploration map (V7) ─────────────────────────────────────────────────────
// How far each cell has been characterised: 0 uncharted (left to the fog drawing), 1 charted,
// 2 traversed, 3 sampled, 4 analysed. Drawn over the terrain like the science heatmap, so it is
// the same in both UI themes; shared by the 2D map and the 3D layer.
export const EXPLORATION_LEVELS = [
  { key: 'uncharted', label: 'Uncharted', color: 'rgba(0,0,0,0)' },
  { key: 'charted', label: 'Charted only', color: 'rgba(15,23,42,0.42)' },
  { key: 'traversed', label: 'Traversed', color: 'rgba(56,189,248,0.42)' },
  { key: 'sampled', label: 'Sampled', color: 'rgba(245,158,11,0.62)' },
  { key: 'analysed', label: 'Analysed', color: 'rgba(167,139,250,0.72)' },
] as const;

export function explorationColor(level: number): string {
  return EXPLORATION_LEVELS[level]?.color ?? 'rgba(0,0,0,0)';
}

/** Decode the API's rows of digits into levels[y][x]. */
export function decodeExploration(rows: string[]): number[][] {
  return rows.map(r => Array.from(r, ch => Number(ch)));
}

// ─── Physics-based terrain (V7) ───────────────────────────────────────────────
// Plume fallout is icy grit on the surface, so it is drawn as pale dots whose density
// follows the fallout value; physical, so the same in both UI themes.
export const FALLOUT_COLOR = '#e6f0ff';
export function falloutOpacity(fallout: number): number {
  return Math.min(0.9, 0.25 + fallout * 0.65);
}
/** Pressure gauge ring around a dormant vent: cool while low, hot as it nears eruption. */
export function ventPressureColor(pressure: number): string {
  return pressure >= 0.75 ? '#f97316' : pressure >= 0.4 ? '#f5b544' : '#94a3b8';
}
