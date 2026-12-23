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
import { useFrame } from '@react-three/fiber'
import { SceneKit, Trigger, CameraFraming, useObjective, useSceneIntro } from '../SceneKit'
import { Terrain } from '../../systems/environment/Terrain'
import { useColliders } from '../../systems/environment/props'
import { Interactable } from '../../game/interactions/interactions'
import { PALETTES } from '../../systems/environment/palettes'
import { getDialogue } from '../../content/dialogue'
import { CHAPTER_TITLES } from '../../content/gameContent'
import { SIGNAL_DECAY_WHISPERS, SIGNAL_SECTORS } from '../../content/signalDecay'
import { useGame } from '../../store/gameStore'
import { runtime, type Bounds, type Collider } from '../../store/runtime'
import { audio } from '../../systems/audio/audio'
import { geo, glow, storybook } from '../../utils/assets'
import { clamp, clamp01, damp, fbm, lerp, mulberry32, smoothstep } from '../../utils/math'
import { Pendulum2D, VerletCable } from '../../systems/physics/worldPhysics'
import {
  BroadPhysicsWorld,
  CompilePadSpring,
  SuspensionBridgeSolver,
  VerletClothPatch,
  type RigidBody3DState,
} from '../../systems/physics/broadPhysics'
import {
  registerSignalDecayHandlers,
  resetSignalDecayState,
  setSignalDecayTelemetry,
} from '../../ui/signalDecayState'

/**
 * SIGNAL DECAY — hour 486, inside a fracturing digital memory.
 *
 * Nick walks on floating tiles of fractured plaza concrete over a luminous
 * Bit-Sea. Three corrupted sectors are recompiled by hand — a frozen gravity
 * vortex, a compile pad that wants real weight, and a core archive beyond a
 * suspension bridge that sags under him — to rebuild one memory: Mari, and a
 * white Corolla. Every solid thing here is a body in one broad physics world.
 *
 * Coordinates: x east, z south, north is -z.
 */

const palette = PALETTES.signalDecay

export const SIGNAL_DECAY_BOUNDS: Bounds = { minX: -66, maxX: 66, minZ: -68, maxZ: 68 }
export const WATER_Y = -1.2
const SEA_FLOOR = -4.6

/* ────────────────────────────────────────────────────────────────────────────
 * Layout
 * ──────────────────────────────────────────────────────────────────────────── */

type V3 = [number, number, number]

const SPAWN: [number, number] = [0, 44]
const TERMINAL_POS: [number, number] = [7.5, 40]
const TERMINAL_PROMPT: [number, number] = [5.5, 41.4]
const VORTEX_C: [number, number] = [SIGNAL_SECTORS[0].center[0], SIGNAL_SECTORS[0].center[1]]
const VORTEX_PROMPT: [number, number] = [VORTEX_C[0] + 0.4, VORTEX_C[1] + 3.6]
const COURT_C: [number, number] = [SIGNAL_SECTORS[1].center[0], SIGNAL_SECTORS[1].center[1]]
const PAD_POS: [number, number] = [22, 6]
const PAD_PROMPT: [number, number] = [22, 10.6]
const BRIDGE_START: V3 = [0, 0.4, -4]
const BRIDGE_END: V3 = [0, 0.4, -22]
const DECK_W = 3
const CORE_C: [number, number] = [SIGNAL_SECTORS[2].center[0], SIGNAL_SECTORS[2].center[1]]
const CORE_PROMPT: [number, number] = [0, CORE_C[1] + 3.4]
const PORTAL_POS: [number, number] = [0, -43]
const PORTAL_RING_Z = -44.2
const REUNION_C: [number, number] = [6.4, -37.5]

/** Landmarks other code (tests, debug docks) can aim at. x, z. */
export const SIGNAL_DECAY_LANDMARKS = {
  spawn: SPAWN,
  terminal: TERMINAL_POS,
  vortex: VORTEX_C,
  compileCourt: COURT_C,
  compilePad: PAD_POS,
  bridgeStart: [BRIDGE_START[0], BRIDGE_START[2]] as [number, number],
  bridgeEnd: [BRIDGE_END[0], BRIDGE_END[2]] as [number, number],
  coreArchive: CORE_C,
  exitPortal: PORTAL_POS,
  reunion: REUNION_C,
} as const

/* ────────────────────────────────────────────────────────────────────────────
 * The ground: floating tiles of concrete over the Bit-Sea
 * ──────────────────────────────────────────────────────────────────────────── */

function sdRoundBox(px: number, pz: number, hx: number, hz: number, r: number) {
  const qx = Math.abs(px) - (hx - r)
  const qz = Math.abs(pz) - (hz - r)
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r
}

/** Signed distance INTO the land (positive = solid ground), with a ragged, fractured rim. */
function landDistance(x: number, z: number): number {
  const main = -sdRoundBox(x, z - 33, 44, 33, 14)
  const head = -sdRoundBox(x, z - 2.5, 7, 11.5, 3)
  const plat = (1 - Math.hypot(x / 17.5, (z + 38) / 20)) * 16
  // The rim is kept clean on the bridge axis so both landings are always solid.
  const axis = Math.exp(-(x * x) / 20) * Math.exp(-((z + 13) * (z + 13)) / 260)
  const rim = (fbm(x * 0.09 + 3, z * 0.09 - 5, 3) * 2.2 + Math.sin(x * 0.33 + z * 0.21) * 0.35) * (1 - 0.85 * axis)
  return Math.max(main, head, plat) + rim
}

function padBlend(y: number, x: number, z: number, cx: number, cz: number, r0: number, r1: number, h: number) {
  const w = 1 - smoothstep((Math.hypot(x - cx, z - cz) - r0) / (r1 - r0))
  return w > 0 ? lerp(y, h, w) : y
}

/** The walking surface before the sea is cut into it. */
function landTop(x: number, z: number): number {
  let y = 0.12 + fbm(x * 0.045 + 9, z * 0.045 - 3, 2) * 0.16
  y = padBlend(y, x, z, SPAWN[0], 46, 14, 22, 0.02)
  y = padBlend(y, x, z, COURT_C[0], COURT_C[1], 8, 13, 0.1)
  // A low concrete lip rings the compile pad, so a core that rolls across it rolls back.
  const padR = Math.hypot(x - PAD_POS[0], z - PAD_POS[1])
  y += 0.42 * smoothstep((padR - 1.75) / 0.8) * (1 - smoothstep((padR - 2.8) / 0.9))
  y = padBlend(y, x, z, -13, VORTEX_C[1], 8, 13, 0.12)
  // West courtyard: a long sloped concrete apron that runs down into the sea.
  const mask = 1 - smoothstep((Math.abs(z - VORTEX_C[1]) - 9) / 8)
  y -= 4.8 * smoothstep((-20 - x) / 22) * mask
  // The bridgehead ramps up to deck height.
  y += 0.4 * smoothstep((12 - z) / 14) * (1 - smoothstep((Math.abs(x) - 7) / 8))
  y = padBlend(y, x, z, 0, -2, 5.5, 9, 0.4)
  // The north platform sits at deck height, with a raised dais under the core.
  y = padBlend(y, x, z, 0, -38, 12, 20, 0.4)
  y += 0.28 * (1 - smoothstep((Math.hypot(x - CORE_C[0], z - CORE_C[1]) - 6.2) / 1.6)) * (z < -24 ? 1 : 0)
  return y
}

/** Ground without the live bridge deck: the physics world samples this, so there is no feedback loop. */
export function signalDecayBaseHeight(x: number, z: number): number {
  const d = landDistance(x, z)
  const t = smoothstep((d + 2.5) / 4)
  const y = lerp(SEA_FLOOR, landTop(x, z), t)
  return Number.isFinite(y) ? y : 0
}

/** The bridge currently standing in the scene. Null before mount and after unmount. */
let activeBridge: SuspensionBridgeSolver | null = null

/** Lets tests (and the scene's own mount effect) point the height function at a bridge. */
export function setSignalDecayActiveBridge(bridge: SuspensionBridgeSolver | null): void {
  activeBridge = bridge
}

/** Finite everywhere. Over the suspension bridge it follows the live, flexing deck. */
export function signalDecayHeight(x: number, z: number): number {
  const base = signalDecayBaseHeight(x, z)
  const bridge = activeBridge
  if (bridge) {
    const deck = bridge.sampleDeckHeight(x, z)
    if (deck !== null && Number.isFinite(deck)) return Math.max(base, deck)
  }
  return base
}

/* ────────────────────────────────────────────────────────────────────────────
 * Shared decay state: one set of uniforms drives every glitched surface
 * ──────────────────────────────────────────────────────────────────────────── */

export interface WorldDecayUniforms {
  uTime: { value: number }
  uDecay: { value: number }
  uHeal: { value: number }
}

export function createDecayUniforms(): WorldDecayUniforms {
  return { uTime: { value: 0 }, uDecay: { value: 0.88 }, uHeal: { value: 0 } }
}

const GLSL_HASH = /* glsl */ `
  float hash11( float p ) {
    p = fract( p * 0.1031 );
    p *= p + 33.33;
    p *= p + p;
    return fract( p );
  }
  float hash21( vec2 p ) {
    vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return fract( ( p3.x + p3.y ) * p3.z );
  }
  float hash31( vec3 p ) {
    p = fract( p * 0.1031 );
    p += dot( p, p.zyx + 31.32 );
    return fract( ( p.x + p.y ) * p.z );
  }
`

const WORLD_DECAY_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  uniform float uTime;
  uniform float uDecay;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  ${GLSL_HASH}
  void main() {
    vec4 lp = vec4( position, 1.0 );
    vec3 nrm = normal;
    #ifdef USE_INSTANCING
      lp = instanceMatrix * lp;
      nrm = mat3( instanceMatrix ) * nrm;
    #endif
    vec4 world = modelMatrix * lp;
    vNormalW = normalize( mat3( modelMatrix ) * nrm );

    // Horizontal scanline shear: whole bands of the world slip sideways for a beat.
    float tick = floor( uTime * 5.0 );
    float band = floor( world.y * 2.6 );
    float gate = step( 0.94 - 0.32 * uDecay, hash21( vec2( band, tick ) ) );
    float shear = hash21( vec2( band * 1.7, tick + 3.0 ) ) - 0.5;
    world.x += gate * shear * ( 0.05 + 0.4 * uDecay ) * uDecay;
    world.z += gate * ( hash21( vec2( band, tick + 9.0 ) ) - 0.5 ) * 0.25 * uDecay * uDecay;

    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const WORLD_DECAY_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform float uTime;
  uniform float uDecay;
  uniform float uHeal;
  uniform float uGlow;
  uniform float uErosion;
  uniform vec3 uBase;
  uniform vec3 uCyan;
  uniform vec3 uCrimson;
  uniform vec3 uGold;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  ${GLSL_HASH}

  void main() {
    float d = clamp( uDecay, 0.0, 1.0 );
    float heal = clamp( uHeal, 0.0, 1.0 );
    vec3 N = normalize( vNormalW );
    vec3 V = normalize( cameraPosition - vWorld );
    float ndv = clamp( abs( dot( N, V ) ), 0.0, 1.0 );
    float edge = pow( 1.0 - ndv, 1.4 );

    // Tear the sampling grid sideways in bands so seams visibly slip.
    float tick = floor( uTime * 4.0 );
    float tearBand = floor( vWorld.y * 6.0 );
    float tear = step( 0.9 - 0.3 * d, hash21( vec2( tearBand, tick ) ) );
    vec3 wp = vWorld;
    wp.x += tear * ( hash21( vec2( tearBand, tick + 5.0 ) ) - 0.5 ) * 0.9 * d;

    // Quantized pixel-grid erosion: cells of the surface simply stop existing.
    vec3 cell = floor( vWorld * 2.4 );
    float cellRand = hash31( cell );
    float erode = d * uErosion * ( 0.03 + 0.85 * pow( edge, 2.4 ) );
    if ( cellRand < erode * 0.55 ) discard;

    // Seam lines on whichever face this is.
    vec3 gv = fract( wp * 0.8 );
    vec3 gd = min( gv, 1.0 - gv );
    float lineW = 0.028 + 0.02 * d;
    vec3 an = abs( N );
    float seam;
    if ( an.y > 0.6 ) seam = 1.0 - smoothstep( 0.0, lineW, min( gd.x, gd.z ) );
    else if ( an.x > an.z ) seam = 1.0 - smoothstep( 0.0, lineW, min( gd.y, gd.z ) );
    else seam = 1.0 - smoothstep( 0.0, lineW, min( gd.x, gd.y ) );
    float cs = hash31( floor( wp * 0.8 + 0.001 ) );
    float pulse = 0.55 + 0.45 * sin( uTime * 2.2 + cs * 24.0 );

    // Seams heal from cyan / crimson toward champagne gold as sectors compile.
    vec3 seamCol = mix( uCrimson, uCyan, step( 0.3 + 0.25 * heal, cs ) );
    float healed = smoothstep( cs * 0.6, cs * 0.6 + 0.4, heal );
    seamCol = mix( seamCol, uGold, healed );

    float scan = 0.9 + 0.1 * sin( vWorld.y * 70.0 - uTime * 5.0 );
    float sweep = pow( max( 0.0, sin( vWorld.y * 0.55 - uTime * 0.9 ) ), 30.0 );
    float lam = 0.5 + 0.5 * dot( N, normalize( vec3( 0.5, 0.8, 0.35 ) ) );

    vec3 base = mix( uBase, uBase * vec3( 1.4, 1.18, 0.95 ) + vec3( 0.03, 0.018, 0.0 ), heal * 0.65 );
    vec3 col = base * ( 0.3 + 0.95 * lam ) * scan;
    col += seamCol * seam * ( 0.55 + 0.9 * pulse ) * uGlow;
    col += uCyan * edge * ( 0.2 - 0.1 * heal ) * uGlow + uGold * edge * 0.22 * heal * uGlow;
    col += mix( uCyan, uGold, heal ) * sweep * 0.22 * ( 0.4 + lam );
    col += uCrimson * tear * 0.22 * d * ( 1.0 - heal );

    gl_FragColor = vec4( col, 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const C_CYAN = '#5ce1e6'
const C_CRIMSON = '#ff4f79'
const C_GOLD = '#ffb877'

/**
 * The world's digital-decay surface: scanline shear tears in the vertex stage,
 * a quantized pixel grid that erodes silhouettes, and cyan/crimson seams that
 * heal toward gold. `uniforms` is shared, so one write per frame drives every
 * monolith, plaza edge and memory frame. Works on plain and instanced meshes.
 */
export function createWorldDecayMaterial(
  uniforms: WorldDecayUniforms,
  base = '#3b4170',
  glowAmount = 1,
  erosion = 1,
): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    vertexShader: WORLD_DECAY_VERT,
    fragmentShader: WORLD_DECAY_FRAG,
    fog: true,
    side: THREE.FrontSide,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uGlow: { value: glowAmount },
        uErosion: { value: erosion },
        uBase: { value: new THREE.Color(base) },
        uCyan: { value: new THREE.Color(C_CYAN) },
        uCrimson: { value: new THREE.Color(C_CRIMSON) },
        uGold: { value: new THREE.Color(C_GOLD) },
      },
    ]),
  })
  // The three drivers are shared objects, not per-material copies.
  m.uniforms.uTime = uniforms.uTime
  m.uniforms.uDecay = uniforms.uDecay
  m.uniforms.uHeal = uniforms.uHeal
  return m
}

/** Alias kept for the swarm contract name. */
export const createWorldDigitalDecayMaterial = createWorldDecayMaterial

/** One shared, never-React decay field for the scene. */
class DecayField {
  readonly uniforms = createDecayUniforms()
  /** Where `runtime.stormDecay` is easing to. */
  target = 0.88
  /** Seconds of flashing left after a shatter / compile. */
  pulse = 0
}

function useDecayMaterial(field: DecayField, base: string, glowAmount = 1, erosion = 1) {
  const material = useMemo(
    () => createWorldDecayMaterial(field.uniforms, base, glowAmount, erosion),
    [field, base, glowAmount, erosion],
  )
  useLayoutEffect(() => () => material.dispose(), [material])
  return material
}

/** Eases the shared decay toward its target, decays flash pulses, and never leaks past unmount. */
function DecayDriver({ field }: { field: DecayField }) {
  useLayoutEffect(() => {
    // WorldSetup (an earlier sibling) has just zeroed the chapter; Nick starts badly frayed.
    runtime.stormDecay = 0.88
    field.target = 0.88
    return () => {
      runtime.stormDecay = 0
      runtime.memoryGlitch = 0
      runtime.memoryFlashback = 0
      runtime.missionProgressText = null
    }
  }, [field])

  useFrame((state, rawDt) => {
    if (useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    runtime.stormDecay = damp(runtime.stormDecay, field.target, 1.15, dt)
    if (Math.abs(runtime.stormDecay - field.target) < 0.002) runtime.stormDecay = field.target

    if (runtime.memoryGlitch > 0) {
      runtime.memoryGlitch = damp(runtime.memoryGlitch, 0, 2.6, dt)
      if (runtime.memoryGlitch < 0.01) runtime.memoryGlitch = 0
    }
    if (runtime.memoryFlashback > 0) {
      runtime.memoryFlashback = damp(runtime.memoryFlashback, 0, 0.95, dt)
      if (runtime.memoryFlashback < 0.01) runtime.memoryFlashback = 0
    }
    field.pulse = Math.max(runtime.memoryGlitch, runtime.memoryFlashback * 0.5)

    const u = field.uniforms
    u.uTime.value = state.clock.elapsedTime
    u.uDecay.value = clamp01(runtime.stormDecay + runtime.memoryGlitch * 0.3)
    u.uHeal.value = clamp01(1 - runtime.stormDecay / 0.88)
  })
  return null
}

function glitchBurst(field: DecayField, strength = 0.85) {
  runtime.memoryGlitch = Math.max(runtime.memoryGlitch, strength)
  field.pulse = 1
}

function flashBurst(field: DecayField, strength = 0.7) {
  runtime.memoryFlashback = Math.max(runtime.memoryFlashback, strength)
  field.pulse = 1
}

/* ────────────────────────────────────────────────────────────────────────────
 * Terrain: tinted concrete tiles, a dark sea floor, a hot crimson rim
 * ──────────────────────────────────────────────────────────────────────────── */

const TINT_FLOOR = new THREE.Color('#0c1838')
const TINT_RIM = new THREE.Color('#6a3a7a')
const TINT_PAVE_A = new THREE.Color('#5a62a0')
const TINT_PAVE_B = new THREE.Color('#454c84')
const TINT_COURT_A = new THREE.Color('#4d65a0')
const TINT_COURT_B = new THREE.Color('#3d5084')
const TINT_PLAT_A = new THREE.Color('#3f6a94')
const TINT_PLAT_B = new THREE.Color('#335884')
const TINT_CONCRETE_A = new THREE.Color('#4a5088')
const TINT_CONCRETE_B = new THREE.Color('#3c4272')
const TINT_DAIS = new THREE.Color('#7068a8')

function signalDecayTint(x: number, z: number, y: number): THREE.Color | null {
  if (y < -2.2) return TINT_FLOOR
  const d = landDistance(x, z)
  if (d < 1.1) return TINT_RIM
  const checker = (Math.floor(x / 3) + Math.floor(z / 3)) & 1
  if (z < -17) {
    if (Math.hypot(x - CORE_C[0], z - CORE_C[1]) < 6.6) return TINT_DAIS
    return checker ? TINT_PLAT_A : TINT_PLAT_B
  }
  if (Math.hypot(x - SPAWN[0], z - 46) < 19) return checker ? TINT_PAVE_A : TINT_PAVE_B
  if (Math.hypot(x - COURT_C[0], z - COURT_C[1]) < 11) return checker ? TINT_COURT_A : TINT_COURT_B
  if (Math.hypot(x - VORTEX_C[0], z - VORTEX_C[1]) < 10) return checker ? TINT_COURT_A : TINT_COURT_B
  return fbm(x * 0.2, z * 0.2, 2) > 0 ? TINT_CONCRETE_A : TINT_CONCRETE_B
}

/** Seam lines draped over the tiles: the grid the plaza was poured on, flickering and slipping. */
const GROUND_SEAM_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform float uTime;
  uniform float uDecay;
  uniform float uHeal;
  varying vec3 vWorld;
  varying float vMask;
  ${GLSL_HASH}
  void main() {
    if ( vMask <= 0.01 ) discard;
    vec2 wp = vWorld.xz;
    float tick = floor( uTime * 4.0 );
    float band = floor( wp.y * 0.9 );
    float tear = step( 0.9 - 0.3 * uDecay, hash21( vec2( band, tick ) ) );
    wp.x += tear * ( hash21( vec2( band, tick + 5.0 ) ) - 0.5 ) * 1.4 * uDecay;
    vec2 g = fract( wp / 3.0 );
    vec2 gd = min( g, 1.0 - g ) * 3.0;
    float line = 1.0 - smoothstep( 0.0, 0.08, min( gd.x, gd.y ) );
    vec2 cell = floor( wp / 3.0 );
    float cs = hash21( cell );
    float pulse = 0.55 + 0.45 * sin( uTime * 2.2 + cs * 24.0 );
    vec3 cyan = vec3( 0.36, 0.88, 0.9 );
    vec3 crimson = vec3( 1.0, 0.31, 0.47 );
    vec3 gold = vec3( 1.0, 0.72, 0.47 );
    vec3 col = mix( crimson, cyan, step( 0.3 + 0.25 * uHeal, cs ) );
    col = mix( col, gold, smoothstep( cs * 0.6, cs * 0.6 + 0.4, uHeal ) );
    float a = line * ( 0.45 + 0.55 * pulse ) * vMask;
    gl_FragColor = vec4( col * 1.2, a );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const GROUND_SEAM_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  attribute float aMask;
  varying vec3 vWorld;
  varying float vMask;
  void main() {
    vMask = aMask;
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

/** [x, z, full-strength radius, fade-out radius]: where the seams burn brightest. */
const SEAM_SITES: [number, number, number, number][] = [
  [SPAWN[0], 46, 15, 24],
  [COURT_C[0], COURT_C[1], 10, 17],
  [-13, VORTEX_C[1], 9, 17],
  [0, -2, 8, 15],
  [0, -38, 15, 23],
  [0, 26, 8, 14],
]

/** One mesh on the same grid as the Terrain, lifted a hair, with a per-vertex strength. */
function buildSeamGeometry(): THREE.PlaneGeometry {
  const step = 1.5
  const width = 148
  const depth = 152
  const g = new THREE.PlaneGeometry(width, depth, Math.max(2, Math.round(width / step)), Math.max(2, Math.round(depth / step)))
  g.rotateX(-Math.PI / 2)
  const pos = g.attributes.position as THREE.BufferAttribute
  const mask = new Float32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const y = signalDecayBaseHeight(x, z)
    pos.setY(i, y + 0.045)
    const land = smoothstep((landDistance(x, z) - 0.8) / 2.6)
    let zone = 0.22
    for (const [sx, sz, r0, r1] of SEAM_SITES) {
      zone = Math.max(zone, 1 - smoothstep((Math.hypot(x - sx, z - sz) - r0) / (r1 - r0)))
    }
    mask[i] = land * zone
  }
  g.setAttribute('aMask', new THREE.BufferAttribute(mask, 1))
  return g
}

const GroundSeams = memo(function GroundSeams({ field }: { field: DecayField }) {
  const geometry = useMemo(buildSeamGeometry, [])
  const material = useMemo(() => {
    const m = new THREE.ShaderMaterial({
      vertexShader: GROUND_SEAM_VERT,
      fragmentShader: GROUND_SEAM_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
    })
    m.uniforms.uTime = field.uniforms.uTime
    m.uniforms.uDecay = field.uniforms.uDecay
    m.uniforms.uHeal = field.uniforms.uHeal
    return m
  }, [field])
  useLayoutEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )
  return <mesh geometry={geometry} material={material} renderOrder={3} frustumCulled={false} />
})

/** Points along the rim of every tile (the land/sea boundary), computed once. */
let shoreCache: { x: number; z: number; ox: number; oz: number }[] | null = null
function shorePoints() {
  if (shoreCache) return shoreCache
  const out: { x: number; z: number; ox: number; oz: number }[] = []
  const step = 1.6
  for (let x = -64; x <= 64; x += step) {
    for (let z = -66; z <= 66; z += step) {
      const h = signalDecayBaseHeight(x, z)
      if (h < WATER_Y - 0.45 || h > WATER_Y + 0.5) continue
      // Outward = downhill.
      const gx = signalDecayBaseHeight(x + 0.8, z) - signalDecayBaseHeight(x - 0.8, z)
      const gz = signalDecayBaseHeight(x, z + 0.8) - signalDecayBaseHeight(x, z - 0.8)
      const len = Math.hypot(gx, gz) || 1
      out.push({ x, z, ox: -gx / len, oz: -gz / len })
    }
  }
  shoreCache = out
  return out
}

/**
 * Invisible shoreline: circles laid just outside the dry-ground contour so Nick
 * stops at the water's edge on slopes and cliffs alike.
 */
function buildShoreColliders(): Collider[] {
  const out: Collider[] = []
  const cell = 1.5
  const dry = WATER_Y + 0.5
  for (let x = -70.5; x <= 70.5; x += cell) {
    for (let z = -72; z <= 72; z += cell) {
      // The bridge mouth stays open; its rails close the sides.
      if (Math.abs(x) < 3.1 && z > -24 && z < -2) continue
      if (signalDecayBaseHeight(x, z) > dry) continue
      const near = Math.max(
        signalDecayBaseHeight(x + 1.8, z),
        signalDecayBaseHeight(x - 1.8, z),
        signalDecayBaseHeight(x, z + 1.8),
        signalDecayBaseHeight(x, z - 1.8),
      )
      if (near > dry) out.push({ kind: 'circle', x, z, r: 1.1, noCam: true })
    }
  }
  return out
}

const BRIDGE_RAIL_Z = (BRIDGE_START[2] + BRIDGE_END[2]) / 2
const BRIDGE_RAIL_HD = Math.abs(BRIDGE_START[2] - BRIDGE_END[2]) / 2 + 1

function buildBridgeRailColliders(): Collider[] {
  return [-1, 1].map<Collider>((s) => ({
    kind: 'box',
    x: s * (DECK_W / 2 + 1.2),
    z: BRIDGE_RAIL_Z,
    hw: 1.2,
    hd: BRIDGE_RAIL_HD,
    rot: 0,
    noCam: true,
  }))
}

function Shore() {
  useColliders(buildShoreColliders, [])
  useColliders(buildBridgeRailColliders, [])
  return null
}

/**
 * Nothing in this level should ever leave Nick swimming. If a collision gap lets
 * him slip into the sea he is set back on the last dry footing, in a ring of light.
 */
function SeaGuard({ onSplash }: { onSplash: (x: number, z: number) => void }) {
  const lastSafe = useRef<V3>([SPAWN[0], 0, SPAWN[1]])
  useFrame(() => {
    const p = runtime.playerPos
    const y = signalDecayHeight(p.x, p.z)
    if (y > WATER_Y + 0.2) {
      lastSafe.current[0] = p.x
      lastSafe.current[1] = y
      lastSafe.current[2] = p.z
      return
    }
    if (y < WATER_Y - 0.9 && !runtime.puppet) {
      onSplash(p.x, p.z)
      p.set(lastSafe.current[0], lastSafe.current[1], lastSafe.current[2])
    }
  })
  return null
}

/* ────────────────────────────────────────────────────────────────────────────
 * The Bit-Sea
 * ──────────────────────────────────────────────────────────────────────────── */

class SeaFx {
  rings = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -100, 0))
  cursor = 0
  /** The scene clock, so rings started from event handlers share the shader's time base. */
  time = 0
  push(x: number, z: number, time: number, amp = 1) {
    this.rings[this.cursor].set(x, z, time, amp)
    this.cursor = (this.cursor + 1) % this.rings.length
  }
}

const DEPTH_BOX = { minX: -84, minZ: -86, w: 168, h: 172, n: 128 }

function buildDepthTexture(): THREE.DataTexture {
  const { n, minX, minZ, w, h } = DEPTH_BOX
  const data = new Uint8Array(n * n * 4)
  for (let j = 0; j < n; j++) {
    const z = minZ + ((j + 0.5) / n) * h
    for (let i = 0; i < n; i++) {
      const x = minX + ((i + 0.5) / n) * w
      const v = clamp01((signalDecayBaseHeight(x, z) - SEA_FLOOR) / 5.2)
      const k = (j * n + i) * 4
      data[k] = Math.round(v * 255)
      data[k + 1] = data[k]
      data[k + 2] = data[k]
      data[k + 3] = 255
    }
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat)
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearFilter
  t.wrapS = THREE.ClampToEdgeWrapping
  t.wrapT = THREE.ClampToEdgeWrapping
  t.needsUpdate = true
  return t
}

const SEA_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const SEA_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform float uTime;
  uniform float uDecay;
  uniform float uHeal;
  uniform sampler2D uDepthMap;
  uniform vec4 uBox;
  uniform vec4 uRings[8];
  uniform vec3 uDeep;
  uniform vec3 uMid;
  uniform vec3 uSky;
  uniform vec3 uCyan;
  uniform vec3 uCrimson;
  uniform vec3 uGold;
  varying vec3 vWorld;
  ${GLSL_HASH}

  float noise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    vec2 u = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( hash21( i ), hash21( i + vec2( 1.0, 0.0 ) ), u.x ),
                mix( hash21( i + vec2( 0.0, 1.0 ) ), hash21( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
  }

  void main() {
    vec2 wp = vWorld.xz;
    float terrain = texture2D( uDepthMap, ( wp - uBox.xy ) / uBox.zw ).r * 5.2 + ${SEA_FLOOR.toFixed(2)};
    float depth = clamp( ${WATER_Y.toFixed(2)} - terrain, 0.0, 6.0 );
    float shallow = 1.0 - smoothstep( 0.0, 2.6, depth );

    // Glitch tears: whole rows of sea slip sideways for a beat.
    float row = floor( wp.y * 1.4 );
    float tick = floor( uTime * 3.0 );
    float tear = step( 0.94 - 0.12 * uDecay, hash21( vec2( row, tick ) ) );
    vec2 q = wp;
    q.x += tear * ( hash21( vec2( row, tick + 1.0 ) ) - 0.5 ) * 3.2;

    float n1 = noise( q * 0.55 + vec2( uTime * 0.12, -uTime * 0.08 ) );
    float n2 = noise( q * 1.7 - vec2( uTime * 0.2, uTime * 0.11 ) );
    vec2 slope = vec2( n1 - 0.5, n2 - 0.5 ) * 0.32;

    float ringGlow = 0.0;
    for ( int i = 0; i < 8; i++ ) {
      vec4 r = uRings[ i ];
      float age = uTime - r.z;
      if ( age > 0.0 && age < 4.5 && r.w > 0.0 ) {
        vec2 dv = wp - r.xy;
        float dist = length( dv );
        float w = dist - age * 2.6;
        float env = exp( -w * w * 3.2 ) * ( 1.0 - age / 4.5 ) * r.w;
        float wave = sin( w * 6.0 );
        slope += ( dv / max( dist, 0.001 ) ) * wave * env * 0.5;
        ringGlow += env * ( 0.5 + 0.5 * wave );
      }
    }

    vec3 viewDir = normalize( cameraPosition - vWorld );
    vec3 n = normalize( vec3( -slope.x, 1.0, -slope.y ) );
    float cosT = clamp( dot( n, viewDir ), 0.0, 1.0 );
    float fres = 0.1 + 0.9 * pow( 1.0 - cosT, 3.0 );

    vec3 col = mix( uDeep, uMid, shallow * 0.9 + n1 * 0.25 );
    col = mix( col, uSky, clamp( fres * 0.8, 0.0, 1.0 ) );

    // Bits: a 1.2 m grid, a few cells flaring like dropped pixels.
    vec2 cell = floor( q / 1.2 );
    float flick = hash21( cell + floor( uTime * 1.5 ) );
    vec2 cf = fract( q / 1.2 );
    float gridLine = 1.0 - smoothstep( 0.0, 0.04, min( min( cf.x, cf.y ), min( 1.0 - cf.x, 1.0 - cf.y ) ) );
    float bit = step( 0.965, flick ) * ( 0.5 + 0.5 * sin( uTime * 6.0 + flick * 40.0 ) );

    float crest = smoothstep( 0.62, 0.92, n1 * 0.6 + n2 * 0.5 );
    // Scanline banding runs across the glow, in world z, so it reads as a raster.
    float band = 0.65 + 0.35 * sin( vWorld.z * 3.1 - uTime * 1.3 );
    vec3 glowCol = mix( uCyan, uGold, uHeal * 0.65 );
    col += glowCol * ( shallow * 0.55 * band + crest * 0.34 + gridLine * 0.05 * ( 0.4 + shallow ) + bit * 0.5 );
    col += glowCol * ringGlow * 0.6;
    col += uCrimson * tear * 0.42 * uDecay;

    // Foam where the sea laps a tile.
    float foam = smoothstep( 0.45, 0.0, depth );
    col += glowCol * foam * ( 0.5 + 0.5 * sin( wp.x * 1.7 + wp.y * 1.1 - uTime * 2.0 ) ) * 0.6;

    float alpha = mix( 0.97, 0.6, shallow * shallow );
    gl_FragColor = vec4( col, alpha );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const BitSea = memo(function BitSea({ field, fx }: { field: DecayField; fx: SeaFx }) {
  const geometry = useMemo(() => new THREE.PlaneGeometry(240, 240, 1, 1), [])
  const depthTex = useMemo(buildDepthTexture, [])
  const material = useMemo(() => {
    const m = new THREE.ShaderMaterial({
      vertexShader: SEA_VERT,
      fragmentShader: SEA_FRAG,
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uDepthMap: { value: depthTex },
          uBox: { value: new THREE.Vector4(DEPTH_BOX.minX, DEPTH_BOX.minZ, DEPTH_BOX.w, DEPTH_BOX.h) },
          uRings: { value: fx.rings },
          uDeep: { value: new THREE.Color('#031526') },
          uMid: { value: new THREE.Color('#0a4a66') },
          uSky: { value: new THREE.Color('#2a2e7a') },
          uCyan: { value: new THREE.Color(C_CYAN) },
          uCrimson: { value: new THREE.Color(C_CRIMSON) },
          uGold: { value: new THREE.Color(C_GOLD) },
        },
      ]),
    })
    // merge() clones arrays; the rings must stay the vectors the scene writes to.
    m.uniforms.uRings.value = fx.rings
    m.uniforms.uTime = field.uniforms.uTime
    m.uniforms.uDecay = field.uniforms.uDecay
    m.uniforms.uHeal = field.uniforms.uHeal
    return m
  }, [depthTex, fx, field])

  useLayoutEffect(
    () => () => {
      geometry.dispose()
      depthTex.dispose()
      material.dispose()
    },
    [geometry, depthTex, material],
  )

  return (
    <mesh
      geometry={geometry}
      material={material}
      position={[0, WATER_Y, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      renderOrder={2}
      frustumCulled={false}
    />
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Rings of light: shockwaves, recompile waves, splashes. One draw call.
 * ──────────────────────────────────────────────────────────────────────────── */

interface WaveItem {
  x: number
  y: number
  z: number
  age: number
  life: number
  max: number
  color: THREE.Color
  active: boolean
}

const WAVE_CAP = 12

class WavePool {
  readonly items: WaveItem[] = Array.from({ length: WAVE_CAP }, () => ({
    x: 0,
    y: 0,
    z: 0,
    age: 0,
    life: 1,
    max: 1,
    color: new THREE.Color(),
    active: false,
  }))
  private cursor = 0

  push(x: number, y: number, z: number, max: number, life: number, color: string) {
    const it = this.items[this.cursor]
    this.cursor = (this.cursor + 1) % WAVE_CAP
    it.x = x
    it.y = y
    it.z = z
    it.max = max
    it.life = life
    it.age = 0
    it.color.set(color)
    it.active = true
  }
}

const WaveRings = memo(function WaveRings({ pool }: { pool: WavePool }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const tint = useMemo(() => new THREE.Color(), [])
  const geometry = useMemo(() => {
    const g = new THREE.RingGeometry(0.9, 1, 56)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    [],
  )
  useLayoutEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((_, rawDt) => {
    const mesh = ref.current
    if (!mesh) return
    const dt = Math.min(rawDt, 0.05)
    for (let i = 0; i < WAVE_CAP; i++) {
      const it = pool.items[i]
      if (it.active) {
        it.age += dt
        if (it.age >= it.life) it.active = false
      }
      if (!it.active) {
        dummy.position.set(0, -50, 0)
        dummy.scale.setScalar(0.0001)
        tint.setRGB(0, 0, 0)
      } else {
        const t = it.age / it.life
        const eased = 1 - (1 - t) * (1 - t)
        dummy.position.set(it.x, it.y, it.z)
        dummy.scale.set(0.2 + it.max * eased, 1, 0.2 + it.max * eased)
        tint.copy(it.color).multiplyScalar(Math.pow(1 - t, 1.4) * 0.9)
      }
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      mesh.setColorAt(i, tint)
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, WAVE_CAP]}
      geometry={geometry}
      material={material}
      frustumCulled={false}
      renderOrder={6}
    />
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Voxel-flake embers, rising off the sea. One instanced mesh.
 * ──────────────────────────────────────────────────────────────────────────── */

const EMBER_COUNT = 240
const EMBER_SPAN = 64
const EMBER_HEIGHT = 18

const VoxelEmbers = memo(function VoxelEmbers() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const tint = useMemo(() => new THREE.Color(), [])
  const seeds = useMemo(() => {
    const rand = mulberry32(486)
    return Array.from({ length: EMBER_COUNT }, () => ({
      ox: rand() * EMBER_SPAN,
      oz: rand() * EMBER_SPAN,
      oy: rand() * EMBER_HEIGHT,
      speed: 0.45 + rand() * 1.2,
      size: 0.045 + rand() * 0.1,
      sway: rand() * Math.PI * 2,
      kind: rand(),
      spin: (rand() - 0.5) * 3,
    }))
  }, [])
  const material = useMemo(
    () => new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, transparent: true, opacity: 0.9 }),
    [],
  )
  const lastHeal = useRef(-1)
  useLayoutEffect(() => () => material.dispose(), [material])

  const recolor = useCallback(
    (mesh: THREE.InstancedMesh, heal: number) => {
      for (let i = 0; i < EMBER_COUNT; i++) {
        const k = seeds[i].kind
        if (k < 0.12 + heal * 0.7) tint.set(C_GOLD)
        else if (k < 0.6) tint.set(C_CYAN)
        else tint.set(C_CRIMSON)
        mesh.setColorAt(i, tint)
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    },
    [seeds, tint],
  )

  useFrame((state) => {
    const mesh = ref.current
    if (!mesh) return
    const t = state.clock.elapsedTime
    const px = runtime.playerPos.x
    const pz = runtime.playerPos.z
    const heal = Math.round(clamp01(1 - runtime.stormDecay / 0.88) * 8) / 8
    if (heal !== lastHeal.current) {
      lastHeal.current = heal
      recolor(mesh, heal)
    }
    const half = EMBER_SPAN / 2
    for (let i = 0; i < EMBER_COUNT; i++) {
      const s = seeds[i]
      const wx = ((((s.ox - px + half) % EMBER_SPAN) + EMBER_SPAN) % EMBER_SPAN) - half
      const wz = ((((s.oz - pz + half) % EMBER_SPAN) + EMBER_SPAN) % EMBER_SPAN) - half
      const wy = (s.oy + t * s.speed) % EMBER_HEIGHT
      const fade = Math.min(1, wy / 1.5, (EMBER_HEIGHT - wy) / 3)
      dummy.position.set(
        px + wx + Math.sin(t * 0.6 + s.sway) * 0.7,
        WATER_Y - 0.4 + wy,
        pz + wz + Math.cos(t * 0.5 + s.sway) * 0.7,
      )
      dummy.rotation.set(t * s.spin, t * s.spin * 0.7, 0)
      dummy.scale.setScalar(s.size * Math.max(0.05, fade))
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, EMBER_COUNT]}
      geometry={geo.box()}
      material={material}
      frustumCulled={false}
    />
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Authored solids: one list feeds both Nick's colliders and the physics world
 * ──────────────────────────────────────────────────────────────────────────── */

type Solid =
  | { kind: 'circle'; x: number; z: number; r: number; noCam?: boolean }
  | { kind: 'box'; x: number; z: number; hw: number; hd: number; rot: number; noCam?: boolean }

const GANTRY_POSTS: [number, number][] = [
  [-8.4, 36],
  [0.4, 36],
  [-0.4, 30],
  [8.4, 30],
]
const LAMPS: [number, number][] = [
  [-12, 50],
  [12, 50],
  [-15, 38],
  [16, 36],
  [-6, 58],
  [8, 58],
]
const FRAMES: { x: number; z: number; rot: number }[] = [
  { x: -13, z: 32, rot: 0.35 },
  { x: 13, z: 31, rot: -0.35 },
  { x: -17, z: 49, rot: 1.1 },
  { x: 17, z: 50, rot: -1.1 },
]
const BELL_XS = [18.6, 22, 25.4]
const BELL_BEAM_Y = 4.4
const BELL_Z = 14.6
const BELL_POSTS: [number, number][] = [
  [15.6, BELL_Z],
  [28.4, BELL_Z],
]

function ringSpots(
  cx: number,
  cz: number,
  radius: number,
  angles: number[],
  keep: (x: number, z: number) => boolean = () => true,
): [number, number][] {
  const out: [number, number][] = []
  for (const a of angles) {
    const x = cx + Math.cos(a) * radius
    const z = cz + Math.sin(a) * radius
    if (signalDecayBaseHeight(x, z) > -0.1 && landDistance(x, z) > 3.5 && keep(x, z)) out.push([x, z])
  }
  return out
}

const VORTEX_PILLARS = ringSpots(VORTEX_C[0], VORTEX_C[1], 10.5, [-1.4, -0.7, 0, 0.7, 1.4, 2.0])
const COURT_PILLARS = ringSpots(COURT_C[0], COURT_C[1], 11, [0.3, 1.1, 2.0, 2.9, 3.8, 5.2])
const ARCHIVE_PILLARS = ringSpots(
  CORE_C[0],
  CORE_C[1],
  8.2,
  [0, 1, 2, 3, 4, 5, 6, 7].map((k) => (k * Math.PI) / 4 + Math.PI / 8),
  (_x, z) => z < CORE_C[1] + 4,
)
const ARCHIVE_RACKS = ringSpots(
  CORE_C[0],
  CORE_C[1],
  13,
  [-2.75, -2.4, -2.05, -1.7, -1.4, -1.05, -0.7, -0.35],
).map(([x, z]) => ({ x, z, rot: Math.atan2(CORE_C[0] - x, CORE_C[1] - z) }))
const PORTAL_POSTS: [number, number][] = [
  [-3.3, PORTAL_RING_Z],
  [3.3, PORTAL_RING_Z],
]

const SOLIDS: Solid[] = [
  { kind: 'circle', x: TERMINAL_POS[0], z: TERMINAL_POS[1], r: 0.75 },
  ...GANTRY_POSTS.map<Solid>(([x, z]) => ({ kind: 'circle', x, z, r: 0.3 })),
  ...LAMPS.map<Solid>(([x, z]) => ({ kind: 'circle', x, z, r: 0.28 })),
  ...FRAMES.map<Solid>((f) => ({ kind: 'box', x: f.x, z: f.z, hw: 1.5, hd: 0.3, rot: f.rot })),
  ...VORTEX_PILLARS.map<Solid>(([x, z]) => ({ kind: 'circle', x, z, r: 0.7 })),
  ...COURT_PILLARS.map<Solid>(([x, z]) => ({ kind: 'circle', x, z, r: 0.7 })),
  ...BELL_POSTS.map<Solid>(([x, z]) => ({ kind: 'circle', x, z, r: 0.35 })),
  ...ARCHIVE_PILLARS.map<Solid>(([x, z]) => ({ kind: 'circle', x, z, r: 0.7 })),
  ...ARCHIVE_RACKS.map<Solid>((r) => ({ kind: 'box', x: r.x, z: r.z, hw: 0.85, hd: 0.45, rot: r.rot })),
  { kind: 'circle', x: CORE_C[0], z: CORE_C[1], r: 0.9 },
  ...PORTAL_POSTS.map<Solid>(([x, z]) => ({ kind: 'circle', x, z, r: 0.4 })),
]

/** Everything a crate can bounce off: the solids plus the bridge rails. */
function physicsObstacles() {
  const out: (
    | { kind: 'circle'; x: number; z: number; r: number }
    | { kind: 'box'; x: number; z: number; hw: number; hd: number; rot?: number }
  )[] = SOLIDS.map((s) =>
    s.kind === 'circle'
      ? { kind: 'circle', x: s.x, z: s.z, r: s.r }
      : { kind: 'box', x: s.x, z: s.z, hw: s.hw, hd: s.hd, rot: s.rot },
  )
  for (const c of buildBridgeRailColliders()) {
    if (c.kind === 'box') out.push({ kind: 'box', x: c.x, z: c.z, hw: c.hw, hd: c.hd, rot: 0 })
  }
  return out
}

function SolidColliders() {
  useColliders(() => SOLIDS.map<Collider>((s) => ({ ...s, noCam: s.kind === 'circle' && s.r < 0.5 })), [])
  return null
}

/* ────────────────────────────────────────────────────────────────────────────
 * Shattered tiles: rim slabs, floating islets, hanging architecture
 * ──────────────────────────────────────────────────────────────────────────── */

interface SlabSpec {
  x: number
  y: number
  z: number
  sx: number
  sy: number
  sz: number
  rx: number
  ry: number
  rz: number
}

function writeSlabs(mesh: THREE.InstancedMesh, items: SlabSpec[]) {
  const d = new THREE.Object3D()
  items.forEach((s, i) => {
    d.position.set(s.x, s.y, s.z)
    d.rotation.set(s.rx, s.ry, s.rz)
    d.scale.set(s.sx, s.sy, s.sz)
    d.updateMatrix()
    mesh.setMatrixAt(i, d.matrix)
  })
  mesh.instanceMatrix.needsUpdate = true
}

/** Ragged slabs jutting from every tile's edge, and chunks hanging off its underside. */
const TileEdges = memo(function TileEdges({ field }: { field: DecayField }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const material = useDecayMaterial(field, '#3a4070', 1)
  const items = useMemo(() => {
    const rand = mulberry32(31)
    const out: SlabSpec[] = []
    for (const p of shorePoints()) {
      if (out.length >= 300) break
      if (Math.abs(p.x) < 3.6 && p.z > -25 && p.z < -1) continue
      if (p.x < -23 && Math.abs(p.z - VORTEX_C[1]) < 14) continue
      if (rand() > 0.42) continue
      const s = 0.6 + rand() * 1.3
      const yaw = Math.atan2(p.ox, p.oz) + (rand() - 0.5) * 0.9
      if (rand() < 0.3) {
        out.push({
          x: p.x + p.ox * 0.9,
          y: -2.6 - rand() * 1.4,
          z: p.z + p.oz * 0.9,
          sx: s * 1.6,
          sy: 1 + rand() * 1.5,
          sz: s * 1.2,
          rx: (rand() - 0.5) * 0.6,
          ry: yaw,
          rz: (rand() - 0.5) * 0.6,
        })
      } else {
        out.push({
          x: p.x + p.ox * 0.3,
          y: WATER_Y + 0.1 + rand() * 0.55,
          z: p.z + p.oz * 0.3,
          sx: s * 1.4,
          sy: 0.3 + rand() * 0.45,
          sz: s,
          rx: (rand() - 0.5) * 0.45,
          ry: yaw,
          rz: (rand() - 0.5) * 0.45,
        })
      }
    }
    return out
  }, [])
  useLayoutEffect(() => {
    if (ref.current) writeSlabs(ref.current, items)
  }, [items])
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, 300]}
      geometry={geo.box()}
      material={material}
      frustumCulled={false}
      count={items.length}
    />
  )
})

const FLOAT_COUNT = 44

/** Loose islets of plaza, hovering and tumbling slowly over the sea. */
const FloatingTiles = memo(function FloatingTiles({ field }: { field: DecayField }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const material = useDecayMaterial(field, '#353b68', 1)
  const items = useMemo(() => {
    const rand = mulberry32(77)
    const out: (SlabSpec & { phase: number; spin: number })[] = []
    let guard = 0
    while (out.length < FLOAT_COUNT && guard++ < 4000) {
      const x = -62 + rand() * 124
      const z = -64 + rand() * 128
      if (signalDecayBaseHeight(x, z) > -3.2) continue
      if (Math.abs(x) < 7 && z > -26 && z < 0) continue
      const far = rand() < 0.3
      const w = 1.2 + rand() * 4.2
      out.push({
        x,
        z,
        y: far ? 6 + rand() * 9 : -0.3 + rand() * 3.4,
        sx: w,
        sy: 0.35 + rand() * 0.6,
        sz: w * (0.6 + rand() * 0.7),
        rx: (rand() - 0.5) * 0.3,
        ry: rand() * Math.PI,
        rz: (rand() - 0.5) * 0.3,
        phase: rand() * 6.28,
        spin: (rand() - 0.5) * 0.12,
      })
    }
    return out
  }, [])
  useFrame((state) => {
    const mesh = ref.current
    if (!mesh) return
    const t = state.clock.elapsedTime
    for (let i = 0; i < items.length; i++) {
      const s = items[i]
      dummy.position.set(s.x, s.y + Math.sin(t * 0.4 + s.phase) * 0.28, s.z)
      dummy.rotation.set(s.rx + Math.sin(t * 0.3 + s.phase) * 0.05, s.ry + t * s.spin, s.rz)
      dummy.scale.set(s.sx, s.sy, s.sz)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  })
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, FLOAT_COUNT]}
      geometry={geo.box()}
      material={material}
      frustumCulled={false}
      count={items.length}
    />
  )
})

/** Glitched towers: some rise out of the sea, some hang from the void like they were pulled loose. */
const HangingArchitecture = memo(function HangingArchitecture({ field }: { field: DecayField }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const material = useDecayMaterial(field, '#2e3360', 0.9)
  const items = useMemo(() => {
    const rand = mulberry32(2025)
    const out: SlabSpec[] = []
    let guard = 0
    while (out.length < 26 && guard++ < 3000) {
      const x = -64 + rand() * 128
      const z = -66 + rand() * 132
      if (signalDecayBaseHeight(x, z) > -3.5) continue
      if (Math.abs(x) < 9 && z > -28 && z < 4) continue
      const hanging = out.length % 2 === 0
      const w = 2.4 + rand() * 4.4
      const h = 7 + rand() * 12
      out.push({
        x,
        z,
        y: hanging ? 15 + rand() * 9 : WATER_Y + h * 0.5 - 2.5,
        sx: w,
        sy: h,
        sz: w * (0.7 + rand() * 0.5),
        rx: hanging ? (rand() - 0.5) * 0.35 : 0,
        ry: rand() * Math.PI,
        rz: hanging ? (rand() - 0.5) * 0.35 : (rand() - 0.5) * 0.08,
      })
    }
    return out
  }, [])
  useLayoutEffect(() => {
    if (ref.current) writeSlabs(ref.current, items)
  }, [items])
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, 26]}
      geometry={geo.box()}
      material={material}
      frustumCulled={false}
      count={items.length}
    />
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Broken pillars and server racks (instanced, decay-shaded)
 * ──────────────────────────────────────────────────────────────────────────── */

const PILLAR_SPOTS = [...VORTEX_PILLARS, ...COURT_PILLARS, ...ARCHIVE_PILLARS]

const Pillars = memo(function Pillars({ field }: { field: DecayField }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const material = useDecayMaterial(field, '#40467a', 1)
  const items = useMemo(() => {
    const rand = mulberry32(404)
    const out: SlabSpec[] = []
    for (const [x, z] of PILLAR_SPOTS) {
      const g = signalDecayBaseHeight(x, z)
      const h = 1.8 + rand() * 1.8
      out.push({ x, z, y: g + h / 2 - 0.1, sx: 1.05, sy: h, sz: 1.05, rx: 0, ry: rand() * 3, rz: 0 })
      // A snapped, slipped cap resting crooked on top.
      out.push({
        x: x + (rand() - 0.5) * 0.3,
        z: z + (rand() - 0.5) * 0.3,
        y: g + h + 0.05,
        sx: 1.45,
        sy: 0.32,
        sz: 1.35,
        rx: (rand() - 0.5) * 0.35,
        ry: rand() * 3,
        rz: (rand() - 0.5) * 0.35,
      })
    }
    return out
  }, [])
  useLayoutEffect(() => {
    if (ref.current) writeSlabs(ref.current, items)
  }, [items])
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, PILLAR_SPOTS.length * 2]}
      geometry={geo.box()}
      material={material}
      frustumCulled={false}
    />
  )
})

const ServerRacks = memo(function ServerRacks({ field }: { field: DecayField }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const material = useDecayMaterial(field, '#2c3560', 1.15)
  const count = ARCHIVE_RACKS.length
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const d = new THREE.Object3D()
    ARCHIVE_RACKS.forEach((r, i) => {
      const g = signalDecayBaseHeight(r.x, r.z)
      d.position.set(r.x, g + 2.3, r.z)
      d.rotation.set(0, r.rot, 0)
      d.scale.set(1.7, 4.6, 0.9)
      d.updateMatrix()
      mesh.setMatrixAt(i, d.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
  }, [])
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, Math.max(1, count)]}
      geometry={geo.box()}
      material={material}
      frustumCulled={false}
    />
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Spawn plaza: the terminal, gantries, lamps and memory frames
 * ──────────────────────────────────────────────────────────────────────────── */

function makeTerminalTexture() {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 192
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#03121c'
  ctx.fillRect(0, 0, 256, 192)
  ctx.font = '13px monospace'
  const lines: [string, string][] = [
    ['#5ce1e6', '> memory.restore --target Mari'],
    ['#5ce1e6', '> source: every night I could'],
    ['#5ce1e6', '  not sleep'],
    ['#9ad9de', '> uptime ........ 486 h'],
    ['#9ad9de', '> sectors ........ 0 / 3'],
    ['#ff4f79', '> WARNING: unreadable x3'],
    ['#ff4f79', '> recommend: give up'],
    ['#ffb877', '> recommendation: declined'],
    ['#5ce1e6', '> _'],
  ]
  lines.forEach(([color, text], i) => {
    ctx.fillStyle = color
    ctx.fillText(text, 12, 24 + i * 19)
  })
  ctx.fillStyle = 'rgba(0,0,0,0.28)'
  for (let y = 0; y < 192; y += 3) ctx.fillRect(0, y, 256, 1)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

const Terminal = memo(function Terminal() {
  const texture = useMemo(makeTerminalTexture, [])
  const screenMat = useMemo(
    () => new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
    [texture],
  )
  const dark = useMemo(() => storybook({ color: '#1b1f3a', roughness: 0.6, rim: 0.4, rimColor: C_CYAN }), [])
  const darker = useMemo(() => storybook({ color: '#10132a', roughness: 0.5, rim: 0.4, rimColor: C_CYAN }), [])
  useLayoutEffect(
    () => () => {
      texture.dispose()
      screenMat.dispose()
    },
    [texture, screenMat],
  )
  useFrame((state) => {
    const t = state.clock.elapsedTime
    const flick = 0.86 + 0.14 * Math.sin(t * 31) * Math.sin(t * 7.3)
    screenMat.color.setScalar(flick)
  })
  const yaw = Math.atan2(SPAWN[0] - TERMINAL_POS[0], SPAWN[1] - TERMINAL_POS[1])
  const gy = signalDecayBaseHeight(TERMINAL_POS[0], TERMINAL_POS[1])
  return (
    <group position={[TERMINAL_POS[0], gy, TERMINAL_POS[1]]} rotation={[0, yaw, 0]}>
      <mesh geometry={geo.box()} material={dark} position={[0, 0.38, 0]} scale={[1.15, 0.76, 0.88]} />
      <mesh geometry={geo.box()} material={darker} position={[0, 1.24, -0.05]} rotation={[-0.12, 0, 0]} scale={[1.02, 0.8, 0.56]} />
      <mesh geometry={geo.plane()} material={screenMat} position={[0, 1.25, 0.235]} rotation={[-0.12, 0, 0]} scale={[0.88, 0.64, 1]} />
      <mesh geometry={geo.box()} material={darker} position={[0, 0.79, 0.5]} scale={[0.82, 0.05, 0.3]} />
      <mesh geometry={geo.box()} material={glow(C_CYAN, 0.9)} position={[0, 0.82, 0.5]} scale={[0.7, 0.01, 0.18]} />
      <mesh geometry={geo.cylinder(6)} material={dark} position={[-0.6, 0.15, -0.55]} rotation={[0.8, 0.3, 1.2]} scale={[0.05, 1.3, 0.05]} />
      <pointLight color={C_CYAN} intensity={2.4} distance={11} decay={2} position={[0, 2.1, 1.3]} />
    </group>
  )
})

function Gantry({ posts, y = 3.3 }: { posts: [[number, number], [number, number]]; y?: number }) {
  const metal = useMemo(() => storybook({ color: '#1c2040', roughness: 0.55, metalness: 0.3, rim: 0.5, rimColor: C_CYAN }), [])
  const [a, b] = posts
  const mid: V3 = [(a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  const yaw = Math.atan2(b[0] - a[0], b[1] - a[1])
  return (
    <group>
      {posts.map(([x, z], i) => {
        const g = signalDecayBaseHeight(x, z)
        return (
          <group key={i} position={[x, g, z]}>
            <mesh geometry={geo.box()} material={metal} position={[0, (y + 0.15) / 2, 0]} scale={[0.26, y + 0.15, 0.26]} />
            <mesh geometry={geo.box()} material={glow(C_CYAN, 0.95)} position={[0, y + 0.22, 0]} scale={[0.34, 0.08, 0.34]} />
          </group>
        )
      })}
      <mesh geometry={geo.box()} material={metal} position={mid} rotation={[0, yaw, 0]} scale={[0.14, 0.14, len]} />
    </group>
  )
}

const LampPosts = memo(function LampPosts() {
  const metal = useMemo(() => storybook({ color: '#171b36', roughness: 0.6, metalness: 0.25 }), [])
  const heads = useRef<(THREE.Mesh | null)[]>([])
  const cyan = useMemo(() => new THREE.MeshBasicMaterial({ color: C_CYAN, toneMapped: false }), [])
  const crim = useMemo(() => new THREE.MeshBasicMaterial({ color: C_CRIMSON, toneMapped: false }), [])
  useLayoutEffect(
    () => () => {
      cyan.dispose()
      crim.dispose()
    },
    [cyan, crim],
  )
  useFrame((state) => {
    const t = state.clock.elapsedTime
    heads.current.forEach((m, i) => {
      if (!m) return
      // Every lamp stutters on its own schedule, and a few drop out for a beat.
      const gate = Math.sin(t * (2.1 + i * 0.37) + i * 1.7) * Math.sin(t * (5.3 + i * 0.9))
      m.visible = gate > -0.78
      m.material = (Math.floor(t * 0.5 + i) & 1) === 0 ? cyan : crim
    })
  })
  return (
    <group>
      {LAMPS.map(([x, z], i) => {
        const g = signalDecayBaseHeight(x, z)
        return (
          <group key={i} position={[x, g, z]} rotation={[0, i * 1.3, (i % 2 ? 1 : -1) * 0.04]}>
            <mesh geometry={geo.cylinder(6)} material={metal} position={[0, 1.6, 0]} scale={[0.14, 3.2, 0.14]} />
            <mesh geometry={geo.box()} material={metal} position={[0.28, 3.15, 0]} scale={[0.7, 0.1, 0.14]} />
            <mesh
              ref={(m) => {
                heads.current[i] = m
              }}
              geometry={geo.box()}
              material={cyan}
              position={[0.55, 3.05, 0]}
              scale={[0.3, 0.12, 0.3]}
            />
          </group>
        )
      })}
    </group>
  )
})

/** A memory, held up in a frame: a window whose picture is pure scanline. */
const MEMORY_SCREEN_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform float uTime;
  uniform float uHeal;
  uniform float uSeed;
  varying vec2 vUv;
  ${GLSL_HASH}
  void main() {
    float row = floor( vUv.y * 38.0 );
    float tick = floor( uTime * 4.0 + uSeed );
    float tear = step( 0.86, hash21( vec2( row, tick + uSeed ) ) );
    float u = vUv.x + tear * ( hash21( vec2( row, tick ) ) - 0.5 ) * 0.2;
    float shape = smoothstep( 0.32, 0.0, abs( u - 0.5 - sin( vUv.y * 5.0 + uSeed ) * 0.08 ) - 0.04 * hash11( row ) );
    vec3 cool = vec3( 0.05, 0.34, 0.42 );
    vec3 warm = vec3( 1.0, 0.64, 0.38 );
    vec3 col = mix( vec3( 0.02, 0.03, 0.1 ), mix( cool, warm, uHeal ), shape * ( 0.5 + 0.5 * hash21( vec2( row, 1.0 ) ) ) );
    col += vec3( 1.0, 0.31, 0.47 ) * tear * 0.18 * ( 1.0 - uHeal );
    col *= 0.78 + 0.22 * sin( vUv.y * 190.0 + uTime * 3.0 );
    gl_FragColor = vec4( col, 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const MEMORY_SCREEN_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const MemoryFrames = memo(function MemoryFrames({ field }: { field: DecayField }) {
  const frameMat = useDecayMaterial(field, '#4b5190', 1.2)
  const screens = useMemo(
    () =>
      FRAMES.map((_, i) => {
        const m = new THREE.ShaderMaterial({
          vertexShader: MEMORY_SCREEN_VERT,
          fragmentShader: MEMORY_SCREEN_FRAG,
          fog: true,
          uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uSeed: { value: i * 7.3 } }]),
        })
        m.uniforms.uTime = field.uniforms.uTime
        m.uniforms.uHeal = field.uniforms.uHeal
        return m
      }),
    [field],
  )
  useLayoutEffect(() => () => screens.forEach((m) => m.dispose()), [screens])
  return (
    <group>
      {FRAMES.map((f, i) => {
        const g = signalDecayBaseHeight(f.x, f.z)
        return (
          <group key={i} position={[f.x, g, f.z]} rotation={[0, f.rot + Math.PI, 0]}>
            <mesh geometry={geo.box()} material={frameMat} position={[-1.45, 1.6, 0]} scale={[0.22, 3.2, 0.3]} />
            <mesh geometry={geo.box()} material={frameMat} position={[1.45, 1.35, 0]} scale={[0.22, 2.7, 0.3]} />
            <mesh geometry={geo.box()} material={frameMat} position={[0, 3.1, 0]} rotation={[0, 0, 0.03]} scale={[3.1, 0.22, 0.3]} />
            <mesh geometry={geo.box()} material={frameMat} position={[0, 0.12, 0]} scale={[3.1, 0.24, 0.3]} />
            <mesh geometry={geo.plane()} material={screens[i]} position={[0, 1.62, 0.02]} scale={[2.66, 2.74, 1]} />
          </group>
        )
      })}
    </group>
  )
})

/** The torn Supertask-print banner: hexagon, chevron, diamond, ripped along the hem. */
function makeBannerTexture() {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 224
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#0b0c16'
  ctx.fillRect(0, 0, 256, 224)
  ctx.strokeStyle = '#d8e6f0'
  ctx.lineWidth = 7
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 2
    const x = 128 + Math.cos(a) * 62
    const y = 96 + Math.sin(a) * 62
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(98, 84)
  ctx.lineTo(128, 112)
  ctx.lineTo(158, 84)
  ctx.stroke()
  ctx.fillStyle = '#d8e6f0'
  ctx.beginPath()
  ctx.moveTo(128, 120)
  ctx.lineTo(144, 136)
  ctx.lineTo(128, 152)
  ctx.lineTo(112, 136)
  ctx.closePath()
  ctx.fill()
  // Glitch bars and flaking pixels.
  const rand = mulberry32(11)
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = i % 3 === 0 ? '#ff4f79' : '#5ce1e6'
    ctx.globalAlpha = 0.5
    ctx.fillRect(rand() * 200, 20 + rand() * 150, 30 + rand() * 70, 4)
  }
  ctx.globalAlpha = 1
  // Torn hem: blocks of cloth simply missing.
  ctx.globalCompositeOperation = 'destination-out'
  for (let x = 0; x < 256; x += 16) {
    const depth = 8 + rand() * 46
    ctx.fillRect(x, 224 - depth, 16, depth)
  }
  for (let i = 0; i < 28; i++) ctx.fillRect(rand() * 256, rand() * 200, 8 + rand() * 8, 8)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/* ────────────────────────────────────────────────────────────────────────────
 * Cloth banners: Nick physically parts them
 * ──────────────────────────────────────────────────────────────────────────── */

const ClothBanner = memo(function ClothBanner({
  cloth,
  material,
}: {
  cloth: VerletClothPatch
  material: THREE.Material
}) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const uv = new Float32Array(cloth.cols * cloth.rows * 2)
    for (let r = 0; r < cloth.rows; r++) {
      for (let c = 0; c < cloth.cols; c++) {
        uv[(r * cloth.cols + c) * 2] = c / (cloth.cols - 1)
        uv[(r * cloth.cols + c) * 2 + 1] = 1 - r / (cloth.rows - 1)
      }
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    cloth.syncGeometry(g)
    return g
  }, [cloth])
  useLayoutEffect(() => () => geometry.dispose(), [geometry])
  useFrame(() => {
    cloth.syncGeometry(geometry)
  })
  return <mesh geometry={geometry} material={material} frustumCulled={false} />
})

/* ────────────────────────────────────────────────────────────────────────────
 * The stage: ONE broad physics world and everything that lives in it
 * ──────────────────────────────────────────────────────────────────────────── */

const USER_CAP = 14
const SPAWN_CLUSTER = 4
const PULSE_COOLDOWN = 2.5
const NORMAL_G = -9.81
const LOW_G = -2.1
const VORTEX_FIELD_Y = 2.4

interface Bell {
  pendulum: Pendulum2D
  x: number
  cool: number
  lastSpeed: number
}

export class Stage {
  readonly world: BroadPhysicsWorld
  readonly bridge: SuspensionBridgeSolver
  readonly banners: VerletClothPatch[]
  readonly pad: CompilePadSpring
  readonly bells: Bell[]
  readonly coreIds: string[] = []
  vortexOn = true
  padLatched = false
  userIds: string[] = []
  userSeq = 0
  pulseCooldown = 0
  pulseCount = 0

  constructor() {
    this.world = new BroadPhysicsWorld({
      bounds: SIGNAL_DECAY_BOUNDS,
      sampleTerrainHeight: signalDecayBaseHeight,
      gravityY: NORMAL_G,
      waterLevel: WATER_Y,
      obstacles: physicsObstacles(),
    })
    const w = this.world

    this.bridge = w.addBridge(
      new SuspensionBridgeSolver({
        start: BRIDGE_START,
        end: BRIDGE_END,
        plankCount: 14,
        width: DECK_W,
        sag: 0.6,
      }),
    )

    this.banners = [
      w.addCloth(
        new VerletClothPatch({
          topLeft: [-8, 3.2, 36],
          topRight: [0, 3.2, 36],
          height: 2.8,
          cols: 14,
          rows: 9,
          damping: 0.99,
        }),
      ),
      w.addCloth(
        new VerletClothPatch({
          topLeft: [0, 3.2, 30],
          topRight: [8, 3.2, 30],
          height: 2.8,
          cols: 14,
          rows: 9,
          damping: 0.99,
        }),
      ),
    ]

    this.pad = w.addCompilePad(
      new CompilePadSpring({
        id: 'sector-2-pad',
        x: PAD_POS[0],
        z: PAD_POS[1],
        radius: 1.6,
        restY: signalDecayBaseHeight(PAD_POS[0], PAD_POS[1]) + 0.12,
        maxTravel: 0.3,
        triggerMass: 10,
      }),
    )

    this.bells = BELL_XS.map((x, i) => {
      const pendulum = new Pendulum2D(20, 0.9, 0.55)
      w.registerPendulum(`bell-${i}`, [x, BELL_BEAM_Y - 1.2, BELL_Z], pendulum)
      return { pendulum, x, cool: 0, lastSpeed: 0 }
    })

    this.seedBodies()
    this.seedVortex()
  }

  private seedBodies() {
    const w = this.world
    const at = (x: number, z: number, lift: number): [number, number, number] => [
      x,
      signalDecayBaseHeight(x, z) + lift,
      z,
    ]
    w.addBody({ id: 'plaza-crt-0', kind: 'crt', position: at(-4.2, 42.5, 0.45), tag: 'plaza' })
    w.addBody({ id: 'plaza-crt-1', kind: 'crt', position: at(3.4, 47.2, 0.45), tag: 'plaza' })
    w.addBody({ id: 'plaza-crate-0', kind: 'crate', position: at(-6.8, 46.4, 0.5), tag: 'plaza' })
    w.addBody({ id: 'plaza-crate-1', kind: 'crate', position: at(6.2, 44.4, 0.5), tag: 'plaza' })
    w.addBody({ id: 'plaza-crate-2', kind: 'crate', position: at(-2.2, 40.6, 0.5), tag: 'plaza' })
    w.addBody({ id: 'plaza-crate-3', kind: 'crate', position: at(4.4, 38.4, 0.5), tag: 'plaza' })
    w.addBody({ id: 'plaza-ball-0', kind: 'sphere', position: at(-8, 44, 0.5), tag: 'plaza' })
    w.addBody({ id: 'plaza-ball-1', kind: 'sphere', position: at(8.4, 48.6, 0.5), tag: 'plaza' })
    // A few crates at the bridgehead, to be pushed out and load the deck.
    w.addBody({ id: 'head-crate-0', kind: 'crate', position: at(-2.6, 0.8, 0.5), tag: 'bridgehead' })
    w.addBody({ id: 'head-crate-1', kind: 'crate', position: at(2.4, 2.6, 0.5), tag: 'bridgehead' })
    w.addBody({ id: 'head-crate-2', kind: 'crate', position: at(0.2, 5.4, 0.5), tag: 'bridgehead' })
    // Three heavy Signal Cores around the compile court.
    const cores: [number, number][] = [
      [17.2, 12.8],
      [26.8, 12.2],
      [22, 16.8],
    ]
    cores.forEach(([x, z], i) => {
      const id = `signal-core-${i}`
      this.coreIds.push(id)
      w.addBody({ id, kind: 'core', position: at(x, z, 0.6), mass: 12, radius: 0.5, tag: 'core' })
    })
  }

  private seedVortex() {
    const w = this.world
    const [cx, cz] = VORTEX_C
    w.addBody({
      id: 'monolith',
      kind: 'monolith',
      position: [cx, VORTEX_FIELD_Y, cz],
      halfExtents: [0.75, 1.6, 0.42],
      mass: 40,
      angularVelocity: [0, 0.35, 0],
      tag: 'vortex',
    })
    const kinds = ['crate', 'sphere', 'crt'] as const
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      const r = 3.4 + (i % 3) * 1.3
      const y = 1.0 + ((i * 7) % 5) * 0.6
      const tangent = 2.2
      w.addBody({
        id: `vortex-debris-${i}`,
        kind: kinds[i % 3],
        position: [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r],
        velocity: [-Math.sin(a) * tangent, 0, Math.cos(a) * tangent],
        angularVelocity: [(i % 2 ? 1 : -1) * 0.6, 0.8, 0.3],
        tag: 'vortex',
      })
    }
    w.addForceField({
      id: 'vortex',
      kind: 'vortex',
      position: [cx, VORTEX_FIELD_Y, cz],
      radius: 7.4,
      height: 6,
      strength: 4.4,
      active: true,
      antiGravity: 1,
    })
    w.addForceField({
      id: 'updraft',
      kind: 'updraft',
      position: [cx, VORTEX_FIELD_Y, cz],
      radius: 7.4,
      height: 6,
      strength: 0.9,
      active: true,
      antiGravity: 1,
    })
  }

  /** Collapse the anomaly: both fields off, the monolith shatters into eight shards. */
  collapseVortex(): RigidBody3DState[] {
    this.vortexOn = false
    this.world.setForceFieldActive('vortex', false)
    this.world.setForceFieldActive('updraft', false)
    return this.world.fractureBody('monolith', 8, 5)
  }

  /** The nearest Signal Core that is not already on the pad. */
  nearestCore(): RigidBody3DState | null {
    let best: RigidBody3DState | null = null
    let bestD = Infinity
    for (const id of this.coreIds) {
      const b = this.world.getBody(id)
      if (!b) continue
      const d = Math.hypot(b.x - PAD_POS[0], b.z - PAD_POS[1])
      if (d < bestD && d > 1.2) {
        bestD = d
        best = b
      }
    }
    return best
  }

  /** A real ballistic launch: velocity set so the core arcs onto the pad (it is not teleported). */
  launchCore(): boolean {
    const b = this.nearestCore()
    if (!b) return false
    const g = Math.max(1.2, -this.world.gravityY)
    const dx = PAD_POS[0] - b.x
    const dz = PAD_POS[1] - b.z
    const dist = Math.hypot(dx, dz)
    const T = clamp(dist / 4.2, 0.9, 1.9)
    const padTop = this.pad.restY + b.radius + 0.1
    b.vx = dx / T
    b.vz = dz / T
    b.vy = (padTop - b.y) / T + 0.5 * g * T
    b.wx += (dz / T) * 0.2
    b.wz -= (dx / T) * 0.2
    b.sleeping = false
    return true
  }

  spawnCluster(from: THREE.Vector3): number {
    const kinds = ['crate', 'sphere', 'crt', 'sphere'] as const
    for (let i = 0; i < SPAWN_CLUSTER; i++) {
      while (this.userIds.length >= USER_CAP) {
        const old = this.userIds.shift()
        if (old) this.world.removeBody(old)
      }
      const id = `user-${this.userSeq++}`
      const a = (i / SPAWN_CLUSTER) * Math.PI * 2 + this.userSeq * 0.7
      this.world.addBody({
        id,
        kind: kinds[i],
        position: [from.x + Math.cos(a) * 0.9, from.y + 3.2 + i * 0.75, from.z + Math.sin(a) * 0.9],
        velocity: [Math.cos(a) * 0.6, 0, Math.sin(a) * 0.6],
        angularVelocity: [0.5 * (i - 1.5), 0.8, 0.4],
        tag: 'user',
      })
      this.userIds.push(id)
    }
    return this.userIds.length
  }
}

function useStage() {
  const stage = useMemo(() => new Stage(), [])
  useLayoutEffect(() => {
    setSignalDecayActiveBridge(stage.bridge)
    return () => {
      if (activeBridge === stage.bridge) setSignalDecayActiveBridge(null)
    }
  }, [stage])
  return stage
}

/* ────────────────────────────────────────────────────────────────────────────
 * Sector I: the frozen gravity anomaly
 * ──────────────────────────────────────────────────────────────────────────── */

const VORTEX_COLUMN_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform float uTime;
  uniform float uEnergy;
  varying vec2 vUv;
  ${GLSL_HASH}
  void main() {
    float streak = hash21( vec2( floor( vUv.x * 150.0 ), 3.0 ) );
    float rise = fract( vUv.y * ( 1.5 + streak * 2.0 ) - uTime * ( 0.25 + streak * 0.7 ) + streak * 9.0 );
    float bit = smoothstep( 0.0, 0.1, rise ) * smoothstep( 0.45, 0.1, rise );
    float edge = smoothstep( 0.0, 0.18, vUv.y ) * smoothstep( 1.0, 0.7, vUv.y );
    float a = bit * edge * step( 0.45, streak ) * uEnergy * 0.32 * smoothstep( 2.5, 8.0, vFogDepth );
    vec3 col = mix( vec3( 0.36, 0.88, 0.9 ), vec3( 1.0, 0.31, 0.47 ), step( 0.88, streak ) );
    gl_FragColor = vec4( col, a );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const VORTEX_COLUMN_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

/** A thin ring of radius 1 in the XY plane; scale it to the radius you want. */
function useThinRing(tube = 0.025, tubular = 64, radial = 6) {
  const g = useMemo(() => new THREE.TorusGeometry(1, tube, radial, tubular), [tube, tubular, radial])
  useLayoutEffect(() => () => g.dispose(), [g])
  return g
}

const VortexVisual = memo(function VortexVisual({ stage }: { stage: Stage }) {
  const ringGeo = useThinRing(0.03)
  const ringRefs = useRef<(THREE.Mesh | null)[]>([])
  const lightRef = useRef<THREE.PointLight>(null)
  const energy = useRef(1)
  const gy = signalDecayBaseHeight(VORTEX_C[0], VORTEX_C[1])
  const ringMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: C_CYAN,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  )
  const columnGeo = useMemo(() => new THREE.CylinderGeometry(7.2, 7.2, 8, 48, 1, true), [])
  const columnMat = useMemo(() => {
    const m = new THREE.ShaderMaterial({
      vertexShader: VORTEX_COLUMN_VERT,
      fragmentShader: VORTEX_COLUMN_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uEnergy: { value: 1 } }]),
    })
    return m
  }, [])
  useLayoutEffect(
    () => () => {
      ringMat.dispose()
      columnGeo.dispose()
      columnMat.dispose()
    },
    [ringMat, columnGeo, columnMat],
  )
  const radii = [2.7, 3.9, 5.1, 6.3]
  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    energy.current = damp(energy.current, stage.vortexOn ? 1 : 0, 2.4, dt)
    const e = energy.current
    ringMat.opacity = 0.5 * e
    columnMat.uniforms.uTime.value = t
    columnMat.uniforms.uEnergy.value = e
    ringRefs.current.forEach((m, i) => {
      if (!m) return
      m.rotation.z = t * (0.6 + i * 0.25) * (i % 2 ? -1 : 1)
      m.position.y = gy + 0.9 + i * 1.35 + Math.sin(t * 0.9 + i) * 0.12 * e
      m.visible = e > 0.01
    })
    if (lightRef.current) lightRef.current.intensity = 0.5 + 3 * e
  })
  return (
    <group position={[VORTEX_C[0], 0, VORTEX_C[1]]}>
      {radii.map((r, i) => (
        <mesh
          key={i}
          ref={(m) => {
            ringRefs.current[i] = m
          }}
          geometry={ringGeo}
          material={ringMat}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[r, r, 1]}
        />
      ))}
      <mesh geometry={columnGeo} material={columnMat} position={[0, gy + 3.6, 0]} renderOrder={5} />
      <pointLight ref={lightRef} color={C_CYAN} intensity={3.5} distance={16} decay={2} position={[0, gy + 3.4, 0]} />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Sector II: the compile court, its pad and relay bells
 * ──────────────────────────────────────────────────────────────────────────── */

const CompilePadVisual = memo(function CompilePadVisual({ stage }: { stage: Stage }) {
  const ringGeo = useThinRing(0.035)
  const hexGeo = useThinRing(0.03, 6, 4)
  const plateRef = useRef<THREE.Group>(null)
  const coreGlow = useRef<THREE.Mesh>(null)
  const ringRef = useRef<THREE.Mesh>(null)
  const baseY = stage.pad.restY - 0.12
  const concrete = useMemo(() => storybook({ color: '#2c3358', roughness: 0.6, rim: 0.5, rimColor: C_CYAN }), [])
  const plate = useMemo(() => storybook({ color: '#3b4478', roughness: 0.45, metalness: 0.3, rim: 0.6, rimColor: C_CYAN }), [])
  const glowMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: C_CYAN, toneMapped: false, transparent: true, opacity: 0.9 }),
    [],
  )
  const ringMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: C_CYAN, toneMapped: false, transparent: true, opacity: 0.85 }),
    [],
  )
  const haloMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: C_CYAN, toneMapped: false, transparent: true, opacity: 0.3, depthWrite: false }),
    [],
  )
  const cyan = useMemo(() => new THREE.Color(C_CYAN), [])
  const gold = useMemo(() => new THREE.Color(C_GOLD), [])
  useLayoutEffect(
    () => () => {
      glowMat.dispose()
      ringMat.dispose()
      haloMat.dispose()
    },
    [glowMat, ringMat, haloMat],
  )
  useFrame((state) => {
    const pad = stage.pad
    if (plateRef.current) plateRef.current.position.y = pad.restY - pad.compression - 0.11
    const p = pad.progress
    glowMat.color.copy(cyan).lerp(gold, p)
    ringMat.color.copy(cyan).lerp(gold, Math.max(p, stage.padLatched ? 1 : 0))
    haloMat.color.copy(ringMat.color)
    haloMat.opacity = 0.22 + 0.4 * p
    const pulse = 0.85 + 0.15 * Math.sin(state.clock.elapsedTime * 5)
    if (coreGlow.current) coreGlow.current.scale.setScalar(Math.max(0.05, p) * 1.25 * pulse)
    if (ringRef.current) ringRef.current.rotation.z = state.clock.elapsedTime * (0.4 + p * 2.2)
  })
  return (
    <group position={[PAD_POS[0], 0, PAD_POS[1]]}>
      <mesh geometry={geo.cylinder(32)} material={concrete} position={[0, baseY - 0.08, 0]} scale={[3.7, 0.28, 3.7]} />
      <mesh geometry={ringGeo} material={ringMat} position={[0, baseY + 0.07, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[1.75, 1.75, 1]} />
      <mesh ref={ringRef} geometry={hexGeo} material={ringMat} position={[0, baseY + 0.12, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[1.35, 1.35, 1]} />
      <group ref={plateRef} position={[0, stage.pad.restY - 0.11, 0]}>
        <mesh geometry={geo.cylinder(32)} material={plate} scale={[3.1, 0.22, 3.1]} />
        <mesh geometry={geo.cylinder(32)} material={haloMat} position={[0, 0.113, 0]} scale={[2.8, 0.01, 2.8]} />
        <mesh ref={coreGlow} geometry={geo.cylinder(32)} material={glowMat} position={[0, 0.118, 0]} scale={[1.6, 0.02, 1.6]} />
      </group>
    </group>
  )
})

function makeBellGeometry() {
  const pts: THREE.Vector2[] = []
  const prof: [number, number][] = [
    [0, 0.62],
    [0.1, 0.6],
    [0.2, 0.52],
    [0.28, 0.36],
    [0.34, 0.16],
    [0.42, 0.02],
    [0.44, 0],
    [0.4, -0.05],
  ]
  for (const [r, y] of prof) pts.push(new THREE.Vector2(r, y))
  return new THREE.LatheGeometry(pts, 14)
}

const RelayBells = memo(function RelayBells({ stage }: { stage: Stage }) {
  const swing = useRef<(THREE.Group | null)[]>([])
  const bellGeo = useMemo(makeBellGeometry, [])
  const brass = useMemo(
    () => storybook({ color: '#e0b468', roughness: 0.3, metalness: 0.6, emissive: '#b8741c', emissiveIntensity: 0.6, rim: 0.9, rimColor: C_GOLD }),
    [],
  )
  const metal = useMemo(() => storybook({ color: '#1c2040', roughness: 0.55, metalness: 0.3, rim: 0.5, rimColor: C_CYAN }), [])
  useLayoutEffect(() => () => bellGeo.dispose(), [bellGeo])
  useFrame(() => {
    stage.bells.forEach((b, i) => {
      const g = swing.current[i]
      if (!g) return
      g.rotation.z = b.pendulum.thetaX
      g.rotation.x = -b.pendulum.thetaZ
    })
  })
  const gy = signalDecayBaseHeight(22, BELL_Z)
  return (
    <group position={[0, gy, 0]}>
      {BELL_POSTS.map(([x, z], i) => (
        <mesh key={i} geometry={geo.box()} material={metal} position={[x, BELL_BEAM_Y / 2, z]} scale={[0.28, BELL_BEAM_Y, 0.28]} />
      ))}
      <mesh geometry={geo.box()} material={metal} position={[22, BELL_BEAM_Y, BELL_Z]} scale={[13.2, 0.16, 0.2]} />
      {BELL_XS.map((x, i) => (
        <group
          key={i}
          ref={(g) => {
            swing.current[i] = g
          }}
          position={[x, BELL_BEAM_Y - 0.04, BELL_Z]}
        >
          <mesh geometry={geo.cylinder(4)} material={metal} position={[0, -0.55, 0]} scale={[0.035, 1.1, 0.035]} />
          <mesh geometry={bellGeo} material={brass} position={[0, -1.62, 0]} scale={[0.95, 0.95, 0.95]} />
          <mesh geometry={geo.sphere(8)} material={glow(C_GOLD, 0.9)} position={[0, -1.66, 0]} scale={[0.1, 0.1, 0.1]} />
        </group>
      ))}
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * The suspension bridge: planks, main cables, hangers
 * ──────────────────────────────────────────────────────────────────────────── */

const CABLE_SEGMENTS = 16
const POST_H = 2.7

const BridgeRig = memo(function BridgeRig({ stage, field }: { stage: Stage; field: DecayField }) {
  const plankRef = useRef<THREE.InstancedMesh>(null)
  const wireRef = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), [])
  const dir = useMemo(() => new THREE.Vector3(), [])
  const mid = useMemo(() => new THREE.Vector3(), [])
  const a = useMemo(() => new THREE.Vector3(), [])
  const plankMat = useDecayMaterial(field, '#4a5086', 1.25, 0.45)
  const metal = useMemo(() => storybook({ color: '#1c2040', roughness: 0.5, metalness: 0.35, rim: 0.6, rimColor: C_CYAN }), [])
  const wireMat = useMemo(() => glow(C_CYAN, 0.9), [])
  const bridge = stage.bridge
  const planks = bridge.planks.length
  const cables = useMemo(() => {
    const half = DECK_W / 2 + 0.05
    return [-1, 1].map(
      (s) =>
        new VerletCable(
          [s * half, BRIDGE_START[1] + POST_H, BRIDGE_START[2]],
          [s * half, BRIDGE_END[1] + POST_H, BRIDGE_END[2]],
          CABLE_SEGMENTS,
          1.006,
          0.985,
        ),
    )
  }, [])
  const wireCount = 2 * CABLE_SEGMENTS + 2 * planks
  const spacing = bridge.spacing

  useFrame((state, rawDt) => {
    const pm = plankRef.current
    const wm = wireRef.current
    if (!pm || !wm) return
    const dt = Math.min(rawDt, 0.05)
    // End planks are fixed to the anchors; the rest are the live solver.
    dummy.rotation.set(0, 0, 0)
    dummy.scale.set(DECK_W, 0.14, spacing * 0.9)
    dummy.position.set(BRIDGE_START[0], BRIDGE_START[1] - 0.02, BRIDGE_START[2] - 0.02)
    dummy.updateMatrix()
    pm.setMatrixAt(0, dummy.matrix)
    for (let i = 0; i < planks; i++) {
      const p = bridge.planks[i]
      dummy.position.set(p.x, p.y - 0.07, p.z)
      dummy.rotation.set(0, 0, p.roll)
      dummy.updateMatrix()
      pm.setMatrixAt(i + 1, dummy.matrix)
    }
    dummy.rotation.set(0, 0, 0)
    dummy.position.set(BRIDGE_END[0], BRIDGE_END[1] - 0.02, BRIDGE_END[2] + 0.02)
    dummy.updateMatrix()
    pm.setMatrixAt(planks + 1, dummy.matrix)
    pm.instanceMatrix.needsUpdate = true

    const t = state.clock.elapsedTime
    const gx = 0.35 * Math.sin(t * 0.7)
    let w = 0
    for (let c = 0; c < 2; c++) {
      const nodes = cables[c].step(dt, gx, 0.1, c * 1.7)
      for (let k = 0; k < nodes.length - 1; k++) {
        const n0 = nodes[k]
        const n1 = nodes[k + 1]
        mid.addVectors(n0, n1).multiplyScalar(0.5)
        dir.subVectors(n1, n0)
        const len = dir.length() || 0.01
        dir.multiplyScalar(1 / len)
        dummy.position.copy(mid)
        dummy.quaternion.setFromUnitVectors(up, dir)
        dummy.scale.set(0.045, len, 0.045)
        dummy.updateMatrix()
        wm.setMatrixAt(w++, dummy.matrix)
      }
      // Hangers: from each plank edge up to the nearest cable node.
      const side = c === 0 ? -1 : 1
      for (let i = 0; i < planks; i++) {
        const p = bridge.planks[i]
        const frac = (i + 1) / (planks + 1)
        const node = nodes[Math.round(frac * CABLE_SEGMENTS)]
        a.set(p.x + side * (DECK_W / 2) * Math.cos(p.roll), p.y + side * (DECK_W / 2) * Math.sin(p.roll), p.z)
        mid.addVectors(a, node).multiplyScalar(0.5)
        dir.subVectors(node, a)
        const len = dir.length() || 0.01
        dir.multiplyScalar(1 / len)
        dummy.position.copy(mid)
        dummy.quaternion.setFromUnitVectors(up, dir)
        dummy.scale.set(0.02, len, 0.02)
        dummy.updateMatrix()
        wm.setMatrixAt(w++, dummy.matrix)
      }
    }
    dummy.quaternion.identity()
    wm.instanceMatrix.needsUpdate = true
  })

  const posts: V3[] = []
  for (const s of [-1, 1]) {
    posts.push([s * (DECK_W / 2 + 0.05), BRIDGE_START[1], BRIDGE_START[2]])
    posts.push([s * (DECK_W / 2 + 0.05), BRIDGE_END[1], BRIDGE_END[2]])
  }
  return (
    <group>
      <instancedMesh
        ref={plankRef}
        args={[undefined, undefined, planks + 2]}
        geometry={geo.box()}
        material={plankMat}
        frustumCulled={false}
      />
      <instancedMesh
        ref={wireRef}
        args={[undefined, undefined, wireCount]}
        geometry={geo.cylinder(5)}
        material={wireMat}
        frustumCulled={false}
      />
      {posts.map((p, i) => (
        <group key={i} position={p}>
          <mesh geometry={geo.box()} material={metal} position={[0, POST_H / 2, 0]} scale={[0.22, POST_H + 0.1, 0.22]} />
          <mesh geometry={geo.sphere(8)} material={glow(C_CYAN, 1)} position={[0, POST_H + 0.18, 0]} scale={[0.28, 0.28, 0.28]} />
        </group>
      ))}
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Sector III: the core archive, the reunion, the exit portal
 * ──────────────────────────────────────────────────────────────────────────── */

/** How awake the archive is, 0 (dark) .. 1 (recompiled). Written by the scene, read by the visuals. */
class ArchiveState {
  energy = 0
  target = 0
  reveal = 0
  revealTarget = 0
  fill = 0
  fillTarget = 0
}

const CoreArchive = memo(function CoreArchive({ state, field }: { state: ArchiveState; field: DecayField }) {
  const ringGeo = useThinRing(0.02)
  const cube = useRef<THREE.Group>(null)
  const ringA = useRef<THREE.Mesh>(null)
  const ringB = useRef<THREE.Mesh>(null)
  const lightRef = useRef<THREE.PointLight>(null)
  const innerMat = useMemo(() => new THREE.MeshBasicMaterial({ color: C_CYAN, toneMapped: false }), [])
  const lineMat = useMemo(
    () => new THREE.LineBasicMaterial({ color: C_CYAN, toneMapped: false, transparent: true, opacity: 0.9 }),
    [],
  )
  const ringMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: C_CYAN,
        toneMapped: false,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    [],
  )
  const edgeGeo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), [])
  const octa = useMemo(() => new THREE.OctahedronGeometry(0.5, 0), [])
  const daisMat = useDecayMaterial(field, '#4d4a86', 1.3, 0.25)
  const metal = useMemo(() => storybook({ color: '#1c2040', roughness: 0.5, metalness: 0.35, rim: 0.6, rimColor: C_CYAN }), [])
  const cyan = useMemo(() => new THREE.Color(C_CYAN), [])
  const gold = useMemo(() => new THREE.Color(C_GOLD), [])
  useLayoutEffect(
    () => () => {
      innerMat.dispose()
      lineMat.dispose()
      ringMat.dispose()
      edgeGeo.dispose()
      octa.dispose()
    },
    [innerMat, lineMat, ringMat, edgeGeo, octa],
  )
  const gy = signalDecayBaseHeight(CORE_C[0], CORE_C[1])
  useFrame((frame, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const t = frame.clock.elapsedTime
    state.energy = damp(state.energy, state.target, 1.6, dt)
    const e = state.energy
    innerMat.color.copy(cyan).lerp(gold, e)
    lineMat.color.copy(cyan).lerp(gold, e)
    ringMat.color.copy(cyan).lerp(gold, e)
    if (cube.current) {
      cube.current.rotation.y = t * (0.35 + e * 0.5)
      cube.current.rotation.x = Math.sin(t * 0.5) * 0.25
      cube.current.position.y = gy + 2.5 + Math.sin(t * 0.8) * 0.18
      cube.current.scale.setScalar(0.85 + e * 0.35 + Math.sin(t * 3) * 0.02)
    }
    if (ringA.current) ringA.current.rotation.z = t * 0.9
    if (ringB.current) ringB.current.rotation.x = Math.PI / 2 + t * 0.7
    if (lightRef.current) lightRef.current.intensity = 1.2 + e * 5
  })
  return (
    <group position={[CORE_C[0], 0, CORE_C[1]]}>
      {/* pedestal under the hovering core */}
      <mesh geometry={geo.cylinder(16)} material={metal} position={[0, gy + 0.55, 0]} scale={[1.5, 1.1, 1.5]} />
      <mesh geometry={geo.cylinder(40)} material={daisMat} position={[0, gy - 0.05, 0]} scale={[14.4, 0.4, 14.4]} />
      <group ref={cube} position={[0, gy + 2.5, 0]}>
        <mesh geometry={octa} material={innerMat} scale={[1.1, 1.1, 1.1]} />
        <lineSegments geometry={edgeGeo} material={lineMat} scale={[1.9, 1.9, 1.9]} />
        <lineSegments geometry={edgeGeo} material={lineMat} scale={[2.7, 2.7, 2.7]} rotation={[0.6, 0.6, 0]} />
      </group>
      <mesh ref={ringA} geometry={ringGeo} material={ringMat} position={[0, gy + 2.5, 0]} scale={[2.1, 2.1, 1]} />
      <mesh ref={ringB} geometry={ringGeo} material={ringMat} position={[0, gy + 2.5, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[2.7, 2.7, 1]} />
      <pointLight ref={lightRef} color={C_GOLD} intensity={1.2} distance={20} decay={2} position={[0, gy + 3, 0]} />
    </group>
  )
})

const SILHOUETTE_VERT = /* glsl */ `
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vN;
  void main() {
    vLocal = position;
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vWorld = world.xyz;
    vN = normalize( mat3( modelMatrix ) * normal );
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const SILHOUETTE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uFill;
  uniform float uReveal;
  uniform float uBaseY;
  uniform vec3 uFillColor;
  uniform vec3 uLine;
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vN;
  void main() {
    vec3 g = abs( fract( vLocal * 7.0 ) - 0.5 );
    float line = 1.0 - smoothstep( 0.0, 0.08, min( min( g.x, g.y ), g.z ) );
    float scan = step( 0.5, fract( vWorld.y * 9.0 - uTime * 0.8 ) );
    float lam = 0.55 + 0.45 * dot( normalize( vN ), normalize( vec3( 0.4, 0.8, 0.5 ) ) );
    vec3 wire = uLine * ( line * 1.5 + 0.2 );
    vec3 fillCol = uFillColor * ( 0.6 + 0.7 * lam ) + vec3( 0.3, 0.18, 0.05 ) * scan * 0.25;
    vec3 col = mix( wire, fillCol, uFill );
    float h = vWorld.y - uBaseY;
    float rise = 1.0 - smoothstep( uReveal * 3.2 - 0.5, uReveal * 3.2, h );
    float alpha = uReveal * rise * mix( 0.2 + 0.75 * line, 0.96, uFill );
    if ( alpha < 0.01 ) discard;
    gl_FragColor = vec4( col, alpha );
    #include <colorspace_fragment>
  }
`

function createSilhouetteMaterial(fillColor: string) {
  return new THREE.ShaderMaterial({
    vertexShader: SILHOUETTE_VERT,
    fragmentShader: SILHOUETTE_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uFill: { value: 0 },
      uReveal: { value: 0 },
      uBaseY: { value: 0 },
      uFillColor: { value: new THREE.Color(fillColor) },
      uLine: { value: new THREE.Color(C_CYAN) },
    },
  })
}

/** Mari and the white Corolla: wireframe at first, filling with champagne gold as the memory holds. */
const ReunionFigures = memo(function ReunionFigures({ state }: { state: ArchiveState }) {
  const mari = useMemo(() => createSilhouetteMaterial('#ffb877'), [])
  const car = useMemo(() => createSilhouetteMaterial('#fff0dc'), [])
  useLayoutEffect(
    () => () => {
      mari.dispose()
      car.dispose()
    },
    [mari, car],
  )
  const gy = signalDecayBaseHeight(REUNION_C[0], REUNION_C[1])
  const yaw = -0.62
  useFrame((frame, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    state.reveal = damp(state.reveal, state.revealTarget, 1.1, dt)
    state.fill = damp(state.fill, state.fillTarget, 0.7, dt)
    for (const m of [mari, car]) {
      m.uniforms.uTime.value = frame.clock.elapsedTime
      m.uniforms.uReveal.value = state.reveal
      m.uniforms.uFill.value = state.fill
      m.uniforms.uBaseY.value = gy
    }
  })
  const wheels: [number, number][] = [
    [-0.82, 1.28],
    [0.82, 1.28],
    [-0.82, -1.3],
    [0.82, -1.3],
  ]
  return (
    <group position={[REUNION_C[0], gy, REUNION_C[1]]} rotation={[0, yaw, 0]}>
      {/* the Corolla, nose toward +z */}
      <group position={[1.6, 0, 0]}>
        <mesh geometry={geo.box()} material={car} position={[0, 0.66, 0]} scale={[1.7, 0.6, 4.3]} />
        <mesh geometry={geo.box()} material={car} position={[0, 1.2, -0.25]} scale={[1.5, 0.55, 2.3]} />
        <mesh geometry={geo.box()} material={car} position={[0, 0.98, 1.6]} rotation={[0.12, 0, 0]} scale={[1.6, 0.25, 1.4]} />
        {wheels.map(([x, z], i) => (
          <mesh key={i} geometry={geo.cylinder(14)} material={car} position={[x, 0.32, z]} rotation={[0, 0, Math.PI / 2]} scale={[0.64, 0.24, 0.64]} />
        ))}
      </group>
      {/* Mari, leaning on the hood, a little to one side */}
      <group position={[-0.4, 0, 0.9]} rotation={[0, 0.9, 0.05]}>
        <mesh geometry={geo.capsule(8)} material={mari} position={[-0.1, 0.46, 0]} scale={[0.14, 0.62, 0.14]} />
        <mesh geometry={geo.capsule(8)} material={mari} position={[0.12, 0.46, 0.02]} scale={[0.14, 0.62, 0.14]} />
        <mesh geometry={geo.cone(12)} material={mari} position={[0, 0.98, 0]} scale={[0.62, 0.6, 0.62]} />
        <mesh geometry={geo.capsule(8)} material={mari} position={[0, 1.38, 0]} scale={[0.36, 0.42, 0.26]} />
        <mesh geometry={geo.capsule(8)} material={mari} position={[0.3, 1.34, 0.2]} rotation={[0.9, 0, -0.5]} scale={[0.1, 0.48, 0.1]} />
        <mesh geometry={geo.sphere(12)} material={mari} position={[0, 1.78, 0]} scale={[0.3, 0.34, 0.3]} />
        <mesh geometry={geo.sphere(10)} material={mari} position={[0, 1.78, -0.1]} scale={[0.36, 0.4, 0.3]} />
      </group>
    </group>
  )
})

const PORTAL_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpen;
  varying vec2 vUv;
  ${GLSL_HASH}
  void main() {
    vec2 p = vUv - 0.5;
    float r = length( p ) * 2.0;
    if ( r > 1.0 ) discard;
    float a = atan( p.y, p.x );
    float ripple = 0.5 + 0.5 * sin( r * 22.0 - uTime * ( 1.4 + uOpen * 2.2 ) + sin( a * 3.0 + uTime ) * 1.2 );
    float rows = floor( vUv.y * 40.0 );
    float tear = step( 0.9, hash21( vec2( rows, floor( uTime * 4.0 ) ) ) ) * ( 1.0 - uOpen );
    vec3 lockedCol = mix( vec3( 0.36, 0.88, 0.9 ), vec3( 1.0, 0.31, 0.47 ), tear + 0.25 );
    vec3 openCol = mix( vec3( 1.0, 0.72, 0.47 ), vec3( 1.0, 0.9, 0.78 ), 1.0 - r );
    vec3 col = mix( lockedCol, openCol, uOpen );
    float a2 = ( 0.2 + 0.55 * ripple * ( 1.0 - r ) ) * ( 0.55 + 0.45 * uOpen ) + ( 1.0 - r ) * 0.3 * uOpen;
    gl_FragColor = vec4( col, a2 * smoothstep( 1.0, 0.85, r ) );
    #include <colorspace_fragment>
  }
`

const ExitPortal = memo(function ExitPortal({ open }: { open: boolean }) {
  const ringGeo = useThinRing(0.05, 64, 8)
  const metal = useMemo(() => storybook({ color: '#1c2040', roughness: 0.5, metalness: 0.35, rim: 0.7, rimColor: C_GOLD }), [])
  const discGeo = useMemo(() => new THREE.PlaneGeometry(5, 5), [])
  const discMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
        fragmentShader: PORTAL_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uOpen: { value: 0 } },
      }),
    [],
  )
  const ringMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: C_CRIMSON, toneMapped: false }),
    [],
  )
  const crimson = useMemo(() => new THREE.Color(C_CRIMSON), [])
  const gold = useMemo(() => new THREE.Color(C_GOLD), [])
  const openAmt = useRef(0)
  useLayoutEffect(
    () => () => {
      discGeo.dispose()
      discMat.dispose()
      ringMat.dispose()
    },
    [discGeo, discMat, ringMat],
  )
  useFrame((state, rawDt) => {
    openAmt.current = damp(openAmt.current, open ? 1 : 0, 1.6, Math.min(rawDt, 0.05))
    discMat.uniforms.uTime.value = state.clock.elapsedTime
    discMat.uniforms.uOpen.value = openAmt.current
    ringMat.color.copy(crimson).lerp(gold, openAmt.current)
  })
  const gy = signalDecayBaseHeight(0, PORTAL_RING_Z)
  return (
    <group position={[0, gy, PORTAL_RING_Z]}>
      <mesh geometry={ringGeo} material={ringMat} position={[0, 2.9, 0]} scale={[2.8, 2.8, 2.8]} />
      <mesh geometry={discGeo} material={discMat} position={[0, 2.9, 0]} />
      {PORTAL_POSTS.map(([x], i) => (
        <mesh key={i} geometry={geo.box()} material={metal} position={[x, 1.6, 0]} scale={[0.5, 3.2, 0.5]} />
      ))}
      <mesh geometry={geo.box()} material={metal} position={[0, 0.06, 0]} scale={[6.8, 0.12, 1.2]} />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Rendering every body in the world: a handful of instanced meshes
 * ──────────────────────────────────────────────────────────────────────────── */

const BODY_CAP = { crate: 48, crt: 32, sphere: 48, core: 8, monolith: 2, shard: 48 } as const
const MONOLITH_HALF: [number, number, number] = [0.75, 1.6, 0.42]
const MONOLITH_R = Math.hypot(...MONOLITH_HALF)

const PhysicsBodies = memo(function PhysicsBodies({ stage, field }: { stage: Stage; field: DecayField }) {
  const crateRef = useRef<THREE.InstancedMesh>(null)
  const crtRef = useRef<THREE.InstancedMesh>(null)
  const screenRef = useRef<THREE.InstancedMesh>(null)
  const sphereRef = useRef<THREE.InstancedMesh>(null)
  const coreRef = useRef<THREE.InstancedMesh>(null)
  const coreGlowRef = useRef<THREE.InstancedMesh>(null)
  const monoRef = useRef<THREE.InstancedMesh>(null)
  const shardRef = useRef<THREE.InstancedMesh>(null)

  const crateMat = useDecayMaterial(field, '#6b5aa0', 1.25, 0.5)
  const crtMat = useDecayMaterial(field, '#3a4a6c', 1.1, 0.5)
  const sphereMat = useDecayMaterial(field, '#3f6e9c', 1.15, 0.5)
  const coreMat = useDecayMaterial(field, '#5b4590', 1.3, 0.5)
  const monoMat = useDecayMaterial(field, '#3a3f84', 1.4, 0.5)
  const shardMat = useDecayMaterial(field, '#4a509a', 1.4, 0.5)
  const screenMat = useMemo(() => new THREE.MeshBasicMaterial({ color: C_CYAN, toneMapped: false }), [])
  const coreGlowMat = useMemo(() => new THREE.MeshBasicMaterial({ color: C_CYAN, toneMapped: false }), [])
  const ico = useMemo(() => new THREE.IcosahedronGeometry(0.5, 1), [])
  const dodeca = useMemo(() => new THREE.DodecahedronGeometry(0.5, 0), [])
  const octa = useMemo(() => new THREE.OctahedronGeometry(0.5, 0), [])
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const local = useMemo(() => new THREE.Matrix4(), [])
  const world = useMemo(() => new THREE.Matrix4(), [])
  const cyan = useMemo(() => new THREE.Color(C_CYAN), [])
  const gold = useMemo(() => new THREE.Color(C_GOLD), [])
  useLayoutEffect(
    () => () => {
      screenMat.dispose()
      coreGlowMat.dispose()
      ico.dispose()
      dodeca.dispose()
      octa.dispose()
    },
    [screenMat, coreGlowMat, ico, dodeca, octa],
  )

  useFrame(() => {
    const crates = crateRef.current
    const crts = crtRef.current
    const screens = screenRef.current
    const spheres = sphereRef.current
    const cores = coreRef.current
    const glows = coreGlowRef.current
    const monos = monoRef.current
    const shards = shardRef.current
    if (!crates || !crts || !screens || !spheres || !cores || !glows || !monos || !shards) return
    let nc = 0
    let nt = 0
    let ns = 0
    let nk = 0
    let nm = 0
    let nh = 0
    const list = stage.world.bodies
    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      const squash = 1 + b.impact * 0.05
      dummy.position.set(b.x, b.y, b.z)
      dummy.rotation.set(b.rx, b.ry, b.rz)
      switch (b.kind) {
        case 'crate': {
          if (nc >= BODY_CAP.crate) break
          const s = b.radius * 1.6 * squash
          dummy.scale.set(s, s, s)
          dummy.updateMatrix()
          crates.setMatrixAt(nc++, dummy.matrix)
          break
        }
        case 'crt': {
          if (nt >= BODY_CAP.crt) break
          const w = b.radius * 1.6
          dummy.scale.set(w * squash, b.radius * 1.4, b.radius * 1.4)
          dummy.updateMatrix()
          crts.setMatrixAt(nt, dummy.matrix)
          // The screen sits on the +z face, in the body's own frame.
          local.makeTranslation(0, 0.04, 0.505)
          local.multiply(world.makeScale(0.78, 0.66, 1))
          world.copy(dummy.matrix).multiply(local)
          screens.setMatrixAt(nt, world)
          nt++
          break
        }
        case 'sphere': {
          if (ns >= BODY_CAP.sphere) break
          const s = b.radius * 2 * squash
          dummy.scale.set(s, s, s)
          dummy.updateMatrix()
          spheres.setMatrixAt(ns++, dummy.matrix)
          break
        }
        case 'core': {
          if (nk >= BODY_CAP.core) break
          const s = b.radius * 2
          dummy.scale.set(s, s, s)
          dummy.updateMatrix()
          cores.setMatrixAt(nk, dummy.matrix)
          dummy.rotation.set(b.ry * 1.3, b.rx, b.rz)
          dummy.scale.setScalar(s * 0.62)
          dummy.updateMatrix()
          glows.setMatrixAt(nk, dummy.matrix)
          nk++
          break
        }
        case 'monolith': {
          if (nm >= BODY_CAP.monolith) break
          const k = b.radius / MONOLITH_R
          dummy.scale.set(MONOLITH_HALF[0] * 2 * k, MONOLITH_HALF[1] * 2 * k, MONOLITH_HALF[2] * 2 * k)
          dummy.updateMatrix()
          monos.setMatrixAt(nm++, dummy.matrix)
          break
        }
        default: {
          if (nh >= BODY_CAP.shard) break
          const s = b.radius * 2.1
          dummy.scale.set(s, s * 0.85, s * 1.1)
          dummy.updateMatrix()
          shards.setMatrixAt(nh++, dummy.matrix)
        }
      }
    }
    crates.count = nc
    crts.count = nt
    screens.count = nt
    spheres.count = ns
    cores.count = nk
    glows.count = nk
    monos.count = nm
    shards.count = nh
    for (const m of [crates, crts, screens, spheres, cores, glows, monos, shards]) m.instanceMatrix.needsUpdate = true
    coreGlowMat.color.copy(cyan).lerp(gold, stage.padLatched ? 1 : stage.pad.progress)
  })

  return (
    <group>
      <instancedMesh ref={crateRef} args={[undefined, undefined, BODY_CAP.crate]} geometry={geo.box()} material={crateMat} frustumCulled={false} />
      <instancedMesh ref={crtRef} args={[undefined, undefined, BODY_CAP.crt]} geometry={geo.box()} material={crtMat} frustumCulled={false} />
      <instancedMesh ref={screenRef} args={[undefined, undefined, BODY_CAP.crt]} geometry={geo.plane()} material={screenMat} frustumCulled={false} />
      <instancedMesh ref={sphereRef} args={[undefined, undefined, BODY_CAP.sphere]} geometry={ico} material={sphereMat} frustumCulled={false} />
      <instancedMesh ref={coreRef} args={[undefined, undefined, BODY_CAP.core]} geometry={ico} material={coreMat} frustumCulled={false} />
      <instancedMesh ref={coreGlowRef} args={[undefined, undefined, BODY_CAP.core]} geometry={octa} material={coreGlowMat} frustumCulled={false} />
      <instancedMesh ref={monoRef} args={[undefined, undefined, BODY_CAP.monolith]} geometry={geo.box()} material={monoMat} frustumCulled={false} />
      <instancedMesh ref={shardRef} args={[undefined, undefined, BODY_CAP.shard]} geometry={dodeca} material={shardMat} frustumCulled={false} />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * The simulation driver: steps the world, then turns what happened into
 * splashes, chimes, the pad latch and HUD telemetry
 * ──────────────────────────────────────────────────────────────────────────── */

interface SimDriverProps {
  stage: Stage
  sea: SeaFx
  waves: WavePool
  compiledCount: () => number
  onPadLatched: () => void
}

function SimDriver({ stage, sea, waves, compiledCount, onPadLatched }: SimDriverProps) {
  const telemetryClock = useRef(0)
  const splashCool = useRef(0)
  const impactCool = useRef(0)
  const wind = useMemo<[number, number, number]>(() => [0, 0, 0], [])

  useFrame((state, rawDt) => {
    if (useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const world = stage.world
    const reduce = useGame.getState().settings.reduceMotion
    const gust = reduce ? 0.35 : 1
    wind[0] = (0.9 + 0.5 * Math.sin(t * 0.37)) * gust
    wind[1] = 0
    wind[2] = 0.35 * Math.cos(t * 0.23) * gust
    sea.time = t
    const stats = world.step(dt, runtime.playerPos, wind)

    stage.pulseCooldown = Math.max(0, stage.pulseCooldown - dt)
    // Signal Cores are heavy: a rolling sphere has no resistance of its own, so give them some.
    const rolling = Math.exp(-2.2 * dt)
    for (let i = 0; i < stage.coreIds.length; i++) {
      const c = world.getBody(stage.coreIds[i])
      if (c && c.grounded) {
        c.vx *= rolling
        c.vz *= rolling
        c.wx *= rolling
        c.wz *= rolling
      }
    }
    splashCool.current = Math.max(0, splashCool.current - dt)
    impactCool.current = Math.max(0, impactCool.current - dt)

    // Splashes: rings on the sea and a cue (rate-limited so a spill is not a roar).
    const events = world.splashEvents
    for (let i = 0; i < events.length; i++) {
      const ev = events[i]
      sea.push(ev.x, ev.z, t, clamp(0.45 + ev.speed * 0.12, 0.45, 1.3))
      waves.push(ev.x, WATER_Y + 0.04, ev.z, 1.5 + clamp(ev.speed * 0.2, 0, 1.8), 0.9, C_CYAN)
      if (splashCool.current <= 0) {
        splashCool.current = 0.14
        audio.playPhysicsCue('splash', clamp01(ev.speed / 9))
      }
    }
    if (stats.maxImpact > 0.45 && impactCool.current <= 0) {
      impactCool.current = 0.22
      audio.playPhysicsCue('impact', clamp01(stats.maxImpact))
    }

    // Relay bells swing under their own pendulum, nudged by Nick and by shockwaves.
    const p = runtime.playerPos
    for (let i = 0; i < stage.bells.length; i++) {
      const bell = stage.bells[i]
      const dx = p.x - bell.x
      const dz = p.z - BELL_Z
      if (Math.abs(dx) < 0.85 && Math.abs(dz) < 0.85 && p.y + 1.7 > BELL_BEAM_Y - 2.3) {
        bell.pendulum.impulse(dx * 0.35, dz * 0.35)
      }
      bell.pendulum.step(dt)
      const speed = Math.hypot(bell.pendulum.velX, bell.pendulum.velZ)
      bell.cool = Math.max(0, bell.cool - dt)
      if (speed - bell.lastSpeed > 0.9 && bell.cool <= 0) {
        bell.cool = 0.45
        audio.cue('bell')
      }
      bell.lastSpeed = speed
    }

    if (!stage.padLatched && stage.pad.activated) {
      stage.padLatched = true
      onPadLatched()
    }

    telemetryClock.current += dt
    if (telemetryClock.current >= 0.125) {
      telemetryClock.current = 0
      setSignalDecayTelemetry({
        coherence: compiledCount(),
        sectorsTotal: 3,
        bodies: stats.bodies,
        awake: stats.awake,
        decay: clamp01(runtime.stormDecay),
        lowGravity: world.gravityY > -5,
        pulseCooldown: clamp01(1 - stage.pulseCooldown / PULSE_COOLDOWN),
        spawnedCount: stage.userIds.length,
        spawnCap: USER_CAP,
      })
    }
  })
  return null
}

/* ────────────────────────────────────────────────────────────────────────────
 * Banners, gantries, guards
 * ──────────────────────────────────────────────────────────────────────────── */

const Banners = memo(function Banners({ stage }: { stage: Stage }) {
  const texture = useMemo(makeBannerTexture, [])
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: texture,
        emissiveMap: texture,
        emissive: new THREE.Color(C_CYAN),
        emissiveIntensity: 0.6,
        side: THREE.DoubleSide,
        roughness: 0.9,
        alphaTest: 0.5,
      }),
    [texture],
  )
  useLayoutEffect(
    () => () => {
      texture.dispose()
      material.dispose()
    },
    [texture, material],
  )
  return (
    <>
      {stage.banners.map((cloth, i) => (
        <ClothBanner key={i} cloth={cloth} material={material} />
      ))}
    </>
  )
})

/** Nick cannot stand on the compile plate himself: only weight he pushes there counts. */
function PadGuard() {
  useColliders(() => [{ kind: 'circle', x: PAD_POS[0], z: PAD_POS[1], r: 1.75, noCam: true }], [])
  return null
}

const WHISPER_SPOTS: { x: number; z: number; line: number; kind: 'murmur' | 'love' }[] = [
  { x: 0, z: 38, line: 0, kind: 'murmur' },
  { x: -12, z: 24, line: 1, kind: 'love' },
  { x: 14, z: 18, line: 2, kind: 'murmur' },
  { x: 0, z: 2, line: 3, kind: 'love' },
  { x: 0, z: -14, line: 4, kind: 'murmur' },
  { x: 0, z: -27, line: 5, kind: 'love' },
]

const INTRO_HOLD = 'signal-decay-intro'
const REUNION_HOLD = 'signal-decay-reunion'
type Flags = [boolean, boolean, boolean]

/* ────────────────────────────────────────────────────────────────────────────
 * The scene
 * ──────────────────────────────────────────────────────────────────────────── */

export function SignalDecayScene() {
  const stage = useStage()
  const field = useMemo(() => new DecayField(), [])
  const sea = useMemo(() => new SeaFx(), [])
  const waves = useMemo(() => new WavePool(), [])
  const archive = useMemo(() => new ArchiveState(), [])

  const [flags, setFlags] = useState<Flags>([false, false, false])
  const flagsRef = useRef<Flags>(flags)
  const portalFired = useRef(false)
  const reunionStarted = useRef(false)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const unsubs = useRef<(() => void)[]>([])

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms))
  }, [])

  /** Runs `fn` once the dialogue now open has been read to its end. */
  const afterDialogue = useCallback((fn: () => void) => {
    let seen = !!useGame.getState().dialogue
    const unsub = useGame.subscribe((st) => {
      if (st.dialogue) {
        seen = true
        return
      }
      if (!seen) return
      unsub()
      unsubs.current = unsubs.current.filter((u) => u !== unsub)
      fn()
    })
    unsubs.current.push(unsub)
  }, [])

  const markCompiled = useCallback((i: 0 | 1 | 2): boolean => {
    if (flagsRef.current[i]) return false
    const next: Flags = [...flagsRef.current]
    next[i] = true
    flagsRef.current = next
    setFlags(next)
    return true
  }, [])

  const countCompiled = useCallback(() => flagsRef.current.filter(Boolean).length, [])

  // Mount / unmount: nothing here may outlive the scene.
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout)
      timers.current = []
      unsubs.current.forEach((u) => u())
      unsubs.current = []
      runtime.holdControl(INTRO_HOLD, false)
      runtime.holdControl(REUNION_HOLD, false)
      runtime.stormDecay = 0
      runtime.memoryGlitch = 0
      runtime.memoryFlashback = 0
      runtime.missionProgressText = null
      resetSignalDecayState()
    },
    [],
  )

  /* ── opening beat ─────────────────────────────────────────────────────── */
  useSceneIntro(() => {
    const card = CHAPTER_TITLES.signalDecay
    useGame.getState().showChapterCard(card.title, card.subtitle)
    later(() => {
      const s = useGame.getState()
      if (s.dialogue || s.phase !== 'playing') return
      runtime.holdControl(INTRO_HOLD, true)
      s.startDialogue(getDialogue('signalDecay.start'))
      afterDialogue(() => runtime.holdControl(INTRO_HOLD, false))
    }, 3300)
  }, 0.4)

  /* ── HUD actions ──────────────────────────────────────────────────────── */
  const pulse = useCallback(() => {
    if (stage.pulseCooldown > 0) return
    const p = runtime.playerPos
    stage.world.emitSignalPulse([p.x, p.y + 0.9, p.z], 9, 60)
    waves.push(p.x, p.y + 0.12, p.z, 9, 0.75, C_CYAN)
    audio.playPhysicsCue('pulse', 0.85)
    stage.pulseCooldown = PULSE_COOLDOWN
    stage.pulseCount++
    // The first two shockwaves tear a banner loose from one corner each.
    if (stage.pulseCount === 1) stage.banners[0].unpinSlot(0)
    else if (stage.pulseCount === 2) stage.banners[1].unpinSlot(stage.banners[1].cols - 1)
  }, [stage, waves])

  const spawn = useCallback(() => {
    stage.spawnCluster(runtime.playerPos)
    audio.playPhysicsCue('impact', 0.3)
  }, [stage])

  const toggleGravity = useCallback(() => {
    const w = stage.world
    const low = w.gravityY > -5
    w.setGravity(low ? NORMAL_G : LOW_G)
    // Everything asleep on the ground should notice.
    for (const b of w.bodies) b.sleeping = false
    if (low) audio.playPhysicsCue('gravityDrop', 0.7)
  }, [stage])

  useEffect(() => registerSignalDecayHandlers({ pulse, spawn, toggleGravity }), [pulse, spawn, toggleGravity])

  const splashAt = useCallback(
    (x: number, z: number) => {
      sea.push(x, z, sea.time, 1)
      waves.push(x, WATER_Y + 0.04, z, 2.4, 0.9, C_CYAN)
      audio.playPhysicsCue('splash', 0.6)
    },
    [sea, waves],
  )

  /* ── sector beats ─────────────────────────────────────────────────────── */
  const onTerminal = useCallback(() => {
    glitchBurst(field, 0.35)
    useGame.getState().startDialogue(getDialogue('signalDecay.terminal'))
  }, [field])

  const onVortex = useCallback(() => {
    if (!markCompiled(0)) return
    stage.collapseVortex()
    audio.playPhysicsCue('shatter', 1)
    glitchBurst(field, 0.9)
    const gy = signalDecayBaseHeight(VORTEX_C[0], VORTEX_C[1])
    waves.push(VORTEX_C[0], gy + 0.3, VORTEX_C[1], 10, 0.9, C_CYAN)
    waves.push(VORTEX_C[0], gy + 2.8, VORTEX_C[1], 7, 0.7, C_CRIMSON)
    useGame.getState().startDialogue(getDialogue('signalDecay.sector1'))
  }, [field, markCompiled, stage, waves])

  const onPadLatched = useCallback(() => {
    if (!markCompiled(1)) return
    audio.playPhysicsCue('compile', 1)
    flashBurst(field, 0.75)
    const gy = signalDecayBaseHeight(PAD_POS[0], PAD_POS[1])
    waves.push(PAD_POS[0], gy + 0.3, PAD_POS[1], 11, 1.2, C_GOLD)
    // The relay bells ring down the line, one after another.
    stage.bells.forEach((bell, i) => {
      later(() => {
        bell.pendulum.impulse(i % 2 ? -1.6 : 1.6, 0.4)
        audio.cue('bell')
      }, 250 + i * 380)
    })
    useGame.getState().startDialogue(getDialogue('signalDecay.sector2'))
  }, [field, later, markCompiled, stage, waves])

  const onPad = useCallback(() => {
    if (flagsRef.current[1]) return
    if (!stage.launchCore()) {
      useGame.getState().showWhisper(SIGNAL_SECTORS[1].hint, 'murmur')
      return
    }
    audio.playPhysicsCue('pulse', 0.6)
    glitchBurst(field, 0.3)
  }, [field, stage])

  const onCore = useCallback(() => {
    if (flagsRef.current[2]) return
    if (!flagsRef.current[0] || !flagsRef.current[1]) {
      useGame.getState().showWhisper(SIGNAL_SECTORS[2].hint, 'murmur')
      return
    }
    if (!markCompiled(2)) return
    runtime.holdControl(REUNION_HOLD, true)
    archive.target = 1
    stage.world.emitSignalPulse([CORE_C[0], 2.6, CORE_C[1]], 16, 120)
    const gy = signalDecayBaseHeight(CORE_C[0], CORE_C[1])
    waves.push(CORE_C[0], gy + 0.4, CORE_C[1], 22, 1.8, C_GOLD)
    waves.push(CORE_C[0], gy + 2.6, CORE_C[1], 14, 1.3, C_GOLD)
    audio.playPhysicsCue('compile', 1)
    flashBurst(field, 0.9)
    useGame.getState().startDialogue(getDialogue('signalDecay.sector3'))
    afterDialogue(() => {
      archive.revealTarget = 1
      later(() => {
        archive.fillTarget = 1
        audio.cue('reveal')
      }, 1800)
      later(() => {
        if (reunionStarted.current) return
        reunionStarted.current = true
        const s = useGame.getState()
        s.startDialogue(getDialogue('signalDecay.reunion'))
        afterDialogue(() => runtime.holdControl(REUNION_HOLD, false))
      }, 3600)
    })
  }, [afterDialogue, archive, field, later, markCompiled, stage, waves])

  const onPortal = useCallback(() => {
    if (countCompiled() < 3) {
      useGame.getState().startDialogue(getDialogue('signalDecay.portalLocked'))
      return
    }
    if (portalFired.current) return
    portalFired.current = true
    useGame.getState().transitionToChapter('afterRain', undefined, { mode: 'dissolve' })
  }, [countCompiled])

  /* ── what the world looks like as sectors compile ─────────────────────── */
  const count = flags.filter(Boolean).length
  useEffect(() => {
    field.target = [0.88, 0.58, 0.28, 0.04][count]
    runtime.missionProgressText = count >= 3 ? 'Step through the portal' : `Sectors recompiled: ${count}/3`
  }, [count, field])

  const objective = useMemo<{ point: V3; label: string }>(() => {
    if (!flags[0]) return { point: [VORTEX_C[0], signalDecayBaseHeight(...VORTEX_C) + 0.6, VORTEX_C[1]], label: 'the gravity anomaly' }
    if (!flags[1]) return { point: [COURT_C[0], signalDecayBaseHeight(...COURT_C) + 0.6, COURT_C[1]], label: 'the compile pad' }
    if (!flags[2]) return { point: [CORE_C[0], signalDecayBaseHeight(...CORE_C) + 0.6, CORE_C[1]], label: 'the core archive' }
    return { point: [PORTAL_POS[0], signalDecayBaseHeight(...PORTAL_POS) + 0.6, PORTAL_POS[1]], label: 'the exit portal' }
  }, [flags])
  useObjective(objective.point, objective.label)

  const gy = (x: number, z: number) => signalDecayBaseHeight(x, z)

  return (
    <SceneKit
      chapter="signalDecay"
      palette={palette}
      height={signalDecayHeight}
      bounds={SIGNAL_DECAY_BOUNDS}
      spawn={{ position: [SPAWN[0], 0, SPAWN[1]], facing: Math.PI }}
      ambience="signalDecay"
      music="signalDecay"
      avatar="nick"
      surface="stone"
      stars={0.4}
      wind={0.3}
      mist={0.7}
      guideAfter={14}
      guideColor={C_CYAN}
      shadowRadius={26}
      volumetricLight={0.05}
      volumetricColor={C_CYAN}
    >
      <CameraFraming distance={5.6} lookHeight={1.0} />
      <DecayDriver field={field} />
      <SimDriver stage={stage} sea={sea} waves={waves} compiledCount={countCompiled} onPadLatched={onPadLatched} />
      <SeaGuard onSplash={splashAt} />
      <SolidColliders />
      <PadGuard />
      <Shore />

      <Terrain
        height={signalDecayBaseHeight}
        width={148}
        depth={152}
        center={[0, 0]}
        step={1.5}
        palette={palette}
        tint={signalDecayTint}
        rockAt={0.7}
        rockColor="#2a2650"
      />
      <GroundSeams field={field} />
      <BitSea field={field} fx={sea} />
      <TileEdges field={field} />
      <FloatingTiles field={field} />
      <HangingArchitecture field={field} />
      <Pillars field={field} />
      <ServerRacks field={field} />
      <VoxelEmbers />

      <Terminal />
      <Gantry
        posts={[
          [GANTRY_POSTS[0][0], GANTRY_POSTS[0][1]],
          [GANTRY_POSTS[1][0], GANTRY_POSTS[1][1]],
        ]}
      />
      <Gantry
        posts={[
          [GANTRY_POSTS[2][0], GANTRY_POSTS[2][1]],
          [GANTRY_POSTS[3][0], GANTRY_POSTS[3][1]],
        ]}
      />
      <LampPosts />
      <MemoryFrames field={field} />
      <Banners stage={stage} />

      <VortexVisual stage={stage} />
      <CompilePadVisual stage={stage} />
      <RelayBells stage={stage} />
      <BridgeRig stage={stage} field={field} />
      <CoreArchive state={archive} field={field} />
      <ReunionFigures state={archive} />
      <ExitPortal open={flags[2]} />

      <PhysicsBodies stage={stage} field={field} />
      <WaveRings pool={waves} />

      <Interactable
        id="signal-terminal"
        verb="inspect"
        label="the build terminal"
        position={[TERMINAL_PROMPT[0], gy(...TERMINAL_PROMPT), TERMINAL_PROMPT[1]]}
        radius={2.8}
        onInteract={onTerminal}
      />
      <Interactable
        id="signal-sector-vortex"
        verb="reveal"
        label="collapse the gravity anomaly"
        position={[VORTEX_PROMPT[0], gy(...VORTEX_PROMPT), VORTEX_PROMPT[1]]}
        radius={3.4}
        enabled={() => !flagsRef.current[0]}
        onInteract={onVortex}
      />
      <Interactable
        id="signal-sector-pad"
        verb="reveal"
        label="launch Signal Core onto compile pad"
        position={[PAD_PROMPT[0], gy(...PAD_PROMPT), PAD_PROMPT[1]]}
        radius={3.2}
        enabled={() => !flagsRef.current[1]}
        onInteract={onPad}
      />
      <Interactable
        id="signal-sector-core"
        verb="reveal"
        label="recompile the core memory buffer"
        position={[CORE_PROMPT[0], gy(...CORE_PROMPT), CORE_PROMPT[1]]}
        radius={3.2}
        enabled={() => !flagsRef.current[2]}
        onInteract={onCore}
      />
      <Interactable
        id="signal-exit-portal"
        verb="enter"
        label="step into the Quiet Hours"
        position={[PORTAL_POS[0], gy(...PORTAL_POS), PORTAL_POS[1]]}
        radius={3}
        onInteract={onPortal}
      />

      {WHISPER_SPOTS.map((w) => {
        const text = SIGNAL_DECAY_WHISPERS[w.line]
        return text ? (
          <Trigger
            key={w.line}
            position={[w.x, gy(w.x, w.z), w.z]}
            radius={3.6}
            once
            onEnter={() => useGame.getState().showWhisper(text, w.kind)}
          />
        ) : null
      })}
    </SceneKit>
  )
}
