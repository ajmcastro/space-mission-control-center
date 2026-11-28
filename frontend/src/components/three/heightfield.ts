import * as THREE from 'three';
import type { Cell, Grid, TerrainType } from '@/types';
import { fbm, ridged, smoothstep } from './noise';

/**
 * Continuous terrain built from the discrete simulation grid.
 *
 * World space: one grid cell = 1 unit; cell (x, y) is centred at
 * (x - W/2 + 0.5, h, y - H/2 + 0.5). +Z points "down" the 2D map, so the 3D view
 * keeps the same orientation as the 2D map when seen from the default camera.
 */

export const ELEVATION_SCALE = 1.6;

/** Surface albedo per terrain, tuned for lit PBR rendering (brighter than the 2D swatches). */
export const SURFACE_COLOR: Record<TerrainType, THREE.Color> = {
  flat:     new THREE.Color('#aebfcc'),
  ice:      new THREE.Color('#e6f3f8'),
  rocky:    new THREE.Color('#857b70'),
  crater:   new THREE.Color('#7f8b97'),
  geyser:   new THREE.Color('#8cc0d2'),
  crevasse: new THREE.Color('#203646'),
};
const DORMANT_VENT = new THREE.Color('#9aaab7');
const FROST = new THREE.Color('#eef7fd');
const UNCHARTED = new THREE.Color('#3a4756');
const TYPES: TerrainType[] = ['flat', 'ice', 'rocky', 'crater', 'geyser', 'crevasse'];

export interface TerrainField {
  width: number;
  height: number;
  margin: number;
  spanX: number;
  spanZ: number;
  /** Surface height at a world-space point. */
  heightAt: (wx: number, wz: number) => number;
  /** World-space centre of a cell, on the surface. */
  cellToWorld: (x: number, y: number) => THREE.Vector3;
  /** Grid cell containing a world-space point, or null outside the operating area. */
  worldToCell: (wx: number, wz: number) => [number, number] | null;
}

function cellAt(grid: Grid, x: number, y: number): Cell {
  const cx = Math.max(0, Math.min(grid.width - 1, x));
  const cy = Math.max(0, Math.min(grid.height - 1, y));
  return grid.cells[cy][cx];
}

/** Local relief added by a cell's terrain type, as a function of distance d from its centre. */
function featureRelief(terrain: TerrainType, d: number): number {
  switch (terrain) {
    case 'crevasse': return -1.15 * smoothstep(0.78, 0.12, d);
    case 'crater':   return -0.62 * smoothstep(0.64, 0.0, d) + 0.24 * Math.exp(-(((d - 0.64) / 0.13) ** 2));
    case 'geyser':   return 0.3 * smoothstep(1.1, 0.0, d) - 0.38 * smoothstep(0.24, 0.0, d);
    case 'rocky':    return 0.12 * smoothstep(1.0, 0.0, d);
    default:         return 0;
  }
}

export function createTerrainField(grid: Grid): TerrainField {
  const W = grid.width, H = grid.height;
  const margin = Math.max(8, Math.round(Math.max(W, H) * 0.55));

  const heightAt = (wx: number, wz: number): number => {
    // Fractional coordinates in cell-centre space.
    const u = wx + W / 2 - 0.5;
    const v = wz + H / 2 - 0.5;
    const outside = Math.max(0, -0.5 - u, u - (W - 0.5), -0.5 - v, v - (H - 0.5));
    const inner = smoothstep(2.5, 0, outside);

    // Smoothly interpolated simulation elevation.
    const x0 = Math.floor(u), y0 = Math.floor(v);
    const fx = u - x0, fy = v - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const e00 = cellAt(grid, x0, y0).elevation ?? 0, e10 = cellAt(grid, x0 + 1, y0).elevation ?? 0;
    const e01 = cellAt(grid, x0, y0 + 1).elevation ?? 0, e11 = cellAt(grid, x0 + 1, y0 + 1).elevation ?? 0;
    const elev = (e00 * (1 - sx) + e10 * sx) * (1 - sy) + (e01 * (1 - sx) + e11 * sx) * sy;

    // Terrain-type relief from the 3x3 neighbourhood, with noisy distance for organic edges.
    let relief = 0, rockiness = 0;
    const jitter = fbm(u * 1.7, v * 1.7, 3, 11) * 0.32;
    const cx = Math.round(u), cy = Math.round(v);
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const gx = cx + i, gy = cy + j;
        if (gx < 0 || gy < 0 || gx >= W || gy >= H) continue;
        const t = grid.cells[gy][gx].terrain;
        const d = Math.hypot(u - gx, v - gy) + jitter;
        relief += featureRelief(t, Math.max(0, d));
        if (t === 'rocky') rockiness += smoothstep(1.0, 0.2, d);
      }
    }

    const swell = fbm(u * 0.18, v * 0.18, 4, 3) * 0.9;
    const grain = fbm(u * 2.2, v * 2.2, 3, 5) * 0.07;
    const rubble = ridged(u * 2.6, v * 2.6, 3, 9) * 0.2 * Math.min(1, rockiness);
    const surroundings = outside * 0.05 + fbm(u * 0.09, v * 0.09, 3, 21) * outside * 0.35 + ridged(u * 0.3, v * 0.3, 3, 4) * smoothstep(2, 14, outside) * 0.8;

    return (elev * ELEVATION_SCALE + relief + rubble) * inner + swell + grain + surroundings;
  };

  const cellToWorld = (x: number, y: number) => {
    const wx = x - W / 2 + 0.5, wz = y - H / 2 + 0.5;
    return new THREE.Vector3(wx, heightAt(wx, wz), wz);
  };

  const worldToCell = (wx: number, wz: number): [number, number] | null => {
    const x = Math.floor(wx + W / 2), y = Math.floor(wz + H / 2);
    return x < 0 || y < 0 || x >= W || y >= H ? null : [x, y];
  };

  return { width: W, height: H, margin, spanX: W + margin * 2, spanZ: H + margin * 2, heightAt, cellToWorld, worldToCell };
}

/** Segments per world unit, capped so the full terrain stays around 100k vertices. */
function resolution(field: TerrainField, maxSegments = 330): number {
  return Math.max(2, Math.min(5, Math.floor(maxSegments / Math.max(field.spanX, field.spanZ))));
}

/** Plane geometry covering [x0,x1]×[z0,z1], displaced onto the terrain plus `lift`. */
export function buildSurface(field: TerrainField, x0: number, x1: number, z0: number, z1: number, lift = 0, segmentsPerUnit?: number): THREE.BufferGeometry {
  const s = segmentsPerUnit ?? resolution(field);
  const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0, Math.max(1, Math.round((x1 - x0) * s)), Math.max(1, Math.round((z1 - z0) * s)));
  geo.rotateX(-Math.PI / 2);
  geo.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, field.heightAt(pos.getX(i), pos.getZ(i)) + lift);
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildTerrainGeometry(field: TerrainField, maxSegments = 330): THREE.BufferGeometry {
  const geo = buildSurface(field, -field.spanX / 2, field.spanX / 2, -field.spanZ / 2, field.spanZ / 2, 0, resolution(field, maxSegments));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
  return geo;
}

/** Writes per-vertex albedo: blended terrain types, frost at night, darkened uncharted ground. */
export function paintTerrain(geo: THREE.BufferGeometry, grid: Grid, isNight: boolean): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const col = geo.attributes.color as THREE.BufferAttribute;
  const W = grid.width, H = grid.height;
  const c = new THREE.Color();
  const weights = new Map<TerrainType, number>();
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i), wz = pos.getZ(i);
    const u = wx + W / 2 - 0.5, v = wz + H / 2 - 0.5;
    const outside = Math.max(0, -0.5 - u, u - (W - 0.5), -0.5 - v, v - (H - 0.5));
    const jitter = fbm(u * 1.7, v * 1.7, 3, 11) * 0.32;

    weights.clear();
    let total = 0, revealed = 0, frost = 0;
    const cx = Math.round(u), cy = Math.round(v);
    for (let j = -1; j <= 1; j++) {
      for (let k = -1; k <= 1; k++) {
        const gx = cx + k, gy = cy + j;
        if (gx < 0 || gy < 0 || gx >= W || gy >= H) continue;
        const cell = grid.cells[gy][gx];
        const d = Math.max(0, Math.hypot(u - gx, v - gy) + jitter);
        const w = smoothstep(1.0, 0.3, d) + 1e-4;
        weights.set(cell.terrain, (weights.get(cell.terrain) ?? 0) + w);
        total += w;
        revealed += (cell.revealed ? 1 : 0) * w;
        if (cell.terrain === 'geyser' && !cell.geyser_active) weights.set('geyser', (weights.get('geyser') ?? 0) - w * 0.6);
        if (isNight && (cell.terrain === 'flat' || cell.terrain === 'ice')) frost += w;
      }
    }

    c.setRGB(0, 0, 0);
    if (total > 0) {
      for (const t of TYPES) {
        const w = weights.get(t);
        if (!w) continue;
        c.r += SURFACE_COLOR[t].r * w; c.g += SURFACE_COLOR[t].g * w; c.b += SURFACE_COLOR[t].b * w;
      }
      // Dormant vents fade towards bare ice.
      const deficit = total - [...weights.values()].reduce((a, b) => a + b, 0);
      if (deficit > 0) { c.r += DORMANT_VENT.r * deficit; c.g += DORMANT_VENT.g * deficit; c.b += DORMANT_VENT.b * deficit; }
      c.multiplyScalar(1 / total);
      if (frost > 0) c.lerp(FROST, 0.45 * frost / total);
    }

    // Surroundings outside the operating area: frosted plains fading into the distance.
    const edge = smoothstep(0, 1.5, outside);
    tmp.copy(SURFACE_COLOR.flat).lerp(SURFACE_COLOR.ice, 0.35 + fbm(u * 0.15, v * 0.15, 2, 8) * 0.6).multiplyScalar(0.78);
    c.lerp(tmp, edge);

    // Albedo variation keeps large flat areas from looking synthetic.
    c.multiplyScalar(1 + fbm(u * 0.9, v * 0.9, 3, 13) * 0.22);

    // Uncharted cells: dark, desaturated ground (the fog layer sits above it).
    if (outside <= 0 && total > 0) c.lerp(UNCHARTED, 0.6 * (1 - revealed / total));

    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

/** Signature of the parts of the grid that change terrain shape (not fog or night). */
export function shapeSignature(grid: Grid): string {
  let s = `${grid.width}x${grid.height}:`;
  for (const row of grid.cells) for (const c of row) s += c.terrain[0] + (c.terrain === 'crevasse' ? 'v' : '');
  return s;
}

/** Signature of everything that affects surface colour. */
export function paintSignature(grid: Grid, isNight: boolean): string {
  let s = isNight ? 'n' : 'd';
  for (const row of grid.cells) for (const c of row) s += (c.revealed ? 1 : 0) + (c.geyser_active ? 2 : 0);
  return s;
}

/** Samples a polyline of grid cells along the terrain surface for draped lines. */
export function drapePath(field: TerrainField, cells: [number, number][], lift = 0.12, step = 0.2): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < cells.length; i++) {
    const a = field.cellToWorld(cells[i][0], cells[i][1]);
    if (i === 0) { a.y += lift; out.push(a); continue; }
    const p = field.cellToWorld(cells[i - 1][0], cells[i - 1][1]);
    const n = Math.max(1, Math.ceil(p.distanceTo(a) / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const x = p.x + (a.x - p.x) * t, z = p.z + (a.z - p.z) * t;
      out.push(new THREE.Vector3(x, field.heightAt(x, z) + lift, z));
    }
  }
  return out;
}
