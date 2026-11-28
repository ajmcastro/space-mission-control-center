import { createContext, useContext } from 'react';

export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualitySettings {
  level: QualityLevel;
  /** Max device-pixel ratio for the canvas (Retina displays report 2). */
  maxDpr: number;
  shadows: boolean;
  shadowMapSize: number;
  /** Terrain mesh budget: segments along the longest side. */
  terrainSegments: number;
  /** Multiplier on geyser particle counts. */
  particles: number;
  fogLayers: number;
  stars: number;
  roverLights: boolean;
}

export const QUALITY: Record<QualityLevel, QualitySettings> = {
  low:    { level: 'low',    maxDpr: 1,   shadows: false, shadowMapSize: 1024, terrainSegments: 180, particles: 0.35, fogLayers: 1, stars: 2500, roverLights: false },
  medium: { level: 'medium', maxDpr: 1.5, shadows: true,  shadowMapSize: 1024, terrainSegments: 260, particles: 0.7,  fogLayers: 2, stars: 4500, roverLights: true },
  high:   { level: 'high',   maxDpr: 2,   shadows: true,  shadowMapSize: 2048, terrainSegments: 340, particles: 1,    fogLayers: 2, stars: 6000, roverLights: true },
};

const KEY = 'mc-3d-quality';

/**
 * Apple Silicon GPUs handle the full scene at Retina resolution, so they default to
 * High; other GPUs start at Medium. The operator's explicit choice always wins.
 */
export function initialQuality(): QualityLevel {
  try {
    const stored = localStorage.getItem(KEY);
    if (stored === 'low' || stored === 'medium' || stored === 'high') return stored;
  } catch { /* storage unavailable */ }
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer = info && gl ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    if (/apple/i.test(renderer)) return 'high';
  } catch { /* no WebGL info */ }
  return 'medium';
}

export function storeQuality(q: QualityLevel): void {
  try { localStorage.setItem(KEY, q); } catch { /* storage unavailable */ }
}

export const QualityContext = createContext<QualitySettings>(QUALITY.high);
export const useQuality = () => useContext(QualityContext);
