import { useEffect, useMemo } from 'react';
import { useKeyed } from '@/hooks/useKeyed';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import type { Grid } from '@/types';
import { buildTerrainGeometry, paintSignature, paintTerrain, type TerrainField } from './heightfield';
import { useQuality } from './quality';

/** Value noise on a lattice that wraps every `period` cells, so the texture tiles seamlessly. */
function periodicNoise(x: number, y: number, period: number, seed: number): number {
  const h = (i: number, j: number) => {
    let n = (((i % period) + period) % period) * 374761393 + (((j % period) + period) % period) * 668265263 + seed * 1442695;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Tileable grain texture used as a bump map for micro surface detail (frost crust, regolith). */
function makeGrainTexture(): THREE.Texture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let n = 0, amp = 1, norm = 0;
      for (let o = 0, p = 8; o < 5; o++, p *= 2) {
        n += periodicNoise((x / size) * p, (y / size) * p, p, 31 + o) * amp;
        norm += amp;
        amp *= 0.55;
      }
      const v = Math.round((n / norm) * 255);
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

let grain: THREE.Texture | null = null;

export function Terrain({ field, grid, isNight, onHoverCell, onLeave, onPick }: {
  field: TerrainField;
  grid: Grid;
  isNight: boolean;
  onHoverCell: (cell: [number, number] | null, clientX: number, clientY: number) => void;
  onLeave: () => void;
  onPick?: (cell: [number, number]) => void;
}) {
  // Geometry depends only on terrain shape: `field` is rebuilt (by TerrainScene) only when
  // fractures, vents or edits change it.
  const { terrainSegments } = useQuality();
  const geometry = useMemo(() => buildTerrainGeometry(field, terrainSegments), [field, terrainSegments]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  // Vertex colours are repainted only when reveals, frost or terrain types change.
  const painted = useKeyed(grid, paintSignature(grid, isNight));
  useEffect(() => { paintTerrain(geometry, painted, isNight); }, [geometry, painted, isNight]);

  const material = useMemo(() => {
    grain ??= makeGrainTexture();
    const bump = grain.clone();
    bump.repeat.set(field.spanX / 2.5, field.spanZ / 2.5);
    bump.needsUpdate = true;
    return new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.86,
      metalness: 0,
      bumpMap: bump,
      bumpScale: 0.45,
    });
  }, [field.spanX, field.spanZ]);
  useEffect(() => () => material.dispose(), [material]);

  const boundary = useMemo(() => {
    const W = field.width / 2, H = field.height / 2;
    const corners: [number, number][] = [[-W, -H], [W, -H], [W, H], [-W, H], [-W, -H]];
    const pts: THREE.Vector3[] = [];
    for (let i = 1; i < corners.length; i++) {
      const [x0, z0] = corners[i - 1], [x1, z1] = corners[i];
      const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) * 3);
      for (let k = 0; k <= n; k++) {
        const x = x0 + (x1 - x0) * (k / n), z = z0 + (z1 - z0) * (k / n);
        pts.push(new THREE.Vector3(x, field.heightAt(x, z) + 0.06, z));
      }
    }
    return pts;
  }, [field]);

  const move = (e: ThreeEvent<PointerEvent>) => {
    onHoverCell(field.worldToCell(e.point.x, e.point.z), e.nativeEvent.clientX, e.nativeEvent.clientY);
  };

  return (
    <group>
      <mesh
        geometry={geometry} material={material} receiveShadow castShadow
        onPointerMove={move} onPointerOut={onLeave}
        onClick={e => {
          // Ignore the click that ends an orbit drag.
          if (!onPick || e.delta > 4) return;
          const cell = field.worldToCell(e.point.x, e.point.z);
          if (cell) { e.stopPropagation(); onPick(cell); }
        }}
      />
      <Line points={boundary} color="#7cc7ff" lineWidth={1.2} transparent opacity={0.35} dashed dashSize={0.6} gapSize={0.4} />
    </group>
  );
}
