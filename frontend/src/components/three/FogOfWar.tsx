import { useEffect, useMemo } from 'react';
import { useKeyed } from '@/hooks/useKeyed';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { Grid } from '@/types';
import { buildSurface, type TerrainField } from './heightfield';
import { GLSL_NOISE } from './noise';
import { useQuality } from './quality';

const vertex = /* glsl */ `
  uniform vec2 uSize;
  varying vec2 vGrid;
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vGrid = (w.xz + uSize * 0.5) / uSize;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const fragment = /* glsl */ `
  uniform sampler2D uMask;
  uniform float uTime;
  uniform float uDensity;
  uniform vec3 uColorLow;
  uniform vec3 uColorHigh;
  uniform vec2 uSize;
  varying vec2 vGrid;
  varying vec3 vWorld;
  ${GLSL_NOISE}
  void main() {
    float mask = texture2D(uMask, vGrid).r;
    // Feather the outer border so the fog bank thins out instead of ending in a wall.
    vec2 edge = min(vGrid, 1.0 - vGrid) * uSize;
    mask *= smoothstep(0.0, 1.2, min(edge.x, edge.y));
    if (mask < 0.01) discard;
    vec2 p = vWorld.xz * 0.32;
    float n = fbm3(p + vec2(uTime * 0.035, uTime * 0.018));
    float m = fbm3(p * 2.3 - vec2(uTime * 0.05, -uTime * 0.02));
    float cloud = smoothstep(0.25, 0.85, n * 0.7 + m * 0.4);
    float alpha = mask * uDensity * mix(0.45, 1.0, cloud);
    vec3 col = mix(uColorLow, uColorHigh, cloud);
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Fog of war as two drifting cloud shells that hug the terrain over uncharted cells.
 * The reveal mask is a per-cell texture with linear filtering, so the fog edge softens
 * as rovers uncover ground.
 */
export function FogOfWar({ field, grid }: { field: TerrainField; grid: Grid }) {
  const W = grid.width, H = grid.height;
  const { fogLayers } = useQuality();

  const mask = useMemo(() => {
    const t = new THREE.DataTexture(new Uint8Array(W * H * 4), W, H, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.flipY = false;
    return t;
  }, [W, H]);
  useEffect(() => () => mask.dispose(), [mask]);

  // Repaint the mask only when the charted area changes, not on every poll.
  const cells = useKeyed(grid.cells, grid.cells.map(r => r.map(c => (c.revealed ? 1 : 0)).join('')).join(''));
  useEffect(() => {
    const data = mask.image.data as Uint8Array;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const v = cells[y][x].revealed ? 0 : 255;
        const i = (y * W + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
      }
    }
    mask.needsUpdate = true;
  }, [cells, mask, W, H]);

  const layers = useMemo(() => [
    { geo: buildSurface(field, -W / 2, W / 2, -H / 2, H / 2, 0.25, 2), density: 0.72, low: '#3c4a5a', high: '#8494a6' },
    { geo: buildSurface(field, -W / 2, W / 2, -H / 2, H / 2, 0.85, 1), density: 0.42, low: '#6d7c8e', high: '#c3cfdc' },
  ].slice(0, fogLayers), [field, W, H, fogLayers]);
  useEffect(() => () => layers.forEach(l => l.geo.dispose()), [layers]);

  const materials = useMemo(() => layers.map(l => new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: {
      uMask: { value: mask },
      uTime: { value: 0 },
      uSize: { value: new THREE.Vector2(W, H) },
      uDensity: { value: l.density },
      uColorLow: { value: new THREE.Color(l.low) },
      uColorHigh: { value: new THREE.Color(l.high) },
    },
    transparent: true,
    depthWrite: false,
  })), [layers, mask, W, H]);
  useEffect(() => () => materials.forEach(m => m.dispose()), [materials]);

  useFrame(({ clock }) => { materials.forEach(m => { m.uniforms.uTime.value = clock.elapsedTime; }); });

  return (
    <group>
      {layers.map((l, i) => <mesh key={i} geometry={l.geo} material={materials[i]} renderOrder={2 + i} raycast={() => null} />)}
    </group>
  );
}
