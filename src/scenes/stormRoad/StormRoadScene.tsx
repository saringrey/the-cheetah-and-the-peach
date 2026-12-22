import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { SceneKit, Trigger, useSceneIntro, CameraFraming } from '../SceneKit'
import { Terrain } from '../../systems/environment/Terrain'
import {
  TreeField,
  GrassField,
  RockField,
  Reeds,
  Water,
  MistRibbons,
  BushField,
  FernField,
  LogField,
  windUniforms,
  type TreeSpec,
} from '../../systems/environment/nature'
import {
  Pendulum2D,
  RigidPropWorld,
  VerletCable,
  foliagePhysicsUniforms,
  type RigidObstacle,
} from '../../systems/physics/worldPhysics'
import {
  Bench,
  Guardrail,
  Lantern,
  Glint,
  PeachObject,
  CheetahFigure,
  Silhouette,
  TelegraphPole,
  sampleBridgeDeck,
  useColliders,
  type BridgeDeckSpec,
} from '../../systems/environment/props'
import { Particles } from '../../systems/particles/Particles'
import { Interactable } from '../../game/interactions/interactions'
import { PALETTES } from '../../systems/environment/palettes'
import { useQualityProfile } from '../../systems/performance/useQualityProfile'
import { clamp01, damp, dampAngle, distToPath, fbm, lerp, mulberry32, smoothstep } from '../../utils/math'
import { useGame } from '../../store/gameStore'
import { runtime, type Bounds } from '../../store/runtime'
import { director } from '../../game/camera/director'
import { getDialogue } from '../../content/dialogue'
import { STORM_WHISPERS } from '../../content/stormRoad'
import { audio } from '../../systems/audio/audio'
import { geo, storybook, glow } from '../../utils/assets'
import { makeGirl } from '../../hollow/girl'

const palette = PALETTES.stormRoad

export const STORM_BOUNDS: Bounds = {
  minX: -88,
  maxX: 88,
  minZ: -142,
  maxZ: 112,
}

const SPAWN_Z = 88
const OVERLOOK_Z = -96
const CREEK_CENTER_Z = -8
const CREEK_WATER_Y = -1.65
const OVERLOOK_Y = 2.6

/**
 * Winding Elmsworth street spine running south (+Z) -> north (-Z),
 * from the edge of the autumn park down to the Rainy Overlook.
 */
export const STORM_ROAD: [number, number][] = [
  [0, 96],
  [-1.2, 78],
  [-2.2, 62],
  [-1.0, 44],
  [1.4, 26],
  [1.6, 10],
  [0.0, -2],
  [-0.4, -15],
  [-2.2, -28],
  [-3.2, -38],
  [-1.6, -52],
  [0.0, -66],
  [0.0, -82],
  [0.0, -96],
]

const TURNOFF_PATH: [number, number][] = [
  [-3.2, -38],
  [-8.5, -39.6],
  [-15.5, -42.5],
  [-23.0, -45.5],
]

/** West Cul-de-Sac residential loop branching west off Main Ave at z = 56. */
const WEST_CULDESAC_PATH: [number, number][] = [
  [-1.8, 56.0],
  [-16.0, 56.0],
  [-27.0, 56.0],
  [-32.5, 67.5],
  [-46.0, 74.0],
  [-58.0, 67.0],
  [-60.5, 53.0],
  [-55.0, 40.0],
  [-41.5, 36.5],
  [-29.5, 44.5],
  [-27.0, 56.0],
]

/** East Side-Street & Dark Alley Loop branching east at z = 24 and rejoining at z = -33.5. */
const EAST_SIDE_STREET_PATH: [number, number][] = [
  [1.425, 24.0],
  [18.0, 24.0],
  [34.0, 24.0],
  [46.0, 21.0],
  [47.5, 6.0],
  [47.5, -2.0],
  [47.5, -14.0],
  [47.5, -24.0],
  [41.0, -32.0],
  [26.0, -33.5],
  [12.0, -33.5],
  [-2.75, -33.5],
]

const EAST_SIDE_SOUTH_RIBBON: [number, number][] = [
  [1.425, 24.0],
  [18.0, 24.0],
  [34.0, 24.0],
  [46.0, 21.0],
  [47.5, 6.0],
  [47.5, 0.2],
]

const EAST_SIDE_NORTH_RIBBON: [number, number][] = [
  [47.5, -14.6],
  [47.5, -24.0],
  [41.0, -32.0],
  [26.0, -33.5],
  [12.0, -33.5],
  [-2.75, -33.5],
]

const DRIVEWAY_PATHS: [number, number][][] = [
  [[-47.5, 74.0], [-47.5, 81.2]], // Cul-de-sac north porch house
  [[-60.5, 51.5], [-65.8, 51.5]], // West end basketball hoop house
  [[-41.5, 36.5], [-41.5, 28.8]], // South cul-de-sac house
  [[-21.0, 56.0], [-21.0, 65.4]], // NW entry house
  [[33.5, 24.0], [33.5, 31.6]], // East corner house
  [[47.5, 14.0], [55.0, 14.0]], // East bend house
]

/** Safe walkable side-boardwalk detour hugging the east culvert shoulder. */
const BOARDWALK_DECK: BridgeDeckSpec = {
  position: [4.6, 0.08, -8.1],
  rotation: 0,
  length: 14.2,
  width: 2.8,
  arch: 0.24,
}

/** East side-street roadway culvert bridging the storm creek at x = 47.5. */
const EAST_CULVERT_DECK: BridgeDeckSpec = {
  position: [47.5, 0.08, -7.2],
  rotation: 0,
  length: 14.8,
  width: 5.2,
  arch: 0.2,
}

/** Intact southern deck stub of the splintered main creek footbridge. */
const BROKEN_SOUTH_DECK: BridgeDeckSpec = {
  position: [-0.2, 0.04, -3.4],
  rotation: 0,
  length: 4.4,
  width: 3.4,
  arch: 0.05,
}

interface HouseLotSpec {
  x: number
  z: number
  rot: number
  width: number
  depth: number
  wall: string
  roof: string
  porchLit?: boolean
  faintWindow?: boolean
}

const SUBDIVISION_HOUSES: HouseLotSpec[] = [
  { x: -47.5, z: 84.5, rot: 0, width: 9.2, depth: 7.4, wall: '#242932', roof: '#13161b', porchLit: true, faintWindow: true },
  { x: -70.5, z: 55.0, rot: -Math.PI / 2, width: 9.0, depth: 7.2, wall: '#21252b', roof: '#12151a', porchLit: false },
  { x: -41.5, z: 25.5, rot: Math.PI, width: 8.8, depth: 7.0, wall: '#272325', roof: '#14161b', porchLit: false },
  { x: -21.0, z: 68.5, rot: 0, width: 8.4, depth: 6.8, wall: '#1f2523', roof: '#121619', porchLit: false },
  { x: 33.5, z: 34.5, rot: 0, width: 9.2, depth: 7.4, wall: '#222830', roof: '#14181e', porchLit: true },
  { x: 58.5, z: 14.0, rot: Math.PI / 2, width: 8.8, depth: 7.0, wall: '#262426', roof: '#13151a', porchLit: false },
]

const STORM_AUTUMN_CANOPY = [
  '#452b22',
  '#553723',
  '#352622',
  '#232f2b',
  '#5c3f28',
  '#282e35',
]

const PARK_TURNOFF_CANOPY = ['#b3572a', '#c98234', '#8c3b22']

/** Fast piecewise-linear interpolation of the winding road center X at any Z. */
function roadCenterX(z: number): number {
  if (z >= STORM_ROAD[0][1]) return STORM_ROAD[0][0]
  const last = STORM_ROAD[STORM_ROAD.length - 1]
  if (z <= last[1]) return last[0]
  for (let i = 0; i < STORM_ROAD.length - 1; i++) {
    const [x0, z0] = STORM_ROAD[i]
    const [x1, z1] = STORM_ROAD[i + 1]
    if (z <= z0 && z >= z1) {
      const t = (z0 - z) / Math.max(0.0001, z0 - z1)
      return x0 + (x1 - x0) * t
    }
  }
  return 0
}

function roadTangentAngle(z: number): number {
  const x0 = roadCenterX(z + 1.5)
  const x1 = roadCenterX(z - 1.5)
  return Math.atan2(x1 - x0, -3)
}

/** Z-spin angle for a PlaneGeometry laid flat via rotation (-PI/2, 0, rot) so local +Y aims north along the road. */
function roadPlaneHeading(z: number): number {
  const x0 = roadCenterX(z + 1.5)
  const x1 = roadCenterX(z - 1.5)
  return -Math.atan2(x1 - x0, 3)
}

function creekCenterZ(x: number): number {
  return CREEK_CENTER_Z + Math.sin(x * 0.048) * 1.35
}

function signedRectDist(x: number, z: number, cx: number, cz: number, hx: number, hz: number): number {
  const dx = Math.abs(x - cx) - hx
  const dz = Math.abs(z - cz) - hz
  return Math.hypot(Math.max(0, dx), Math.max(0, dz)) + Math.min(0, Math.max(dx, dz))
}

function minDrivewayDist(x: number, z: number): number {
  let best = Infinity
  for (let i = 0; i < DRIVEWAY_PATHS.length; i++) {
    const d = distToPath(x, z, DRIVEWAY_PATHS[i]).dist
    if (d < best) best = d
  }
  const hoopPad = signedRectDist(x, z, -63.0, 50.4, 2.8, 3.2)
  return Math.min(best, Math.max(0, hoopPad + 1.2))
}

function subdivisionRoadDist(x: number, z: number): number {
  const mainDx = z >= -91 ? Math.abs(x - roadCenterX(z)) : Infinity
  const culD = x < 0 && z > 28 && z < 84 ? distToPath(x, z, WEST_CULDESAC_PATH).dist : Infinity
  const eastD = x > -5 && z > -42 && z < 34 ? distToPath(x, z, EAST_SIDE_STREET_PATH).dist : Infinity
  return Math.min(mainDx, culD, eastD)
}

function subdivisionYardMask(x: number, z: number): number {
  const westBox = signedRectDist(x, z, -43.0, 55.0, 32.0, 36.0)
  const eastBox = signedRectDist(x, z, 35.0, 1.0, 30.0, 41.0)
  const d = Math.min(westBox, eastBox)
  return 1 - smoothstep(d / 9.0)
}

function inSubdivisionHouseFootprint(x: number, z: number, pad = 1.6): boolean {
  for (let i = 0; i < SUBDIVISION_HOUSES.length; i++) {
    const h = SUBDIVISION_HOUSES[i]
    const dx = x - h.x
    const dz = z - h.z
    const c = Math.cos(-h.rot)
    const s = Math.sin(-h.rot)
    const lx = Math.abs(dx * c - dz * s)
    const lz = Math.abs(dx * s + dz * c)
    if (lx < h.width * 0.5 + pad && lz < h.depth * 0.5 + pad) return true
  }
  return false
}

function isPavedOrSidewalk(x: number, z: number): boolean {
  if (z <= -91) return z >= -101.2 && Math.abs(x) <= 10.8
  return subdivisionRoadDist(x, z) <= 5.2 || minDrivewayDist(x, z) <= 2.3
}

/** Analytic terrain height with road crown, sidewalks, cul-de-sac, east loop, creek ravine, and overlook terrace. */
export function stormHeight(x: number, z: number): number {
  const rx = roadCenterX(z)
  const mainDx = Math.abs(x - rx)

  // Gentle suburban road grade flattening cleanly near the creek and rising onto the Overlook.
  const creekFlat = smoothstep((Math.abs(z - CREEK_CENTER_Z) - 9) / 10)
  const baseGrade = Math.sin(z * 0.032) * 0.24 * creekFlat
  const overlookRise = smoothstep((-82 - z) / 9) * OVERLOOK_Y
  const cliffDrop = smoothstep((-100.8 - z) / 14) * -11.5

  let y = baseGrade + overlookRise + cliffDrop

  if (z <= -90.5) {
    // Elevated Rainy Overlook stone terrace plateau.
    const edgeOut = Math.max(0, Math.abs(x) - 10.6)
    const sideSlope = smoothstep(edgeOut / 14) * -2.2
    const rolling = fbm(x * 0.038 + 7, z * 0.038, 3) * 1.4 * smoothstep(edgeOut / 10)
    y += sideSlope + rolling
  } else {
    const turnoffD = distToPath(x, z, TURNOFF_PATH).dist
    const onTurnoff = 1 - smoothstep((turnoffD - 2.2) / 3.0)
    const streetD = subdivisionRoadDist(x, z)
    const driveD = minDrivewayDist(x, z)
    const paveD = Math.min(streetD, driveD + 1.15)
    const yard = subdivisionYardMask(x, z)

    // Road crown (<= 3.3), wet raised sidewalk (3.3..5.3), residential lawn or outer woods bank.
    let cross = 0
    if (paveD <= 3.3) {
      const k = paveD / 3.3
      cross = 0.05 * (1 - k * k)
    } else if (paveD <= 5.3) {
      const rise = smoothstep((paveD - 3.3) / 0.35)
      cross = 0.11 * rise
    } else {
      const ditchCenter = Math.abs(mainDx - 8.1)
      const ditch = (1 - smoothstep(ditchCenter / 2.4)) * -0.44 * (1 - onTurnoff) * (1 - yard)
      const outerBank = smoothstep((paveD - 9.8) / 24) * 2.4 * (1 - onTurnoff * 0.85) * (1 - yard * 0.94)
      const rolling =
        fbm(x * 0.038 + 13, z * 0.038 - 5, 3) *
        1.75 *
        smoothstep((paveD - 6.8) / 7) *
        (1 - onTurnoff * 0.75) *
        (1 - yard * 0.92)
      const yardSwell = fbm(x * 0.05 - 2, z * 0.05 + 4, 2) * 0.09 * yard
      cross = 0.11 * (1 - smoothstep((paveD - 5.3) / 0.9)) + ditch + outerBank + rolling + yardSwell
    }
    y += cross
  }

  // Deep misty storm creek ravine cutting across z ≈ -8.
  const dzCreek = Math.abs(z - creekCenterZ(x))
  if (dzCreek < 7.2) {
    const u = dzCreek / 7.2
    const ravine = -2.35 * (0.5 + 0.5 * Math.cos(Math.PI * u))
    y += ravine
  }

  // Walkable elevated decks across the side-boardwalk detour, east culvert, and intact south bridge stub.
  y = sampleBridgeDeck(x, z, BOARDWALK_DECK, y)
  y = sampleBridgeDeck(x, z, EAST_CULVERT_DECK, y)
  y = sampleBridgeDeck(x, z, BROKEN_SOUTH_DECK, y)
  return y
}

const TINT_ASPHALT_A = new THREE.Color('#1a2029')
const TINT_ASPHALT_B = new THREE.Color('#212834')
const TINT_SIDEWALK = new THREE.Color('#394350')
const TINT_OVERLOOK = new THREE.Color('#303946')
const TINT_TURNOFF = new THREE.Color('#473b32')
const TINT_CREEK_BED = new THREE.Color('#19232d')

function stormTint(x: number, z: number): THREE.Color | null {
  if (z <= -90.5 && z >= -101.2 && Math.abs(x) <= 10.8) {
    return TINT_OVERLOOK
  }
  const dzCreek = Math.abs(z - creekCenterZ(x))
  if (dzCreek < 6.4) {
    return TINT_CREEK_BED
  }
  if (z >= -91) {
    const streetD = subdivisionRoadDist(x, z)
    const driveD = minDrivewayDist(x, z)
    if (streetD <= 3.35 || driveD <= 1.85) {
      const n = fbm(x * 0.14 + 5, z * 0.14 - 3, 2)
      return n > 0 ? TINT_ASPHALT_B : TINT_ASPHALT_A
    }
    if (streetD <= 5.35 || driveD <= 2.35) {
      return TINT_SIDEWALK
    }
  }
  if (distToPath(x, z, TURNOFF_PATH).dist < 2.2) {
    return TINT_TURNOFF
  }
  return null
}

/** Landmark coordinates shared across beats, objectives, debug warps, and scene dressing. */
const ELMSWORTH_SIGN_Z = 62
const ELMSWORTH_SIGN_X = roadCenterX(ELMSWORTH_SIGN_Z) - 5.0
const CULDESAC_PORCH_INTERACT_POS: [number, number, number] = [
  -48.0,
  stormHeight(-48.0, 77.2),
  77.2,
]
const LUNCH_BENCH_X = -33.5
const LUNCH_BENCH_Z = 37.5
const LUNCH_BENCH_INTERACT_POS: [number, number, number] = [
  -34.2,
  stormHeight(-34.2, 39.2),
  39.2,
]
const BUS_SHELTER_X = 18.5
const BUS_SHELTER_Z = 19.8
const FOOTPRINTS_INTERACT_Z = 21.8
const FOOTPRINTS_INTERACT_X = BUS_SHELTER_X
const ALLEY_CAR_POS: [number, number, number] = [36.8, stormHeight(36.8, -26.8), -26.8]
const ALLEY_PROP_POS: [number, number, number] = [32.5, stormHeight(32.5, -29.2), -29.2]
const ALLEY_INTERACT_POS: [number, number, number] = [
  32.5,
  stormHeight(32.5, -31.0),
  -31.0,
]
const WAYSIDE_CROSS_POS: [number, number, number] = [
  13.0,
  stormHeight(13.0, -29.2),
  -29.2,
]
const BLOCKED_TURNOFF_INTERACT_POS: [number, number, number] = [
  WAYSIDE_CROSS_POS[0],
  stormHeight(WAYSIDE_CROSS_POS[0], -31.0),
  -31.0,
]
const TURNOFF_CHARM_POS: [number, number, number] = [
  -7.2,
  stormHeight(-7.2, -39.2),
  -39.2,
]
const BRIDGE_INTERACT_POS: [number, number, number] = [0.8, stormHeight(0.8, -4.4), -4.4]
const FAR_BANK_WREN_POS: [number, number, number] = [-1.2, stormHeight(-1.2, -16.2), -16.2]
const OVERLOOK_RAIL_POS: [number, number, number] = [0, OVERLOOK_Y, -99.0]

interface HarborReminderDef {
  id: 'elmsworthSign' | 'culdesac' | 'lunchBench' | 'footprints' | 'alley' | 'blockedTurnoff' | 'bridge'
  pos: [number, number, number]
  label: string
  whisper: string
}

const HARBOR_REMINDERS: HarborReminderDef[] = [
  {
    id: 'elmsworthSign',
    pos: [ELMSWORTH_SIGN_X + 1.6, stormHeight(ELMSWORTH_SIGN_X + 1.6, ELMSWORTH_SIGN_Z), ELMSWORTH_SIGN_Z],
    label: 'the Harbor Park street sign',
    whisper: 'only a few steps behind',
  },
  {
    id: 'culdesac',
    pos: CULDESAC_PORCH_INTERACT_POS,
    label: 'the cul-de-sac porch & mailbox',
    whisper: 'follow the porch light',
  },
  {
    id: 'lunchBench',
    pos: LUNCH_BENCH_INTERACT_POS,
    label: 'the wet bench & damp note',
    whisper: 'lunch by the pond?',
  },
  {
    id: 'footprints',
    pos: [FOOTPRINTS_INTERACT_X, stormHeight(FOOTPRINTS_INTERACT_X, FOOTPRINTS_INTERACT_Z), FOOTPRINTS_INTERACT_Z],
    label: 'the cold bus shelter & cracked phone',
    whisper: 'tell me how it works again',
  },
  {
    id: 'alley',
    pos: ALLEY_INTERACT_POS,
    label: 'the dark alley corner',
    whisper: 'stay a little longer...',
  },
  {
    id: 'blockedTurnoff',
    pos: BLOCKED_TURNOFF_INTERACT_POS,
    label: 'the floodlit wayside cross',
    whisper: 'exactly as you are.',
  },
  {
    id: 'bridge',
    pos: BRIDGE_INTERACT_POS,
    label: 'the washed-out creek footbridge',
    whisper: 'you make this place feel like magic.',
  },
]

/* ────────────────────────────────────────────────────────────────────────────
 * Dynamic Storm, Rain, Mist, Lightning, Wind & Emotional Decay Engine
 * ──────────────────────────────────────────────────────────────────────────── */

const RAIN_STREAK_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    gl_Position = projectionMatrix * viewMatrix * m * vec4( position, 1.0 );
  }
`

const RAIN_STREAK_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float across = 1.0 - abs( vUv.x * 2.0 - 1.0 );
    float along = smoothstep( 0.0, 0.25, vUv.y ) * ( 1.0 - smoothstep( 0.65, 1.0, vUv.y ) );
    float alpha = across * along * uOpacity;
    if ( alpha <= 0.004 ) discard;
    gl_FragColor = vec4( uColor, alpha );
  }
`

/**
 * High-visibility lightweight slanting rain sheets + expanding puddle splash rings.
 * Two instanced draw calls, zero shadows, full GPU disposal on unmount.
 */
const StormRain = memo(function StormRain({
  lightningLevelRef,
}: {
  lightningLevelRef: React.MutableRefObject<number>
}) {
  const { particles: density } = useQualityProfile().profile
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const dropCount = Math.max(80, Math.round(420 * Math.max(0.45, density)))
  const splashCount = Math.max(18, Math.round(52 * Math.max(0.45, density)))

  const dropRef = useRef<THREE.InstancedMesh>(null)
  const splashRef = useRef<THREE.InstancedMesh>(null)

  // Two crossed vertical strips per streak so rain stays visible from every camera angle.
  const dropGeo = useMemo(() => {
    const a = new THREE.PlaneGeometry(0.022, 0.84)
    const b = new THREE.PlaneGeometry(0.022, 0.84)
    b.rotateY(Math.PI / 2)

    const posA = a.attributes.position as THREE.BufferAttribute
    const posB = b.attributes.position as THREE.BufferAttribute
    const uvA = a.attributes.uv as THREE.BufferAttribute
    const uvB = b.attributes.uv as THREE.BufferAttribute
    const idxA = a.index!
    const idxB = b.index!

    const positions = new Float32Array((posA.count + posB.count) * 3)
    positions.set(posA.array as Float32Array, 0)
    positions.set(posB.array as Float32Array, posA.count * 3)

    const uvs = new Float32Array((uvA.count + uvB.count) * 2)
    uvs.set(uvA.array as Float32Array, 0)
    uvs.set(uvB.array as Float32Array, uvA.count * 2)

    const indices = new Uint16Array(idxA.count + idxB.count)
    indices.set(idxA.array as Uint16Array, 0)
    for (let i = 0; i < idxB.count; i++) {
      indices[idxA.count + i] = idxB.getX(i) + posA.count
    }

    a.dispose()
    b.dispose()

    const merged = new THREE.BufferGeometry()
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    merged.setIndex(new THREE.BufferAttribute(indices, 1))
    return merged
  }, [])

  const dropMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: RAIN_STREAK_VERT,
        fragmentShader: RAIN_STREAK_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color('#a4bddb') },
          uOpacity: { value: 0.36 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  )

  const splashGeo = useMemo(() => {
    const g = new THREE.RingGeometry(0.32, 0.48, 12)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])

  const splashMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#9ab6d6'),
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
      }),
    [],
  )

  useLayoutEffect(
    () => () => {
      dropGeo.dispose()
      dropMat.dispose()
      splashGeo.dispose()
      splashMat.dispose()
    },
    [dropGeo, dropMat, splashGeo, splashMat],
  )

  const drops = useMemo(() => {
    const rand = mulberry32(3109)
    return Array.from({ length: dropCount }, () => ({
      x: (rand() - 0.5) * 32,
      y: rand() * 14,
      z: (rand() - 0.5) * 32,
      speed: 13.5 + rand() * 5.5,
      len: 0.72 + rand() * 0.65,
      phase: rand() * Math.PI * 2,
    }))
  }, [dropCount])

  const splashes = useMemo(() => {
    const rand = mulberry32(4117)
    return Array.from({ length: splashCount }, () => ({
      x: (rand() - 0.5) * 18,
      z: (rand() - 0.5) * 18,
      age: rand(),
      rate: 1.5 + rand() * 1.4,
      maxRadius: 0.16 + rand() * 0.18,
    }))
  }, [splashCount])

  const dummy = useMemo(() => new THREE.Object3D(), [])
  const prevPlayer = useRef<{ x: number; z: number; init: boolean }>({ x: 0, z: 0, init: false })

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    if (useGame.getState().phase === 'paused') return

    const px = runtime.playerPos.x
    const py = runtime.playerPos.y
    const pz = runtime.playerPos.z

    let dpx = 0
    let dpz = 0
    if (prevPlayer.current.init) {
      dpx = px - prevPlayer.current.x
      dpz = pz - prevPlayer.current.z
    }
    prevPlayer.current.x = px
    prevPlayer.current.z = pz
    prevPlayer.current.init = true

    // Ease driving storm into quiet cold drizzle as Rowan reaches the Rainy Overlook.
    const overlookCalm = smoothstep((-87 - pz) / 8)
    const stormIntensity = lerp(1, 0.38, overlookCalm)
    const gust = runtime.headwind * (1 - overlookCalm * 0.85)
    const motion = reduceMotion ? 0.45 : 1
    const slantX = (0.14 + gust * 0.42) * motion
    const slantZ = (0.08 + gust * 0.18) * motion
    const tiltZ = -Math.atan2(slantX, 1) * 0.72
    const tiltX = Math.atan2(slantZ, 1) * 0.55

    const flashBoost = lightningLevelRef.current * 0.28
    const rainSuppress = 1 - clamp01(runtime.memoryFlashback * 0.92)
    dropMat.uniforms.uOpacity.value = (0.28 + stormIntensity * 0.14 + flashBoost) * (reduceMotion ? 0.7 : 1) * rainSuppress
    splashMat.opacity = (0.14 + stormIntensity * 0.14 + flashBoost * 0.4) * rainSuppress

    const dm = dropRef.current
    if (dm) {
      for (let i = 0; i < drops.length; i++) {
        const p = drops[i]
        const fall = p.speed * (0.55 + stormIntensity * 0.55) * motion
        p.y -= fall * dt
        p.x += fall * slantX * dt - dpx
        p.z += fall * slantZ * dt - dpz

        if (p.y < -0.5) {
          p.y = 12.5 + ((i * 1.37) % 2.4)
        }
        p.x = (((p.x + 16) % 32) + 32) % 32 - 16
        p.z = (((p.z + 16) % 32) + 32) % 32 - 16

        dummy.position.set(px + p.x, py + p.y, pz + p.z)
        dummy.rotation.set(tiltX, 0, tiltZ)
        dummy.scale.set(1, p.len * (0.62 + stormIntensity * 0.5), 1)
        dummy.updateMatrix()
        dm.setMatrixAt(i, dummy.matrix)
      }
      dm.instanceMatrix.needsUpdate = true
    }

    const sm = splashRef.current
    if (sm) {
      for (let i = 0; i < splashes.length; i++) {
        const sp = splashes[i]
        sp.age += dt * sp.rate * (0.45 + stormIntensity * 0.65)
        if (sp.age >= 1) {
          sp.age -= 1
          const seed = (i * 19.7 + px * 3.1 + pz * 2.7) % 100
          sp.x = (Math.sin(seed * 12.9898) * 0.5) * 18
          sp.z = (Math.cos(seed * 78.233) * 0.5) * 18
        }
        const wx = px + sp.x
        const wz = pz + sp.z
        const wy = stormHeight(wx, wz)
        const ringCurve = Math.sin(sp.age * Math.PI)
        const rad = Math.max(0.001, (0.08 + sp.age * sp.maxRadius) * (0.55 + stormIntensity * 0.55) * ringCurve)
        dummy.position.set(wx, wy + 0.035, wz)
        dummy.rotation.set(0, 0, 0)
        dummy.scale.set(rad, 1, rad)
        dummy.updateMatrix()
        sm.setMatrixAt(i, dummy.matrix)
      }
      sm.instanceMatrix.needsUpdate = true
    }
  })

  return (
    <>
      <instancedMesh
        ref={dropRef}
        args={[undefined, undefined, drops.length]}
        geometry={dropGeo}
        material={dropMat}
        castShadow={false}
        frustumCulled={false}
        renderOrder={14}
      />
      <instancedMesh
        ref={splashRef}
        args={[undefined, undefined, splashes.length]}
        geometry={splashGeo}
        material={splashMat}
        castShadow={false}
        frustumCulled={false}
        renderOrder={6}
      />
    </>
  )
})

const DECAY_MIST_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  uniform float uTime;
  uniform float uWind;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vPhase;
  void main() {
    vUv = uv;
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    vec3 origin = m[3].xyz;
    vPhase = origin.x * 0.15 + origin.z * 0.19;
    vec3 p = position;
    p.x += sin( uTime * 0.28 + vPhase ) * 0.22 * ( 0.45 + 0.55 * uWind );
    vec4 world = m * vec4( p, 1.0 );
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    #include <fog_vertex>
    gl_Position = projectionMatrix * mvPosition;
  }
`

const DECAY_MIST_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vPhase;
  void main() {
    vec2 centered = ( vUv - 0.5 ) * 2.0;
    float radial = 1.0 - smoothstep( 0.15, 1.0, length( centered ) );
    radial *= radial;
    float drift = uTime * 0.22;
    float w1 = 0.5 + 0.5 * sin( vUv.x * 8.5 - drift * 1.5 + vPhase );
    float w2 = 0.5 + 0.5 * cos( vUv.y * 6.0 + vUv.x * 4.5 - drift + vPhase * 1.4 );
    float wisp = smoothstep( 0.2, 0.88, w1 * 0.6 + w2 * 0.5 );
    float camDist = length( cameraPosition - vWorld );
    float nearFade = smoothstep( 2.0, 6.0, camDist );
    float farFade = 1.0 - smoothstep( 44.0, 108.0, camDist );
    float alpha = radial * wisp * nearFade * farFade * uOpacity;
    if ( alpha <= 0.002 ) discard;
    gl_FragColor = vec4( uColor, alpha );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

/** Low road-hugging mist veil that thickens smoothly as Rowan's emotional decay climbs. */
const DecayMistLayer = memo(function DecayMistLayer() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const items = useMemo(() => {
    const rand = mulberry32(5521)
    const out: { x: number; y: number; z: number; rot: number; sx: number; sz: number }[] = []
    for (let i = 0; i < 24; i++) {
      const z = lerp(84, -96, i / 23) + (rand() - 0.5) * 6
      const x = roadCenterX(z) + (rand() - 0.5) * 16
      out.push({
        x,
        y: stormHeight(x, z) + 0.55 + rand() * 0.9,
        z,
        rot: rand() * Math.PI * 2,
        sx: 12 + rand() * 9,
        sz: 6 + rand() * 5,
      })
    }
    return out
  }, [])

  const geometry = useMemo(() => {
    const g = new THREE.PlaneGeometry(1, 1, 1, 1)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: DECAY_MIST_VERT,
        fragmentShader: DECAY_MIST_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: true,
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {
            uTime: windUniforms.uTime,
            uWind: windUniforms.uWind,
            uColor: { value: new THREE.Color('#3f5169') },
            uOpacity: { value: 0.14 },
          },
        ]),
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

  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    items.forEach((it, i) => {
      d.position.set(it.x, it.y, it.z)
      d.rotation.set(0, it.rot, 0)
      d.scale.set(it.sx, 1, it.sz)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
    })
    m.instanceMatrix.needsUpdate = true
    m.computeBoundingBox()
    m.computeBoundingSphere()
  }, [items])

  useFrame(() => {
    material.uniforms.uOpacity.value =
      (0.12 + runtime.stormDecay * 0.16) * (1 - clamp01(runtime.memoryFlashback * 0.85))
  })

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={geometry}
      material={material}
      castShadow={false}
      renderOrder={4}
    />
  )
})

const WHISPER_MILESTONES: Array<{ z: number; text: string; kind: 'love' | 'murmur' }> = [
  { z: 72, text: STORM_WHISPERS[0] ?? '…that is not what I meant…', kind: 'murmur' },
  { z: 52, text: STORM_WHISPERS[2] ?? '…how did we get so far apart…', kind: 'love' },
  { z: 22, text: STORM_WHISPERS[3] ?? '…keep walking… just keep walking…', kind: 'murmur' },
  { z: -20, text: STORM_WHISPERS[1] ?? '…is anyone out there…', kind: 'murmur' },
  { z: -56, text: STORM_WHISPERS[7] ?? '…Wren… exactly as you are…', kind: 'love' },
]

/**
 * Live emotional decay, exhaustion waves, headwind gust,
 * compass glitch, cut-off whisper, and distant lightning controller.
 */
function StormAtmosphereDriver({
  completedBeatsRef,
  overlookStageRef,
  lightningPulseRef,
  lightningLevelRef,
  wearinessSpikeRef,
}: {
  completedBeatsRef: React.MutableRefObject<number>
  overlookStageRef: React.MutableRefObject<'idle' | 'dialogue' | 'pullback'>
  lightningPulseRef: React.MutableRefObject<number>
  lightningLevelRef: React.MutableRefObject<number>
  wearinessSpikeRef: React.MutableRefObject<number>
}) {
  const flashLight = useRef<THREE.DirectionalLight>(null)
  const flashTarget = useRef<THREE.Object3D>(null)
  const firedWhispers = useRef<boolean[]>(WHISPER_MILESTONES.map(() => false))
  const heartbeatCooldown = useRef(0)
  const storm = useRef({
    nextFlash: 12.5,
    flashAge: 99,
    thunderDelay: -1,
    seq: 0,
  })

  useLayoutEffect(() => {
    if (!flashLight.current || !flashTarget.current) return
    flashLight.current.target = flashTarget.current
    flashTarget.current.updateMatrixWorld()
  }, [])

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const gs = useGame.getState()
    if (gs.phase === 'paused') return

    const pz = runtime.playerPos.z
    const roadProgress = clamp01((SPAWN_Z - pz) / (SPAWN_Z - OVERLOOK_Z))
    const beatFrac = clamp01(completedBeatsRef.current / 7)
    const overlookCalm = smoothstep((-87 - pz) / 8)

    // Progressive emotional decay (0 -> 1) driven by road distance + disconnection beats.
    let targetDecay = clamp01(Math.max(roadProgress * 0.86, roadProgress * 0.65 + beatFrac * 0.35))
    if (overlookStageRef.current !== 'idle') targetDecay = 1
    runtime.stormDecay = damp(runtime.stormDecay, targetDecay, 1.8, dt)

    // Weariness wave: peaks after Beat 2 & along Fernley straightaway.
    wearinessSpikeRef.current = Math.max(0, wearinessSpikeRef.current - dt * 0.085)
    const waveWeary = (Math.sin(t * 0.55) * 0.5 + 0.5) * 0.22 * smoothstep((34 - pz) / 70)
    const targetWeary = clamp01(Math.max(wearinessSpikeRef.current * 0.92, waveWeary + targetDecay * 0.18) * (1 - overlookCalm * 0.5))
    runtime.weariness = damp(runtime.weariness, gs.settings.reduceMotion ? 0 : targetWeary, 2.2, dt)

    heartbeatCooldown.current = Math.max(0, heartbeatCooldown.current - dt)
    if (runtime.weariness > 0.56 && heartbeatCooldown.current <= 0 && !gs.dialogue && gs.phase === 'playing') {
      heartbeatCooldown.current = 1.45
      audio.cue('heartbeat')
    }

    // Periodic headwind gusts pushing against Rowan's pace, easing to quiet drizzle at the overlook.
    const gustSwell = Math.pow(0.5 + 0.5 * Math.sin(t * 0.44 + Math.sin(t * 0.17) * 1.3), 2.4)
    const gustWave = Math.max(0, Math.sin(t * 0.21 + 0.8))
    const rawWind = clamp01((0.16 + gustSwell * 0.56 + gustWave * 0.28) * (1 - overlookCalm * 0.88))
    runtime.headwind = damp(runtime.headwind, gs.settings.reduceMotion ? rawWind * 0.4 : rawWind, 2.2, dt)

    // Periodic distant lightning flashes (11-18s cadence), plus authored Beat 3 creek-bridge crack.
    const s = storm.current
    s.nextFlash -= dt
    s.flashAge += dt

    if (lightningPulseRef.current > 0) {
      lightningPulseRef.current = 0
      s.seq += 1
      s.flashAge = 0
      s.nextFlash = 13 + ((s.seq * 3.7) % 5)
      s.thunderDelay = 0.28
    } else if (s.nextFlash <= 0) {
      s.seq += 1
      s.flashAge = 0
      // Calmer sky once standing at the Rainy Overlook.
      const baseGap = overlookCalm > 0.6 ? 19 : 11
      s.nextFlash = baseGap + ((s.seq * 4.9) % 7)
      s.thunderDelay = 1.15 + ((s.seq * 1.3) % 1.4)
    }

    if (s.thunderDelay > 0) {
      s.thunderDelay -= dt
      if (s.thunderDelay <= 0) {
        audio.distantThunder(overlookCalm > 0.6 ? 0.78 : 0.46 + (s.seq % 3) * 0.1)
      }
    }

    const pulseA = Math.max(0, 1 - Math.abs(s.flashAge - 0.08) / 0.09)
    const pulseB = Math.max(0, 1 - Math.abs(s.flashAge - 0.26) / 0.13) * 0.65
    const flash = Math.max(pulseA, pulseB)
    lightningLevelRef.current = flash

    if (flashLight.current) {
      const cap = gs.settings.reduceMotion ? 0.8 : 2.15
      flashLight.current.intensity = flash * cap * (1 - overlookCalm * 0.55)
      flashLight.current.position.set(runtime.playerPos.x - 18, runtime.playerPos.y + 34, runtime.playerPos.z - 22)
    }
    if (flashTarget.current) {
      flashTarget.current.position.set(runtime.playerPos.x, runtime.playerPos.y, runtime.playerPos.z)
      flashTarget.current.updateMatrixWorld()
    }

    // Fractured compass interference rises down Elmsworth + spikes subtly on lightning/gusts.
    const glitchBase = smoothstep((72 - pz) / 145) * 0.94
    const targetGlitch = clamp01(glitchBase + flash * 0.22 + runtime.headwind * 0.08)
    runtime.compassGlitch = damp(runtime.compassGlitch, targetGlitch, 2.5, dt)

    // Cut-off rain whispers at spaced road milestones.
    if (gs.phase === 'playing' && !gs.dialogue && !gs.cinematic && !gs.endingActive) {
      for (let i = 0; i < WHISPER_MILESTONES.length; i++) {
        if (firedWhispers.current[i]) continue
        const m = WHISPER_MILESTONES[i]
        if (pz <= m.z) {
          firedWhispers.current[i] = true
          gs.showWhisper(m.text, m.kind)
          break
        }
      }
    }
  })

  return (
    <group>
      <object3D ref={flashTarget} position={[0, 0, 0]} />
      <directionalLight ref={flashLight} color="#bdd8ff" intensity={0} position={[-18, 34, -22]} />
    </group>
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * Dying Roadside Streetlamps — warm amber-peach from afar, sputter cold nearby
 * ──────────────────────────────────────────────────────────────────────────── */

const DYING_CONE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vNormalW = normalize( mat3( modelMatrix ) * normal );
    vViewDir = normalize( cameraPosition - world.xyz );
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const DYING_CONE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  void main() {
    float ndotv = abs( dot( normalize( vNormalW ), normalize( vViewDir ) ) );
    float edge = pow( clamp( ndotv, 0.0, 1.0 ), 1.75 );
    float vert = pow( clamp( vUv.y, 0.0, 1.0 ), 1.3 )
      * smoothstep( 0.0, 0.24, vUv.y )
      * ( 1.0 - smoothstep( 0.92, 1.0, vUv.y ) );
    float alpha = edge * vert * uOpacity;
    if ( alpha <= 0.002 ) discard;
    gl_FragColor = vec4( uColor, alpha );
  }
`

let _dyingConeGeo: THREE.CylinderGeometry | null = null
function dyingConeGeo() {
  if (!_dyingConeGeo) {
    _dyingConeGeo = new THREE.CylinderGeometry(0.22, 2.3, 1, 14, 1, true)
  }
  return _dyingConeGeo
}

const WARM_LAMP_COL = new THREE.Color('#e8a872')
const COLD_LAMP_COL = new THREE.Color('#3e556e')

const DyingStreetlamp = memo(function DyingStreetlamp({
  position,
  rotation = 0,
  height = 6.6,
  dieRadius = 11.2,
  emitLight = false,
  intensity = 22,
}: {
  position: [number, number, number]
  rotation?: number
  height?: number
  dieRadius?: number
  emitLight?: boolean
  intensity?: number
}) {
  const lightRef = useRef<THREE.PointLight>(null)
  const haloRef = useRef<THREE.Mesh>(null)
  const stateRef = useRef<{ phase: 'warm' | 'dying' | 'dead'; timer: number; warmth: number }>({
    phase: 'warm',
    timer: 0,
    warmth: 1,
  })

  const poleMat = useMemo(
    () => storybook({ color: '#333a44', roughness: 0.45, metalness: 0.48, rim: 0.48, rimColor: '#9ab4d2' }),
    [],
  )
  const bulbMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: WARM_LAMP_COL.clone(),
        transparent: true,
        opacity: 0.96,
        toneMapped: false,
      }),
    [],
  )
  const puddleTex = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 96
    const ctx = c.getContext('2d')!
    const g = ctx.createRadialGradient(48, 48, 2, 48, 48, 46)
    g.addColorStop(0, 'rgba(255,255,255,0.95)')
    g.addColorStop(0.42, 'rgba(255,255,255,0.42)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 96, 96)
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    return tex
  }, [])
  const puddleGlowMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: puddleTex,
        color: WARM_LAMP_COL.clone(),
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
      }),
    [puddleTex],
  )
  const coneMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: DYING_CONE_VERT,
        fragmentShader: DYING_CONE_FRAG,
        uniforms: {
          uColor: { value: WARM_LAMP_COL.clone() },
          uOpacity: { value: 0.14 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  )

  useLayoutEffect(
    () => () => {
      puddleTex.dispose()
      bulbMat.dispose()
      puddleGlowMat.dispose()
      coneMat.dispose()
    },
    [puddleTex, bulbMat, puddleGlowMat, coneMat],
  )

  useColliders(
    () => [{ kind: 'circle', x: position[0], z: position[2], r: 0.22 }],
    [position[0], position[2]],
  )

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const st = stateRef.current

    if (st.phase === 'warm') {
      const dist = Math.hypot(runtime.playerPos.x - position[0], runtime.playerPos.z - position[2])
      if (dist <= dieRadius) {
        st.phase = 'dying'
        st.timer = 0
      }
    }

    let brightness = 1
    let targetWarmth = 1

    if (st.phase === 'warm') {
      brightness = 0.93 + Math.sin(t * 1.9 + position[2] * 0.4) * 0.07
      targetWarmth = 1
    } else if (st.phase === 'dying') {
      st.timer += dt
      // Two distinct ballast flickers before sputtering down to cold slate-blue.
      if (st.timer < 0.14) brightness = 0.22
      else if (st.timer < 0.30) brightness = 1.05
      else if (st.timer < 0.46) brightness = 0.16
      else if (st.timer < 0.62) brightness = 0.72
      else if (st.timer < 0.92) brightness = lerp(0.55, 0.22, (st.timer - 0.62) / 0.3)
      else {
        st.phase = 'dead'
        brightness = 0.24
      }
      targetWarmth = clamp01(1 - st.timer / 0.85)
    } else {
      targetWarmth = 0
      brightness = 0.24 + Math.sin(t * 2.4 + position[0]) * 0.03
    }

    st.warmth = damp(st.warmth, targetWarmth, 7.5, dt)

    bulbMat.color.copy(COLD_LAMP_COL).lerp(WARM_LAMP_COL, st.warmth)
    bulbMat.opacity = 0.34 + brightness * 0.66
    puddleGlowMat.color.copy(bulbMat.color)
    puddleGlowMat.opacity = (0.04 + st.warmth * 0.18) * brightness
    ;(coneMat.uniforms.uColor.value as THREE.Color).copy(bulbMat.color)
    coneMat.uniforms.uOpacity.value = (0.045 + st.warmth * 0.115) * brightness

    if (haloRef.current) {
      const s = (0.48 + st.warmth * 0.65) * (0.7 + brightness * 0.35)
      haloRef.current.scale.set(s, s, s)
    }
    if (lightRef.current) {
      lightRef.current.color.copy(bulbMat.color)
      lightRef.current.intensity = intensity * (0.14 + st.warmth * 0.86) * brightness
    }
  })

  const coneH = Math.max(2.6, height - 0.55)
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh
        geometry={geo.cylinder(8)}
        material={poleMat}
        position={[0, height / 2, 0]}
        scale={[0.15, height, 0.15]}
        castShadow
      />
      <mesh
        geometry={geo.cylinder(7)}
        material={poleMat}
        position={[0.55, height - 0.12, 0]}
        rotation={[0, 0, Math.PI / 2]}
        scale={[0.09, 1.18, 0.09]}
      />
      <mesh
        geometry={geo.softBox(0.1)}
        material={poleMat}
        position={[1.08, height - 0.24, 0]}
        scale={[0.68, 0.18, 0.38]}
      />
      <mesh
        geometry={geo.softBox(0.06)}
        material={bulbMat}
        position={[1.08, height - 0.35, 0]}
        scale={[0.56, 0.09, 0.3]}
      />
      {/* Soft luminous bulb mist halo */}
      <mesh
        ref={haloRef}
        geometry={geo.sphere(10)}
        material={puddleGlowMat}
        position={[1.08, height - 0.38, 0]}
        renderOrder={10}
      />
      {/* Volumetric rain-mist cone */}
      <mesh
        geometry={dyingConeGeo()}
        material={coneMat}
        position={[1.08, height - 0.36 - coneH / 2, 0]}
        scale={[1, coneH, 1]}
        renderOrder={9}
      />
      {/* Wet asphalt reflection pool right underneath the luminaire */}
      <mesh
        geometry={geo.plane()}
        material={puddleGlowMat}
        position={[1.08, 0.055, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[3.8, 3.8, 1]}
        renderOrder={5}
      />
      {emitLight ? (
        <pointLight
          ref={lightRef}
          color="#e8a872"
          intensity={intensity}
          distance={20}
          decay={2}
          position={[1.08, height - 0.48, 0]}
        />
      ) : null}
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Wet Road Details — puddles, faded centerlines, curbs, wet fallen leaves
 * ──────────────────────────────────────────────────────────────────────────── */

function buildStormRoadRibbon(
  paths: [number, number][][],
  halfWidth: number,
  yOffset: number,
  sampleStep = 1.6,
): THREE.BufferGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  let vBase = 0

  for (const poly of paths) {
    if (poly.length < 2) continue
    const dense: [number, number][] = []
    for (let i = 0; i < poly.length - 1; i++) {
      const [ax, az] = poly[i]
      const [bx, bz] = poly[i + 1]
      const segLen = Math.hypot(bx - ax, bz - az)
      const steps = Math.max(1, Math.round(segLen / sampleStep))
      for (let s = 0; s < steps; s++) {
        const f = s / steps
        dense.push([ax + (bx - ax) * f, az + (bz - az) * f])
      }
    }
    dense.push(poly[poly.length - 1])

    for (let i = 0; i < dense.length; i++) {
      const prev = dense[Math.max(0, i - 1)]
      const next = dense[Math.min(dense.length - 1, i + 1)]
      let tx = next[0] - prev[0]
      let tz = next[1] - prev[1]
      const len = Math.hypot(tx, tz) || 1
      tx /= len
      tz /= len
      const nx = -tz
      const nz = tx

      const [cx, cz] = dense[i]
      const lx = cx - nx * halfWidth
      const lz = cz - nz * halfWidth
      const rx = cx + nx * halfWidth
      const rz = cz + nz * halfWidth
      positions.push(lx, stormHeight(lx, lz) + yOffset, lz, rx, stormHeight(rx, rz) + yOffset, rz)
      normals.push(0, 1, 0, 0, 1, 0)
    }

    for (let i = 0; i < dense.length - 1; i++) {
      const a = vBase + i * 2
      const b = vBase + i * 2 + 1
      const c = vBase + (i + 1) * 2
      const d = vBase + (i + 1) * 2 + 1
      indices.push(a, c, b, b, c, d)
    }
    vBase += dense.length * 2
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}

const WetRoadSurface = memo(function WetRoadSurface() {
  const puddleRef = useRef<THREE.InstancedMesh>(null)
  const stripeRef = useRef<THREE.InstancedMesh>(null)
  const curbRef = useRef<THREE.InstancedMesh>(null)
  const leafRef = useRef<THREE.InstancedMesh>(null)

  const { subAsphaltGeo, subSidewalkGeo, drivewayGeo } = useMemo(() => {
    const streetLoops = [WEST_CULDESAC_PATH, EAST_SIDE_SOUTH_RIBBON, EAST_SIDE_NORTH_RIBBON]
    return {
      subAsphaltGeo: buildStormRoadRibbon(streetLoops, 3.2, 0.036, 1.5),
      subSidewalkGeo: buildStormRoadRibbon(streetLoops, 4.95, 0.022, 1.5),
      drivewayGeo: buildStormRoadRibbon(DRIVEWAY_PATHS, 1.85, 0.03, 1.4),
    }
  }, [])

  const subAsphaltMat = useMemo(() => {
    const m = storybook({
      color: '#1b222c',
      roughness: 0.34,
      metalness: 0.16,
      rim: 0.38,
      rimColor: '#7b98ba',
    })
    const cloned = m.clone()
    cloned.onBeforeCompile = m.onBeforeCompile
    cloned.customProgramCacheKey = m.customProgramCacheKey
    cloned.polygonOffset = true
    cloned.polygonOffsetFactor = -1
    cloned.polygonOffsetUnits = -1
    return cloned
  }, [])

  const subSidewalkMat = useMemo(() => {
    const m = storybook({
      color: '#343e4b',
      roughness: 0.62,
      metalness: 0.08,
      rim: 0.28,
      rimColor: '#8ba4c4',
    })
    const cloned = m.clone()
    cloned.onBeforeCompile = m.onBeforeCompile
    cloned.customProgramCacheKey = m.customProgramCacheKey
    cloned.polygonOffset = true
    cloned.polygonOffsetFactor = -1
    cloned.polygonOffsetUnits = -1
    return cloned
  }, [])

  const puddleMat = useMemo(
    () =>
      storybook({
        color: '#172332',
        roughness: 0.08,
        metalness: 0.44,
        rim: 0.85,
        rimColor: '#98bce0',
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
      }),
    [],
  )
  const stripeMat = useMemo(() => {
    const m = glow('#8f7848', 0.34, false).clone()
    m.polygonOffset = true
    m.polygonOffsetFactor = -2
    m.polygonOffsetUnits = -2
    return m
  }, [])
  const curbMat = useMemo(
    () => storybook({ color: '#424c59', roughness: 0.72, metalness: 0.08, rim: 0.34, rimColor: '#8ba4c4' }),
    [],
  )
  const leafMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.42,
        metalness: 0.06,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    [],
  )

  useLayoutEffect(
    () => () => {
      subAsphaltGeo.dispose()
      subSidewalkGeo.dispose()
      drivewayGeo.dispose()
      subAsphaltMat.dispose()
      subSidewalkMat.dispose()
      stripeMat.dispose()
      leafMat.dispose()
    },
    [subAsphaltGeo, subSidewalkGeo, drivewayGeo, subAsphaltMat, subSidewalkMat, stripeMat, leafMat],
  )

  const { puddles, stripes, curbs, wetLeaves } = useMemo(() => {
    const rand = mulberry32(8211)
    const puddles: { x: number; y: number; z: number; sx: number; sz: number; rot: number }[] = []
    const stripes: { x: number; y: number; z: number; rot: number }[] = []
    const curbs: { x: number; y: number; z: number; rot: number }[] = []
    const wetLeaves: { x: number; y: number; z: number; rot: number; sc: number; col: string }[] = []

    const leafColors = ['#5c321f', '#6b4523', '#492d20', '#774325', '#3c2a21']

    for (let z = 90; z >= -88; z -= 3.6) {
      if (z < -0.2 && z > -16.2) continue // creek ravine gap
      const cx = roadCenterX(z)
      const ang = roadTangentAngle(z)

      // Faded double-yellow dashes along the wet asphalt center.
      if (Math.round(z) % 2 === 0) {
        stripes.push({ x: cx - 0.14, y: stormHeight(cx - 0.14, z) + 0.035, z, rot: ang })
        stripes.push({ x: cx + 0.14, y: stormHeight(cx + 0.14, z) + 0.035, z, rot: ang })
      }

      // Wet concrete curbs flanking the asphalt (leave junction throats open!).
      for (const side of [-1, 1] as const) {
        const kx = cx + side * 3.55
        if (side === -1 && z <= -35 && z >= -42) continue // west park turnoff
        if (side === -1 && z >= 51.5 && z <= 60.5) continue // west cul-de-sac entrance
        if (side === 1 && z >= 19.5 && z <= 28.5) continue // east side-street entrance
        if (side === 1 && z <= -29.0 && z >= -38.0) continue // east alley junction
        curbs.push({ x: kx, y: stormHeight(kx, z) + 0.04, z, rot: ang })
      }

      // Specular dark puddle strips catching lamp & lightning glints.
      if (rand() > 0.25) {
        const px = cx + (rand() - 0.5) * 5.2
        puddles.push({
          x: px,
          y: stormHeight(px, z) + 0.052,
          z: z + (rand() - 0.5) * 1.6,
          sx: 1.4 + rand() * 2.1,
          sz: 2.6 + rand() * 3.8,
          rot: roadPlaneHeading(z) + (rand() - 0.5) * 0.25,
        })
      }
    }

    // Add wet puddles & gutters across West Cul-de-Sac and East Side-Street & Alley.
    for (const poly of [WEST_CULDESAC_PATH, EAST_SIDE_SOUTH_RIBBON, EAST_SIDE_NORTH_RIBBON]) {
      for (let i = 0; i < poly.length - 1; i++) {
        const [ax, az] = poly[i]
        const [bx, bz] = poly[i + 1]
        const len = Math.hypot(bx - ax, bz - az)
        const steps = Math.max(1, Math.floor(len / 5.5))
        const heading = Math.atan2(bx - ax, bz - az)
        for (let s = 0; s < steps; s++) {
          const f = (s + 0.5) / steps
          const px = lerp(ax, bx, f) + (rand() - 0.5) * 3.4
          const pz = lerp(az, bz, f) + (rand() - 0.5) * 3.4
          puddles.push({
            x: px,
            y: stormHeight(px, pz) + 0.058,
            z: pz,
            sx: 1.3 + rand() * 1.8,
            sz: 2.0 + rand() * 2.6,
            rot: heading + (rand() - 0.5) * 0.35,
          })
          if (rand() > 0.35) {
            const lx = px + (rand() - 0.5) * 2.8
            const lz = pz + (rand() - 0.5) * 2.8
            wetLeaves.push({
              x: lx,
              y: stormHeight(lx, lz) + 0.06,
              z: lz,
              rot: rand() * Math.PI * 2,
              sc: 0.13 + rand() * 0.14,
              col: leafColors[Math.floor(rand() * leafColors.length)],
            })
          }
        }
      }
    }

    // Wet fallen autumn leaves plastered along road gutters & sidewalks.
    for (let i = 0; i < 180; i++) {
      const z = 90 - rand() * 178
      if (z < 0 && z > -16.5) continue
      const cx = roadCenterX(z)
      const side = rand() > 0.5 ? 1 : -1
      const offset = side * (2.6 + rand() * 3.0)
      const lx = cx + offset
      wetLeaves.push({
        x: lx,
        y: stormHeight(lx, z) + 0.045,
        z,
        rot: rand() * Math.PI * 2,
        sc: 0.12 + rand() * 0.14,
        col: leafColors[Math.floor(rand() * leafColors.length)],
      })
    }

    return { puddles, stripes, curbs, wetLeaves }
  }, [])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    if (puddleRef.current) {
      puddles.forEach((p, i) => {
        d.position.set(p.x, p.y, p.z)
        d.rotation.set(-Math.PI / 2, 0, p.rot)
        d.scale.set(p.sx, p.sz, 1)
        d.updateMatrix()
        puddleRef.current!.setMatrixAt(i, d.matrix)
      })
      puddleRef.current.instanceMatrix.needsUpdate = true
      puddleRef.current.computeBoundingSphere()
    }
    if (stripeRef.current) {
      stripes.forEach((s, i) => {
        d.position.set(s.x, s.y, s.z)
        d.rotation.set(0, s.rot, 0)
        d.scale.set(0.085, 0.012, 2.2)
        d.updateMatrix()
        stripeRef.current!.setMatrixAt(i, d.matrix)
      })
      stripeRef.current.instanceMatrix.needsUpdate = true
      stripeRef.current.computeBoundingSphere()
    }
    if (curbRef.current) {
      curbs.forEach((c, i) => {
        d.position.set(c.x, c.y, c.z)
        d.rotation.set(0, c.rot, 0)
        d.scale.set(0.24, 0.16, 3.65)
        d.updateMatrix()
        curbRef.current!.setMatrixAt(i, d.matrix)
      })
      curbRef.current.instanceMatrix.needsUpdate = true
      curbRef.current.computeBoundingSphere()
    }
    if (leafRef.current) {
      const col = new THREE.Color()
      wetLeaves.forEach((l, i) => {
        d.position.set(l.x, l.y, l.z)
        d.rotation.set(-Math.PI / 2, 0, l.rot)
        d.scale.set(l.sc * 1.3, l.sc, 1)
        d.updateMatrix()
        leafRef.current!.setMatrixAt(i, d.matrix)
        col.set(l.col)
        leafRef.current!.setColorAt(i, col)
      })
      leafRef.current.instanceMatrix.needsUpdate = true
      if (leafRef.current.instanceColor) leafRef.current.instanceColor.needsUpdate = true
      leafRef.current.computeBoundingSphere()
    }
  }, [puddles, stripes, curbs, wetLeaves])

  return (
    <group>
      <mesh geometry={subSidewalkGeo} material={subSidewalkMat} receiveShadow />
      <mesh geometry={subAsphaltGeo} material={subAsphaltMat} receiveShadow />
      <mesh geometry={drivewayGeo} material={subSidewalkMat} receiveShadow />
      <instancedMesh
        ref={puddleRef}
        args={[undefined, undefined, puddles.length]}
        geometry={geo.plane()}
        material={puddleMat}
        castShadow={false}
        receiveShadow
        renderOrder={2}
      />
      <instancedMesh
        ref={stripeRef}
        args={[undefined, undefined, stripes.length]}
        geometry={geo.box()}
        material={stripeMat}
        castShadow={false}
        renderOrder={3}
      />
      <instancedMesh
        ref={curbRef}
        args={[undefined, undefined, curbs.length]}
        geometry={geo.box()}
        material={curbMat}
        castShadow={false}
        receiveShadow
      />
      <instancedMesh
        ref={leafRef}
        args={[undefined, undefined, wetLeaves.length]}
        geometry={geo.plane()}
        material={leafMat}
        castShadow={false}
        receiveShadow
        renderOrder={3}
      />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Beat 1 — Wet Green ELMSWORTH Municipal Street Sign & Splitting Footprints
 * ──────────────────────────────────────────────────────────────────────────── */

function createStreetBladeTexture(label: string, fontPx = 62) {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 128
  const ctx = c.getContext('2d')!
  // Weathered municipal reflective highway green.
  ctx.fillStyle = '#154e33'
  ctx.fillRect(0, 0, c.width, c.height)

  // Subtle wet rain-streak weathering across the enamel.
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(10, 24, 18, 0.16)' : 'rgba(195, 224, 210, 0.06)'
    ctx.fillRect((i * 23) % c.width, 0, 3 + (i % 5), c.height)
  }

  // White reflective inset border.
  ctx.strokeStyle = 'rgba(232, 240, 234, 0.85)'
  ctx.lineWidth = 6
  ctx.strokeRect(10, 10, c.width - 20, c.height - 20)

  // Crisp highway lettering.
  ctx.fillStyle = '#ebf3ee'
  ctx.font = `700 ${fontPx}px ui-sans-serif, -apple-system, BlinkMacSystemFont, Helvetica, Arial, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, c.width / 2, c.height / 2 + 2)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** Weathered dark brick & green monument sign greeting Rowan at the Harbor Park entrance. */
const HarborParkEntrySign = memo(function HarborParkEntrySign({
  position,
}: {
  position: [number, number, number]
}) {
  const tex = useMemo(() => createStreetBladeTexture('HARBOR PARK', 54), [])
  const mats = useMemo(
    () => ({
      brick: storybook({ color: '#2b2422', roughness: 0.9, rim: 0.24, rimColor: '#8ba4c4' }),
      cap: storybook({ color: '#3b424c', roughness: 0.72, rim: 0.34, rimColor: '#9eb6d4' }),
      face: new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.42,
        metalness: 0.1,
        emissive: new THREE.Color('#275840'),
        emissiveMap: tex,
        emissiveIntensity: 0.2,
      }),
    }),
    [tex],
  )
  useLayoutEffect(
    () => () => {
      tex.dispose()
      mats.face.dispose()
    },
    [tex, mats.face],
  )
  useColliders(
    () => [{ kind: 'box', x: position[0], z: position[2], hw: 1.5, hd: 0.42, rot: 0.24 }],
    [position[0], position[2]],
  )

  return (
    <group position={position} rotation={[0, 0.24, 0]}>
      <mesh geometry={geo.softBox(0.05)} material={mats.brick} position={[0, 0.46, 0]} scale={[2.9, 0.92, 0.64]} castShadow receiveShadow />
      <mesh geometry={geo.softBox(0.04)} material={mats.cap} position={[0, 0.98, 0]} scale={[3.06, 0.14, 0.74]} />
      <mesh geometry={geo.softBox(0.04)} material={mats.brick} position={[0, 1.48, 0]} scale={[2.65, 0.88, 0.26]} castShadow />
      <mesh geometry={geo.plane()} material={mats.face} position={[0, 1.48, 0.14]} scale={[2.45, 0.68, 1]} />
      <mesh geometry={geo.plane()} material={mats.face} position={[0, 1.48, -0.14]} rotation={[0, Math.PI, 0]} scale={[2.45, 0.68, 1]} />
    </group>
  )
})

const HarborParkStreetSign = memo(function HarborParkStreetSign({
  position,
}: {
  position: [number, number, number]
}) {
  const bladesRef = useRef<THREE.Group>(null)
  const pendulum = useMemo(() => new Pendulum2D(34, 2.2, 0.22), [])

  const textures = useMemo(
    () => ({
      main: createStreetBladeTexture('HARBOR LN', 60),
      cross: createStreetBladeTexture('MILL DR', 58),
    }),
    [],
  )

  const mats = useMemo(
    () => ({
      pole: storybook({ color: '#6b747e', roughness: 0.36, metalness: 0.62, rim: 0.45, rimColor: '#bdd0e6' }),
      bladeEdge: storybook({ color: '#113c28', roughness: 0.48, metalness: 0.35, rim: 0.3 }),
      elmsworthFace: new THREE.MeshStandardMaterial({
        map: textures.main,
        roughness: 0.36,
        metalness: 0.14,
        emissive: new THREE.Color('#2c6b4d'),
        emissiveMap: textures.main,
        emissiveIntensity: 0.24,
      }),
      crossFace: new THREE.MeshStandardMaterial({
        map: textures.cross,
        roughness: 0.4,
        metalness: 0.12,
        emissive: new THREE.Color('#265a41'),
        emissiveMap: textures.cross,
        emissiveIntensity: 0.16,
      }),
    }),
    [textures],
  )

  useLayoutEffect(
    () => () => {
      textures.main.dispose()
      textures.cross.dispose()
      mats.elmsworthFace.dispose()
      mats.crossFace.dispose()
    },
    [textures, mats],
  )

  useColliders(
    () => [{ kind: 'circle', x: position[0], z: position[2], r: 0.22 }],
    [position[0], position[2]],
  )

  useFrame((state, rawDt) => {
    const blades = bladesRef.current
    if (!blades || useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const wind = runtime.headwind
    const gustX = (Math.sin(t * 2.8) * 0.7 + Math.sin(t * 6.4) * 0.45) * (0.4 + wind * 2.8)
    const gustZ = (Math.cos(t * 2.1 + 1.1) * 0.8 + 0.35) * (0.35 + wind * 2.4)
    const sw = pendulum.step(dt, gustX, gustZ)
    blades.rotation.z = sw.thetaX * 0.38
    blades.rotation.x = sw.thetaZ * 0.45
  })

  return (
    <group position={position}>
      {/* Concrete collar + galvanized steel signpost */}
      <mesh geometry={geo.cylinder(8)} material={mats.pole} position={[0, 0.12, 0]} scale={[0.26, 0.24, 0.26]} />
      <mesh geometry={geo.cylinder(8)} material={mats.pole} position={[0, 1.65, 0]} scale={[0.09, 3.3, 0.09]} castShadow />
      {/* Swinging bracket holding both wind-buffeted wet enamel blades */}
      <group ref={bladesRef} position={[0, 3.08, 0]}>
        {/* Main green HARBOR LN street blade facing the approaching road */}
        <group rotation={[0, 0.26, 0]}>
          <mesh geometry={geo.box()} material={mats.bladeEdge} scale={[1.56, 0.36, 0.045]} castShadow />
          <mesh geometry={geo.plane()} material={mats.elmsworthFace} position={[0, 0, 0.025]} scale={[1.54, 0.34, 1]} />
          <mesh
            geometry={geo.plane()}
            material={mats.elmsworthFace}
            position={[0, 0, -0.025]}
            rotation={[0, Math.PI, 0]}
            scale={[1.54, 0.34, 1]}
          />
        </group>
        {/* Cross-street MILL DR blade stacked above at 90 degrees */}
        <group position={[0, 0.36, 0]} rotation={[0, 0.26 + Math.PI / 2, 0]}>
          <mesh geometry={geo.box()} material={mats.bladeEdge} scale={[1.38, 0.3, 0.04]} castShadow />
          <mesh geometry={geo.plane()} material={mats.crossFace} position={[0, 0, 0.022]} scale={[1.36, 0.28, 1]} />
          <mesh
            geometry={geo.plane()}
            material={mats.crossFace}
            position={[0, 0, -0.022]}
            rotation={[0, Math.PI, 0]}
            scale={[1.36, 0.28, 1]}
          />
        </group>
      </group>
    </group>
  )
})

function createFootprintTexture() {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 256
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, c.width, c.height)

  // Soft outer damp glow + crisp low-top sneaker sole + heel silhouette.
  ctx.shadowColor = 'rgba(255, 255, 255, 0.72)'
  ctx.shadowBlur = 16
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)'

  // Forefoot sole
  ctx.beginPath()
  ctx.ellipse(64, 88, 34, 58, 0, 0, Math.PI * 2)
  ctx.fill()

  // Heel
  ctx.beginPath()
  ctx.ellipse(64, 188, 25, 34, 0, 0, Math.PI * 2)
  ctx.fill()

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/**
 * Two parallel rows of softly glowing wet footprints along the Elmsworth sidewalk:
 * after ~14m, Wren's warm right-hand pair curves off into the fog and fades out,
 * leaving only Rowan's cold wet steps walking alone.
 */
const SplittingFootprints = memo(function SplittingFootprints() {
  const rowanRef = useRef<THREE.InstancedMesh>(null)
  const mariRef = useRef<THREE.InstancedMesh>(null)

  const tex = useMemo(() => createFootprintTexture(), [])
  const rowanMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color('#8fb2d6'),
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
      }),
    [tex],
  )
  const mariMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color('#f2a77c'),
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
      }),
    [tex],
  )

  useLayoutEffect(
    () => () => {
      tex.dispose()
      rowanMat.dispose()
      mariMat.dispose()
    },
    [tex, rowanMat, mariMat],
  )

  const { rowanSteps, mariSteps } = useMemo(() => {
    const rowanSteps: { x: number; y: number; z: number; rot: number; sc: number }[] = []
    const mariSteps: { x: number; y: number; z: number; rot: number; sc: number }[] = []

    // 20 steps for Rowan continuing straight along the East Side-Street sidewalk toward the cold bus shelter.
    for (let i = 0; i < 20; i++) {
      const x = 4.6 + i * 0.72
      const side = i % 2 === 0 ? -0.14 : 0.14
      const z = 20.6 + side
      rowanSteps.push({
        x,
        y: stormHeight(x, z) + 0.056,
        z,
        rot: -Math.PI / 2,
        sc: 0.34,
      })
    }

    // 14 steps for Wren walking beside Rowan toward the bus shelter, then curving south into the dark lawn.
    for (let i = 0; i < 14; i++) {
      const x = 4.8 + i * 0.7
      const split = smoothstep((i - 6) / 6)
      const driftOut = split * split * 3.4
      const side = i % 2 === 0 ? -0.12 : 0.12
      const z = 19.7 - driftOut + side
      const fadeScale = 0.31 * (1 - split * 0.72)
      mariSteps.push({
        x,
        y: stormHeight(x, z) + 0.058,
        z,
        rot: -Math.PI / 2 - split * 0.75,
        sc: fadeScale,
      })
    }
    return { rowanSteps, mariSteps }
  }, [])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    if (rowanRef.current) {
      rowanSteps.forEach((s, i) => {
        d.position.set(s.x, s.y, s.z)
        d.rotation.set(-Math.PI / 2, 0, s.rot)
        d.scale.set(s.sc * 0.52, s.sc, 1)
        d.updateMatrix()
        rowanRef.current!.setMatrixAt(i, d.matrix)
      })
      rowanRef.current.instanceMatrix.needsUpdate = true
      rowanRef.current.computeBoundingSphere()
    }
    if (mariRef.current) {
      mariSteps.forEach((s, i) => {
        d.position.set(s.x, s.y, s.z)
        d.rotation.set(-Math.PI / 2, 0, s.rot)
        d.scale.set(s.sc * 0.5, s.sc, 1)
        d.updateMatrix()
        mariRef.current!.setMatrixAt(i, d.matrix)
      })
      mariRef.current.instanceMatrix.needsUpdate = true
      mariRef.current.computeBoundingSphere()
    }
  }, [rowanSteps, mariSteps])

  useFrame((state) => {
    const pulse = 0.84 + Math.sin(state.clock.elapsedTime * 1.6) * 0.16
    mariMat.opacity = 0.46 * pulse * (1 - runtime.stormDecay * 0.35)
  })

  return (
    <group>
      <instancedMesh
        ref={rowanRef}
        args={[undefined, undefined, rowanSteps.length]}
        geometry={geo.plane()}
        material={rowanMat}
        castShadow={false}
        renderOrder={5}
      />
      <instancedMesh
        ref={mariRef}
        args={[undefined, undefined, mariSteps.length]}
        geometry={geo.plane()}
        material={mariMat}
        castShadow={false}
        renderOrder={5}
      />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Beat 3 — Washed-Out Creek Footbridge & Safe Side-Boardwalk Detour
 * ──────────────────────────────────────────────────────────────────────────── */

const WashedOutCreekCrossing = memo(function WashedOutCreekCrossing({
  bridgeWitnessed,
}: {
  bridgeWitnessed: boolean
}) {
  const boardwalkRef = useRef<THREE.InstancedMesh>(null)
  const eastCulvertRef = useRef<THREE.InstancedMesh>(null)
  const brokenPlankRef = useRef<THREE.InstancedMesh>(null)

  const mats = useMemo(
    () => ({
      wetWood: storybook({ color: '#39322e', roughness: 0.62, metalness: 0.08, rim: 0.38, rimColor: '#8ba4c4' }),
      darkTimber: storybook({ color: '#272322', roughness: 0.74, rim: 0.28, rimColor: '#768ea8' }),
      culvertDeck: storybook({ color: '#232933', roughness: 0.52, metalness: 0.14, rim: 0.35, rimColor: '#8ba4c4' }),
      steel: storybook({ color: '#47515c', roughness: 0.45, metalness: 0.5, rim: 0.4 }),
      reflector: glow('#8bc0e8', 0.85),
    }),
    [],
  )

  const bwPlanks = 28
  const ecPlanks = 18
  const brokenPieces = useMemo(
    () => [
      // Intact south approach planks (z = -1.3 -> -5.2)
      ...Array.from({ length: 9 }, (_, i) => ({
        x: -0.2,
        y: 0.04 + Math.sin(((i + 0.5) / 9) * Math.PI) * 0.05,
        z: -1.4 - i * 0.46,
        rx: 0,
        ry: 0,
        rz: 0,
        sx: 3.3,
        sz: 0.38,
      })),
      // Splintered hanging planks plunging into the storm creek
      { x: -0.9, y: -0.32, z: -6.0, rx: 0.52, ry: 0.12, rz: -0.18, sx: 1.5, sz: 0.42 },
      { x: 0.6, y: -0.56, z: -6.5, rx: 0.72, ry: -0.18, rz: 0.24, sx: 1.4, sz: 0.38 },
      { x: -0.3, y: -1.15, z: -8.3, rx: 0.22, ry: 0.64, rz: 0.14, sx: 2.1, sz: 0.36 },
      { x: 0.4, y: -0.62, z: -10.4, rx: -0.62, ry: 0.15, rz: -0.2, sx: 1.6, sz: 0.4 },
      // Broken north abutment stub (z = -11.4 -> -14.2)
      ...Array.from({ length: 6 }, (_, i) => ({
        x: -0.25,
        y: 0.02,
        z: -11.6 - i * 0.48,
        rx: 0,
        ry: 0,
        rz: 0,
        sx: 3.2,
        sz: 0.38,
      })),
    ],
    [],
  )

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    if (boardwalkRef.current) {
      for (let i = 0; i < bwPlanks; i++) {
        const t = i / (bwPlanks - 1)
        const z = BOARDWALK_DECK.position[2] + (t - 0.5) * (BOARDWALK_DECK.length ?? 14.2)
        const y = BOARDWALK_DECK.position[1] + Math.sin(t * Math.PI) * (BOARDWALK_DECK.arch ?? 0.24)
        d.position.set(BOARDWALK_DECK.position[0], y, z)
        d.rotation.set(Math.cos(t * Math.PI) * 0.04, 0, 0)
        d.scale.set(BOARDWALK_DECK.width ?? 2.8, 0.12, 0.44)
        d.updateMatrix()
        boardwalkRef.current.setMatrixAt(i, d.matrix)
      }
      boardwalkRef.current.instanceMatrix.needsUpdate = true
      boardwalkRef.current.computeBoundingSphere()
    }
    if (eastCulvertRef.current) {
      for (let i = 0; i < ecPlanks; i++) {
        const t = i / (ecPlanks - 1)
        const z = EAST_CULVERT_DECK.position[2] + (t - 0.5) * (EAST_CULVERT_DECK.length ?? 14.8)
        const y = EAST_CULVERT_DECK.position[1] + Math.sin(t * Math.PI) * (EAST_CULVERT_DECK.arch ?? 0.2)
        d.position.set(EAST_CULVERT_DECK.position[0], y, z)
        d.rotation.set(Math.cos(t * Math.PI) * 0.03, 0, 0)
        d.scale.set(EAST_CULVERT_DECK.width ?? 5.2, 0.16, 0.86)
        d.updateMatrix()
        eastCulvertRef.current.setMatrixAt(i, d.matrix)
      }
      eastCulvertRef.current.instanceMatrix.needsUpdate = true
      eastCulvertRef.current.computeBoundingSphere()
    }
    if (brokenPlankRef.current) {
      brokenPieces.forEach((p, i) => {
        d.position.set(p.x, p.y, p.z)
        d.rotation.set(p.rx, p.ry, p.rz)
        d.scale.set(p.sx, 0.12, p.sz)
        d.updateMatrix()
        brokenPlankRef.current!.setMatrixAt(i, d.matrix)
      })
      brokenPlankRef.current.instanceMatrix.needsUpdate = true
      brokenPlankRef.current.computeBoundingSphere()
    }
  }, [brokenPieces])

  // Colliders: block walking off the splintered gap, and put slim guide rails on the side-boardwalk edges.
  useColliders(
    () => [
      // Broken main bridge gap barricade at z = -5.8 (leaves south deck & interactable at [0.8, -4.4] open!)
      { kind: 'box', x: -0.2, z: -5.8, hw: 1.9, hd: 0.45, rot: 0, noCam: true },
      // Broken bridge north gap edge so Rowan doesn't backtrack into the broken center
      { kind: 'box', x: -0.2, z: -10.8, hw: 1.9, hd: 0.45, rot: 0, noCam: true },
      // Side-boardwalk left & right handrails (2.5m clear corridor between x = 3.25 and x = 5.95)
      { kind: 'box', x: 3.18, z: -8.1, hw: 0.08, hd: 6.7, rot: 0, noCam: true },
      { kind: 'box', x: 6.02, z: -8.1, hw: 0.08, hd: 6.7, rot: 0, noCam: true },
      // East side-street roadway culvert guardrails (4.9m clear span around x = 47.5)
      { kind: 'box', x: 44.85, z: -7.2, hw: 0.12, hd: 7.4, rot: 0, noCam: true },
      { kind: 'box', x: 50.15, z: -7.2, hw: 0.12, hd: 7.4, rot: 0, noCam: true },
    ],
    [],
  )

  return (
    <group>
      {/* Rushing storm-swollen dark creek water */}
      <Water
        width={168}
        depth={15.5}
        position={[0, CREEK_WATER_Y, CREEK_CENTER_Z]}
        shallow="#223747"
        deep="#0a131c"
        glint="#8db4d8"
        sunDir={palette.sunDir}
        amplitude={0.13}
        opacity={0.94}
        segments={40}
      />

      {/* Splintered / washed-out main timber bridge */}
      <instancedMesh
        ref={brokenPlankRef}
        args={[undefined, undefined, brokenPieces.length]}
        geometry={geo.softBox(0.03)}
        material={mats.darkTimber}
        castShadow={false}
        receiveShadow
      />

      {/* Storm warning barrier bar across the washed-out span */}
      <group position={[-0.2, 0.08, -5.45]}>
        {[-1.3, 1.3].map((x) => (
          <mesh key={x} geometry={geo.box()} material={mats.wetWood} position={[x, 0.45, 0]} scale={[0.1, 0.9, 0.1]} />
        ))}
        <mesh geometry={geo.softBox(0.03)} material={mats.wetWood} position={[0, 0.72, 0]} scale={[3.0, 0.14, 0.09]} />
      </group>

      {/* Safe walkable narrow side-boardwalk detour around the culvert */}
      <instancedMesh
        ref={boardwalkRef}
        args={[undefined, undefined, bwPlanks]}
        geometry={geo.softBox(0.03)}
        material={mats.wetWood}
        castShadow={false}
        receiveShadow
      />

      {/* East side-street wet asphalt/concrete culvert bridge deck & steel guardrails */}
      <instancedMesh
        ref={eastCulvertRef}
        args={[undefined, undefined, ecPlanks]}
        geometry={geo.softBox(0.03)}
        material={mats.culvertDeck}
        castShadow={false}
        receiveShadow
      />
      {[-1, 1].map((side) => (
        <group key={`ec-${side}`}>
          <mesh
            geometry={geo.box()}
            material={mats.steel}
            position={[EAST_CULVERT_DECK.position[0] + side * 2.58, 0.72, EAST_CULVERT_DECK.position[2]]}
            scale={[0.09, 0.14, 14.6]}
          />
          {Array.from({ length: 5 }, (_, i) => {
            const z = EAST_CULVERT_DECK.position[2] + ((i / 4) - 0.5) * 13.6
            return (
              <mesh
                key={i}
                geometry={geo.box()}
                material={mats.steel}
                position={[EAST_CULVERT_DECK.position[0] + side * 2.58, 0.42, z]}
                scale={[0.1, 0.78, 0.1]}
              />
            )
          })}
        </group>
      ))}

      {/* Boardwalk culvert pilings + side handrails */}
      {[-1, 1].map((side) => (
        <group key={side}>
          {Array.from({ length: 6 }, (_, i) => {
            const t = i / 5
            const z = BOARDWALK_DECK.position[2] + (t - 0.5) * 13.2
            const y = BOARDWALK_DECK.position[1] + Math.sin(t * Math.PI) * 0.24
            return (
              <group key={i}>
                <mesh
                  geometry={geo.cylinder(7)}
                  material={mats.darkTimber}
                  position={[BOARDWALK_DECK.position[0] + side * 1.38, y - 0.95, z]}
                  scale={[0.18, 2.2, 0.18]}
                />
                <mesh
                  geometry={geo.box()}
                  material={mats.wetWood}
                  position={[BOARDWALK_DECK.position[0] + side * 1.38, y + 0.48, z]}
                  scale={[0.09, 0.92, 0.09]}
                />
              </group>
            )
          })}
          <mesh
            geometry={geo.box()}
            material={mats.wetWood}
            position={[BOARDWALK_DECK.position[0] + side * 1.38, 1.12, BOARDWALK_DECK.position[2] + 3.35]}
            rotation={[-0.032, 0, 0]}
            scale={[0.09, 0.09, 6.75]}
          />
          <mesh
            geometry={geo.box()}
            material={mats.wetWood}
            position={[BOARDWALK_DECK.position[0] + side * 1.38, 1.12, BOARDWALK_DECK.position[2] - 3.35]}
            rotation={[0.032, 0, 0]}
            scale={[0.09, 0.09, 6.75]}
          />
        </group>
      ))}

      {/* Subtle cool wet reflector bollard marking the safe boardwalk detour entrance */}
      <group position={[6.15, stormHeight(6.15, -0.8), -0.8]}>
        <mesh geometry={geo.cylinder(7)} material={mats.steel} position={[0, 0.5, 0]} scale={[0.1, 1.0, 0.1]} />
        <mesh geometry={geo.box()} material={mats.reflector} position={[0, 0.84, 0.055]} scale={[0.16, 0.1, 0.02]} />
      </group>

      {/* Far bank: Wren / Cheetah's faint warm Silhouette beside a dying peach lantern */}
      <Silhouette position={FAR_BANK_WREN_POS} rotation={0} presence={bridgeWitnessed ? 0 : 0.9} scale={1.02} />
      <Lantern
        position={[FAR_BANK_WREN_POS[0] + 1.05, FAR_BANK_WREN_POS[1], FAR_BANK_WREN_POS[2] + 0.35]}
        color="#f0a47c"
        lit={!bridgeWitnessed}
        height={2.35}
        realLight={!bridgeWitnessed}
        intensity={11}
      />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Beat 4 — Storm-Blocked Turnoff Back to the Park & Soaked Keepsake
 * ──────────────────────────────────────────────────────────────────────────── */

const BlockedParkTurnoff = memo(function BlockedParkTurnoff() {
  const beaconRef = useRef<THREE.PointLight>(null)
  const beaconBulbMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#f0a254'),
        transparent: true,
        opacity: 0.9,
        toneMapped: false,
      }),
    [],
  )
  const stripeTex = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = 256
    c.height = 64
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#c9933a'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.fillStyle = '#1b1d22'
    for (let x = -64; x < c.width + 64; x += 48) {
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x + 24, 0)
      ctx.lineTo(x + 4, c.height)
      ctx.lineTo(x - 20, c.height)
      ctx.closePath()
      ctx.fill()
    }
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    return tex
  }, [])

  const mats = useMemo(
    () => ({
      bark: storybook({ color: '#2b2420', roughness: 0.82, rim: 0.3, rimColor: '#8ba4c4' }),
      wood: storybook({ color: '#473c33', roughness: 0.88, rim: 0.25 }),
      curb: storybook({ color: '#39414c', roughness: 0.72, rim: 0.3 }),
      stripe: new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.65, metalness: 0.05 }),
      warmHint: glow('#e89c5e', 0.28, false),
    }),
    [stripeTex],
  )

  useLayoutEffect(
    () => () => {
      stripeTex.dispose()
      mats.stripe.dispose()
      beaconBulbMat.dispose()
    },
    [stripeTex, mats.stripe, beaconBulbMat],
  )

  const baseY = stormHeight(-10.2, -40.2)
  const keepsakeY = stormHeight(TURNOFF_CHARM_POS[0], TURNOFF_CHARM_POS[2])

  useColliders(
    () => [
      // Physical fallen-trunk & sawhorse barricade keeping the park turnoff impassable.
      { kind: 'box', x: -10.2, z: -40.2, hw: 0.85, hd: 3.1, rot: 0.34 },
    ],
    [],
  )

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const blink = Math.sin(t * 3.8) > -0.15 ? 0.95 : 0.22
    const stutter = 0.86 + Math.sin(t * 23) * 0.14
    const lvl = blink * stutter
    beaconBulbMat.opacity = 0.28 + lvl * 0.72
    if (beaconRef.current) beaconRef.current.intensity = 6.5 * lvl
  })

  return (
    <group>
      {/* Crossed storm-felled wet tree trunks blocking the warm turnoff */}
      <group position={[-10.2, baseY, -40.2]} rotation={[0, 0.32, 0]}>
        <mesh
          geometry={geo.cylinder(9)}
          material={mats.bark}
          position={[0, 0.34, 0]}
          rotation={[Math.PI / 2, 0.12, 0.08]}
          scale={[0.52, 5.8, 0.52]}
          castShadow
        />
        <mesh
          geometry={geo.cylinder(8)}
          material={mats.bark}
          position={[-0.35, 0.74, 0.25]}
          rotation={[Math.PI / 2 - 0.18, -0.22, -0.14]}
          scale={[0.38, 4.6, 0.38]}
          castShadow
        />
        <mesh
          geometry={geo.cylinder(7)}
          material={mats.bark}
          position={[0.2, 0.26, -1.1]}
          rotation={[Math.PI / 2, 0.45, 0.12]}
          scale={[0.3, 3.2, 0.3]}
        />

        {/* Caution sawhorse with flickering amber hazard light */}
        <group position={[0.92, 0, -0.2]} rotation={[0, Math.PI / 2, 0]}>
          {[-0.65, 0.65].map((x) => (
            <group key={x} position={[x, 0.44, 0]}>
              <mesh geometry={geo.box()} material={mats.wood} position={[0, 0, -0.18]} rotation={[0.22, 0, 0]} scale={[0.07, 0.92, 0.07]} />
              <mesh geometry={geo.box()} material={mats.wood} position={[0, 0, 0.18]} rotation={[-0.22, 0, 0]} scale={[0.07, 0.92, 0.07]} />
            </group>
          ))}
          <mesh geometry={geo.box()} material={mats.stripe} position={[0, 0.78, 0]} scale={[1.75, 0.24, 0.07]} castShadow />
          {/* Flickering amber hazard beacon */}
          <mesh geometry={geo.cylinder(8)} material={beaconBulbMat} position={[0.58, 1.0, 0]} scale={[0.14, 0.16, 0.14]} />
          <Glint position={[0.58, 1.0, 0]} color="#f0a254" size={1.65} intensity={0.75} />
          <pointLight ref={beaconRef} color="#f0a254" intensity={6.5} distance={12} decay={2} position={[0.58, 1.15, 0]} />
        </group>
      </group>

      {/* Faint warm park-light hint beyond the fallen trunks (Alder Park out of reach) */}
      <group position={[-19.5, stormHeight(-19.5, -44.2) + 2.2, -44.2]}>
        <mesh geometry={geo.sphere(10)} material={mats.warmHint} scale={0.48} />
        <Glint position={[0, 0, 0]} color="#f0a668" size={4.2} intensity={0.65} />
      </group>

      {/* Rain-soaked peach & cheetah keepsake resting on the open curb before the barricade */}
      <group position={[TURNOFF_CHARM_POS[0], keepsakeY, TURNOFF_CHARM_POS[2]]}>
        <mesh geometry={geo.softBox(0.04)} material={mats.curb} position={[0, 0.08, 0]} scale={[0.72, 0.16, 0.56]} receiveShadow />
        <PeachObject position={[-0.14, 0.25, 0.04]} scale={0.64} color="#e89a78" />
        <CheetahFigure position={[0.16, 0.16, -0.02]} rotation={-0.65} scale={0.34} color="#dc9444" />
        <Glint position={[0, 0.34, 0]} color="#f0aa7c" size={1.25} intensity={0.68} />
      </group>
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Harbor Park Suburban Houses, Mailboxes, Basketball Hoop & Dark Hedges
 * ──────────────────────────────────────────────────────────────────────────── */

const SuburbanHouse = memo(function SuburbanHouse({ spec }: { spec: HouseLotSpec }) {
  const y = stormHeight(spec.x, spec.z)
  const mats = useMemo(
    () => ({
      wall: storybook({ color: spec.wall, roughness: 0.72, metalness: 0.08, rim: 0.32, rimColor: '#6f8aa8' }),
      roof: storybook({ color: spec.roof, roughness: 0.65, metalness: 0.1, rim: 0.28, rimColor: '#7b96b8' }),
      trim: storybook({ color: '#1b2028', roughness: 0.6, rim: 0.3 }),
      garage: storybook({ color: '#161a21', roughness: 0.55, metalness: 0.15, rim: 0.25 }),
      darkGlass: storybook({ color: '#090e16', roughness: 0.14, metalness: 0.28, rim: 0.5, rimColor: '#6b8ab0' }),
      faintGlass: glow('#c89258', 0.28, false),
      porchBulb: glow(spec.porchLit ? '#f0aa66' : '#2a3442', spec.porchLit ? 0.92 : 0.12, false),
      mailbox: storybook({ color: '#272d36', roughness: 0.48, metalness: 0.44, rim: 0.36 }),
      post: storybook({ color: '#2f241d', roughness: 0.88, rim: 0.16 }),
    }),
    [spec.wall, spec.roof, spec.porchLit],
  )

  useColliders(
    () => [
      {
        kind: 'box',
        x: spec.x,
        z: spec.z,
        hw: spec.width * 0.5 + 0.16,
        hd: spec.depth * 0.5 + 0.16,
        rot: spec.rot,
      },
    ],
    [spec.x, spec.z, spec.width, spec.depth, spec.rot],
  )

  const frontZ = -spec.depth * 0.5
  const porchW = spec.width * 0.46
  const porchX = -spec.width * 0.18
  const garageX = spec.width * 0.24

  return (
    <group position={[spec.x, y, spec.z]} rotation={[0, spec.rot, 0]}>
      {/* Main rain-wet clapboard house volume + pitched gable roof */}
      <mesh geometry={geo.softBox(0.06)} material={mats.wall} position={[0, 2.25, 0]} scale={[spec.width, 4.5, spec.depth]} castShadow receiveShadow />
      <mesh
        geometry={geo.cone(4)}
        material={mats.roof}
        position={[0, 5.45, 0]}
        rotation={[0, Math.PI / 4, 0]}
        scale={[spec.width * 0.78, 2.1, spec.depth * 0.82]}
        castShadow
      />
      {/* Front porch slab, overhang roof & timber columns facing street (-Z local) */}
      <mesh geometry={geo.softBox(0.03)} material={mats.trim} position={[porchX, 0.14, frontZ - 0.85]} scale={[porchW, 0.28, 1.75]} receiveShadow />
      <mesh geometry={geo.softBox(0.03)} material={mats.roof} position={[porchX, 2.65, frontZ - 0.85]} rotation={[-0.14, 0, 0]} scale={[porchW + 0.3, 0.16, 1.95]} castShadow />
      {[-porchW * 0.44, porchW * 0.44].map((px) => (
        <mesh key={px} geometry={geo.box()} material={mats.trim} position={[porchX + px, 1.42, frontZ - 1.56]} scale={[0.14, 2.4, 0.14]} />
      ))}
      {/* Front door & porch sconce */}
      <mesh geometry={geo.box()} material={mats.garage} position={[porchX, 1.15, frontZ - 0.04]} scale={[0.92, 2.0, 0.08]} />
      <mesh geometry={geo.sphere(8)} material={mats.porchBulb} position={[porchX + 0.72, 2.05, frontZ - 0.1]} scale={0.11} />
      {spec.porchLit ? <Glint position={[porchX + 0.72, 2.05, frontZ - 0.16]} color="#f0a868" size={2.1} intensity={0.68} /> : null}
      {/* Garage bay door & dark rain-streaked windows */}
      <mesh geometry={geo.softBox(0.02)} material={mats.garage} position={[garageX, 1.18, frontZ - 0.04]} scale={[2.9, 2.25, 0.08]} />
      <mesh geometry={geo.box()} material={spec.faintWindow ? mats.faintGlass : mats.darkGlass} position={[porchX - 1.15, 1.65, frontZ - 0.04]} scale={[1.05, 1.15, 0.06]} />
      <mesh geometry={geo.box()} material={mats.darkGlass} position={[porchX - 1.15, 3.45, frontZ - 0.04]} scale={[1.05, 0.95, 0.06]} />
      <mesh geometry={geo.box()} material={mats.darkGlass} position={[garageX, 3.45, frontZ - 0.04]} scale={[1.55, 0.95, 0.06]} />
      {/* Roadside mailbox by the front walkway */}
      <group position={[porchX - 0.3, 0, frontZ - 4.2]}>
        <mesh geometry={geo.box()} material={mats.post} position={[0, 0.56, 0]} scale={[0.1, 1.12, 0.1]} />
        <mesh geometry={geo.softBox(0.04)} material={mats.mailbox} position={[0, 1.16, 0]} scale={[0.24, 0.24, 0.46]} />
      </group>
    </group>
  )
})

const CuldesacBasketballHoop = memo(function CuldesacBasketballHoop() {
  const pos: [number, number, number] = [-63.2, stormHeight(-63.2, 48.2), 48.2]
  const netRef = useRef<THREE.Mesh>(null)
  const mats = useMemo(
    () => ({
      pole: storybook({ color: '#2b323b', roughness: 0.42, metalness: 0.62, rim: 0.4 }),
      board: storybook({ color: '#b5bec9', roughness: 0.36, metalness: 0.1, rim: 0.48, rimColor: '#98b4d8' }),
      rim: storybook({ color: '#c44622', roughness: 0.42, metalness: 0.48, rim: 0.4 }),
      net: new THREE.MeshBasicMaterial({ color: '#9ba6b4', wireframe: true }),
      ball: storybook({ color: '#7d3a1c', roughness: 0.72, rim: 0.28 }),
    }),
    [],
  )

  useLayoutEffect(() => () => mats.net.dispose(), [mats.net])

  useColliders(() => [{ kind: 'circle', x: pos[0], z: pos[2], r: 0.26 }], [])

  useFrame((state) => {
    const net = netRef.current
    if (!net || useGame.getState().phase === 'paused') return
    const t = state.clock.elapsedTime
    const wind = runtime.headwind
    net.rotation.z = Math.sin(t * 2.4) * (0.04 + wind * 0.18)
    net.rotation.x = Math.cos(t * 1.9) * (0.03 + wind * 0.12)
  })

  return (
    <group position={pos} rotation={[0, 0.55, 0]}>
      <mesh geometry={geo.cylinder(8)} material={mats.pole} position={[0, 1.72, 0]} scale={[0.12, 3.45, 0.12]} castShadow />
      <mesh geometry={geo.box()} material={mats.pole} position={[0, 3.25, 0.35]} rotation={[0.35, 0, 0]} scale={[0.09, 0.09, 0.85]} />
      <mesh geometry={geo.softBox(0.02)} material={mats.board} position={[0, 3.35, 0.72]} scale={[1.38, 0.92, 0.06]} castShadow />
      <mesh geometry={geo.box()} material={mats.rim} position={[0, 3.22, 0.755]} scale={[0.52, 0.38, 0.015]} />
      <mesh geometry={geo.cylinder(12)} material={mats.rim} position={[0, 3.04, 1.02]} scale={[0.25, 0.04, 0.25]} />
      <mesh ref={netRef} geometry={geo.cylinder(10)} material={mats.net} position={[0, 2.82, 1.02]} scale={[0.22, 0.42, 0.15]} />
      {/* Forgotten rain-slicked basketball near the pole */}
      <mesh geometry={geo.sphere(12)} material={mats.ball} position={[0.45, 0.13, 0.38]} scale={0.13} castShadow />
    </group>
  )
})

const SuburbanHedges = memo(function SuburbanHedges() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const mat = useMemo(
    () => storybook({ color: '#14201b', roughness: 0.9, rim: 0.2, rimColor: '#4e677f' }),
    [],
  )
  const blocks = useMemo(() => {
    const out: { x: number; y: number; z: number; sx: number; sy: number; sz: number; rot: number }[] = []
    const rand = mulberry32(7104)
    const rows: Array<[number, number, number, number, number]> = [
      // Cul-de-sac center island shrubs
      [-43.5, 55.5, 4.4, 1.25, 0.4],
      [-41.2, 57.2, 3.2, 1.15, -0.5],
      [-44.8, 53.2, 3.6, 1.1, 1.1],
      // Flanking driveway & yard overflowing hedges
      [-52.6, 78.5, 3.2, 1.28, 0],
      [-42.2, 78.8, 3.4, 1.32, 0.1],
      [-65.4, 59.5, 3.8, 1.25, 1.57],
      [-46.2, 31.2, 3.6, 1.22, 0],
      [-36.8, 31.0, 3.4, 1.26, -0.08],
      [-26.0, 64.2, 3.8, 1.3, 0],
      [28.0, 29.8, 3.6, 1.28, 0],
      [38.8, 29.6, 3.8, 1.34, 0.08],
      [53.4, 18.8, 3.4, 1.2, 1.57],
    ]
    for (const [cx, cz, len, h, rot] of rows) {
      const steps = 3
      for (let i = 0; i < steps; i++) {
        const off = (i - 1) * (len * 0.34)
        const x = cx + Math.cos(rot) * off + (rand() - 0.5) * 0.25
        const z = cz - Math.sin(rot) * off + (rand() - 0.5) * 0.25
        out.push({
          x,
          y: stormHeight(x, z) + h * 0.45,
          z,
          sx: len * 0.42 + rand() * 0.45,
          sy: h * (0.85 + rand() * 0.35),
          sz: 1.15 + rand() * 0.45,
          rot: rot + (rand() - 0.5) * 0.25,
        })
      }
    }
    return out
  }, [])

  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    blocks.forEach((b, i) => {
      d.position.set(b.x, b.y, b.z)
      d.rotation.set(0, b.rot, 0)
      d.scale.set(b.sx, b.sy, b.sz)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
    })
    m.instanceMatrix.needsUpdate = true
    m.computeBoundingSphere()
  }, [blocks])

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, blocks.length]}
      geometry={geo.softBox(0.24)}
      material={mat}
      castShadow={false}
      receiveShadow
    />
  )
})

const SuburbanNeighborhood = memo(function SuburbanNeighborhood() {
  return (
    <group>
      {SUBDIVISION_HOUSES.map((h, i) => (
        <SuburbanHouse key={i} spec={h} />
      ))}
      <CuldesacBasketballHoop />
      <SuburbanHedges />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Beat 5 — The Elmsworth Straightaway & Vanishing Crimson Taillights
 * ──────────────────────────────────────────────────────────────────────────── */

const VanishingTaillights = memo(function VanishingTaillights({
  onDeparted,
}: {
  onDeparted: () => void
}) {
  const carRef = useRef<THREE.Group>(null)
  const leftLampRef = useRef<THREE.Mesh>(null)
  const rightLampRef = useRef<THREE.Mesh>(null)
  const reflRef = useRef<THREE.Mesh>(null)
  const cbRef = useRef(onDeparted)
  cbRef.current = onDeparted

  const anim = useRef<{
    stage: 'idle' | 'flare' | 'depart' | 'gone'
    t: number
    dialogueQueued: boolean
    dialogueFired: boolean
  }>({
    stage: 'idle',
    t: 0,
    dialogueQueued: false,
    dialogueFired: false,
  })

  const mats = useMemo(
    () => ({
      chassis: storybook({ color: '#141922', roughness: 0.32, metalness: 0.34, rim: 0.52, rimColor: '#6d88ab' }),
      glass: storybook({ color: '#0d141f', roughness: 0.14, metalness: 0.22, rim: 0.65, rimColor: '#8eb0d6' }),
      tail: new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ff2b3a'),
        transparent: true,
        opacity: 0.96,
        toneMapped: false,
        fog: false,
      }),
      refl: new THREE.MeshBasicMaterial({
        color: new THREE.Color('#d92232'),
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
      }),
    }),
    [],
  )

  useLayoutEffect(
    () => () => {
      mats.tail.dispose()
      mats.refl.dispose()
    },
    [mats],
  )

  const startX = 0.8
  const startZ = -78.0

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const gs = useGame.getState()
    if (gs.phase === 'paused') return
    const a = anim.current

    // Fire the taillights dialogue cleanly once after departure starts, never clobbering active dialogue.
    if (a.dialogueQueued && !a.dialogueFired && gs.phase === 'playing' && !gs.dialogue && !gs.cinematic) {
      a.dialogueFired = true
      gs.startDialogue(getDialogue('storm.taillights'))
      cbRef.current()
    }

    const g = carRef.current
    if (!g) return

    if (a.stage === 'idle') {
      const dist = Math.hypot(runtime.playerPos.x - startX, runtime.playerPos.z - startZ)
      const pulse = 0.88 + Math.sin(state.clock.elapsedTime * 2.2) * 0.12
      mats.tail.opacity = 0.88 * pulse
      mats.refl.opacity = 0.3 * pulse
      if (dist <= 17.5 || runtime.playerPos.z <= -60.5) {
        a.stage = 'flare'
        a.t = 0
      }
      return
    }

    if (a.stage === 'flare') {
      a.t += dt
      mats.tail.opacity = 1
      mats.refl.opacity = 0.56
      if (leftLampRef.current) leftLampRef.current.scale.set(0.36, 0.16, 0.06)
      if (rightLampRef.current) rightLampRef.current.scale.set(0.36, 0.16, 0.06)
      if (a.t >= 0.42) {
        a.stage = 'depart'
        a.t = 0
        a.dialogueQueued = true
      }
      return
    }

    if (a.stage === 'depart') {
      a.t += dt
      const u = clamp01(a.t / 4.2)
      const ease = u * u * (2.2 - 1.2 * u)
      // Glide smoothly forward down the Elmsworth straightaway and around the misty right bend.
      const bend = smoothstep((u - 0.35) / 0.65)
      const x = startX + bend * bend * 15.5
      const z = startZ - ease * 24.0
      const y = stormHeight(Math.min(x, 8), Math.max(z, -90))
      const yaw = Math.PI - bend * 0.72

      g.position.set(x, y, z)
      g.rotation.y = yaw

      const fade = 1 - smoothstep((u - 0.52) / 0.48)
      mats.tail.opacity = fade * 0.96
      mats.refl.opacity = fade * 0.38
      if (reflRef.current) reflRef.current.scale.set(1.9, 5.2 * (0.4 + fade * 0.6), 1)

      if (u >= 1) {
        a.stage = 'gone'
        g.visible = false
      }
    }
  })

  return (
    <group ref={carRef} position={[startX, stormHeight(startX, startZ), startZ]} rotation={[0, Math.PI, 0]}>
      {/* Shadowy wet sedan silhouette */}
      <mesh geometry={geo.softBox(0.16)} material={mats.chassis} position={[0, 0.66, 0]} scale={[1.82, 0.68, 4.35]} />
      <mesh geometry={geo.softBox(0.2)} material={mats.chassis} position={[0, 1.22, -0.2]} scale={[1.58, 0.58, 2.15]} />
      <mesh geometry={geo.softBox(0.14)} material={mats.glass} position={[0, 1.2, -1.24]} scale={[1.42, 0.42, 0.14]} />
      {/* Twin glowing crimson taillights facing south toward Rowan (-Z in car-local space since rot=PI) */}
      <mesh ref={leftLampRef} geometry={geo.softBox(0.03)} material={mats.tail} position={[-0.64, 0.84, -2.19]} scale={[0.3, 0.13, 0.05]} />
      <mesh ref={rightLampRef} geometry={geo.softBox(0.03)} material={mats.tail} position={[0.64, 0.84, -2.19]} scale={[0.3, 0.13, 0.05]} />
      <Glint position={[-0.64, 0.84, -2.24]} color="#ff3242" size={2.2} intensity={0.85} />
      <Glint position={[0.64, 0.84, -2.24]} color="#ff3242" size={2.2} intensity={0.85} />
      {/* Crimson reflection streak smeared across the rain-slicked asphalt behind the car */}
      <mesh
        ref={reflRef}
        geometry={geo.plane()}
        material={mats.refl}
        position={[0, 0.055, -5.2]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[1.9, 5.4, 1]}
        renderOrder={6}
      />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Beat 6 — THE RAINY OVERLOOK Terrace & Distant Alder Park Amber Lights
 * ──────────────────────────────────────────────────────────────────────────── */

const DistantParkLights = memo(function DistantParkLights() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ffbd76'),
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    [],
  )
  useLayoutEffect(() => () => mat.dispose(), [mat])

  const lights = useMemo(() => {
    const rand = mulberry32(9907)
    const out: { x: number; y: number; z: number; sc: number; phase: number }[] = []
    // Far cluster across the misty overlook abyss — tiny amber lights still holding on above Alder Park.
    for (let i = 0; i < 18; i++) {
      out.push({
        x: (rand() - 0.5) * 46 - 4,
        y: -4.8 + rand() * 3.4,
        z: -154 - rand() * 24,
        sc: 0.18 + rand() * 0.24,
        phase: rand() * Math.PI * 2,
      })
    }
    return out
  }, [])

  const dummy = useMemo(() => new THREE.Object3D(), [])

  useFrame((state) => {
    const m = ref.current
    if (!m) return
    const t = state.clock.elapsedTime
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i]
      const twinkle = 0.72 + Math.sin(t * (1.2 + (i % 5) * 0.25) + l.phase) * 0.28
      dummy.position.set(l.x, l.y, l.z)
      dummy.scale.setScalar(l.sc * twinkle)
      dummy.updateMatrix()
      m.setMatrixAt(i, dummy.matrix)
    }
    m.instanceMatrix.needsUpdate = true
  })

  return (
    <group>
      <instancedMesh
        ref={ref}
        args={[undefined, undefined, lights.length]}
        geometry={geo.sphere(6)}
        material={mat}
        castShadow={false}
        frustumCulled={false}
        renderOrder={8}
      />
      {/* Faint distant horizon warmth glow hovering over the distant park cluster */}
      <Glint position={[-4, -2.5, -164]} color="#e59a5c" size={16} intensity={0.42} />
    </group>
  )
})

const DistantAlderHill = memo(function DistantAlderHill() {
  const matBody = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#090f18'),
        fog: false,
      }),
    [],
  )
  const matRim = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#3c5476'),
        transparent: true,
        opacity: 0.62,
        fog: false,
      }),
    [],
  )
  useLayoutEffect(
    () => () => {
      matBody.dispose()
      matRim.dispose()
    },
    [matBody, matRim],
  )

  const hx = -14
  const hy = -1.5
  const hz = -136

  // Winding climb lights + summit bench beacon clearly visible from the misty creek bridge & overlook.
  const climbLights: [number, number, number][] = [
    [hx + 16, hy + 2.5, hz + 18],
    [hx + 11, hy + 6.2, hz + 14],
    [hx + 6, hy + 10.6, hz + 10],
    [hx + 1.5, hy + 15.2, hz + 5],
    [hx - 2.2, hy + 19.8, hz + 1],
  ]

  return (
    <group>
      {/* Rolling Sled Hill mass piercing through distant horizon mist */}
      <mesh geometry={geo.sphere(24)} material={matBody} position={[hx, hy, hz]} scale={[68, 39, 52]} />
      <mesh geometry={geo.sphere(20)} material={matRim} position={[hx + 0.5, hy + 1.1, hz + 0.8]} scale={[68.5, 39.4, 52.2]} />
      <mesh geometry={geo.cone(14)} material={matBody} position={[hx - 5, hy + 20.5, hz - 2]} scale={[5.4, 4.8, 5.4]} />
      {climbLights.map((p, idx) => (
        <Glint
          key={idx}
          position={p}
          color={idx === climbLights.length - 1 ? '#ffd08e' : '#f29e5a'}
          size={idx === climbLights.length - 1 ? 6.4 : 3.4}
          intensity={idx === climbLights.length - 1 ? 1.0 : 0.78}
        />
      ))}
    </group>
  )
})

interface StormLightStation {
  x: number
  y: number
  z: number
  tx: number
  ty: number
  tz: number
  color: string
  intensity: number
  kind: 'spot' | 'area'
  flickerPhase: number
}

const STORM_LIGHT_STATIONS: StormLightStation[] = [
  { x: 1.6, y: stormHeight(1.6, 83) + 5.6, z: 83, tx: 0.4, ty: stormHeight(0.4, 82), tz: 82, color: '#e59956', intensity: 46, kind: 'spot', flickerPhase: 0.4 },
  { x: ELMSWORTH_SIGN_X + 1.0, y: stormHeight(ELMSWORTH_SIGN_X, ELMSWORTH_SIGN_Z) + 4.8, z: ELMSWORTH_SIGN_Z + 1.2, tx: ELMSWORTH_SIGN_X + 0.3, ty: stormHeight(ELMSWORTH_SIGN_X, ELMSWORTH_SIGN_Z) + 1.2, tz: ELMSWORTH_SIGN_Z, color: '#d89b68', intensity: 52, kind: 'spot', flickerPhase: 1.2 },
  { x: -46.0, y: stormHeight(-46.0, 77.2) + 5.0, z: 75.0, tx: -46.0, ty: stormHeight(-46.0, 77.2) + 0.6, tz: 77.8, color: '#e8a268', intensity: 58, kind: 'spot', flickerPhase: 1.9 },
  { x: -61.5, y: stormHeight(-61.5, 50.0) + 5.4, z: 50.0, tx: -63.0, ty: stormHeight(-63.0, 48.2) + 1.5, tz: 48.2, color: '#8baed4', intensity: 48, kind: 'spot', flickerPhase: 2.3 },
  { x: LUNCH_BENCH_X - 0.6, y: stormHeight(LUNCH_BENCH_X, LUNCH_BENCH_Z) + 4.4, z: LUNCH_BENCH_Z + 1.2, tx: LUNCH_BENCH_X, ty: stormHeight(LUNCH_BENCH_X, LUNCH_BENCH_Z) + 0.4, tz: LUNCH_BENCH_Z, color: '#c4b86a', intensity: 54, kind: 'area', flickerPhase: 4.1 },
  { x: BUS_SHELTER_X, y: stormHeight(BUS_SHELTER_X, BUS_SHELTER_Z) + 3.4, z: BUS_SHELTER_Z + 1.2, tx: BUS_SHELTER_X, ty: stormHeight(BUS_SHELTER_X, BUS_SHELTER_Z) + 0.2, tz: BUS_SHELTER_Z + 0.6, color: '#8ac4ff', intensity: 60, kind: 'area', flickerPhase: 2.8 },
  { x: 33.5, y: stormHeight(33.5, 29.0) + 5.2, z: 29.0, tx: 33.5, ty: stormHeight(33.5, 31.0), tz: 31.5, color: '#8ea8c6', intensity: 46, kind: 'spot', flickerPhase: 4.9 },
  { x: 47.5, y: stormHeight(47.5, -7.2) + 5.0, z: -7.2, tx: 47.5, ty: stormHeight(47.5, -7.2), tz: -7.2, color: '#8caad0', intensity: 48, kind: 'spot', flickerPhase: 5.2 },
  { x: ALLEY_PROP_POS[0] + 0.8, y: ALLEY_PROP_POS[1] + 4.4, z: ALLEY_PROP_POS[2] - 0.6, tx: ALLEY_PROP_POS[0], ty: ALLEY_PROP_POS[1] + 0.4, tz: ALLEY_PROP_POS[2], color: '#c9bd66', intensity: 62, kind: 'area', flickerPhase: 5.9 },
  { x: WAYSIDE_CROSS_POS[0], y: WAYSIDE_CROSS_POS[1] + 4.8, z: WAYSIDE_CROSS_POS[2] - 0.6, tx: WAYSIDE_CROSS_POS[0], ty: WAYSIDE_CROSS_POS[1] + 0.8, tz: WAYSIDE_CROSS_POS[2], color: '#d4e4ff', intensity: 68, kind: 'area', flickerPhase: 8.6 },
  { x: 0.6, y: stormHeight(0.6, -3.8) + 5.2, z: -3.8, tx: 0.2, ty: stormHeight(0.2, -5.2), tz: -5.2, color: '#a2c6ef', intensity: 64, kind: 'spot', flickerPhase: 6.2 },
  { x: 4.6, y: stormHeight(4.6, -9.5) + 4.4, z: -9.5, tx: 4.6, ty: stormHeight(4.6, -8.5), tz: -8.5, color: '#e69b56', intensity: 46, kind: 'spot', flickerPhase: 7.4 },
  { x: TURNOFF_CHARM_POS[0] + 0.4, y: TURNOFF_CHARM_POS[1] + 4.4, z: TURNOFF_CHARM_POS[2], tx: TURNOFF_CHARM_POS[0], ty: TURNOFF_CHARM_POS[1], tz: TURNOFF_CHARM_POS[2], color: '#e8a268', intensity: 48, kind: 'spot', flickerPhase: 9.1 },
  { x: -1.0, y: stormHeight(-1.0, -62) + 5.5, z: -62, tx: -0.6, ty: stormHeight(-0.6, -62), tz: -62, color: '#d69058', intensity: 52, kind: 'spot', flickerPhase: 9.8 },
  { x: -3.8, y: OVERLOOK_Y + 4.6, z: -97.6, tx: 0, ty: OVERLOOK_Y, tz: -98.8, color: '#8db2db', intensity: 62, kind: 'spot', flickerPhase: 11.1 },
]

/**
 * 4 pooled real Three.js <spotLight>s + overhead area-light panels & key story
 * landmarks (cold bus shelter, dark alley parked car & map, wayside cross).
 */
const StormMoodSpotlightsAndAreaLights = memo(function StormMoodSpotlightsAndAreaLights() {
  const spotRefs = useRef<(THREE.SpotLight | null)[]>([])
  const targetRefs = useRef<(THREE.Object3D | null)[]>([])

  const mats = useMemo(
    () => ({
      panelCold: glow('#9bc8ff', 0.92, false),
      panelSickly: glow('#ccd278', 0.84, false),
      panelHoly: glow('#e2ecff', 0.95, false),
      fixtureMetal: storybook({ color: '#1b2028', roughness: 0.42, metalness: 0.65, rim: 0.3 }),
      plexiglass: storybook({
        color: '#2d3f54',
        roughness: 0.22,
        metalness: 0.14,
        rim: 0.52,
        rimColor: '#8eb8e0',
        transparent: true,
        opacity: 0.38,
      }),
      phoneScreen: glow('#8bc4ff', 0.95, false),
      mapPaper: storybook({ color: '#cbbf9c', roughness: 0.88, rim: 0.4 }),
      torchBody: storybook({ color: '#3f5a4a', roughness: 0.4, metalness: 0.35, rim: 0.48 }),
      torchLens: storybook({ color: '#dfe3e8', roughness: 0.55, rim: 0.2 }),
      alleyCrate: storybook({ color: '#2b241f', roughness: 0.86, rim: 0.25 }),
      parkedCar: storybook({ color: '#13171f', roughness: 0.32, metalness: 0.36, rim: 0.52, rimColor: '#6f89aa' }),
      parkedGlass: storybook({ color: '#0c131d', roughness: 0.14, metalness: 0.25, rim: 0.62, rimColor: '#8cb0d8' }),
      crossWood: storybook({ color: '#332922', roughness: 0.84, rim: 0.34, rimColor: '#bfd4f2' }),
    }),
    [],
  )

  useColliders(
    () => [
      { kind: 'box', x: BUS_SHELTER_X, z: BUS_SHELTER_Z - 0.35, hw: 1.75, hd: 0.5, rot: 0 },
      { kind: 'box', x: ALLEY_CAR_POS[0], z: ALLEY_CAR_POS[2], hw: 1.0, hd: 2.25, rot: 1.5 },
      { kind: 'box', x: ALLEY_PROP_POS[0], z: ALLEY_PROP_POS[2], hw: 0.72, hd: 0.48, rot: 0 },
      { kind: 'box', x: WAYSIDE_CROSS_POS[0], z: WAYSIDE_CROSS_POS[2], hw: 0.9, hd: 0.5, rot: 0 },
    ],
    [],
  )

  useLayoutEffect(() => {
    for (let i = 0; i < 4; i++) {
      const s = spotRefs.current[i]
      const tg = targetRefs.current[i]
      if (s && tg) {
        s.target = tg
        tg.updateMatrixWorld()
      }
    }
  }, [])

  const nearestScratch = useMemo(() => new Array<number>(STORM_LIGHT_STATIONS.length), [])

  useFrame((state) => {
    if (useGame.getState().phase === 'paused') return
    const t = state.clock.elapsedTime
    const px = runtime.playerPos.x
    const pz = runtime.playerPos.z

    // Pick 4 closest light stations to Rowan each frame with zero heap allocation.
    for (let i = 0; i < STORM_LIGHT_STATIONS.length; i++) {
      nearestScratch[i] = i
    }
    for (let k = 0; k < 4; k++) {
      let best = k
      let bestD = Infinity
      for (let j = k; j < STORM_LIGHT_STATIONS.length; j++) {
        const st = STORM_LIGHT_STATIONS[nearestScratch[j]]
        const d = (st.x - px) * (st.x - px) + (st.z - pz) * (st.z - pz)
        if (d < bestD) {
          bestD = d
          best = j
        }
      }
      const tmp = nearestScratch[k]
      nearestScratch[k] = nearestScratch[best]
      nearestScratch[best] = tmp

      const spot = spotRefs.current[k]
      const targ = targetRefs.current[k]
      const st = STORM_LIGHT_STATIONS[nearestScratch[k]]
      if (spot && targ) {
        const jitter =
          Math.sin(t * 9.5 + st.flickerPhase) * Math.sin(t * 23.0 + st.flickerPhase) > 0.78
            ? 0.42
            : 0.92 + Math.sin(t * 2.4 + st.flickerPhase) * 0.08
        spot.position.set(st.x, st.y, st.z)
        targ.position.set(st.tx, st.ty, st.tz)
        targ.updateMatrixWorld()
        spot.color.set(st.color)
        spot.intensity = st.intensity * jitter
      }
    }
  })

  const shelterY = stormHeight(BUS_SHELTER_X, BUS_SHELTER_Z)

  return (
    <group>
      {[0, 1, 2, 3].map((idx) => (
        <group key={`spot-pool-${idx}`}>
          <object3D
            ref={(node) => {
              targetRefs.current[idx] = node
            }}
          />
          <spotLight
            ref={(node) => {
              spotRefs.current[idx] = node
            }}
            angle={0.56}
            penumbra={0.74}
            distance={23}
            decay={2}
            intensity={45}
            castShadow={false}
          />
        </group>
      ))}

      {/* East Side-Street Cold Flickering Bus Shelter & Cracked Glowing Phone */}
      <group position={[BUS_SHELTER_X, shelterY, BUS_SHELTER_Z]}>
        {[-1.55, 1.55].map((x) => (
          <group key={x}>
            <mesh geometry={geo.box()} material={mats.fixtureMetal} position={[x, 1.35, -0.55]} scale={[0.09, 2.7, 0.09]} />
            <mesh geometry={geo.box()} material={mats.fixtureMetal} position={[x, 1.35, 0.55]} scale={[0.09, 2.7, 0.09]} />
            <mesh geometry={geo.box()} material={mats.plexiglass} position={[x, 1.35, 0]} scale={[0.04, 2.2, 1.05]} />
          </group>
        ))}
        <mesh geometry={geo.box()} material={mats.plexiglass} position={[0, 1.35, -0.56]} scale={[3.05, 2.2, 0.04]} />
        <mesh geometry={geo.softBox(0.04)} material={mats.fixtureMetal} position={[0, 2.74, 0.05]} scale={[3.5, 0.14, 1.65]} castShadow />
        <mesh geometry={geo.plane()} material={mats.panelCold} position={[0, 2.65, 0.05]} rotation={[Math.PI / 2, 0, 0]} scale={[2.6, 0.72, 1]} />
        <Glint position={[0, 2.6, 0.05]} color="#8ac4ff" size={3.4} intensity={0.68} />
        {/* Transit bench inside shelter + cracked phone glowing cold blue on the wet slab */}
        <mesh geometry={geo.softBox(0.03)} material={mats.fixtureMetal} position={[0, 0.46, -0.18]} scale={[2.3, 0.08, 0.48]} />
        <mesh geometry={geo.softBox(0.02)} material={mats.fixtureMetal} position={[0.1, 0.16, 0.85]} rotation={[0, 0.42, 0]} scale={[0.24, 0.04, 0.36]} />
        <mesh geometry={geo.plane()} material={mats.phoneScreen} position={[0.1, 0.185, 0.85]} rotation={[-Math.PI / 2, 0, 0.42]} scale={[0.14, 0.24, 1]} />
        <Glint position={[0.1, 0.24, 0.85]} color="#94caff" size={0.9} intensity={0.58} />
      </group>

      {/* Dark Alley Corner: Parked Sedan Silhouette, Sickly Bulkhead, Folded Map & Dead Flashlight */}
      <group position={ALLEY_CAR_POS} rotation={[0, 1.5, 0]}>
        <mesh geometry={geo.softBox(0.16)} material={mats.parkedCar} position={[0, 0.62, 0]} scale={[1.78, 0.66, 4.25]} castShadow />
        <mesh geometry={geo.softBox(0.2)} material={mats.parkedCar} position={[0, 1.18, -0.18]} scale={[1.54, 0.56, 2.1]} />
        <mesh geometry={geo.softBox(0.14)} material={mats.parkedGlass} position={[0, 1.16, 0.92]} scale={[1.4, 0.4, 0.14]} />
      </group>
      <group position={ALLEY_PROP_POS}>
        <mesh geometry={geo.box()} material={mats.fixtureMetal} position={[0.7, 1.9, 0.4]} scale={[0.09, 3.8, 0.09]} />
        <mesh geometry={geo.softBox(0.04)} material={mats.fixtureMetal} position={[0.1, 3.76, 0.15]} scale={[1.45, 0.1, 0.68]} />
        <mesh geometry={geo.plane()} material={mats.panelSickly} position={[0.05, 3.69, 0.15]} rotation={[Math.PI / 2, 0, 0]} scale={[1.28, 0.52, 1]} />
        <Glint position={[0.05, 3.64, 0.15]} color="#d0cf76" size={3.0} intensity={0.58} />
        <mesh geometry={geo.softBox(0.04)} material={mats.alleyCrate} position={[0, 0.25, 0]} scale={[1.15, 0.5, 0.72]} receiveShadow />
        <mesh geometry={geo.softBox(0.02)} material={mats.mapPaper} position={[-0.16, 0.52, 0.06]} rotation={[0.14, 0.8, -0.1]} scale={[0.3, 0.02, 0.22]} />
        <mesh geometry={geo.cylinder(8)} material={mats.torchBody} position={[0.16, 0.54, -0.05]} rotation={[Math.PI / 2, 0, 0.6]} scale={[0.06, 0.26, 0.06]} />
        <mesh geometry={geo.cylinder(8)} material={mats.torchLens} position={[0.236, 0.54, -0.16]} rotation={[Math.PI / 2, 0, 0.6]} scale={[0.082, 0.04, 0.082]} />
      </group>

      {/* Wayside Cross Corner: Harsh Floodlit Timber Cross & Silent Closed Chapel Awning */}
      <group position={WAYSIDE_CROSS_POS} rotation={[0, Math.PI, 0]}>
        <mesh geometry={geo.box()} material={mats.crossWood} position={[0, 1.25, 0]} scale={[0.16, 2.5, 0.16]} castShadow />
        <mesh geometry={geo.box()} material={mats.crossWood} position={[0, 1.85, 0]} scale={[1.15, 0.15, 0.15]} castShadow />
        <mesh geometry={geo.box()} material={mats.fixtureMetal} position={[0, 2.65, -0.12]} scale={[1.95, 0.12, 0.5]} />
        <mesh geometry={geo.plane()} material={mats.panelHoly} position={[0, 2.58, 0.06]} rotation={[Math.PI / 2, 0, 0]} scale={[1.65, 0.36, 1]} />
        <Glint position={[0, 2.55, 0.1]} color="#d8e6ff" size={3.6} intensity={0.66} />
      </group>
    </group>
  )
})

/** Locked wrought-iron gate at z = -85.5 that swings open once all 7 Harbor Park memories are uncovered (or warped past z < -88). */
const NorthOverlookGate = memo(function NorthOverlookGate({ unlocked }: { unlocked: boolean }) {
  const leftLeaf = useRef<THREE.Group>(null)
  const rightLeaf = useRef<THREE.Group>(null)
  const openRef = useRef(unlocked ? 1 : 0)

  const gateZ = -85.5
  const gateY = stormHeight(0, gateZ)
  const mats = useMemo(
    () => ({
      pillar: storybook({ color: '#323a46', roughness: 0.78, metalness: 0.08, rim: 0.38, rimColor: '#8ba4c4' }),
      iron: storybook({ color: '#1b2028', roughness: 0.42, metalness: 0.65, rim: 0.42, rimColor: '#98b4d4' }),
      lockLamp: glow(unlocked ? '#ffd08a' : '#7a9ec4', unlocked ? 0.92 : 0.48, false),
    }),
    [unlocked],
  )

  useColliders(
    () => [
      { kind: 'circle', x: -4.15, z: gateZ, r: 0.55 },
      { kind: 'circle', x: 4.15, z: gateZ, r: 0.55 },
      ...(unlocked ? [] : [{ kind: 'box' as const, x: 0, z: gateZ, hw: 6.2, hd: 0.45, rot: 0, noCam: true }]),
    ],
    [unlocked],
  )

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    openRef.current = damp(openRef.current, unlocked ? 1 : 0, 3.2, dt)
    const ang = openRef.current * 1.48
    if (leftLeaf.current) leftLeaf.current.rotation.y = ang
    if (rightLeaf.current) rightLeaf.current.rotation.y = -ang
  })

  return (
    <group position={[0, gateY, gateZ]}>
      {[-4.15, 4.15].map((x) => (
        <group key={x} position={[x, 0, 0]}>
          <mesh geometry={geo.softBox(0.05)} material={mats.pillar} position={[0, 1.05, 0]} scale={[0.88, 2.1, 0.88]} castShadow />
          <mesh geometry={geo.softBox(0.04)} material={mats.pillar} position={[0, 2.18, 0]} scale={[1.04, 0.16, 1.04]} />
          <mesh geometry={geo.sphere(8)} material={mats.lockLamp} position={[0, 2.42, 0]} scale={0.14} />
        </group>
      ))}
      <group ref={leftLeaf} position={[-3.7, 0, 0]}>
        <mesh geometry={geo.box()} material={mats.iron} position={[1.82, 0.9, 0]} scale={[3.58, 0.08, 0.08]} />
        <mesh geometry={geo.box()} material={mats.iron} position={[1.82, 1.65, 0]} scale={[3.58, 0.08, 0.08]} />
        {Array.from({ length: 7 }, (_, i) => (
          <mesh key={i} geometry={geo.box()} material={mats.iron} position={[0.3 + i * 0.52, 0.95, 0]} scale={[0.06, 1.65, 0.06]} />
        ))}
      </group>
      <group ref={rightLeaf} position={[3.7, 0, 0]}>
        <mesh geometry={geo.box()} material={mats.iron} position={[-1.82, 0.9, 0]} scale={[3.58, 0.08, 0.08]} />
        <mesh geometry={geo.box()} material={mats.iron} position={[-1.82, 1.65, 0]} scale={[3.58, 0.08, 0.08]} />
        {Array.from({ length: 7 }, (_, i) => (
          <mesh key={i} geometry={geo.box()} material={mats.iron} position={[-0.3 - i * 0.52, 0.95, 0]} scale={[0.06, 1.65, 0.06]} />
        ))}
      </group>
    </group>
  )
})

interface FlashbackRequest {
  whisper: string
  afterFlashback?: () => void
}

/**
 * 1-Second Memory Glitch Flashback:
 * 0.00..0.16s & 0.92..1.08s glitch spike + audio cue, holding ~0.85s warm golden-hour
 * sunlight, floating amber autumn leaves, golden whisper, and luminous golden-peach 3D Wren
 * standing right beside Rowan before violently snapping back to pitch-black freezing rain.
 */
const MemoryGlitchFlashback = memo(function MemoryGlitchFlashback({
  triggerRef,
}: {
  triggerRef: React.MutableRefObject<((whisper: string, afterFlashback?: () => void) => void) | null>
}) {
  const mariOuterRef = useRef<THREE.Group>(null)
  const sunLightRef = useRef<THREE.PointLight>(null)
  const leavesRef = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])

  const stateRef = useRef<{
    active: boolean
    elapsed: number
    snapCueFired: boolean
    req: FlashbackRequest | null
    clearWhisperDelay: number
  }>({
    active: false,
    elapsed: 0,
    snapCueFired: false,
    req: null,
    clearWhisperDelay: -1,
  })

  // Build luminous golden-peach 3D Wren figure once on mount (zero frame hitch!).
  const { mariFigure, mariGoldMat, leafGeo, leafMat, leafSpecs } = useMemo(() => {
    const mariGoldMat = storybook({
      color: '#ffe5c4',
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: 0.4,
      metalness: 0.04,
      rim: 0.95,
      rimColor: '#ffd27e',
      emissive: '#f29c56',
      emissiveIntensity: 0.72,
      gradient: 0.16,
    })
    const mariFigure = makeGirl(mariGoldMat)
    const colour = new THREE.Color()
    const goldWarm = new THREE.Color('#ffd38e')
    const peachGlow = new THREE.Color('#ffb27a')
    mariFigure.root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return
      node.castShadow = false
      node.receiveShadow = false
      const dye = node.geometry.getAttribute('pigment')
      if (dye) {
        const linear = new Float32Array(dye.count * 3)
        for (let i = 0; i < dye.count; i++) {
          const kind = dye.getW(i)
          colour.setRGB(dye.getX(i), dye.getY(i), dye.getZ(i), THREE.SRGBColorSpace)
          colour.lerp(kind > 3.5 && kind < 4.5 ? peachGlow : goldWarm, kind < 1.5 ? 0.34 : 0.48)
          colour.toArray(linear, i * 3)
        }
        node.geometry.setAttribute('color', new THREE.BufferAttribute(linear, 3))
        node.geometry.deleteAttribute('pigment')
      }
    })

    // Tapered pointed autumn leaf silhouette (~0.055 x 0.085) with subtle 3D leaf camber
    const leafShape = new THREE.Shape()
    leafShape.moveTo(0, -0.044)
    leafShape.quadraticCurveTo(0.032, -0.015, 0.025, 0.012)
    leafShape.quadraticCurveTo(0.018, 0.032, 0, 0.045)
    leafShape.quadraticCurveTo(-0.018, 0.032, -0.025, 0.012)
    leafShape.quadraticCurveTo(-0.032, -0.015, 0, -0.044)
    const leafGeo = new THREE.ShapeGeometry(leafShape, 4)
    const leafPos = leafGeo.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < leafPos.count; i++) {
      const lx = leafPos.getX(i)
      const ly = leafPos.getY(i)
      leafPos.setZ(i, 0.008 * Math.cos(ly * 42) - 0.005 * Math.abs(lx) * 35)
    }
    leafGeo.computeVertexNormals()
    const leafMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    })
    const rand = mulberry32(4492)
    const leafPalette = ['#ffaa46', '#ff8c3a', '#ffd26a', '#e8682c', '#ffc05c']
    const leafSpecs = Array.from({ length: 56 }, () => {
      const ang = rand() * Math.PI * 2
      const rad = 1.48 + rand() * 2.45
      return {
        ox: Math.cos(ang) * rad,
        oy: 0.45 + rand() * 2.75,
        oz: Math.sin(ang) * rad,
        speed: 0.8 + rand() * 1.3,
        spin: (rand() - 0.5) * 5.2,
        phase: rand() * Math.PI * 2,
        scale: 0.72 + rand() * 0.56,
        color: leafPalette[Math.floor(rand() * leafPalette.length)],
      }
    })
    return { mariFigure, mariGoldMat, leafGeo, leafMat, leafSpecs }
  }, [])

  useLayoutEffect(() => {
    const m = leavesRef.current
    if (m) {
      const col = new THREE.Color()
      leafSpecs.forEach((l, i) => {
        col.set(l.color)
        m.setColorAt(i, col)
      })
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
    return () => {
      mariFigure.root.traverse((node) => {
        if (node instanceof THREE.Mesh) node.geometry.dispose()
      })
      leafGeo.dispose()
      leafMat.dispose()
      void mariGoldMat
    }
  }, [mariFigure, mariGoldMat, leafGeo, leafMat, leafSpecs])

  useEffect(() => {
    triggerRef.current = (whisper: string, afterFlashback?: () => void) => {
      if (stateRef.current.active) return
      stateRef.current = {
        active: true,
        elapsed: 0,
        snapCueFired: false,
        req: { whisper, afterFlashback },
        clearWhisperDelay: -1,
      }
      runtime.holdControl('memory-flashback', true)
      useGame.getState().clearChapterCard()
      useGame.getState().showWhisper(whisper, 'love')
      audio.cue('memory')
    }
    return () => {
      triggerRef.current = null
      runtime.memoryFlashback = 0
      runtime.memoryGlitch = 0
      runtime.holdControl('memory-flashback', false)
    }
  }, [triggerRef])

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const gs = useGame.getState()
    if (gs.phase === 'paused') return

    const st = stateRef.current
    if (!st.active) {
      if (st.clearWhisperDelay > 0) {
        st.clearWhisperDelay -= dt
        if (st.clearWhisperDelay <= 0 && !gs.dialogue) {
          gs.clearWhisper()
        }
      }
      runtime.memoryFlashback = 0
      runtime.memoryGlitch = 0
      if (mariOuterRef.current) mariOuterRef.current.visible = false
      if (leavesRef.current) leavesRef.current.visible = false
      if (sunLightRef.current) sunLightRef.current.intensity = 0
      return
    }

    st.elapsed += dt
    const e = st.elapsed

    // Entry glitch spike (0..0.16s) + exit glitch spike (0.92..1.08s)
    let glitch = 0
    if (e < 0.16) glitch = e < 0.08 ? 1 : 1 - smoothstep((e - 0.08) / 0.08)
    else if (e >= 0.92 && e < 1.08) glitch = 1

    // ~0.86s warm golden-hour memory hold (0.08..0.94s), then violent snap back to rain
    let flashback = 0
    if (e < 0.08) flashback = clamp01(e / 0.08)
    else if (e <= 0.94) flashback = 1
    else flashback = 0

    if (e >= 0.93 && !st.snapCueFired) {
      st.snapCueFired = true
      audio.cue('crunch')
    }

    runtime.memoryGlitch = glitch
    runtime.memoryFlashback = flashback

    const px = runtime.playerPos.x
    const py = runtime.playerPos.y
    const pz = runtime.playerPos.z

    if (sunLightRef.current) {
      sunLightRef.current.position.set(px + 1.5, py + 3.2, pz + 1.2)
      sunLightRef.current.intensity = flashback * 34
    }

    if (mariOuterRef.current) {
      mariOuterRef.current.visible = flashback > 0.01
      if (flashback > 0.01) {
        const fwdX = -Math.sin(runtime.camYaw)
        const fwdZ = -Math.cos(runtime.camYaw)
        const rightX = -fwdZ
        const rightZ = fwdX
        const mx = px + rightX * 0.94 + fwdX * 0.36
        const mz = pz + rightZ * 0.94 + fwdZ * 0.36
        const my = stormHeight(mx, mz)
        mariOuterRef.current.position.set(mx, my, mz)
        mariOuterRef.current.rotation.y = Math.atan2(px - mx, pz - mz) - 0.25
        const t = state.clock.elapsedTime
        mariFigure.pose(t, 0, 0, 0)
        mariFigure.head.rotation.y -= 0.22
        mariFigure.head.rotation.z += Math.sin(t * 2.4) * 0.04
      }
    }

    if (leavesRef.current) {
      leavesRef.current.visible = flashback > 0.01
      if (flashback > 0.01) {
        const t = state.clock.elapsedTime
        const camPos = state.camera.position
        for (let i = 0; i < leafSpecs.length; i++) {
          const l = leafSpecs[i]
          const lx = px + l.ox + Math.sin(t * l.speed + l.phase) * 0.38
          const ly = py + ((l.oy - e * 0.85 * l.speed + 3.2) % 3.2)
          const lz = pz + l.oz + Math.cos(t * l.speed * 0.9 + l.phase) * 0.38
          const camDist = Math.hypot(lx - camPos.x, ly - camPos.y, lz - camPos.z)
          const camClear = smoothstep((camDist - 1.35) / 0.85)
          dummy.position.set(lx, ly, lz)
          dummy.rotation.set(t * l.spin, t * l.spin * 0.7, Math.sin(t * 2 + l.phase) * 0.6)
          dummy.scale.setScalar(l.scale * flashback * camClear)
          dummy.updateMatrix()
          leavesRef.current.setMatrixAt(i, dummy.matrix)
        }
        leavesRef.current.instanceMatrix.needsUpdate = true
      }
    }

    if (e >= 1.08) {
      const doneReq = st.req
      st.active = false
      st.req = null
      st.clearWhisperDelay = doneReq?.afterFlashback ? -1 : 1.4
      runtime.memoryFlashback = 0
      runtime.memoryGlitch = 0
      runtime.holdControl('memory-flashback', false)
      if (mariOuterRef.current) mariOuterRef.current.visible = false
      if (leavesRef.current) leavesRef.current.visible = false
      if (sunLightRef.current) sunLightRef.current.intensity = 0
      if (doneReq?.afterFlashback) {
        gs.clearWhisper()
        doneReq.afterFlashback()
      }
    }
  })

  return (
    <group>
      <pointLight ref={sunLightRef} color="#ffc26e" intensity={0} distance={26} decay={1.4} position={[0, 3, 0]} />
      <group ref={mariOuterRef} visible={false}>
        <group rotation={[0, Math.PI, 0]} scale={0.93}>
          <primitive object={mariFigure.root} />
        </group>
        <Glint position={[0, 1.35, 0]} color="#ffd58c" size={2.8} intensity={0.75} />
      </group>
      <instancedMesh
        ref={leavesRef}
        args={[undefined, undefined, leafSpecs.length]}
        geometry={leafGeo}
        material={leafMat}
        castShadow={false}
        frustumCulled={false}
        visible={false}
        renderOrder={11}
      />
    </group>
  )
})

const RainyOverlookTerrace = memo(function RainyOverlookTerrace() {
  const mats = useMemo(
    () => ({
      stone: storybook({ color: '#39424f', roughness: 0.72, metalness: 0.08, rim: 0.42, rimColor: '#9db8d6' }),
      coping: storybook({ color: '#4c5766', roughness: 0.58, metalness: 0.12, rim: 0.5, rimColor: '#b0cae6' }),
      iron: storybook({ color: '#242b34', roughness: 0.42, metalness: 0.62, rim: 0.45, rimColor: '#98b4d4' }),
      slabWet: storybook({
        color: '#252e3a',
        roughness: 0.16,
        metalness: 0.32,
        rim: 0.65,
        rimColor: '#90b0d4',
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    }),
    [],
  )

  useColliders(
    () => [
      // North overlook stone parapet (Rowan walks right up to z = -99.2 cleanly).
      { kind: 'box', x: 0, z: -100.7, hw: 10.6, hd: 0.38, rot: 0, noCam: true },
      // East & west terrace wing parapets.
      { kind: 'box', x: -10.5, z: -96.0, hw: 0.35, hd: 5.0, rot: 0, noCam: true },
      { kind: 'box', x: 10.5, z: -96.0, hw: 0.35, hd: 5.0, rot: 0, noCam: true },
    ],
    [],
  )

  return (
    <group position={[0, OVERLOOK_Y, 0]}>
      {/* Rain-slicked terrace stone deck inlay */}
      <mesh
        geometry={geo.plane()}
        material={mats.slabWet}
        position={[0, 0.03, -95.8]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[19.6, 8.8, 1]}
        receiveShadow
        renderOrder={2}
      />

      {/* Northern stone parapet wall + heavy coping + low iron overlook guardrail */}
      <mesh geometry={geo.softBox(0.04)} material={mats.stone} position={[0, 0.42, -100.4]} scale={[21.2, 0.92, 0.58]} receiveShadow />
      <mesh geometry={geo.softBox(0.04)} material={mats.coping} position={[0, 0.9, -100.4]} scale={[21.6, 0.14, 0.72]} receiveShadow />
      {/* Iron rail perched atop the stone wall */}
      <mesh geometry={geo.box()} material={mats.iron} position={[0, 1.24, -100.4]} scale={[20.6, 0.06, 0.06]} />
      {[-9.5, -6.4, -3.2, 0, 3.2, 6.4, 9.5].map((x) => (
        <group key={x}>
          <mesh geometry={geo.box()} material={mats.iron} position={[x, 1.08, -100.4]} scale={[0.06, 0.32, 0.06]} />
          {Math.abs(x) === 9.5 || Math.abs(x) === 6.4 ? (
            <mesh geometry={geo.softBox(0.05)} material={mats.stone} position={[x, 0.58, -100.4]} scale={[0.88, 1.22, 0.88]} />
          ) : null}
        </group>
      ))}

      {/* Flanking wing walls */}
      {[-10.35, 10.35].map((x) => (
        <group key={x}>
          <mesh geometry={geo.softBox(0.04)} material={mats.stone} position={[x, 0.42, -95.8]} scale={[0.56, 0.9, 9.6]} receiveShadow />
          <mesh geometry={geo.softBox(0.04)} material={mats.coping} position={[x, 0.89, -95.8]} scale={[0.7, 0.14, 9.9]} />
        </group>
      ))}

      <DistantParkLights />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Rainy Overlook Ending Camera Pullback Driver
 * ──────────────────────────────────────────────────────────────────────────── */

function OverlookEndingDriver({
  stage,
  onReadyForCard,
}: {
  stage: 'idle' | 'dialogue' | 'pullback'
  onReadyForCard: () => void
}) {
  const elapsed = useRef(0)
  const cardFired = useRef(false)
  const fadeStartedRef = useRef(false)
  const cbRef = useRef(onReadyForCard)
  cbRef.current = onReadyForCard

  useLayoutEffect(() => {
    return () => {
      if (fadeStartedRef.current) {
        useGame.getState().setFade(0)
      }
    }
  }, [])

  useEffect(() => {
    if (stage !== 'pullback') {
      elapsed.current = 0
      cardFired.current = false
      if (fadeStartedRef.current) {
        fadeStartedRef.current = false
        useGame.getState().setFade(0)
      }
    }
  }, [stage])

  useFrame((_, rawDt) => {
    if (stage !== 'pullback') return
    const dt = Math.min(rawDt, 0.05)
    elapsed.current += dt

    // Turn Rowan gently north so he stands looking out across the mist in his Nightloop hoodie.
    runtime.playerFacing = dampAngle(runtime.playerFacing, Math.PI, 4.5, dt)

    const px = runtime.playerPos.x
    const py = runtime.playerPos.y
    const pz = runtime.playerPos.z

    // Slow poetic camera pullback & soft orbit behind Rowan's black hoodie in the falling rain.
    const drift = clamp01(elapsed.current / 9.5)
    const eased = smoothstep(drift)
    const orbitAngle = lerp(0.18, -0.22, eased)
    const backDist = lerp(3.4, 7.6, eased)
    const camX = px + Math.sin(orbitAngle) * backDist
    const camY = py + lerp(1.68, 3.05, eased)
    const camZ = pz + Math.cos(orbitAngle) * backDist

    director.hold({
      pos: [camX, camY, camZ],
      look: [px * 0.4, py + lerp(1.22, 1.38, eased), pz - lerp(6.0, 18.0, eased)],
      duration: 1.6,
      fov: 48,
    })

    if (elapsed.current >= 1.0) {
      fadeStartedRef.current = true
      useGame.getState().setFade(clamp01((elapsed.current - 1.0) / 1.6))
    }

    if (!cardFired.current && elapsed.current >= 1.8) {
      cardFired.current = true
      cbRef.current()
    }
  })

  return null
}

/* ────────────────────────────────────────────────────────────────────────────
 * Main Level 3 Scene — The Storm Road (Elmsworth, in the Rain)
 * ──────────────────────────────────────────────────────────────────────────── */

const STREETLAMP_LAYOUT: Array<{
  z: number
  side: -1 | 1
  x?: number
  rot?: number
  emitLight?: boolean
  dieRadius?: number
}> = [
  { z: 75.5, side: 1, emitLight: true, dieRadius: 10.6 }, // first dying trail lantern ahead of spawn
  { z: 56.0, side: -1, dieRadius: 11.2 },
  { x: -35.8, z: 36.8, side: -1, rot: 0.9, emitLight: true, dieRadius: 9.2 }, // sputtering lamp over wet lunch bench
  { x: -49.5, z: 70.0, side: 1, rot: -1.4, dieRadius: 11.2 },
  { x: -57.2, z: 51.0, side: -1, rot: 0, dieRadius: 11.2 },
  { x: 25.0, z: 27.6, side: 1, rot: Math.PI / 2, dieRadius: 11.2 },
  { x: 43.8, z: 6.5, side: -1, rot: 0, dieRadius: 11.2 },
  { z: 12.0, side: -1, dieRadius: 11.2 },
  { z: -22.0, side: 1, dieRadius: 11.2 },
  { z: -36.5, side: -1, dieRadius: 11.2 },
  { z: -56.0, side: 1, dieRadius: 11.2 },
  { z: -74.0, side: -1, dieRadius: 11.2 },
  { z: -98.8, side: -1, emitLight: true, dieRadius: 8.5 }, // last dying overlook lamp
]

const TELEGRAPH_Z = [86, 66, 46, 26, 6, -18, -42, -62, -82]

const STORM_CONE_SPECS = [
  { id: 'scone-1', x: -1.45, z: -1.25, yaw: 0.12 },
  { id: 'scone-2', x: 0.95, z: -1.55, yaw: -0.25 },
  { id: 'scone-3', x: -5.1, z: -37.2, yaw: 0.4 },
  { id: 'scone-4', x: -6.8, z: -38.8, yaw: -0.15 },
  { id: 'scone-5', x: -5.8, z: -40.3, yaw: 0.65 },
] as const

const STORM_CAN_SPECS = [
  { id: 'scan-1', x: 1.6, z: 56.0, yaw: 0.3 },
  { id: 'scan-2', x: -38.0, z: 71.0, yaw: 1.4 },
  { id: 'scan-3', x: 12.0, z: 23.0, yaw: 2.2 },
  { id: 'scan-4', x: 35.0, z: -33.0, yaw: -0.6 },
  { id: 'scan-5', x: 1.2, z: -52.0, yaw: 0.9 },
] as const

const STORM_BRANCH_SPECS = [
  { id: 'sbranch-1', x: -2.6, z: 42.0, yaw: 0.7 },
  { id: 'sbranch-2', x: -53.0, z: 44.0, yaw: -0.8 },
  { id: 'sbranch-3', x: 46.5, z: -18.0, yaw: 1.2 },
  { id: 'sbranch-4', x: 2.2, z: -58.0, yaw: -0.4 },
] as const

/** Verlet utility powerlines spanning all Elmsworth telegraph poles in 1 instanced draw call. */
const StormVerletPowerlines = memo(function StormVerletPowerlines({
  poles,
  height = 7.4,
}: {
  poles: [number, number, number][]
  height?: number
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const upVec = useMemo(() => new THREE.Vector3(0, 1, 0), [])
  const segDir = useMemo(() => new THREE.Vector3(), [])
  const segMid = useMemo(() => new THREE.Vector3(), [])
  const segQuat = useMemo(() => new THREE.Quaternion(), [])
  const mat = useMemo(
    () => storybook({ color: '#1b1d24', roughness: 0.84, metalness: 0.16, rim: 0.12 }),
    [],
  )

  const cables = useMemo(() => {
    const out: VerletCable[] = []
    for (let i = 0; i < poles.length - 1; i++) {
      const a = poles[i]
      const b = poles[i + 1]
      for (const xOff of [-0.62, 0.62]) {
        out.push(
          new VerletCable(
            [a[0] + xOff, a[1] + height - 0.5, a[2]],
            [b[0] + xOff, b[1] + height - 0.5, b[2]],
            8,
            1.024,
            0.986,
          ),
        )
      }
    }
    return out
  }, [poles, height])

  const totalSegments = cables.length * 8

  useFrame((state, rawDt) => {
    const mesh = meshRef.current
    if (!mesh || useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const wind = runtime.headwind
    const reduce = useGame.getState().settings.reduceMotion
    const gx = (Math.sin(t * 0.85) * 0.85 + 0.6) * (0.45 + wind * 2.9) * (reduce ? 0.35 : 1)
    const gz = (Math.cos(t * 0.62) * 0.45 + 0.25) * (0.45 + wind * 2.6) * (reduce ? 0.35 : 1)

    let inst = 0
    for (let sIdx = 0; sIdx < cables.length; sIdx++) {
      const nodes = cables[sIdx].step(dt, gx, gz, sIdx * 1.13)
      for (let seg = 0; seg < nodes.length - 1; seg++) {
        const a = nodes[seg]
        const b = nodes[seg + 1]
        segMid.addVectors(a, b).multiplyScalar(0.5)
        segDir.subVectors(b, a)
        const len = segDir.length() || 0.01
        segDir.multiplyScalar(1 / len)
        segQuat.setFromUnitVectors(upVec, segDir)
        dummy.position.copy(segMid)
        dummy.quaternion.copy(segQuat)
        dummy.scale.set(0.022, len, 0.022)
        dummy.updateMatrix()
        mesh.setMatrixAt(inst++, dummy.matrix)
      }
    }
    mesh.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, totalSegments]}
      geometry={geo.cylinder(5)}
      material={mat}
      castShadow={false}
      frustumCulled={false}
    />
  )
})

/**
 * Interactive 60 FPS Elmsworth road physics: reflective traffic cones, rolling cans,
 * storm-snapped branches pushed by headwind gusts & Rowan's sneakers, plus
 * pooling rain ripple wakes under every step along the wet road.
 */
const StormRoadPhysicsProps = memo(function StormRoadPhysicsProps() {
  const coneRefs = useRef<(THREE.Group | null)[]>([])
  const canRefs = useRef<(THREE.Group | null)[]>([])
  const branchRefs = useRef<(THREE.Group | null)[]>([])
  const wakeMeshRef = useRef<THREE.InstancedMesh>(null)
  const wakePool = useRef(Array.from({ length: 18 }, () => ({ x: 0, y: 0, z: 0, age: 1 })))
  const wakeCursor = useRef(0)
  const stepDist = useRef(0)
  const prevX = useRef(runtime.playerPos.x)
  const prevZ = useRef(runtime.playerPos.z)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const impactCooldown = useRef(0)

  const mats = useMemo(
    () => ({
      cone: storybook({ color: '#de5522', roughness: 0.44, metalness: 0.08, rim: 0.36 }),
      stripe: glow('#e6edf5', 0.42, false),
      base: storybook({ color: '#171a20', roughness: 0.88, rim: 0.1 }),
      can: storybook({ color: '#a8b7c6', roughness: 0.28, metalness: 0.74, rim: 0.54 }),
      branch: storybook({ color: '#2b211a', roughness: 0.9, rim: 0.16 }),
    }),
    [],
  )
  const wakeGeo = useMemo(() => {
    const g = new THREE.RingGeometry(0.28, 0.44, 14)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])
  const wakeMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#b6cce6'),
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        toneMapped: false,
      }),
    [],
  )
  useLayoutEffect(
    () => () => {
      wakeGeo.dispose()
      wakeMat.dispose()
    },
    [wakeGeo, wakeMat],
  )

  const obstacles = useMemo<RigidObstacle[]>(
    () => [
      { kind: 'box', x: BOARDWALK_DECK.position[0], z: BOARDWALK_DECK.position[2], hw: 1.5, hd: 7.2 },
      { kind: 'circle', x: ELMSWORTH_SIGN_X, z: ELMSWORTH_SIGN_Z, r: 0.4 },
      { kind: 'box', x: LUNCH_BENCH_X, z: LUNCH_BENCH_Z, hw: 0.8, hd: 1.2 },
      { kind: 'box', x: BUS_SHELTER_X, z: BUS_SHELTER_Z, hw: 1.8, hd: 0.8 },
      { kind: 'box', x: ALLEY_PROP_POS[0], z: ALLEY_PROP_POS[2], hw: 0.8, hd: 0.5 },
    ],
    [],
  )

  const world = useMemo(
    () =>
      new RigidPropWorld(
        [
          ...STORM_CONE_SPECS.map((s) => ({ ...s, kind: 'cone' as const })),
          ...STORM_CAN_SPECS.map((s) => ({ ...s, kind: 'can' as const })),
          ...STORM_BRANCH_SPECS.map((s) => ({ ...s, kind: 'branch' as const })),
        ],
        { minX: -72, maxX: 60, minZ: -86, maxZ: 94 },
        obstacles,
      ),
    [obstacles],
  )

  useFrame((state, rawDt) => {
    if (useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const wind = runtime.headwind
    const reduce = useGame.getState().settings.reduceMotion

    const gx = Math.sin(t * 0.72) * (0.4 + wind * 2.1) * (reduce ? 0.35 : 1)
    const gz = (0.35 + wind * 2.55) * (reduce ? 0.35 : 1)
    foliagePhysicsUniforms.uPhysGustVec.value.set(gx * 0.65, gz * 0.65)

    const res = world.step(dt, runtime.playerPos, gx, gz)
    impactCooldown.current = Math.max(0, impactCooldown.current - dt)
    if (res.maxImpact > 1.2 && impactCooldown.current <= 0) {
      impactCooldown.current = 0.38
      audio.cue('crunch')
    }

    let koi = 0
    let cai = 0
    let bri = 0
    for (let i = 0; i < world.bodies.length; i++) {
      const b = world.bodies[i]
      const gy = stormHeight(b.x, b.z)
      if (b.kind === 'cone') {
        const node = coneRefs.current[koi++]
        if (node) {
          node.position.set(b.x, gy + (b.tipped > 0.45 ? 0.14 : 0), b.z)
          node.rotation.order = 'YXZ'
          node.rotation.set(b.tipAngle, b.tipAxis, 0)
        }
      } else if (b.kind === 'can') {
        const node = canRefs.current[cai++]
        if (node) {
          node.position.set(b.x, gy + 0.04, b.z)
          node.rotation.set(0, b.yaw, b.x * 11 + b.z * 11)
        }
      } else {
        const node = branchRefs.current[bri++]
        if (node) {
          node.position.set(b.x, gy + 0.05, b.z)
          node.rotation.set(0.08, b.yaw, -0.05)
        }
      }
    }

    // Footstep puddle splash ripples along wet Elmsworth asphalt & sidewalks.
    const wm = wakeMeshRef.current
    if (wm) {
      const px = runtime.playerPos.x
      const pz = runtime.playerPos.z
      const moved = Math.hypot(px - prevX.current, pz - prevZ.current)
      prevX.current = px
      prevZ.current = pz
      const onRoad = isPavedOrSidewalk(px, pz) && pz > -98
      if (onRoad && moved < 1.8) {
        stepDist.current += moved
        if (stepDist.current >= 0.62) {
          stepDist.current = 0
          const slot = wakePool.current[wakeCursor.current % wakePool.current.length]
          wakeCursor.current = (wakeCursor.current + 1) % wakePool.current.length
          const side = (wakeCursor.current % 2 === 0 ? -1 : 1) * 0.13
          slot.x = px + Math.cos(runtime.playerFacing) * side
          slot.z = pz - Math.sin(runtime.playerFacing) * side
          slot.y = stormHeight(slot.x, slot.z) + 0.045
          slot.age = 0
        }
      }

      for (let i = 0; i < wakePool.current.length; i++) {
        const w = wakePool.current[i]
        w.age = Math.min(1, w.age + dt * 1.75)
        if (w.age >= 1) {
          dummy.position.set(0, -25, 0)
          dummy.scale.setScalar(0.0001)
        } else {
          const s = 0.22 + w.age * 0.92
          const fade = Math.sin((1 - w.age) * Math.PI * 0.5)
          dummy.position.set(w.x, w.y, w.z)
          dummy.scale.set(s * fade, 1, s * fade)
        }
        dummy.rotation.set(0, 0, 0)
        dummy.updateMatrix()
        wm.setMatrixAt(i, dummy.matrix)
      }
      wm.instanceMatrix.needsUpdate = true
    }
  })

  return (
    <group>
      {STORM_CONE_SPECS.map((c, idx) => (
        <group
          key={c.id}
          ref={(node) => {
            coneRefs.current[idx] = node
          }}
          position={[c.x, stormHeight(c.x, c.z), c.z]}
        >
          <mesh geometry={geo.softBox(0.02)} material={mats.base} position={[0, 0.02, 0]} scale={[0.38, 0.04, 0.38]} castShadow />
          <mesh geometry={geo.cone(10)} material={mats.cone} position={[0, 0.34, 0]} scale={[0.14, 0.64, 0.14]} castShadow />
          <mesh geometry={geo.cone(10)} material={mats.stripe} position={[0, 0.44, 0]} scale={[0.095, 0.12, 0.095]} />
        </group>
      ))}
      {STORM_CAN_SPECS.map((c, idx) => (
        <group
          key={c.id}
          ref={(node) => {
            canRefs.current[idx] = node
          }}
          position={[c.x, stormHeight(c.x, c.z) + 0.04, c.z]}
        >
          <mesh geometry={geo.cylinder(8)} material={mats.can} rotation={[0, 0, Math.PI / 2]} scale={[0.036, 0.125, 0.036]} castShadow />
        </group>
      ))}
      {STORM_BRANCH_SPECS.map((b, idx) => (
        <group
          key={b.id}
          ref={(node) => {
            branchRefs.current[idx] = node
          }}
          position={[b.x, stormHeight(b.x, b.z) + 0.05, b.z]}
        >
          <mesh geometry={geo.cylinder(7)} material={mats.branch} rotation={[0, 0, Math.PI / 2]} scale={[0.055, 0.92, 0.055]} castShadow />
          <mesh geometry={geo.cylinder(6)} material={mats.branch} position={[0.16, 0.02, 0.12]} rotation={[Math.PI / 2, 0, -0.55]} scale={[0.032, 0.38, 0.032]} />
        </group>
      ))}
      <instancedMesh
        ref={wakeMeshRef}
        args={[undefined, undefined, 18]}
        geometry={wakeGeo}
        material={wakeMat}
        castShadow={false}
        frustumCulled={false}
        renderOrder={5}
      />
    </group>
  )
})

/** Tracks Harbor Park 7-memory discovery progress, nearest compass objective, and overlook warp bypass. */
function HarborParkMissionDriver({
  discoveredRef,
  overlookStageRef,
  overlookWarpUnlockedRef,
  onWarpUnlockOverlook,
}: {
  discoveredRef: React.MutableRefObject<Record<string, boolean>>
  overlookStageRef: React.MutableRefObject<'idle' | 'dialogue' | 'pullback'>
  overlookWarpUnlockedRef: React.MutableRefObject<boolean>
  onWarpUnlockOverlook: () => void
}) {
  const objectiveVec = useMemo(() => new THREE.Vector3(), [])
  const warpCbRef = useRef(onWarpUnlockOverlook)
  warpCbRef.current = onWarpUnlockOverlook

  useEffect(
    () => () => {
      runtime.missionProgressText = null
      runtime.objective = null
      runtime.objectiveLabel = null
    },
    [],
  )

  useFrame(() => {
    const px = runtime.playerPos.x
    const pz = runtime.playerPos.z

    if (pz < -88 && !overlookWarpUnlockedRef.current) {
      overlookWarpUnlockedRef.current = true
      warpCbRef.current()
    }

    const disc = discoveredRef.current
    let found = 0
    let nearest: HarborReminderDef | null = null
    let nearestDistSq = Infinity

    for (let i = 0; i < HARBOR_REMINDERS.length; i++) {
      const r = HARBOR_REMINDERS[i]
      if (disc[r.id]) {
        found += 1
        continue
      }
      const dx = r.pos[0] - px
      const dz = r.pos[2] - pz
      const d2 = dx * dx + dz * dz
      if (d2 < nearestDistSq) {
        nearestDistSq = d2
        nearest = r
      }
    }

    const allFound = found >= HARBOR_REMINDERS.length
    const unlocked = allFound || overlookWarpUnlockedRef.current

    if (overlookStageRef.current !== 'idle' || (unlocked && pz <= -88)) {
      runtime.missionProgressText = null
    } else {
      runtime.missionProgressText = `Harbor Park memories · ${found} / ${HARBOR_REMINDERS.length}`
    }

    if (overlookStageRef.current !== 'idle') {
      runtime.objective = null
      runtime.objectiveLabel = null
      return
    }

    if (unlocked || !nearest) {
      objectiveVec.set(OVERLOOK_RAIL_POS[0], OVERLOOK_RAIL_POS[1], OVERLOOK_RAIL_POS[2])
      runtime.objective = objectiveVec
      runtime.objectiveLabel = 'the rainy overlook'
    } else {
      objectiveVec.set(nearest.pos[0], nearest.pos[1], nearest.pos[2])
      runtime.objective = objectiveVec
      runtime.objectiveLabel = nearest.label
    }
  })

  return null
}

export function StormRoadScene() {
  const dialogue = useGame((s) => s.dialogue)

  const [completedBeats, setCompletedBeats] = useState<Record<string, boolean>>({})
  const [bridgeWitnessed, setBridgeWitnessed] = useState(false)
  const [overlookWarpUnlocked, setOverlookWarpUnlocked] = useState(false)
  const [overlookStage, setOverlookStage] = useState<'idle' | 'dialogue' | 'pullback'>('idle')

  const completedBeatsRef = useRef(0)
  const discoveredRef = useRef<Record<string, boolean>>({})
  const overlookStageRef = useRef<'idle' | 'dialogue' | 'pullback'>('idle')
  const overlookWarpUnlockedRef = useRef(false)
  const lightningPulseRef = useRef(0)
  const lightningLevelRef = useRef(0)
  const wearinessSpikeRef = useRef(0)
  const flashbackTriggerRef = useRef<((whisper: string, afterFlashback?: () => void) => void) | null>(null)

  const foundMemoryCount = HARBOR_REMINDERS.reduce((acc, r) => acc + (completedBeats[r.id] ? 1 : 0), 0)
  const overlookUnlocked = foundMemoryCount >= HARBOR_REMINDERS.length || overlookWarpUnlocked

  completedBeatsRef.current = foundMemoryCount
  discoveredRef.current = completedBeats
  overlookStageRef.current = overlookStage

  const markBeat = useCallback((id: string) => {
    setCompletedBeats((prev) => (prev[id] ? prev : { ...prev, [id]: true }))
  }, [])

  const triggerMemory = useCallback((whisper: string, afterFlashback?: () => void) => {
    if (flashbackTriggerRef.current) {
      flashbackTriggerRef.current(whisper, afterFlashback)
    } else {
      afterFlashback?.()
    }
  }, [])

  // Opening settle looking past Rowan's matte Nightloop hoodie into Harbor Park's pitch darkness.
  useSceneIntro(() => {
    useGame.getState().showChapterCard('HARBOR PARK.', 'TOTAL DARKNESS')
    const sy = stormHeight(0, SPAWN_Z)
    void director.play(
      [
        { pos: [2.4, sy + 3.6, SPAWN_Z + 6.8], look: [-1.5, sy + 1.3, SPAWN_Z - 24], duration: 0.1 },
        { pos: [0.85, sy + 2.05, SPAWN_Z + 4.4], look: [0, sy + 1.15, SPAWN_Z - 7], duration: 2.7, ease: 'smoother' },
      ],
      { skipAfter: 0.5 },
    )
  }, 0.3)

  // Transition cleanly from the 'storm.overlook' dialogue into the Rainy Overlook pullback & closing card.
  useEffect(() => {
    if (overlookStage !== 'dialogue') return
    if (dialogue !== null) return
    runtime.holdControl('storm-overlook-end', true)
    runtime.stormEndingActive = true
    setOverlookStage('pullback')
  }, [overlookStage, dialogue])

  // Clean up hold/director/mission if the player exits the scene.
  useEffect(() => {
    return () => {
      director.hold(null)
      runtime.holdControl('storm-overlook-end', false)
      runtime.holdControl('memory-flashback', false)
      runtime.stormEndingActive = false
      runtime.memoryFlashback = 0
      runtime.memoryGlitch = 0
      runtime.missionProgressText = null
    }
  }, [])

  // Generate heavy, suffocating dark woods closing in tightly around Harbor Park's blocks & ravine.
  const { bareTrees, autumnTrees, spruceTrees, turnoffWarmTrees } = useMemo(() => {
    const rand = mulberry32(6143)
    const bareTrees: TreeSpec[] = []
    const autumnTrees: TreeSpec[] = []
    const spruceTrees: TreeSpec[] = []

    for (let i = 0; i < 1450; i++) {
      const x = (rand() - 0.5) * 164
      const z = 104 - rand() * 204
      if (subdivisionRoadDist(x, z) < 5.8) continue
      if (minDrivewayDist(x, z) < 3.6) continue
      if (inSubdivisionHouseFootprint(x, z, 2.8)) continue
      if (Math.hypot(x - BUS_SHELTER_X, z - BUS_SHELTER_Z) < 4.5) continue
      if (Math.hypot(x - ALLEY_PROP_POS[0], z - ALLEY_PROP_POS[2]) < 5.0) continue
      if (Math.hypot(x - WAYSIDE_CROSS_POS[0], z - WAYSIDE_CROSS_POS[2]) < 4.5) continue
      if (Math.hypot(x + 63.2, z - 48.2) < 4.6) continue
      if (Math.hypot(x - LUNCH_BENCH_X, z - LUNCH_BENCH_Z) < 4.0) continue
      // Preserve a distant creek-bridge vista corridor toward Alder Hill (-14, -136).
      if (z < 2 && Math.abs(x - (0.8 + (-14.8) * ((-3.2 - z) / 132.8))) < 8.6) continue
      if (z < -85 && Math.abs(x) < 16.5) continue // keep overlook vista clear
      if (Math.abs(z - creekCenterZ(x)) < 5.6) continue // keep creek water clear
      if (distToPath(x, z, TURNOFF_PATH).dist < 4.0) continue

      const roll = rand()
      const spec: TreeSpec = {
        x,
        z,
        y: stormHeight(x, z),
        scale: 0.85 + rand() * 1.05,
        rotation: rand() * Math.PI * 2,
        style: roll > 0.68 ? 'bare' : roll > 0.28 ? 'roadside' : 'pine',
      }
      if (spec.style === 'bare') {
        if (bareTrees.length < 250) bareTrees.push(spec)
      } else if (spec.style === 'pine') {
        if (spruceTrees.length < 170) spruceTrees.push(spec)
      } else if (autumnTrees.length < 280) {
        autumnTrees.push(spec)
      }
    }

    // Subtle lingering autumn trees glimpsed past the storm-blocked park turnoff.
    const turnoffWarmTrees: TreeSpec[] = [
      { x: -16.0, z: -38.8, y: stormHeight(-16.0, -38.8), scale: 1.05, rotation: 0.7, style: 'round' },
      { x: -19.2, z: -47.4, y: stormHeight(-19.2, -47.4), scale: 1.15, rotation: 2.1, style: 'round' },
      { x: -23.8, z: -41.5, y: stormHeight(-23.8, -41.5), scale: 1.0, rotation: 4.0, style: 'round' },
    ]

    return { bareTrees, autumnTrees, spruceTrees, turnoffWarmTrees }
  }, [])

  const telegraphPositions = useMemo<[number, number, number][]>(
    () =>
      TELEGRAPH_Z.map((z) => {
        const x = roadCenterX(z) - 6.8
        return [x, stormHeight(x, z), z]
      }),
    [],
  )

  const overlookRampGuards = useMemo(() => {
    const left: [number, number][] = []
    const right: [number, number][] = []
    for (let z = -78; z >= -91; z -= 3.25) {
      const rx = roadCenterX(z)
      left.push([rx - 5.9, z])
      right.push([rx + 5.9, z])
    }
    return { left, right }
  }, [])

  const acceptVergeGrass = useCallback((x: number, z: number) => {
    if (z < -88) return false
    if (Math.abs(z - creekCenterZ(x)) < 5.2) return false
    if (distToPath(x, z, TURNOFF_PATH).dist < 2.2) return false
    if (inSubdivisionHouseFootprint(x, z, 0.8)) return false
    if (signedRectDist(x, z, -63.0, 50.4, 3.2, 3.6) < 0) return false
    const streetD = subdivisionRoadDist(x, z)
    // Overgrown weeds sprouting through sidewalk/gutter cracks + deep verge/lawn grass
    const crackWeeds = streetD >= 3.25 && streetD <= 4.15 && fbm(x * 0.45, z * 0.45, 2) > 0.44
    return crackWeeds || (streetD >= 5.2 && minDrivewayDist(x, z) >= 2.3)
  }, [])

  const acceptCreekReeds = useCallback((x: number, z: number) => {
    const dz = Math.abs(z - creekCenterZ(x))
    if (dz < 3.6 || dz > 7.2) return false
    if (x > -2.5 && x < 7.2) return false // keep bridge & boardwalk clear
    if (x > 44.0 && x < 51.2) return false // keep East Culvert bridge clear
    return Math.abs(x) < 76
  }, [])

  const acceptStormRocks = useCallback((x: number, z: number) => {
    if (z < -88 && Math.abs(x) < 13) return false
    if (isPavedOrSidewalk(x, z)) return false
    if (inSubdivisionHouseFootprint(x, z, 2.2)) return false
    if (subdivisionYardMask(x, z) > 0.35) return false
    if (distToPath(x, z, TURNOFF_PATH).dist < 3.4) return false
    return Math.abs(x) < 74
  }, [])

  const acceptStormLogs = useCallback((x: number, z: number) => {
    if (z < -86) return false
    if (Math.abs(z - creekCenterZ(x)) < 6.0) return false
    if (isPavedOrSidewalk(x, z)) return false
    if (inSubdivisionHouseFootprint(x, z, 2.4)) return false
    if (subdivisionYardMask(x, z) > 0.3) return false
    if (distToPath(x, z, TURNOFF_PATH).dist < 4.0) return false
    return Math.abs(x) < 72
  }, [])

  const handleTriggerStart = useCallback(() => {
    useGame.getState().startDialogue(getDialogue('storm.start'))
  }, [])

  const handleInspectElmsworthSign = useCallback(() => {
    markBeat('elmsworthSign')
    triggerMemory('only a few steps behind', () => {
      useGame.getState().startDialogue(getDialogue('storm.elmsworthSign'))
    })
  }, [markBeat, triggerMemory])

  const handleInspectCuldesac = useCallback(() => {
    markBeat('culdesac')
    triggerMemory('follow the porch light', () => {
      useGame.getState().startDialogue(getDialogue('storm.culdesac'))
    })
  }, [markBeat, triggerMemory])

  const handleInspectLunchBench = useCallback(() => {
    wearinessSpikeRef.current = Math.max(wearinessSpikeRef.current, 0.55)
    markBeat('lunchBench')
    triggerMemory('lunch by the pond?', () => {
      useGame.getState().startDialogue(getDialogue('storm.lunchBench'))
    })
  }, [markBeat, triggerMemory])

  const handleInspectFootprints = useCallback(() => {
    markBeat('footprints')
    triggerMemory('tell me how it works again', () => {
      useGame.getState().startDialogue(getDialogue('storm.footprints'))
    })
  }, [markBeat, triggerMemory])

  const handleInspectAlley = useCallback(() => {
    wearinessSpikeRef.current = 1
    markBeat('alley')
    triggerMemory('stay a little longer...', () => {
      useGame.getState().startDialogue(getDialogue('storm.alley'))
    })
  }, [markBeat, triggerMemory])

  const handleInspectBlockedTurnoff = useCallback(() => {
    wearinessSpikeRef.current = Math.max(wearinessSpikeRef.current, 0.72)
    markBeat('blockedTurnoff')
    triggerMemory('exactly as you are.', () => {
      useGame.getState().startDialogue(getDialogue('storm.blockedTurnoff'))
    })
  }, [markBeat, triggerMemory])

  const handleInspectBridge = useCallback(() => {
    markBeat('bridge')
    triggerMemory('you make this place feel like magic.', () => {
      if (!bridgeWitnessed) {
        lightningPulseRef.current = 1
        setBridgeWitnessed(true)
      }
      useGame.getState().startDialogue(getDialogue('storm.bridge'))
    })
  }, [bridgeWitnessed, markBeat, triggerMemory])

  const handleTaillightsDeparted = useCallback(() => {
    markBeat('taillights')
  }, [markBeat])

  const handleInspectOverlook = useCallback(() => {
    audio.cue('chime')
    markBeat('overlook')
    runtime.missionProgressText = null
    setOverlookStage('dialogue')
    useGame.getState().startDialogue(getDialogue('storm.overlook'))
  }, [markBeat])

  const handleLockedOverlookGate = useCallback(() => {
    if (overlookUnlocked) return
    useGame.getState().showToast(`Find all 7 Harbor Park memories first (${foundMemoryCount} / 7)`)
  }, [overlookUnlocked, foundMemoryCount])

  const handleSidewalkMemoryHoop = useCallback(() => {
    triggerMemory('stay a little longer...')
  }, [triggerMemory])

  const handleSidewalkMemorySteps = useCallback(() => {
    triggerMemory('lunch by the pond?')
  }, [triggerMemory])

  const handleSidewalkMemoryCharm = useCallback(() => {
    triggerMemory('follow the porch light')
  }, [triggerMemory])

  const handleWarpUnlockOverlook = useCallback(() => {
    setOverlookWarpUnlocked(true)
  }, [])

  const handleReadyForEndingCard = useCallback(() => {
    useGame.getState().setEndingActive(true)
  }, [])

  const dampNoteMat = useMemo(() => glow('#f0c8a8', 0.85), [])

  return (
    <SceneKit
      chapter="stormRoad"
      avatar="rowan"
      palette={palette}
      height={stormHeight}
      bounds={STORM_BOUNDS}
      spawn={{ position: [0, 0, SPAWN_Z], facing: Math.PI }}
      ambience="stormRoad"
      music="stormRoad"
      stars={0.04}
      wind={1.65}
      surface="asphalt"
      guideAfter={18}
      guideColor={palette.accentWarm}
      shadowRadius={36}
      mist={1.55}
      mistColor="#070c14"
      mistHeight={1.25}
      fogLayer={11}
      fogGround={0.92}
      volumetricLight={0.07}
      volumetricColor="#4c6482"
    >
      <CameraFraming distance={5.35} lookHeight={1.18} />

      {/* Live dynamic storm engine, mission guide & 1-second Wren memory flashback */}
      <StormAtmosphereDriver
        completedBeatsRef={completedBeatsRef}
        overlookStageRef={overlookStageRef}
        lightningPulseRef={lightningPulseRef}
        lightningLevelRef={lightningLevelRef}
        wearinessSpikeRef={wearinessSpikeRef}
      />
      <HarborParkMissionDriver
        discoveredRef={discoveredRef}
        overlookStageRef={overlookStageRef}
        overlookWarpUnlockedRef={overlookWarpUnlockedRef}
        onWarpUnlockOverlook={handleWarpUnlockOverlook}
      />
      <MemoryGlitchFlashback triggerRef={flashbackTriggerRef} />

      <DistantAlderHill />
      <StormMoodSpotlightsAndAreaLights />

      <OverlookEndingDriver stage={overlookStage} onReadyForCard={handleReadyForEndingCard} />

      {/* Wet dark Harbor Park subdivision terrain & rain-slicked road network */}
      <Terrain
        height={stormHeight}
        width={196}
        depth={280}
        center={[0, -14]}
        step={2}
        palette={palette}
        tint={stormTint}
        rockAt={0.78}
        rockColor="#2b3340"
      />
      <WetRoadSurface />
      <SuburbanNeighborhood />

      {/* Slanting rain sheets, ground puddle splash rings & wind-swept dead leaves */}
      <StormRain lightningLevelRef={lightningLevelRef} />
      <Particles
        kind="leaf"
        count={42}
        followPlayer
        center={[0, 1.8, 0]}
        size={[28, 5.2, 28]}
        colors={['#5f3723', '#734a27', '#4a3022', '#824d2a', '#3a2b22']}
        opacity={0.85}
        seed={919}
      />

      {/* Multi-layered rolling fog & mist hugging the road, creek ravine, and overlook abyss */}
      <DecayMistLayer />
      <MistRibbons
        count={14}
        center={[12, -1.1, CREEK_CENTER_Z]}
        size={[92, 1.4, 15]}
        color="#566b84"
        opacity={0.22}
        ribbonScale={[14, 7]}
        altitude={0.4}
        seed={712}
      />
      <MistRibbons
        count={18}
        center={[0, -7.2, -124]}
        size={[92, 4.2, 54]}
        color="#475c74"
        opacity={0.28}
        ribbonScale={[24, 13]}
        altitude={0.8}
        seed={733}
      />

      {/* Storm-swayed bare & rain-darkened autumn roadside trees (instanced, castShadow=false) */}
      <TreeField
        trees={bareTrees}
        palette={palette}
        style="bare"
        trunkColor="#242228"
        collide
        collideRadius={0.55}
        castShadow={false}
        sway={0.07}
      />
      <TreeField
        trees={autumnTrees}
        palette={palette}
        style="roadside"
        trunkColor="#2c2624"
        canopyPalette={STORM_AUTUMN_CANOPY}
        collide
        collideRadius={0.55}
        castShadow={false}
        sway={0.09}
      />
      <TreeField
        trees={spruceTrees}
        palette={palette}
        style="pine"
        trunkColor="#121318"
        canopyA="#0b1315"
        canopyB="#070c0e"
        collide
        collideRadius={0.55}
        castShadow={false}
        sway={0.07}
      />
      <TreeField
        trees={turnoffWarmTrees}
        palette={palette}
        style="round"
        trunkColor="#3d3028"
        canopyPalette={PARK_TURNOFF_CANOPY}
        collide={false}
        castShadow={false}
        sway={0.06}
      />

      {/* Massive dark overgrown grass, ferns, shrubs, creek reeds, rocks & logs */}
      <GrassField
        count={4200}
        center={[0, 0]}
        size={[164, 206]}
        height={stormHeight}
        accept={acceptVergeGrass}
        colorA="#151f1c"
        colorB="#0b1110"
        bladeHeight={0.5}
        sway={0.28}
        seed={601}
      />
      <FernField
        count={780}
        center={[0, -4]}
        size={[166, 206]}
        height={stormHeight}
        accept={acceptVergeGrass}
        color="#17261f"
        seed={604}
      />
      <BushField
        count={240}
        center={[0, -4]}
        size={[168, 206]}
        height={stormHeight}
        accept={acceptStormRocks}
        colorA="#101a18"
        colorB="#182420"
        collideAbove={99}
        sway={0.24}
        seed={605}
      />
      <Reeds
        count={260}
        center={[8, CREEK_CENTER_Z]}
        size={[144, 16]}
        height={stormHeight}
        accept={acceptCreekReeds}
        color="#1f2b25"
        seed={602}
      />
      <RockField
        count={128}
        center={[0, -4]}
        size={[164, 206]}
        height={stormHeight}
        accept={acceptStormRocks}
        color="#2a323b"
        scale={0.88}
        collide={false}
        seed={603}
      />
      <LogField
        count={36}
        center={[0, -4]}
        size={[164, 206]}
        height={stormHeight}
        accept={acceptStormLogs}
        seed={606}
      />
      {telegraphPositions.map((pos, i) => (
        <TelegraphPole
          key={i}
          position={pos}
          next={null}
          height={7.4}
        />
      ))}
      <StormVerletPowerlines poles={telegraphPositions} height={7.4} />
      <StormRoadPhysicsProps />
      <Guardrail points={overlookRampGuards.left} color="#6d7682" height={0.74} spacing={3.2} />
      <Guardrail points={overlookRampGuards.right} color="#6d7682" height={0.74} spacing={3.2} />

      {/* Dying Streetlamps — warm amber from afar, sputter down to cold slate-blue nearby */}
      {STREETLAMP_LAYOUT.map((lamp, idx) => {
        const isOverlook = lamp.z <= -92
        const x = lamp.x ?? (isOverlook ? -6.4 : roadCenterX(lamp.z) + lamp.side * 5.2)
        const y = isOverlook ? OVERLOOK_Y : stormHeight(x, lamp.z)
        const rot = lamp.rot ?? (lamp.side === 1 ? Math.PI : 0)
        return (
          <DyingStreetlamp
            key={idx}
            position={[x, y, lamp.z]}
            rotation={rot}
            height={isOverlook ? 4.8 : 6.6}
            dieRadius={lamp.dieRadius ?? 11.2}
            emitLight={Boolean(lamp.emitLight)}
            intensity={isOverlook ? 18 : 22}
          />
        )
      })}

      {/* ── Entry: Harbor Park Spawn ('storm.start') & Monument Sign ────── */}
      <Trigger position={[0, stormHeight(0, 86), 86]} radius={7.5} once onEnter={handleTriggerStart} />
      <HarborParkEntrySign position={[-5.8, stormHeight(-5.8, 79), 79]} />

      {/* ── Reminder 1/7: Harbor Ln & Mill Dr Streetcorner Sign ──────── */}
      <HarborParkStreetSign position={[ELMSWORTH_SIGN_X, stormHeight(ELMSWORTH_SIGN_X, ELMSWORTH_SIGN_Z), ELMSWORTH_SIGN_Z]} />
      <Interactable
        id="storm-elmsworth-sign"
        verb="inspect"
        label="the Harbor Park street sign"
        position={[ELMSWORTH_SIGN_X + 1.6, stormHeight(ELMSWORTH_SIGN_X + 1.6, ELMSWORTH_SIGN_Z), ELMSWORTH_SIGN_Z]}
        radius={3.0}
        onInteract={handleInspectElmsworthSign}
      />

      {/* ── Reminder 2/7: West Cul-de-Sac Porch & Mailbox ──────────────── */}
      <Glint
        position={[CULDESAC_PORCH_INTERACT_POS[0], CULDESAC_PORCH_INTERACT_POS[1] + 0.9, CULDESAC_PORCH_INTERACT_POS[2]]}
        color="#f0a87c"
        size={1.35}
        intensity={completedBeats.culdesac ? 0.25 : 0.72}
      />
      <Interactable
        id="storm-culdesac"
        verb="inspect"
        label="the cul-de-sac porch & mailbox"
        position={CULDESAC_PORCH_INTERACT_POS}
        radius={3.0}
        onInteract={handleInspectCuldesac}
      />

      {/* ── Reminder 3/7: Sputtering Cul-de-Sac Lamp & Wet Bench ('lunch by the pond') */}
      <Bench
        position={[LUNCH_BENCH_X, stormHeight(LUNCH_BENCH_X, LUNCH_BENCH_Z), LUNCH_BENCH_Z]}
        rotation={-0.38}
        color="#4b3d34"
      />
      <group position={[LUNCH_BENCH_X, stormHeight(LUNCH_BENCH_X, LUNCH_BENCH_Z) + 0.52, LUNCH_BENCH_Z]}>
        <mesh geometry={geo.softBox(0.02)} material={dampNoteMat} rotation={[0, 0.34, 0]} scale={[0.24, 0.02, 0.18]} />
        <Glint position={[0, 0.12, 0]} color="#f0a87c" size={1.15} intensity={0.72} />
      </group>
      <Interactable
        id="storm-lunch-bench"
        verb="inspect"
        label="the wet bench & damp note"
        position={LUNCH_BENCH_INTERACT_POS}
        radius={3.0}
        onInteract={handleInspectLunchBench}
      />

      {/* ── Reminder 4/7: Cold Bus Shelter, Cracked Phone & Splitting Footprints */}
      <SplittingFootprints />
      <Interactable
        id="storm-footprints"
        verb="inspect"
        label="the cold bus shelter & cracked phone"
        position={[FOOTPRINTS_INTERACT_X, stormHeight(FOOTPRINTS_INTERACT_X, FOOTPRINTS_INTERACT_Z), FOOTPRINTS_INTERACT_Z]}
        radius={3.0}
        onInteract={handleInspectFootprints}
      />

      {/* ── Reminder 5/7: Dark Alley Corner (Parked Car / Folded Map / Dead Flashlight) */}
      <Glint
        position={[ALLEY_PROP_POS[0], ALLEY_PROP_POS[1] + 0.72, ALLEY_PROP_POS[2]]}
        color="#d4cc6e"
        size={1.25}
        intensity={completedBeats.alley ? 0.28 : 0.74}
      />
      <Interactable
        id="storm-alley"
        verb="inspect"
        label="the dark alley corner"
        position={ALLEY_INTERACT_POS}
        radius={3.0}
        onInteract={handleInspectAlley}
      />

      {/* ── Reminder 6/7: Floodlit Wayside Wooden Cross ('asking for a sign') */}
      <Interactable
        id="storm-blocked-turnoff"
        verb="inspect"
        label="the floodlit wayside cross"
        position={BLOCKED_TURNOFF_INTERACT_POS}
        radius={3.0}
        onInteract={handleInspectBlockedTurnoff}
      />

      {/* ── Reminder 7/7: Misty Creek Footbridge & Storm-Blocked Alder Turnoff */}
      <WashedOutCreekCrossing bridgeWitnessed={bridgeWitnessed} />
      <BlockedParkTurnoff />
      <Interactable
        id="storm-bridge"
        verb="inspect"
        label="the washed-out footbridge"
        position={BRIDGE_INTERACT_POS}
        radius={3.0}
        onInteract={handleInspectBridge}
      />

      {/* ── 3 One-Shot Golden Sidewalk Memory Flashback Spots ──────────── */}
      <Trigger position={[-61.5, stormHeight(-61.5, 51.0), 51.0]} radius={3.2} once onEnter={handleSidewalkMemoryHoop} />
      <Trigger position={[5.2, stormHeight(5.2, 24.0), 24.0]} radius={3.2} once onEnter={handleSidewalkMemorySteps} />
      <Trigger position={[-6.8, stormHeight(-6.8, -38.8), -38.8]} radius={3.2} once onEnter={handleSidewalkMemoryCharm} />

      {/* ── North Straightaway, Overlook Gate & Final Overlook (8/8) ────── */}
      <VanishingTaillights onDeparted={handleTaillightsDeparted} />
      <NorthOverlookGate unlocked={overlookUnlocked} />
      <Trigger
        position={[0, stormHeight(0, -83.5), -83.5]}
        radius={3.2}
        once={false}
        enabled={!overlookUnlocked}
        onEnter={handleLockedOverlookGate}
      />
      <RainyOverlookTerrace />
      <Glint position={[0, OVERLOOK_Y + 1.35, -99.8]} color="#9ec2e8" size={1.65} intensity={overlookUnlocked ? 0.72 : 0.2} />
      <Interactable
        id="storm-overlook-rail"
        verb="inspect"
        label="look out into the mist"
        position={OVERLOOK_RAIL_POS}
        radius={3.0}
        enabled={() => overlookUnlocked && overlookStage === 'idle'}
        onInteract={handleInspectOverlook}
      />
    </SceneKit>
  )
}
