import { useEffect, useMemo } from 'react';
import { useKeyed } from '@/hooks/useKeyed';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { Grid, Wind } from '@/types';
import type { TerrainField } from './heightfield';
import { useQuality } from './quality';

const ACTIVE_PARTICLES = 900;
const DORMANT_PARTICLES = 40;

const vertex = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec2 uWind;       // world xz direction × speed; plumes lean and drift downwind
  attribute vec3 aOrigin;
  attribute vec3 aParams;   // seed, active (0/1), lateral angle
  varying float vLife;
  varying float vActive;
  void main() {
    float seed = aParams.x;
    float isActive = aParams.y;
    float speed = mix(0.07, 0.16, fract(seed * 7.13)) * mix(0.35, 1.0, isActive);
    float life = fract(uTime * speed + seed);
    float height = mix(1.4, 9.5, isActive) * (0.55 + 0.45 * fract(seed * 3.7));
    float spread = mix(0.35, 1.6, isActive) * life * (0.4 + life);
    vec2 dir = vec2(cos(aParams.z), sin(aParams.z));
    // Plumes rise fast, slow down and are carried downwind as they rise (V7 wind).
    float rise = height * (1.0 - pow(1.0 - life, 2.2));
    vec2 drift = uWind * life * (0.35 + life) * mix(1.5, 6.0, isActive);
    vec3 p = aOrigin + vec3(dir.x * spread + drift.x, rise, dir.y * spread + drift.y);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float size = mix(0.28, 1.1, life) * mix(0.6, 1.0, isActive);
    gl_PointSize = size * 300.0 * uPixelRatio / -mv.z;
    vLife = life;
    vActive = isActive;
  }
`;

const fragment = /* glsl */ `
  varying float vLife;
  varying float vActive;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c);
    if (r > 0.5) discard;
    float soft = smoothstep(0.5, 0.0, r);
    float fade = smoothstep(0.0, 0.08, vLife) * pow(1.0 - vLife, 1.6);
    float alpha = soft * soft * fade * mix(0.1, 0.22, vActive);
    vec3 col = mix(vec3(0.82, 0.9, 1.0), vec3(0.95, 0.98, 1.0), vLife);
    gl_FragColor = vec4(col, alpha);
  }
`;

/** Cryovolcanic plumes: tall icy jets over erupting vents, faint wisps over dormant ones. */
export function Geysers({ field, grid, wind }: { field: TerrainField; grid: Grid; wind?: Wind }) {
  const { particles } = useQuality();
  const found = useMemo(() => {
    const out: { x: number; y: number; active: boolean }[] = [];
    grid.cells.forEach((row, y) => row.forEach((c, x) => {
      if (c.terrain === 'geyser' && c.revealed) out.push({ x, y, active: c.geyser_active });
    }));
    return out;
  }, [grid]);
  // Rebuild the particle buffers only when a charted vent appears or changes state.
  const vents = useKeyed(found, found.map(v => `${v.x},${v.y},${v.active ? 1 : 0}`).join('|'));

  const geometry = useMemo(() => {
    const perVent = (active: boolean) => Math.round((active ? ACTIVE_PARTICLES : DORMANT_PARTICLES) * particles);
    const count = vents.reduce((n, v) => n + perVent(v.active), 0);
    const origin = new Float32Array(count * 3);
    const params = new Float32Array(count * 3);
    let i = 0;
    for (const v of vents) {
      const base = field.cellToWorld(v.x, v.y);
      base.y -= 0.15;
      const n = perVent(v.active);
      for (let k = 0; k < n; k++, i++) {
        origin.set([base.x, base.y, base.z], i * 3);
        params.set([Math.random(), v.active ? 1 : 0, Math.random() * Math.PI * 2], i * 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aOrigin', new THREE.BufferAttribute(origin, 3));
    g.setAttribute('aParams', new THREE.BufferAttribute(params, 3));
    // Particles are placed in the shader; give the culler a generous box.
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, 0), Math.max(field.spanX, field.spanZ));
    return g;
  }, [vents, field, particles]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uWind: { value: new THREE.Vector2(0.15, 0) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }), []);
  useEffect(() => () => material.dispose(), [material]);

  // Grid +x/+y map to world +x/+z, so the wind's grid direction is its world direction.
  const windTarget = useMemo(() => {
    if (!wind) return new THREE.Vector2(0.15, 0);
    const a = (wind.direction_deg * Math.PI) / 180;
    return new THREE.Vector2(Math.cos(a), Math.sin(a)).multiplyScalar(Math.max(0.1, wind.speed));
  }, [wind]);
  useFrame(({ clock }, dt) => {
    material.uniforms.uTime.value = clock.elapsedTime;
    // Ease towards a new wind so plumes swing round instead of jumping.
    (material.uniforms.uWind.value as THREE.Vector2).lerp(windTarget, Math.min(1, dt * 1.5));
  });

  if (vents.length === 0) return null;
  return (
    <group>
      <points geometry={geometry} material={material} frustumCulled={false} />
      {vents.filter(v => v.active).map(v => {
        const p = field.cellToWorld(v.x, v.y);
        return <pointLight key={`${v.x},${v.y}`} position={[p.x, p.y + 1.2, p.z]} color="#bfe3ff" intensity={2.2} distance={4.5} decay={2} />;
      })}
    </group>
  );
}
