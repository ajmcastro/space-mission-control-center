import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Stars } from '@react-three/drei';
import { fbm } from './noise';
import { useQuality } from './quality';

/**
 * Enceladus has no atmosphere: the sky stays black by day and stars are always out.
 * Near the south pole the Sun skims the horizon, casting long shadows, and Saturn
 * hangs huge and low in the sky, lighting the night side with reflected "Saturnshine".
 */

const SATURN_DISTANCE = 620;
const SATURN_RADIUS = 92;
export const SATURN_DIR = new THREE.Vector3(-0.42, 0.16, -1).normalize();
const SUN_DAY_DIR = new THREE.Vector3(0.78, 0.5, 0.55).normalize();
const SUN_NIGHT_DIR = new THREE.Vector3(0.78, -0.25, 0.55).normalize();

function saturnTexture(): THREE.CanvasTexture {
  const w = 1024, h = 512;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d')!;
  const bands = ['#e8d8b4', '#d9c294', '#cbb07f', '#e3cfa6', '#bfa271', '#d6bf92', '#ecdcbb', '#c9ad7e', '#b89a6b', '#dcc79c'];
  for (let y = 0; y < h; y++) {
    const lat = y / h;
    const n = fbm(lat * 18, 0.5, 3, 4) + fbm(lat * 60, 2.5, 2, 9) * 0.4;
    const idx = Math.floor(Math.abs((lat * 9 + n * 2.2) % bands.length));
    const c = new THREE.Color(bands[idx]).lerp(new THREE.Color('#e9dfc8'), 0.38).lerp(new THREE.Color('#a9b9c6'), Math.max(0, (Math.abs(lat - 0.5) - 0.36) * 3));
    for (let x = 0; x < w; x += 8) {
      const v = 1 + fbm(x / 90, y / 6, 2, 3) * 0.1;
      ctx.fillStyle = `rgb(${Math.min(255, c.r * 255 * v)}, ${Math.min(255, c.g * 255 * v)}, ${Math.min(255, c.b * 255 * v)})`;
      ctx.fillRect(x, y, 8, 1);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Radial ring profile: C ring, B ring, Cassini division, A ring with the Encke gap. */
function ringTexture(): THREE.CanvasTexture {
  const w = 1024;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = 4;
  const ctx = cv.getContext('2d')!;
  for (let x = 0; x < w; x++) {
    const r = x / w;
    let a: number;
    if (r < 0.2) a = 0.12 + r * 0.6;                 // C ring
    else if (r < 0.55) a = 0.75 + Math.sin(r * 90) * 0.12; // B ring
    else if (r < 0.6) a = 0.06;                       // Cassini division
    else if (r < 0.95) a = 0.55 + Math.sin(r * 140) * 0.08; // A ring
    else a = 0.25;
    if (r > 0.88 && r < 0.895) a = 0.08;              // Encke gap
    a *= 0.85 + fbm(r * 80, 1, 2, 5) * 0.4;
    const shade = 200 + Math.round(fbm(r * 40, 3, 2, 7) * 60);
    ctx.fillStyle = `rgba(${shade + 20}, ${shade + 5}, ${shade - 25}, ${Math.max(0, Math.min(1, a))})`;
    ctx.fillRect(x, 0, 1, 4);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function glowTexture(): THREE.CanvasTexture {
  const s = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.08, 'rgba(255,250,235,0.95)');
  g.addColorStop(0.22, 'rgba(255,230,190,0.25)');
  g.addColorStop(1, 'rgba(255,220,170,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(cv);
}

function Saturn({ day }: { day: React.MutableRefObject<number> }) {
  const body = useMemo(saturnTexture, []);
  const rings = useMemo(ringTexture, []);
  const ringGeo = useMemo(() => {
    const inner = SATURN_RADIUS * 1.24, outer = SATURN_RADIUS * 2.27;
    const g = new THREE.RingGeometry(inner, outer, 160, 1);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      uv.setXY(i, (v.length() - inner) / (outer - inner), 0.5);
    }
    return g;
  }, []);
  useEffect(() => () => { body.dispose(); rings.dispose(); ringGeo.dispose(); }, [body, rings, ringGeo]);
  const bodyMat = useRef<THREE.MeshStandardMaterial>(null);
  const ringMat = useRef<THREE.MeshStandardMaterial>(null);
  // Local night on the Saturn-facing hemisphere means Saturn is near full phase in the sky.
  useFrame(() => {
    const n = 1 - day.current;
    if (bodyMat.current) bodyMat.current.emissiveIntensity = 0.22 + n * 0.85;
    if (ringMat.current) ringMat.current.emissiveIntensity = 0.3 + n * 0.8;
  });

  const position = SATURN_DIR.clone().multiplyScalar(SATURN_DISTANCE);
  return (
    <group position={position} rotation={[0.12, 0.5, 0.32]}>
      <mesh>
        <sphereGeometry args={[SATURN_RADIUS, 96, 64]} />
        <meshStandardMaterial ref={bodyMat} map={body} emissiveMap={body} emissive="#ffffff" roughness={1} metalness={0} fog={false} />
      </mesh>
      <mesh geometry={ringGeo} rotation={[-Math.PI / 2 + 0.08, 0, 0]}>
        <meshStandardMaterial ref={ringMat} map={rings} emissiveMap={rings} emissive="#ffffff" transparent side={THREE.DoubleSide} depthWrite={false} roughness={1} fog={false} />
      </mesh>
    </group>
  );
}

/** Sun, Saturnshine and sky fill; eases between day and night instead of snapping. */
function Lighting({ isNight, shadowExtent, day }: { isNight: boolean; shadowExtent: number; day: React.MutableRefObject<number> }) {
  const sun = useRef<THREE.DirectionalLight>(null);
  const saturnLight = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const sunSprite = useRef<THREE.Sprite>(null);
  const glow = useMemo(glowTexture, []);
  const { shadows, shadowMapSize } = useQuality();
  const dir = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, dt) => {
    const target = isNight ? 0 : 1;
    day.current += (target - day.current) * Math.min(1, dt * 0.8);
    const d = day.current;
    dir.copy(SUN_NIGHT_DIR).lerp(SUN_DAY_DIR, d).normalize();
    if (sun.current) {
      sun.current.position.copy(dir).multiplyScalar(shadowExtent * 2.2);
      sun.current.intensity = 3.2 * d;
      sun.current.color.setHSL(0.09, 0.35, 0.92 - (1 - d) * 0.2);
    }
    if (saturnLight.current) saturnLight.current.intensity = 0.12 + (1 - d) * 0.55;
    if (hemi.current) hemi.current.intensity = 0.3 + d * 0.45;
    if (sunSprite.current) {
      sunSprite.current.position.copy(dir).multiplyScalar(700);
      (sunSprite.current.material as THREE.SpriteMaterial).opacity = Math.max(0, d * 1.1 - 0.1);
    }
  });

  return (
    <>
      <directionalLight
        ref={sun}
        castShadow={shadows}
        shadow-mapSize={[shadowMapSize, shadowMapSize]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-camera-left={-shadowExtent}
        shadow-camera-right={shadowExtent}
        shadow-camera-top={shadowExtent}
        shadow-camera-bottom={-shadowExtent}
        shadow-camera-near={1}
        shadow-camera-far={shadowExtent * 5}
      />
      <directionalLight ref={saturnLight} position={SATURN_DIR.clone().multiplyScalar(100)} color="#ffd8a6" />
      <hemisphereLight ref={hemi} args={['#8ea6c8', '#2a3340']} />
      <sprite ref={sunSprite} scale={[90, 90, 1]}>
        <spriteMaterial map={glow} transparent depthWrite={false} blending={THREE.AdditiveBlending} fog={false} />
      </sprite>
    </>
  );
}

export function Sky({ isNight, shadowExtent, fogNear, fogFar }: {
  isNight: boolean; shadowExtent: number; fogNear: number; fogFar: number;
}) {
  const { scene } = useThree();
  const day = useRef(isNight ? 0 : 1);
  const { stars } = useQuality();
  useEffect(() => {
    scene.background = new THREE.Color('#020409');
    scene.fog = new THREE.Fog('#03060c', fogNear, fogFar);
    return () => { scene.fog = null; };
  }, [scene, fogNear, fogFar]);

  return (
    <>
      <Stars key={stars} radius={900} depth={120} count={stars} factor={5} saturation={0.15} fade speed={0.2} />
      <Saturn day={day} />
      <Lighting isNight={isNight} shadowExtent={shadowExtent} day={day} />
    </>
  );
}
