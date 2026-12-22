import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { SceneKit, Trigger, CameraFraming, useObjective } from '../SceneKit'
import { Terrain } from '../../systems/environment/Terrain'
import { TreeField, GrassField, Reeds, MistRibbons, type TreeSpec } from '../../systems/environment/nature'
import {
  Bench,
  Bridge,
  Glint,
  Lantern,
  MugPair,
  PeachObject,
  SeatedPerson,
  Streetlight,
  sampleBridgeDeck,
  useColliders,
  type BridgeDeckSpec,
} from '../../systems/environment/props'
import { PettableDog, COMET_NAME } from '../../systems/environment/creatures'
import { Particles } from '../../systems/particles/Particles'
import { Interactable } from '../../game/interactions/interactions'
import { PALETTES } from '../../systems/environment/palettes'
import { director } from '../../game/camera/director'
import { getDialogue } from '../../content/dialogue'
import { CHAPTER_TITLES } from '../../content/gameContent'
import {
  AFTER_RAIN_WHISPERS,
  FROST_GLASS_CONFIG,
  RADIO_MEMORIES,
  UNSENT_DRAFTS,
  type UnsentDraft,
  type UnsentDraftId,
} from '../../content/afterRain'
import { openDraftOverlay, openFrostGlassOverlay } from '../../ui/afterRainOverlayState'
import { useGame } from '../../store/gameStore'
import { runtime, type Bounds, type Collider } from '../../store/runtime'
import { audio } from '../../systems/audio/audio'
import { geo, storybook, glow } from '../../utils/assets'
import { clamp01, damp, fbm, lerp, mulberry32, smoothstep } from '../../utils/math'

/**
 * THE QUIET HOURS — 4:12 a.m., right after the Harbor Park storm.
 *
 * A black mirror lagoon with a wet stone shore around it. Three unsent drafts
 * lie along the water; she sets each one adrift as a little paper boat, and
 * with every release another lantern lights on the footbridge that crosses to
 * the Dawn Pier, where he is waiting. Everything here is hushed on purpose:
 * nothing can be failed, nothing hurries her.
 *
 * Coordinates: x east, z south, north is -z.
 */

const palette = PALETTES.afterRain

export const AFTER_RAIN_BOUNDS: Bounds = { minX: -68, maxX: 68, minZ: -74, maxZ: 74 }
export const WATER_Y = -0.55

/* ────────────────────────────────────────────────────────────────────────────
 * Layout
 * ──────────────────────────────────────────────────────────────────────────── */

const LAGOON_CX = 3.5
const LAGOON_CZ = 5
const LAGOON_RX = 19
const LAGOON_RZ = 26
/** Normalised lagoon radius at which the water meets the beach. */
const SHORE_Q = 0.93

const PIER_X = 0
const PIER_Z = -8
const PIER_Y = 0.28
const PIER_R = 3.7

const CONS_X = -22
const CONS_Z = -20
const CONS_APOTHEM = 4
const CONS_CORNER_R = CONS_APOTHEM / Math.cos(Math.PI / 8)

const BRIDGE_DECK: BridgeDeckSpec = {
  position: [-8.5, 0.23, -8],
  rotation: Math.PI / 2,
  length: 10,
  width: 2.6,
  arch: 0.16,
}

const SPAWN: [number, number] = [18, 42]
const BENCH_POS: [number, number] = [14.5, 36.5]
const RADIO_POS: [number, number] = [27.5, 10]
const SWING_POS: [number, number] = [20, -24]
const ROWAN_BENCH: [number, number] = [1.2, -9.8]
const FROST_POS: [number, number] = [CONS_X, CONS_Z - 3.3]
const TOAST_POS: [number, number] = [CONS_X, CONS_Z + 0.6]

export const AFTER_RAIN_LANDMARKS = {
  spawn: SPAWN,
  coffeeBench: BENCH_POS,
  draft19: UNSENT_DRAFTS[0].shorePosition,
  radio: RADIO_POS,
  swings: SWING_POS,
  draft58: UNSENT_DRAFTS[1].shorePosition,
  conservatory: [CONS_X, CONS_Z] as [number, number],
  draft99: UNSENT_DRAFTS[2].shorePosition,
  bridgeStart: [-13.5, -8] as [number, number],
  bridgeEnd: [-3.5, -8] as [number, number],
  pier: [PIER_X, PIER_Z] as [number, number],
  rowanBench: ROWAN_BENCH,
} as const

/** Normalised lagoon radius (1 = the nominal rim) with a gently irregular outline. */
export function lagoonQ(x: number, z: number): number {
  const nx = (x - LAGOON_CX) / LAGOON_RX
  const nz = (z - LAGOON_CZ) / LAGOON_RZ
  const d = Math.hypot(nx, nz)
  if (d < 1e-6) return 0
  const a = Math.atan2(nz, nx)
  const wob = 1 + 0.035 * Math.sin(3 * a + 0.7) + 0.022 * Math.sin(5 * a + 2)
  return d / wob
}

/** Inverse of `lagoonQ`: the world point at lagoon angle `a` and normalised radius `q`. */
function lagoonPoint(a: number, q: number): [number, number] {
  const wob = 1 + 0.035 * Math.sin(3 * a + 0.7) + 0.022 * Math.sin(5 * a + 2)
  const d = q * wob
  return [LAGOON_CX + LAGOON_RX * d * Math.cos(a), LAGOON_CZ + LAGOON_RZ * d * Math.sin(a)]
}

function padBlend(y: number, x: number, z: number, cx: number, cz: number, r0: number, r1: number, h: number) {
  const w = 1 - smoothstep((Math.hypot(x - cx, z - cz) - r0) / (r1 - r0))
  return w > 0 ? lerp(y, h, w) : y
}

/** Ground without the lagoon carved into it: damp turf that cups the water. */
function dryHeight(x: number, z: number): number {
  const q = lagoonQ(x, z)
  const swell = fbm(x * 0.05 + 11, z * 0.05 - 4, 3) * 0.28
  const bank = smoothstep((q - 1.15) / 1.1) * 0.9 + smoothstep((q - 1.9) / 1.4) * 1.1
  return 0.1 + swell + bank
}

const BENCH_PLAZA_Y = dryHeight(15, 36)
const RADIO_PAD_Y = dryHeight(RADIO_POS[0], RADIO_POS[1])
const SWING_PAD_Y = dryHeight(SWING_POS[0], SWING_POS[1])
const CONS_BASE_Y = dryHeight(CONS_X, CONS_Z)

/** Finite everywhere. The lagoon is carved here; the bridge and pier are the only dry crossing. */
export function afterRainHeight(x: number, z: number): number {
  const q = lagoonQ(x, z)
  const land = dryHeight(x, z)
  let y: number
  if (q >= SHORE_Q) {
    y = lerp(WATER_Y, land, smoothstep((q - SHORE_Q) / 0.14))
  } else {
    y = WATER_Y - 1.5 * smoothstep((SHORE_Q - q) / 0.35)
  }

  y = padBlend(y, x, z, 15, 36, 4.2, 7.5, BENCH_PLAZA_Y)
  y = padBlend(y, x, z, RADIO_POS[0], RADIO_POS[1], 3.8, 6.5, RADIO_PAD_Y)
  y = padBlend(y, x, z, SWING_POS[0], SWING_POS[1], 4.6, 8, SWING_PAD_Y)
  y = padBlend(y, x, z, CONS_X, CONS_Z, 5.6, 9.5, CONS_BASE_Y)

  // The dawn pier is a small raised island standing in the middle of the water.
  const pierMask = 1 - smoothstep((Math.hypot(x - PIER_X, z - PIER_Z) - PIER_R) / 1.3)
  if (pierMask > 0) y = lerp(y, PIER_Y, pierMask)

  y = sampleBridgeDeck(x, z, BRIDGE_DECK, y)
  return Number.isFinite(y) ? y : 0
}

/** The footbridge deck's walking height at world `x` (for things that stand on its rail line). */
function bridgeDeckY(x: number): number {
  const t = clamp01((x - (BRIDGE_DECK.position[0] - BRIDGE_DECK.length! / 2)) / BRIDGE_DECK.length!)
  return BRIDGE_DECK.position[1] + Math.sin(t * Math.PI) * BRIDGE_DECK.arch! + 0.05
}

/** The footbridge's centre line crosses the water at x = -13.5 … -3.5. */
const BRIDGE_LANTERN_XS = [-12, -8.5, -5]

const CONS_FLOOR_Y = CONS_BASE_Y + 0.02

/* ────────────────────────────────────────────────────────────────────────────
 * Shared tiny helpers
 * ──────────────────────────────────────────────────────────────────────────── */

type V3 = [number, number, number]

function ground(x: number, z: number, lift = 0): V3 {
  return [x, afterRainHeight(x, z) + lift, z]
}

/** Keeps trees, grass and reeds off every authored spot. [x, z, radius]. */
const KEEP_CLEAR: readonly (readonly [number, number, number])[] = [
  [SPAWN[0], SPAWN[1], 6.5],
  [15, 36, 7.5],
  [UNSENT_DRAFTS[0].shorePosition[0], UNSENT_DRAFTS[0].shorePosition[1], 4],
  [RADIO_POS[0], RADIO_POS[1], 6],
  [SWING_POS[0], SWING_POS[1], 8.5],
  [UNSENT_DRAFTS[1].shorePosition[0], UNSENT_DRAFTS[1].shorePosition[1], 4],
  [CONS_X, CONS_Z, 10.5],
  [CONS_X, CONS_Z + 7, 5.5],
  [UNSENT_DRAFTS[2].shorePosition[0], UNSENT_DRAFTS[2].shorePosition[1], 4],
  [-14, -8, 5],
]

function clearOfLandmarks(x: number, z: number, pad = 0): boolean {
  for (const [cx, cz, r] of KEEP_CLEAR) {
    if (Math.hypot(x - cx, z - cz) < r + pad) return false
  }
  return true
}

/** Ripples and lamp glints that the lagoon surface shades. Shared, mutable, never in React state. */
class LagoonFx {
  rings = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, -100, 0))
  lamps = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, 1, 0))
  cursor = 0
  dawn = 0
  dawnTarget = 0

  push(x: number, z: number, time: number, amp = 1) {
    this.rings[this.cursor].set(x, z, time, amp)
    this.cursor = (this.cursor + 1) % this.rings.length
  }

  setLamp(i: number, x: number, z: number, radius: number, strength: number) {
    this.lamps[i].set(x, z, radius, strength)
  }
}

/** Walks the puppet somewhere, then runs `cb` once she has arrived (or the walk times out). */
function usePuppetWalk() {
  const pending = useRef<{ cb: () => void; elapsed: number; maxSeconds: number } | null>(null)
  useFrame((_, dt) => {
    const p = pending.current
    if (!p) return
    p.elapsed += Math.min(dt, 0.05)
    const pup = runtime.puppet
    if (!pup) {
      pending.current = null
      return
    }
    if (pup.arrived || p.elapsed > p.maxSeconds) {
      pending.current = null
      p.cb()
    }
  })
  useEffect(
    () => () => {
      pending.current = null
    },
    [],
  )
  return useCallback((path: [number, number][], facing: number, pace: number, cb: () => void, maxSeconds = 4.2) => {
    runtime.puppet = { path, facing, pace, slide: true, arrived: false }
    pending.current = { cb, elapsed: 0, maxSeconds }
  }, [])
}

/** One soft radial puff, painted once and shared by steam. */
function makeSoftDotTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const ctx = c.getContext('2d')!
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,0.9)')
  g.addColorStop(0.45, 'rgba(255,255,255,0.32)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/* ────────────────────────────────────────────────────────────────────────────
 * The black mirror lagoon
 * ──────────────────────────────────────────────────────────────────────────── */

const LAGOON_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    #include <fog_vertex>
    gl_Position = projectionMatrix * mvPosition;
  }
`

const LAGOON_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform float uTime;
  uniform float uDawn;
  uniform vec2 uDawnDir;
  uniform vec2 uCenter;
  uniform vec2 uRadii;
  uniform vec3 uDeep;
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform vec3 uBlush;
  uniform vec3 uWarm;
  uniform vec4 uRings[6];
  uniform vec4 uLamps[6];
  varying vec3 vWorld;

  float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
  float noise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    vec2 u = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( hash( i ), hash( i + vec2( 1.0, 0.0 ) ), u.x ),
                mix( hash( i + vec2( 0.0, 1.0 ) ), hash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
  }

  void main() {
    vec2 wp = vWorld.xz;

    // The lagoon outline, so the water thins out to nothing where it meets the beach.
    vec2 nrm = ( wp - uCenter ) / uRadii;
    float ang = atan( nrm.y, nrm.x );
    float wob = 1.0 + 0.035 * sin( 3.0 * ang + 0.7 ) + 0.022 * sin( 5.0 * ang + 2.0 );
    float q = length( nrm ) / wob;

    // Barely-there capillary slope: this water is almost perfectly still.
    float n1 = noise( wp * 0.8 + vec2( uTime * 0.045, -uTime * 0.035 ) );
    float n2 = noise( wp * 2.1 - vec2( uTime * 0.06, uTime * 0.03 ) );
    vec2 slope = vec2( n1 - 0.5, n2 - 0.5 ) * 0.05;

    // Rain-drip rings still falling from the willows.
    float ringGlow = 0.0;
    for ( int i = 0; i < 6; i++ ) {
      vec4 r = uRings[ i ];
      float age = uTime - r.z;
      if ( age > 0.0 && age < 5.5 && r.w > 0.0 ) {
        vec2 d = wp - r.xy;
        float dist = length( d );
        float w = dist - age * 0.7;
        float env = exp( -w * w * 22.0 ) * ( 1.0 - age / 5.5 ) * r.w;
        float wave = sin( w * 17.0 );
        slope += ( d / max( dist, 0.001 ) ) * wave * env * 0.32;
        ringGlow += env * ( 0.5 + 0.5 * wave );
      }
    }

    vec3 viewDir = normalize( cameraPosition - vWorld );
    vec3 n = normalize( vec3( -slope.x, 1.0, -slope.y ) );
    float cosT = clamp( dot( n, viewDir ), 0.0, 1.0 );
    float fres = 0.07 + 0.93 * pow( 1.0 - cosT, 3.2 );

    // Silver sky in the mirror: bright at the horizon, deep navy overhead.
    vec3 rd = reflect( -viewDir, n );
    float h = clamp( rd.y, 0.0, 1.0 );
    vec3 sky = mix( uHorizon, uZenith, smoothstep( 0.0, 0.6, h ) );
    float az = max( dot( normalize( rd.xz + vec2( 1e-4 ) ), uDawnDir ), 0.0 );
    sky += uBlush * uDawn * pow( az, 3.0 ) * ( 1.0 - smoothstep( 0.0, 0.5, h ) ) * 1.4;
    vec3 col = mix( uDeep, sky, clamp( fres * 1.25 + 0.06, 0.0, 1.0 ) );

    // Warm lamps and little boats laid across the surface, broken up by the ripples.
    for ( int i = 0; i < 6; i++ ) {
      vec4 L = uLamps[ i ];
      if ( L.w > 0.0 ) {
        vec2 d = wp - L.xy;
        float g = exp( -dot( d, d ) / ( L.z * L.z ) );
        float streak = 0.55 + 0.45 * sin( d.x * 5.0 + d.y * 1.6 + uTime * 0.7 + n1 * 6.0 );
        col += uWarm * g * L.w * ( 0.3 + 0.7 * streak ) * ( 0.35 + 0.65 * ( 1.0 - cosT ) );
      }
    }
    col += uHorizon * ringGlow * 0.16;

    // Shore: a thin silver line where the black water kisses the wet stone.
    float rim = smoothstep( ${(SHORE_Q - 0.045).toFixed(3)}, ${SHORE_Q.toFixed(3)}, q );
    col += uHorizon * rim * 0.22;
    float alpha = mix( 0.97, 0.5, rim );

    gl_FragColor = vec4( col, alpha );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const LagoonWater = memo(function LagoonWater({ fx }: { fx: LagoonFx }) {
  const geometry = useMemo(() => new THREE.PlaneGeometry(LAGOON_RX * 2.3, LAGOON_RZ * 2.3, 1, 1), [])
  const material = useMemo(() => {
    const m = new THREE.ShaderMaterial({
        vertexShader: LAGOON_VERT,
        fragmentShader: LAGOON_FRAG,
        transparent: true,
        fog: true,
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {
            uTime: { value: 0 },
            uDawn: { value: 0 },
            uDawnDir: { value: new THREE.Vector2(dawnDirection()[0], dawnDirection()[1]) },
            uCenter: { value: new THREE.Vector2(LAGOON_CX, LAGOON_CZ) },
            uRadii: { value: new THREE.Vector2(LAGOON_RX, LAGOON_RZ) },
            uDeep: { value: new THREE.Color('#03060c') },
            uHorizon: { value: new THREE.Color('#8a9bb8') },
            uZenith: { value: new THREE.Color('#0b1426') },
            uBlush: { value: new THREE.Color('#e08c78') },
            uWarm: { value: new THREE.Color('#ffb36b') },
            uRings: { value: fx.rings },
            uLamps: { value: fx.lamps },
          },
        ]),
      })
    // merge() clones uniform arrays; the vectors must stay the ones the scene writes to.
    m.uniforms.uRings.value = fx.rings
    m.uniforms.uLamps.value = fx.lamps
    return m
  }, [fx])
  useLayoutEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime
    material.uniforms.uDawn.value = fx.dawn
  })

  return (
    <mesh
      geometry={geometry}
      material={material}
      position={[LAGOON_CX, WATER_Y, LAGOON_CZ]}
      rotation={[-Math.PI / 2, 0, 0]}
      renderOrder={2}
    />
  )
})

/** Occasional single drops from the willows, drawn as slow rings on the black water. */
function RainDrips({ fx }: { fx: LagoonFx }) {
  const rand = useMemo(() => mulberry32(412), [])
  const next = useRef(1.2)
  useFrame((state, dt) => {
    if (useGame.getState().phase === 'paused') return
    next.current -= Math.min(dt, 0.05)
    if (next.current > 0) return
    next.current = 1.1 + rand() * 2.4
    const a = rand() * Math.PI * 2
    const q = 0.25 + rand() * 0.6
    const [x, z] = lagoonPoint(a, q)
    fx.push(x, z, state.clock.elapsedTime, 0.55 + rand() * 0.45)
  })
  return null
}

/** Wet stones laid along the waterline, and the invisible shore that keeps her out of deep water. */
function buildShoreColliders(): Collider[] {
  const out: Collider[] = []
  const N = 112
  for (let i = 0; i < N; i++) {
    const [x, z] = lagoonPoint((i / N) * Math.PI * 2, 0.985)
    // The footbridge lands here, so the shore opens for it.
    if (x < -11 && Math.abs(z - PIER_Z) < 2.9) continue
    out.push({ kind: 'circle', x, z, r: 0.9, noCam: true })
  }
  // Flank the two mouths of the footbridge so nobody can wade round the ends of its rails.
  for (const mx of [-13.3, -3.5]) {
    for (const s of [-1, 1]) out.push({ kind: 'circle', x: mx, z: PIER_Z + s * 1.75, r: 0.45, noCam: true })
  }
  // The pier island has a low stone rim all the way round, open only to the bridge.
  for (let a = 0; a < Math.PI * 2; a += 0.17) {
    const ang = Math.atan2(Math.sin(a), Math.cos(a))
    if (Math.abs(Math.abs(ang) - Math.PI) < 0.6) continue
    out.push({ kind: 'circle', x: PIER_X + Math.cos(a) * 4, z: PIER_Z + Math.sin(a) * 4, r: 0.7, noCam: true })
  }
  return out
}

function ShoreStones() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const mat = useMemo(() => storybook({ color: '#3a414b', roughness: 0.55, rim: 0.5, rimColor: '#b8c6dc', gradient: 0.3 }), [])
  const items = useMemo(() => {
    const rand = mulberry32(88)
    const out: { x: number; y: number; z: number; sx: number; sy: number; sz: number; r: number }[] = []
    for (let i = 0; i < 150; i++) {
      const a = (i / 150) * Math.PI * 2 + rand() * 0.04
      const q = 0.96 + rand() * 0.07
      const [x, z] = lagoonPoint(a, q)
      if (x < -11.5 && Math.abs(z - PIER_Z) < 2.6) continue
      const s = 0.18 + rand() * 0.34
      out.push({ x, z, y: afterRainHeight(x, z) + s * 0.12, sx: s * 1.3, sy: s * 0.62, sz: s, r: rand() * 3 })
    }
    // A ring of heavier cobbles around the pier island, dark against the water.
    for (let a = 0; a < Math.PI * 2; a += 0.14) {
      if (Math.abs(Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) - Math.PI) < 0.55) continue
      const s = 0.32 + rand() * 0.22
      out.push({
        x: PIER_X + Math.cos(a) * (PIER_R + 0.1),
        z: PIER_Z + Math.sin(a) * (PIER_R + 0.1),
        y: PIER_Y - 0.08,
        sx: s * 1.3,
        sy: s * 0.9,
        sz: s,
        r: rand() * 3,
      })
    }
    return out
  }, [])

  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    items.forEach((it, i) => {
      d.position.set(it.x, it.y, it.z)
      d.rotation.set(0, it.r, 0)
      d.scale.set(it.sx, it.sy, it.sz)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
    })
    m.instanceMatrix.needsUpdate = true
  }, [items])

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={geo.sphere(8)}
      material={mat}
      frustumCulled={false}
    />
  )
}

function LagoonShore() {
  useColliders(buildShoreColliders, [])
  return <ShoreStones />
}

/** Puddles on the wet ground, silver by day-for-night and warm where a lamp lies in them. */
function Puddles() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    [],
  )
  const geometry = useMemo(() => {
    const g = new THREE.CircleGeometry(1, 18)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])
  const items = useMemo(() => {
    const rand = mulberry32(2024)
    const out: { x: number; z: number; y: number; sx: number; sz: number; r: number; warm: boolean }[] = []
    const warmSpots: [number, number][] = [
      [13.4, 34.6],
      [16.2, 38.8],
    ]
    let guard = 0
    while (out.length < 34 && guard++ < 900) {
      const x = (rand() - 0.5) * 120
      const z = (rand() - 0.5) * 140
      const q = lagoonQ(x, z)
      if (q < 1.05 || q > 2.6) continue
      if (!clearOfLandmarks(x, z, -2)) continue
      const s = 0.45 + rand() * 0.9
      out.push({ x, z, y: afterRainHeight(x, z) + 0.035, sx: s * 1.4, sz: s, r: rand() * 3, warm: false })
    }
    for (const [x, z] of warmSpots) {
      out.push({ x, z, y: afterRainHeight(x, z) + 0.04, sx: 0.95, sz: 0.62, r: 0.4, warm: true })
    }
    return out
  }, [])

  useLayoutEffect(
    () => () => {
      mat.dispose()
      geometry.dispose()
    },
    [mat, geometry],
  )
  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    const cool = new THREE.Color('#4b5d78')
    const warm = new THREE.Color('#8a6542')
    items.forEach((it, i) => {
      d.position.set(it.x, it.y, it.z)
      d.rotation.set(0, it.r, 0)
      d.scale.set(it.sx, 1, it.sz)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
      m.setColorAt(i, it.warm ? warm : cool)
    })
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  }, [items])

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={geometry}
      material={mat}
      frustumCulled={false}
      renderOrder={3}
    />
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * The south commuter bench: two warm coffees and a dog-eared book
 * ──────────────────────────────────────────────────────────────────────────── */

/** Which way the dawn comes up: low along the southern horizon, a little east. */
const DAWN_PHI = 1.9
function dawnDirection(): [number, number] {
  return [-Math.cos(DAWN_PHI), Math.sin(DAWN_PHI)]
}

const BENCH_ROT = Math.atan2(LAGOON_CX - BENCH_POS[0], LAGOON_CZ - BENCH_POS[1])

/** Rises from two cups: a handful of soft puffs on a slow loop, drawn additively. */
function Steam({ sources }: { sources: V3[] }) {
  const PER = 7
  const ref = useRef<THREE.InstancedMesh>(null)
  const tex = useMemo(() => makeSoftDotTexture(), [])
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: tex,
        color: '#ffffff',
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [tex],
  )
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const tint = useMemo(() => new THREE.Color(), [])
  useLayoutEffect(
    () => () => {
      tex.dispose()
      mat.dispose()
    },
    [tex, mat],
  )

  useFrame((state) => {
    const m = ref.current
    if (!m) return
    const t = state.clock.elapsedTime
    for (let s = 0; s < sources.length; s++) {
      const [sx, sy, sz] = sources[s]
      for (let k = 0; k < PER; k++) {
        const age = (t * 0.26 + k / PER + s * 0.37) % 1
        dummy.position.set(
          sx + Math.sin(t * 0.8 + k * 1.7 + s) * 0.035 * age,
          sy + age * 0.55,
          sz + Math.cos(t * 0.6 + k * 1.3) * 0.03 * age,
        )
        dummy.quaternion.copy(state.camera.quaternion)
        const sc = 0.04 + age * 0.16
        dummy.scale.set(sc, sc, sc)
        dummy.updateMatrix()
        m.setMatrixAt(s * PER + k, dummy.matrix)
        const fade = Math.min(1, age / 0.14) * (1 - age) * 0.5
        tint.setRGB(fade, fade * 0.93, fade * 0.84)
        m.setColorAt(s * PER + k, tint)
      }
    }
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, sources.length * PER]}
      geometry={geo.plane()}
      material={mat}
      frustumCulled={false}
      renderOrder={9}
    />
  )
}

function CoffeeCup({ position, turn = 0 }: { position: V3; turn?: number }) {
  const mats = useMemo(
    () => ({
      paper: storybook({ color: '#f3eee4', roughness: 0.82, rim: 0.4, rimColor: '#ffe8cc' }),
      sleeve: storybook({ color: '#a9764a', roughness: 0.7, rim: 0.2 }),
      band: storybook({ color: '#5f7f78', roughness: 0.7, rim: 0.2 }),
      lid: storybook({ color: '#4d3426', roughness: 0.6, rim: 0.3, rimColor: '#ffd9a8' }),
    }),
    [],
  )
  const cone = useMemo(() => new THREE.CylinderGeometry(0.052, 0.038, 0.16, 18), [])
  useLayoutEffect(() => () => cone.dispose(), [cone])
  return (
    <group position={position} rotation={[0, turn, 0]}>
      <mesh geometry={cone} material={mats.paper} position={[0, 0.08, 0]} castShadow />
      <mesh geometry={geo.cylinder(16)} material={mats.sleeve} position={[0, 0.09, 0]} scale={[0.1, 0.034, 0.1]} />
      <mesh geometry={geo.cylinder(16)} material={mats.band} position={[0, 0.058, 0]} scale={[0.092, 0.028, 0.092]} />
      <mesh geometry={geo.cylinder(16)} material={mats.lid} position={[0, 0.167, 0]} scale={[0.118, 0.022, 0.118]} castShadow />
      <mesh geometry={geo.sphere(10)} material={mats.lid} position={[0, 0.18, 0]} scale={[0.082, 0.034, 0.082]} />
    </group>
  )
}

function DogEaredBook({ position, rotation = 0 }: { position: V3; rotation?: number }) {
  const mats = useMemo(
    () => ({
      cover: storybook({ color: '#2f4b50', roughness: 0.8, rim: 0.3 }),
      pages: storybook({ color: '#e9e0cc', roughness: 0.95, rim: 0.2 }),
    }),
    [],
  )
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={geo.softBox(0.012)} material={mats.cover} position={[0, 0.02, 0]} scale={[0.21, 0.04, 0.3]} castShadow />
      <mesh geometry={geo.box()} material={mats.pages} position={[0.006, 0.02, 0]} scale={[0.2, 0.032, 0.288]} />
      {/* the folded corner: she can tell where he stopped */}
      <mesh geometry={geo.box()} material={mats.pages} position={[0.07, 0.048, 0.12]} rotation={[0, 0.5, 0.18]} scale={[0.05, 0.006, 0.05]} />
    </group>
  )
}

function CommuterBench({ onInspect }: { onInspect: () => void }) {
  const [bx, by, bz] = useMemo(() => ground(BENCH_POS[0], BENCH_POS[1]), [])
  const cos = Math.cos(BENCH_ROT)
  const sin = Math.sin(BENCH_ROT)
  const toWorld = (lx: number, lz: number): [number, number] => [bx + lx * cos + lz * sin, bz - lx * sin + lz * cos]

  // The lamp head reaches +x from its pole, so it stands just west of the bench and leans over its end.
  const poleX = bx - 1.7
  const poleZ = bz + 0.4
  const poleY = afterRainHeight(poleX, poleZ)
  const cupA = toWorld(-0.38, 0.04)
  const cupB = toWorld(0.42, -0.02)
  const steamSources = useMemo<V3[]>(
    () => [
      [cupA[0], by + 0.5 + 0.2, cupA[1]],
      [cupB[0], by + 0.5 + 0.2, cupB[1]],
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bx, by, bz],
  )

  return (
    <>
      <Bench position={[bx, by, bz]} rotation={BENCH_ROT} color="#3d3731" />
      <group position={[bx, by + 0.5, bz]} rotation={[0, BENCH_ROT, 0]}>
        <CoffeeCup position={[-0.38, 0, 0.04]} turn={0.4} />
        <CoffeeCup position={[0.42, 0, -0.02]} turn={-0.6} />
        <DogEaredBook position={[0.04, 0, 0.0]} rotation={0.45} />
      </group>
      <Steam sources={steamSources} />
      <Streetlight
        position={[poleX, poleY, poleZ]}
        height={4.4}
        color="#ffc48a"
        realLight
        intensity={26}
        flicker={false}
      />
      <Interactable
        id="after-rain-coffee"
        verb="inspect"
        label="the two warm coffee cups"
        position={[bx, by, bz]}
        radius={3}
        onInteract={onInspect}
      />
    </>
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * Unsent drafts, set adrift as paper boats
 * ──────────────────────────────────────────────────────────────────────────── */

const DRAFT_LABELS: Record<UnsentDraftId, string> = {
  'draft-19': 'a damp folded draft (#19)',
  'draft-58': 'a creased notebook draft (#58)',
  'draft-99': 'the last unsent draft (#99)',
}

function DraftNote({
  draft,
  released,
  onOpen,
}: {
  draft: UnsentDraft
  released: boolean
  onOpen: (draft: UnsentDraft) => void
}) {
  const [x, z] = draft.shorePosition
  const y = useMemo(() => afterRainHeight(x, z), [x, z])
  const mats = useMemo(
    () => ({
      paper: storybook({
        color: '#d9d4c5',
        roughness: 0.95,
        emissive: '#c9a56e',
        emissiveIntensity: 0.18,
        rim: 0.45,
        rimColor: '#fff0cf',
      }),
      stain: storybook({ color: '#8b97a8', roughness: 0.4, transparent: true, opacity: 0.5, depthWrite: false }),
    }),
    [],
  )
  const tilt = (x * 7.3 + z * 3.1) % 1

  return (
    <>
      {!released ? (
        <group position={[x, y, z]} rotation={[0, tilt * 3, 0]}>
          <mesh geometry={geo.cylinder(16)} material={mats.stain} position={[0, 0.025, 0]} scale={[0.95, 0.012, 0.6]} />
          <mesh geometry={geo.softBox(0.01)} material={mats.paper} position={[0, 0.05, 0]} rotation={[0.03, 0, -0.04]} scale={[0.34, 0.025, 0.25]} castShadow />
          <mesh geometry={geo.softBox(0.01)} material={mats.paper} position={[0.1, 0.075, 0.02]} rotation={[0, 0.2, 0.42]} scale={[0.17, 0.016, 0.24]} />
          <Glint position={[0, 0.32, 0]} color="#ffd9a0" size={1.25} intensity={0.8} />
        </group>
      ) : null}
      <Interactable
        id={`after-rain-${draft.id}`}
        verb="open"
        label={DRAFT_LABELS[draft.id]}
        position={[x, y, z]}
        radius={2.6}
        enabled={() => !released}
        onInteract={() => onOpen(draft)}
      />
    </>
  )
}

const BOAT_SLOT: Record<UnsentDraftId, number> = { 'draft-19': 3, 'draft-58': 4, 'draft-99': 5 }

function PaperBoat({ draft, fx }: { draft: UnsentDraft; fx: LagoonFx }) {
  const group = useRef<THREE.Group>(null)
  const disc = useRef<THREE.Mesh>(null)
  const t0 = useRef<number | null>(null)
  const arrived = useRef(false)
  const [sx, sz] = draft.shorePosition
  const [tx, tz] = draft.boatTarget
  const sy = useMemo(() => afterRainHeight(sx, sz), [sx, sz])
  const phase = useMemo(() => (sx * 1.7 + tz * 0.9) % (Math.PI * 2), [sx, tz])
  const heading = Math.atan2(tx - sx, tz - sz)

  const hull = useMemo(() => {
    const K = [0, 0.02, 0]
    const B = [0, 0.2, 0.44]
    const S = [0, 0.2, -0.44]
    const R = [0.19, 0.14, 0]
    const L = [-0.19, 0.14, 0]
    const A = [0, 0.48, 0]
    const P1 = [0, 0.15, 0.27]
    const P2 = [0, 0.15, -0.27]
    const tri = (a: number[], b: number[], c: number[]) => [...a, ...b, ...c]
    const sail = (dx: number) =>
      tri([A[0] + dx, A[1], A[2]], [P1[0] + dx, P1[1], P1[2]], [P2[0] + dx, P2[1], P2[2]])
    const verts = new Float32Array([
      ...tri(K, B, R),
      ...tri(K, R, S),
      ...tri(K, S, L),
      ...tri(K, L, B),
      ...sail(0.012),
      ...sail(-0.012),
    ])
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3))
    g.computeVertexNormals()
    return g
  }, [])
  const mats = useMemo(
    () => ({
      paper: storybook({
        color: '#f2e9d8',
        roughness: 0.9,
        emissive: '#ff9c48',
        emissiveIntensity: 0.38,
        rim: 0.5,
        rimColor: '#ffe9c4',
        side: THREE.DoubleSide,
      }),
      ember: glow('#ffcf86', 1),
      reflect: new THREE.MeshBasicMaterial({
        color: '#ff9a4a',
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    }),
    [],
  )
  const reflectGeo = useMemo(() => new THREE.CircleGeometry(0.75, 24), [])
  useLayoutEffect(
    () => () => {
      hull.dispose()
      reflectGeo.dispose()
      mats.reflect.dispose()
    },
    [hull, reflectGeo, mats],
  )

  useFrame((state) => {
    const g = group.current
    if (!g) return
    const t = state.clock.elapsedTime
    if (t0.current === null) t0.current = t
    const p = clamp01((t - t0.current) / 3.2)
    const e = p * p * (3 - 2 * p)
    const x = lerp(sx, tx, e)
    const z = lerp(sz, tz, e)
    const water = WATER_Y + 0.05
    const settle = smoothstep((p - 0.1) / 0.5)
    let y = lerp(sy + 0.14, water, settle)
    if (p >= 1) {
      y = water + Math.sin(t * 1.15 + phase) * 0.016
      if (!arrived.current) {
        arrived.current = true
        fx.push(tx, tz, t, 0.9)
      }
    } else {
      y += Math.sin(p * Math.PI) * 0.1
    }
    g.position.set(x, y, z)
    g.rotation.set(
      Math.sin(t * 0.9 + phase) * 0.035 * settle,
      heading + Math.sin(t * 0.33 + phase) * 0.18 * smoothstep((p - 0.6) / 0.4),
      Math.sin(t * 1.1 + phase) * 0.05 * settle,
    )
    fx.setLamp(BOAT_SLOT[draft.id], x, z, 1.7, 0.9 * smoothstep(p * 2))
    const d = disc.current
    if (d) {
      d.position.set(x, WATER_Y + 0.02, z)
      const s = smoothstep((p - 0.3) / 0.5) * (0.92 + Math.sin(t * 1.3 + phase) * 0.06)
      d.scale.setScalar(Math.max(0.0001, s))
    }
  })

  return (
    <>
      <group ref={group} position={[sx, sy + 0.14, sz]}>
        <mesh geometry={hull} material={mats.paper} castShadow />
        <mesh geometry={geo.sphere(8)} material={mats.ember} position={[0, 0.17, 0]} scale={0.15} />
        <Glint position={[0, 0.2, 0]} color="#ffb86a" size={1.1} intensity={0.9} />
      </group>
      <mesh
        ref={disc}
        geometry={reflectGeo}
        material={mats.reflect}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[sx, WATER_Y + 0.02, sz]}
        scale={0.0001}
        renderOrder={4}
      />
    </>
  )
}

function PaperBoatFleet({ released, fx }: { released: UnsentDraftId[]; fx: LagoonFx }) {
  return (
    <>
      {UNSENT_DRAFTS.filter((d) => released.includes(d.id)).map((d) => (
        <PaperBoat key={d.id} draft={d} fx={fx} />
      ))}
    </>
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * The little radio on the east wall
 * ──────────────────────────────────────────────────────────────────────────── */

function RadioWall({ onTune }: { onTune: () => void }) {
  const x = RADIO_POS[0]
  const z = RADIO_POS[1]
  const y = RADIO_PAD_Y
  const dial = useRef<THREE.Mesh>(null)
  const tuned = useRef(0)
  const mats = useMemo(
    () => ({
      stone: storybook({ color: '#4a5059', roughness: 0.75, rim: 0.4, rimColor: '#b4c3da', gradient: 0.35 }),
      cap: storybook({ color: '#5b616a', roughness: 0.7, rim: 0.45, rimColor: '#c4d0e4' }),
      body: storybook({ color: '#a8754a', roughness: 0.6, rim: 0.45, rimColor: '#ffd8a8' }),
      trim: storybook({ color: '#e5d6b6', roughness: 0.55, rim: 0.3 }),
      grille: storybook({ color: '#2a211c', roughness: 0.9 }),
      metal: storybook({ color: '#b9bfc7', roughness: 0.3, metalness: 0.7, rim: 0.5 }),
      dial: glow('#ffb458', 0.98),
    }),
    [],
  )
  useColliders(() => [{ kind: 'box', x, z, hw: 0.34, hd: 2.45, rot: 0 }], [x, z])

  useFrame((state, dt) => {
    tuned.current = damp(tuned.current, 0, 0.7, Math.min(dt, 0.05))
    const m = dial.current
    if (m) {
      const breathe = 0.92 + Math.sin(state.clock.elapsedTime * 1.6) * 0.05
      m.scale.set(0.3 * (breathe + tuned.current * 0.2), 0.07 * (1 + tuned.current * 0.5), 0.02)
    }
  })

  return (
    <group position={[x, y, z]}>
      <mesh geometry={geo.softBox(0.05)} material={mats.stone} position={[0, 0.375, 0]} scale={[0.62, 0.75, 4.8]} castShadow receiveShadow />
      {[-1.9, -0.95, 0, 0.95, 1.9].map((oz) => (
        <mesh key={oz} geometry={geo.softBox(0.03)} material={mats.cap} position={[0, 0.79, oz]} scale={[0.76, 0.08, 0.92]} castShadow />
      ))}
      <group position={[0, 0.83, -0.35]} rotation={[0, -Math.PI / 2, 0]}>
        <mesh geometry={geo.softBox(0.04)} material={mats.body} position={[0, 0.135, 0]} scale={[0.46, 0.27, 0.17]} castShadow />
        <mesh geometry={geo.box()} material={mats.trim} position={[0, 0.135, 0.087]} scale={[0.42, 0.23, 0.006]} />
        {[-0.13, -0.075, -0.02].map((gx) => (
          <mesh key={gx} geometry={geo.box()} material={mats.grille} position={[gx - 0.04, 0.115, 0.093]} scale={[0.03, 0.15, 0.006]} />
        ))}
        <mesh ref={dial} geometry={geo.box()} material={mats.dial} position={[0.1, 0.185, 0.094]} scale={[0.3, 0.07, 0.02]} />
        {[0.07, 0.15].map((kx) => (
          <mesh
            key={kx}
            geometry={geo.cylinder(10)}
            material={mats.metal}
            position={[kx, 0.08, 0.1]}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[0.05, 0.03, 0.05]}
          />
        ))}
        <mesh geometry={geo.cylinder(5)} material={mats.metal} position={[0.19, 0.5, -0.04]} rotation={[0, 0, -0.34]} scale={[0.008, 0.52, 0.008]} />
        <Glint position={[0.1, 0.19, 0.12]} color="#ffb458" size={1.05} intensity={0.9} />
      </group>
      <Interactable
        id="after-rain-radio"
        verb="ring"
        label="tune the small radio"
        position={[x, y, z]}
        radius={2.6}
        onInteract={() => {
          onTune()
          tuned.current = 1
        }}
      />
    </group>
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * Weeping willow curtains
 * ──────────────────────────────────────────────────────────────────────────── */

function WillowCurtain({
  center,
  radius,
  arc,
  y,
  count,
  seed,
}: {
  center: [number, number, number]
  radius: number
  /** Start and end angle of the hanging arc, radians (0 = +x, π/2 = +z). */
  arc: [number, number]
  y: number
  count: number
  seed: number
}) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const mat = useMemo(
    () => storybook({ color: '#8a9650', roughness: 1, rim: 0.3, rimColor: '#d6dca0', side: THREE.DoubleSide }),
    [],
  )
  const geometry = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.07, 1, 1, 4)
    g.translate(0, -0.5, 0)
    return g
  }, [])
  const strands = useMemo(() => {
    const rand = mulberry32(seed)
    return Array.from({ length: count }, (_, i) => {
      const a = lerp(arc[0], arc[1], (i + rand() * 0.8) / count)
      const r = radius + (rand() - 0.5) * 0.9
      return {
        x: center[0] + Math.cos(a) * r,
        z: center[2] + Math.sin(a) * r,
        len: 1.9 + rand() * 1.5,
        yaw: rand() * Math.PI,
        phase: rand() * 6.28,
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, seed, radius, arc[0], arc[1], center[0], center[2]])
  const dummy = useMemo(() => new THREE.Object3D(), [])

  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  useFrame((state) => {
    const m = ref.current
    if (!m) return
    const t = state.clock.elapsedTime
    for (let i = 0; i < strands.length; i++) {
      const s = strands[i]
      dummy.position.set(s.x, y, s.z)
      dummy.rotation.set(Math.sin(t * 0.55 + s.phase) * 0.06, s.yaw, Math.sin(t * 0.43 + s.phase * 1.3) * 0.05)
      dummy.scale.set(1, s.len, 1)
      dummy.updateMatrix()
      m.setMatrixAt(i, dummy.matrix)
    }
    m.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, count]}
      geometry={geometry}
      material={mat}
      frustumCulled={false}
    />
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * The willow swing frame
 * ──────────────────────────────────────────────────────────────────────────── */

const SWING_HOLD = 'after-rain-swing'
const SWING_SEAT_X = SWING_POS[0] - 0.9
const SWING_BEAM_Y = 2.62
const SWING_CHAIN = 2.02
const SWING_GRIP_L = new THREE.Vector3(-0.28, 0.74, -0.06)
const SWING_GRIP_R = new THREE.Vector3(0.28, 0.74, -0.06)

function makeCheetahTexture() {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 256
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#d9a03c'
  ctx.fillRect(0, 0, 64, 256)
  const rand = mulberry32(55)
  for (let i = 0; i < 46; i++) {
    const x = rand() * 64
    const y = rand() * 256
    const r = 2 + rand() * 3.4
    ctx.fillStyle = '#2a1b10'
    ctx.beginPath()
    ctx.ellipse(x, y, r, r * (0.7 + rand() * 0.5), rand() * 3, 0, Math.PI * 2)
    ctx.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function WillowSwings() {
  const gy = useMemo(() => afterRainHeight(SWING_POS[0], SWING_POS[1]), [])
  const seatPivot = useRef<THREE.Group>(null)
  const otherPivot = useRef<THREE.Group>(null)
  const ribbon = useRef<THREE.Mesh>(null)
  const theta = useRef(0)
  const amp = useRef(0.025)
  const phase = useRef<'idle' | 'walking' | 'seated'>('idle')
  const dialogueSeen = useRef(false)
  const dialogueDoneAt = useRef<number | null>(null)
  const creak = useRef(0)
  const [engaged, setEngaged] = useState(false)
  const walk = usePuppetWalk()

  const mats = useMemo(
    () => ({
      timber: storybook({ color: '#5f4733', roughness: 0.95, rim: 0.35, rimColor: '#b9c6dc', gradient: 0.3 }),
      chain: storybook({ color: '#a9b2bd', roughness: 0.35, metalness: 0.7, rim: 0.5 }),
      seat: storybook({ color: '#8a6845', roughness: 0.8, rim: 0.3 }),
      crown: storybook({ color: '#4d5a30', roughness: 1, rim: 0.3, rimColor: '#c4cd86', gradient: 0.35 }),
    }),
    [],
  )
  const cheetahTex = useMemo(() => makeCheetahTexture(), [])
  const ribbonMat = useMemo(
    () => new THREE.MeshStandardMaterial({ map: cheetahTex, side: THREE.DoubleSide, roughness: 0.75 }),
    [cheetahTex],
  )
  const ribbonGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.09, 0.9, 1, 6)
    g.translate(0, -0.45, 0)
    return g
  }, [])
  useLayoutEffect(
    () => () => {
      cheetahTex.dispose()
      ribbonMat.dispose()
      ribbonGeo.dispose()
    },
    [cheetahTex, ribbonMat, ribbonGeo],
  )

  useColliders(
    () => [
      ...[-2, 2].flatMap((dx) =>
        [-1.3, 1.3].map((dz) => ({
          kind: 'circle' as const,
          x: SWING_POS[0] + dx,
          z: SWING_POS[1] + dz,
          r: 0.14,
        })),
      ),
      // the crown willow's trunk behind the frame
      { kind: 'circle' as const, x: SWING_POS[0] + 1.2, z: SWING_POS[1] - 3.8, r: 0.5 },
    ],
    [],
  )

  const restore = useCallback(() => {
    runtime.posing = (fig) => {
      fig.root.position.set(0, 0, 0)
      fig.root.rotation.set(0, 0, 0)
      runtime.posing = null
    }
    runtime.puppet = null
    director.hold(null)
    runtime.holdControl(SWING_HOLD, false)
  }, [])

  const exitSwing = useCallback(() => {
    if (phase.current === 'idle') return
    phase.current = 'idle'
    setEngaged(false)
    dialogueSeen.current = false
    dialogueDoneAt.current = null
    restore()
    const landZ = SWING_POS[1] + 1.5
    runtime.playerPos.set(SWING_SEAT_X, afterRainHeight(SWING_SEAT_X, landZ), landZ)
    runtime.playerFacing = 0
  }, [restore])

  const onSeated = useCallback(() => {
    if (phase.current !== 'walking') return
    phase.current = 'seated'
    runtime.puppet = { path: [], facing: 0, pace: 0, slide: true, arrived: true }
    runtime.playerPos.set(SWING_SEAT_X, gy, SWING_POS[1])
    runtime.playerFacing = 0
    runtime.posing = (figure) => {
      const th = theta.current
      const seatY = SWING_BEAM_Y - SWING_CHAIN * Math.cos(th)
      const seatZ = SWING_CHAIN * Math.sin(th)
      figure.root.position.set(0, (seatY - 0.31) / 0.93, -seatZ / 0.93)
      figure.root.rotation.set(th, 0, 0)
      figure.sit(1, 0.38)
      figure.reach(0, SWING_GRIP_L, 1)
      figure.reach(1, SWING_GRIP_R, 1)
    }
    audio.cue('swingCreak')
    dialogueSeen.current = false
    dialogueDoneAt.current = null
    useGame.getState().startDialogue(getDialogue('afterRain.swings'))
  }, [gy])

  const sit = useCallback(() => {
    if (phase.current !== 'idle') return
    phase.current = 'walking'
    setEngaged(true)
    runtime.holdControl(SWING_HOLD, true)
    director.hold({
      pos: [SWING_SEAT_X + 2.6, gy + 1.75, SWING_POS[1] - 3.1],
      look: [SWING_SEAT_X - 3.5, gy + 0.5, SWING_POS[1] + 20],
      duration: 1.4,
      fov: 52,
    })
    walk([[SWING_SEAT_X, SWING_POS[1]]], 0, 1.5, onSeated)
  }, [gy, walk, onSeated])

  // Any key steps her off once the swing has said its piece. Owned by the effect: removed on unmount.
  useEffect(() => {
    if (!engaged) return
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
      const doneAt = dialogueDoneAt.current
      if (phase.current !== 'seated' || doneAt === null) return
      if (performance.now() - doneAt < 700) return
      exitSwing()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [engaged, exitSwing])

  useEffect(
    () => () => {
      if (phase.current !== 'idle') restore()
      phase.current = 'idle'
    },
    [restore],
  )

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const seated = phase.current === 'seated'
    amp.current = damp(amp.current, seated ? 0.17 : 0.025, seated ? 1.1 : 1.8, dt)
    theta.current = amp.current * Math.sin(t * 2.2)
    if (seatPivot.current) seatPivot.current.rotation.x = -theta.current
    if (otherPivot.current) otherPivot.current.rotation.x = Math.sin(t * 1.45 + 1) * 0.032 - theta.current * 0.15
    if (ribbon.current) {
      ribbon.current.rotation.z = Math.sin(t * 0.9) * 0.1
      ribbon.current.rotation.x = Math.sin(t * 0.7 + 1) * 0.12
    }
    if (!seated) return

    creak.current -= dt
    if (creak.current <= 0 && amp.current > 0.08) {
      creak.current = 2.9
      audio.cue('swingCreak')
    }
    const open = useGame.getState().dialogue !== null
    if (open) dialogueSeen.current = true
    else if (dialogueSeen.current && dialogueDoneAt.current === null) dialogueDoneAt.current = performance.now()
    // If nobody touches a key, the evening carries on without her sitting here forever.
    if (dialogueDoneAt.current !== null && performance.now() - dialogueDoneAt.current > 16000) exitSwing()
  })

  const frameLegs = useMemo(() => {
    const tilt = Math.atan2(1.3, SWING_BEAM_Y)
    const len = Math.hypot(1.3, SWING_BEAM_Y)
    return [-2, 2].flatMap((dx) => [-1, 1].map((s) => ({ dx, s, tilt, len })))
  }, [])

  return (
    <>
    <group position={[SWING_POS[0], gy, SWING_POS[1]]}>
      <mesh geometry={geo.softBox(0.04)} material={mats.timber} position={[0, SWING_BEAM_Y, 0]} scale={[4.5, 0.17, 0.17]} castShadow />
      {frameLegs.map((l) => (
        <mesh
          key={`${l.dx}${l.s}`}
          geometry={geo.cylinder(8)}
          material={mats.timber}
          position={[l.dx, SWING_BEAM_Y / 2, (l.s * 1.3) / 2]}
          rotation={[-l.s * l.tilt, 0, 0]}
          scale={[0.11, l.len, 0.11]}
          castShadow
        />
      ))}

      {/* her swing: a cheetah-print ribbon on one chain, a carved peach on the other */}
      <group ref={seatPivot} position={[-0.9, SWING_BEAM_Y, 0]}>
        {[-0.26, 0.26].map((cx) => (
          <mesh key={cx} geometry={geo.cylinder(6)} material={mats.chain} position={[cx, -SWING_CHAIN / 2, 0]} scale={[0.026, SWING_CHAIN, 0.026]} />
        ))}
        <mesh geometry={geo.softBox(0.03)} material={mats.seat} position={[0, -SWING_CHAIN, 0]} scale={[0.52, 0.06, 0.28]} castShadow />
        <mesh ref={ribbon} geometry={ribbonGeo} material={ribbonMat} position={[-0.26, -0.55, 0.02]} />
        <PeachObject position={[0.27, -1.1, 0.03]} scale={0.55} color="#f2a07c" />
      </group>
      <group ref={otherPivot} position={[0.9, SWING_BEAM_Y, 0]}>
        {[-0.26, 0.26].map((cx) => (
          <mesh key={cx} geometry={geo.cylinder(6)} material={mats.chain} position={[cx, -SWING_CHAIN / 2, 0]} scale={[0.026, SWING_CHAIN, 0.026]} />
        ))}
        <mesh geometry={geo.softBox(0.03)} material={mats.seat} position={[0, -SWING_CHAIN, 0]} scale={[0.52, 0.06, 0.28]} castShadow />
      </group>

      {/* the crown of the willow that hangs over it all */}
      <mesh geometry={geo.cylinder(8)} material={mats.timber} position={[1.2, 2.1, -3.8]} rotation={[0.18, 0, -0.2]} scale={[0.5, 4.5, 0.5]} castShadow />
      <mesh geometry={geo.blob()} material={mats.crown} position={[0.4, 4.7, -2.4]} scale={[7.4, 2.2, 7.4]} />
      <Lantern position={[0, 0, 0]} style="hanging" height={SWING_BEAM_Y} color="#ffc27a" />
    </group>
    <WillowCurtain
      center={[SWING_POS[0] + 0.4, 0, SWING_POS[1] - 2.4]}
      radius={3.3}
      arc={[-0.2, Math.PI + 0.2]}
      y={4.1 + gy}
      count={64}
      seed={4321}
    />
    <Interactable
      id="after-rain-swings"
      verb="sit"
      label="sit on the willow swing"
      position={[SWING_POS[0], gy, SWING_POS[1]]}
      radius={2.6}
      enabled={() => phase.current === 'idle'}
      onInteract={sit}
    />
    </>
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * The frosted conservatory: an octagon of iron and fogged glass, open to the south
 * ──────────────────────────────────────────────────────────────────────────── */

const CONS_POST_H = 3.2
const _up = new THREE.Vector3(0, 1, 0)

/** Position, orientation and length of a strut running from `a` to `b`. */
function strut(a: V3, b: V3) {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
  const len = dir.length()
  const q = new THREE.Quaternion().setFromUnitVectors(_up, dir.normalize())
  return {
    pos: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] as V3,
    quat: q,
    len,
  }
}

function makeFrostTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')!
  ctx.fillStyle = 'rgba(205,220,238,0.62)'
  ctx.fillRect(0, 0, 128, 128)
  const rand = mulberry32(909)
  for (let i = 0; i < 360; i++) {
    ctx.fillStyle = `rgba(255,255,255,${(0.05 + rand() * 0.16).toFixed(3)})`
    ctx.beginPath()
    ctx.arc(rand() * 128, rand() * 128, 0.6 + rand() * 2.2, 0, Math.PI * 2)
    ctx.fill()
  }
  // Slow runnels where the fog has beaded and slid down the glass.
  for (let i = 0; i < 9; i++) {
    const x = 8 + rand() * 112
    const g = ctx.createLinearGradient(0, 0, 0, 128)
    g.addColorStop(0, 'rgba(120,145,175,0)')
    g.addColorStop(0.5, 'rgba(120,145,175,0.26)')
    g.addColorStop(1, 'rgba(120,145,175,0)')
    ctx.fillStyle = g
    ctx.fillRect(x, 0, 1.4, 128)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function makeHeartGeometry() {
  const s = new THREE.Shape()
  s.moveTo(5, 5)
  s.bezierCurveTo(5, 5, 4, 0, 0, 0)
  s.bezierCurveTo(-6, 0, -6, 7, -6, 7)
  s.bezierCurveTo(-6, 11, -3, 15.4, 5, 19)
  s.bezierCurveTo(12, 15.4, 16, 11, 16, 7)
  s.bezierCurveTo(16, 7, 16, 0, 10, 0)
  s.bezierCurveTo(7, 0, 5, 5, 5, 5)
  const g = new THREE.ShapeGeometry(s, 12)
  g.translate(-5, -9.5, 0)
  g.scale(0.048, -0.048, 0.048)
  return g
}

const FROST_COOL = new THREE.Color('#8798b4')
const FROST_WARM = new THREE.Color('#d9b394')

function Conservatory({
  revealed,
  onFrost,
  onToast,
}: {
  revealed: boolean
  onFrost: () => void
  onToast: () => void
}) {
  const floorY = CONS_FLOOR_Y
  const A = CONS_APOTHEM
  const R = CONS_CORNER_R
  const light = useRef<THREE.PointLight>(null)
  const heart = useRef<THREE.Mesh>(null)
  const glowT = useRef(0)

  const mats = useMemo(() => {
    const frostTex = makeFrostTexture()
    return {
      frostTex,
      iron: storybook({ color: '#1c2026', roughness: 0.5, metalness: 0.6, rim: 0.65, rimColor: '#cfd9ec' }),
      frost: new THREE.MeshBasicMaterial({
        map: frostTex,
        color: FROST_COOL.clone(),
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      roof: storybook({
        color: '#9fb0c8',
        roughness: 0.3,
        rim: 0.7,
        rimColor: '#eaf2ff',
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      floor: storybook({ color: '#444a52', roughness: 0.6, rim: 0.35, rimColor: '#aebbd2', gradient: 0.3 }),
      rug: storybook({ color: '#40262c', roughness: 1, rim: 0.1 }),
      rugBand: storybook({ color: '#6e5240', roughness: 1, rim: 0.1 }),
      wood: storybook({ color: '#6d5039', roughness: 0.85, rim: 0.35, rimColor: '#ffd9ad' }),
      saucer: storybook({ color: '#e8dfd0', roughness: 0.4, rim: 0.4 }),
      crumb: storybook({ color: '#b97b3f', roughness: 1, rim: 0.2 }),
      jar: storybook({ color: '#cfe0ea', roughness: 0.1, rim: 0.8, rimColor: '#ffffff', transparent: true, opacity: 0.38, depthWrite: false }),
      wax: storybook({ color: '#efe4c8', roughness: 0.7, rim: 0.3 }),
      flame: glow('#ffd28a', 1),
      heart: new THREE.MeshBasicMaterial({
        color: '#ff9575',
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    }
  }, [])
  const heartGeo = useMemo(() => makeHeartGeometry(), [])
  const archGeo = useMemo(() => new THREE.TorusGeometry(1.35, 0.045, 6, 28, Math.PI), [])
  const sides = useMemo(
    () =>
      Array.from({ length: 8 }, (_, k) => {
        const phi = (k * Math.PI) / 4
        return { k, phi, nx: Math.sin(phi), nz: Math.cos(phi) }
      }),
    [],
  )
  const corners = useMemo(
    () =>
      Array.from({ length: 8 }, (_, j) => {
        const phi = ((j + 0.5) * Math.PI) / 4
        return { j, x: CONS_X + Math.sin(phi) * R, z: CONS_Z + Math.cos(phi) * R }
      }),
    [R],
  )
  const ribs = useMemo(
    () =>
      corners.map((c) => {
        const rr = 1.1
        const base: V3 = [CONS_X + (c.x - CONS_X) * rr, floorY + CONS_POST_H, CONS_Z + (c.z - CONS_Z) * rr]
        return { j: c.j, ...strut(base, [CONS_X, floorY + CONS_POST_H + 1.45, CONS_Z]) }
      }),
    [corners, floorY],
  )

  useLayoutEffect(
    () => () => {
      mats.frostTex.dispose()
      mats.frost.dispose()
      mats.heart.dispose()
      heartGeo.dispose()
      archGeo.dispose()
    },
    [mats, heartGeo, archGeo],
  )

  useColliders(
    () => [
      ...corners.map((c) => ({ kind: 'circle' as const, x: c.x, z: c.z, r: 0.14 })),
      // Glass panes: every side but the open southern archway (k = 0).
      ...sides
        .filter((s) => s.k !== 0)
        .map((s) => ({
          kind: 'box' as const,
          x: CONS_X + s.nx * A,
          z: CONS_Z + s.nz * A,
          hw: 1.45,
          hd: 0.07,
          rot: -s.phi,
          noCam: true,
        })),
      { kind: 'circle' as const, x: TOAST_POS[0], z: TOAST_POS[1], r: 0.5 },
    ],
    [],
  )

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime
    glowT.current = damp(glowT.current, revealed ? 1 : 0, 0.9, Math.min(dt, 0.05))
    const g = glowT.current
    mats.frost.color.lerpColors(FROST_COOL, FROST_WARM, g)
    mats.frost.opacity = 0.55 - g * 0.12
    mats.heart.opacity = g * (0.82 + Math.sin(t * 1.4) * 0.12)
    if (heart.current) heart.current.visible = g > 0.01
    const l = light.current
    if (l) {
      const flicker = 0.93 + Math.sin(t * 7.1) * 0.035 + Math.sin(t * 3.3 + 1) * 0.03
      l.intensity = (11 + g * 9) * flicker
    }
  })

  const tableTop = floorY + 0.64
  const tx = TOAST_POS[0]
  const tz = TOAST_POS[1]

  return (
    <>
      {/* octagonal stone floor and the rug she will not need to wipe her feet on */}
      <mesh geometry={geo.cylinder(8)} material={mats.floor} position={[CONS_X, floorY - 0.15, CONS_Z]} rotation={[0, Math.PI / 8, 0]} scale={[R * 2.04, 0.3, R * 2.04]} receiveShadow />
      <mesh geometry={geo.cylinder(28)} material={mats.rug} position={[CONS_X, floorY + 0.006, CONS_Z + 0.2]} scale={[4.2, 0.012, 4.2]} />
      <mesh geometry={geo.cylinder(28)} material={mats.rugBand} position={[CONS_X, floorY + 0.012, CONS_Z + 0.2]} scale={[3.3, 0.012, 3.3]} />
      <mesh geometry={geo.cylinder(28)} material={mats.rug} position={[CONS_X, floorY + 0.018, CONS_Z + 0.2]} scale={[3.0, 0.012, 3.0]} />

      {/* wrought-iron posts */}
      {corners.map((c) => (
        <group key={c.j} position={[c.x, floorY, c.z]}>
          <mesh geometry={geo.cylinder(8)} material={mats.iron} position={[0, CONS_POST_H / 2, 0]} scale={[0.15, CONS_POST_H, 0.15]} castShadow />
          <mesh geometry={geo.sphere(8)} material={mats.iron} position={[0, CONS_POST_H + 0.06, 0]} scale={0.24} />
          <mesh geometry={geo.cylinder(8)} material={mats.iron} position={[0, 0.08, 0]} scale={[0.26, 0.16, 0.26]} />
        </group>
      ))}

      {/* sides: fogged panes, iron mullions and a top rail */}
      {sides.map((s) => (
        <group key={s.k} position={[CONS_X + s.nx * A, floorY, CONS_Z + s.nz * A]} rotation={[0, s.phi, 0]}>
          {s.k !== 0 ? (
            <>
              <mesh geometry={geo.plane()} material={mats.frost} position={[0, CONS_POST_H / 2 + 0.05, 0]} scale={[3.2, CONS_POST_H - 0.1, 1]} renderOrder={5} />
              <mesh geometry={geo.box()} material={mats.iron} position={[0, 1.1, 0]} scale={[3.3, 0.05, 0.06]} />
              <mesh geometry={geo.box()} material={mats.iron} position={[0, CONS_POST_H * 0.72, 0]} scale={[3.3, 0.045, 0.06]} />
              <mesh geometry={geo.box()} material={mats.iron} position={[0, CONS_POST_H / 2, 0]} scale={[0.05, CONS_POST_H, 0.06]} />
            </>
          ) : (
            // the open archway: only an iron arch to say "come in"
            <>
              <mesh geometry={archGeo} material={mats.iron} position={[0, 1.7, 0]} castShadow />
              {[-1.35, 1.35].map((jx) => (
                <mesh key={jx} geometry={geo.cylinder(6)} material={mats.iron} position={[jx, 0.85, 0]} scale={[0.09, 1.7, 0.09]} />
              ))}
            </>
          )}
          <mesh geometry={geo.box()} material={mats.iron} position={[0, CONS_POST_H, 0]} scale={[3.4, 0.1, 0.1]} castShadow />
        </group>
      ))}

      {/* roof: a frosted-glass pyramid with iron ribs and a finial */}
      <mesh geometry={geo.cone(8)} material={mats.roof} position={[CONS_X, floorY + CONS_POST_H + 0.725, CONS_Z]} rotation={[0, Math.PI / 8, 0]} scale={[R * 2.2, 1.45, R * 2.2]} renderOrder={5} />
      {ribs.map((r) => (
        <mesh key={r.j} geometry={geo.cylinder(5)} material={mats.iron} position={r.pos} quaternion={r.quat} scale={[0.06, r.len, 0.06]} castShadow />
      ))}
      <mesh geometry={geo.sphere(8)} material={mats.iron} position={[CONS_X, floorY + CONS_POST_H + 1.5, CONS_Z]} scale={0.2} />
      <mesh geometry={geo.cone(6)} material={mats.iron} position={[CONS_X, floorY + CONS_POST_H + 1.78, CONS_Z]} scale={[0.1, 0.42, 0.1]} />

      {/* two worn steps down to the garden */}
      {[0, 1].map((i) => (
        <mesh
          key={i}
          geometry={geo.softBox(0.02)}
          material={mats.floor}
          position={[CONS_X, floorY + 0.03 - i * 0.012, CONS_Z + A + 0.35 + i * 0.5]}
          scale={[2.3 - i * 0.2, 0.05, 0.5]}
          receiveShadow
        />
      ))}

      {/* a small table: the candle, the crumbs, the book */}
      <mesh geometry={geo.cylinder(10)} material={mats.wood} position={[tx, floorY + 0.32, tz]} scale={[0.1, 0.64, 0.1]} />
      <mesh geometry={geo.cylinder(18)} material={mats.wood} position={[tx, tableTop - 0.025, tz]} scale={[1.0, 0.05, 1.0]} castShadow receiveShadow />
      <mesh geometry={geo.cylinder(14)} material={mats.saucer} position={[tx - 0.2, tableTop + 0.012, tz + 0.08]} scale={[0.26, 0.022, 0.26]} />
      {[
        [-0.04, 0.02],
        [0.03, -0.03],
        [0.06, 0.04],
        [-0.06, -0.04],
        [0.0, 0.06],
        [0.02, 0.0],
      ].map(([cx, cz], i) => (
        <mesh key={i} geometry={geo.box()} material={mats.crumb} position={[tx - 0.2 + cx, tableTop + 0.03, tz + 0.08 + cz]} rotation={[0, i, 0]} scale={[0.028, 0.012, 0.02]} />
      ))}
      <group position={[tx + 0.18, tableTop, tz - 0.06]}>
        <mesh geometry={geo.cylinder(14)} material={mats.jar} position={[0, 0.085, 0]} scale={[0.17, 0.17, 0.17]} />
        <mesh geometry={geo.cylinder(10)} material={mats.wax} position={[0, 0.05, 0]} scale={[0.09, 0.1, 0.09]} />
        <mesh geometry={geo.sphere(8)} material={mats.flame} position={[0, 0.125, 0]} scale={[0.034, 0.06, 0.034]} />
        <Glint position={[0, 0.14, 0]} color="#ffbe78" size={1.5} intensity={0.9 + (revealed ? 0.4 : 0)} />
        <pointLight ref={light} color="#ffb067" intensity={11} distance={13} decay={2} position={[0, 0.5, 0]} />
      </group>
      <DogEaredBook position={[tx - 0.04, tableTop, tz + 0.3]} rotation={-0.5} />

      {/* the pane that remembers: a child's heart waiting under the fog */}
      <mesh ref={heart} geometry={heartGeo} material={mats.heart} position={[CONS_X, floorY + 1.75, CONS_Z - A + 0.07]} visible={false} renderOrder={7} />
      {revealed ? <Glint position={[CONS_X, floorY + 1.75, CONS_Z - A + 0.2]} color="#ff9a78" size={2.8} intensity={1} /> : null}
      {!revealed ? <Glint position={[CONS_X, floorY + 1.6, CONS_Z - A + 0.25]} color="#b6cdf0" size={1.1} intensity={0.7} /> : null}

      <PettableDog
        id="after-rain-biscuit"
        dialogueId="dog.biscuit"
        dialogueAgainId="dog.biscuit.again"
        position={[CONS_X - 2.3, floorY + 0.02, CONS_Z - 1.0]}
        rotation={0.9}
        behavior="sleep"
        seed={31}
        registerToCompass={false}
      />
      <PettableDog
        id="after-rain-comet"
        name={COMET_NAME}
        coat="comet"
        dialogueId="dog.comet"
        dialogueAgainId="dog.comet.again"
        position={[CONS_X + 2.1, floorY + 0.02, CONS_Z - 1.4]}
        rotation={-1.0}
        behavior="sleep"
        seed={32}
        registerToCompass={false}
      />

      <Interactable
        id="after-rain-toast"
        verb="inspect"
        label="the candle & cinnamon crumbs"
        position={[tx, floorY, tz]}
        radius={2.6}
        onInteract={onToast}
      />
      <Interactable
        id="after-rain-frost-glass"
        verb="reveal"
        label="trace on the fogged glass"
        position={[FROST_POS[0], floorY, FROST_POS[1]]}
        radius={2.6}
        enabled={() => !revealed}
        onInteract={onFrost}
      />
    </>
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * The lantern footbridge and the Dawn Pier
 * ──────────────────────────────────────────────────────────────────────────── */

function LanternBridge({ released }: { released: number }) {
  return (
    <>
      <Bridge
        position={BRIDGE_DECK.position}
        rotation={BRIDGE_DECK.rotation}
        length={BRIDGE_DECK.length}
        width={BRIDGE_DECK.width}
        arch={BRIDGE_DECK.arch}
        color="#6b523a"
      />
      {BRIDGE_LANTERN_XS.map((x, i) =>
        [-1, 1].map((s) => (
          <Lantern
            key={`${i}${s}`}
            position={[x, bridgeDeckY(x), PIER_Z + s * 1.3]}
            height={1.45}
            lit={released > i}
            color="#ffbd78"
          />
        )),
      )}
    </>
  )
}

function makePlankTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#6a5340'
  ctx.fillRect(0, 0, 128, 128)
  const rand = mulberry32(17)
  for (let i = 0; i < 8; i++) {
    const shade = 0.82 + rand() * 0.3
    ctx.fillStyle = `rgba(${Math.round(106 * shade)},${Math.round(83 * shade)},${Math.round(64 * shade)},1)`
    ctx.fillRect(i * 16, 0, 15, 128)
    ctx.fillStyle = 'rgba(20,14,10,0.55)'
    ctx.fillRect(i * 16 + 15, 0, 1.4, 128)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(2, 2)
  return t
}

function DawnPier({ rowanSeated, onRowan }: { rowanSeated: boolean; onRowan: () => void }) {
  const mats = useMemo(() => {
    const plank = makePlankTexture()
    return {
      plank,
      deck: new THREE.MeshStandardMaterial({ map: plank, roughness: 0.85 }),
      stone: storybook({ color: '#3c4350', roughness: 0.7, rim: 0.4, rimColor: '#b4c3da', gradient: 0.35 }),
      wood: storybook({ color: '#5a4636', roughness: 0.9, rim: 0.35, rimColor: '#ffd7a0' }),
    }
  }, [])
  useLayoutEffect(
    () => () => {
      mats.plank.dispose()
      mats.deck.dispose()
    },
    [mats],
  )
  const benchY = PIER_Y
  useColliders(() => [{ kind: 'box', x: 2.0, z: PIER_Z + 1.8, hw: 0.95, hd: 0.07, rot: 0 }], [])

  return (
    <>
      {/* island: dark stone body under a planked top */}
      <mesh geometry={geo.cylinder(32)} material={mats.stone} position={[PIER_X, PIER_Y - 0.8, PIER_Z]} scale={[PIER_R * 2 + 0.3, 1.6, PIER_R * 2 + 0.3]} receiveShadow />
      <mesh geometry={geo.cylinder(32)} material={mats.deck} position={[PIER_X, PIER_Y - 0.005, PIER_Z]} scale={[PIER_R * 2 - 0.2, 0.05, PIER_R * 2 - 0.2]} receiveShadow />

      {/* a low rail on the lagoon side, with the two mugs that were left on it */}
      {[1.1, 2.9].map((rx) => (
        <mesh key={rx} geometry={geo.cylinder(6)} material={mats.wood} position={[rx, PIER_Y + 0.5, PIER_Z + 1.8]} scale={[0.1, 1.0, 0.1]} castShadow />
      ))}
      <mesh geometry={geo.softBox(0.02)} material={mats.wood} position={[2.0, PIER_Y + 1.0, PIER_Z + 1.8]} scale={[2.0, 0.07, 0.12]} castShadow />
      <MugPair position={[2.0, PIER_Y + 1.035, PIER_Z + 1.8]} rotation={0.3} scale={0.9} />

      {/* the bench he waits on, and Rowan */}
      <Bench position={[ROWAN_BENCH[0], benchY, ROWAN_BENCH[1]]} rotation={0} color="#4c4038" />
      <SeatedPerson
        showLegs
        position={[ROWAN_BENCH[0] - 0.42, benchY + 0.42, ROWAN_BENCH[1] + 0.06]}
        rotation={0}
        turnToward={rowanSeated ? 1 : 0}
        warmth={rowanSeated ? 1 : 0}
      />

      <Lantern position={[-1.7, PIER_Y, PIER_Z + 1.5]} height={2.5} color="#ffc27a" realLight intensity={15} />

      <Interactable
        id="after-rain-rowan"
        verb="sit"
        label="sit beside Rowan"
        position={[ROWAN_BENCH[0], PIER_Y, ROWAN_BENCH[1]]}
        radius={3.2}
        onInteract={onRowan}
      />
    </>
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * Dawn: a rose-amber seam that eases into the horizon while they sit together
 * ──────────────────────────────────────────────────────────────────────────── */

const DAWN_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize( position );
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }
`

const DAWN_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform vec2 uDir;
  uniform vec3 uRose;
  uniform vec3 uAmber;
  uniform vec3 uPeach;
  varying vec3 vDir;
  void main() {
    float e = vDir.y;
    vec2 hdir = normalize( vDir.xz + vec2( 1e-4 ) );
    float az = pow( max( dot( hdir, uDir ), 0.0 ), 2.2 );
    float above = smoothstep( -0.05, 0.01, e );
    float seam = exp( -pow( max( e, 0.0 ) * 11.0, 1.6 ) ) * above;
    float halo = exp( -max( e, 0.0 ) * 4.2 ) * above;
    vec3 col = mix( uRose, uAmber, seam ) * seam * 1.3 + uPeach * halo * 0.4;
    gl_FragColor = vec4( col, uProgress * az );
  }
`

const DAWN_SUN_DIR = new THREE.Vector3()
const DAWN_SUN_COLOR = new THREE.Color('#ffb28c')
const DAWN_FOG_COLOR = new THREE.Color('#5b4254')

/**
 * Eases `fx.dawn` toward `fx.dawnTarget` and spends it on a sky seam, the key
 * light, the god-rays and a little of the fog. The shared palette is never
 * written to: Lighting re-derives its own values every frame, so lerping the
 * runtime values after it is idempotent and vanishes with the scene.
 */
function DawnBlush({ fx }: { fx: LagoonFx }) {
  const { scene } = useThree()
  const ref = useRef<THREE.Mesh>(null)
  const geometry = useMemo(
    () => new THREE.SphereGeometry(480, 48, 12, DAWN_PHI - 1.15, 2.3, Math.PI / 2 - 0.55, 0.6),
    [],
  )
  const material = useMemo(() => {
    const [dx, dz] = dawnDirection()
    return new THREE.ShaderMaterial({
      vertexShader: DAWN_VERT,
      fragmentShader: DAWN_FRAG,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      toneMapped: false,
      uniforms: {
        uProgress: { value: 0 },
        uDir: { value: new THREE.Vector2(dx, dz) },
        uRose: { value: new THREE.Color('#e57f86') },
        uAmber: { value: new THREE.Color('#ffc27a') },
        uPeach: { value: new THREE.Color('#ff9f7e') },
      },
    })
  }, [])
  useLayoutEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    fx.dawn = damp(fx.dawn, fx.dawnTarget, 0.11, dt)
    const p = fx.dawn
    material.uniforms.uProgress.value = p
    ref.current?.position.copy(state.camera.position)
    if (p < 0.002) return
    const [dx, dz] = dawnDirection()
    DAWN_SUN_DIR.set(dx, 0.14, dz).normalize()
    runtime.keySunDir.lerp(DAWN_SUN_DIR, p * 0.7).normalize()
    runtime.keySunColor.lerp(DAWN_SUN_COLOR, p * 0.6)
    runtime.godRayStrength = lerp(runtime.godRayStrength, 0.6, p * 0.8)
    if (scene.fog) scene.fog.color.lerp(DAWN_FOG_COLOR, p * 0.3)
  })

  return <mesh ref={ref} geometry={geometry} material={material} frustumCulled={false} renderOrder={-900} />
}

/** The golden flash from the radio settles back down, slowly, and never outlives the scene. */
function FlashbackDecay() {
  useFrame((_, dt) => {
    if (runtime.memoryFlashback <= 0) return
    runtime.memoryFlashback = damp(runtime.memoryFlashback, 0, 0.7, Math.min(dt, 0.05))
    if (runtime.memoryFlashback < 0.004) runtime.memoryFlashback = 0
  })
  useEffect(
    () => () => {
      runtime.memoryFlashback = 0
    },
    [],
  )
  return null
}

/* ────────────────────────────────────────────────────────────────────────────
 * Opening beat
 * ──────────────────────────────────────────────────────────────────────────── */

const INTRO_HOLD = 'after-rain-intro'

function QuietIntro() {
  useEffect(() => {
    const card = CHAPTER_TITLES.afterRain
    let unsub: (() => void) | null = null
    const release = () => {
      unsub?.()
      unsub = null
      runtime.holdControl(INTRO_HOLD, false)
    }
    const showCard = setTimeout(() => {
      useGame.getState().showChapterCard(card.title, card.subtitle)
    }, 550)
    const speak = setTimeout(() => {
      const s = useGame.getState()
      if (s.dialogue || s.phase !== 'playing') return
      runtime.holdControl(INTRO_HOLD, true)
      s.startDialogue(getDialogue('afterRain.start'))
      unsub = useGame.subscribe((st) => {
        if (!st.dialogue) release()
      })
    }, 3600)
    return () => {
      clearTimeout(showCard)
      clearTimeout(speak)
      release()
    }
  }, [])
  return null
}

/* ────────────────────────────────────────────────────────────────────────────
 * Trees, grass, reeds, mist and light motes
 * ──────────────────────────────────────────────────────────────────────────── */

const WILLOW_CANOPY = ['#8b883f', '#7a7c3a', '#9a8438', '#6e7a42']
const AUTUMN_CANOPY = ['#8a5f34', '#9a7a3c', '#6f4f30', '#7d6a38']

function inBridgeGap(x: number, z: number) {
  return x < -11 && Math.abs(z - PIER_Z) < 3.2
}

function AfterRainNature() {
  const { willows, bare, autumn } = useMemo(() => {
    const rand = mulberry32(7771)
    const willows: TreeSpec[] = []
    const bare: TreeSpec[] = []
    const autumn: TreeSpec[] = []
    let guard = 0
    while ((willows.length < 34 || bare.length < 96 || autumn.length < 46) && guard++ < 9000) {
      const x = AFTER_RAIN_BOUNDS.minX + 3 + rand() * (AFTER_RAIN_BOUNDS.maxX - AFTER_RAIN_BOUNDS.minX - 6)
      const z = AFTER_RAIN_BOUNDS.minZ + 3 + rand() * (AFTER_RAIN_BOUNDS.maxZ - AFTER_RAIN_BOUNDS.minZ - 6)
      const q = lagoonQ(x, z)
      if (q < 1.16 || !clearOfLandmarks(x, z, 1.2)) continue
      const roll = rand()
      const base = { x, z, y: afterRainHeight(x, z), rotation: rand() * Math.PI * 2 }
      if (q < 1.9 && willows.length < 34 && roll < 0.45) {
        willows.push({ ...base, scale: 1.1 + rand() * 0.7, style: 'willow' })
      } else if (q > 1.4 && autumn.length < 46 && roll < 0.65) {
        autumn.push({ ...base, scale: 0.9 + rand() * 0.6, style: 'round' })
      } else if (q > 1.35 && bare.length < 96) {
        bare.push({ ...base, scale: 0.85 + rand() * 0.9, style: 'bare' })
      }
    }
    return { willows, bare, autumn }
  }, [])

  const acceptGrass = useCallback(
    (x: number, z: number) => lagoonQ(x, z) > 1.08 && !inBridgeGap(x, z) && clearOfLandmarks(x, z, -3),
    [],
  )
  const acceptReeds = useCallback((x: number, z: number) => {
    const q = lagoonQ(x, z)
    return q > 0.94 && q < 1.09 && !inBridgeGap(x, z)
  }, [])

  return (
    <>
      <TreeField
        trees={willows}
        palette={palette}
        style="willow"
        trunkColor="#40362f"
        canopyPalette={WILLOW_CANOPY}
        collide
        collideRadius={0.55}
        castShadow={false}
        sway={0.06}
      />
      <TreeField
        trees={bare}
        palette={palette}
        style="bare"
        trunkColor="#2c2a2e"
        collide
        collideRadius={0.5}
        castShadow={false}
        sway={0.05}
      />
      <TreeField
        trees={autumn}
        palette={palette}
        style="round"
        trunkColor="#3a2f29"
        canopyPalette={AUTUMN_CANOPY}
        collide
        collideRadius={0.55}
        castShadow={false}
        sway={0.05}
      />
      <GrassField
        count={2600}
        center={[0, 0]}
        size={[136, 146]}
        height={afterRainHeight}
        accept={acceptGrass}
        colorA="#27413a"
        colorB="#17292a"
        bladeHeight={0.4}
        sway={0.14}
        seed={611}
      />
      <Reeds
        count={230}
        center={[LAGOON_CX, LAGOON_CZ]}
        size={[LAGOON_RX * 2.3, LAGOON_RZ * 2.3]}
        height={afterRainHeight}
        accept={acceptReeds}
        color="#4a5a3c"
        seed={612}
      />

      {/* mist laid on the black water, and a thinner skein over the park */}
      <MistRibbons
        count={12}
        center={[LAGOON_CX, WATER_Y, LAGOON_CZ]}
        size={[36, 0.8, 50]}
        color="#a0b0cc"
        opacity={0.2}
        ribbonScale={[13, 7]}
        altitude={0.18}
        seed={91}
      />
      <MistRibbons
        count={9}
        center={[0, 0.3, 0]}
        size={[110, 1.0, 130]}
        color="#8f9fba"
        opacity={0.1}
        ribbonScale={[16, 8]}
        altitude={0.3}
        seed={92}
      />

      <Particles kind="firefly" count={22} center={[18, 1.7, 22]} size={[26, 3.2, 40]} seed={31} />
      <Particles kind="firefly" count={12} center={[CONS_X + 2, 1.5, CONS_Z + 2]} size={[16, 3, 16]} seed={32} />
      <Particles
        kind="dust"
        count={50}
        center={[LAGOON_CX, 1.1, LAGOON_CZ]}
        size={[34, 2.2, 48]}
        color="#dfe9ff"
        opacity={0.7}
        seed={33}
      />
      <Particles
        kind="leaf"
        count={16}
        followPlayer
        center={[0, 2, 0]}
        size={[26, 5, 26]}
        colors={['#8a6a3a', '#7a5a34', '#6a4e30']}
        opacity={0.8}
        seed={34}
      />
    </>
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * Ground colour: wet gravel round the water, wet paving where people sit
 * ──────────────────────────────────────────────────────────────────────────── */

const TINT_GRAVEL_A = new THREE.Color('#3d444c')
const TINT_GRAVEL_B = new THREE.Color('#2f363e')
const TINT_PAVING = new THREE.Color('#444a53')
const TINT_PLANK_YARD = new THREE.Color('#3a3f35')

function afterRainTint(x: number, z: number): THREE.Color | null {
  const q = lagoonQ(x, z)
  if (q > 0.93 && q < 1.24) {
    return fbm(x * 0.4, z * 0.4, 2) > 0 ? TINT_GRAVEL_A : TINT_GRAVEL_B
  }
  if (Math.hypot(x - 15, z - 36) < 4.2) return TINT_PAVING
  if (Math.hypot(x - CONS_X, z - CONS_Z) < 5.6) return TINT_PAVING
  if (Math.hypot(x - SWING_POS[0], z - SWING_POS[1]) < 3.6) return TINT_PLANK_YARD
  if (Math.hypot(x - RADIO_POS[0], z - RADIO_POS[1]) < 3.4) return TINT_PAVING
  return null
}

/* ────────────────────────────────────────────────────────────────────────────
 * The scene
 * ──────────────────────────────────────────────────────────────────────────── */

const REUNION_HOLD = 'after-rain-reunion'

/** A few whispers laid along the shore. Four at most: she should never feel talked at. */
const WHISPER_SPOTS: { angle: number; line: number; kind: 'murmur' | 'love' }[] = [
  { angle: 0.55, line: 0, kind: 'murmur' },
  { angle: -0.5, line: 3, kind: 'love' },
  { angle: -1.9, line: 1, kind: 'murmur' },
  { angle: 2.5, line: 4, kind: 'murmur' },
]

export function AfterRainScene() {
  const fx = useMemo(() => new LagoonFx(), [])
  const [released, setReleased] = useState<UnsentDraftId[]>([])
  const [frostRevealed, setFrostRevealed] = useState(false)
  const [reunion, setReunion] = useState<'idle' | 'playing' | 'done'>('idle')
  const releasedRef = useRef(released)
  releasedRef.current = released
  const reunionStarted = useRef(false)
  const transitionFired = useRef(false)
  const finishTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tuneCount = useRef(0)
  const walk = usePuppetWalk()

  const whisperSpots = useMemo(
    () =>
      WHISPER_SPOTS.map((w) => {
        const [x, z] = lagoonPoint(w.angle, 1.38)
        return { ...w, x, z, y: afterRainHeight(x, z), text: AFTER_RAIN_WHISPERS[w.line] }
      }),
    [],
  )

  const onRelease = useCallback((id: UnsentDraftId) => {
    setReleased((prev) => (prev.includes(id) ? prev : [...prev, id]))
    audio.cue('water')
  }, [])
  const openDraft = useCallback(
    (draft: UnsentDraft) => {
      openDraftOverlay(draft.id, onRelease)
    },
    [onRelease],
  )

  const onCoffee = useCallback(() => {
    useGame.getState().startDialogue(getDialogue('afterRain.coffeeCups'))
  }, [])
  const onToast = useCallback(() => {
    useGame.getState().startDialogue(getDialogue('afterRain.conservatoryToast'))
  }, [])
  const onTune = useCallback(() => {
    const idx = tuneCount.current % RADIO_MEMORIES.length
    tuneCount.current += 1
    audio.playRadioMemoryChord(idx)
    runtime.memoryFlashback = 0.72
    useGame.getState().startDialogue(RADIO_MEMORIES[idx].lines)
  }, [])
  const onFrost = useCallback(() => {
    openFrostGlassOverlay(() => {
      setFrostRevealed(true)
      audio.cue('reveal')
      const s = useGame.getState()
      s.showWhisper(FROST_GLASS_CONFIG.revealedWhisper, 'love')
      s.startDialogue(FROST_GLASS_CONFIG.afterDialogue)
    })
  }, [])

  const onRowan = useCallback(() => {
    const s = useGame.getState()
    if (releasedRef.current.length < UNSENT_DRAFTS.length) {
      s.startDialogue(getDialogue('afterRain.pierNotYet'))
      return
    }
    if (reunionStarted.current) return
    reunionStarted.current = true
    setReunion('playing')
    runtime.holdControl(REUNION_HOLD, true)
    const by = PIER_Y
    const seatX = ROWAN_BENCH[0] + 0.42
    const seatZ = ROWAN_BENCH[1] + 0.08
    // Over her shoulder, the way the town's hill bench is framed: the boats, then the horizon.
    director.hold({
      pos: [ROWAN_BENCH[0] - 0.9, by + 2.35, ROWAN_BENCH[1] - 3.6],
      look: [ROWAN_BENCH[0] - 2.2, by + 0.6, ROWAN_BENCH[1] + 20],
      duration: 1.4,
      fov: 48,
    })
    fx.dawnTarget = 1
    walk([[seatX, seatZ]], -0.18, 1.3, () => {
      runtime.puppet = { path: [], facing: -0.18, pace: 0, slide: true, arrived: true }
      runtime.playerPos.set(seatX, by, seatZ)
      runtime.playerFacing = -0.18
      runtime.posing = (fig) => {
        fig.sit(1, 0.46)
      }
      audio.cue('chime')
      useGame.getState().startDialogue(getDialogue('afterRain.reunion'))
    })
  }, [fx, walk])

  // When the reunion's last line is read: a beat of quiet, then the dissolve into the PEARL lot. Fires once.
  useEffect(() => {
    if (reunion !== 'playing') return
    let seen = false
    const unsub = useGame.subscribe((st) => {
      if (st.dialogue) {
        seen = true
        return
      }
      if (!seen) return
      unsub()
      setReunion('done')
      finishTimer.current = setTimeout(() => {
        if (transitionFired.current) return
        transitionFired.current = true
        useGame.getState().transitionToChapter('parkingLot', undefined, { mode: 'dissolve' })
      }, 1400)
    })
    return unsub
  }, [reunion])

  useEffect(
    () => () => {
      if (finishTimer.current) clearTimeout(finishTimer.current)
      runtime.holdControl(REUNION_HOLD, false)
      director.hold(null)
      runtime.missionProgressText = null
    },
    [],
  )

  // Mission line, lamps on the footbridge and lamps in the water follow how many notes have gone.
  const count = released.length
  useEffect(() => {
    runtime.missionProgressText =
      count >= UNSENT_DRAFTS.length
        ? 'Cross the lantern bridge to the dawn pier'
        : `Unsent notes set adrift: ${count}/${UNSENT_DRAFTS.length}`
  }, [count])
  useEffect(() => {
    fx.setLamp(0, BENCH_POS[0] - 0.7, BENCH_POS[1] + 0.4, 5.5, 0.5)
    fx.setLamp(1, -1.7, PIER_Z + 1.5, 3.8, 0.8)
    fx.setLamp(2, BRIDGE_DECK.position[0], PIER_Z, 5.5, count * 0.22)
  }, [fx, count])

  const nextDraft = UNSENT_DRAFTS.find((d) => !released.includes(d.id))
  const objective = useMemo<V3>(
    () =>
      nextDraft
        ? [nextDraft.shorePosition[0], afterRainHeight(...nextDraft.shorePosition) + 0.6, nextDraft.shorePosition[1]]
        : [PIER_X, PIER_Y + 0.6, PIER_Z],
    [nextDraft],
  )
  useObjective(objective, nextDraft ? 'a folded note by the water' : 'the dawn pier')

  return (
    <SceneKit
      chapter="afterRain"
      palette={palette}
      height={afterRainHeight}
      bounds={AFTER_RAIN_BOUNDS}
      spawn={{ position: [SPAWN[0], 0, SPAWN[1]], facing: -2.45 }}
      ambience="afterRain"
      music="afterRain"
      avatar="girl"
      surface="stone"
      stars={0.72}
      wind={0.35}
      mist={1.15}
      guideAfter={14}
      guideColor={palette.accentWarm}
      shadowRadius={30}
      volumetricLight={0.06}
      volumetricColor="#9db0d6"
    >
      <CameraFraming distance={5.2} lookHeight={1.05} />
      <QuietIntro />
      <FlashbackDecay />
      <DawnBlush fx={fx} />
      <RainDrips fx={fx} />

      <Terrain
        height={afterRainHeight}
        width={150}
        depth={160}
        center={[0, 0]}
        step={2}
        palette={palette}
        tint={afterRainTint}
        rockAt={0.8}
        rockColor="#323a43"
      />
      <LagoonWater fx={fx} />
      <LagoonShore />
      <Puddles />
      <AfterRainNature />

      <CommuterBench onInspect={onCoffee} />
      {UNSENT_DRAFTS.map((d) => (
        <DraftNote key={d.id} draft={d} released={released.includes(d.id)} onOpen={openDraft} />
      ))}
      <RadioWall onTune={onTune} />
      <WillowSwings />
      <Conservatory revealed={frostRevealed} onFrost={onFrost} onToast={onToast} />
      <LanternBridge released={count} />
      <DawnPier rowanSeated={reunion !== 'idle'} onRowan={onRowan} />
      <PaperBoatFleet released={released} fx={fx} />

      {whisperSpots.map((w, i) =>
        w.text ? (
          <Trigger
            key={i}
            position={[w.x, w.y, w.z]}
            radius={3.6}
            once
            onEnter={() => useGame.getState().showWhisper(w.text, w.kind)}
          />
        ) : null,
      )}
    </SceneKit>
  )
}
