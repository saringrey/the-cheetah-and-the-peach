import { useMemo, useState, useCallback, useRef, useLayoutEffect, useEffect } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { SceneKit, Trigger, useObjective, useSceneIntro, CameraFraming } from '../SceneKit'
import { Terrain } from '../../systems/environment/Terrain'
import { Clouds } from '../../systems/environment/Environment'
import {
  TreeField,
  GrassField,
  FlowerField,
  RockField,
  Water,
  Reeds,
  LightShafts,
  MistRibbons,
  BushField,
  FernField,
  type TreeSpec,
} from '../../systems/environment/nature'
import {
  Lantern,
  Streetlight,
  Fence,
  Bench,
  Glint,
  ParkSign,
  PeachObject,
  Planter,
  StringLights,
  Signpost,
  SeatedPerson,
  Silhouette,
  useColliders,
} from '../../systems/environment/props'
import { Particles } from '../../systems/particles/Particles'
import {
  Birds,
  Butterflies,
  FireflyMoths,
  Cat,
  Ducks,
  PettableDog,
  APOLLO_NAME,
} from '../../systems/environment/creatures'
import { Interactable } from '../../game/interactions/interactions'
import { PALETTES } from '../../systems/environment/palettes'
import { stampGroundAO } from '../../systems/environment/hollowAssets'
import { mulberry32, fbm, damp, smoothstep } from '../../utils/math'
import { useGame } from '../../store/gameStore'
import { runtime } from '../../store/runtime'
import { frameInput, takeInteractPress } from '../../game/input/frame'
import { director } from '../../game/camera/director'
import { getDialogue } from '../../content/dialogue'
import { CHAPTER_TITLES } from '../../content/gameContent'
import { audio } from '../../systems/audio/audio'
import { geo, storybook, glow } from '../../utils/assets'
import { ParkVegetation } from './ParkVegetation'

const palette = PALETTES.town
const PARK_SCALE = 0.68

const PARK_AUTUMN_CANOPY = [
  '#c94823',
  '#df7c22',
  '#e8af34',
  '#a72f20',
  '#cf6228',
  '#426338',
  '#2e4f32',
]

/* ════════════════════════════════════════════════════════════════════════════
 * TY WARNER PARK — WESTMONT, IL LAYOUT (0.68x COMPACT GOLDEN-HOUR SCALE)
 *
 * Orientation: 1 unit = 1 meter | North = -Z, South = +Z, West = -X, East = +X
 *
 * - Spawn (`MAIN_GATE`): [-110.0, 12.5], facing East (`Math.PI / 2`) off Burr Oak Dr
 *   looking straight through the Metal "Ty Warner Park" Archway (`x = -103.5, z = 12.5`):
 *   * RIGHT (+Z): Long Timber James M. Long Pavilion (`[-86.0, 29.0]`)
 *     with double stacked-limestone fireplace chimney & glulam timber arches
 *   * LEFT (-Z): Two Sand Volleyball Courts (`[-84.0, -5.0]`) on pale sand
 * - Center Promenade East: Sand Play Zone (`[-55.5, 0.5]`), Ty Warner Spray Park
 *   (`[-30.0, -2.2]`), Blue-Roofed White-Post Spray Shelter (`[-35.5, -27.2]`),
 *   Destination Playground & Functional Swings (`[-34.5, -39.5]` / `[-30.5, -33.0]`),
 *   and the 4-Sided Vintage Green & Gold Clock Tower (`[-14.9, -24.3]`)
 * - East Promenade: Blue-Roofed Gazebo Music/PA (`[41.8, -44.5]`) with The Backstop
 *   Concessions (`[60.5, -26.6]`) and 3 Lighted Ballfields behind it
 * - Long Northern Paved Trail (compact perimeter loop + inner trails):
 *   loops past Tennis/Pickleball (`[60.0, -102.5]`), Fountain Plaza (`[13.3, -71.1]`),
 *   NE & NW Ponds, and winds up the Big Hill / Sled Hill (`[-90, -86]`) where
 *   Nick is seated overlooking the park
 * ════════════════════════════════════════════════════════════════════════════ */

const MAIN_GATE: [number, number] = [-110.0, 12.5]
const GATE_ARCH_X = -103.5
const PAVILION_POS: [number, number] = [-86.0, 29.0]
const VOLLEYBALL_POS: [number, number] = [-84.0, -5.0]
const SAND_PLAY_POS: [number, number] = [-55.5, 0.5]
const SPRAY_PARK_POS: [number, number] = [-30.0, -2.2]
const SPRAY_SHELTER_POS: [number, number] = [-35.5, -27.2]
const PLAYGROUND_POS: [number, number] = [-34.5, -39.5]
const SWING_POS: [number, number] = [-30.5, -33.0]
const CLOCK_POS: [number, number] = [-14.9, -24.3]
const GAZEBO_POS: [number, number] = [41.8, -44.5]
const FOUNTAIN_POS: [number, number] = [13.3, -71.1]

/** Compact paved perimeter trail circling Ty Warner Park (`PARK_SCALE = 0.68`). */
const LOOP_TRAIL: [number, number][] = [
  [-103.5, 12.5],
  [-106.7, 36.4],
  [-119.3, 61.3],
  [-132.9, 86.3],
  [-132.5, 105.9],
  [-125.5, 114.4],
  [-114.0, 116.2],
  [-95.0, 111.4],
  [-76.4, 111.4],
  [-56.3, 115.5],
  [-34.1, 111.4],
  [-10.2, 108.8],
  [19.0, 111.2],
  [47.1, 111.8],
  [72.2, 115.9],
  [101.0, 125.7],
  [125.1, 129.9],
  [130.5, 113.3],
  [136.0, 89.2],
  [137.8, 33.8],
  [135.1, -43.5],
  [133.9, -104.4],
  [126.3, -122.3],
  [112.0, -128.6],
  [86.2, -123.1],
  [53.7, -119.7],
  [7.0, -121.3],
  [-37.7, -119.9],
  [-76.0, -122.8],
  [-103.8, -119.8],
  [-130.3, -120.4],
  [-138.3, -110.4],
  [-134.8, -75.3],
  [-132.7, -63.8],
  [-135.0, -11.1],
  [-129.9, -3.5],
  [-105.5, -4.4],
  [-103.5, 12.5],
]

/** Central Entrance Promenade from Burr Oak Arch -> Volleyball/Pavilion -> Spray Park -> Clock Tower -> Gazebo Music/PA. */
const ENTRANCE_PROMENADE: [number, number][] = [
  [-110.5, 12.5],
  [-103.5, 12.5],
  [-85.0, 11.8],
  [-70.5, 10.2],
  [-66.2, 0.0],
  [-62.5, -15.5],
  [-57.5, -21.8],
  [-42.0, -21.5],
  [-30.0, -22.2],
  [-14.9, -24.3],
  [8.6, -25.6],
  [23.1, -28.2],
  [31.5, -27.5],
  [39.3, -38.1],
  [41.8, -44.5],
]

/** Long Scenic Northern Trail connecting Gazebo Music/PA -> NE Tennis/Fountain -> North Perimeter -> NW Pond -> Big Hill climb. */
const NORTH_TRAIL_TO_HILL: [number, number][] = [
  [41.8, -44.5],
  [46.6, -46.9],
  [59.4, -61.4],
  [56.8, -76.4],
  [44.3, -89.8],
  [32.1, -91.7],
  [14.3, -96.9],
  [-2.5, -88.5],
  [-16.8, -101.4],
  [-37.7, -119.9],
  [-71.9, -123.1],
  [-99.6, -119.3],
  [-119.7, -120.4],
  [-134.6, -107.4],
  [-133.3, -84.3],
  [-126.8, -64.7],
  [-115.6, -61.2],
  [-104.7, -65.6],
]

/** Winding southern base path at the foot of Sled Hill. */
const HILL_BASE_TRAIL: [number, number][] = [
  [-126.8, -64.7],
  [-107.7, -59.5],
  [-83.0, -49.8],
  [-73.8, -42.7],
  [-65.3, -32.0],
  [-57.5, -21.8],
]

/** Paved South Promenade from Clock Tower along the SW Pond Shore to Plaza Dr loop. */
const SOUTH_POND_TRAIL: [number, number][] = [
  [-14.9, -24.3],
  [-12.4, -5.9],
  [-11.0, 13.2],
  [-15.2, 31.7],
  [-24.4, 40.5],
  [-44.5, 45.4],
  [-51.0, 53.25],
  [-57.5, 61.1],
  [-64.5, 67.8],
  [-73.9, 78.7],
  [-85.8, 95.7],
  [-95.0, 111.4],
]

const PAVILION_CONNECTOR: [number, number][] = [
  [-101.0, 91.6],
  [-109.5, 84.2],
  [-122.5, 67.0],
]

const SPRAY_LOOP: [number, number][] = [
  [-29.7, -12.6],
  [-36.0, -11.5],
  [-40.5, -2.3],
  [-36.3, 6.4],
  [-26.7, 8.2],
  [-19.5, 0.6],
  [-22.4, -10.2],
  [-29.7, -12.6],
]

const FOUNTAIN_LOOP: [number, number][] = [
  [17.7, -66.2],
  [11.1, -62.4],
  [4.8, -67.1],
  [5.6, -73.6],
  [14.3, -79.4],
  [20.6, -74.5],
  [17.7, -66.2],
]

const GAZEBO_EAST_PATHS: [number, number][] = [
  [39.3, -38.1],
  [25.4, -59.0],
  [17.7, -66.2],
  [1.1, -58.1],
  [-9.5, -65.0],
  [-14.9, -24.3],
]

/** Switchback paved climb winding up the Big Hill / Sled Hill to the Summit Bench. */
const HILL_PATH: [number, number][] = [
  [-104.7, -65.6],
  [-92.5, -61.0],
  [-78.0, -65.6],
  [-71.4, -76.2],
  [-74.8, -88.4],
  [-83.0, -92.5],
  [-90.0, -86.0],
]

const HILL = { x: -90, z: -86, radius: 34, height: 18.5 }
const HILL_HALFWAY: [number, number] = [-73.1, -82.3]
const HILL_CLIMB_LAMPS: [number, number][] = [
  [-96.6, -63.0],
  [-77.0, -66.3],
  [-72.4, -82.3],
  [-84.7, -91.5],
]
const HILL_LAMP: [number, number] = [-94.5, -89.0]
const HILL_BENCH: [number, number] = [-90.0, -86.0]
/** Bench faces SE overlooking the winding path, evergreen pines, Blue Gazebos, Spray Park, and East ballfields. */
const HILL_BENCH_ROT = Math.atan2(-14 - HILL_BENCH[0], -31 - HILL_BENCH[1])

/** Waypoints guiding Maggi ALONG the actual paved trails rather than cutting across grass. */
const WAYPOINTS_TO_GAZEBO: [number, number][] = [
  [-98.6, 12.2],
  [-70.5, 10.2],
  [-57.5, -21.8],
  [-30.0, -22.2],
  [-14.9, -24.3],
  [8.6, -25.6],
  [31.5, -27.5],
  GAZEBO_POS,
]

const WAYPOINTS_TO_HILL: [number, number][] = [
  [56.8, -76.4],
  [32.1, -91.7],
  [-2.5, -88.5],
  [-37.7, -119.9],
  [-76.0, -122.8],
  [-119.7, -120.4],
  [-133.3, -84.3],
  [-104.7, -65.6],
  [-78.0, -65.6],
  [-73.1, -82.3],
  HILL_BENCH,
]

const ALL_TRAILS: [number, number][][] = [
  LOOP_TRAIL,
  ENTRANCE_PROMENADE,
  NORTH_TRAIL_TO_HILL,
  HILL_BASE_TRAIL,
  SOUTH_POND_TRAIL,
  PAVILION_CONNECTOR,
  SPRAY_LOOP,
  FOUNTAIN_LOOP,
  GAZEBO_EAST_PATHS,
  HILL_PATH,
]

const TRAIL_BOXES = ALL_TRAILS.map((pts) => {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i]
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  return { minX: minX - 9, maxX: maxX + 9, minZ: minZ - 9, maxZ: maxZ + 9 }
})

function distToSegmentSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz
  let t = len2 < 1e-8 ? 0 : ((px - ax) * dx + (pz - az) * dz) / len2
  if (t < 0) t = 0
  else if (t > 1) t = 1
  const qx = px - (ax + dx * t)
  const qz = pz - (az + dz * t)
  return qx * qx + qz * qz
}

function minTrailDistance(x: number, z: number, maxQuery = 8.5) {
  let bestSq = maxQuery * maxQuery
  for (let i = 0; i < ALL_TRAILS.length; i++) {
    const b = TRAIL_BOXES[i]
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue
    const pts = ALL_TRAILS[i]
    for (let j = 0; j < pts.length - 1; j++) {
      const sq = distToSegmentSq(x, z, pts[j][0], pts[j][1], pts[j + 1][0], pts[j + 1][1])
      if (sq < bestSq) bestSq = sq
    }
  }
  return Math.sqrt(bestSq)
}

const WATER_LEVEL = -0.62

/** Primary Upper SW Pond (`0.68x` scale). */
function pondFactor(x: number, z: number) {
  const dx = x + 72.1
  const dz = z - 51.7
  const u = dx * 0.8 - dz * 0.6
  const v = dx * 0.6 + dz * 0.8
  const rv = u < 0 ? 18.5 * PARK_SCALE : Math.max(5.5 * PARK_SCALE, 18.5 * PARK_SCALE - u * 0.34)
  return Math.hypot(u / (44.0 * PARK_SCALE), v / rv)
}

/** Lower SW Wetland/Pond basin (`0.68x` scale). */
function lowerPondFactor(x: number, z: number) {
  const dx = x + 53.4
  const dz = z - 74.3
  const u = dx * 0.72 - dz * 0.69
  const v = dx * 0.69 + dz * 0.72
  return Math.hypot(u / (36.0 * PARK_SCALE), v / (15.5 * PARK_SCALE))
}

/** NW Corner Retention Pond behind Burr Oak / Sled Hill (`0.68x` scale). */
function nwPondFactor(x: number, z: number) {
  return Math.hypot((x + 120.2) / 9.7, (z + 99.1) / 11.9)
}

/** NE Corner Pond beside tennis courts & Blackhawk Dr (`0.68x` scale). */
function nePondFactor(x: number, z: number) {
  return Math.hypot((x - 110.2) / 13.3, (z + 100.7) / 16.7)
}

function inWaterOrShore(x: number, z: number) {
  return (
    pondFactor(x, z) < 1.12 ||
    lowerPondFactor(x, z) < 1.12 ||
    nwPondFactor(x, z) < 1.15 ||
    nePondFactor(x, z) < 1.15
  )
}

function hillAt(x: number, z: number) {
  const dx = x - HILL.x
  const dz = z - HILL.z
  // Gentle broad sledding bowl facing SE toward park interior & Gazebo
  const sledApron = dx > -5.5 && dz > -5.5 ? 1.15 : 1.0
  const rawD = Math.hypot(dx / sledApron, dz / sledApron) / HILL.radius
  if (rawD >= 1) return 0
  const d = Math.max(0, rawD - 0.1) / 0.9
  const k = Math.cos(d * Math.PI * 0.5)
  const ridge =
    0.42 *
    Math.sin(dx * 0.13) *
    Math.cos(dz * 0.13) *
    k *
    k *
    smoothstep(rawD / 0.25)
  return HILL.height * k * k + Math.max(0, ridge)
}

const _swingGripL = new THREE.Vector3(-0.28, 0.74, -0.06)
const _swingGripR = new THREE.Vector3(0.28, 0.74, -0.06)
const _gazeboRestL = new THREE.Vector3(-0.14, 0.52, -0.22)
const _gazeboRestR = new THREE.Vector3(0.14, 0.52, -0.22)

function signedBoxDist(x: number, z: number, cx: number, cz: number, hx: number, hz: number) {
  const dx = Math.abs(x - cx) - hx
  const dz = Math.abs(z - cz) - hz
  return Math.hypot(Math.max(0, dx), Math.max(0, dz)) + Math.min(0, Math.max(dx, dz))
}

function hardscapeClearance(x: number, z: number) {
  let d = Infinity
  // West Gate parking lot, brick plaza, piers & brick walk out to x = -95.5
  d = Math.min(d, signedBoxDist(x, z, -116.75, 12.5, 12.75, 14.0))
  d = Math.min(d, signedBoxDist(x, z, -103.5, 12.5, 2.5, 9.0))
  d = Math.min(d, signedBoxDist(x, z, -101.5, 12.5, 6.0, 3.2))
  // Long Pavilion on Right
  d = Math.min(d, signedBoxDist(x, z, PAVILION_POS[0], PAVILION_POS[1], 14.0, 5.35))
  // Two Sand Volleyball Courts on Left
  d = Math.min(d, signedBoxDist(x, z, VOLLEYBALL_POS[0], VOLLEYBALL_POS[1], 11.8, 10.3))
  // Sand Play & Ty Warner Spray Park & Spray Shelter & Playground
  d = Math.min(d, signedBoxDist(x, z, SAND_PLAY_POS[0], SAND_PLAY_POS[1], 7.8, 9.8))
  d = Math.min(d, Math.hypot(x - SPRAY_PARK_POS[0], z - SPRAY_PARK_POS[1]) - 8.6)
  d = Math.min(d, Math.hypot(x - SPRAY_SHELTER_POS[0], z - SPRAY_SHELTER_POS[1]) - 4.0)
  d = Math.min(d, signedBoxDist(x, z, PLAYGROUND_POS[0], PLAYGROUND_POS[1], 8.6, 9.2))
  // Central Clock Tower, Fountain Gardens, Gazebo Music/PA
  d = Math.min(d, Math.hypot(x - CLOCK_POS[0], z - CLOCK_POS[1]) - 5.2)
  d = Math.min(d, Math.hypot(x - FOUNTAIN_POS[0], z - FOUNTAIN_POS[1]) - 5.8)
  d = Math.min(d, Math.hypot(x - GAZEBO_POS[0], z - GAZEBO_POS[1]) - 6.0)
  // Backstop Concessions & East/Center Baseball Diamonds
  d = Math.min(d, Math.hypot(x - 60.5, z + 26.6) - 7.5)
  d = Math.min(d, Math.hypot(x - 31.3, z - 16.3) - 23.0)
  d = Math.min(d, Math.hypot(x - 93.2, z - 7.5) - 24.5)
  d = Math.min(d, Math.hypot(x - 95.9, z + 61.2) - 24.5)
  // South Soccer & SE Parking Lot (bounded inside outer rim so perimeter trail keeps flora)
  d = Math.min(d, signedBoxDist(x, z, 44.9, 85.7, 19.0, 15.0))
  d = Math.min(d, signedBoxDist(x, z, 105.0, 82.0, 21.0, 28.0))
  // NE Tennis & Pickleball Courts
  d = Math.min(d, signedBoxDist(x, z, 60.0, -102.5, 15.0, 14.0))
  return d
}

function baseTownHeight(x: number, z: number) {
  const pf = pondFactor(x, z)
  const pDepth = pf < 0.78 ? 1 : Math.cos(((Math.min(1.08, pf) - 0.78) / 0.3) * Math.PI * 0.5) ** 2
  const pCut = pf < 1.08 ? -1.45 * pDepth : 0

  const lf = lowerPondFactor(x, z)
  const lDepth = lf < 0.76 ? 1 : Math.cos(((Math.min(1.08, lf) - 0.76) / 0.32) * Math.PI * 0.5) ** 2
  const lCut = lf < 1.08 ? -1.4 * lDepth : 0

  const nwf = nwPondFactor(x, z)
  const nwDepth = nwf < 0.74 ? 1 : Math.cos(((Math.min(1.08, nwf) - 0.74) / 0.34) * Math.PI * 0.5) ** 2
  const nwCut = nwf < 1.08 ? -1.35 * nwDepth : 0

  const nef = nePondFactor(x, z)
  const neDepth = nef < 0.74 ? 1 : Math.cos(((Math.min(1.08, nef) - 0.74) / 0.34) * Math.PI * 0.5) ** 2
  const neCut = nef < 1.08 ? -1.35 * neDepth : 0

  // Natural rolling park berms (1.5m–3.4m fbm swells) across wooded/meadow zones outside flat courts, plazas, ponds & trails
  let berm = 0
  const flatClear = hardscapeClearance(x, z)
  if (flatClear > 0) {
    const hardMask = smoothstep(flatClear / 7.5)
    const minPond = Math.min(pf, lf, nwf, nef)
    const pondMask = smoothstep((minPond - 1.14) / 0.38)
    const hillD = Math.hypot(x - HILL.x, z - HILL.z) / HILL.radius
    const hillMask = smoothstep((hillD - 0.82) / 0.35)
    const mask = hardMask * pondMask * hillMask
    if (mask > 0.001) {
      const trailDist = minTrailDistance(x, z, 8.2)
      const trailMask = smoothstep((trailDist - 2.35) / 5.4)
      if (trailMask > 0.001) {
        const n1 = fbm(x * 0.022 + 7.3, z * 0.022 - 4.1, 3)
        const n2 = fbm(x * 0.044 - 3.7, z * 0.044 + 9.2, 2)
        const swell = smoothstep(n1 * 0.95 + 0.52)
        const crest = smoothstep(n1 * 1.1 + 0.65)
        const rawBerm = (1.5 + 1.85 * swell) * crest + n2 * 0.22 * swell
        berm = Math.min(3.4, Math.max(0, rawBerm)) * mask * trailMask
      }
    }
  }

  return berm + pCut + lCut + nwCut + neCut + hillAt(x, z)
}

function townHeight(x: number, z: number) {
  const base = baseTownHeight(x, z)
  // Step cleanly onto raised Gazebo Music/PA concrete pad
  const dGazebo = Math.hypot(x - GAZEBO_POS[0], z - GAZEBO_POS[1])
  const withGazebo = dGazebo < 3.25 ? Math.max(base, baseTownHeight(GAZEBO_POS[0], GAZEBO_POS[1]) + 0.16) : base
  // Slightly above paved trails so feet rest cleanly atop the 3D asphalt ribbon
  const trailRaise = onParkPath(x, z, 1.55) ? base + 0.045 : withGazebo
  return Math.max(withGazebo, trailRaise)
}

function onParkPath(x: number, z: number, pad = 2.0) {
  const padSq = pad * pad
  for (let i = 0; i < ALL_TRAILS.length; i++) {
    const b = TRAIL_BOXES[i]
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue
    const pts = ALL_TRAILS[i]
    for (let j = 0; j < pts.length - 1; j++) {
      if (distToSegmentSq(x, z, pts[j][0], pts[j][1], pts[j + 1][0], pts[j + 1][1]) < padSq) {
        return true
      }
    }
  }
  return false
}

function inHardscapeZone(x: number, z: number) {
  return hardscapeClearance(x, z) <= 0.45
}

type PieceSpec = {
  pos: [number, number, number]
  scale: [number, number, number]
  rot?: [number, number, number]
  color: string
}

const p = (
  pos: [number, number, number],
  scale: [number, number, number],
  color: string,
  rot?: [number, number, number],
): PieceSpec => ({ pos, scale, color, rot })

function ParkAssembly({
  pieces,
  shape = 'box',
  castShadow = true,
  receiveShadow = true,
}: {
  pieces: PieceSpec[]
  shape?: 'box' | 'cyl' | 'cone' | 'torus'
  castShadow?: boolean
  receiveShadow?: boolean
}) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const geometry = useMemo(() => {
    if (shape === 'cyl') return geo.cylinder(12)
    if (shape === 'cone') return geo.cone(8)
    if (shape === 'torus') return geo.torus(16)
    return geo.softBox(0.06)
  }, [shape])
  const material = useMemo(
    () => storybook({ color: '#ffffff', roughness: 0.88, rim: 0.22, gradient: 0.2 }),
    [],
  )

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh || pieces.length === 0) return
    const d = new THREE.Object3D()
    const c = new THREE.Color()
    pieces.forEach((item, i) => {
      d.position.set(...item.pos)
      d.rotation.set(...(item.rot ?? [0, 0, 0]))
      d.scale.set(...item.scale)
      d.updateMatrix()
      mesh.setMatrixAt(i, d.matrix)
      mesh.setColorAt(i, c.set(item.color))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [pieces])

  if (pieces.length === 0) return null
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, pieces.length]}
      geometry={geometry}
      material={material}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
    />
  )
}

/* ── Continuous Merged 3D Paved Trail Network (~2.4km real OSM blacktop) ─── */

function buildTrailRibbonGeometry(polylines: [number, number][][], halfWidth: number, yOffset: number) {
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  let vBase = 0

  for (const pts of polylines) {
    if (pts.length < 2) continue
    // Resample every <=2.4m so hills and slopes never clip the ribbon
    const dense: [number, number][] = [pts[0]]
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i]
      const [bx, bz] = pts[i + 1]
      const dist = Math.hypot(bx - ax, bz - az)
      const steps = Math.max(1, Math.ceil(dist / 2.4))
      for (let s = 1; s <= steps; s++) {
        const t = s / steps
        dense.push([ax + (bx - ax) * t, az + (bz - az) * t])
      }
    }

    for (let i = 0; i < dense.length; i++) {
      const prev = dense[Math.max(0, i - 1)]
      const next = dense[Math.min(dense.length - 1, i + 1)]
      let tx = next[0] - prev[0]
      let tz = next[1] - prev[1]
      const len = Math.hypot(tx, tz) || 1
      tx /= len
      tz /= len
      // Perpendicular normal in XZ
      const nx = -tz
      const nz = tx

      const [cx, cz] = dense[i]
      const lx = cx - nx * halfWidth
      const lz = cz - nz * halfWidth
      const rx = cx + nx * halfWidth
      const rz = cz + nz * halfWidth

      const ly = baseTownHeight(lx, lz) + yOffset
      const ry = baseTownHeight(rx, rz) + yOffset

      positions.push(lx, ly, lz, rx, ry, rz)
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

function ParkTrailNetwork() {
  const { roadGeo, curbGeo } = useMemo(
    () => ({
      roadGeo: buildTrailRibbonGeometry(ALL_TRAILS, 1.48, 0.045),
      curbGeo: buildTrailRibbonGeometry(ALL_TRAILS, 1.72, 0.024),
    }),
    [],
  )
  const mats = useMemo(
    () => ({
      road: storybook({ color: '#53565e', roughness: 0.94, rim: 0.1 }),
      curb: storybook({ color: '#8f8474', roughness: 0.96, rim: 0.1 }),
    }),
    [],
  )

  useLayoutEffect(
    () => () => {
      roadGeo.dispose()
      curbGeo.dispose()
      mats.road.dispose()
      mats.curb.dispose()
    },
    [roadGeo, curbGeo, mats],
  )

  return (
    <group>
      <mesh geometry={curbGeo} material={mats.curb} receiveShadow />
      <mesh geometry={roadGeo} material={mats.road} receiveShadow />
    </group>
  )
}

/* ── Procedural Canvas Textures for Ty Warner Park Landmarks ──────────────── */

function makeLimestoneTexture(repeatX = 2, repeatY = 2) {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 512
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#a39783'
  ctx.fillRect(0, 0, 512, 512)

  const rand = mulberry32(417)
  const tones = ['#dcd2be', '#cfc3ad', '#e3dac8', '#c3b59e', '#d6cab5', '#b9aa92']
  const rows = 14
  const rowH = 512 / rows
  for (let r = 0; r < rows; r++) {
    let x = -(rand() * 40)
    const y = r * rowH
    while (x < 512) {
      const w = 52 + rand() * 76
      const h = rowH - 4
      ctx.fillStyle = tones[Math.floor(rand() * tones.length)]
      ctx.fillRect(x + 2, y + 2, w - 4, h)
      ctx.fillStyle = 'rgba(255,250,240,0.16)'
      ctx.fillRect(x + 2, y + 2, w - 4, 4)
      ctx.fillStyle = 'rgba(65,55,42,0.18)'
      ctx.fillRect(x + 2, y + h - 3, w - 4, 4)
      x += w
    }
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(repeatX, repeatY)
  tex.anisotropy = 4
  return tex
}

function makeBrickPaverTexture(repeatX = 4, repeatY = 8) {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 512
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#4e3e36'
  ctx.fillRect(0, 0, 512, 512)

  const rand = mulberry32(802)
  const bricks = ['#8d4d3b', '#7b4131', '#995744', '#6f3b2e', '#a1614c', '#824737']
  const rows = 16
  const rowH = 512 / rows
  const brickW = 64
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (brickW * 0.5)
    for (let x = -brickW; x < 512 + brickW; x += brickW) {
      ctx.fillStyle = bricks[Math.floor(rand() * bricks.length)]
      ctx.fillRect(x + offset + 2, r * rowH + 2, brickW - 4, rowH - 4)
      ctx.fillStyle = 'rgba(255,228,210,0.08)'
      ctx.fillRect(x + offset + 2, r * rowH + 2, brickW - 4, 3)
    }
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(repeatX, repeatY)
  tex.anisotropy = 4
  return tex
}

function makeGateBannerTexture(title: string, subtitle: string | null) {
  const c = document.createElement('canvas')
  c.width = 1536
  c.height = 192
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#183326'
  ctx.fillRect(0, 0, c.width, c.height)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (subtitle) {
    ctx.fillStyle = '#f5f7f5'
    ctx.font = '700 88px ui-sans-serif, system-ui, -apple-system, sans-serif'
    ctx.fillText(title, c.width / 2, 74, c.width - 96)
    ctx.font = '600 36px ui-sans-serif, system-ui, -apple-system, sans-serif'
    ctx.fillStyle = '#e7ece8'
    ctx.fillText(subtitle, c.width / 2, 146, c.width - 96)
  } else {
    ctx.fillStyle = '#f5f7f5'
    ctx.font =
      title === 'Ty Warner Park'
        ? '700 92px ui-sans-serif, system-ui, -apple-system, sans-serif'
        : '700 78px ui-sans-serif, system-ui, -apple-system, sans-serif'
    ctx.fillText(title, c.width / 2, c.height / 2 + 2, c.width - 96)
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

function makeTyHeartTexture() {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 256
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, 256, 256)

  ctx.save()
  ctx.translate(128, 134)
  ctx.beginPath()
  ctx.moveTo(0, 82)
  ctx.bezierCurveTo(-18, 66, -98, 12, -98, -42)
  ctx.bezierCurveTo(-98, -82, -48, -96, -12, -62)
  ctx.bezierCurveTo(-4, -54, 0, -46, 0, -42)
  ctx.bezierCurveTo(0, -46, 4, -54, 12, -62)
  ctx.bezierCurveTo(48, -96, 98, -82, 98, -42)
  ctx.bezierCurveTo(98, 12, 18, 66, 0, 82)
  ctx.closePath()
  ctx.fillStyle = '#d92328'
  ctx.fill()
  ctx.lineWidth = 7
  ctx.strokeStyle = '#f2f4f6'
  ctx.stroke()

  ctx.fillStyle = '#ffffff'
  ctx.font = '900 104px ui-rounded, "Trebuchet MS", system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('ty', 0, -4)
  ctx.restore()

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function makeClockFaceTexture() {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 512
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, 512, 512)

  const cx = 256
  const cy = 256
  const r = 242

  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fillStyle = '#f3ede0'
  ctx.fill()
  ctx.lineWidth = 14
  ctx.strokeStyle = '#1b3428'
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(cx, cy, r - 18, 0, Math.PI * 2)
  ctx.lineWidth = 3
  ctx.strokeStyle = '#9c7c3e'
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(cx, cy, r - 82, 0, Math.PI * 2)
  ctx.lineWidth = 2
  ctx.strokeStyle = '#4f483b'
  ctx.stroke()

  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2 - Math.PI / 2
    const inner = i % 5 === 0 ? r - 34 : r - 25
    const outer = r - 18
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner)
    ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer)
    ctx.lineWidth = i % 5 === 0 ? 4 : 2
    ctx.strokeStyle = '#201e1a'
    ctx.stroke()
  }

  const romans = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI']
  ctx.fillStyle = '#1b1a16'
  ctx.font = '700 34px ui-serif, Georgia, serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  romans.forEach((num, idx) => {
    const a = (idx / 12) * Math.PI * 2 - Math.PI / 2
    const nr = r - 56
    ctx.save()
    ctx.translate(cx + Math.cos(a) * nr, cy + Math.sin(a) * nr)
    ctx.rotate(a + Math.PI / 2)
    ctx.fillText(num, 0, 0)
    ctx.restore()
  })

  ctx.fillStyle = '#38362e'
  ctx.font = '600 18px ui-serif, Georgia, serif'
  ctx.fillText('WESTMONT', cx, cy - 56)
  ctx.font = '600 14px ui-serif, Georgia, serif'
  ctx.fillText('PARK DISTRICT', cx, cy - 36)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function makeClockPlaqueTexture() {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 420
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#2a2119'
  ctx.fillRect(0, 0, 512, 420)

  ctx.strokeStyle = '#caa256'
  ctx.lineWidth = 10
  ctx.strokeRect(12, 12, 488, 396)
  ctx.strokeStyle = '#8b6a32'
  ctx.lineWidth = 3
  ctx.strokeRect(24, 24, 464, 372)

  ctx.textAlign = 'center'
  ctx.fillStyle = '#edd29c'
  ctx.font = '700 42px ui-serif, Georgia, serif'
  ctx.fillText('Ty Warner Park', 256, 76)

  ctx.fillStyle = '#dfd0af'
  ctx.font = '600 22px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('Westmont Park District', 256, 118)
  ctx.font = '600 20px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('Dedicated July 4, 2000', 256, 152)

  ctx.fillStyle = 'rgba(220,200,164,0.72)'
  ctx.font = '500 15px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('Board of Commissioners', 256, 204)
  ctx.fillText('Robert Bernas · James Long · Diane Main', 256, 228)
  ctx.fillText('Sandra Smith · Frank Bellerive', 256, 250)
  ctx.fillText('Executive Director: Ronald Gunter', 256, 294)
  ctx.fillStyle = '#edd29c'
  ctx.fillText('Special thanks to Ty Warner for his generosity', 256, 356)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function makeParkMapBoardTexture() {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 384
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#5c7d48'
  ctx.fillRect(0, 0, 512, 384)
  ctx.strokeStyle = '#cbc3b4'
  ctx.lineWidth = 10
  ctx.strokeRect(54, 48, 404, 288)
  ctx.fillStyle = '#2d576e'
  ctx.beginPath()
  ctx.moveTo(95, 290)
  ctx.lineTo(220, 225)
  ctx.lineTo(185, 310)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#739850'
  ctx.beginPath()
  ctx.arc(125, 112, 58, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#fff9ee'
  ctx.font = '700 22px ui-sans-serif, sans-serif'
  ctx.fillText('TY WARNER PARK', 160, 32)
  ctx.font = '600 15px ui-sans-serif, sans-serif'
  ctx.fillText('SLED HILL', 88, 116)
  ctx.fillText('VOLLEYBALL', 102, 162)
  ctx.fillText('PAVILION', 88, 224)
  ctx.fillText('CLOCK TOWER', 202, 190)
  ctx.fillText('GAZEBO', 298, 128)
  ctx.fillText('BALLFIELDS', 354, 194)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** A crimson-and-gold kite soaring on the autumn breeze above Sled Hill. */
function BigHillKite() {
  const kiteRef = useRef<THREE.Group>(null)
  const stringRef = useRef<THREE.Mesh>(null)
  const tailRefs = useRef<THREE.Mesh[]>([])
  const anchor = useMemo(() => {
    const ax = HILL.x + 3.8
    const az = HILL.z + 3.8
    return new THREE.Vector3(ax, baseTownHeight(ax, az) + 0.4, az)
  }, [])
  const baseY = useMemo(() => baseTownHeight(HILL.x + 8, HILL.z + 8), [])
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), [])
  const dir = useMemo(() => new THREE.Vector3(), [])

  const mats = useMemo(
    () => ({
      crimson: storybook({ color: '#d44530', roughness: 0.72, rim: 0.45, side: THREE.DoubleSide }),
      gold: storybook({ color: '#f2b83a', roughness: 0.72, rim: 0.45, side: THREE.DoubleSide }),
      spar: storybook({ color: '#5c4028', roughness: 0.9, rim: 0.15 }),
      string: storybook({ color: '#f0e6d8', roughness: 0.9, rim: 0.2, transparent: true, opacity: 0.55 }),
    }),
    [],
  )

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const k = kiteRef.current
    if (!k) return
    const driftX = Math.sin(t * 0.52) * 2.4 + Math.sin(t * 1.15) * 0.5
    const driftY = Math.sin(t * 0.78 + 0.6) * 0.9
    const driftZ = Math.cos(t * 0.44) * 1.6
    k.position.set(HILL.x + 8 + driftX, baseY + 7.5 + driftY, HILL.z + 8 + driftZ)
    k.rotation.set(
      0.34 + Math.sin(t * 1.2) * 0.08,
      0.78 + Math.sin(t * 0.52) * 0.18,
      Math.cos(t * 0.78) * 0.2,
    )
    const str = stringRef.current
    if (str) {
      dir.subVectors(k.position, anchor)
      const len = dir.length()
      str.position.copy(anchor).addScaledVector(dir, 0.5)
      if (len > 0.01) {
        dir.divideScalar(len)
        str.quaternion.setFromUnitVectors(up, dir)
      }
      str.scale.set(0.016, len, 0.016)
    }
    tailRefs.current.forEach((seg, i) => {
      const lag = t * 4.4 - i * 0.72
      seg.position.set(
        Math.sin(lag) * (0.14 + i * 0.055),
        -0.95 - i * 0.52,
        -0.22 - i * 0.16 + Math.cos(lag * 0.8) * 0.08,
      )
      seg.rotation.set(0.18, lag * 0.25, Math.sin(lag) * 0.48)
    })
  })

  return (
    <group>
      <mesh
        geometry={geo.cylinder(6)}
        material={mats.spar}
        position={[anchor.x, anchor.y - 0.18, anchor.z]}
        scale={[0.07, 0.55, 0.07]}
      />
      <mesh ref={stringRef} geometry={geo.cylinder(5)} material={mats.string} />
      <group ref={kiteRef} position={[HILL.x + 8, baseY + 7.5, HILL.z + 8]}>
        <mesh geometry={geo.plane()} material={mats.crimson} rotation={[0, 0, Math.PI / 4]} scale={[1.15, 1.15, 1]} />
        <mesh
          geometry={geo.plane()}
          material={mats.gold}
          position={[0, 0.02, 0.01]}
          rotation={[0, 0, Math.PI / 4]}
          scale={[0.62, 0.62, 1]}
        />
        <mesh geometry={geo.box()} material={mats.spar} position={[0, 0, -0.015]} scale={[0.04, 1.56, 0.03]} />
        <mesh geometry={geo.box()} material={mats.spar} position={[0, 0.12, -0.015]} scale={[1.48, 0.04, 0.03]} />
        {Array.from({ length: 6 }, (_, i) => (
          <mesh
            key={i}
            ref={(el) => {
              if (el) tailRefs.current[i] = el
            }}
            geometry={geo.plane()}
            material={i % 2 === 0 ? mats.gold : mats.crimson}
            scale={[0.24 - i * 0.018, 0.14, 1]}
          />
        ))}
      </group>
    </group>
  )
}

/* ── Landmark 1: Metal Ty Warner Park Entrance Archway (West Burr Oak Gate) ─ */

function MainGateEntrance() {
  const gx = GATE_ARCH_X
  const gz = MAIN_GATE[1]
  const y = useMemo(() => baseTownHeight(gx, gz), [gx, gz])

  const limestoneTex = useMemo(() => makeLimestoneTexture(2, 2), [])
  const brickTex = useMemo(() => makeBrickPaverTexture(3, 6), [])
  const brickPlazaTex = useMemo(() => makeBrickPaverTexture(8, 3.5), [])
  const titleBannerTex = useMemo(() => makeGateBannerTexture('Ty Warner Park', null), [])
  const districtBannerTex = useMemo(() => makeGateBannerTexture('WESTMONT PARK DISTRICT', null), [])
  const heartTex = useMemo(() => makeTyHeartTexture(), [])
  const mapTex = useMemo(() => makeParkMapBoardTexture(), [])

  const mats = useMemo(
    () => ({
      limestone: (() => {
        const m = storybook({ color: '#ffffff', roughness: 0.94, rim: 0.22 }).clone()
        m.map = limestoneTex
        return m
      })(),
      brickWalk: (() => {
        const m = storybook({ color: '#ffffff', roughness: 0.85, rim: 0.16 }).clone()
        m.map = brickTex
        return m
      })(),
      brickPlaza: (() => {
        const m = storybook({ color: '#ffffff', roughness: 0.85, rim: 0.16 }).clone()
        m.map = brickPlazaTex
        return m
      })(),
      steel: storybook({ color: '#1a3628', roughness: 0.45, metalness: 0.35, rim: 0.32 }),
      cap: storybook({ color: '#dcd2be', roughness: 0.9, rim: 0.25 }),
      curb: storybook({ color: '#c4bcae', roughness: 0.92, rim: 0.2 }),
      lot: storybook({ color: '#393d44', roughness: 0.94, rim: 0.1 }),
      mulch: storybook({ color: '#33271e', roughness: 0.98, rim: 0.1 }),
      glass: glow('#ffdf9e', 0.92),
      titleBanner: new THREE.MeshStandardMaterial({
        map: titleBannerTex,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: titleBannerTex,
        emissiveIntensity: 0.38,
        roughness: 0.6,
        metalness: 0.1,
      }),
      districtBanner: new THREE.MeshStandardMaterial({
        map: districtBannerTex,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: districtBannerTex,
        emissiveIntensity: 0.38,
        roughness: 0.6,
        metalness: 0.1,
      }),
      heart: new THREE.MeshBasicMaterial({ map: heartTex, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide }),
      mapBoard: new THREE.MeshStandardMaterial({ map: mapTex, roughness: 0.8 }),
    }),
    [limestoneTex, brickTex, brickPlazaTex, titleBannerTex, districtBannerTex, heartTex, mapTex],
  )

  useLayoutEffect(
    () => () => {
      limestoneTex.dispose()
      brickTex.dispose()
      brickPlazaTex.dispose()
      titleBannerTex.dispose()
      districtBannerTex.dispose()
      heartTex.dispose()
      mapTex.dispose()
      mats.limestone.dispose()
      mats.brickWalk.dispose()
      mats.brickPlaza.dispose()
      mats.titleBanner.dispose()
      mats.districtBanner.dispose()
      mats.heart.dispose()
      mats.mapBoard.dispose()
    },
    [limestoneTex, brickTex, brickPlazaTex, titleBannerTex, districtBannerTex, heartTex, mapTex, mats],
  )

  // All offsets in LOCAL space before rotating +PI/2 around Y (so local +Z -> East into park, -X -> South/Right, +X -> North/Left)
  const { steelPieces, floraPieces } = useMemo(() => {
    const steelPieces: PieceSpec[] = []
    const floraPieces: PieceSpec[] = []
    const steelHex = '#1a3628'
    const darkHex = '#14281d'

    for (const side of [-1, 1]) {
      const px = side * 3.65
      steelPieces.push(
        p([px, 1.38, 0], [1.52, 0.34, 1.18], steelHex),
        p([px, 1.56, 0], [1.6, 0.08, 1.26], darkHex),
      )

      for (const ox of [-0.28, 0.28]) {
        steelPieces.push(p([px + ox, 2.95, 0], [0.16, 3.3, 0.16], steelHex))
      }
      steelPieces.push(
        p([px, 3.25, 0], [0.68, 0.12, 0.14], steelHex),
        p([px, 3.92, 0], [0.68, 0.12, 0.14], steelHex),
        p([side * 2.9, 2.92, 0], [0.92, 0.1, 0.1], steelHex, [0, 0, side * 0.72]),
      )

      const lx = side * 4.35
      steelPieces.push(
        p([side * 4.05, 3.68, 0], [0.68, 0.08, 0.08], steelHex),
        p([lx, 3.55, 0], [0.46, 0.1, 0.46], darkHex),
        p([lx, 3.1, 0], [0.34, 0.07, 0.34], darkHex),
      )

      const blooms = ['#cf2229', '#e84874', '#f8f5f0', '#cf2229', '#ee6e94']
      for (let i = -2; i <= 2; i++) {
        floraPieces.push(
          p([px + i * 0.26, 1.68, (i % 2) * 0.24 - 0.12], [0.32, 0.24, 0.32], '#4b7d33'),
          p([px + i * 0.25, 1.88, (i % 2) * 0.22 - 0.11], [0.16, 0.22, 0.16], blooms[i + 2]),
        )
      }
      for (let g = 0; g < 6; g++) {
        const fx = px + side * (0.95 + (g % 3) * 0.65)
        const fz = g < 3 ? -0.9 : 0.9
        floraPieces.push(
          p([fx, 0.24, fz], [0.76, 0.42, 0.72], g % 2 === 0 ? '#558739' : '#73a645'),
          p([fx + 0.1, 0.46, fz - 0.1], [0.22, 0.2, 0.22], g % 3 === 0 ? '#d83828' : '#e8783a'),
        )
      }
    }

    steelPieces.push(
      p([0, 3.74, 0], [6.8, 0.56, 0.24], steelHex),
      p([0, 3.26, 0], [6.8, 0.24, 0.18], steelHex),
      p([0, 4.04, 0], [7.2, 0.1, 0.28], darkHex),
    )

    const segs = 14
    const span = 6.2
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs
      const t1 = (i + 1) / segs
      const xm = ((t0 + t1) * 0.5 - 0.5) * span
      const x0 = (t0 - 0.5) * span
      const x1 = (t1 - 0.5) * span
      const y0 = 4.04 + Math.sin(t0 * Math.PI) * 1.05
      const y1 = 4.04 + Math.sin(t1 * Math.PI) * 1.05
      const ym = (y0 + y1) * 0.5
      const len = Math.hypot(x1 - x0, y1 - y0)
      const ang = Math.atan2(y1 - y0, x1 - x0)
      steelPieces.push(
        p([xm, ym, 0], [len + 0.06, 0.09, 0.14], steelHex, [0, 0, ang]),
        p([xm, ym - 0.16, 0], [len + 0.04, 0.06, 0.1], steelHex, [0, 0, ang]),
      )
    }
    for (const rAng of [-0.72, -0.34, 0.34, 0.72]) {
      steelPieces.push(p([Math.sin(rAng) * 1.4, 4.46, 0], [0.07, 0.92, 0.08], steelHex, [0, 0, -rAng]))
    }

    // Trail Map Kiosk just past the left (North) post facing into the promenade (matching Photo #5)
    steelPieces.push(
      p([5.2, 1.0, 5.2], [0.12, 2.0, 0.12], '#5f422e'),
      p([3.8, 1.0, 5.2], [0.12, 2.0, 0.12], '#5f422e'),
      p([4.5, 1.35, 5.2], [1.4, 1.0, 0.12], '#cbb79b'),
      p([4.5, 2.06, 5.2], [1.75, 0.14, 0.8], '#2d4d3a', [0.15, 0, 0]),
    )

    // West Burr Oak parking lot painted stripes
    for (let pz = -22.5; pz <= -8.5; pz += 2.8) {
      steelPieces.push(p([-9.2, 0.032, pz], [3.0, 0.01, 0.12], '#d6b656'))
      steelPieces.push(p([9.2, 0.032, pz], [3.0, 0.01, 0.12], '#d6b656'))
    }
    return { steelPieces, floraPieces }
  }, [])

  // Rotate piers in world space: local (+3.65, 0) -> (gx, gz - 3.65); local (-3.65, 0) -> (gx, gz + 3.65)
  useColliders(
    () => [
      { kind: 'box', x: gx, z: gz - 3.65, hw: 0.72, hd: 0.85, rot: 0 },
      { kind: 'box', x: gx, z: gz + 3.65, hw: 0.72, hd: 0.85, rot: 0 },
      { kind: 'box', x: gx + 5.2, z: gz - 4.5, hw: 0.4, hd: 0.85, rot: 0 },
    ],
    [gx, gz],
  )

  useLayoutEffect(() => {
    stampGroundAO(gx, gz - 3.65, 2.1, 0.48)
    stampGroundAO(gx, gz + 3.65, 2.1, 0.48)
  }, [gx, gz])

  return (
    <group position={[gx, y, gz]} rotation={[0, Math.PI / 2, 0]}>
      {/* West Burr Oak Drive parking lot apron directly behind spawn */}
      <mesh
        geometry={geo.box()}
        material={mats.lot}
        position={[0, 0.01, -15.5]}
        scale={[27.0, 0.04, 19.0]}
        receiveShadow
      />
      <mesh
        geometry={geo.plane()}
        material={mats.brickPlaza}
        position={[0, 0.025, -4.4]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[13.5, 6.8, 1]}
        receiveShadow
      />
      <mesh
        geometry={geo.plane()}
        material={mats.brickWalk}
        position={[0, 0.03, 1.4]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[5.2, 12.2, 1]}
        receiveShadow
      />
      {[-1, 1].map((side) => (
        <mesh
          key={`mulch-${side}`}
          geometry={geo.box()}
          material={mats.mulch}
          position={[side * 6.0, 0.02, 0]}
          scale={[5.5, 0.04, 4.4]}
          receiveShadow
        />
      ))}

      {[-1, 1].map((side) => (
        <group key={`pier-${side}`} position={[side * 3.65, 0, 0]}>
          <mesh geometry={geo.box()} material={mats.limestone} position={[0, 0.56, 0]} scale={[1.56, 1.12, 1.24]} castShadow receiveShadow />
          <mesh geometry={geo.box()} material={mats.cap} position={[0, 1.16, 0]} scale={[1.7, 0.13, 1.38]} castShadow receiveShadow />
        </group>
      ))}

      <ParkAssembly pieces={steelPieces} />
      <ParkAssembly pieces={floraPieces} shape="cyl" />

      {[-1, 1].map((side) => (
        <group key={`lamp-${side}`} position={[side * 4.35, 3.33, 0]}>
          <mesh geometry={geo.box()} material={mats.glass} scale={[0.28, 0.36, 0.28]} />
          <mesh geometry={geo.cone(4)} material={mats.steel} position={[0, 0.26, 0]} rotation={[0, Math.PI / 4, 0]} scale={[0.46, 0.22, 0.46]} />
          <pointLight color="#ffd696" intensity={4.5} distance={11} decay={2} position={[0, -0.1, side > 0 ? 0.2 : -0.2]} />
        </group>
      ))}

      {/* Double-sided "Ty Warner Park" & "WESTMONT PARK DISTRICT" lettering */}
      <mesh geometry={geo.plane()} material={mats.titleBanner} position={[0, 3.74, -0.15]} rotation={[0, Math.PI, 0]} scale={[6.3, 0.52, 1]} />
      <mesh geometry={geo.plane()} material={mats.titleBanner} position={[0, 3.74, 0.15]} scale={[6.3, 0.52, 1]} />
      <mesh geometry={geo.plane()} material={mats.districtBanner} position={[0, 3.26, -0.12]} rotation={[0, Math.PI, 0]} scale={[5.6, 0.22, 1]} />
      <mesh geometry={geo.plane()} material={mats.districtBanner} position={[0, 3.26, 0.12]} scale={[5.6, 0.22, 1]} />

      {/* Bright red "ty" heart emblem centered inside the arched steel truss */}
      <mesh geometry={geo.plane()} material={mats.heart} position={[0, 4.54, -0.08]} rotation={[0, Math.PI, 0]} scale={[0.98, 0.94, 1]} />
      <mesh geometry={geo.plane()} material={mats.heart} position={[0, 4.54, 0.08]} scale={[0.98, 0.94, 1]} />

      {/* Trail Map Kiosk */}
      <mesh geometry={geo.plane()} material={mats.mapBoard} position={[4.5, 1.35, 5.13]} rotation={[0, Math.PI, 0]} scale={[1.26, 0.88, 1]} />
    </group>
  )
}

/* ── Landmark 2: Two Sand Volleyball Courts (Immediate Left of Gate Spawn) ── */

function SandVolleyballCourts() {
  const cx = VOLLEYBALL_POS[0]
  const cz = VOLLEYBALL_POS[1]
  const y = useMemo(() => baseTownHeight(cx, cz), [cx, cz])
  const vb = 0.88

  const mats = useMemo(
    () => ({
      sand: storybook({ color: '#dec28d', roughness: 0.97, rim: 0.12 }),
      curb: storybook({ color: '#6b4c33', roughness: 0.88, rim: 0.16 }),
      tape: storybook({ color: '#2466ab', roughness: 0.72, rim: 0.2 }),
      pole: storybook({ color: '#203b2c', roughness: 0.45, metalness: 0.4, rim: 0.3 }),
      pad: storybook({ color: '#2582da', roughness: 0.75, rim: 0.22 }),
      band: storybook({ color: '#f7f8fa', roughness: 0.68, rim: 0.28 }),
      net: storybook({ color: '#1b1d22', roughness: 0.88, transparent: true, opacity: 0.55 }),
      ball: storybook({ color: '#f8f5ef', roughness: 0.55, rim: 0.35 }),
      antenna: storybook({ color: '#d83828', roughness: 0.6, rim: 0.25 }),
    }),
    [],
  )

  useLayoutEffect(() => {
    stampGroundAO(cx, cz, 15.0 * vb, 0.28)
  }, [cx, cz, vb])

  const { tapes, netStrips } = useMemo(() => {
    const tapes: PieceSpec[] = []
    const netStrips: PieceSpec[] = []
    // Two side-by-side N-S sand volleyball courts scaled cleanly to 0.88x
    for (const dx of [-6.0 * vb, 6.0 * vb]) {
      const x0 = cx + dx
      tapes.push(
        p([x0, y + 0.085, cz - 8.0 * vb], [8.0 * vb, 0.03, 0.1], '#2466ab'),
        p([x0, y + 0.085, cz + 8.0 * vb], [8.0 * vb, 0.03, 0.1], '#2466ab'),
        p([x0 - 4.0 * vb, y + 0.085, cz], [0.1, 0.03, 16.0 * vb], '#2466ab'),
        p([x0 + 4.0 * vb, y + 0.085, cz], [0.1, 0.03, 16.0 * vb], '#2466ab'),
      )
      for (let nx = -4.0 * vb; nx <= 4.0 * vb; nx += 0.6) {
        netStrips.push(p([x0 + nx, y + 1.8, cz], [0.024, 0.9, 0.024], '#24272e'))
      }
      for (const ny of [1.48, 1.8, 2.1]) {
        netStrips.push(p([x0, y + ny, cz], [8.8 * vb, 0.024, 0.024], '#24272e'))
      }
    }
    return { tapes, netStrips }
  }, [cx, cz, y, vb])

  useColliders(
    () => [
      { kind: 'box', x: cx - 10.6 * vb, z: cz, hw: 0.2, hd: 0.2, rot: 0 },
      { kind: 'box', x: cx - 1.4 * vb, z: cz, hw: 0.2, hd: 0.2, rot: 0 },
      { kind: 'box', x: cx + 1.4 * vb, z: cz, hw: 0.2, hd: 0.2, rot: 0 },
      { kind: 'box', x: cx + 10.6 * vb, z: cz, hw: 0.2, hd: 0.2, rot: 0 },
    ],
    [cx, cz, vb],
  )

  return (
    <group>
      {/* Timber sand pit perimeter frame */}
      <mesh geometry={geo.box()} material={mats.curb} position={[cx, y + 0.06, cz - 11.4 * vb]} scale={[26.4 * vb, 0.22, 0.28]} castShadow receiveShadow />
      <mesh geometry={geo.box()} material={mats.curb} position={[cx, y + 0.06, cz + 11.4 * vb]} scale={[26.4 * vb, 0.22, 0.28]} castShadow receiveShadow />
      <mesh geometry={geo.box()} material={mats.curb} position={[cx - 13.1 * vb, y + 0.06, cz]} scale={[0.28, 0.22, 23.0 * vb]} castShadow receiveShadow />
      <mesh geometry={geo.box()} material={mats.curb} position={[cx + 13.1 * vb, y + 0.06, cz]} scale={[0.28, 0.22, 23.0 * vb]} castShadow receiveShadow />
      {/* Pale golden sand pit surface */}
      <mesh geometry={geo.box()} material={mats.sand} position={[cx, y + 0.035, cz]} scale={[26.0 * vb, 0.08, 22.6 * vb]} receiveShadow />

      <ParkAssembly pieces={tapes} castShadow={false} />
      <ParkAssembly pieces={netStrips} castShadow={false} />

      {/* Court 1 & Court 2 nets, white headbands, red/white antennas, padded poles, and volleyballs */}
      {[-6.0 * vb, 6.0 * vb].map((dx, idx) => (
        <group key={`vball-${idx}`} position={[cx + dx, y, cz]}>
          {[-4.55 * vb, 4.55 * vb].map((px) => (
            <group key={`pole-${px}`} position={[px, 0, 0]}>
              <mesh geometry={geo.cylinder(10)} material={mats.pole} position={[0, 1.26, 0]} scale={[0.09, 2.52, 0.09]} castShadow />
              <mesh geometry={geo.cylinder(10)} material={mats.pad} position={[0, 1.14, 0]} scale={[0.14, 1.72, 0.14]} castShadow />
            </group>
          ))}
          <mesh geometry={geo.box()} material={mats.band} position={[0, 2.3, 0]} scale={[9.0 * vb, 0.075, 0.04]} castShadow />
          <mesh geometry={geo.box()} material={mats.band} position={[0, 1.3, 0]} scale={[9.0 * vb, 0.055, 0.035]} castShadow />
          <mesh geometry={geo.plane()} material={mats.net} position={[0, 1.8, 0]} scale={[8.9 * vb, 0.94, 1]} />
          <mesh geometry={geo.plane()} material={mats.net} position={[0, 1.8, 0]} rotation={[0, Math.PI, 0]} scale={[8.9 * vb, 0.94, 1]} />
          {[-4.05 * vb, 4.05 * vb].map((ax) => (
            <mesh key={`ant-${ax}`} geometry={geo.cylinder(6)} material={mats.antenna} position={[ax, 2.12, 0]} scale={[0.025, 1.62, 0.025]} />
          ))}
          <mesh geometry={geo.sphere(12)} material={mats.ball} position={[dx > 0 ? 1.2 : -1.1, 0.19, 2.3]} scale={0.135} castShadow />
        </group>
      ))}
    </group>
  )
}

/* ── Landmark 3: James M. Long Timber Pavilion (Immediate Right of Gate Spawn) */

function JamesMLongPavilion() {
  const cx = PAVILION_POS[0]
  const cz = PAVILION_POS[1]
  const y = useMemo(() => baseTownHeight(cx, cz), [cx, cz])
  const sx = 0.86
  const sz = 0.76

  const limestoneTex = useMemo(() => makeLimestoneTexture(3, 4), [])
  const stoneMat = useMemo(() => {
    const m = storybook({ color: '#ffffff', roughness: 0.94, rim: 0.22 }).clone()
    m.map = limestoneTex
    return m
  }, [limestoneTex])

  useLayoutEffect(
    () => () => {
      limestoneTex.dispose()
      stoneMat.dispose()
    },
    [limestoneTex, stoneMat],
  )

  const { boxes, cyls } = useMemo(() => {
    const boxes: PieceSpec[] = [
      // Long concrete pad & compact North walkway apron (clearing ParkVegetation front beds at cz - 5.7)
      p([cx, y + 0.06, cz], [31.6 * sx, 0.12, 13.4 * sz], '#cfc7b9'),
      p([cx, y + 0.04, cz - 5.15], [32.0 * sx, 0.08, 1.15], '#dcd5c8'),
      // Long weathered cedar/shingle gable roof slopes & ridge cap
      p([cx - 0.8 * sx, y + 3.92, cz - 3.35 * sz], [30.2 * sx, 0.18, 7.6 * sz], '#685343', [0.34, 0, 0]),
      p([cx - 0.8 * sx, y + 3.92, cz + 3.35 * sz], [30.2 * sx, 0.18, 7.6 * sz], '#685343', [-0.34, 0, 0]),
      p([cx - 0.8 * sx, y + 4.92, cz], [30.4 * sx, 0.24, 0.42], '#4d3a2c'),
      // Split-face tan masonry restroom/utility doors & trim
      p([cx - 12.2 * sx, y + 1.12, cz - 5.75 * sz], [1.1, 2.2, 0.1], '#3b332c'),
      p([cx - 14.8 * sx, y + 1.12, cz - 5.75 * sz], [1.1, 2.2, 0.1], '#3b332c'),
      p([cx - 13.6 * sx, y + 3.48, cz], [4.4 * sx, 0.18, 11.7 * sz], '#9b8d79'),
      // Twin recessed dark fireboxes & cleanout doors on both East & West faces of massive limestone chimney
      p([cx + 14.62 * sx, y + 1.28, cz - 0.72], [0.16, 1.0, 0.84], '#181412'),
      p([cx + 14.62 * sx, y + 1.28, cz + 0.72], [0.16, 1.0, 0.84], '#181412'),
      p([cx + 12.58 * sx, y + 1.28, cz - 0.72], [0.16, 1.0, 0.84], '#181412'),
      p([cx + 12.58 * sx, y + 1.28, cz + 0.72], [0.16, 1.0, 0.84], '#181412'),
      p([cx + 14.66 * sx, y + 0.44, cz - 0.72], [0.14, 0.34, 0.34], '#262422'),
      p([cx + 14.66 * sx, y + 0.44, cz + 0.72], [0.14, 0.34, 0.34], '#262422'),
    ]

    // 7 Curved glulam dark-timber arch bays stretching the full length of the Long Pavilion
    const xPosts = [-10.4, -6.5, -2.6, 1.3, 5.2, 9.1, 12.2]
    for (const ox of xPosts) {
      boxes.push(p([cx + ox * sx, y + 3.32, cz], [0.24, 0.28, 12.0 * sz], '#5c3f2b'))
      for (const side of [-1, 1]) {
        const zEdge = cz + side * 5.85 * sz
        boxes.push(p([cx + ox * sx, y + 1.62, zEdge], [0.28, 3.15, 0.32], '#5c3f2b'))
        for (let k = 0; k < 4; k++) {
          const frac = (k + 0.5) / 4
          const archZ = zEdge - side * (0.28 + frac * 1.35)
          const archY = y + 1.92 + Math.sin(frac * Math.PI * 0.5) * 1.35
          const tilt = side * (1.2 - frac * 0.92)
          boxes.push(p([cx + ox * sx, archY, archZ], [0.22, 0.6, 0.24], '#5c3f2b', [tilt, 0, 0]))
        }
      }
    }

    // Two long rows of picnic tables under the Long Pavilion
    for (const tx of [-8.4, -4.5, -0.6, 3.3, 7.2]) {
      for (const tz of [-2.3, 2.3]) {
        boxes.push(
          p([cx + tx * sx, y + 0.8, cz + tz * sz], [2.1, 0.09, 0.85], '#6f4c34'),
          p([cx + tx * sx, y + 0.48, cz + tz * sz - 0.62], [2.1, 0.07, 0.3], '#5e402c'),
          p([cx + tx * sx, y + 0.48, cz + tz * sz + 0.62], [2.1, 0.07, 0.3], '#5e402c'),
          p([cx + (tx - 0.72) * sx, y + 0.44, cz + tz * sz], [0.1, 0.72, 1.32], '#292e30'),
          p([cx + (tx + 0.72) * sx, y + 0.44, cz + tz * sz], [0.1, 0.72, 1.32], '#292e30'),
        )
      }
    }

    // Signature dark forest-green park trash receptacles along outer North colonnade
    for (const bx of [-9.4, -5.2, -1.0, 3.2, 7.4, 11.2]) {
      boxes.push(
        p([cx + bx * sx, y + 0.52, cz - 6.1 * sz], [0.46, 0.88, 0.46], '#233c2e'),
        p([cx + bx * sx, y + 0.98, cz - 6.1 * sz], [0.5, 0.14, 0.5], '#1a2f24', [0.15, 0, 0]),
        p([cx + bx * sx, y + 0.56, cz - 6.1 * sz - 0.24], [0.15, 0.15, 0.02], '#dce3dc'),
      )
    }

    const cyls: PieceSpec[] = [
      p([cx + 16.4 * sx, y + 0.55, cz - 2.0], [0.12, 1.1, 0.12], '#24272b'),
      p([cx + 16.4 * sx, y + 1.08, cz - 2.0], [0.56, 0.28, 0.56], '#1e2124'),
    ]

    return { boxes, cyls }
  }, [cx, cz, y, sx, sz])

  useColliders(
    () => [
      { kind: 'box', x: cx + 13.6 * sx, z: cz, hw: 1.15, hd: 1.5, rot: 0 },
      { kind: 'box', x: cx - 13.6 * sx, z: cz, hw: 1.9, hd: 4.5, rot: 0 },
    ],
    [cx, cz, sx],
  )

  useLayoutEffect(() => {
    stampGroundAO(cx, cz, 14.0, 0.5)
  }, [cx, cz])

  return (
    <group>
      {/* Split-face masonry restroom/utility wing in textured limestone */}
      <mesh
        geometry={geo.box()}
        material={stoneMat}
        position={[cx - 13.6 * sx, y + 1.72, cz]}
        scale={[4.2 * sx, 3.44, 11.4 * sz]}
        castShadow
        receiveShadow
      />
      {/* Massive stacked buff-limestone double-fireplace chimney anchoring East gable end */}
      <mesh
        geometry={geo.box()}
        material={stoneMat}
        position={[cx + 13.6 * sx, y + 1.62, cz]}
        scale={[2.1 * sx, 3.24, 3.4 * sz]}
        castShadow
        receiveShadow
      />
      <mesh
        geometry={geo.box()}
        material={stoneMat}
        position={[cx + 13.6 * sx, y + 4.5, cz]}
        scale={[1.8 * sx, 2.8, 2.65 * sz]}
        castShadow
        receiveShadow
      />
      <mesh
        geometry={geo.box()}
        material={stoneMat}
        position={[cx + 13.6 * sx, y + 6.02, cz]}
        scale={[2.05 * sx, 0.24, 2.95 * sz]}
        castShadow
      />
      <ParkAssembly pieces={boxes} />
      <ParkAssembly pieces={cyls} shape="cyl" />
    </group>
  )
}

/* ── Landmark 4: Big 4-Sided Vintage Green & Gold Clock Tower ─────────────── */

function ClockTower() {
  const cx = CLOCK_POS[0]
  const cz = CLOCK_POS[1]
  const y = useMemo(() => baseTownHeight(cx, cz), [cx, cz])

  const faceTex = useMemo(() => makeClockFaceTexture(), [])
  const plaqueTex = useMemo(() => makeClockPlaqueTexture(), [])

  const mats = useMemo(
    () => ({
      green: storybook({ color: '#173626', roughness: 0.42, metalness: 0.32, rim: 0.35 }),
      gold: storybook({ color: '#cfa149', roughness: 0.34, metalness: 0.58, rim: 0.45 }),
      hand: storybook({ color: '#141516', roughness: 0.4, metalness: 0.3 }),
      mulch: storybook({ color: '#32261e', roughness: 0.98, rim: 0.1 }),
      stone: storybook({ color: '#9f998e', roughness: 0.92, rim: 0.2 }),
      dial: new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.72, metalness: 0.05 }),
      plaque: new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.45, metalness: 0.35 }),
    }),
    [faceTex, plaqueTex],
  )

  useLayoutEffect(
    () => () => {
      faceTex.dispose()
      plaqueTex.dispose()
      mats.dial.dispose()
      mats.plaque.dispose()
    },
    [faceTex, plaqueTex, mats],
  )

  const minuteRefs = useRef<(THREE.Group | null)[]>([])
  const hourRefs = useRef<(THREE.Group | null)[]>([])

  useFrame(() => {
    const now = new Date()
    const secs = now.getSeconds() + now.getMilliseconds() / 1000
    const mins = now.getMinutes() + secs / 60
    const hrs = (now.getHours() % 12) + mins / 60
    const minAngle = -(mins / 60) * Math.PI * 2
    const hrAngle = -(hrs / 12) * Math.PI * 2
    for (let i = 0; i < 4; i++) {
      if (minuteRefs.current[i]) minuteRefs.current[i]!.rotation.z = minAngle
      if (hourRefs.current[i]) hourRefs.current[i]!.rotation.z = hrAngle
    }
  })

  const { clockParts, flora } = useMemo(() => {
    const clockParts: PieceSpec[] = [
      p([cx, y + 0.06, cz], [1.18, 0.12, 1.18], '#4f6d5c'),
      p([cx, y + 0.22, cz], [0.84, 0.22, 0.84], '#173626'),
      p([cx, y + 0.34, cz], [0.76, 0.06, 0.76], '#cfa149'),
      p([cx, y + 0.95, cz], [0.64, 1.18, 0.64], '#173626'),
      p([cx, y + 1.58, cz], [0.74, 0.1, 0.74], '#cfa149'),
      p([cx, y + 3.56, cz], [0.92, 0.32, 0.92], '#173626'),
      p([cx, y + 4.18, cz], [1.08, 1.04, 1.08], '#173626'),
      p([cx, y + 4.76, cz], [1.14, 0.12, 1.14], '#cfa149'),
    ]
    for (const ox of [-0.42, 0.42]) {
      for (const oz of [-0.42, 0.42]) {
        clockParts.push(p([cx + ox, y + 3.32, cz + oz], [0.09, 0.16, 0.09], '#cfa149'))
      }
    }

    const flora: PieceSpec[] = []
    const colors = ['#ebba34', '#f28240', '#eb6c94', '#df4d36']
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      const r = 1.65 + (i % 3) * 0.48
      const fx = cx + Math.cos(a) * r
      const fz = cz + Math.sin(a) * r
      flora.push(
        p([fx, y + 0.22, fz], [0.46, 0.42, 0.46], i % 2 === 0 ? '#5b7a38' : '#798c40'),
        p([fx + Math.cos(a) * 0.1, y + 0.48, fz + Math.sin(a) * 0.1], [0.18, 0.18, 0.18], colors[i % colors.length]),
      )
    }
    return { clockParts, flora }
  }, [cx, cz, y])

  useColliders(() => [{ kind: 'circle', x: cx, z: cz, r: 0.9 }], [cx, cz])
  useLayoutEffect(() => {
    stampGroundAO(cx, cz, 2.2, 0.52)
  }, [cx, cz])

  const faces: { pos: [number, number, number]; rot: number }[] = [
    { pos: [0, 0, 0.55], rot: 0 },
    { pos: [0, 0, -0.55], rot: Math.PI },
    { pos: [0.55, 0, 0], rot: Math.PI / 2 },
    { pos: [-0.55, 0, 0], rot: -Math.PI / 2 },
  ]

  return (
    <group>
      <mesh geometry={geo.cylinder(24)} material={mats.stone} position={[cx, y + 0.025, cz]} scale={[6.1, 0.05, 6.1]} receiveShadow />
      <mesh geometry={geo.cylinder(24)} material={mats.mulch} position={[cx, y + 0.035, cz]} scale={[5.7, 0.05, 5.7]} receiveShadow />

      <ParkAssembly pieces={clockParts} />
      <ParkAssembly pieces={flora} shape="cyl" />

      <mesh geometry={geo.cylinder(16)} material={mats.green} position={[cx, y + 2.45, cz]} scale={[0.38, 1.75, 0.38]} castShadow />
      <mesh geometry={geo.cylinder(16)} material={mats.gold} position={[cx, y + 3.24, cz]} scale={[0.56, 0.16, 0.56]} />
      <mesh geometry={geo.cone(4)} material={mats.green} position={[cx, y + 5.05, cz]} rotation={[0, Math.PI / 4, 0]} scale={[1.38, 0.55, 1.38]} castShadow />
      <mesh geometry={geo.cone(8)} material={mats.gold} position={[cx, y + 5.42, cz]} scale={[0.14, 0.32, 0.14]} />

      <mesh geometry={geo.box()} material={mats.green} position={[cx - 0.335, y + 1.05, cz]} rotation={[0, -Math.PI / 2, 0]} scale={[0.76, 0.62, 0.04]} castShadow />
      <mesh geometry={geo.plane()} material={mats.plaque} position={[cx - 0.36, y + 1.05, cz]} rotation={[0, -Math.PI / 2, 0]} scale={[0.72, 0.58, 1]} />

      <group position={[cx, y + 4.18, cz]}>
        {faces.map((f, i) => (
          <group key={i} position={f.pos} rotation={[0, f.rot, 0]}>
            <mesh geometry={geo.cylinder(24)} material={mats.gold} rotation={[Math.PI / 2, 0, 0]} scale={[0.92, 0.04, 0.92]} />
            <mesh geometry={geo.plane()} material={mats.dial} position={[0, 0, 0.024]} scale={[0.88, 0.88, 1]} />
            <group
              ref={(el) => {
                minuteRefs.current[i] = el
              }}
              position={[0, 0, 0.036]}
            >
              <mesh geometry={geo.box()} material={mats.hand} position={[0, 0.14, 0]} scale={[0.022, 0.3, 0.012]} />
            </group>
            <group
              ref={(el) => {
                hourRefs.current[i] = el
              }}
              position={[0, 0, 0.042]}
            >
              <mesh geometry={geo.box()} material={mats.hand} position={[0, 0.095, 0]} scale={[0.03, 0.2, 0.014]} />
            </group>
            <mesh geometry={geo.sphere(8)} material={mats.gold} position={[0, 0, 0.048]} scale={0.045} />
          </group>
        ))}
      </group>
    </group>
  )
}

/* ── Landmark 5: Blue-Roofed Octagonal Shelters (Spray Shelter & Gazebo Music/PA) */

function BlueOctagonalShelter({
  center,
  radius = 3.35,
  withPaAndBenches = false,
}: {
  center: [number, number]
  radius?: number
  withPaAndBenches?: boolean
}) {
  const gx = center[0]
  const gz = center[1]
  const gy = useMemo(() => baseTownHeight(gx, gz), [gx, gz])

  const { posts, rails, speakers, benches } = useMemo(() => {
    const posts: PieceSpec[] = []
    const rails: PieceSpec[] = []
    const speakers: PieceSpec[] = []
    const benches: PieceSpec[] = []

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8
      const px = gx + Math.cos(a) * radius
      const pz = gz + Math.sin(a) * radius
      posts.push(p([px, gy + 1.65, pz], [0.22, 2.8, 0.22], '#f7f9fc'))

      const nextA = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8
      const midA = (a + nextA) * 0.5
      if (i !== 2 && i !== 6) {
        const mx = gx + Math.cos(midA) * radius
        const mz = gz + Math.sin(midA) * radius
        const edgeLen = radius * 0.75
        rails.push(
          p([mx, gy + 0.96, mz], [edgeLen, 0.09, 0.1], '#f7f9fc', [0, -midA + Math.PI / 2, 0]),
          p([mx, gy + 0.42, mz], [edgeLen, 0.08, 0.1], '#f7f9fc', [0, -midA + Math.PI / 2, 0]),
        )
        for (const s of [-0.75, -0.38, 0, 0.38, 0.75]) {
          const sx = mx - Math.sin(midA) * s
          const sz = mz + Math.cos(midA) * s
          posts.push(p([sx, gy + 0.68, sz], [0.06, 0.62, 0.06], '#f7f9fc'))
        }
      }
      if (withPaAndBenches && i % 2 === 0) {
        const sx = gx + Math.cos(midA) * (radius - 0.15)
        const sz = gz + Math.sin(midA) * (radius - 0.15)
        speakers.push(p([sx, gy + 2.66, sz], [0.36, 0.52, 0.3], '#1f2328', [0.25, -midA + Math.PI / 2, 0]))
      }
    }

    for (const ang of [Math.PI * 0.75, -Math.PI * 0.25]) {
      const sx = gx + Math.cos(ang) * (radius + 0.38)
      const sz = gz + Math.sin(ang) * (radius + 0.38)
      rails.push(p([sx, gy + 0.09, sz], [2.2, 0.18, 0.65], '#d6d0c4', [0, -ang + Math.PI / 2, 0]))
    }

    if (withPaAndBenches) {
      benches.push(
        p([gx, gy + 0.54, gz - radius * 0.68], [2.0, 0.1, 0.54], '#e4dcd0', [0, 0, 0]),
        p([gx - radius * 0.68, gy + 0.54, gz], [2.0, 0.1, 0.54], '#e4dcd0', [0, Math.PI / 2, 0]),
      )
    }

    return { posts, rails, speakers, benches }
  }, [gx, gz, gy, radius, withPaAndBenches])

  useLayoutEffect(() => {
    stampGroundAO(gx, gz, radius + 1.8, 0.48)
  }, [gx, gz, radius])

  const deckMat = useMemo(() => storybook({ color: '#d4cdc0', roughness: 0.9, rim: 0.2 }), [])
  const blueRoofMat = useMemo(() => storybook({ color: '#2582da', roughness: 0.55, metalness: 0.18, rim: 0.38 }), [])
  const whiteTrimMat = useMemo(() => storybook({ color: '#f7f9fc', roughness: 0.8, rim: 0.3 }), [])

  const padScale = radius * 2.2
  const roofScale = radius * 2.5

  return (
    <group>
      <mesh geometry={geo.cylinder(8)} material={deckMat} position={[gx, gy + 0.08, gz]} rotation={[0, Math.PI / 8, 0]} scale={[padScale, 0.16, padScale]} receiveShadow castShadow />
      <mesh geometry={geo.cylinder(8)} material={whiteTrimMat} position={[gx, gy + 3.04, gz]} rotation={[0, Math.PI / 8, 0]} scale={[roofScale * 0.94, 0.18, roofScale * 0.94]} castShadow />
      <mesh geometry={geo.cone(8)} material={blueRoofMat} position={[gx, gy + 3.78, gz]} rotation={[0, Math.PI / 8, 0]} scale={[roofScale, 1.5, roofScale]} castShadow />
      <mesh geometry={geo.cylinder(8)} material={whiteTrimMat} position={[gx, gy + 4.5, gz]} rotation={[0, Math.PI / 8, 0]} scale={[2.65, 0.54, 2.65]} castShadow />
      <mesh geometry={geo.cone(8)} material={blueRoofMat} position={[gx, gy + 5.12, gz]} rotation={[0, Math.PI / 8, 0]} scale={[3.15, 0.92, 3.15]} castShadow />
      <mesh geometry={geo.cylinder(8)} material={whiteTrimMat} position={[gx, gy + 5.64, gz]} scale={[0.14, 0.28, 0.14]} />
      <ParkAssembly pieces={posts} shape="cyl" />
      <ParkAssembly pieces={rails} />
      <ParkAssembly pieces={speakers} />
      <ParkAssembly pieces={benches} />
    </group>
  )
}

function OctagonalGazebo() {
  return <BlueOctagonalShelter center={GAZEBO_POS} radius={3.05} withPaAndBenches />
}

/* ── Landmark 6: Destination Playground, Swings, Sand Play & Spray Park ───── */

function FunctionalSwingSet({
  onSwing,
  setOnSwing,
  talk,
}: {
  onSwing: boolean
  setOnSwing: (v: boolean) => void
  talk: (id: string) => void
}) {
  const sx = SWING_POS[0] - 0.7
  const sz = SWING_POS[1]
  const sy = useMemo(() => baseTownHeight(sx, sz), [sx, sz])
  const pivotRef = useRef<THREE.Group>(null)
  const emptyPivotRef = useRef<THREE.Group>(null)
  const thetaRef = useRef(0)
  const velRef = useRef(0)
  const creakCooldownRef = useRef(0)
  const mountCooldownRef = useRef(0)
  const mousePumpRef = useRef(0)
  const talkedRef = useRef(false)
  const dialogueWasOpenRef = useRef(false)

  const mats = useMemo(
    () => ({
      frame: storybook({ color: '#1f5a94', roughness: 0.45, metalness: 0.35, rim: 0.3 }),
      chain: storybook({ color: '#b4bec7', roughness: 0.35, metalness: 0.65, rim: 0.45 }),
      seat: storybook({ color: '#d44234', roughness: 0.72, rim: 0.28 }),
    }),
    [],
  )

  const exitSwing = useCallback(() => {
    setOnSwing(false)
    runtime.posing = (fig) => {
      fig.root.position.set(0, 0, 0)
      fig.root.rotation.set(0, 0, 0)
      runtime.posing = null
    }
    runtime.puppet = null
    director.hold(null)
    runtime.holdControl('swings', false)
    useGame.getState().setPrompt(null)
    const landZ = sz + 1.45
    runtime.playerPos.set(sx, townHeight(sx, landZ), landZ)
    runtime.playerFacing = 0
  }, [setOnSwing, sx, sz])

  useEffect(() => {
    if (!onSwing) return
    const onMove = (e: MouseEvent) => {
      mousePumpRef.current = THREE.MathUtils.clamp(mousePumpRef.current - e.movementY * 0.04, -2.4, 2.4)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return
      const s = useGame.getState()
      if (s.phase !== 'playing' || s.dialogue) return
      e.stopImmediatePropagation()
      e.preventDefault()
      exitSwing()
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [onSwing, exitSwing])

  useEffect(() => {
    return () => {
      runtime.holdControl('swings', false)
      if (runtime.posing) {
        runtime.posing = (fig) => {
          fig.root.position.set(0, 0, 0)
          fig.root.rotation.set(0, 0, 0)
          runtime.posing = null
        }
      }
    }
  }, [])

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    if (emptyPivotRef.current) {
      emptyPivotRef.current.rotation.x = Math.sin(t * 1.45) * 0.055
    }

    if (!onSwing) {
      thetaRef.current = damp(thetaRef.current, 0, 4, dt)
      velRef.current = 0
      if (pivotRef.current) pivotRef.current.rotation.x = -thetaRef.current
      return
    }

    const s = useGame.getState()
    if (s.phase !== 'playing') return

    if (s.dialogue) {
      dialogueWasOpenRef.current = true
    } else if (dialogueWasOpenRef.current) {
      dialogueWasOpenRef.current = false
      mountCooldownRef.current = Math.max(mountCooldownRef.current, 0.25)
    }

    if (mountCooldownRef.current > 0) mountCooldownRef.current -= dt

    if (!s.dialogue && mountCooldownRef.current <= 0) {
      if (takeInteractPress() || frameInput.jumpPressed) {
        exitSwing()
        return
      }
      s.setPrompt({ verb: 'sit', label: 'W / S to swing · E or Space to step off', hold: 0 })
    }

    let pump = 0
    if (!s.dialogue) {
      const keyPump = frameInput.moveY * 4.4
      const mPump = mousePumpRef.current * 1.8
      mousePumpRef.current = damp(mousePumpRef.current, 0, 5, dt)
      const autoBreeze = Math.abs(keyPump) < 0.05 && Math.abs(thetaRef.current) < 0.12 ? Math.cos(t * 2.1) * 0.55 : 0
      pump = keyPump + mPump + autoBreeze
    }

    const L = 2.02
    const grav = 9.81
    const acc = -(grav / L) * Math.sin(thetaRef.current) - 0.58 * velRef.current + pump
    velRef.current += acc * dt
    thetaRef.current = THREE.MathUtils.clamp(thetaRef.current + velRef.current * dt, -0.82, 0.82)

    if (creakCooldownRef.current > 0) creakCooldownRef.current -= dt
    if (Math.abs(velRef.current) > 0.65 && Math.abs(thetaRef.current) < 0.14 && creakCooldownRef.current <= 0) {
      audio.cue('swingCreak')
      creakCooldownRef.current = 1.05
    }

    if (pivotRef.current) {
      pivotRef.current.rotation.x = -thetaRef.current
    }
  })

  const enterSwing = useCallback(() => {
    if (onSwing) return
    setOnSwing(true)
    thetaRef.current = 0.08
    velRef.current = 1.15
    mountCooldownRef.current = 0.45
    runtime.holdControl('swings', true)
    runtime.puppet = { path: [], facing: 0, pace: 0, slide: true, arrived: true }
    runtime.playerPos.set(sx, sy, sz)
    runtime.playerFacing = 0

    runtime.posing = (figure) => {
      const th = thetaRef.current
      const L = 2.02
      const seatY = 2.62 - L * Math.cos(th)
      const seatZ = L * Math.sin(th)
      figure.root.position.set(0, (seatY - 0.31) / 0.93, -seatZ / 0.93)
      figure.root.rotation.set(th, 0, 0)
      figure.sit(1, 0.38)
      figure.reach(0, _swingGripL, 1)
      figure.reach(1, _swingGripR, 1)
    }

    director.hold({
      pos: [sx + 2.9, sy + 1.85, sz + 3.2],
      look: [sx, sy + 1.15, sz + 0.35],
      duration: 0.8,
      fov: 54,
    })

    if (!talkedRef.current) {
      talkedRef.current = true
      talk('town.swings')
    }
    audio.cue('swingCreak')
  }, [onSwing, setOnSwing, sx, sy, sz, talk])

  return (
    <group>
      <group ref={pivotRef} position={[sx, sy + 2.62, sz]}>
        {[-0.26, 0.26].map((cx) => (
          <mesh key={cx} geometry={geo.cylinder(6)} material={mats.chain} position={[cx, -1.01, 0]} scale={[0.024, 2.02, 0.024]} />
        ))}
        <mesh geometry={geo.softBox(0.03)} material={mats.seat} position={[0, -2.02, 0]} scale={[0.52, 0.06, 0.26]} castShadow />
      </group>

      <group ref={emptyPivotRef} position={[sx + 1.4, sy + 2.62, sz]}>
        {[-0.26, 0.26].map((cx) => (
          <mesh key={cx} geometry={geo.cylinder(6)} material={mats.chain} position={[cx, -1.01, 0]} scale={[0.024, 2.02, 0.024]} />
        ))}
        <mesh geometry={geo.softBox(0.03)} material={mats.seat} position={[0, -2.02, 0]} scale={[0.52, 0.06, 0.26]} castShadow />
      </group>

      <Interactable
        id="ty-swings"
        verb="sit"
        label="the swings"
        position={[SWING_POS[0], 0, SWING_POS[1]]}
        radius={2.8}
        enabled={() => !onSwing}
        onInteract={enterSwing}
      />
    </group>
  )
}

function PlaygroundAndSprayPark({
  onSwing,
  setOnSwing,
  talk,
}: {
  onSwing: boolean
  setOnSwing: (v: boolean) => void
  talk: (id: string) => void
}) {
  const { boxes, cyls, hoops } = useMemo(() => {
    const py = baseTownHeight(PLAYGROUND_POS[0], PLAYGROUND_POS[1])
    const sy = baseTownHeight(SPRAY_PARK_POS[0], SPRAY_PARK_POS[1])
    const sdy = baseTownHeight(SAND_PLAY_POS[0], SAND_PLAY_POS[1])
    const sx = SWING_POS[0]
    const sz = SWING_POS[1]
    const pg = 0.78

    const boxes: PieceSpec[] = [
      // Sand play zone timber climbers & playhouse
      p([SAND_PLAY_POS[0], sdy + 1.1, SAND_PLAY_POS[1] - 2.9], [1.9, 0.16, 1.9], '#c9935b'),
      p([SAND_PLAY_POS[0], sdy + 2.3, SAND_PLAY_POS[1] - 2.9], [2.2, 0.6, 2.2], '#2582da'),
      p([SAND_PLAY_POS[0] + 2.4, sdy + 0.7, SAND_PLAY_POS[1] + 2.9], [1.8, 0.14, 1.2], '#e6a532', [0, 0, -0.4]),
      // Destination Playground decks
      p([PLAYGROUND_POS[0] - 2.0 * pg, py + 1.25, PLAYGROUND_POS[1]], [2.2 * pg, 0.14, 2.2 * pg], '#c9935b'),
      p([PLAYGROUND_POS[0] + 2.0 * pg, py + 1.45, PLAYGROUND_POS[1]], [2.2 * pg, 0.14, 2.2 * pg], '#c9935b'),
      p([PLAYGROUND_POS[0], py + 1.35, PLAYGROUND_POS[1]], [2.1 * pg, 0.09, 1.05 * pg], '#9e6b43', [0, 0, 0.1]),
      p([PLAYGROUND_POS[0] - 2.0 * pg, py + 2.85, PLAYGROUND_POS[1]], [2.6 * pg, 0.68, 2.6 * pg], '#2582da'),
      p([PLAYGROUND_POS[0] + 2.0 * pg, py + 3.05, PLAYGROUND_POS[1]], [2.6 * pg, 0.68, 2.6 * pg], '#b84a39'),
      p([PLAYGROUND_POS[0] + 3.6 * pg, py + 0.82, PLAYGROUND_POS[1] + 1.4 * pg], [0.76, 0.12, 2.2], '#e6a532', [0.54, 0.45, 0]),
      p([PLAYGROUND_POS[0] - 2.0 * pg, py + 0.68, PLAYGROUND_POS[1] + 1.7 * pg], [0.88, 0.1, 1.65], '#6c8b74', [-0.62, 0, 0]),
      // Swing set top crossbar (human-scale for functional swing IK)
      p([sx, py + 2.62, sz], [3.5, 0.13, 0.13], '#1f5a94'),
      // Famous Ty Warner Park Zip-Line Run
      p([PLAYGROUND_POS[0] + 1.2, py + 2.65, PLAYGROUND_POS[1] - 4.8], [7.6, 0.07, 0.07], '#68737d'),
    ]

    const cyls: PieceSpec[] = []
    for (const tx of [PLAYGROUND_POS[0] - 2.0 * pg, PLAYGROUND_POS[0] + 2.0 * pg]) {
      for (const ox of [-0.9 * pg, 0.9 * pg]) {
        for (const oz of [-0.9 * pg, 0.9 * pg]) {
          cyls.push(p([tx + ox, py + 1.4, PLAYGROUND_POS[1] + oz], [0.13, 2.8, 0.13], '#6f4a32'))
        }
      }
    }
    for (const fx of [sx - 1.72, sx + 1.72]) {
      cyls.push(
        p([fx, py + 1.32, sz - 0.62], [0.11, 2.75, 0.11], '#1f5a94', [0.22, 0, 0]),
        p([fx, py + 1.32, sz + 0.62], [0.11, 2.75, 0.11], '#1f5a94', [-0.22, 0, 0]),
      )
    }
    for (const zx of [PLAYGROUND_POS[0] - 2.6, PLAYGROUND_POS[0] + 5.0]) {
      cyls.push(
        p([zx, py + 1.38, PLAYGROUND_POS[1] - 5.25], [0.12, 2.85, 0.12], '#5c402c', [0.2, 0, 0]),
        p([zx, py + 1.38, PLAYGROUND_POS[1] - 4.35], [0.12, 2.85, 0.12], '#5c402c', [-0.2, 0, 0]),
      )
    }
    cyls.push(
      p([SPRAY_PARK_POS[0] - 1.5, sy + 1.2, SPRAY_PARK_POS[1] - 1.5], [0.16, 2.4, 0.16], '#2582da'),
      p([SPRAY_PARK_POS[0] + 1.6, sy + 1.1, SPRAY_PARK_POS[1] + 1.8], [0.16, 2.2, 0.16], '#e66c40'),
    )

    const hoops: PieceSpec[] = [
      p([SPRAY_PARK_POS[0], sy + 0.15, SPRAY_PARK_POS[1]], [3.2, 3.2, 1.3], '#39a0ca', [0, 0.35, 0]),
      p([SPRAY_PARK_POS[0] + 1.0, sy + 0.15, SPRAY_PARK_POS[1] - 1.2], [2.4, 2.4, 1.2], '#f0a83a', [0, -0.55, 0]),
      p([SPRAY_PARK_POS[0] - 1.1, sy + 0.15, SPRAY_PARK_POS[1] + 1.2], [2.2, 2.2, 1.2], '#e05344', [0, 0.9, 0]),
    ]

    return { boxes, cyls, hoops }
  }, [])

  const padMat = useMemo(() => storybook({ color: '#6999b3', roughness: 0.85, rim: 0.22 }), [])
  const ringMat = useMemo(() => storybook({ color: '#dfd6c5', roughness: 0.92, rim: 0.18 }), [])
  const sandMat = useMemo(() => storybook({ color: '#dec28d', roughness: 0.96, rim: 0.12 }), [])
  const sy = baseTownHeight(SPRAY_PARK_POS[0], SPRAY_PARK_POS[1])
  const sdy = baseTownHeight(SAND_PLAY_POS[0], SAND_PLAY_POS[1])

  useLayoutEffect(() => {
    stampGroundAO(PLAYGROUND_POS[0], PLAYGROUND_POS[1], 8.5, 0.34)
    stampGroundAO(SPRAY_PARK_POS[0], SPRAY_PARK_POS[1], 9.2, 0.32)
  }, [])

  return (
    <group>
      {/* Circular Ty Warner Spray Park pad */}
      <mesh geometry={geo.cylinder(28)} material={ringMat} position={[SPRAY_PARK_POS[0], sy + 0.03, SPRAY_PARK_POS[1]]} scale={[17.0, 0.06, 17.0]} receiveShadow />
      <mesh geometry={geo.cylinder(28)} material={padMat} position={[SPRAY_PARK_POS[0], sy + 0.045, SPRAY_PARK_POS[1]]} scale={[14.2, 0.06, 14.2]} receiveShadow />
      {/* Sand Play Area */}
      <mesh geometry={geo.cylinder(20)} material={sandMat} position={[SAND_PLAY_POS[0], sdy + 0.03, SAND_PLAY_POS[1]]} scale={[15.0, 0.05, 19.0]} receiveShadow />
      {/* Secondary Blue-Roofed White-Post Octagonal Spray Shelter */}
      <BlueOctagonalShelter center={SPRAY_SHELTER_POS} radius={2.75} />
      <ParkAssembly pieces={boxes} />
      <ParkAssembly pieces={cyls} shape="cyl" />
      <ParkAssembly pieces={hoops} shape="torus" />
      <FunctionalSwingSet onSwing={onSwing} setOnSwing={setOnSwing} talk={talk} />
    </group>
  )
}

/* ── Landmark 7: SW Pond Catch-and-Release Fishing Pier ───────────────────── */

function PondFishingPier() {
  const { planks, pilings } = useMemo(() => {
    const px = -53.6
    const pz = 45.5
    const bankY = baseTownHeight(px + 0.3, pz)
    const deckY = Math.max(WATER_LEVEL + 0.66, bankY + 0.04)
    const planks: PieceSpec[] = [
      // Shore threshold apron & main walkway extending cleanly from dry bank out over pond
      p([px + 0.25, bankY + 0.035, pz], [1.1, 0.09, 2.05], '#7a5438'),
      p([px - 2.0, deckY, pz], [4.8, 0.12, 1.9], '#8c6242'),
      p([px - 4.6, deckY, pz], [2.1, 0.12, 4.6], '#8c6242'),
      // Walkway & T-head handrails
      p([px - 1.95, deckY + 0.88, pz - 0.82], [3.5, 0.08, 0.08], '#9e714e'),
      p([px - 1.95, deckY + 0.88, pz + 0.82], [3.5, 0.08, 0.08], '#9e714e'),
      p([px - 5.6, deckY + 0.88, pz], [0.1, 0.09, 4.5], '#9e714e'),
      p([px - 4.6, deckY + 0.88, pz - 2.25], [2.0, 0.09, 0.1], '#9e714e'),
      p([px - 4.6, deckY + 0.88, pz + 2.25], [2.0, 0.09, 0.1], '#9e714e'),
    ]
    const pilings: PieceSpec[] = []
    for (const [ox, oz] of [
      [-0.25, -0.82],
      [-0.25, 0.82],
      [-2.2, -0.82],
      [-2.2, 0.82],
      [-3.65, -2.1],
      [-3.65, 2.1],
      [-5.5, -2.1],
      [-5.5, 0],
      [-5.5, 2.1],
    ]) {
      pilings.push(p([px + ox, deckY - 0.35, pz + oz], [0.16, 2.4, 0.16], '#5e402b'))
    }
    return { planks, pilings }
  }, [])

  return (
    <group>
      <ParkAssembly pieces={planks} />
      <ParkAssembly pieces={pilings} shape="cyl" />
    </group>
  )
}

/* ── Landmark 8: Backstop Concessions, 3 Lighted Ballfields, Tennis/Pickleball, Fountain & Soccer */

function AthleticComplex() {
  const { boxes, poles, cones } = useMemo(() => {
    const cy = baseTownHeight(60.5, -26.6)
    const fy = baseTownHeight(FOUNTAIN_POS[0], FOUNTAIN_POS[1])
    const b1y = baseTownHeight(95.9, -61.2)
    const b2y = baseTownHeight(93.2, 7.5)
    const b3y = baseTownHeight(31.3, 19.7)
    const ty = baseTownHeight(60.0, -102.5)
    const sy = baseTownHeight(44.9, 85.7)

    const boxes: PieceSpec[] = [
      // The Backstop Concessions Building (Hex/Octagonal Hub between the 3 Baseball Diamonds)
      p([60.5, cy + 0.05, -26.6], [11.0, 0.1, 9.6], '#cfc7b9'),
      p([60.5, cy + 1.55, -26.6], [6.8, 3.0, 5.8], '#c9bea7'),
      p([60.5, cy + 1.2, -29.8], [3.4, 0.16, 0.6], '#f7f9fc'),
      // Three Lighted Baseball Diamonds (NE [95.9,-61.2], SE [93.2,7.5], Center-South [31.3,19.7])
      ...[
        [72.1, -36.7, b1y],
        [72.1, -16.3, b2y],
        [49.0, -12.2, b3y],
      ].flatMap(([bx, bz, y0]) => [
        p([bx, y0 + 0.06, bz], [1.0, 0.05, 1.0], '#f7f7f7', [0, Math.PI / 4, 0]),
        p([bx + 5.4, y0 + 0.06, bz - 5.4], [0.6, 0.05, 0.6], '#f7f7f7'),
        p([bx - 5.4, y0 + 0.06, bz + 5.4], [0.6, 0.05, 0.6], '#f7f7f7'),
        p([bx - 2.7, y0 + 1.9, bz + 2.7], [5.2, 3.8, 0.12], '#3b434a', [0, -Math.PI / 4, 0]),
        p([bx + 8.2, y0 + 1.05, bz - 9.5], [4.0, 2.0, 1.3], '#6b4d38'),
        p([bx + 8.2, y0 + 2.1, bz - 9.5], [4.3, 0.16, 1.6], '#2582da'),
      ]),
      // NE Tennis & Pickleball Courts
      p([60.0, ty + 0.03, -102.5], [21.6, 0.06, 21.6], '#356346'),
      p([54.6, ty + 0.05, -102.5], [7.2, 0.05, 16.0], '#2d5b88'),
      p([65.4, ty + 0.05, -102.5], [7.2, 0.05, 16.0], '#2d5b88'),
      ...[54.6, 65.4].flatMap((tx) => [
        p([tx, ty + 0.5, -102.5], [7.0, 0.84, 0.05], '#cfd6de'),
        p([tx, ty + 0.94, -102.5], [7.05, 0.06, 0.07], '#ffffff'),
      ]),
      // South Multi-Use Soccer Goalposts
      p([44.9, sy + 2.0, 69.4], [4.4, 0.12, 0.12], '#f4f6f8'),
      p([44.9, sy + 2.0, 96.6], [4.4, 0.12, 0.12], '#f4f6f8'),
      // Northern Fountain Garden Plaza coping
      p([FOUNTAIN_POS[0], fy + 0.25, FOUNTAIN_POS[1]], [4.6, 0.5, 4.6], '#cbc2b2'),
      // Stadium light tower cross-arms (visible above tree line from Sled Hill)
      p([80.2, b1y + 14.5, -42.2], [2.0, 0.26, 0.26], '#dbe2e8'),
      p([112.2, b1y + 14.5, -74.8], [2.0, 0.26, 0.26], '#dbe2e8'),
      p([78.9, b2y + 14.5, 19.0], [2.0, 0.26, 0.26], '#dbe2e8'),
      p([111.5, b2y + 14.5, -5.4], [2.0, 0.26, 0.26], '#dbe2e8'),
      p([21.8, b3y + 14.5, 32.6], [2.0, 0.26, 0.26], '#dbe2e8'),
      p([51.7, b3y + 14.5, 32.6], [2.0, 0.26, 0.26], '#dbe2e8'),
    ]

    const cones: PieceSpec[] = [
      p([60.5, cy + 3.85, -26.6], [9.0, 1.65, 8.2], '#2582da', [0, Math.PI / 4, 0]),
    ]

    const poles: PieceSpec[] = [
      // Soccer posts
      p([42.7, sy + 1.0, 69.4], [0.12, 2.0, 0.12], '#f4f6f8'),
      p([47.1, sy + 1.0, 69.4], [0.12, 2.0, 0.12], '#f4f6f8'),
      p([42.7, sy + 1.0, 96.6], [0.12, 2.0, 0.12], '#f4f6f8'),
      p([47.1, sy + 1.0, 96.6], [0.12, 2.0, 0.12], '#f4f6f8'),
      // Fountain tier water jets
      p([FOUNTAIN_POS[0], fy + 0.85, FOUNTAIN_POS[1]], [0.8, 1.25, 0.8], '#6ea8c9'),
      p([FOUNTAIN_POS[0], fy + 1.45, FOUNTAIN_POS[1]], [0.32, 0.75, 0.32], '#d9eef8'),
      // Tall East ballfield stadium light poles visible from Sled Hill
      p([80.2, b1y + 7.2, -42.2], [0.26, 14.5, 0.26], '#4b525a'),
      p([112.2, b1y + 7.2, -74.8], [0.26, 14.5, 0.26], '#4b525a'),
      p([78.9, b2y + 7.2, 19.0], [0.26, 14.5, 0.26], '#4b525a'),
      p([111.5, b2y + 7.2, -5.4], [0.26, 14.5, 0.26], '#4b525a'),
      p([21.8, b3y + 7.2, 32.6], [0.26, 14.5, 0.26], '#4b525a'),
      p([51.7, b3y + 7.2, 32.6], [0.26, 14.5, 0.26], '#4b525a'),
      // Burr Oak West outdoor fitness rig
      p([-123.3, baseTownHeight(-123.3, -12.0) + 1.15, -12.0], [0.12, 2.3, 0.12], '#e66c40'),
    ]

    return { boxes, poles, cones }
  }, [])

  useLayoutEffect(() => {
    stampGroundAO(60.5, -26.6, 6.2, 0.4)
    stampGroundAO(60.0, -102.5, 10.5, 0.28)
    stampGroundAO(FOUNTAIN_POS[0], FOUNTAIN_POS[1], 3.8, 0.34)
  }, [])

  return (
    <group>
      <ParkAssembly pieces={boxes} />
      <ParkAssembly pieces={poles} shape="cyl" />
      <ParkAssembly pieces={cones} shape="cone" />
    </group>
  )
}

/* ── Hilltop Nervousness & Reunion Controller ────────────────────────────── */

function HilltopStoryController({
  reunionStarted,
  reunionBroken,
  setReunionStarted,
  onStartReunion,
  onReunionBreak,
}: {
  reunionStarted: boolean
  reunionBroken: boolean
  setReunionStarted: (v: boolean) => void
  onStartReunion: () => void
  onReunionBreak: () => void
}) {
  const { camera, scene } = useThree()
  const dialogue = useGame((s) => s.dialogue)
  const heartbeatAccRef = useRef(0)
  const stopNearAccRef = useRef(0)
  const nervousOnRef = useRef(false)
  const breakTriggeredRef = useRef(false)
  const breakTimersRef = useRef<ReturnType<typeof setTimeout>[]>([])
  const coolFogColor = useMemo(() => new THREE.Color('#2c3c4f'), [])

  useEffect(() => {
    return () => {
      breakTimersRef.current.forEach(clearTimeout)
      breakTimersRef.current = []
      delete document.documentElement.dataset.nervous
      runtime.holdControl('hill-reunion', false)
      runtime.camDistanceTarget = 4.85
    }
  }, [])

  useEffect(() => {
    if (!reunionStarted || dialogue !== null || breakTriggeredRef.current) return
    breakTriggeredRef.current = true
    delete document.documentElement.dataset.nervous

    // Brief hold on the golden vista -> emotional break (warmth cools, whisper fades,
    // Nick disappears) -> quiet dissolve into Level 3 ("The Storm Road").
    breakTimersRef.current.push(
      setTimeout(() => {
        onReunionBreak()
        audio.setMusicIntensity(0.24)
        audio.distantThunder(0.84)
        useGame.getState().showWhisper('…always right behind—', 'murmur')
      }, 1250),
      setTimeout(() => {
        useGame.getState().setNarration('And then the warmth went quiet.')
      }, 2650),
      setTimeout(() => {
        useGame
          .getState()
          .transitionToChapter('stormRoad', 'LIBERTY PARK. TOTAL FUCKING DARKNESS.')
      }, 4300),
    )
  }, [reunionStarted, dialogue, onReunionBreak])

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const s = useGame.getState()
    if (s.phase !== 'playing') return

    if (!reunionStarted) {
      const distToBench = Math.hypot(
        runtime.playerPos.x - HILL_BENCH[0],
        runtime.playerPos.z - HILL_BENCH[1],
      )
      const nearSummit = distToBench <= 13.5 && runtime.playerPos.y >= HILL.height * 0.62

      if (nearSummit) {
        if (!nervousOnRef.current) {
          nervousOnRef.current = true
          document.documentElement.dataset.nervous = 'true'
          heartbeatAccRef.current = 1.15
        }
        heartbeatAccRef.current += dt
        if (heartbeatAccRef.current >= 1.35) {
          heartbeatAccRef.current = 0
          audio.cue('heartbeat')
        }

        const cam = camera as THREE.PerspectiveCamera
        const calm = s.settings.reduceCameraMotion || s.settings.reduceMotion
        runtime.camDistanceTarget = 4.05
        if (!director.isActive() && !calm) {
          const nextFov = damp(cam.fov, 49.0, 5.5, dt)
          if (Math.abs(cam.fov - nextFov) > 0.01) {
            cam.fov = nextFov
            cam.updateProjectionMatrix()
          }
          runtime.camPitch = THREE.MathUtils.clamp(
            runtime.camPitch + Math.sin(t * 2.7) * 0.00055,
            -0.42,
            1.02,
          )
        }

        if (distToBench <= 1.85 && runtime.playerSpeed < 0.16 && !s.dialogue && !s.cinematic) {
          stopNearAccRef.current += dt
          if (stopNearAccRef.current >= 0.75) {
            setReunionStarted(true)
            onStartReunion()
          }
        } else {
          stopNearAccRef.current = 0
        }
      } else if (nervousOnRef.current) {
        nervousOnRef.current = false
        delete document.documentElement.dataset.nervous
        runtime.camDistanceTarget = 4.85
        stopNearAccRef.current = 0
      }
      return
    }

    if (reunionBroken && scene.fog instanceof THREE.Fog) {
      scene.fog.color.lerp(coolFogColor, Math.min(1, dt * 1.15))
    }
  })

  return null
}

/** Sequential paved-trail waypoint tracker so compass & wisps follow the park trails accurately. */
function TrailWaypointTracker({
  gazeboDone,
  onWaypointChange,
}: {
  gazeboDone: boolean
  onWaypointChange: (idx: number) => void
}) {
  const idxRef = useRef(0)
  const prevPhaseRef = useRef(gazeboDone)

  useEffect(() => {
    if (prevPhaseRef.current !== gazeboDone) {
      prevPhaseRef.current = gazeboDone
      idxRef.current = 0
      onWaypointChange(0)
    }
  }, [gazeboDone, onWaypointChange])

  useFrame(() => {
    const list = gazeboDone ? WAYPOINTS_TO_HILL : WAYPOINTS_TO_GAZEBO
    const px = runtime.playerPos.x
    const pz = runtime.playerPos.z
    let cur = idxRef.current
    if (cur < list.length - 1) {
      const target = list[cur]
      const next = list[cur + 1]
      const dCur = Math.hypot(px - target[0], pz - target[1])
      const dNext = Math.hypot(px - next[0], pz - next[1])
      if (dCur < 14 || dNext + 3 < dCur) {
        cur = cur + 1
        idxRef.current = cur
        onWaypointChange(cur)
      }
    }
  })

  return null
}

const GOLDEN_SUN_AZIMUTH = Math.atan2(0.74, 0.64)

const GOLDEN_RAY_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vViewDirW;
  varying vec2 vUv;
  varying float vPhase;
  varying float vFogDepth;

  void main() {
    vUv = uv;
    vec4 world = modelMatrix * instanceMatrix * vec4( position, 1.0 );
    mat3 instMat = mat3( modelMatrix ) * mat3( instanceMatrix );
    vNormalW = normalize( instMat * normal );
    vViewDirW = normalize( cameraPosition - world.xyz );
    vec4 origin = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
    vPhase = fract( origin.x * 0.073 + origin.z * 0.059 ) * 6.2831;
    vec4 mvPosition = viewMatrix * world;
    vFogDepth = - mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
  }
`

const GOLDEN_RAY_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  varying vec3 vNormalW;
  varying vec3 vViewDirW;
  varying vec2 vUv;
  varying float vPhase;

  void main() {
    float through = abs( dot( normalize( vNormalW ), normalize( vViewDirW ) ) );
    through = pow( through, 1.65 );
    float fall = smoothstep( 0.0, 0.16, vUv.y ) * ( 1.0 - smoothstep( 0.48, 1.0, vUv.y ) );
    float filaments = 0.72
      + 0.18 * sin( vUv.x * 18.8495 + vPhase + uTime * 0.22 )
      + 0.12 * sin( vUv.x * 31.4159 - vPhase * 1.7 - uTime * 0.17 );
    float swell = 0.84 + 0.16 * sin( uTime * 0.34 + vUv.y * 2.6 + vPhase );
    float distFade = 1.0 - smoothstep( 48.0, 165.0, vFogDepth );
    float alpha = through * fall * filaments * swell * distFade * uOpacity;
    if ( alpha <= 0.002 ) discard;
    gl_FragColor = vec4( uColor, alpha );
    #include <fog_fragment>
  }
`

function GoldenSunRays({ positions }: { positions: [number, number, number][] }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const height = 26
  const geometry = useMemo(() => new THREE.CylinderGeometry(1.45, 3.6, height, 16, 1, true), [])
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: GOLDEN_RAY_VERT,
        fragmentShader: GOLDEN_RAY_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color('#ffd068') },
          uOpacity: { value: 0.125 },
          uTime: { value: 0 },
          fogColor: { value: new THREE.Color('#000000') },
          fogNear: { value: 1 },
          fogFar: { value: 100 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: true,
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
    const mesh = ref.current
    if (!mesh || positions.length === 0) return
    const up = new THREE.Vector3(0, 1, 0)
    const rayDir = new THREE.Vector3(0.74, 0.96, 0.64).normalize()
    const quat = new THREE.Quaternion().setFromUnitVectors(up, rayDir)
    const dummy = new THREE.Object3D()
    positions.forEach(([x, y, z], i) => {
      const centerOffset = height * 0.44
      dummy.position.set(
        x + rayDir.x * centerOffset,
        y - 0.5 + rayDir.y * centerOffset,
        z + rayDir.z * centerOffset,
      )
      dummy.quaternion.copy(quat)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [positions])

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime
  })

  if (positions.length === 0) return null
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, positions.length]}
      geometry={geometry}
      material={material}
      frustumCulled={false}
      renderOrder={8}
    />
  )
}

function ParkGlow({ stage }: { stage: number }) {
  const lightRef = useRef<THREE.PointLight>(null)
  const warm = useMemo(() => new THREE.Color('#e89942'), [])
  const golden = useMemo(() => new THREE.Color('#ffca6a'), [])
  const cool = useMemo(() => new THREE.Color('#5a789a'), [])

  useFrame((_, dt) => {
    const l = lightRef.current
    if (!l) return
    const targetIntensity = stage === 0 ? 0.55 : stage === 1 ? 1.85 : stage === 2 ? 2.7 : 3.5
    const targetColor = stage === 0 ? cool : stage >= 2 ? golden : warm
    l.intensity = damp(l.intensity, targetIntensity, 1.5, dt)
    l.color.lerp(targetColor, Math.min(1, dt * 1.4))
  })

  return (
    <pointLight
      ref={lightRef}
      color="#e89942"
      intensity={1.85}
      distance={75}
      decay={1.5}
      position={[0, 12, 0]}
    />
  )
}

export function TownScene() {
  const [catPets, setCatPets] = useState(0)
  const [onSwing, setOnSwing] = useState(false)
  const [gazeboSeated, setGazeboSeated] = useState(false)
  const [gazeboGhost, setGazeboGhost] = useState(false)
  const [gazeboLeafBurst, setGazeboLeafBurst] = useState(false)
  const [gazeboDone, setGazeboDone] = useState(false)
  const [reunionStarted, setReunionStarted] = useState(false)
  const [reunionBroken, setReunionBroken] = useState(false)
  const [waypointIdx, setWaypointIdx] = useState(0)
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([])

  const clearTimers = useCallback(() => {
    timersRef.current.forEach(clearTimeout)
    timersRef.current = []
  }, [])

  useEffect(() => {
    runtime.questGuideSeconds = 14
    runtime.camPitch = 0.11
    return () => {
      clearTimers()
      delete document.documentElement.dataset.nervous
      runtime.holdControl('gazebo-beat', false)
      runtime.holdControl('hill-reunion', false)
      runtime.holdControl('swings', false)
      runtime.posing = null
      runtime.puppet = null
      director.hold(null)
    }
  }, [clearTimers])

  useSceneIntro(() => {
    const card = CHAPTER_TITLES.town
    useGame.getState().showChapterCard(card.title, card.subtitle)
  }, 0.55)

  const activeList = gazeboDone ? WAYPOINTS_TO_HILL : WAYPOINTS_TO_GAZEBO
  const safeWp = activeList[Math.min(waypointIdx, activeList.length - 1)]
  useObjective(
    [safeWp[0], baseTownHeight(safeWp[0], safeWp[1]), safeWp[1]],
    gazeboDone
      ? waypointIdx < activeList.length - 1
        ? 'follow the long trail north'
        : 'the top of the hill'
      : waypointIdx < activeList.length - 1
        ? 'follow the trail east'
        : 'the gazebo',
  )

  const talk = useCallback((id: string) => {
    useGame.getState().startDialogue(getDialogue(id))
    audio.cue('ui')
  }, [])

  const handleGazeboSit = useCallback(() => {
    if (gazeboSeated || gazeboDone) return
    clearTimers()
    setGazeboSeated(true)
    const gx = GAZEBO_POS[0]
    const gz = GAZEBO_POS[1]
    const gy = baseTownHeight(gx, gz)

    runtime.holdControl('gazebo-beat', true)
    runtime.puppet = { path: [], facing: 0, pace: 0, slide: true, arrived: true }
    runtime.playerPos.set(gx, gy + 0.16, gz - 2.05)
    runtime.playerFacing = 0
    runtime.posing = (fig) => {
      fig.sit(1, 0.44)
      fig.reach(0, _gazeboRestL, 0.8)
      fig.reach(1, _gazeboRestR, 0.8)
    }

    director.hold({
      pos: [gx - 1.85, gy + 1.9, gz + 1.65],
      look: [gx + 0.75, gy + 1.15, gz - 2.1],
      duration: 0.95,
      fov: 50,
    })

    talk('town.gazeboSit')

    timersRef.current.push(
      setTimeout(() => {
        useGame.getState().showWhisper('still... always right behind you <3', 'love')
        setGazeboGhost(true)
      }, 2000),
      setTimeout(() => {
        setGazeboGhost(false)
        setGazeboLeafBurst(true)
      }, 5500),
      setTimeout(() => {
        runtime.posing = null
        runtime.puppet = null
        runtime.playerPos.set(gx, gy + 0.16, gz)
        director.hold(null)
        runtime.holdControl('gazebo-beat', false)
        setGazeboSeated(false)
        setGazeboDone(true)
        runtime.questGuideSeconds = 18
        talk('town.gazeboAfter')
      }, 6700),
    )
  }, [clearTimers, gazeboDone, gazeboSeated, talk])

  const handleStartReunion = useCallback(() => {
    setReunionStarted(true)
    const bx = HILL_BENCH[0]
    const bz = HILL_BENCH[1]
    const by = baseTownHeight(bx, bz)
    const cos = Math.cos(HILL_BENCH_ROT)
    const sin = Math.sin(HILL_BENCH_ROT)
    const seatX = bx + 0.42 * cos + 0.08 * sin
    const seatZ = bz - 0.42 * sin + 0.08 * cos

    runtime.holdControl('hill-reunion', true)
    runtime.puppet = {
      path: [],
      facing: HILL_BENCH_ROT - 0.18,
      pace: 0,
      slide: true,
      arrived: true,
    }
    runtime.playerPos.set(seatX, by + 0.06, seatZ)
    runtime.playerFacing = HILL_BENCH_ROT - 0.18
    runtime.posing = (fig) => {
      fig.sit(1, 0.46)
    }

    const camBackX = bx - sin * 2.8 - cos * 0.85
    const camBackZ = bz - cos * 2.8 + sin * 0.85
    director.hold({
      pos: [camBackX, by + 1.98, camBackZ],
      look: [bx + sin * 22 + cos * 1.4, by - 4.5, bz + cos * 22 - sin * 1.4],
      duration: 1.1,
      fov: 48,
    })

    talk('town.hillReunion')
  }, [talk])

  const handleReunionBreak = useCallback(() => {
    setReunionBroken(true)
  }, [])

  const nickBenchPos = useMemo<[number, number, number]>(() => {
    const bx = HILL_BENCH[0]
    const bz = HILL_BENCH[1]
    const by = baseTownHeight(bx, bz)
    const cos = Math.cos(HILL_BENCH_ROT)
    const sin = Math.sin(HILL_BENCH_ROT)
    return [bx - 0.42 * cos + 0.06 * sin, by + 0.48, bz + 0.42 * sin + 0.06 * cos]
  }, [])

  const gazeboGhostPos = useMemo<[number, number, number]>(() => {
    const gx = GAZEBO_POS[0]
    const gz = GAZEBO_POS[1]
    return [gx + 2.05, baseTownHeight(gx, gz) + 0.16, gz - 2.05]
  }, [])

  const trees = useMemo<TreeSpec[]>(() => {
    const rand = mulberry32(303)
    const out: TreeSpec[] = []
    // Authored tree candidates across the compact park (loop keeps `i < 245` invariant intact)
    for (let i = 0; i < 245; i++) {
      const x = (rand() - 0.5) * 270
      const z = (rand() - 0.5) * 252
      if (onParkPath(x, z, 4.1)) continue
      if (pondFactor(x, z) < 1.2 || lowerPondFactor(x, z) < 1.2 || nwPondFactor(x, z) < 1.25 || nePondFactor(x, z) < 1.25) continue
      if (inHardscapeZone(x, z)) continue
      // Keep Sled Hill southeast slope & summit sightlines open above the pine cluster
      if (x > HILL.x - 10 && x < HILL.x + 36 && z > HILL.z - 10 && z < HILL.z + 36) continue
      if (Math.hypot(x - HILL.x, z - HILL.z) < 14.0) continue
      // Keep a clear SW Pond Shore-to-Big-Hill Vista Corridor toward Ty Warner Hill
      if (distToSegmentSq(x, z, -51.0, 53.25, HILL.x, HILL.z) < 16 * 16) continue
      // Keep Spawn -> Main Gate -> Left Volleyball Courts & Right Long Pavilion sightlines crisp
      if (x > -118 && x < -72 && z > -16 && z < 38) continue
      if (Math.hypot(x - GAZEBO_POS[0], z - GAZEBO_POS[1]) < 8.0) continue
      if (Math.hypot(x - CLOCK_POS[0], z - CLOCK_POS[1]) < 6.5) continue

      const roll = rand()
      out.push({
        x,
        z,
        y: baseTownHeight(x, z),
        scale: 0.9 + rand() * 0.9,
        rotation: rand() * Math.PI * 2,
        style: pondFactor(x, z) < 1.48 ? 'willow' : roll < 0.24 ? 'pine' : roll < 0.5 ? 'roadside' : 'round',
      })
    }
    // Iconic conifer cluster framing the eastern shoulder of Sled Hill cleanly
    for (const [px, pz, sc] of [
      [-48.5, -45.0, 1.22],
      [-44.0, -50.5, 1.45],
      [-40.5, -44.5, 1.16],
      [-37.5, -52.5, 1.32],
      [-35.0, -47.0, 1.08],
    ] as const) {
      out.push({ x: px, z: pz, y: baseTownHeight(px, pz), scale: sc, rotation: 0.4, style: 'pine' })
    }
    // Outer park perimeter tree line
    for (let j = 0; j < 130; j++) {
      const a = (j / 130) * Math.PI * 2 + rand() * 0.04
      const rx = 139 + rand() * 11
      const rz = 128 + rand() * 11
      const x = Math.cos(a) * rx
      const z = Math.sin(a) * rz
      if (x < -118 && Math.abs(z - MAIN_GATE[1]) < 18) continue
      if (onParkPath(x, z, 4.1) || inWaterOrShore(x, z) || inHardscapeZone(x, z)) continue
      out.push({
        x,
        z,
        y: baseTownHeight(x, z),
        scale: 1.0 + rand() * 0.85,
        rotation: rand() * Math.PI * 2,
        style: j % 4 === 0 ? 'pine' : 'round',
      })
    }
    return out
  }, [])

  const accept = useCallback(
    (x: number, z: number) =>
      !onParkPath(x, z, 2.2) &&
      pondFactor(x, z) > 1.15 &&
      lowerPondFactor(x, z) > 1.15 &&
      nwPondFactor(x, z) > 1.18 &&
      nePondFactor(x, z) > 1.18 &&
      !inHardscapeZone(x, z),
    [],
  )

  const pondEdgeAccept = useCallback((x: number, z: number) => {
    const pf = pondFactor(x, z)
    return (
      pf > 0.88 &&
      pf < 1.12 &&
      !onParkPath(x, z, 2.0) &&
      Math.hypot(x - -56.5, z - 45.5) > 4.0 &&
      Math.hypot(x - -51.0, z - 53.25) > 5.0
    )
  }, [])

  const bushRockAccept = useCallback(
    (x: number, z: number) => {
      if (!accept(x, z)) return false
      const dxH = x - HILL.x
      const dzH = z - HILL.z
      if (Math.hypot(dxH, dzH) < 14.0) return false
      if (dxH > -6 && dxH < HILL.radius * 0.96 && dzH > -6 && dzH < HILL.radius * 0.96) return false
      const h0 = baseTownHeight(x, z)
      const maxDelta = Math.max(
        Math.abs(baseTownHeight(x + 0.9, z) - h0),
        Math.abs(baseTownHeight(x - 0.9, z) - h0),
        Math.abs(baseTownHeight(x, z + 0.9) - h0),
        Math.abs(baseTownHeight(x, z - 0.9) - h0),
      )
      return maxDelta <= 0.25
    },
    [accept],
  )

  const lowerPondEdgeAccept = useCallback((x: number, z: number) => {
    const pf = lowerPondFactor(x, z)
    return pf > 0.88 && pf < 1.12 && !onParkPath(x, z, 2.0)
  }, [])

  const nwPondEdgeAccept = useCallback((x: number, z: number) => {
    const pf = nwPondFactor(x, z)
    return pf > 0.88 && pf < 1.12 && !onParkPath(x, z, 2.0)
  }, [])

  const nePondEdgeAccept = useCallback((x: number, z: number) => {
    const pf = nePondFactor(x, z)
    return pf > 0.88 && pf < 1.12 && !onParkPath(x, z, 2.0)
  }, [])

  const stoneMat = useMemo(() => storybook({ color: '#c4b59d', roughness: 0.96, rim: 0.16 }), [])
  const bellBronze = useMemo(() => storybook({ color: '#b5894f', roughness: 0.42, metalness: 0.52, rim: 0.55 }), [])
  const goldenRayAnchors = useMemo<[number, number, number][]>(
    () => [
      [-97, baseTownHeight(-97, 12), 12],
      [-79, baseTownHeight(-79, 12), 12],
      [-64, baseTownHeight(-64, -10), -10],
      [-32, baseTownHeight(-32, -12), -12],
      [-15, baseTownHeight(-15, -24), -24],
      [41, baseTownHeight(41, -44), -44],
      [-56, baseTownHeight(-56, 48), 48],
      [-34, baseTownHeight(-34, -112), -112],
      [-82, baseTownHeight(-82, -78), -78],
    ],
    [],
  )
  const localShaftAnchors = useMemo<[number, number, number][]>(() => {
    const cos = Math.cos(-GOLDEN_SUN_AZIMUTH)
    const sin = Math.sin(-GOLDEN_SUN_AZIMUTH)
    return goldenRayAnchors.map(([wx, wy, wz]) => [
      wx * cos + wz * sin,
      wy,
      -wx * sin + wz * cos,
    ])
  }, [goldenRayAnchors])

  return (
    <SceneKit
      chapter="town"
      palette={palette}
      height={townHeight}
      bounds={{ minX: -146, maxX: 144, minZ: -134, maxZ: 132 }}
      spawn={{ position: [MAIN_GATE[0], 0, MAIN_GATE[1]], facing: Math.PI / 2 }}
      ambience="town"
      music="town"
      stars={0.08}
      wind={1.05}
      surface="stone"
      mist={0.36}
      mistHeight={1.1}
      mistColor="#c89248"
      fogGround={0.22}
      volumetricLight={0.26}
      volumetricColor="#ffd272"
    >
      <CameraFraming distance={5.75} lookHeight={1.42} />
      <Clouds count={14} height={68} spread={320} color="#ffd992" opacity={0.54} />
      <ParkGlow stage={reunionBroken ? 0 : reunionStarted ? 3 : gazeboDone ? 2 : 1} />

      <Terrain
        height={baseTownHeight}
        center={[-2, -2]}
        width={520}
        depth={480}
        step={2.5}
        palette={palette}
        tint={parkTint}
        season="autumn"
      />
      <ParkTrailNetwork />

      {/* ═══ 1. WEST GATE ARCHWAY SPAWN (FACING EAST INTO TY WARNER PARK) ═ */}
      <MainGateEntrance />
      <GrassField
        count={120}
        center={[GATE_ARCH_X + 4.5, MAIN_GATE[1] - 6.8]}
        size={[5.2, 5.4]}
        height={baseTownHeight}
        accept={accept}
        colorA="#8c9a4e"
        colorB="#5d6b34"
        seed={721}
      />
      <GrassField
        count={120}
        center={[GATE_ARCH_X + 4.5, MAIN_GATE[1] + 6.8]}
        size={[5.2, 5.4]}
        height={baseTownHeight}
        accept={accept}
        colorA="#8c9a4e"
        colorB="#5d6b34"
        seed={722}
      />
      <FlowerField
        count={48}
        center={[GATE_ARCH_X + 2.5, MAIN_GATE[1]]}
        size={[6.5, 16.5]}
        height={baseTownHeight}
        accept={accept}
        colors={['#d82828', '#ee628a', '#f7f1ea', '#ef8030']}
        seed={723}
      />
      <Interactable
        id="park-sign"
        verb="inspect"
        label="the Ty Warner Park entrance sign"
        position={[GATE_ARCH_X - 1.2, 0, MAIN_GATE[1]]}
        radius={3.8}
        onInteract={() => talk('town.parkSign')}
      />
      <Bench position={[MAIN_GATE[0] + 1.4, baseTownHeight(MAIN_GATE[0] + 1.4, MAIN_GATE[1] + 5.0) + 0.06, MAIN_GATE[1] + 5.0]} rotation={2.15} />
      <Lantern position={[GATE_ARCH_X + 6.8, baseTownHeight(GATE_ARCH_X + 6.8, MAIN_GATE[1] - 3.8), MAIN_GATE[1] - 3.8]} lit realLight intensity={6.5} />
      <Signpost
        position={[GATE_ARCH_X + 6.6, baseTownHeight(GATE_ARCH_X + 6.6, MAIN_GATE[1] + 4.8), MAIN_GATE[1] + 4.8]}
        rotation={0.15}
        arms={[
          { text: 'Long Pavilion (Right)', angle: 0.15, height: 2.22 },
          { text: 'Sand Volleyball (Left)', angle: 2.85, height: 1.9 },
          { text: 'Clock Tower & Gazebo', angle: 1.48, height: 1.58 },
          { text: 'Big Sled Hill', angle: 2.12, height: 1.26 },
        ]}
      />
      <ParkSign
        position={[GATE_ARCH_X + 2.6, baseTownHeight(GATE_ARCH_X + 2.6, MAIN_GATE[1] - 5.6), MAIN_GATE[1] - 5.6]}
        rotation={Math.PI / 2 - 0.35}
        scale={0.9}
        text="Ty Warner Park"
        lit
      />
      <Planter position={[GATE_ARCH_X + 7.2, baseTownHeight(GATE_ARCH_X + 7.2, MAIN_GATE[1] - 3.2), MAIN_GATE[1] - 3.2]} rotation={0.2} bloom="#e66b2e" />
      <Planter position={[GATE_ARCH_X + 7.2, baseTownHeight(GATE_ARCH_X + 7.2, MAIN_GATE[1] + 3.2), MAIN_GATE[1] + 3.2]} rotation={-0.3} bloom="#f2b238" />

      {/* ═══ 2. LEFT OF SPAWN: TWO SAND VOLLEYBALL COURTS ════════════════════ */}
      <SandVolleyballCourts />
      <Interactable
        id="ty-volleyball"
        verb="inspect"
        label="the sand volleyball courts"
        position={[VOLLEYBALL_POS[0], 0, VOLLEYBALL_POS[1] + 7.2]}
        radius={4.0}
        onInteract={() => talk('town.volleyball')}
      />

      {/* ═══ 3. RIGHT OF SPAWN: LONG JAMES M. LONG TIMBER PAVILION ═══════════ */}
      <JamesMLongPavilion />
      <StringLights
        from={[PAVILION_POS[0] - 8.5 * 0.86, PAVILION_POS[1] - 5.8 * 0.76]}
        to={[PAVILION_POS[0] + 9.5 * 0.86, PAVILION_POS[1] - 5.8 * 0.76]}
        height={3.25}
        sag={0.42}
        count={13}
        color={palette.accentWarm}
        lit
      />
      <group position={[PAVILION_POS[0] + 15.6 * 0.86, baseTownHeight(PAVILION_POS[0] + 15.6 * 0.86, PAVILION_POS[1] - 3.6), PAVILION_POS[1] - 3.6]}>
        <mesh geometry={geo.cylinder(8)} material={stoneMat} position={[0, 1.45, 0]} scale={[0.28, 2.9, 0.28]} castShadow />
        <mesh geometry={geo.cone(10)} material={bellBronze} position={[0, 3.05, 0]} scale={[0.52, 0.58, 0.52]} castShadow />
      </group>
      <Interactable
        id="town-bell"
        verb="ring"
        label="the pavilion bell"
        position={[PAVILION_POS[0] + 15.6 * 0.86, 0, PAVILION_POS[1] - 3.6]}
        radius={2.4}
        onInteract={() => {
          audio.cue('bell')
          talk('town.bell')
        }}
      />
      <Cat position={[PAVILION_POS[0] + 12.2 * 0.86, baseTownHeight(PAVILION_POS[0] + 12.2 * 0.86, PAVILION_POS[1] - 6.0) + 0.12, PAVILION_POS[1] - 6.0]} rotation={2.6} content={catPets > 0 ? 1 : 0} />
      <Interactable
        id="town-cat"
        verb="pet"
        label="June"
        position={[PAVILION_POS[0] + 12.2 * 0.86, 0, PAVILION_POS[1] - 6.0]}
        radius={2.2}
        onInteract={() => {
          setCatPets((n) => n + 1)
          audio.cue('pet')
          talk(catPets > 0 ? 'town.cat.again' : 'town.cat')
        }}
      />

      {/* ═══ 4. CENTRAL 4-SIDED CLOCK TOWER ════════════════════════════════ */}
      <ClockTower />
      <Interactable
        id="town-clock-tower"
        verb="inspect"
        label="the clock tower"
        position={[CLOCK_POS[0], 0, CLOCK_POS[1]]}
        radius={3.6}
        onInteract={() => talk('town.clockTower')}
      />
      <Lantern position={[CLOCK_POS[0] + 4.8, baseTownHeight(CLOCK_POS[0] + 4.8, CLOCK_POS[1] - 3.8), CLOCK_POS[1] - 3.8]} lit realLight intensity={6.5} />

      {/* ═══ 5. GAZEBO MUSIC/PA (BLUE TWO-TIER ROOF & WHITE POSTS, BEAT 1) ══ */}
      <OctagonalGazebo />
      <Interactable
        id="ty-gazebo-sit"
        verb="sit"
        label="sit in the gazebo"
        position={[GAZEBO_POS[0], 0, GAZEBO_POS[1]]}
        radius={3.8}
        enabled={() => !gazeboSeated && !gazeboDone}
        onInteract={handleGazeboSit}
      />
      <Interactable
        id="ty-gazebo"
        verb="inspect"
        label="the Gazebo"
        position={[GAZEBO_POS[0], 0, GAZEBO_POS[1]]}
        radius={3.8}
        enabled={() => gazeboDone}
        onInteract={() => talk('town.gazebo')}
      />
      <Silhouette
        position={gazeboGhostPos}
        rotation={-Math.PI * 0.75}
        presence={gazeboGhost ? 0.44 : 0}
        approachFrom={0.6}
        scale={1.0}
      />
      {gazeboLeafBurst ? (
        <Particles
          kind="leaf"
          count={46}
          center={[gazeboGhostPos[0], gazeboGhostPos[1] + 1.2, gazeboGhostPos[2]]}
          size={[4.5, 3.2, 4.5]}
          colors={PARK_AUTUMN_CANOPY.slice(0, 5)}
          scale={0.14}
          seed={811}
        />
      ) : null}
      <Lantern
        position={[GAZEBO_POS[0] - 4.1, baseTownHeight(GAZEBO_POS[0] - 4.1, GAZEBO_POS[1] + 4.1), GAZEBO_POS[1] + 4.1]}
        lit
        realLight
        intensity={6.0}
      />
      <Planter position={[GAZEBO_POS[0] - 3.5, baseTownHeight(GAZEBO_POS[0] - 3.5, GAZEBO_POS[1] - 2.4), GAZEBO_POS[1] - 2.4]} rotation={0.4} bloom="#f0b05b" />
      <Planter position={[GAZEBO_POS[0] + 3.5, baseTownHeight(GAZEBO_POS[0] + 3.5, GAZEBO_POS[1] + 2.4), GAZEBO_POS[1] + 2.4]} rotation={-0.5} bloom="#d96b43" />

      {/* ═══ 6. SW PONDS, FISHING PIER & POND SHORE PROMENADE ═══════════════ */}
      <Water
        width={68}
        depth={52}
        position={[-72.1, WATER_LEVEL, 51.7]}
        shallow="#497b74"
        deep="#1e3d42"
        glint={palette.accentWarm}
        sunDir={palette.sunDir}
      />
      <Water
        width={54}
        depth={52}
        position={[-53.4, WATER_LEVEL, 74.3]}
        shallow="#497b74"
        deep="#1e3d42"
        glint={palette.accentWarm}
        sunDir={palette.sunDir}
      />
      <PondFishingPier />
      <Reeds
        count={160}
        center={[-72.1, 51.7]}
        size={[64, 48]}
        height={baseTownHeight}
        accept={pondEdgeAccept}
        color="#878d4a"
        seed={69}
      />
      <Reeds
        count={120}
        center={[-53.4, 74.3]}
        size={[54, 52]}
        height={baseTownHeight}
        accept={lowerPondEdgeAccept}
        color="#7f8846"
        seed={72}
      />
      <Interactable
        id="ty-pier"
        verb="inspect"
        label="the fishing pier"
        position={[-55.2, 0, 45.5]}
        radius={3.0}
        onInteract={() => talk('town.pier')}
      />
      <Ducks
        path={[
          [-77.5, 53.0],
          [-70.7, 49.0],
          [-64.0, 50.3],
          [-72.1, 57.1],
        ]}
        waterLevel={WATER_LEVEL}
      />
      <Interactable
        id="town-ducks"
        verb="inspect"
        label="the pond ducks"
        position={[-70.7, 0, 51.7]}
        radius={4.0}
        onInteract={() => talk('town.ducks')}
      />
      <Lantern position={[-45.0, baseTownHeight(-45.0, 48.0), 48.0]} lit />

      {/* ═══ 7. PLAYGROUND, FUNCTIONAL SWINGS, SAND PLAY & SPRAY PARK ═══════ */}
      <PlaygroundAndSprayPark onSwing={onSwing} setOnSwing={setOnSwing} talk={talk} />
      <Interactable
        id="ty-playground"
        verb="inspect"
        label="the playground & zip line"
        position={[PLAYGROUND_POS[0], 0, PLAYGROUND_POS[1]]}
        radius={3.4}
        onInteract={() => talk('town.playground')}
      />
      <Interactable
        id="ty-spraypark"
        verb="inspect"
        label="the Spray Park"
        position={[SPRAY_PARK_POS[0], 0, SPRAY_PARK_POS[1] + 4.8]}
        radius={3.4}
        onInteract={() => talk('town.sprayPark')}
      />

      {/* ═══ 8. ATHLETIC COMPLEX (CONCESSIONS, 3 BALLFIELDS, TENNIS, SOCCER) */}
      <AthleticComplex />
      <Interactable
        id="ty-ballfield"
        verb="inspect"
        label="the ballfields"
        position={[65.3, 0, -21.8]}
        radius={3.5}
        onInteract={() => talk('town.ballfield')}
      />
      <Interactable
        id="ty-courts"
        verb="inspect"
        label="the tennis & pickleball courts"
        position={[60.0, 0, -91.5]}
        radius={3.5}
        onInteract={() => talk('town.courts')}
      />

      {/* ═══ 9. BIG HILL / SLED HILL, NW & NE PONDS, HALFWAY TRIGGER & NICK ─ */}
      <Water
        width={22}
        depth={26}
        position={[-120.2, WATER_LEVEL, -99.1]}
        shallow="#497b74"
        deep="#1e3d42"
        glint={palette.accentWarm}
        sunDir={palette.sunDir}
      />
      <Water
        width={30}
        depth={36}
        position={[110.2, WATER_LEVEL, -100.7]}
        shallow="#497b74"
        deep="#1e3d42"
        glint={palette.accentWarm}
        sunDir={palette.sunDir}
      />
      <Reeds
        count={60}
        center={[-120.2, -99.1]}
        size={[24, 28]}
        height={baseTownHeight}
        accept={nwPondEdgeAccept}
        color="#878d4a"
        seed={74}
      />
      <Reeds
        count={85}
        center={[110.2, -100.7]}
        size={[32, 40]}
        height={baseTownHeight}
        accept={nePondEdgeAccept}
        color="#7c8745"
        seed={76}
      />
      <BigHillKite />
      <Trigger
        position={[HILL_HALFWAY[0], baseTownHeight(HILL_HALFWAY[0], HILL_HALFWAY[1]), HILL_HALFWAY[1]]}
        radius={7.5}
        once
        onEnter={() => talk('town.hillHalfway')}
      />
      {HILL_CLIMB_LAMPS.map(([x, z], i) => (
        <group key={`hill-lamp-${i}`}>
          <Lantern position={[x, baseTownHeight(x, z), z]} lit />
          <Glint position={[x, baseTownHeight(x, z) + 2.4, z]} color="#ffc878" size={2.2} intensity={0.62} />
        </group>
      ))}
      <Glint
        position={[HILL_LAMP[0] + 1.0, baseTownHeight(HILL_LAMP[0], HILL_LAMP[1]) + 6.3, HILL_LAMP[1]]}
        color="#ffd488"
        size={4.4}
        intensity={0.9}
      />
      <Glint
        position={[HILL.x, baseTownHeight(HILL.x, HILL.z) + 2.1, HILL.z]}
        color="#ffdba0"
        size={5.2}
        intensity={0.55}
      />
      <group rotation={[0, GOLDEN_SUN_AZIMUTH, 0]}>
        <LightShafts
          positions={[
            [
              HILL.x * Math.cos(-GOLDEN_SUN_AZIMUTH) + HILL.z * Math.sin(-GOLDEN_SUN_AZIMUTH),
              baseTownHeight(HILL.x, HILL.z) + 1.5,
              -HILL.x * Math.sin(-GOLDEN_SUN_AZIMUTH) + HILL.z * Math.cos(-GOLDEN_SUN_AZIMUTH),
            ],
          ]}
          color="#ffd786"
          opacity={0.24}
          height={32}
          radius={5.2}
          tilt={0.55}
          azimuth={GOLDEN_SUN_AZIMUTH}
        />
      </group>
      <Streetlight
        position={[HILL_LAMP[0], baseTownHeight(HILL_LAMP[0], HILL_LAMP[1]), HILL_LAMP[1]]}
        color={palette.accentWarm}
        height={6.6}
        on={!reunionBroken}
        realLight
        intensity={24}
        flicker={false}
      />
      <TrailWaypointTracker gazeboDone={gazeboDone} onWaypointChange={setWaypointIdx} />
      <Bench
        position={[HILL_BENCH[0], baseTownHeight(HILL_BENCH[0], HILL_BENCH[1]) + 0.06, HILL_BENCH[1]]}
        rotation={HILL_BENCH_ROT}
      />
      {!reunionBroken ? (
        <SeatedPerson
          showLegs
          position={nickBenchPos}
          rotation={HILL_BENCH_ROT}
          turnToward={reunionStarted ? 1 : 0}
          warmth={reunionStarted ? 1 : 0}
        />
      ) : null}
      <Interactable
        id="hill-bench"
        verb="sit"
        label="sit beside Nick"
        position={[HILL_BENCH[0], 0, HILL_BENCH[1]]}
        radius={3.8}
        enabled={() => !reunionStarted}
        onInteract={handleStartReunion}
      />
      <Fence
        points={[
          [-95.0, -91.0],
          [-90.0, -92.5],
          [-85.0, -90.5],
        ]}
        collide={false}
      />
      <Particles
        kind="firefly"
        count={gazeboDone ? 36 : 16}
        center={[HILL_LAMP[0], baseTownHeight(HILL_LAMP[0], HILL_LAMP[1]) + 1.8, HILL_LAMP[1]]}
        size={[15, 4, 15]}
        color={palette.accentWarm}
        seed={79}
      />
      <HilltopStoryController
        reunionStarted={reunionStarted}
        reunionBroken={reunionBroken}
        setReunionStarted={setReunionStarted}
        onStartReunion={handleStartReunion}
        onReunionBreak={handleReunionBreak}
      />

      {/* Pathway benches & warm lanterns */}
      <Bench position={[-77.0, baseTownHeight(-77.0, 13.0) + 0.06, 13.0]} rotation={-0.3} />
      <Bench position={[-22.0, baseTownHeight(-22.0, -21.0) + 0.06, -21.0]} rotation={0.2} />
      <Bench position={[24.5, baseTownHeight(24.5, -29.9) + 0.06, -29.9]} rotation={0.4} />
      <Bench position={[10.9, baseTownHeight(10.9, -66.6) + 0.06, -66.6]} rotation={-0.6} />
      <Lantern position={[-57.5, baseTownHeight(-57.5, -19.5), -19.5]} lit />
      <Lantern position={[8.6, baseTownHeight(8.6, -27.5), -27.5]} lit />
      <Lantern position={[-37.7, baseTownHeight(-37.7, -117.5), -117.5]} lit />
      <Lantern position={[-119.7, baseTownHeight(-119.7, -118.0), -118.0]} lit />

      {/* ═══ FLORA, BOULDERS, DOGS & AUTUMN LEAVES ═════════════════════════ */}
      <ParkVegetation
        palette={palette}
        trails={ALL_TRAILS}
        height={baseTownHeight}
        onParkPath={onParkPath}
        inWaterOrShore={inWaterOrShore}
        inHardscapeZone={inHardscapeZone}
        mainGate={MAIN_GATE}
        gateArchX={GATE_ARCH_X}
        volleyballPos={VOLLEYBALL_POS}
        pavilionPos={PAVILION_POS}
        clockPos={CLOCK_POS}
        gazeboPos={GAZEBO_POS}
        playgroundPos={PLAYGROUND_POS}
        sprayParkPos={SPRAY_PARK_POS}
        hill={HILL}
        canopyPalette={PARK_AUTUMN_CANOPY}
        scale={PARK_SCALE}
      />
      <TreeField
        trees={trees}
        palette={palette}
        trunkColor="#5c4331"
        canopyPalette={PARK_AUTUMN_CANOPY}
        sway={0.05}
      />
      <RockField
        count={34}
        center={[-2, -2]}
        size={[260, 245]}
        height={baseTownHeight}
        accept={bushRockAccept}
        seed={62}
        color="#7f786f"
        scale={0.95}
      />
      <GrassField
        count={1800}
        center={[-2, -2]}
        size={[280, 260]}
        height={baseTownHeight}
        accept={accept}
        colorA="#7d873e"
        colorB="#55612c"
        seed={61}
      />
      <FlowerField
        count={180}
        center={[-10, -10]}
        size={[210, 195]}
        height={baseTownHeight}
        accept={accept}
        colors={['#e89438', '#f4c752', '#d45338', '#e9e2d8']}
        seed={63}
      />
      <BushField
        count={140}
        center={[-2, -2]}
        size={[275, 260]}
        height={baseTownHeight}
        accept={bushRockAccept}
        seed={65}
        colorA="#a85528"
        colorB="#5e6932"
      />
      <FernField
        count={360}
        center={[-2, -2]}
        size={[260, 245]}
        height={baseTownHeight}
        accept={accept}
        seed={67}
        color="#8a5b2d"
      />

      <PeachObject position={[CLOCK_POS[0], baseTownHeight(CLOCK_POS[0], CLOCK_POS[1]) + 5.75, CLOCK_POS[1]]} scale={0.35} emissive={gazeboDone} float />

      <PettableDog
        id="durk-town"
        dialogueId="dog.durk"
        dialogueAgainId="dog.durk.again"
        position={[-93.2, baseTownHeight(-93.2, 7.6), 7.6]}
        behavior="fireflies"
        roamRadius={2.0}
        seed={23}
        groundHeight={baseTownHeight}
      />
      <PettableDog
        id="apollo-town"
        name={APOLLO_NAME}
        coat="apollo"
        registerToCompass={false}
        dialogueId="dog.apollo"
        dialogueAgainId="dog.apollo.again"
        position={[-79.0, baseTownHeight(-79.0, 18.0), 18.0]}
        behavior="fireflies"
        roamRadius={2.4}
        seed={24}
        groundHeight={baseTownHeight}
      />

      <MistRibbons
        count={12}
        center={[-72.1, 0, 51.7]}
        size={[60, 0.9, 46]}
        height={() => WATER_LEVEL}
        color="#d69b54"
        opacity={0.18}
        ribbonScale={[14, 6.5]}
        altitude={0.48}
        seed={711}
      />
      <group rotation={[0, GOLDEN_SUN_AZIMUTH, 0]}>
        <LightShafts
          positions={localShaftAnchors}
          color="#ffcf68"
          opacity={0.165}
          height={24}
          radius={3.6}
          tilt={0.62}
          azimuth={GOLDEN_SUN_AZIMUTH}
        />
      </group>
      <GoldenSunRays positions={goldenRayAnchors} />
      <Particles
        kind="pollen"
        count={36}
        center={[SPRAY_PARK_POS[0], baseTownHeight(SPRAY_PARK_POS[0], SPRAY_PARK_POS[1]) + 1.2, SPRAY_PARK_POS[1]]}
        size={[12, 2.4, 12]}
        color="#daf2ff"
        scale={0.032}
        opacity={0.65}
        seed={715}
      />
      <Particles
        kind="leaf"
        count={210}
        center={[0, 3.6, 0]}
        size={[52, 11, 52]}
        colors={PARK_AUTUMN_CANOPY.slice(0, 5)}
        scale={0.135}
        followPlayer
        seed={707}
      />
      <Particles
        kind="leaf"
        count={110}
        center={[HILL.x + 8, baseTownHeight(HILL.x + 8, HILL.z + 8) + 3.8, HILL.z + 8]}
        size={[34, 10, 34]}
        colors={PARK_AUTUMN_CANOPY.slice(0, 5)}
        scale={0.15}
        seed={709}
      />
      <Particles kind="pollen" count={48} center={[0, 2.2, 0]} size={[72, 4.5, 72]} color="#ffe5b8" followPlayer seed={71} />
      <Particles
        kind="firefly"
        count={gazeboDone ? 42 : 20}
        center={[-72.1, 1.4, 51.7]}
        size={[38, 3, 38]}
        color={palette.accentWarm}
        seed={73}
      />
      <Butterflies count={11} center={[-27, 0, -14]} radius={24} />
      <FireflyMoths count={9} center={[40, 0, -43]} radius={10} height={1.6} glowColor="#ffd288" seed={717} />
      <Birds count={14} center={[-14, 0, -14]} altitude={38} radius={115} />
    </SceneKit>
  )
}

const pavedPathColor = new THREE.Color('#8f8474')
const plazaStoneColor = new THREE.Color('#bfb19c')
const infieldClayColor = new THREE.Color('#b56b45')
const pondShoreColor = new THREE.Color('#5a5344')
const sledLawnColor = new THREE.Color('#6a7c3b')

function parkTint(x: number, z: number) {
  if (pondFactor(x, z) < 1.12 || lowerPondFactor(x, z) < 1.12 || nwPondFactor(x, z) < 1.12 || nePondFactor(x, z) < 1.12) {
    return pondShoreColor
  }

  // Baseball infield clay diamonds (`[72.1,-36.7]`, `[72.1,-16.3]`, `[49.0,-12.2]`)
  if (
    Math.abs(x - 72.1) + Math.abs(z + 36.7) < 9.5 ||
    Math.abs(x - 72.1) + Math.abs(z + 16.3) < 9.5 ||
    Math.abs(x - 49.0) + Math.abs(z + 12.2) < 9.5
  ) {
    return infieldClayColor
  }

  // West Gate brick/stone plaza, Clock Tower plaza & Playground mulch surface
  if (
    (x > -113 && x < -99 && Math.abs(z - MAIN_GATE[1]) < 6.5) ||
    Math.hypot(x - CLOCK_POS[0], z - CLOCK_POS[1]) < 4.5 ||
    (Math.abs(x - PLAYGROUND_POS[0]) < 8.5 && Math.abs(z - PLAYGROUND_POS[1]) < 9.2)
  ) {
    return plazaStoneColor
  }

  if (onParkPath(x, z, 1.8)) return pavedPathColor

  // Sled Hill bright emerald-gold sledding bowl face
  if (Math.hypot(x - HILL.x, z - HILL.z) < HILL.radius * 0.9 && x > HILL.x - 7 && z > HILL.z - 7) {
    return sledLawnColor
  }

  return null
}
