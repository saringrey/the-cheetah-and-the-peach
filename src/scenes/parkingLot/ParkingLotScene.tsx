import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { useFrame } from '@react-three/fiber'
import { SceneKit, Trigger, useSceneIntro, CameraFraming } from '../SceneKit'
import { Terrain } from '../../systems/environment/Terrain'
import {
  BushField,
  FernField,
  FlowerField,
  GrassField,
  LogField,
  MistRibbons,
  RockField,
  TreeField,
  windUniforms,
  type TreeSpec,
} from '../../systems/environment/nature'
import {
  Car,
  Clutter,
  Glint,
  GlowSign,
  SeatedPerson,
  ShoppingCart,
  Streetlight,
  StringLights,
  TelegraphPole,
  useColliders,
} from '../../systems/environment/props'
import {
  RigidPropWorld,
  VerletCable,
  foliagePhysicsUniforms,
  type RigidObstacle,
} from '../../systems/physics/worldPhysics'
import {
  getBotanicalLeafAtlas,
  stampGroundAO,
  useHollowBundle,
} from '../../systems/environment/hollowAssets'
import { Particles } from '../../systems/particles/Particles'
import { PettableDog, APOLLO_NAME } from '../../systems/environment/creatures'
import { Interactable } from '../../game/interactions/interactions'
import { PALETTES } from '../../systems/environment/palettes'
import { useQualityProfile } from '../../systems/performance/useQualityProfile'
import { fbm, clamp01, damp, mulberry32 } from '../../utils/math'
import { useGame } from '../../store/gameStore'
import { director } from '../../game/camera/director'
import { getDialogue } from '../../content/dialogue'
import { CAR_MEMORY, PARKING_LOT, PERSON, type CarMemoryVec3 } from '../../content/characters'
import { APPROACH_SONG, PEACHY_GREETING } from '../../content/finalMessage'
import { audio } from '../../systems/audio/audio'
import { geo, storybook, glow, roundedBoxGeometry } from '../../utils/assets'
import { runtime } from '../../store/runtime'

const palette = {
  ...PALETTES.parkingLot,
  skyHorizon: '#df6838',
  skyZenith: '#181e36',
  skyGlow: '#ff9d56',
  fog: '#322431',
  fogNear: 28,
  fogFar: 118,
  ambientSky: '#7e5a78',
  ambientGround: '#1e271b',
  ambientIntensity: 0.46,
  sun: '#ff9e54',
  sunIntensity: 1.5,
  sunDir: [-0.62, 0.20, -0.76] as [number, number, number],
  groundA: '#22351b',
  groundB: '#324a22',
  path: '#485a28',
  foliageA: '#2f5624',
  foliageB: '#1d3a18',
  accentWarm: '#ffaa5c',
  accentCool: '#b88ba4',
  bloomIntensity: 1.18,
  saturation: 0.08,
  exposure: 0.82,
  vignette: 0.48,
  brightness: -0.025,
  contrast: 0.24,
}

const LOT_X = 0
const SPACE_W = 3.4
const CAR_SPACE_X = LOT_X - 12 + PARKING_LOT.carSpace * SPACE_W + SPACE_W / 2
const CAR_ROT = 0.16
const CAR_SINK_Y = -0.2
const CAR_POS: [number, number, number] = [CAR_SPACE_X, 0, CAR_MEMORY.layout.carZ]
const STORE_Z = CAR_MEMORY.layout.storeZ
const ROAD_Z = CAR_MEMORY.layout.roadZ
const STORE_DEPTH = 14
const STORE_HEIGHT = 6.8

/** Transform a point from car-local space into world space. Car front is +Z. */
function carPoint(lx: number, lz: number): [number, number, number] {
  const c = Math.cos(CAR_ROT)
  const sn = Math.sin(CAR_ROT)
  return [CAR_POS[0] + lx * c + lz * sn, 0, CAR_POS[2] - lx * sn + lz * c]
}

function carWorld(point: CarMemoryVec3): [number, number, number] {
  const p = carPoint(point[0], point[2])
  return [p[0], point[1] + CAR_SINK_Y, p[2]]
}

/** Transform a world XZ point back into car-local space. */
function toCarLocal(wx: number, wz: number): [number, number] {
  const dx = wx - CAR_POS[0]
  const dz = wz - CAR_POS[2]
  const c = Math.cos(CAR_ROT)
  const sn = Math.sin(CAR_ROT)
  return [dx * c - dz * sn, dx * sn + dz * c]
}

function insideCarBody(wx: number, wz: number, padX = 0.0, padZ = 0.0) {
  const [lx, lz] = toCarLocal(wx, wz)
  return Math.abs(lx) < 1.02 + padX && Math.abs(lz) < 2.38 + padZ
}

function onDriverDoorPath(wx: number, wz: number) {
  const [lx, lz] = toCarLocal(wx, wz)
  return lx < -0.9 && lx > -2.35 && lz > -0.55 && lz < 1.05
}

/** Driver door is local -X. */
const DOOR_POS = carPoint(-1.72, 0.18)
const APPROACH_ANGLE = 0.28
const SPAWN_Z = 3.6
const SPAWN_POS: [number, number, number] = [
  DOOR_POS[0] - (SPAWN_Z - DOOR_POS[2]) * Math.tan(APPROACH_ANGLE),
  0,
  SPAWN_Z,
]
// Character facing follows atan2(dx, dz), so 0 points +Z. This points from the
// left-side arrival position diagonally toward the driver door.
const SPAWN_FACING = Math.PI - APPROACH_ANGLE

function inAsphalt(x: number, z: number) {
  return Math.abs(x - LOT_X) < 22 && z < 9.6 && z > -23.2
}

function lotHeight(x: number, z: number) {
  const developed = Math.abs(x) < 31 && z > -40 && z < 22
  if (developed) return 0
  const d = Math.max(0, Math.hypot(x * 0.78, z + 7) - 29)
  return fbm(x * 0.045 + 31, z * 0.045, 2) * 0.72 * clamp01(d / 9) + d * 0.035
}

const ANCIENT_OAK_POS: [number, number, number] = [-13.8, 0, -11.2]

const SLAB_PITCH = 2.4

const RAIN_BASINS = [
  { x: -7.6, y: 0.035, z: 1.8, sx: 2.3, sz: 1.7, rot: 0.32 },
  { x: 7.4, y: 0.035, z: -4.4, sx: 2.5, sz: 1.8, rot: 0.45 },
  { x: -5.2, y: 0.035, z: -15.6, sx: 2.6, sz: 1.8, rot: -0.22 },
  { x: 6.2, y: 0.035, z: -15.2, sx: 2.4, sz: 1.7, rot: 0.18 },
] as const

/** Distance in meters to the nearest 2.4m x 2.4m concrete slab expansion joint or crack. */
function slabSeamInfo(x: number, z: number) {
  const sx = Math.abs(x - Math.round(x / SLAB_PITCH) * SLAB_PITCH)
  const sz = Math.abs(z - Math.round(z / SLAB_PITCH) * SLAB_PITCH)
  const distToSeam = Math.min(sx, sz)
  const atCorner = Math.hypot(sx, sz) < 0.34
  const crackSample = Math.abs(fbm(x * 0.24 + 7.1, z * 0.24 - 3.4, 2) - 0.5)
  const onCrack = crackSample < 0.017 && fbm(x * 0.11, z * 0.11, 2) > 0.44
  return {
    distToSeam,
    atCorner,
    inSeam: distToSeam < 0.19 || atCorner || onCrack,
  }
}

const FOREGROUND_GRAVEL_BEDS = [
  { x: -10.5, z: -4.5, rot: -0.14 },
  { x: 10.5, z: -4.5, rot: 0.14 },
] as const

function nearForegroundGravel(x: number, z: number) {
  for (let i = 0; i < FOREGROUND_GRAVEL_BEDS.length; i++) {
    const b = FOREGROUND_GRAVEL_BEDS[i]
    const dx = x - b.x
    const dz = z - b.z
    const c = Math.cos(-b.rot)
    const s = Math.sin(-b.rot)
    const lx = dx * c - dz * s
    const lz = dx * s + dz * c
    if (Math.abs(lx) < 2.15 && Math.abs(lz) < 1.15) return true
  }
  return false
}

function nearRainBasin(x: number, z: number, margin = 0.65) {
  for (let i = 0; i < RAIN_BASINS.length; i++) {
    const b = RAIN_BASINS[i]
    const dx = x - b.x
    const dz = z - b.z
    const c = Math.cos(-b.rot)
    const s = Math.sin(-b.rot)
    const lx = (dx * c - dz * s) / (b.sx * 0.42 * margin)
    const lz = (dx * s + dz * c) / (b.sz * 0.42 * margin)
    if (lx * lx + lz * lz < 1) return true
  }
  return false
}

function inOvergrownZone(x: number, z: number) {
  return Math.abs(x - LOT_X) < 25 && z > -26 && z < 10.6
}

/** Low creeping turf & clover carpeting concrete right up to the Corolla's clear flower halo (outside 0.5m). */
function acceptLotShortTurf(x: number, z: number) {
  if (insideCarBody(x, z, 0.55, 0.55)) return false
  if (Math.hypot(x - ANCIENT_OAK_POS[0], z - ANCIENT_OAK_POS[2]) < 1.5) return false
  if (nearRainBasin(x, z, 0.72) || nearForegroundGravel(x, z)) return false
  if (Math.abs(x) < 22.8 && z < -24.6) return false
  if (z > 9.9 && z < 20.1) return false
  if (onDriverDoorPath(x, z)) return false
  if (Math.hypot(x - SPAWN_POS[0], z - SPAWN_POS[2]) < 0.85) return false
  if (inAsphalt(x, z)) {
    const seam = slabSeamInfo(x, z)
    const alongCurb = z < -21.2 || z > 8.6 || Math.abs(x) > 20.8
    const carHalo = Math.hypot(x - CAR_POS[0], z - CAR_POS[2]) < 4.1 && fbm(x * 0.9, z * 0.9, 2) > 0.32
    return seam.inSeam || alongCurb || carHalo
  }
  return acceptLotUndergrowth(x, z)
}

/** Lush green seam leaf clumps erupting along 2.4m concrete slab expansion joints, cracks & curbs. */
function acceptLotGrass(x: number, z: number) {
  if (insideCarBody(x, z, 0.58, 0.58)) return false
  if (Math.hypot(x - CAR_POS[0], z - CAR_POS[2]) < 4.35) return false
  if (Math.hypot(x - ANCIENT_OAK_POS[0], z - ANCIENT_OAK_POS[2]) < 1.5) return false
  if (nearRainBasin(x, z, 0.72) || nearForegroundGravel(x, z)) return false
  if (Math.abs(x) < 22.8 && z < -24.6) return false
  if (z > 10.2 && z < 20.0 && fbm(x * 0.35, z * 0.35, 2) < 0.76) return false
  if (onDriverDoorPath(x, z)) return false
  if (Math.hypot(x - SPAWN_POS[0], z - SPAWN_POS[2]) < 0.85) return false
  if (inAsphalt(x, z)) {
    const seam = slabSeamInfo(x, z)
    const alongCurb = z < -21.3 || z > 8.7 || Math.abs(x) > 20.9
    return seam.inSeam || alongCurb
  }
  return acceptLotUndergrowth(x, z)
}

/** Curated slightly fuller green clumps hugging outer slab corners, curbs & islands (no tall blocking reeds). */
function acceptLotTallGrass(x: number, z: number) {
  if (insideCarBody(x, z, 0.85, 0.85)) return false
  if (Math.hypot(x - CAR_POS[0], z - CAR_POS[2]) < 5.0) return false
  if (onDriverDoorPath(x, z)) return false
  if (Math.hypot(x - SPAWN_POS[0], z - SPAWN_POS[2]) < 1.35) return false
  if (Math.hypot(x - ANCIENT_OAK_POS[0], z - ANCIENT_OAK_POS[2]) < 1.75) return false
  if (nearRainBasin(x, z, 0.85) || nearForegroundGravel(x, z)) return false
  if (Math.abs(x) < 22.8 && z < -24.6) return false
  if (z > 9.9 && z < 20.2) return false
  if (inAsphalt(x, z)) {
    const seam = slabSeamInfo(x, z)
    const alongEdge = z < -21.4 || Math.abs(x) > 20.6
    return seam.atCorner || (seam.inSeam && fbm(x * 0.45, z * 0.45, 2) > 0.48) || alongEdge
  }
  return acceptLotUndergrowth(x, z)
}

/** Outer woodline & concrete-curb ferns kept off slab centers and clear of Corolla & JEWEL sightlines. */
function acceptLotFerns(x: number, z: number) {
  if (insideCarBody(x, z, 0.65, 0.65)) return false
  if (Math.hypot(x - CAR_POS[0], z - CAR_POS[2]) < 4.8) return false
  if (onDriverDoorPath(x, z)) return false
  if (Math.hypot(x - SPAWN_POS[0], z - SPAWN_POS[2]) < 1.25) return false
  if (Math.hypot(x - ANCIENT_OAK_POS[0], z - ANCIENT_OAK_POS[2]) < 1.65) return false
  if (nearRainBasin(x, z, 0.82)) return false
  if (Math.abs(x) < 22.8 && z < -24.6) return false
  if (z > 10.0 && z < 20.2) return false
  if (inAsphalt(x, z)) {
    return (z < -21.6 || Math.abs(x) > 19.6) && fbm(x * 0.4, z * 0.4, 2) > 0.42
  }
  return acceptLotUndergrowth(x, z)
}

/** Seam-constrained wildflowers erupting out of slab expansion joints, cracks, curbs & Corolla shrine halo. */
function acceptConcreteSeamFlora(x: number, z: number) {
  if (insideCarBody(x, z, 0.58, 0.58)) return false
  if (onDriverDoorPath(x, z)) return false
  if (Math.hypot(x - SPAWN_POS[0], z - SPAWN_POS[2]) < 1.05) return false
  if (Math.hypot(x - ANCIENT_OAK_POS[0], z - ANCIENT_OAK_POS[2]) < 1.55) return false
  if (nearRainBasin(x, z, 0.78) || nearForegroundGravel(x, z)) return false
  if (Math.abs(x) < 22.8 && z < -24.6) return false
  if (z > 10.0 && z < 20.2) return false
  if (inAsphalt(x, z)) {
    const seam = slabSeamInfo(x, z)
    const dCar = Math.hypot(x - CAR_POS[0], z - CAR_POS[2])
    const alongCurb = z < -21.2 || z > 8.65 || Math.abs(x) > 20.6
    // Thickening into a sacred halo around the Corolla while keeping open slab faces elsewhere
    if (dCar < 4.8) return seam.inSeam || fbm(x * 0.75 + 4, z * 0.75 - 2, 2) > 0.36
    return seam.inSeam || alongCurb
  }
  return acceptLotUndergrowth(x, z)
}

/** Wild shrubs & brambles hugging curbs, islands & outer woods without hiding concrete slabs or JEWEL. */
function acceptLotBrambles(x: number, z: number) {
  if (insideCarBody(x, z, 0.95, 0.95)) return false
  if (Math.hypot(x - CAR_POS[0], z - CAR_POS[2]) < 5.2) return false
  if (onDriverDoorPath(x, z)) return false
  if (Math.hypot(x - DOOR_POS[0], z - DOOR_POS[2]) < 2.1) return false
  if (Math.hypot(x - SPAWN_POS[0], z - SPAWN_POS[2]) < 2.0) return false
  if (Math.hypot(x - ANCIENT_OAK_POS[0], z - ANCIENT_OAK_POS[2]) < 2.2) return false
  if (Math.hypot(x - 11.2, z - -15.8) < 1.9 || Math.hypot(x - -12.6, z - -18.4) < 1.9) return false
  if (Math.hypot(x - 6.8, z - -7.0) < 1.8) return false
  if (nearRainBasin(x, z, 1.05)) return false
  if (Math.abs(x) < 22.8 && z < -24.6) return false
  if (z > 9.7 && z < 20.5) return false
  if (inAsphalt(x, z)) {
    const nearIsland =
      Math.hypot(x - -15.7, z - -1.5) < 3.6 || Math.hypot(x - 15.6, z - 1.1) < 3.6
    const outerWing = Math.abs(x) > 19.2 || (z < -20.8 && Math.abs(x) > 6.5)
    return nearIsland || outerWing
  }
  return acceptLotUndergrowth(x, z)
}

/** Verge, back woods, and far roadside ditch filter for ferns, rocks & outer undergrowth. */
function acceptLotUndergrowth(x: number, z: number) {
  const sideVerge = Math.abs(x - LOT_X) > 22.2 && z > -42 && z < 24
  const backWoods = z < STORE_Z - STORE_DEPTH * 0.5 && z > -45
  const roadShoulder = z > ROAD_Z + 5.4 && Math.abs(x) < 54 && Math.abs(x) > 1.5
  return sideVerge || backWoods || roadShoulder
}

/** Outer woodline filter so fallen Hollow logs stay off the center driving approach. */
function acceptLotLogs(x: number, z: number) {
  return (Math.abs(x - LOT_X) > 24.5 && z > -38 && z < 16) || z < STORE_Z - STORE_DEPTH * 0.56
}

const concreteLotTints = [
  new THREE.Color('#7e8286'),
  new THREE.Color('#74787d'),
  new THREE.Color('#6e7378'),
  new THREE.Color('#666b70'),
]

const mossEarthTints = [
  new THREE.Color('#2c3c22'),
  new THREE.Color('#394c28'),
  new THREE.Color('#485a28'),
]

/** Procedural weathered pale-grey concrete slab map + bump map (aggregate, hairline cracks, chamfer edge). */
function makeWeatheredConcreteSlabTextures() {
  const size = 256
  const colorCanvas = document.createElement('canvas')
  colorCanvas.width = colorCanvas.height = size
  const cCtx = colorCanvas.getContext('2d')!

  const bumpCanvas = document.createElement('canvas')
  bumpCanvas.width = bumpCanvas.height = size
  const bCtx = bumpCanvas.getContext('2d')!

  const rand = mulberry32(8831)
  cCtx.fillStyle = '#7b7f83'
  cCtx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, size, size)

  // Broad mottled limestone / damp concrete weathering patches
  for (let i = 0; i < 90; i++) {
    const x = rand() * size
    const y = rand() * size
    const r = 16 + rand() * 44
    const shade = 104 + Math.floor(rand() * 34)
    cCtx.fillStyle = `rgba(${shade}, ${shade + 2}, ${shade + 4}, 0.16)`
    cCtx.beginPath()
    cCtx.arc(x, y, r, 0, Math.PI * 2)
    cCtx.fill()
    const bVal = 112 + Math.floor(rand() * 32)
    bCtx.fillStyle = `rgba(${bVal}, ${bVal}, ${bVal}, 0.18)`
    bCtx.beginPath()
    bCtx.arc(x, y, r, 0, Math.PI * 2)
    bCtx.fill()
  }

  // Fine pale/dark stone aggregate speckle
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size
    const y = rand() * size
    const s = 1 + rand() * 2.2
    const bright = rand() > 0.45
    cCtx.fillStyle = bright ? 'rgba(218, 221, 224, 0.22)' : 'rgba(54, 58, 62, 0.24)'
    cCtx.fillRect(x, y, s, s)
    bCtx.fillStyle = bright ? 'rgba(175, 175, 175, 0.35)' : 'rgba(90, 90, 90, 0.35)'
    bCtx.fillRect(x, y, s, s)
  }

  // Subtle weathered concrete hairline cracks & outer chamfer darkening
  cCtx.strokeStyle = 'rgba(42, 46, 40, 0.42)'
  bCtx.strokeStyle = 'rgba(35, 35, 35, 0.7)'
  for (let c = 0; c < 3; c++) {
    cCtx.lineWidth = 0.9 + rand() * 0.8
    bCtx.lineWidth = cCtx.lineWidth
    cCtx.beginPath()
    bCtx.beginPath()
    let px = rand() * size
    let py = rand() * size
    cCtx.moveTo(px, py)
    bCtx.moveTo(px, py)
    for (let s = 0; s < 5; s++) {
      px += (rand() - 0.5) * 48
      py += (rand() - 0.5) * 48
      cCtx.lineTo(px, py)
      bCtx.lineTo(px, py)
    }
    cCtx.stroke()
    bCtx.stroke()
  }

  const grad = cCtx.createLinearGradient(0, 0, size, 0)
  grad.addColorStop(0, 'rgba(36, 42, 34, 0.45)')
  grad.addColorStop(0.05, 'rgba(36, 42, 34, 0)')
  grad.addColorStop(0.95, 'rgba(36, 42, 34, 0)')
  grad.addColorStop(1, 'rgba(36, 42, 34, 0.45)')
  cCtx.fillStyle = grad
  cCtx.fillRect(0, 0, size, size)

  const gradV = cCtx.createLinearGradient(0, 0, 0, size)
  gradV.addColorStop(0, 'rgba(36, 42, 34, 0.45)')
  gradV.addColorStop(0.05, 'rgba(36, 42, 34, 0)')
  gradV.addColorStop(0.95, 'rgba(36, 42, 34, 0)')
  gradV.addColorStop(1, 'rgba(36, 42, 34, 0.45)')
  cCtx.fillStyle = gradV
  cCtx.fillRect(0, 0, size, size)

  const map = new THREE.CanvasTexture(colorCanvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  const bumpMap = new THREE.CanvasTexture(bumpCanvas)
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping
  return { map, bumpMap }
}

/** Procedural pale river-pebble gravel border texture (#b5b6b9) matching Photo 2 foreground. */
function makeRiverPebbleTextures() {
  const size = 256
  const cCanvas = document.createElement('canvas')
  cCanvas.width = cCanvas.height = size
  const ctx = cCanvas.getContext('2d')!
  const bCanvas = document.createElement('canvas')
  bCanvas.width = bCanvas.height = size
  const bCtx = bCanvas.getContext('2d')!

  ctx.fillStyle = '#8b8d91'
  ctx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#404040'
  bCtx.fillRect(0, 0, size, size)

  const rand = mulberry32(4172)
  const tones = ['#cbccd0', '#b5b6b9', '#9b9da1', '#d6d4cf', '#7f8286', '#bebfc3']
  for (let i = 0; i < 680; i++) {
    const x = rand() * size
    const y = rand() * size
    const rx = 3 + rand() * 5.2
    const ry = 2.4 + rand() * 4.2
    const rot = rand() * Math.PI
    const col = tones[Math.floor(rand() * tones.length)]
    // Tile wrap across borders
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox < -12 || x + ox > size + 12 || y + oy < -12 || y + oy > size + 12) continue
        ctx.save()
        ctx.translate(x + ox, y + oy)
        ctx.rotate(rot)
        ctx.fillStyle = 'rgba(42, 44, 46, 0.35)'
        ctx.beginPath()
        ctx.ellipse(1.2, 1.4, rx, ry, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = col
        ctx.beginPath()
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()

        bCtx.save()
        bCtx.translate(x + ox, y + oy)
        bCtx.rotate(rot)
        bCtx.fillStyle = '#dcdcdc'
        bCtx.beginPath()
        bCtx.ellipse(0, 0, rx * 0.85, ry * 0.85, 0, 0, Math.PI * 2)
        bCtx.fill()
        bCtx.restore()
      }
    }
  }

  const map = new THREE.CanvasTexture(cCanvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.repeat.set(9, 1.6)
  const bumpMap = new THREE.CanvasTexture(bCanvas)
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping
  bumpMap.repeat.set(9, 1.6)
  return { map, bumpMap }
}

/** Procedural weathered supermarket precast concrete & running-bond brick wall textures. */
function makeGroceryMasonryTextures() {
  const size = 256
  const precastCanvas = document.createElement('canvas')
  precastCanvas.width = precastCanvas.height = size
  const pCtx = precastCanvas.getContext('2d')!
  const rand = mulberry32(6619)
  pCtx.fillStyle = '#787a75'
  pCtx.fillRect(0, 0, size, size)
  for (let i = 0; i < 1200; i++) {
    const shade = 104 + Math.floor(rand() * 34)
    pCtx.fillStyle = `rgba(${shade}, ${shade + 1}, ${shade - 2}, 0.22)`
    pCtx.fillRect(rand() * size, rand() * size, 2 + rand() * 3, 2 + rand() * 3)
  }
  pCtx.strokeStyle = 'rgba(48, 52, 46, 0.35)'
  pCtx.lineWidth = 2
  for (let x = 0; x <= size; x += 64) {
    pCtx.beginPath()
    pCtx.moveTo(x, 0)
    pCtx.lineTo(x, size)
    pCtx.stroke()
  }
  for (let y = 0; y <= size; y += 64) {
    pCtx.beginPath()
    pCtx.moveTo(0, y)
    pCtx.lineTo(size, y)
    pCtx.stroke()
  }
  // Faint rain streaks downward from fascia
  for (let i = 0; i < 24; i++) {
    const x = rand() * size
    const g = pCtx.createLinearGradient(x, 0, x, 90 + rand() * 110)
    g.addColorStop(0, 'rgba(34, 42, 30, 0.24)')
    g.addColorStop(1, 'rgba(34, 42, 30, 0)')
    pCtx.fillStyle = g
    pCtx.fillRect(x, 0, 3 + rand() * 6, 200)
  }
  const precastMap = new THREE.CanvasTexture(precastCanvas)
  precastMap.colorSpace = THREE.SRGBColorSpace
  precastMap.wrapS = precastMap.wrapT = THREE.RepeatWrapping
  precastMap.repeat.set(6, 2)

  const brickCanvas = document.createElement('canvas')
  brickCanvas.width = brickCanvas.height = size
  const bCtx = brickCanvas.getContext('2d')!
  bCtx.fillStyle = '#524b45'
  bCtx.fillRect(0, 0, size, size)
  const brickCols = ['#6c5e54', '#645952', '#5d514a', '#746458', '#584e48']
  const rowH = 16
  const brickW = 32
  for (let r = 0; r < size / rowH; r++) {
    const off = (r % 2) * (brickW * 0.5)
    for (let c = -1; c <= size / brickW; c++) {
      bCtx.fillStyle = brickCols[Math.floor(rand() * brickCols.length)]
      bCtx.fillRect(c * brickW + off + 1.5, r * rowH + 1.5, brickW - 3, rowH - 3)
    }
  }
  const brickMap = new THREE.CanvasTexture(brickCanvas)
  brickMap.colorSpace = THREE.SRGBColorSpace
  brickMap.wrapS = brickMap.wrapT = THREE.RepeatWrapping
  brickMap.repeat.set(5, 2)
  return { precastMap, brickMap }
}

/** Soft exponential radial glow texture shared across wet tarmac pools and halos. */
function makeSoftRadialTexture(innerAlpha = 1, power = 2.4) {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(128, 128)
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const dx = (x + 0.5) / 64 - 1
      const dy = (y + 0.5) / 64 - 1
      const r = Math.min(1, Math.hypot(dx, dy))
      const a = Math.pow(1 - r, power) * innerAlpha
      const idx = (y * 128 + x) * 4
      img.data[idx] = 255
      img.data[idx + 1] = 255
      img.data[idx + 2] = 255
      img.data[idx + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255)
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function lotTint(x: number, z: number) {
  if (z > 10.0 && z < 20.1 && Math.abs(x) < 58) {
    return concreteLotTints[fbm(x * 0.24 + 5, z * 0.24 - 11, 2) > 0.5 ? 2 : 3]
  }
  if (inAsphalt(x, z)) {
    const seam = slabSeamInfo(x, z)
    if (seam.inSeam) return mossEarthTints[0]
    const n = fbm(x * 0.16 + 19, z * 0.16 - 7, 3)
    return concreteLotTints[Math.min(concreteLotTints.length - 1, Math.floor(n * concreteLotTints.length))]
  }
  if (!inOvergrownZone(x, z)) return null
  const n = fbm(x * 0.18 + 7, z * 0.18 - 3, 2)
  return mossEarthTints[Math.min(mossEarthTints.length - 1, Math.floor(n * mossEarthTints.length))]
}

function ParkingLines() {
  const mat = useMemo(() => {
    const m = storybook({
      color: '#d4d6ce',
      roughness: 0.94,
      rim: 0.08,
      transparent: true,
      opacity: 0.34,
    }).clone()
    m.polygonOffset = true
    m.polygonOffsetFactor = -2
    m.polygonOffsetUnits = -2
    return m
  }, [])
  useLayoutEffect(() => () => mat.dispose(), [mat])
  const stripes = useMemo(() => {
    const out: { x: number; z: number; rot: number; len: number; width: number }[] = []
    for (let i = 0; i <= 8; i++) {
      out.push({
        x: LOT_X - 12 + i * SPACE_W,
        z: CAR_POS[2],
        rot: 0,
        len: 5.8,
        width: 0.085,
      })
    }
    out.push({ x: LOT_X + 1.6, z: CAR_POS[2] - 3.08, rot: Math.PI / 2, len: 27.5, width: 0.08 })
    return out
  }, [])

  return (
    <group>
      {stripes.map((stripe, i) => (
        <mesh
          key={i}
          geometry={geo.box()}
          material={mat}
          position={[stripe.x, 0.025, stripe.z]}
          rotation={[0, stripe.rot, 0]}
          scale={[stripe.width, 0.006, stripe.len]}
          renderOrder={1}
        />
      ))}
    </group>
  )
}

const PUDDLE_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vOrigin;
  void main() {
    vUv = uv;
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    vOrigin = m[3].xyz;
    vec4 world = m * vec4( position, 1.0 );
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    #include <fog_vertex>
    gl_Position = projectionMatrix * mvPosition;
  }
`

const PUDDLE_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform float uTime;
  uniform float uDrizzle;
  uniform float uLightning;
  uniform vec3 uMoonDir;
  uniform vec3 uCarHeadL;
  uniform vec3 uCarHeadR;
  uniform vec3 uCarTailL;
  uniform vec3 uCarTailR;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vOrigin;

  float wetSpec( vec3 worldPos, vec3 n, vec3 viewDir, vec3 lightPos, float power, float radius ) {
    vec3 toLight = lightPos - worldPos;
    float d = length( toLight );
    float atten = 1.0 / ( 1.0 + ( d / radius ) * ( d / radius ) );
    vec3 lDir = toLight / max( d, 0.001 );
    vec3 h = normalize( lDir + viewDir );
    float spec = pow( max( dot( n, h ), 0.0 ), power );
    float streak = pow( max( dot( reflect( -lDir, n ), viewDir ), 0.0 ), power * 0.35 );
    return ( spec * 0.8 + streak * 0.45 ) * atten;
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float seed = fract( sin( dot( vOrigin.xz, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
    float ang = atan( p.y, p.x );
    float warp = 0.16 * sin( ang * 2.0 + seed * 6.2831 )
               + 0.10 * cos( ang * 3.0 - seed * 11.3 )
               + 0.05 * sin( ang * 5.0 + seed * 19.7 );
    float dist = length( p ) + warp;
    float mudBank = 1.0 - smoothstep( 0.68, 0.98, dist );
    float poolCore = 1.0 - smoothstep( 0.40, 0.74, dist );
    if ( mudBank <= 0.004 ) discard;

    vec2 wp = vWorld.xz;
    float r1 = sin( wp.x * 3.4 + uTime * 0.48 + sin( wp.y * 2.1 - uTime * 0.34 ) * 1.1 );
    float r2 = cos( wp.y * 3.9 - uTime * 0.42 + wp.x * 1.7 );
    vec2 grad = vec2( r1 * 0.015, r2 * 0.015 );

    if ( uDrizzle > 0.01 ) {
      vec2 cell = floor( wp * 1.55 );
      vec2 frac = fract( wp * 1.55 ) - 0.5;
      float h = fract( sin( dot( cell, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
      float age = fract( uTime * ( 0.62 + h * 0.44 ) + h * 7.0 );
      vec2 center = ( vec2( h, fract( h * 17.3 ) ) - 0.5 ) * 0.44;
      vec2 dVec = frac - center;
      float dLen = length( dVec );
      float ringPos = age * 0.45;
      float ring = exp( -pow( ( dLen - ringPos ) * 26.0, 2.0 ) ) * ( 1.0 - age ) * smoothstep( 0.0, 0.08, age );
      grad += normalize( dVec + 1e-4 ) * ring * 0.14 * uDrizzle;
    }

    vec3 n = normalize( vec3( grad.x, 1.0, grad.y ) );
    vec3 viewDir = normalize( cameraPosition - vWorld );
    float fres = pow( 1.0 - clamp( dot( n, viewDir ), 0.0, 1.0 ), 2.2 );

    // Sunken rainwater basin in mossy earth reflecting fiery coral-gold dusk sunset sky.
    vec3 reflDir = reflect( -viewDir, n );
    vec3 sunN = normalize( uMoonDir );
    float skySun = pow( max( dot( normalize( reflDir ), sunN ), 0.0 ), 4.5 );
    float skyHoriz = 1.0 - smoothstep( 0.0, 0.52, max( reflDir.y, 0.0 ) );
    vec3 duskZenith = vec3( 0.14, 0.14, 0.25 );
    vec3 duskHorizon = vec3( 0.87, 0.41, 0.22 );
    vec3 duskGold = vec3( 1.0, 0.65, 0.34 );
    vec3 skyRefl = mix( duskZenith, duskHorizon, skyHoriz * 0.85 ) + duskGold * skySun * 0.65;

    vec3 mossBankCol = vec3( 0.08, 0.13, 0.06 );
    vec3 shallowWater = vec3( 0.05, 0.09, 0.06 );
    vec3 col = mix( mossBankCol, shallowWater, poolCore );
    col = mix( col, skyRefl, ( 0.24 + 0.66 * fres ) * poolCore );

    // Crisp sunset solar glint across gentle rainwater ripples.
    vec3 sH = normalize( sunN + viewDir );
    float sunSpec = pow( max( dot( n, sH ), 0.0 ), 96.0 ) * 0.55;
    col += vec3( 1.0, 0.72, 0.38 ) * sunSpec * poolCore;

    // Warm amber reflections from surviving lot lamps.
    vec3 amberCol = vec3( 1.0, 0.72, 0.36 );
    float sL = wetSpec( vWorld, n, viewDir, vec3( -11.2, 6.66, 1.8 ), 64.0, 12.0 )
             + wetSpec( vWorld, n, viewDir, vec3( 7.8, 6.66, -7.0 ), 64.0, 13.0 )
             + wetSpec( vWorld, n, viewDir, vec3( 10.8, 6.66, 15.2 ), 56.0, 11.0 );
    col += amberCol * sL * ( 0.25 + 0.55 * fres ) * poolCore * 0.75;

    // Subtle fading crimson JEWEL sign glint peeking through the vines.
    vec3 jewelCol = vec3( 0.92, 0.14, 0.20 );
    float jL = wetSpec( vWorld, n, viewDir, vec3( 0.0, 5.17, -24.62 ), 36.0, 18.0 );
    col += jewelCol * jL * ( 0.28 + 0.55 * fres ) * poolCore * 0.48;

    // Faint warm dusk taillight & parking reflection near the Corolla.
    float hL = wetSpec( vWorld, n, viewDir, uCarHeadL, 48.0, 6.0 )
             + wetSpec( vWorld, n, viewDir, uCarHeadR, 48.0, 6.0 );
    col += vec3( 1.0, 0.78, 0.52 ) * hL * 0.32 * poolCore;
    float tL = wetSpec( vWorld, n, viewDir, uCarTailL, 44.0, 6.0 )
             + wetSpec( vWorld, n, viewDir, uCarTailR, 44.0, 6.0 );
    col += vec3( 0.95, 0.22, 0.25 ) * tL * 0.42 * poolCore;

    col += vec3( 0.16, 0.22, 0.18 ) * uLightning * 0.15 * poolCore;

    float alpha = mudBank * mix( 0.56, 0.88, poolCore );
    gl_FragColor = vec4( col, alpha );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

/**
 * Sunken dusk sky-reflecting rainwater basins nestled in mossy earth across the
 * overgrown parking lot (one instanced draw call).
 */
const WetAsphaltPuddles = memo(function WetAsphaltPuddles({
  drizzle,
  lightningRef,
}: {
  drizzle: boolean
  lightningRef: React.MutableRefObject<number>
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const drizzleRef = useRef(0)

  const puddles = useMemo(() => {
    const rand = mulberry32(9417)
    const list: { x: number; y: number; z: number; sx: number; sz: number; rot: number }[] =
      RAIN_BASINS.map((b) => ({ ...b }))

    for (let i = 0; i < 4; i++) {
      const x = -18 + rand() * 36
      const z = -19 + rand() * 24
      if (insideCarBody(x, z, 2.5, 2.5)) continue
      if (Math.hypot(x - ANCIENT_OAK_POS[0], z - ANCIENT_OAK_POS[2]) < 3.4) continue
      list.push({
        x,
        y: 0.034,
        z,
        sx: 1.7 + rand() * 1.4,
        sz: 1.3 + rand() * 1.1,
        rot: rand() * Math.PI,
      })
    }

    for (let i = 0; i < 4; i++) {
      const x = -24 + i * 16 + (rand() - 0.5) * 3.0
      const z = ROAD_Z + (rand() - 0.5) * 4.6
      list.push({
        x,
        y: 0.038,
        z,
        sx: 3.0 + rand() * 2.0,
        sz: 1.6 + rand() * 1.1,
        rot: (rand() - 0.5) * 0.22,
      })
    }
    return list
  }, [])

  const material = useMemo(() => {
    const headL = carWorld([-0.61, 0.85, 2.27])
    const headR = carWorld([0.61, 0.85, 2.27])
    const tailL = carWorld([-0.67, 0.88, -2.27])
    const tailR = carWorld([0.67, 0.88, -2.27])
    return new THREE.ShaderMaterial({
      vertexShader: PUDDLE_VERT,
      fragmentShader: PUDDLE_FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uDrizzle: { value: 0 },
          uLightning: { value: 0 },
          uMoonDir: { value: new THREE.Vector3(...palette.sunDir).normalize() },
          uCarHeadL: { value: new THREE.Vector3(...headL) },
          uCarHeadR: { value: new THREE.Vector3(...headR) },
          uCarTailL: { value: new THREE.Vector3(...tailL) },
          uCarTailR: { value: new THREE.Vector3(...tailR) },
        },
      ]),
    })
  }, [])
  useLayoutEffect(() => () => material.dispose(), [material])

  useLayoutEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    puddles.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z)
      dummy.rotation.set(-Math.PI / 2, 0, p.rot)
      dummy.scale.set(p.sx, p.sz, 1)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [puddles])

  useFrame((state, rawDt) => {
    if (useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    material.uniforms.uTime.value = state.clock.elapsedTime
    drizzleRef.current = damp(drizzleRef.current, drizzle ? 1 : 0, 1.4, dt)
    material.uniforms.uDrizzle.value = drizzleRef.current
    material.uniforms.uLightning.value = lightningRef.current
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, puddles.length]}
      geometry={geo.plane()}
      material={material}
      castShadow={false}
      receiveShadow={false}
      renderOrder={2}
    />
  )
})

/** Footstep splash rings & droplets whenever walking across wet asphalt puddles. */
const FootstepPuddleWakes = memo(function FootstepPuddleWakes({ active }: { active: boolean }) {
  const POOL = 18
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const items = useRef(
    Array.from({ length: POOL }, () => ({ x: 0, z: 0, age: 1, rate: 1.8 })),
  )
  const cursor = useRef(0)
  const stepDist = useRef(0)
  const prevX = useRef(runtime.playerPos.x)
  const prevZ = useRef(runtime.playerPos.z)
  const dummy = useMemo(() => new THREE.Object3D(), [])

  const ringGeo = useMemo(() => {
    const g = new THREE.RingGeometry(0.28, 0.44, 16)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])
  const ringMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#e8be92'),
        transparent: true,
        opacity: 0.18,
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
      ringGeo.dispose()
      ringMat.dispose()
    },
    [ringGeo, ringMat],
  )

  useFrame((_, rawDt) => {
    const m = meshRef.current
    if (!m || useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)

    const px = runtime.playerPos.x
    const pz = runtime.playerPos.z
    const moved = Math.hypot(px - prevX.current, pz - prevZ.current)
    prevX.current = px
    prevZ.current = pz

    if (active && inAsphalt(px, pz) && moved < 2.0) {
      stepDist.current += moved
      if (stepDist.current >= 0.62) {
        stepDist.current = 0
        const slot = items.current[cursor.current % POOL]
        cursor.current = (cursor.current + 1) % POOL
        const side = (cursor.current % 2 === 0 ? -1 : 1) * 0.14
        slot.x = px + Math.cos(runtime.playerFacing) * side
        slot.z = pz - Math.sin(runtime.playerFacing) * side
        slot.age = 0
        slot.rate = 1.65
      }
    }

    for (let i = 0; i < POOL; i++) {
      const it = items.current[i]
      it.age = Math.min(1, it.age + dt * it.rate)
      if (it.age >= 1) {
        dummy.position.set(0, -15, 0)
        dummy.scale.setScalar(0.0001)
      } else {
        const s = 0.22 + it.age * 0.95
        const fade = Math.sin((1 - it.age) * Math.PI * 0.5)
        dummy.position.set(it.x, 0.047, it.z)
        dummy.scale.set(s * fade, 1, s * fade)
      }
      dummy.rotation.set(0, 0, 0)
      dummy.updateMatrix()
      m.setMatrixAt(i, dummy.matrix)
    }
    m.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, POOL]}
      geometry={ringGeo}
      material={ringMat}
      castShadow={false}
      frustumCulled={false}
      renderOrder={5}
    />
  )
})

/** Driving slanted heavy midnight thunderstorm sheets + JEWEL roof canopy rain curtain. */
const StormDownpour = memo(function StormDownpour({
  inside,
  gustRef,
  lightningRef,
}: {
  inside: boolean
  gustRef: React.MutableRefObject<{ x: number; z: number }>
  lightningRef: React.MutableRefObject<number>
}) {
  const { particles: density } = useQualityProfile().profile
  const count = Math.max(360, Math.round(920 * Math.max(0.5, density)))
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])

  const drops = useMemo(() => {
    const rand = mulberry32(7331)
    return Array.from({ length: count }, (_, i) => {
      const isCanopyDrip = i < 64
      return {
        isCanopyDrip,
        ox: isCanopyDrip ? -15 + rand() * 30 : (rand() - 0.5) * 34,
        oy: isCanopyDrip ? rand() * 3.4 : rand() * 14,
        oz: isCanopyDrip ? STORE_Z + STORE_DEPTH * 0.5 + 1.55 + (rand() - 0.5) * 0.28 : (rand() - 0.5) * 34,
        speed: isCanopyDrip ? 7.5 + rand() * 4 : 15 + rand() * 6,
        len: isCanopyDrip ? 0.28 + rand() * 0.22 : 0.72 + rand() * 0.45,
      }
    })
  }, [count])

  const geoStreak = useMemo(() => new THREE.PlaneGeometry(0.014, 1), [])
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#b6d0f2'),
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  )
  useLayoutEffect(
    () => () => {
      geoStreak.dispose()
      mat.dispose()
    },
    [geoStreak, mat],
  )

  useFrame((_, rawDt) => {
    const m = meshRef.current
    if (!m || useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    const gx = gustRef.current.x
    const gz = gustRef.current.z
    const lightning = lightningRef.current

    const targetOpacity = inside ? 0.08 : 0.22 + lightning * 0.24
    mat.opacity += (targetOpacity - mat.opacity) * Math.min(1, dt * 3.5)

    const anchorX = runtime.playerPos.x
    const anchorZ = runtime.playerPos.z
    const slantZ = Math.atan2(gx, 14)
    const slantX = -Math.atan2(gz, 14)

    for (let i = 0; i < drops.length; i++) {
      const d = drops[i]
      d.oy -= d.speed * dt
      if (!d.isCanopyDrip) {
        d.ox += gx * 0.85 * dt
        d.oz += gz * 0.85 * dt
        if (d.oy < 0.05) {
          d.oy += 14
          d.ox = ((d.ox + 17) % 34 + 34) % 34 - 17
          d.oz = ((d.oz + 17) % 34 + 34) % 34 - 17
        }
        const wx = anchorX + d.ox
        const wz = anchorZ + d.oz
        // Keep interior of the hero car dry!
        if (Math.hypot(wx - CAR_POS[0], wz - CAR_POS[2]) < 1.85 && d.oy < 2.0) {
          dummy.scale.setScalar(0.0001)
          dummy.position.set(wx, -10, wz)
        } else {
          dummy.position.set(wx, d.oy, wz)
          dummy.rotation.set(slantX, runtime.camYaw, slantZ)
          dummy.scale.set(1, d.len, 1)
        }
      } else {
        if (d.oy < 0.06) d.oy = 3.45
        dummy.position.set(d.ox, d.oy, d.oz)
        dummy.rotation.set(slantX * 0.35, runtime.camYaw, slantZ * 0.35)
        dummy.scale.set(1.15, d.len, 1)
      }
      dummy.updateMatrix()
      m.setMatrixAt(i, dummy.matrix)
    }
    m.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, drops.length]}
      geometry={geoStreak}
      material={mat}
      castShadow={false}
      frustumCulled={false}
      renderOrder={8}
    />
  )
})

/** Faint expanding raindrop splash rings across the wet lot once drizzle starts. */
const DrizzleSplashRings = memo(function DrizzleSplashRings() {
  const { particles: density } = useQualityProfile().profile
  const count = Math.max(12, Math.round(28 * Math.max(0.45, density)))
  const meshRef = useRef<THREE.InstancedMesh>(null)

  const ringGeo = useMemo(() => {
    const g = new THREE.RingGeometry(0.34, 0.48, 12)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])
  const ringMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#a4c0e0'),
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        toneMapped: false,
      }),
    [],
  )
  useLayoutEffect(
    () => () => {
      ringGeo.dispose()
      ringMat.dispose()
    },
    [ringGeo, ringMat],
  )

  const splashes = useMemo(() => {
    const rand = mulberry32(6143)
    return Array.from({ length: count }, () => {
      let x = (rand() - 0.5) * 28
      const z = -16 + rand() * 24
      if (Math.hypot(x - CAR_POS[0], z - CAR_POS[2]) < 3.4) {
        x += x >= CAR_POS[0] ? 3.8 : -3.8
      }
      return {
        x,
        z,
        age: rand(),
        rate: 0.9 + rand() * 0.9,
        maxR: 0.13 + rand() * 0.14,
      }
    })
  }, [count])

  const dummy = useMemo(() => new THREE.Object3D(), [])

  useLayoutEffect(() => {
    const m = meshRef.current
    if (!m) return
    dummy.position.set(0, -10, 0)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.setScalar(0.0001)
    dummy.updateMatrix()
    for (let i = 0; i < count; i++) m.setMatrixAt(i, dummy.matrix)
    m.instanceMatrix.needsUpdate = true
  }, [count, dummy])

  useFrame((_, rawDt) => {
    const m = meshRef.current
    if (!m || useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    for (let i = 0; i < splashes.length; i++) {
      const sp = splashes[i]
      sp.age += dt * sp.rate
      if (sp.age >= 1) {
        sp.age -= 1
        const s = (i * 17.3 + runtime.playerPos.x * 2.1 + runtime.playerPos.z * 1.9) % 100
        let nx = Math.sin(s * 12.9898) * 14
        let nz = -5 + Math.cos(s * 78.233) * 12
        if (Math.hypot(nx - CAR_POS[0], nz - CAR_POS[2]) < 3.4) {
          nx += nx >= CAR_POS[0] ? 3.8 : -3.8
        }
        sp.x = nx
        sp.z = nz
      }
      const curve = Math.sin(sp.age * Math.PI)
      const rad = Math.max(0.001, (0.04 + sp.age * sp.maxR) * curve)
      dummy.position.set(sp.x, 0.044, sp.z)
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(rad, 1, rad)
      dummy.updateMatrix()
      m.setMatrixAt(i, dummy.matrix)
    }
    m.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, count]}
      geometry={ringGeo}
      material={ringMat}
      castShadow={false}
      frustumCulled={false}
      renderOrder={4}
    />
  )
})

/**
 * Weathered pale-grey 2.4m x 2.4m concrete paving slab grid (#7e8286 / #6e7378)
 * with recessed dark 0.16m soil expansion joints matching Photo 1.
 */
const ConcretePavingSlabGrid = memo(function ConcretePavingSlabGrid() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const slabTex = useMemo(() => makeWeatheredConcreteSlabTextures(), [])
  const slabMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: slabTex.map,
        bumpMap: slabTex.bumpMap,
        bumpScale: 0.035,
        color: new THREE.Color('#ffffff'),
        roughness: 0.91,
        metalness: 0.02,
      }),
    [slabTex],
  )
  const jointMat = useMemo(
    () => storybook({ color: '#24271f', roughness: 0.97, metalness: 0.0, rim: 0.04 }),
    [],
  )

  useLayoutEffect(
    () => () => {
      slabTex.map.dispose()
      slabTex.bumpMap.dispose()
      slabMat.dispose()
    },
    [slabTex, slabMat],
  )

  const slabs = useMemo(() => {
    const rand = mulberry32(3197)
    const out: { x: number; y: number; z: number; sx: number; sz: number; rx: number; ry: number; rz: number; color: string }[] = []
    const shades = ['#e3e7ea', '#d6dbdf', '#cbd1d6', '#dadee2', '#c4cad0']
    const minIx = -9
    const maxIx = 8
    const minIz = -9
    const maxIz = 3
    for (let ix = minIx; ix <= maxIx; ix++) {
      for (let iz = minIz; iz <= maxIz; iz++) {
        const x = (ix + 0.5) * SLAB_PITCH
        const z = (iz + 0.5) * SLAB_PITCH
        if (Math.abs(x) > 22.0 || z < -22.2 || z > 9.3) continue
        if (Math.hypot(x - ANCIENT_OAK_POS[0], z - ANCIENT_OAK_POS[2]) < 1.55) continue
        const settle = (rand() - 0.5) * 0.008
        const nearOak = Math.hypot(x - ANCIENT_OAK_POS[0], z - ANCIENT_OAK_POS[2]) < 4.5
        out.push({
          x,
          y: 0.014 + settle + (nearOak ? 0.02 : 0),
          z,
          sx: SLAB_PITCH - 0.16,
          sz: SLAB_PITCH - 0.16,
          rx: (rand() - 0.5) * (nearOak ? 0.05 : 0.016),
          ry: (rand() - 0.5) * 0.008,
          rz: (rand() - 0.5) * (nearOak ? 0.05 : 0.016),
          color: shades[Math.floor(rand() * shades.length)],
        })
      }
    }
    return out
  }, [])

  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    const col = new THREE.Color()
    slabs.forEach((p, i) => {
      d.position.set(p.x, p.y, p.z)
      d.rotation.set(p.rx, p.ry, p.rz)
      d.scale.set(p.sx, 0.028, p.sz)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
      col.set(p.color)
      m.setColorAt(i, col)
    })
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    m.computeBoundingSphere()
  }, [slabs])

  return (
    <group>
      {/* Recessed soil/gravel joint bed underneath the concrete paving grid */}
      <mesh
        geometry={geo.box()}
        material={jointMat}
        position={[0, 0.003, -6.5]}
        scale={[44.2, 0.006, 32.0]}
        receiveShadow
      />
      <instancedMesh
        ref={ref}
        args={[undefined, undefined, slabs.length]}
        geometry={geo.softBox(0.02)}
        material={slabMat}
        castShadow={false}
        receiveShadow
      />
    </group>
  )
})

/** Grounded soft contact shadows under parked cars, corral, islands, and carts. */
const GroundContactShadows = memo(function GroundContactShadows() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const tex = useMemo(() => makeSoftRadialTexture(0.76, 1.9), [])
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color('#02040a'),
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    [tex],
  )
  useLayoutEffect(
    () => () => {
      tex.dispose()
      mat.dispose()
    },
    [tex, mat],
  )

  const items = useMemo(
    () => [
      { x: CAR_POS[0], z: CAR_POS[2], sx: 2.75, sz: 5.45, rot: CAR_ROT },
      { x: -19.1, z: -20, sx: 2.6, sz: 5.1, rot: 0.05 },
      { x: 19.2, z: -9.2, sx: 2.35, sz: 4.35, rot: -0.08 },
      { x: 14.6, z: -14.2, sx: 5.6, sz: 3.4, rot: 0 },
      { x: -15.7, z: -1.5, sx: 5.2, sz: 2.5, rot: 0.04 },
      { x: 15.6, z: 1.1, sx: 5.2, sz: 2.5, rot: -0.05 },
    ],
    [],
  )

  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    items.forEach((it, i) => {
      d.position.set(it.x, 0.02, it.z)
      d.rotation.set(-Math.PI / 2, 0, it.rot)
      d.scale.set(it.sx, it.sz, 1)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
    })
    m.instanceMatrix.needsUpdate = true
    m.computeBoundingSphere()
  }, [items])

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={geo.plane()}
      material={mat}
      castShadow={false}
      receiveShadow={false}
      renderOrder={1}
    />
  )
})

/**
 * Soft dusk-amber lamp pools, faint dying JEWEL sign wash, and warm sunset halos
 * (zero extra lights).
 */
const LampAtmosphere = memo(function LampAtmosphere() {
  const poolRef = useRef<THREE.InstancedMesh>(null)
  const tex = useMemo(() => makeSoftRadialTexture(0.95, 2.3), [])
  const poolMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color('#ffffff'),
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        toneMapped: false,
        fog: true,
      }),
    [tex],
  )

  useLayoutEffect(
    () => () => {
      tex.dispose()
      poolMat.dispose()
    },
    [tex, poolMat],
  )

  const pools = useMemo(
    () => [
      { x: -11.2, y: 0.044, z: 1.8, sx: 10.5, sz: 10.5, color: '#ffad5a' },
      { x: 7.8, y: 0.044, z: -7.0, sx: 11.5, sz: 11.5, color: '#ffb562' },
      { x: 18.2, y: 0.044, z: -16.4, sx: 8.5, sz: 8.5, color: '#d8904e' },
      { x: -16.8, y: 0.044, z: -17.2, sx: 8.5, sz: 8.5, color: '#d8904e' },
      { x: 0, y: 0.095, z: -23.5, sx: 11.5, sz: 3.6, color: '#b81d2c' },
      { x: 7.0, y: 0.095, z: -23.1, sx: 9.0, sz: 3.4, color: '#d49456' },
    ],
    [],
  )

  useLayoutEffect(() => {
    const m = poolRef.current
    if (!m) return
    const d = new THREE.Object3D()
    const c = new THREE.Color()
    pools.forEach((p, i) => {
      d.position.set(p.x, p.y, p.z)
      d.rotation.set(-Math.PI / 2, 0, 0)
      d.scale.set(p.sx, p.sz, 1)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
      c.set(p.color)
      m.setColorAt(i, c)
    })
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    m.computeBoundingSphere()
  }, [pools])

  return (
    <group>
      <instancedMesh
        ref={poolRef}
        args={[undefined, undefined, pools.length]}
        geometry={geo.plane()}
        material={poolMat}
        castShadow={false}
        receiveShadow={false}
        renderOrder={3}
      />
      <Glint position={[-11.2, 6.66, 1.8]} color="#ffbe70" size={3.6} intensity={0.34} />
      <Glint position={[7.8, 6.66, -7.0]} color="#ffc276" size={4.0} intensity={0.38} />
      <Glint position={[0, STORE_HEIGHT * 0.76, STORE_Z + STORE_DEPTH / 2 + 0.65]} color="#d82438" size={4.6} intensity={0.22} />
    </group>
  )
})

const CAR_CLEARCOAT_VERT = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormalW;
  void main() {
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vWorld = world.xyz;
    vec3 c0 = modelMatrix[0].xyz;
    vec3 c1 = modelMatrix[1].xyz;
    vec3 c2 = modelMatrix[2].xyz;
    vec3 nW = c0 * ( normal.x / max( dot( c0, c0 ), 1e-6 ) )
            + c1 * ( normal.y / max( dot( c1, c1 ), 1e-6 ) )
            + c2 * ( normal.z / max( dot( c2, c2 ), 1e-6 ) );
    vNormalW = normalize( nW );
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const CAR_CLEARCOAT_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uMoonDir;
  varying vec3 vWorld;
  varying vec3 vNormalW;

  float coatHighlight( vec3 pos, vec3 n, vec3 v, vec3 lPos, float power, float radius ) {
    vec3 toL = lPos - pos;
    float d = length( toL );
    float atten = 1.0 / ( 1.0 + ( d / radius ) * ( d / radius ) );
    vec3 h = normalize( toL / max( d, 0.001 ) + v );
    return pow( max( dot( n, h ), 0.0 ), power ) * atten;
  }

  void main() {
    if ( uOpacity <= 0.005 ) discard;
    vec3 n = normalize( vNormalW );
    vec3 v = normalize( cameraPosition - vWorld );
    float ndotv = clamp( dot( n, v ), 0.0, 1.0 );
    float fres = pow( 1.0 - ndotv, 3.0 );
    float up = clamp( n.y * 0.5 + 0.5, 0.0, 1.0 );

    vec3 col = vec3( 0.0 );
    // Crisp cool midnight sky clearcoat reflection along upper bevels.
    col += vec3( 0.52, 0.68, 0.94 ) * fres * ( 0.14 + 0.24 * up );

    // Moonlight clearcoat glint.
    vec3 mH = normalize( normalize( uMoonDir ) + v );
    col += vec3( 0.78, 0.88, 1.0 ) * pow( max( dot( n, mH ), 0.0 ), 72.0 ) * 0.42;

    // Warm golden sodium reflections from the two closest lot lamps.
    float sNear = coatHighlight( vWorld, n, v, vec3( 7.8, 6.66, -7.0 ), 42.0, 14.0 )
                + coatHighlight( vWorld, n, v, vec3( -11.2, 6.66, 1.8 ), 42.0, 14.0 ) * 0.65;
    col += vec3( 1.0, 0.8, 0.52 ) * ( sNear * 0.68 + fres * 0.14 );

    // Subtle crimson JEWEL neon edge glint along the rear deck & roof.
    float jSpec = coatHighlight( vWorld, n, v, vec3( 0.0, 5.17, -24.62 ), 28.0, 22.0 );
    col += vec3( 1.0, 0.22, 0.3 ) * jSpec * 0.38;

    float distFade = 1.0 - smoothstep( 24.0, 56.0, length( cameraPosition - vWorld ) );
    gl_FragColor = vec4( col * uOpacity * distFade, 1.0 );
  }
`

const CABIN_WINDOW_GLOW_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }
`

const CABIN_WINDOW_GLOW_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float edge = ( 1.0 - smoothstep( 0.25, 1.0, abs( p.x ) ) )
               * ( 1.0 - smoothstep( 0.18, 1.0, abs( p.y ) ) );
    // Warmer and slightly fuller near the lower dash/seat level.
    float verticalBias = mix( 1.15, 0.52, vUv.y );
    float alpha = edge * verticalBias * uOpacity;
    if ( alpha <= 0.002 ) discard;
    vec3 col = mix( uColor, vec3( 1.0, 0.9, 0.72 ), ( 1.0 - vUv.y ) * 0.35 );
    gl_FragColor = vec4( col, alpha );
  }
`

const CAR_BEAM_POOL_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const CAR_BEAM_POOL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    // vUv.y = 0 at bumper, 1 at far fade; twin soft lobes widen gently outward.
    float along = smoothstep( 0.0, 0.16, vUv.y ) * pow( 1.0 - vUv.y, 1.65 );
    float spread = mix( 0.22, 0.34, vUv.y );
    float width = mix( 0.24, 0.42, vUv.y );
    float x = vUv.x - 0.5;
    float lobeL = exp( -pow( ( x + spread ) / width, 2.0 ) );
    float lobeR = exp( -pow( ( x - spread ) / width, 2.0 ) );
    float mask = clamp( lobeL + lobeR, 0.0, 1.15 ) * along;
    float edge = 1.0 - smoothstep( 0.38, 0.5, abs( x ) );
    float distFade = 1.0 - smoothstep( 18.0, 52.0, length( cameraPosition - vWorld ) );
    float alpha = mask * edge * distFade * uOpacity;
    if ( alpha <= 0.002 ) discard;
    gl_FragColor = vec4( uColor, alpha );
  }
`

const EXHAUST_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vFade;
  void main() {
    vUv = uv;
    vec4 origin = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
    float s = length( instanceMatrix[0].xyz );
    vFade = clamp( 1.0 - ( origin.y - 0.22 ) * 0.85, 0.0, 1.0 );
    vec4 viewOrigin = viewMatrix * origin;
    vec3 viewPos = viewOrigin.xyz + vec3( position.xy * s, 0.0 );
    gl_Position = projectionMatrix * vec4( viewPos, 1.0 );
  }
`

const EXHAUST_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vFade;
  void main() {
    float r = length( vUv * 2.0 - 1.0 );
    if ( r > 1.0 ) discard;
    float puff = exp( -r * r * 3.8 ) * ( 1.0 - smoothstep( 0.55, 1.0, r ) );
    float a = puff * vFade * uOpacity;
    if ( a <= 0.002 ) discard;
    gl_FragColor = vec4( uColor, a );
  }
`

/**
 * Exterior clearcoat sheen, warm amber cabin safe-space glow, driver-door
 * tarmac spill, headlight/taillight ground pools, and quiet idling exhaust
 * mist around the hero car. Fades exterior shells out cleanly on cabin entry
 * so Peach's face and the windshield callback stay 100% clear.
 */
const HeroCarAura = memo(function HeroCarAura({
  stage,
  doorOpen,
}: {
  stage: EndingStage
  doorOpen: number
}) {
  const inside = isInteriorStage(stage)
  const enteringOrInside = inside || stage === 'entering'
  const exteriorGroupRef = useRef<THREE.Group>(null)
  const exhaustRef = useRef<THREE.InstancedMesh>(null)
  const exteriorFade = useRef(1)
  const doorSpillFade = useRef(0)

  const geos = useMemo(
    () => ({
      body: roundedBoxGeometry(1, 1, 1, 0.22, 3),
      cabin: roundedBoxGeometry(1, 1, 1, 0.3, 3),
    }),
    [],
  )
  const spillTex = useMemo(() => makeSoftRadialTexture(0.95, 2.0), [])

  const mats = useMemo(
    () => ({
      clearcoat: new THREE.ShaderMaterial({
        vertexShader: CAR_CLEARCOAT_VERT,
        fragmentShader: CAR_CLEARCOAT_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        uniforms: {
          uOpacity: { value: 0.75 },
          uMoonDir: { value: new THREE.Vector3(...palette.sunDir).normalize() },
        },
      }),
      cabinGlow: new THREE.ShaderMaterial({
        vertexShader: CABIN_WINDOW_GLOW_VERT,
        fragmentShader: CABIN_WINDOW_GLOW_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
        uniforms: {
          uColor: { value: new THREE.Color('#ffad5c') },
          uOpacity: { value: 0.23 },
        },
      }),
      headPool: new THREE.ShaderMaterial({
        vertexShader: CAR_BEAM_POOL_VERT,
        fragmentShader: CAR_BEAM_POOL_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        toneMapped: false,
        uniforms: {
          uColor: { value: new THREE.Color('#ffe0ae') },
          uOpacity: { value: 0.14 },
        },
      }),
      tailPool: new THREE.ShaderMaterial({
        vertexShader: CAR_BEAM_POOL_VERT,
        fragmentShader: CAR_BEAM_POOL_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        toneMapped: false,
        uniforms: {
          uColor: { value: new THREE.Color('#ff2b3c') },
          uOpacity: { value: 0.22 },
        },
      }),
      doorSpill: new THREE.MeshBasicMaterial({
        map: spillTex,
        color: new THREE.Color('#ffbe74'),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        toneMapped: false,
      }),
      exhaust: new THREE.ShaderMaterial({
        vertexShader: EXHAUST_VERT,
        fragmentShader: EXHAUST_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uColor: { value: new THREE.Color('#9ab0cc') },
          uOpacity: { value: 0.11 },
        },
      }),
    }),
    [spillTex],
  )

  useLayoutEffect(
    () => () => {
      geos.body.dispose()
      geos.cabin.dispose()
      spillTex.dispose()
      mats.clearcoat.dispose()
      mats.cabinGlow.dispose()
      mats.headPool.dispose()
      mats.tailPool.dispose()
      mats.doorSpill.dispose()
      mats.exhaust.dispose()
    },
    [geos, spillTex, mats],
  )

  const dummy = useMemo(() => new THREE.Object3D(), [])

  useLayoutEffect(() => {
    const ex = exhaustRef.current
    if (!ex) return
    dummy.position.set(0.58, 0.24, -2.36)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.setScalar(0.0001)
    dummy.updateMatrix()
    for (let i = 0; i < 6; i++) ex.setMatrixAt(i, dummy.matrix)
    ex.instanceMatrix.needsUpdate = true
  }, [dummy])

  useFrame((state, rawDt) => {
    if (useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime

    exteriorFade.current = damp(exteriorFade.current, enteringOrInside ? 0 : 1, 3.2, dt)
    doorSpillFade.current = damp(doorSpillFade.current, doorOpen > 0.05 ? 1 : 0, 3.0, dt)

    if (exteriorGroupRef.current) {
      exteriorGroupRef.current.visible = exteriorFade.current > 0.01
    }

    const breathe = 0.94 + Math.sin(t * 1.15) * 0.06
    mats.clearcoat.uniforms.uOpacity.value = 0.14 * exteriorFade.current
    mats.cabinGlow.uniforms.uOpacity.value =
      (0.18 + doorSpillFade.current * 0.14) * breathe * exteriorFade.current
    mats.headPool.uniforms.uOpacity.value = (inside ? 0.06 : 0.085) * (0.96 + Math.sin(t * 0.9) * 0.04)
    mats.tailPool.uniforms.uOpacity.value = 0.13 * (0.95 + Math.sin(t * 1.3 + 0.8) * 0.05)
    mats.doorSpill.opacity = doorSpillFade.current * 0.28

    // Quiet warm exhaust wisp curling out from the rear-right tailpipe in cold night air.
    const ex = exhaustRef.current
    if (ex) {
      const windDrift = 0.65 + windUniforms.uWind.value * 0.9
      for (let i = 0; i < 6; i++) {
        const life = ((t * 0.28 + i / 6) % 1 + 1) % 1
        const driftX = 0.58 + Math.sin(t * 0.7 + i * 1.7) * 0.14 * life + life * 0.24 * windDrift
        const riseY = 0.24 + life * 0.95
        const backZ = -2.36 - life * 1.15
        const size = (0.18 + life * 0.78) * Math.sin(life * Math.PI)
        dummy.position.set(driftX, riseY, backZ)
        dummy.rotation.set(0, 0, 0)
        dummy.scale.setScalar(Math.max(0.001, size))
        dummy.updateMatrix()
        ex.setMatrixAt(i, dummy.matrix)
      }
      ex.instanceMatrix.needsUpdate = true
    }
  })

  return (
    <group position={[CAR_POS[0], CAR_SINK_Y, CAR_POS[2]]} rotation={[0, CAR_ROT, 0]}>
      {/* Warm cabin safe-space glow (fades out cleanly on cabin entry). */}
      <group ref={exteriorGroupRef}>
        {/* Cozy amber cabin warmth softly radiating from the side, front, and rear glass. */}
        <mesh
          geometry={geo.plane()}
          material={mats.cabinGlow}
          position={[-0.86, 1.3, -0.1]}
          rotation={[0, -Math.PI / 2, 0]}
          scale={[1.76, 0.44, 1]}
          renderOrder={7}
        />
        <mesh
          geometry={geo.plane()}
          material={mats.cabinGlow}
          position={[0.86, 1.3, -0.1]}
          rotation={[0, Math.PI / 2, 0]}
          scale={[1.76, 0.44, 1]}
          renderOrder={7}
        />
        <mesh
          geometry={geo.plane()}
          material={mats.cabinGlow}
          position={[0, 1.3, 1.02]}
          rotation={[-0.14, 0, 0]}
          scale={[1.34, 0.42, 1]}
          renderOrder={7}
        />
        <mesh
          geometry={geo.plane()}
          material={mats.cabinGlow}
          position={[0, 1.3, -1.22]}
          rotation={[0.14, Math.PI, 0]}
          scale={[1.32, 0.4, 1]}
          renderOrder={7}
        />
      </group>

      {/* Warm dome spill onto wet asphalt while the driver door swings open. */}
      <mesh
        geometry={geo.plane()}
        material={mats.doorSpill}
        position={[-1.65, 0.04, 0.1]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[2.9, 2.7, 1]}
        renderOrder={3}
      />

      {/* Subtle parking-light ground pool ahead & ruby taillight reflection behind on damp tarmac. */}
      <mesh
        geometry={geo.plane()}
        material={mats.headPool}
        position={[0, 0.039, 5.35]}
        rotation={[-Math.PI / 2, 0, Math.PI]}
        scale={[4.5, 6.1, 1]}
        renderOrder={3}
      />
      <mesh
        geometry={geo.plane()}
        material={mats.tailPool}
        position={[0, 0.039, -4.45]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[3.5, 4.3, 1]}
        renderOrder={3}
      />

      {/* Restrained optical glints on the car's front & rear lamps. */}
      {!inside ? (
        <>
          <Glint position={[-0.61, 0.85, 2.32]} color="#ffe0ae" size={1.45} intensity={0.48} />
          <Glint position={[0.61, 0.85, 2.32]} color="#ffe0ae" size={1.45} intensity={0.48} />
          <Glint position={[-0.666, 0.88, -2.32]} color="#ff3844" size={1.65} intensity={0.62} />
          <Glint position={[0.666, 0.88, -2.32]} color="#ff3844" size={1.65} intensity={0.62} />
        </>
      ) : null}

      {/* Quiet warm idling exhaust mist curling softly into the cold lot behind the bumper. */}
      <instancedMesh
        ref={exhaustRef}
        args={[undefined, undefined, 6]}
        geometry={geo.plane()}
        material={mats.exhaust}
        castShadow={false}
        frustumCulled={false}
        renderOrder={7}
      />
    </group>
  )
})

/** Lush overgrown woods framing every verge, ridge behind JEWEL, and far roadside. */
const PerimeterTreeline = memo(function PerimeterTreeline() {
  const trees = useMemo<TreeSpec[]>(() => {
    const rand = mulberry32(4821)
    const out: TreeSpec[] = []
    // West woods (56 trees in multi-depth tiers outside x < -24.5).
    for (let i = 0; i < 56; i++) {
      const tier = Math.floor(i / 28)
      const rowIdx = i % 28
      const z = -42 + rowIdx * 2.3 + (rand() - 0.5) * 1.3
      const x = -24.6 - tier * 9.5 - rand() * 10
      out.push({
        x,
        z,
        y: lotHeight(x, z),
        scale: 1.0 + rand() * 0.78,
        rotation: rand() * Math.PI * 2,
        style: (i + tier) % 3 === 0 ? 'pine' : 'round',
      })
    }
    // East woods (56 trees in multi-depth tiers outside x > 24.5).
    for (let i = 0; i < 56; i++) {
      const tier = Math.floor(i / 28)
      const rowIdx = i % 28
      const z = -42 + rowIdx * 2.3 + (rand() - 0.5) * 1.3
      const x = 24.6 + tier * 9.5 + rand() * 10
      out.push({
        x,
        z,
        y: lotHeight(x, z),
        scale: 1.0 + rand() * 0.78,
        rotation: rand() * Math.PI * 2,
        style: (i + tier) % 3 === 1 ? 'pine' : 'round',
      })
    }
    // Dense wooded ridge rising behind the collapsed strip mall (36 trees).
    for (let i = 0; i < 36; i++) {
      const row = Math.floor(i / 18)
      const col = i % 18
      const x = -39 + col * 4.55 + (rand() - 0.5) * 1.8
      const z = -39.5 - row * 4.2 - rand() * 4.8
      out.push({
        x,
        z,
        y: lotHeight(x, z),
        scale: 1.15 + rand() * 0.72,
        rotation: rand() * Math.PI * 2,
        style: i % 2 === 0 ? 'pine' : 'round',
      })
    }
    // Far roadside woodline across ROAD_Z, keeping center -9..9 sightline open (22 trees).
    for (let i = 0; i < 22; i++) {
      const side = i < 11 ? -1 : 1
      const idx = i % 11
      const x = side * (9.5 + idx * 3.9 + (rand() - 0.5) * 1.5)
      const z = 24.2 + rand() * 8.2
      out.push({
        x,
        z,
        y: lotHeight(x, z),
        scale: 0.96 + rand() * 0.62,
        rotation: rand() * Math.PI * 2,
        style: i % 3 === 0 ? 'pine' : 'roadside',
      })
    }
    return out
  }, [])

  return (
    <TreeField
      trees={trees}
      palette={palette}
      style="round"
      trunkColor="#362c22"
      canopyA="#2e5423"
      canopyB="#1d3917"
      canopyPalette={['#2e5423', '#3b6528', '#22411a', '#4f732d', '#1c3616']}
      collide={false}
      castShadow={false}
      sway={0.075}
    />
  )
})

/** A stray grocery receipt fluttering lazily near the back bays and cart corral. */
const FlutteringReceipt = memo(function FlutteringReceipt() {
  const ref = useRef<THREE.Mesh>(null)
  const elapsed = useRef(7.4)
  const mat = useMemo(
    () =>
      storybook({
        color: '#dde0e6',
        roughness: 0.88,
        rim: 0.42,
        rimColor: '#ffe0b4',
        side: THREE.DoubleSide,
      }),
    [],
  )
  useFrame((state, rawDt) => {
    const mesh = ref.current
    if (!mesh || useGame.getState().phase === 'paused') return
    const windScale = 0.55 + windUniforms.uWind.value * 1.4
    elapsed.current += Math.min(rawDt, 0.05) * windScale
    const k = (elapsed.current % 22) / 22
    const t = state.clock.elapsedTime
    const gust = Math.max(0, Math.sin(k * Math.PI * 6))
    mesh.position.set(
      4.5 + k * 13.5,
      0.06 + gust * 0.22 + Math.abs(Math.sin(t * 2.4)) * 0.04,
      -18.8 + Math.sin(k * Math.PI * 2) * 2.4 + k * 4.5,
    )
    mesh.rotation.set(t * 1.4 + gust * 1.8, k * 11.2, Math.sin(t * 2.1) * 0.6)
  })
  return <mesh ref={ref} geometry={geo.plane()} material={mat} scale={[0.09, 0.26, 1]} />
})

/** Subtle weathered concrete damp marks & expansion seam tar cracks. */
function AsphaltDetails() {
  const mats = useMemo(
    () => ({
      patch: storybook({ color: '#585c60', roughness: 0.94, rim: 0.08, transparent: true, opacity: 0.42 }),
      patchSoft: storybook({ color: '#64686d', roughness: 0.92, rim: 0.08, transparent: true, opacity: 0.36 }),
      clover: storybook({ color: '#394c26', roughness: 0.92, rim: 0.12 }),
    }),
    [],
  )
  const marks = useMemo(
    () =>
      Array.from({ length: 18 }, (_, i) => {
        const x = -19 + ((i * 11.7) % 38)
        const z = -20 + ((i * 8.9) % 27)
        return {
          x,
          z,
          w: 0.7 + ((i * 0.35) % 1.4),
          d: 0.4 + ((i * 0.25) % 1.1),
          rot: ((i * 1.71) % 2.4) - 1.2,
          kind: i % 4 === 0 ? 'clover' : i % 2 === 0 ? 'patchSoft' : 'patch',
        } as const
      }).filter((m) => !insideCarBody(m.x, m.z, 1.2, 1.2)),
    [],
  )

  return (
    <group>
      {marks.map((mark, i) => (
        <mesh
          key={i}
          geometry={geo.softBox(0.24)}
          material={mats[mark.kind]}
          position={[mark.x, 0.023, mark.z]}
          rotation={[0, mark.rot, 0]}
          scale={[mark.w, 0.014, mark.d]}
          receiveShadow
        />
      ))}
    </group>
  )
}

function PlantedIsland({
  position,
  rotation = 0,
}: {
  position: [number, number, number]
  rotation?: number
}) {
  const leafAtlas = useMemo(() => getBotanicalLeafAtlas(), [])
  const pebbleTex = useMemo(() => makeRiverPebbleTextures(), [])
  const mats = useMemo(() => {
    const foliageA = new THREE.MeshStandardMaterial({
      map: leafAtlas.map,
      normalMap: leafAtlas.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      color: new THREE.Color('#346228'),
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.62,
      metalness: 0.03,
    })
    const foliageB = new THREE.MeshStandardMaterial({
      map: leafAtlas.map,
      normalMap: leafAtlas.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      color: new THREE.Color('#47782f'),
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.58,
      metalness: 0.03,
    })
    const gravel = new THREE.MeshStandardMaterial({
      map: pebbleTex.map,
      bumpMap: pebbleTex.bumpMap,
      bumpScale: 0.04,
      color: new THREE.Color('#d2d3d6'),
      roughness: 0.9,
    })
    return {
      curb: storybook({ color: '#86898d', roughness: 0.92, rim: 0.14 }),
      rebar: storybook({ color: '#5c3120', roughness: 0.85, metalness: 0.42, rim: 0.16 }),
      moss: storybook({ color: '#395c27', roughness: 0.94, rim: 0.18, rimColor: '#8ba454' }),
      soil: storybook({ color: '#3b372c', roughness: 0.94, rim: 0.08 }),
      stem: storybook({ color: '#3b3024', roughness: 0.88, rim: 0.12 }),
      gravel,
      foliageA,
      foliageB,
    }
  }, [leafAtlas, pebbleTex])

  useLayoutEffect(
    () => () => {
      pebbleTex.map.dispose()
      pebbleTex.bumpMap.dispose()
      mats.gravel.dispose()
      mats.foliageA.dispose()
      mats.foliageB.dispose()
    },
    [mats, pebbleTex],
  )

  useColliders(
    () => [{ kind: 'box', x: position[0], z: position[2], hw: 2.15, hd: 0.85, rot: rotation }],
    [position[0], position[2], rotation],
  )

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      {/* River-pebble gravel border skirt around weathered rebar concrete island curb */}
      <mesh geometry={geo.box()} material={mats.gravel} position={[0, 0.022, 0]} scale={[5.4, 0.032, 2.75]} receiveShadow />
      <mesh geometry={geo.softBox(0.08)} material={mats.curb} position={[0, 0.15, 0]} scale={[4.45, 0.28, 1.85]} castShadow receiveShadow />
      <mesh geometry={geo.softBox(0.1)} material={mats.soil} position={[0, 0.29, 0]} scale={[4.05, 0.08, 1.52]} receiveShadow />
      {/* Exposed bent rusted rebar hooks sticking out weathered concrete curb corner */}
      {[-0.08, 0.06].map((rz, ri) => (
        <group key={`rebar-${ri}`} position={[2.22, 0.2, rz]}>
          <mesh geometry={geo.cylinder(6)} material={mats.rebar} rotation={[0, 0, Math.PI / 2]} scale={[0.02, 0.26, 0.02]} />
          <mesh geometry={geo.cylinder(6)} material={mats.rebar} position={[0.12, -0.04, 0.05]} rotation={[0.45, 0.3, 0.65]} scale={[0.018, 0.16, 0.018]} />
        </group>
      ))}
      {[-1.55, -0.25, 1.25].map((mx, mi) => (
        <mesh
          key={`imoss-${mi}`}
          geometry={geo.blob()}
          material={mats.moss}
          position={[mx, 0.25, (mi % 2 === 0 ? 1 : -1) * 0.72]}
          scale={[1.15, 0.22, 0.72]}
          receiveShadow
        />
      ))}
      {[-1.35, -0.5, 0.4, 1.3].map((x, i) => (
        <group key={x} position={[x, 0.34, (i % 2 ? -1 : 1) * 0.18]} rotation={[0, i * 0.85, 0]}>
          <mesh geometry={geo.cylinder(6)} material={mats.stem} position={[0, 0.35, 0]} rotation={[0.14, 0, -0.12]} scale={[0.05, 0.72, 0.05]} castShadow />
          <mesh geometry={geo.cylinder(6)} material={mats.stem} position={[0.08, 0.3, -0.06]} rotation={[-0.18, 0, 0.2]} scale={[0.04, 0.62, 0.04]} />
          {[0, Math.PI / 3, (Math.PI * 2) / 3, Math.PI / 6].map((ang, ci) => (
            <mesh
              key={ci}
              geometry={geo.plane()}
              material={(i + ci) % 2 === 0 ? mats.foliageA : mats.foliageB}
              position={[0, 0.66 + (ci % 2) * 0.14, 0]}
              rotation={[0.14, ang, (ci - 1) * 0.16]}
              scale={[1.18, 0.98, 1]}
            />
          ))}
        </group>
      ))}
    </group>
  )
}

/** Build a smoothly tapered, bark-fluted branch or buttress root along a 3D spline. */
function buildTaperedBranchGeometry(
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  tubularSegs: number,
  radialSegs: number,
  flareBase = 0,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points)
  const frames = curve.computeFrenetFrames(tubularSegs, false)
  const len = curve.getLength()
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const pt = new THREE.Vector3()
  const v = new THREE.Vector3()

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs
    curve.getPointAt(t, pt)
    const N = frames.normals[i]
    const B = frames.binormals[i]
    const flare = flareBase > 0 && t < 0.26 ? flareBase * Math.pow(1 - t / 0.26, 2) : 0
    const baseR = rStart * (1 - t) + rEnd * t + flare
    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs
      const theta = u * Math.PI * 2
      const flute = 1 + Math.sin(theta * 5 + t * 7.5) * 0.065 + Math.cos(theta * 3 - t * 4.2) * 0.04
      const r = Math.max(0.015, baseR * flute)
      const sin = Math.sin(theta)
      const cos = -Math.cos(theta)
      v.copy(pt)
        .addScaledVector(N, r * cos)
        .addScaledVector(B, r * sin)
      positions.push(v.x, v.y, v.z)
      uvs.push(u * 2, t * len * 0.42)
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = (radialSegs + 1) * i + j
      const b = (radialSegs + 1) * (i + 1) + j
      const c = (radialSegs + 1) * (i + 1) + (j + 1)
      const d = (radialSegs + 1) * i + (j + 1)
      indices.push(a, b, d, b, c, d)
    }
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

/** Build crossed 3-plane botanical spray cluster geometry for volumetric tree canopies. */
function buildCrossedLeafClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const angles = [0, Math.PI / 3, (Math.PI * 2) / 3]
  for (let i = 0; i < angles.length; i++) {
    const p = new THREE.PlaneGeometry(1, 1, 2, 2)
    const pos = p.attributes.position as THREE.BufferAttribute
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k)
      const y = pos.getY(k)
      pos.setZ(k, (0.14 - (x * x + y * y) * 0.28) * (i === 1 ? -1 : 1))
    }
    p.rotateX((i - 1) * 0.24)
    p.rotateY(angles[i])
    p.computeVertexNormals()
    parts.push(p)
  }
  const nonIdx = parts.map((g) => (g.index ? g.toNonIndexed() : g))
  const merged = mergeGeometries(nonIdx, false)!
  parts.forEach((g) => g.dispose())
  nonIdx.forEach((g) => g.dispose())
  return merged
}

/** Procedural draped Spanish-moss curtain alpha texture for ancient tree boughs. */
function makeSpanishMossTexture(): THREE.CanvasTexture {
  const w = 128
  const h = 256
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, w, h)
  const rand = mulberry32(6841)
  for (let s = 0; s < 38; s++) {
    const sx = 12 + rand() * (w - 24)
    const len = h * (0.42 + rand() * 0.56)
    const thick = 1.6 + rand() * 2.8
    const g = ctx.createLinearGradient(0, 0, 0, len)
    const luma = 175 + Math.round(rand() * 75)
    g.addColorStop(0, `rgba(${luma}, ${Math.min(255, luma + 16)}, ${Math.max(110, luma - 30)}, 0.92)`)
    g.addColorStop(0.65, `rgba(${luma - 18}, ${luma + 4}, ${Math.max(95, luma - 45)}, 0.72)`)
    g.addColorStop(1, 'rgba(130, 155, 90, 0)')
    ctx.strokeStyle = g
    ctx.lineWidth = thick
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(sx, 2)
    let cx = sx
    for (let y = 24; y <= len; y += 26) {
      cx += (rand() - 0.5) * 8
      ctx.lineTo(cx, y)
    }
    ctx.stroke()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 2
  tex.needsUpdate = true
  return tex
}

/** Inject subtle organic wind sway into an instanced foliage MeshStandardMaterial. */
function attachFoliageWindSway(
  mat: THREE.MeshStandardMaterial,
  amp: number,
  hangMode = false,
  cacheKey: string,
) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniforms.uTime
    shader.uniforms.uWindStrength = windUniforms.uWind
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uWindTime;
         uniform float uWindStrength;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         {
           mat4 swM = modelMatrix;
           #ifdef USE_INSTANCING
             swM = modelMatrix * instanceMatrix;
           #endif
           vec3 swO = swM[3].xyz;
           float swW = ${hangMode ? 'clamp( 0.5 - transformed.y, 0.0, 1.0 )' : 'clamp( transformed.y + 0.5, 0.0, 1.0 )'};
           float ph = swO.x * 0.42 + swO.z * 0.37 + swO.y * 0.21;
           float gust = sin( uWindTime * 1.15 + ph ) * 0.65 + sin( uWindTime * 2.15 - ph * 1.7 ) * 0.35;
           float dAmp = ${amp.toFixed(4)} * ( 0.45 + 0.8 * uWindStrength ) * swW;
           transformed.x += gust * dAmp;
           transformed.z += cos( uWindTime * 0.92 + ph * 1.3 ) * dAmp * 0.72;
         }`,
      )
  }
  mat.customProgramCacheKey = () => cacheKey
}

/**
 * Massive 15.5m gnarled heritage oak tree bursting out of shattered mossy slabs
 * at [-8.2, 0, -10.2], framing spawn -> white Corolla -> ruined JEWEL views.
 */
const AncientLotColossusTree = memo(function AncientLotColossusTree() {
  const hollowBundle = useHollowBundle()
  const leafAtlas = useMemo(() => getBotanicalLeafAtlas(), [])
  const mossCurtainTex = useMemo(() => makeSpanishMossTexture(), [])
  const canopyRef = useRef<THREE.InstancedMesh>(null)
  const curtainRef = useRef<THREE.InstancedMesh>(null)
  const slabRef = useRef<THREE.InstancedMesh>(null)
  const moundRef = useRef<THREE.InstancedMesh>(null)

  useColliders(() => [{ kind: 'circle', x: ANCIENT_OAK_POS[0], z: ANCIENT_OAK_POS[2], r: 1.45 }], [])

  useLayoutEffect(() => {
    stampGroundAO(ANCIENT_OAK_POS[0], ANCIENT_OAK_POS[2], 7.4, 0.68)
  }, [])

  const woodGeo = useMemo(() => {
    const parts: THREE.BufferGeometry[] = []
    // Main gnarled 6.6m curved bole
    parts.push(
      buildTaperedBranchGeometry(
        [
          new THREE.Vector3(0, -0.35, 0),
          new THREE.Vector3(0.22, 1.8, 0.14),
          new THREE.Vector3(-0.2, 4.2, -0.16),
          new THREE.Vector3(0.08, 6.5, 0.06),
        ],
        1.18,
        0.72,
        14,
        11,
        0.46,
      ),
    )

    // 9 sprawling gnarled buttress roots bursting out of the shattered slabs
    const rootDefs = [
      { ang: 0.15, len: 4.8, lift: 1.95, bend: 0.42 },
      { ang: 0.88, len: 4.2, lift: 1.7, bend: -0.35 },
      { ang: 1.56, len: 5.1, lift: 2.15, bend: 0.5 },
      { ang: 2.28, len: 4.0, lift: 1.65, bend: -0.4 },
      { ang: 2.95, len: 4.9, lift: 2.0, bend: 0.36 },
      { ang: 3.68, len: 4.4, lift: 1.8, bend: -0.46 },
      { ang: 4.38, len: 5.2, lift: 2.1, bend: 0.44 },
      { ang: 5.12, len: 4.1, lift: 1.65, bend: -0.32 },
      { ang: 5.75, len: 4.6, lift: 1.85, bend: 0.3 },
    ]
    for (const r of rootDefs) {
      const cx = Math.cos(r.ang)
      const sz = Math.sin(r.ang)
      const px = -sz
      const pz = cx
      parts.push(
        buildTaperedBranchGeometry(
          [
            new THREE.Vector3(cx * 0.45, r.lift, sz * 0.45),
            new THREE.Vector3(cx * 1.35 + px * r.bend * 0.5, 0.62, sz * 1.35 + pz * r.bend * 0.5),
            new THREE.Vector3(cx * (r.len * 0.62) - px * r.bend, 0.18, sz * (r.len * 0.62) - pz * r.bend),
            new THREE.Vector3(cx * r.len + px * r.bend * 0.6, -0.16, sz * r.len + pz * r.bend * 0.6),
          ],
          0.42,
          0.055,
          10,
          7,
        ),
      )
    }

    // 7 thick gnarled primary boughs + 16 twisting secondary limbs reaching 15.5m total height
    const boughs: Array<{
      pts: [number, number, number][]
      r0: number
      r1: number
      sub: [number, number, number][]
    }> = [
      {
        pts: [
          [0.08, 5.8, 0.06],
          [2.2, 8.2, 0.6],
          [4.6, 10.6, 1.3],
          [6.8, 12.1, 2.0],
        ],
        r0: 0.48,
        r1: 0.11,
        sub: [
          [4.2, 12.8, 0.2],
          [7.8, 13.4, 3.2],
          [6.4, 13.9, 0.4],
        ],
      },
      {
        pts: [
          [0.04, 6.1, 0.04],
          [1.6, 8.4, 2.5],
          [3.6, 10.3, 4.8],
          [5.2, 11.7, 6.6],
        ],
        r0: 0.44,
        r1: 0.1,
        sub: [
          [2.6, 12.5, 6.2],
          [6.2, 13.0, 5.4],
        ],
      },
      {
        pts: [
          [0.0, 6.0, 0.08],
          [-0.5, 8.5, 2.4],
          [-1.3, 10.6, 5.1],
          [-2.1, 12.2, 7.2],
        ],
        r0: 0.42,
        r1: 0.095,
        sub: [
          [-3.2, 13.1, 6.1],
          [-0.2, 13.4, 6.8],
        ],
      },
      {
        pts: [
          [-0.08, 5.9, 0.02],
          [-2.4, 8.2, 1.8],
          [-4.9, 10.4, 3.6],
          [-7.0, 11.9, 4.8],
        ],
        r0: 0.45,
        r1: 0.1,
        sub: [
          [-6.4, 13.3, 2.5],
          [-5.2, 13.6, 5.9],
        ],
      },
      {
        pts: [
          [-0.1, 6.0, -0.04],
          [-2.7, 8.6, -0.9],
          [-5.4, 10.9, -2.0],
          [-7.6, 12.7, -3.1],
        ],
        r0: 0.46,
        r1: 0.105,
        sub: [
          [-6.8, 14.1, -1.2],
          [-6.1, 13.9, -4.8],
        ],
      },
      {
        pts: [
          [0.02, 6.2, -0.08],
          [-1.8, 8.9, -2.4],
          [-3.9, 11.4, -4.9],
          [-5.4, 13.4, -6.8],
        ],
        r0: 0.45,
        r1: 0.1,
        sub: [
          [-3.2, 14.4, -6.6],
          [-6.5, 14.2, -5.1],
        ],
      },
      {
        pts: [
          [0.08, 6.4, -0.02],
          [0.7, 9.4, -0.9],
          [-0.2, 12.4, -1.4],
          [0.6, 14.9, -0.6],
        ],
        r0: 0.5,
        r1: 0.12,
        sub: [
          [2.4, 14.5, -2.4],
          [-1.8, 15.2, 0.8],
          [1.6, 15.4, 1.4],
        ],
      },
    ]

    for (const b of boughs) {
      const vecs = b.pts.map(([x, y, z]) => new THREE.Vector3(x, y, z))
      parts.push(buildTaperedBranchGeometry(vecs, b.r0, b.r1, 10, 7))
      const forkBase = vecs[1].clone().lerp(vecs[2], 0.55)
      for (const sTip of b.sub) {
        const mid = forkBase.clone().lerp(new THREE.Vector3(...sTip), 0.5)
        mid.y += 0.45
        parts.push(
          buildTaperedBranchGeometry([forkBase, mid, new THREE.Vector3(...sTip)], b.r0 * 0.46, 0.055, 6, 5),
        )
      }
    }

    const nonIdx = parts.map((g) => (g.index ? g.toNonIndexed() : g))
    const merged = mergeGeometries(nonIdx, false)!
    parts.forEach((g) => g.dispose())
    nonIdx.forEach((g) => g.dispose())
    return merged
  }, [])

  const leafClusterGeo = useMemo(() => buildCrossedLeafClusterGeometry(), [])
  const curtainGeo = useMemo(() => {
    const a = new THREE.PlaneGeometry(1, 1, 1, 3)
    const b = new THREE.PlaneGeometry(1, 1, 1, 3)
    b.rotateY(Math.PI / 2)
    const nonIdx = [a, b].map((g) => (g.index ? g.toNonIndexed() : g))
    const merged = mergeGeometries(nonIdx, false)!
    a.dispose()
    b.dispose()
    nonIdx.forEach((g) => g.dispose())
    return merged
  }, [])

  const mats = useMemo(() => {
    const bark = storybook({
      color: hollowBundle ? '#7a6957' : '#3a2d23',
      roughness: 0.96,
      rim: 0.24,
      rimColor: '#ffae66',
      gradient: 0.34,
      gradientColor: '#1a2016',
    }).clone()
    if (hollowBundle) {
      bark.map = hollowBundle.textures.bark
      bark.normalMap = hollowBundle.textures.barkN
      bark.normalScale = new THREE.Vector2(1.0, 1.0)
      bark.needsUpdate = true
    }

    const canopy = new THREE.MeshStandardMaterial({
      map: leafAtlas.map,
      normalMap: leafAtlas.normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      color: new THREE.Color('#ffffff'),
      emissive: new THREE.Color('#2c220a'),
      emissiveIntensity: 0.16,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      roughness: 0.72,
      metalness: 0.02,
    })
    attachFoliageWindSway(canopy, 0.18, false, 'ancient-oak-canopy-v1')

    const curtain = new THREE.MeshStandardMaterial({
      map: mossCurtainTex,
      color: new THREE.Color('#647c3c'),
      emissive: new THREE.Color('#29220a'),
      emissiveIntensity: 0.14,
      alphaTest: 0.22,
      transparent: false,
      side: THREE.DoubleSide,
      roughness: 0.88,
    })
    attachFoliageWindSway(curtain, 0.22, true, 'ancient-oak-curtain-v1')

    const slab = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#2e3e24'),
      roughness: 0.94,
      metalness: 0.02,
      normalMap: hollowBundle?.textures.dirtN ?? null,
      normalScale: new THREE.Vector2(0.7, 0.7),
    })

    const moss = storybook({
      color: '#2e4720',
      roughness: 0.96,
      rim: 0.22,
      rimColor: '#98ad52',
    })

    return { bark, canopy, curtain, slab, moss }
  }, [hollowBundle, leafAtlas, mossCurtainTex])

  useLayoutEffect(
    () => () => {
      woodGeo.dispose()
      leafClusterGeo.dispose()
      curtainGeo.dispose()
      mossCurtainTex.dispose()
      mats.bark.dispose()
      mats.canopy.dispose()
      mats.curtain.dispose()
      mats.slab.dispose()
    },
    [woodGeo, leafClusterGeo, curtainGeo, mossCurtainTex, mats],
  )

  const { canopyClusters, mossCurtains, slabs, rootMoss } = useMemo(() => {
    const rand = mulberry32(9917)
    const clusters: { x: number; y: number; z: number; sx: number; sy: number; sz: number; rx: number; ry: number; rz: number; color: string }[] = []
    const curtains: { x: number; y: number; z: number; w: number; h: number; ry: number; color: string }[] = []
    const slabList: { x: number; y: number; z: number; sx: number; sy: number; sz: number; rx: number; ry: number; rz: number }[] = []
    const moundList: { x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }[] = []

    const crownCenters: [number, number, number, number][] = [
      [5.8, 12.2, 1.8, 3.3],
      [7.4, 13.3, 2.8, 2.8],
      [4.5, 11.4, 5.4, 3.2],
      [2.6, 12.6, 6.2, 2.8],
      [-1.8, 12.1, 6.4, 3.3],
      [-5.6, 11.8, 4.4, 3.4],
      [-6.8, 12.8, -2.1, 3.5],
      [-5.4, 13.5, -6.2, 3.4],
      [-3.1, 14.3, -6.1, 3.0],
      [0.4, 14.6, -0.5, 3.8],
      [2.4, 14.1, -2.3, 3.1],
      [-1.8, 14.8, 1.2, 3.2],
      [0.1, 10.6, 0.2, 3.1],
      [3.5, 10.1, 0.9, 2.7],
      [-3.6, 10.3, 2.0, 2.9],
      [-3.8, 10.8, -3.5, 2.9],
    ]

    const canopyShades = ['#26461c', '#325923', '#426b29', '#5a7d2e', '#769135', '#1d3816']
    for (const [cx, cy, cz, rad] of crownCenters) {
      for (let k = 0; k < 30; k++) {
        const theta = rand() * Math.PI * 2
        const phi = Math.acos(2 * rand() - 1)
        const d = (0.2 + Math.pow(rand(), 0.7) * 0.95) * rad
        const px = cx + Math.sin(phi) * Math.cos(theta) * d
        const py = Math.min(15.45, Math.max(7.2, cy + Math.cos(phi) * d * 0.62))
        const pz = cz + Math.sin(phi) * Math.sin(theta) * d
        // Sunset-backlit upper/west/north edges glow warm olive-gold; deep shaded undersides stay emerald.
        const sunSide = (-px * 0.62 + py * 0.2 + -pz * 0.76) * 0.08 + (py - 10) * 0.06
        const idx = sunSide > 0.25 ? (rand() > 0.45 ? 4 : 3) : sunSide < -0.1 ? (rand() > 0.5 ? 5 : 0) : Math.floor(rand() * 4)
        const sc = 1.65 + rand() * 1.45
        clusters.push({
          x: px,
          y: py,
          z: pz,
          sx: sc,
          sy: sc * (0.78 + rand() * 0.32),
          sz: sc,
          rx: (rand() - 0.5) * 0.5,
          ry: rand() * Math.PI * 2,
          rz: (rand() - 0.5) * 0.5,
          color: canopyShades[idx],
        })
      }
    }

    // Hanging Spanish moss curtains draping straight down beneath the thick boughs
    const curtainAnchors: [number, number, number, number][] = [
      [2.6, 8.6, 0.8, 1.8],
      [4.4, 10.2, 1.4, 2.2],
      [5.9, 11.4, 1.9, 2.2],
      [1.8, 8.5, 2.7, 1.9],
      [3.5, 9.9, 4.6, 2.2],
      [-0.7, 8.8, 2.6, 2.0],
      [-1.5, 10.2, 4.9, 2.2],
      [-2.8, 8.4, 1.9, 2.1],
      [-5.1, 10.1, 3.6, 2.4],
      [-3.1, 8.8, -1.1, 2.0],
      [-5.6, 10.5, -2.1, 2.4],
      [-2.1, 9.1, -2.7, 2.0],
      [-4.1, 11.1, -4.9, 2.3],
      [0.4, 9.8, -0.7, 2.0],
    ]
    const mossColors = ['#4f6d34', '#63803c', '#769144', '#3f5b29']
    for (const [ax, ay, az, spread] of curtainAnchors) {
      for (let m = 0; m < 11; m++) {
        const ang = rand() * Math.PI * 2
        const r = rand() * spread
        const len = 1.5 + rand() * 2.1
        curtains.push({
          x: ax + Math.cos(ang) * r,
          y: ay - len * 0.45,
          z: az + Math.sin(ang) * r,
          w: 0.48 + rand() * 0.45,
          h: len,
          ry: rand() * Math.PI,
          color: mossColors[Math.floor(rand() * mossColors.length)],
        })
      }
    }

    // 18 shattered mossy concrete slabs heaved upward by the bursting oak roots
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2 + (rand() - 0.5) * 0.28
      const r = 1.55 + rand() * 2.45
      const tilt = 0.2 + rand() * 0.34
      slabList.push({
        x: Math.cos(ang) * r,
        y: 0.08 + (1 - r / 4.2) * 0.22,
        z: Math.sin(ang) * r,
        sx: 0.85 + rand() * 0.9,
        sy: 0.14 + rand() * 0.08,
        sz: 0.75 + rand() * 0.85,
        rx: Math.sin(ang) * tilt,
        ry: -ang + (rand() - 0.5) * 0.5,
        rz: -Math.cos(ang) * tilt,
      })
    }

    // 20 velvety moss pillows wedged between root flares and broken concrete
    for (let i = 0; i < 20; i++) {
      const ang = rand() * Math.PI * 2
      const r = 1.15 + rand() * 3.1
      moundList.push({
        x: Math.cos(ang) * r,
        y: 0.12 + rand() * 0.18,
        z: Math.sin(ang) * r,
        sx: 1.0 + rand() * 1.4,
        sy: 0.25 + rand() * 0.24,
        sz: 0.9 + rand() * 1.3,
        ry: rand() * Math.PI,
      })
    }

    return { canopyClusters: clusters, mossCurtains: curtains, slabs: slabList, rootMoss: moundList }
  }, [])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    const c = new THREE.Color()
    if (canopyRef.current) {
      const m = canopyRef.current
      canopyClusters.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(it.rx, it.ry, it.rz)
        d.scale.set(it.sx, it.sy, it.sz)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
        c.set(it.color)
        m.setColorAt(i, c)
      })
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
      m.computeBoundingSphere()
    }
    if (curtainRef.current) {
      const m = curtainRef.current
      mossCurtains.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(0, it.ry, 0)
        d.scale.set(it.w, it.h, it.w)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
        c.set(it.color)
        m.setColorAt(i, c)
      })
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
      m.computeBoundingSphere()
    }
    if (slabRef.current) {
      const m = slabRef.current
      slabs.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(it.rx, it.ry, it.rz)
        d.scale.set(it.sx, it.sy, it.sz)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
      })
      m.instanceMatrix.needsUpdate = true
      m.computeBoundingSphere()
    }
    if (moundRef.current) {
      const m = moundRef.current
      rootMoss.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(0, it.ry, 0)
        d.scale.set(it.sx, it.sy, it.sz)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
      })
      m.instanceMatrix.needsUpdate = true
      m.computeBoundingSphere()
    }
  }, [canopyClusters, mossCurtains, slabs, rootMoss])

  return (
    <group position={ANCIENT_OAK_POS}>
      <mesh geometry={woodGeo} material={mats.bark} castShadow receiveShadow />
      <instancedMesh
        ref={canopyRef}
        args={[undefined, undefined, canopyClusters.length]}
        geometry={leafClusterGeo}
        material={mats.canopy}
        castShadow={false}
        receiveShadow
      />
      <instancedMesh
        ref={curtainRef}
        args={[undefined, undefined, mossCurtains.length]}
        geometry={curtainGeo}
        material={mats.curtain}
        castShadow={false}
      />
      <instancedMesh
        ref={slabRef}
        args={[undefined, undefined, slabs.length]}
        geometry={geo.softBox(0.06)}
        material={mats.slab}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={moundRef}
        args={[undefined, undefined, rootMoss.length]}
        geometry={geo.blob()}
        material={mats.moss}
        castShadow={false}
        receiveShadow
      />
    </group>
  )
})

const DUSK_GODRAY_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDirW;
  varying float vCamDist;
  varying float vPhase;

  void main() {
    vUv = uv;
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    vec3 origin = m[3].xyz;
    vPhase = fract( origin.x * 0.137 + origin.z * 0.089 );
    vec4 world = m * vec4( position, 1.0 );
    vec3 c0 = m[0].xyz;
    vec3 c1 = m[1].xyz;
    vec3 c2 = m[2].xyz;
    vNormalW = normalize(
      c0 * ( normal.x / max( dot( c0, c0 ), 1e-6 ) )
      + c1 * ( normal.y / max( dot( c1, c1 ), 1e-6 ) )
      + c2 * ( normal.z / max( dot( c2, c2 ), 1e-6 ) )
    );
    vec3 toCam = cameraPosition - world.xyz;
    vCamDist = length( toCam );
    vViewDirW = toCam / max( vCamDist, 0.001 );
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const DUSK_GODRAY_FRAG = /* glsl */ `
  uniform vec3 uColorWarm;
  uniform vec3 uColorDeep;
  uniform float uOpacity;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDirW;
  varying float vCamDist;
  varying float vPhase;

  float rayHash( vec2 p ) {
    return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
  }

  float rayNoise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix(
      mix( rayHash( i ), rayHash( i + vec2( 1.0, 0.0 ) ), f.x ),
      mix( rayHash( i + vec2( 0.0, 1.0 ) ), rayHash( i + vec2( 1.0, 1.0 ) ), f.x ),
      f.y
    );
  }

  void main() {
    float through = abs( dot( normalize( vNormalW ), normalize( vViewDirW ) ) );
    float fresnelSoft = pow( through, 1.85 );
    float ends = smoothstep( 0.0, 0.16, vUv.y ) * ( 1.0 - smoothstep( 0.44, 0.98, vUv.y ) );

    // Multi-octave organic FBM filaments & drifting dusk haze waves along the sunbeam.
    vec2 nUv = vec2( vUv.x * 7.5 + vPhase * 13.0, vUv.y * 2.8 - uTime * 0.075 );
    float n1 = rayNoise( nUv );
    float n2 = rayNoise( nUv * 2.4 + vec2( uTime * 0.05, -uTime * 0.11 ) );
    float striations = 0.52 + 0.34 * n1 + 0.24 * n2;

    float nearFade = smoothstep( 2.2, 6.2, vCamDist );
    float farFade = 1.0 - smoothstep( 38.0, 82.0, vCamDist );
    float alpha = fresnelSoft * ends * striations * nearFade * farFade * uOpacity;
    if ( alpha <= 0.0018 ) discard;

    vec3 col = mix( uColorDeep, uColorWarm, smoothstep( 0.1, 0.85, vUv.y ) * 0.72 + n1 * 0.28 );
    gl_FragColor = vec4( col, alpha );
  }
`

/**
 * 7 large translucent volumetric Fresnel+noise shader sunbeams slanting diagonally down
 * from [-0.62, 0.20, -0.76] through the giant tree branches and ruined storefront onto
 * the white Corolla flower shrine.
 */
const DuskSunsetGodRays = memo(function DuskSunsetGodRays({ inside }: { inside: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const opacityRef = useRef(0.11)
  const rayLength = 44
  const geometry = useMemo(() => new THREE.CylinderGeometry(1.45, 3.85, rayLength, 24, 1, true), [])
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: DUSK_GODRAY_VERT,
        fragmentShader: DUSK_GODRAY_FRAG,
        uniforms: {
          uColorWarm: { value: new THREE.Color('#ffbe6e') },
          uColorDeep: { value: new THREE.Color('#ff8442') },
          uOpacity: { value: 0.11 },
          uTime: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: false,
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

  const beams = useMemo(
    () => [
      // 1-2: Hero shafts bathing the sunken white Corolla flower shrine
      { anchor: [CAR_POS[0] - 0.55, 0.05, CAR_POS[2] - 0.35] as const, scale: 0.96 },
      { anchor: [CAR_POS[0] + 1.35, 0.1, CAR_POS[2] + 1.6] as const, scale: 1.08 },
      // 3-4: Shafts cutting under & through the giant oak's mossy boughs toward spawn
      { anchor: [-1.8, 0.1, -1.8] as const, scale: 1.15 },
      { anchor: [2.9, 0.1, 1.4] as const, scale: 1.24 },
      // 5: High canopy shaft slicing past the relocated ancient oak crown (-13.8, -11.2)
      { anchor: [-4.6, 2.2, 0.2] as const, scale: 1.34 },
      // 6-7: Shafts pouring between the wing trees & storefront onto concrete slabs
      { anchor: [-6.4, 0.25, -14.2] as const, scale: 1.18 },
      { anchor: [8.8, 0.2, -12.2] as const, scale: 1.16 },
    ],
    [],
  )

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const up = new THREE.Vector3(0, 1, 0)
    const rayDir = new THREE.Vector3(-0.62, 0.2, -0.76).normalize()
    const quat = new THREE.Quaternion().setFromUnitVectors(up, rayDir)
    const dummy = new THREE.Object3D()
    beams.forEach((b, i) => {
      const centerOffset = rayLength * 0.45
      dummy.position.set(
        b.anchor[0] + rayDir.x * centerOffset,
        b.anchor[1] + rayDir.y * centerOffset,
        b.anchor[2] + rayDir.z * centerOffset,
      )
      dummy.quaternion.copy(quat)
      dummy.scale.set(b.scale, 1, b.scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [beams])

  useFrame((state, rawDt) => {
    if (useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    material.uniforms.uTime.value = state.clock.elapsedTime
    opacityRef.current = damp(opacityRef.current, inside ? 0.024 : 0.115, 2.8, dt)
    material.uniforms.uOpacity.value = opacityRef.current
  })

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, beams.length]}
      geometry={geometry}
      material={material}
      castShadow={false}
      frustumCulled={false}
      renderOrder={8}
    />
  )
})

/**
 * Recognizable weathered *JEWEL* Grocery Store building (`STORE_HEIGHT = 6.8`, `width = 46`):
 * standing precast concrete & weathered brick masonry (#787a75 / #645952), intact cornice & fascia,
 * projecting portico canopy on concrete columns, wide mullioned display windows with dim aisle
 * shelves inside, central sliding glass vestibule with cart rails & red bollards, clinging English ivy
 * mats (~40-45% coverage), and weathered concrete curb blocks with exposed rusted rebar + river gravel.
 */
const AbandonedJewelRuin100Yr = memo(function AbandonedJewelRuin100Yr() {
  const leafAtlas = useMemo(() => getBotanicalLeafAtlas(), [])
  const masonryTex = useMemo(() => makeGroceryMasonryTextures(), [])
  const pebbleTex = useMemo(() => makeRiverPebbleTextures(), [])
  const ivyRef = useRef<THREE.InstancedMesh>(null)

  useColliders(
    () => [
      { kind: 'box', x: LOT_X, z: STORE_Z, hw: 23, hd: STORE_DEPTH / 2, rot: 0 },
      ...FOREGROUND_GRAVEL_BEDS.map((b) => ({
        kind: 'box' as const,
        x: b.x,
        z: b.z,
        hw: 1.45,
        hd: 0.42,
        rot: b.rot,
      })),
    ],
    [],
  )

  const mats = useMemo(() => {
    const precast = new THREE.MeshStandardMaterial({
      map: masonryTex.precastMap,
      color: new THREE.Color('#9fa19c'),
      roughness: 0.88,
      metalness: 0.04,
    })
    const brick = new THREE.MeshStandardMaterial({
      map: masonryTex.brickMap,
      color: new THREE.Color('#8e7f76'),
      roughness: 0.9,
      metalness: 0.03,
    })
    const gravel = new THREE.MeshStandardMaterial({
      map: pebbleTex.map,
      bumpMap: pebbleTex.bumpMap,
      bumpScale: 0.04,
      color: new THREE.Color('#d2d3d6'),
      roughness: 0.9,
    })
    const ivyMat = new THREE.MeshStandardMaterial({
      map: leafAtlas.map,
      normalMap: leafAtlas.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      color: new THREE.Color('#ffffff'),
      emissive: new THREE.Color('#19240b'),
      emissiveIntensity: 0.14,
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      roughness: 0.68,
      metalness: 0.02,
    })
    attachFoliageWindSway(ivyMat, 0.075, true, 'jewel-store-ivy-v2')

    return {
      precast,
      brick,
      gravel,
      ivyMat,
      cornice: storybook({ color: '#8a8c87', roughness: 0.88, rim: 0.18 }),
      aluminum: storybook({ color: '#8c9298', roughness: 0.44, metalness: 0.68, rim: 0.32 }),
      darkBacking: storybook({ color: '#111618', roughness: 0.92, rim: 0.04 }),
      shelfGondola: storybook({ color: '#272c2e', roughness: 0.84, metalness: 0.18, rim: 0.1 }),
      displayGlass: storybook({
        color: '#17252b',
        roughness: 0.16,
        metalness: 0.32,
        rim: 0.34,
        rimColor: '#f6a86e',
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      }),
      curbBlock: storybook({ color: '#87898d', roughness: 0.92, rim: 0.14 }),
      rebarRust: storybook({ color: '#5b301f', roughness: 0.86, metalness: 0.45, rim: 0.18 }),
      wheelStop: storybook({ color: '#7b7f82', roughness: 0.92, rim: 0.12 }),
      ivyPatch: storybook({ color: '#2c4f20', roughness: 0.94, rim: 0.16, rimColor: '#8ba454' }),
    }
  }, [leafAtlas, masonryTex, pebbleTex])

  const frontWallZ = STORE_Z + STORE_DEPTH / 2
  const bayStopXs = useMemo(() => [-10.3, -6.9, 3.3, 6.7, 10.1], [])

  // Surface-clinging English ivy mats climbing pilasters, columns, canopy fascia & wing walls (~40-45% coverage)
  // while keeping windows, aisle shelves, vestibule doors & JEWEL sign cleanly readable between vines.
  const ivyPlacements = useMemo(() => {
    const rand = mulberry32(8191)
    const out: { x: number; y: number; z: number; rx: number; ry: number; rz: number; sx: number; sy: number; color: string }[] = []
    const shades = ['#25481d', '#335d25', '#426e2a', '#517b30', '#1d3915']
    const pick = () => shades[Math.floor(rand() * shades.length)]

    // 1. Vertical climbing ivy mats clinging to facade masonry pilasters & wing piers (leaving display glass open)
    const pilasterXs = [-21.6, -16.4, -10.8, -4.7, 4.7, 10.8, 16.4, 21.6]
    for (const px of pilasterXs) {
      const hCap = px === -4.7 || px === 4.7 ? 4.3 : 6.6
      for (let i = 0; i < 44; i++) {
        out.push({
          x: px + (rand() - 0.5) * 1.45,
          y: 0.28 + Math.pow(rand(), 0.72) * hCap,
          z: frontWallZ + 0.19 + rand() * 0.12,
          rx: (rand() - 0.5) * 0.3,
          ry: (rand() - 0.5) * 0.8,
          rz: (rand() - 0.5) * 0.5,
          sx: 0.65 + rand() * 0.72,
          sy: 0.75 + rand() * 0.85,
          color: pick(),
        })
      }
    }

    // 2. Clinging English ivy runners up outer precast walls & parapet cornice corners (outer wings |x| > 6)
    for (let i = 0; i < 340; i++) {
      const side = i % 2 === 0 ? -1 : 1
      const x = side * (6.2 + rand() * 16.4)
      const upperBand = rand() > 0.38
      const y = upperBand ? 4.2 + rand() * 2.55 : 0.2 + rand() * 1.35
      out.push({
        x,
        y,
        z: frontWallZ + 0.08 + rand() * 0.12,
        rx: (rand() - 0.5) * 0.35,
        ry: (rand() - 0.5) * 0.9,
        rz: (rand() - 0.5) * 0.6,
        sx: 0.75 + rand() * 0.85,
        sy: 0.7 + rand() * 0.95,
        color: pick(),
      })
    }

    // 3. Portico columns & upper canopy rim climbing vines
    const colXs = [-11.8, -7.2, -3.5, 3.5, 7.2, 11.8]
    for (const cx of colXs) {
      for (let k = 0; k < 18; k++) {
        out.push({
          x: cx + (rand() - 0.5) * 0.45,
          y: 0.25 + (k / 17) * 3.85,
          z: frontWallZ + 2.7 + (rand() - 0.5) * 0.42,
          rx: (rand() - 0.5) * 0.4,
          ry: rand() * Math.PI * 2,
          rz: (rand() - 0.5) * 0.4,
          sx: 0.42 + rand() * 0.38,
          sy: 0.55 + rand() * 0.5,
          color: pick(),
        })
      }
    }
    for (let i = 0; i < 140; i++) {
      const x = -12.4 + rand() * 24.8
      out.push({
        x,
        y: 3.65 + rand() * 0.68,
        z: frontWallZ + 2.78 + rand() * 0.14,
        rx: (rand() - 0.5) * 0.4,
        ry: (rand() - 0.5) * 0.8,
        rz: (rand() - 0.5) * 0.5,
        sx: 0.65 + rand() * 0.65,
        sy: 0.58 + rand() * 0.75,
        color: pick(),
      })
    }

    // 4. Side walls & rebar curb block English ivy draping one corner like Photo 2
    for (let i = 0; i < 120; i++) {
      const side = i % 2 === 0 ? -1 : 1
      out.push({
        x: side * (23.06 + rand() * 0.16),
        y: 0.3 + rand() * 6.2,
        z: STORE_Z - STORE_DEPTH * 0.46 + rand() * (STORE_DEPTH * 0.94),
        rx: (rand() - 0.5) * 0.4,
        ry: side * (Math.PI / 2) + (rand() - 0.5) * 0.6,
        rz: (rand() - 0.5) * 0.5,
        sx: 0.85 + rand() * 0.95,
        sy: 0.9 + rand() * 1.0,
        color: pick(),
      })
    }
    const curbCorners = [-14.2, -7.8, 7.6, 14.2]
    for (const cx of curbCorners) {
      for (let k = 0; k < 14; k++) {
        out.push({
          x: cx - 0.5 + rand() * 1.35,
          y: 0.2 + rand() * 0.38,
          z: -21.95 + (rand() - 0.5) * 0.55,
          rx: 0.35 + (rand() - 0.5) * 0.4,
          ry: (rand() - 0.5) * 1.2,
          rz: (rand() - 0.5) * 0.6,
          sx: 0.55 + rand() * 0.45,
          sy: 0.48 + rand() * 0.42,
          color: pick(),
        })
      }
    }
    for (const bed of FOREGROUND_GRAVEL_BEDS) {
      for (let k = 0; k < 16; k++) {
        out.push({
          x: bed.x - 1.15 + rand() * 1.25,
          y: 0.2 + rand() * 0.34,
          z: bed.z + (rand() - 0.5) * 0.6,
          rx: 0.35 + (rand() - 0.5) * 0.35,
          ry: (rand() - 0.5) * 1.4,
          rz: (rand() - 0.5) * 0.55,
          sx: 0.52 + rand() * 0.42,
          sy: 0.45 + rand() * 0.38,
          color: pick(),
        })
      }
    }
    return out
  }, [frontWallZ])

  // Flanking wing & rear trees ONLY (|x| >= 19.5 and behind store) so ZERO trees block the JEWEL silhouette.
  const wingTrees = useMemo(() => {
    const rand = mulberry32(9341)
    const out: TreeSpec[] = []
    const spots: [number, number, number][] = [
      [-23.5, -24.5, 1.26],
      [-21.2, -21.4, 1.08],
      [-20.2, -18.2, 0.96],
      [-24.2, -28.6, 1.32],
      [-19.8, -26.2, 1.15],
      [20.2, -18.4, 0.98],
      [21.4, -21.5, 1.1],
      [23.6, -24.8, 1.28],
      [19.9, -26.4, 1.16],
      [24.4, -29.0, 1.34],
    ]
    for (let i = 0; i < spots.length; i++) {
      const [x, z, sc] = spots[i]
      out.push({
        x,
        z,
        y: lotHeight(x, z),
        scale: sc + rand() * 0.14,
        rotation: rand() * Math.PI * 2,
        style: i % 3 === 0 ? 'pine' : 'round',
      })
    }
    return out
  }, [])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    const col = new THREE.Color()
    if (ivyRef.current) {
      const m = ivyRef.current
      ivyPlacements.forEach((p, i) => {
        d.position.set(p.x, p.y, p.z)
        d.rotation.set(p.rx, p.ry, p.rz)
        d.scale.set(p.sx, p.sy, 1)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
        col.set(p.color)
        m.setColorAt(i, col)
      })
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
      m.computeBoundingSphere()
    }
  }, [ivyPlacements])

  useLayoutEffect(
    () => () => {
      masonryTex.precastMap.dispose()
      masonryTex.brickMap.dispose()
      pebbleTex.map.dispose()
      pebbleTex.bumpMap.dispose()
      mats.precast.dispose()
      mats.brick.dispose()
      mats.gravel.dispose()
      mats.ivyMat.dispose()
    },
    [masonryTex, pebbleTex, mats],
  )

  return (
    <group>
      {/* Standing grocery building shell: precast concrete panels & upper sign fascia + brick wainscot */}
      <mesh
        geometry={geo.box()}
        material={mats.precast}
        position={[0, STORE_HEIGHT / 2, STORE_Z]}
        scale={[46, STORE_HEIGHT, STORE_DEPTH]}
        castShadow
        receiveShadow
      />
      {/* Intact horizontal upper grocery cornice & coping cap */}
      <mesh
        geometry={geo.softBox(0.04)}
        material={mats.cornice}
        position={[0, STORE_HEIGHT + 0.14, STORE_Z + 0.08]}
        scale={[46.4, 0.34, STORE_DEPTH + 0.3]}
        castShadow
        receiveShadow
      />
      {/* Lower weathered grocery brick wainscot across left & right display wings */}
      {[-13.8, 13.8].map((wx) => (
        <mesh
          key={`wainscot-${wx}`}
          geometry={geo.box()}
          material={mats.brick}
          position={[wx, 0.56, frontWallZ + 0.06]}
          scale={[17.8, 1.12, 0.16]}
          receiveShadow
        />
      ))}

      {/* Vertical precast pilasters dividing display bays & entrance */}
      {[-22.3, -16.4, -10.8, -4.6, 4.6, 10.8, 16.4, 22.3].map((x) => (
        <mesh
          key={`pil-${x}`}
          geometry={geo.softBox(0.04)}
          material={mats.precast}
          position={[x, STORE_HEIGHT * 0.5, frontWallZ + 0.11]}
          scale={[0.78, STORE_HEIGHT, 0.28]}
          castShadow
          receiveShadow
        />
      ))}

      {/* Wide plate-glass supermarket display windows with aluminum mullions & dim aisle shelf silhouettes */}
      {[-19.3, -13.6, -7.7, 7.7, 13.6, 19.3].map((bx, i) => (
        <group key={`display-${i}`} position={[bx, 0, frontWallZ + 0.04]}>
          <mesh geometry={geo.box()} material={mats.darkBacking} position={[0, 2.35, -0.02]} scale={[4.95, 2.55, 0.08]} />
          {/* Dim aisle gondola shelf silhouettes visible inside behind the glass */}
          {[-1.35, 0, 1.35].map((sx, si) => (
            <mesh
              key={`aisle-${si}`}
              geometry={geo.box()}
              material={mats.shelfGondola}
              position={[sx, 1.75 + (si % 2) * 0.12, 0.01]}
              scale={[0.92, 1.35, 0.04]}
            />
          ))}
          <mesh geometry={geo.box()} material={mats.displayGlass} position={[0, 2.35, 0.05]} scale={[4.85, 2.45, 0.03]} />
          {/* Aluminum perimeter frame, transom & vertical mullions */}
          <mesh geometry={geo.box()} material={mats.aluminum} position={[0, 3.6, 0.07]} scale={[5.02, 0.1, 0.08]} />
          <mesh geometry={geo.box()} material={mats.aluminum} position={[0, 1.12, 0.07]} scale={[5.02, 0.1, 0.08]} />
          <mesh geometry={geo.box()} material={mats.aluminum} position={[0, 2.82, 0.07]} scale={[4.9, 0.07, 0.07]} />
          {[-2.42, -0.82, 0.82, 2.42].map((mx) => (
            <mesh key={`mul-${mx}`} geometry={geo.box()} material={mats.aluminum} position={[mx, 2.35, 0.07]} scale={[0.08, 2.5, 0.08]} />
          ))}
        </group>
      ))}

      {/* Central sliding glass entrance vestibule with aluminum frames & interior cart rails */}
      <group position={[0, 0, frontWallZ]}>
        <mesh geometry={geo.box()} material={mats.darkBacking} position={[0, 1.85, -0.85]} scale={[8.4, 3.7, 1.7]} />
        {/* Outer sliding glass door leaves + sidelights */}
        {[-2.7, -0.9, 0.9, 2.7].map((dx, di) => (
          <group key={`door-${di}`} position={[dx, 1.5, 0.06]}>
            <mesh geometry={geo.box()} material={mats.displayGlass} scale={[1.66, 2.85, 0.04]} />
            <mesh geometry={geo.box()} material={mats.aluminum} position={[0, 1.44, 0.01]} scale={[1.76, 0.1, 0.08]} />
            <mesh geometry={geo.box()} material={mats.aluminum} position={[-0.84, 0, 0.01]} scale={[0.08, 2.9, 0.08]} />
            <mesh geometry={geo.box()} material={mats.aluminum} position={[0.84, 0, 0.01]} scale={[0.08, 2.9, 0.08]} />
          </group>
        ))}
        {/* Interior vestibule cart guard rails */}
        {[-2.5, 2.5].map((rx) => (
          <mesh key={`rail-${rx}`} geometry={geo.cylinder(8)} material={mats.aluminum} position={[rx, 0.78, 0.65]} rotation={[Math.PI / 2, 0, 0]} scale={[0.04, 1.45, 0.04]} />
        ))}
      </group>

      {/* Projecting grocery portico canopy on 6 pale-grey concrete columns */}
      <group position={[0, 0, frontWallZ]}>
        <mesh geometry={geo.softBox(0.03)} material={mats.cornice} position={[0, 4.02, 1.42]} scale={[25.6, 0.34, 2.95]} castShadow receiveShadow />
        <mesh geometry={geo.box()} material={mats.aluminum} position={[0, 4.18, 2.88]} scale={[25.7, 0.08, 0.08]} />
        {[-11.8, -7.2, -3.5, 3.5, 7.2, 11.8].map((cx) => (
          <group key={`pcol-${cx}`} position={[cx, 0, 2.68]}>
            <mesh geometry={geo.softBox(0.02)} material={mats.curbBlock} position={[0, 0.18, 0]} scale={[0.56, 0.36, 0.56]} castShadow receiveShadow />
            <mesh geometry={geo.softBox(0.02)} material={mats.precast} position={[0, 1.98, 0]} scale={[0.38, 3.7, 0.38]} castShadow receiveShadow />
          </group>
        ))}
      </group>

      {/* Pale river-pebble gravel border (#b5b6b9) + weathered concrete curb blocks with bent rusted rebar hooks (Photo 2) */}
      <mesh geometry={geo.box()} material={mats.gravel} position={[0, 0.024, -21.25]} scale={[44.5, 0.034, 1.9]} receiveShadow />
      {[
        { x: -13.4, rot: 0.02, rebarSide: 1 },
        { x: -7.1, rot: -0.015, rebarSide: 1 },
        { x: 7.1, rot: 0.018, rebarSide: -1 },
        { x: 13.4, rot: -0.02, rebarSide: -1 },
      ].map((blk, bi) => (
        <group key={`rblk-${bi}`} position={[blk.x, 0.22, -21.98]} rotation={[0, blk.rot, 0]}>
          <mesh geometry={geo.softBox(0.05)} material={mats.curbBlock} scale={[3.4, 0.44, 0.62]} castShadow receiveShadow />
          {[-0.08, 0.08].map((rz, ri) => (
            <group key={`hook-${ri}`} position={[blk.rebarSide * 1.72, 0.06 - ri * 0.06, rz]}>
              <mesh geometry={geo.cylinder(6)} material={mats.rebarRust} rotation={[0, 0, Math.PI / 2]} scale={[0.022, 0.34, 0.022]} />
              <mesh geometry={geo.cylinder(6)} material={mats.rebarRust} position={[blk.rebarSide * 0.16, -0.05, 0.05]} rotation={[0.4, 0.25, blk.rebarSide * 0.72]} scale={[0.02, 0.18, 0.02]} />
            </group>
          ))}
        </group>
      ))}
      {/* Two central-lot Photo-2 foreground clusters: river-pebble gravel + rebar concrete curb block */}
      {FOREGROUND_GRAVEL_BEDS.map((bed, fi) => {
        const rebarDir = bed.x < 0 ? 1 : -1
        return (
          <group key={`fg-curb-${fi}`} position={[bed.x, 0, bed.z]} rotation={[0, bed.rot, 0]}>
            <mesh geometry={geo.box()} material={mats.gravel} position={[0, 0.032, 0.14]} scale={[3.8, 0.036, 1.95]} receiveShadow />
            <mesh geometry={geo.softBox(0.05)} material={mats.curbBlock} position={[0, 0.21, -0.22]} scale={[2.75, 0.4, 0.56]} castShadow receiveShadow />
            {[-0.07, 0.07].map((rz, ri) => (
              <group key={`fghook-${ri}`} position={[rebarDir * 1.4, 0.27 - ri * 0.05, -0.22 + rz]}>
                <mesh geometry={geo.cylinder(6)} material={mats.rebarRust} rotation={[0, 0, Math.PI / 2]} scale={[0.022, 0.32, 0.022]} />
                <mesh geometry={geo.cylinder(6)} material={mats.rebarRust} position={[rebarDir * 0.15, -0.05, 0.04]} rotation={[0.4, 0.25, rebarDir * 0.72]} scale={[0.02, 0.16, 0.02]} />
              </group>
            ))}
          </group>
        )
      })}

      {/* Concrete parking wheel stops */}
      {bayStopXs.map((wx, idx) => (
        <mesh
          key={`wstop-${wx}`}
          geometry={geo.softBox(0.03)}
          material={mats.wheelStop}
          position={[wx, 0.075, CAR_POS[2] - 2.9]}
          rotation={[0, (idx - 2) * 0.02, 0]}
          scale={[1.85, 0.15, 0.22]}
          receiveShadow
        />
      ))}

      {/* Climbing English ivy mats clinging onto facade masonry, columns, canopy & curb corners */}
      <instancedMesh
        ref={ivyRef}
        args={[undefined, undefined, ivyPlacements.length]}
        geometry={geo.plane()}
        material={mats.ivyMat}
        castShadow={false}
        receiveShadow
      />

      {/* Trees flanking ONLY outer building wings (|x| >= 19.5) so JEWEL storefront reads unmistakably */}
      <TreeField
        trees={wingTrees}
        palette={palette}
        style="round"
        trunkColor="#362c22"
        canopyA="#2e5624"
        canopyB="#1e3c18"
        canopyPalette={['#2e5624', '#3d692a', '#4f762f', '#22421b']}
        collide
        collideRadius={0.48}
        castShadow={false}
        sway={0.075}
      />
    </group>
  )
})

/** Weathered broken concrete edge chunks & joint weeds along slab cracks. */
const CrackedConcreteFissures = memo(function CrackedConcreteFissures() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const mat = useMemo(
    () => storybook({ color: '#74787d', roughness: 0.92, rim: 0.12 }),
    [],
  )

  const chunks = useMemo(() => {
    const rand = mulberry32(4419)
    const out: { x: number; z: number; w: number; d: number; rx: number; ry: number; rz: number }[] = []
    for (let i = 0; i < 42; i++) {
      const x = -20.5 + rand() * 41
      const z = -22 + rand() * 30
      if (insideCarBody(x, z, 1.2, 1.2)) continue
      if (Math.hypot(x - SPAWN_POS[0], z - SPAWN_POS[2]) < 1.8) continue
      if (nearRainBasin(x, z, 0.75)) continue
      const seam = slabSeamInfo(x, z)
      if (!seam.atCorner && z > -21.2) continue
      out.push({
        x,
        z,
        w: 0.28 + rand() * 0.42,
        d: 0.22 + rand() * 0.34,
        rx: (rand() - 0.5) * 0.18,
        ry: rand() * Math.PI,
        rz: (rand() - 0.5) * 0.18,
      })
    }
    return out
  }, [])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    if (ref.current) {
      const m = ref.current
      chunks.forEach((s, i) => {
        d.position.set(s.x, 0.025, s.z)
        d.rotation.set(s.rx, s.ry, s.rz)
        d.scale.set(s.w, 0.036, s.d)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
      })
      m.instanceMatrix.needsUpdate = true
      m.computeBoundingSphere()
    }
  }, [chunks])

  if (chunks.length === 0) return null
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, chunks.length]}
      geometry={geo.softBox(0.06)}
      material={mat}
      castShadow={false}
      receiveShadow
    />
  )
})

function appendColoredGeometry(parts: THREE.BufferGeometry[], geom: THREE.BufferGeometry, hex: string) {
  const nonIdx = geom.index ? geom.toNonIndexed() : geom
  if (geom.index) geom.dispose()
  const count = nonIdx.attributes.position.count
  const col = new THREE.Color(hex)
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = col.r
    colors[i * 3 + 1] = col.g
    colors[i * 3 + 2] = col.b
  }
  nonIdx.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  parts.push(nonIdx)
}

/** Vertex-colored fiery orange-red & yellow-tipped Gaillardia blanket flower clump + buds + foliage (Photo 1). */
function buildGaillardiaClumpGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const leafCols = ['#387024', '#46842d', '#2e5d1e']

  // Low-poly lush green basal leaf cards sprouting from concrete slab seam
  for (let l = 0; l < 5; l++) {
    const ang = (l / 5) * Math.PI * 2 + (l % 2) * 0.24
    const blade = new THREE.PlaneGeometry(0.058, 0.21)
    blade.rotateX(-Math.PI * 0.36)
    blade.translate(0, 0.072, 0.085)
    blade.rotateY(ang)
    appendColoredGeometry(parts, blade, leafCols[l % leafCols.length])
  }

  // 3 compact low-poly Gaillardia heads (2 open bi-color heads + 1 bronze seedhead bud)
  const heads = [
    { dx: 0.0, dz: 0.0, h: 0.36, tilt: 0.08, open: true },
    { dx: 0.075, dz: 0.045, h: 0.29, tilt: 0.22, open: true },
    { dx: -0.068, dz: 0.035, h: 0.25, tilt: 0.24, open: false },
  ]
  for (const hd of heads) {
    const stem = new THREE.CylinderGeometry(0.009, 0.012, hd.h, 3, 1, true)
    stem.translate(hd.dx * 0.5, hd.h * 0.5, hd.dz * 0.5)
    appendColoredGeometry(parts, stem, '#427928')

    if (hd.open) {
      for (let p = 0; p < 7; p++) {
        const ang = (p / 7) * Math.PI * 2
        const inner = new THREE.PlaneGeometry(0.03, 0.044)
        inner.rotateX(-Math.PI * 0.46)
        inner.translate(0, 0, 0.036)
        inner.rotateY(ang)
        inner.rotateX(hd.tilt)
        inner.translate(hd.dx, hd.h, hd.dz)
        appendColoredGeometry(parts, inner, p % 2 === 0 ? '#d9381e' : '#f27d21')

        const tip = new THREE.PlaneGeometry(0.028, 0.032)
        tip.rotateX(-Math.PI * 0.46)
        tip.translate(0, 0.002, 0.062)
        tip.rotateY(ang)
        tip.rotateX(hd.tilt)
        tip.translate(hd.dx, hd.h, hd.dz)
        appendColoredGeometry(parts, tip, '#ffc82e')
      }
      const center = new THREE.SphereGeometry(0.027, 5, 3)
      center.scale(1, 0.78, 1)
      center.translate(hd.dx, hd.h + 0.012, hd.dz)
      appendColoredGeometry(parts, center, '#6f1812')
    } else {
      const bud = new THREE.SphereGeometry(0.024, 5, 3)
      bud.translate(hd.dx, hd.h + 0.01, hd.dz)
      appendColoredGeometry(parts, bud, '#9a541a')
    }
  }

  const merged = mergeGeometries(parts, false)!
  parts.forEach((g) => g.dispose())
  merged.computeVertexNormals()
  return merged
}

/** Vertex-colored white daisy spray (#f7f8f4 petals + #f2c438 disc center + green stems/leaves). */
function buildWhiteDaisyClumpGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  for (let l = 0; l < 4; l++) {
    const ang = (l / 4) * Math.PI * 2
    const blade = new THREE.PlaneGeometry(0.048, 0.17)
    blade.rotateX(-Math.PI * 0.34)
    blade.translate(0, 0.06, 0.068)
    blade.rotateY(ang)
    appendColoredGeometry(parts, blade, '#3c7726')
  }
  const heads = [
    { dx: 0.0, dz: 0.0, h: 0.34, tilt: 0.08 },
    { dx: -0.055, dz: 0.045, h: 0.27, tilt: 0.2 },
  ]
  for (const hd of heads) {
    const stem = new THREE.CylinderGeometry(0.008, 0.011, hd.h, 3, 1, true)
    stem.translate(hd.dx * 0.5, hd.h * 0.5, hd.dz * 0.5)
    appendColoredGeometry(parts, stem, '#457e2a')
    for (let p = 0; p < 7; p++) {
      const ang = (p / 7) * Math.PI * 2
      const petal = new THREE.PlaneGeometry(0.024, 0.056)
      petal.rotateX(-Math.PI * 0.48)
      petal.translate(0, 0, 0.042)
      petal.rotateY(ang)
      petal.rotateX(hd.tilt)
      petal.translate(hd.dx, hd.h, hd.dz)
      appendColoredGeometry(parts, petal, '#f7f8f4')
    }
    const core = new THREE.SphereGeometry(0.022, 5, 3)
    core.scale(1, 0.68, 1)
    core.translate(hd.dx, hd.h + 0.008, hd.dz)
    appendColoredGeometry(parts, core, '#f2c438')
  }
  const merged = mergeGeometries(parts, false)!
  parts.forEach((g) => g.dispose())
  merged.computeVertexNormals()
  return merged
}

/** Vertex-colored tall hollyhock stalk (1.1-1.75m base height) with cupped pastel blossoms (Photo 2). */
function buildHollyhockStalkGeometry(blossomHex: string): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const stalk = new THREE.CylinderGeometry(0.016, 0.026, 1.42, 4, 1, true)
  stalk.translate(0, 0.71, 0)
  appendColoredGeometry(parts, stalk, '#45752d')

  // Broad palmate lower hollyhock leaves
  for (let l = 0; l < 4; l++) {
    const ang = l * 2.1
    const y = 0.18 + l * 0.15
    const leaf = new THREE.PlaneGeometry(0.18, 0.18)
    leaf.rotateX(-Math.PI * 0.34)
    leaf.translate(0, y, 0.1)
    leaf.rotateY(ang)
    appendColoredGeometry(parts, leaf, l % 2 === 0 ? '#2f5c20' : '#3d6e29')
  }

  // 6 cupped 5-petal pastel hollyhock flowers spiralling along the upper stem
  for (let b = 0; b < 6; b++) {
    const ang = b * 2.05
    const y = 0.76 + b * 0.118
    const offX = Math.cos(ang) * 0.068
    const offZ = Math.sin(ang) * 0.068
    for (let p = 0; p < 5; p++) {
      const pAng = (p / 5) * Math.PI * 2
      const petal = new THREE.ConeGeometry(0.04, 0.058, 3)
      petal.rotateX(Math.PI * 0.4)
      petal.translate(0, 0, 0.04)
      petal.rotateY(pAng)
      petal.rotateX(Math.PI * 0.38)
      petal.rotateY(ang)
      petal.translate(offX, y, offZ)
      appendColoredGeometry(parts, petal, blossomHex)
    }
    const throat = new THREE.SphereGeometry(0.02, 5, 3)
    throat.translate(offX * 1.15, y, offZ * 1.15)
    appendColoredGeometry(parts, throat, '#fff6e6')
  }

  const merged = mergeGeometries(parts, false)!
  parts.forEach((g) => g.dispose())
  merged.computeVertexNormals()
  return merged
}

/**
 * Dense Gaillardia blanket flowers (#d9381e, #f27d21, #ffc82e) & white daisy sprays (#f7f8f4)
 * erupting along the 2.4m concrete paving slab expansion joints, cracks & curbs (Photo 1).
 */
const GaillardiaSeamField = memo(function GaillardiaSeamField() {
  const gaillardiaRef = useRef<THREE.InstancedMesh>(null)
  const daisyRef = useRef<THREE.InstancedMesh>(null)
  const gaillardiaGeo = useMemo(() => buildGaillardiaClumpGeometry(), [])
  const daisyGeo = useMemo(() => buildWhiteDaisyClumpGeometry(), [])

  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.02,
      emissive: new THREE.Color('#241206'),
      emissiveIntensity: 0.14,
      side: THREE.DoubleSide,
    })
    attachFoliageWindSway(m, 0.12, false, 'gaillardia-seam-v1')
    return m
  }, [])

  useLayoutEffect(
    () => () => {
      gaillardiaGeo.dispose()
      daisyGeo.dispose()
      mat.dispose()
    },
    [gaillardiaGeo, daisyGeo, mat],
  )

  const { gaillardiaItems, daisyItems } = useMemo(() => {
    const rand = mulberry32(6247)
    const gList: Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number; sc: number }> = []
    const dList: Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number; sc: number }> = []

    let attempts = 0
    while (gList.length < 1700 && attempts < 14000) {
      attempts++
      const x = -21.8 + rand() * 43.6
      const z = -22.2 + rand() * 31.4
      if (!acceptConcreteSeamFlora(x, z)) continue
      const [lx, lz] = toCarLocal(x, z)
      if (Math.abs(lx) < 1.24 && Math.abs(lz) < 2.7) continue
      const seam = slabSeamInfo(x, z)
      const jitterX = seam.inSeam ? (rand() - 0.5) * 0.12 : 0
      const jitterZ = seam.inSeam ? (rand() - 0.5) * 0.12 : 0
      gList.push({
        x: x + jitterX,
        y: lotHeight(x, z) + 0.012,
        z: z + jitterZ,
        rx: (rand() - 0.5) * 0.22,
        ry: rand() * Math.PI * 2,
        rz: (rand() - 0.5) * 0.22,
        sc: 0.74 + rand() * 0.56,
      })
    }

    attempts = 0
    while (dList.length < 850 && attempts < 8000) {
      attempts++
      const x = -21.8 + rand() * 43.6
      const z = -22.2 + rand() * 31.4
      if (!acceptConcreteSeamFlora(x, z)) continue
      const [lx, lz] = toCarLocal(x, z)
      if (Math.abs(lx) < 1.24 && Math.abs(lz) < 2.7) continue
      dList.push({
        x,
        y: lotHeight(x, z) + 0.012,
        z,
        rx: (rand() - 0.5) * 0.24,
        ry: rand() * Math.PI * 2,
        rz: (rand() - 0.5) * 0.24,
        sc: 0.76 + rand() * 0.52,
      })
    }

    return { gaillardiaItems: gList, daisyItems: dList }
  }, [])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    if (gaillardiaRef.current) {
      const m = gaillardiaRef.current
      gaillardiaItems.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(it.rx, it.ry, it.rz)
        d.scale.setScalar(it.sc)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
      })
      m.instanceMatrix.needsUpdate = true
      m.computeBoundingSphere()
    }
    if (daisyRef.current) {
      const m = daisyRef.current
      daisyItems.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(it.rx, it.ry, it.rz)
        d.scale.setScalar(it.sc)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
      })
      m.instanceMatrix.needsUpdate = true
      m.computeBoundingSphere()
    }
  }, [gaillardiaItems, daisyItems])

  return (
    <group>
      <instancedMesh
        ref={gaillardiaRef}
        args={[undefined, undefined, gaillardiaItems.length]}
        geometry={gaillardiaGeo}
        material={mat}
        castShadow={false}
        receiveShadow
      />
      <instancedMesh
        ref={daisyRef}
        args={[undefined, undefined, daisyItems.length]}
        geometry={daisyGeo}
        material={mat}
        castShadow={false}
        receiveShadow
      />
    </group>
  )
})

/**
 * 180 tall pastel-pink (#f2a8c4), rose (#e483a8), and ivory (#f8f0f4) hollyhock stalks
 * (1.1-1.75m) growing beside the forecourt rebar curbs, river gravel borders & islands (Photo 2).
 */
const HollyhockStalkField = memo(function HollyhockStalkField() {
  const refs = useRef<(THREE.InstancedMesh | null)[]>([])
  const colors = useMemo(() => ['#f2a8c4', '#e483a8', '#f8f0f4'] as const, [])
  const geos = useMemo(() => colors.map((c) => buildHollyhockStalkGeometry(c)), [colors])
  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.02,
      emissive: new THREE.Color('#5a2b3e'),
      emissiveIntensity: 0.26,
      side: THREE.DoubleSide,
    })
    attachFoliageWindSway(m, 0.14, false, 'hollyhock-stalks-v1')
    return m
  }, [])

  useLayoutEffect(
    () => () => {
      geos.forEach((g) => g.dispose())
      mat.dispose()
    },
    [geos, mat],
  )

  const buckets = useMemo(() => {
    const rand = mulberry32(3817)
    const out: Array<Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number; sy: number; sxz: number }>> =
      colors.map(() => [])
    // 180 stalks split across forecourt rebar curb beds, both lot islands, and the 2 central rebar clusters
    for (let i = 0; i < 180; i++) {
      let x = 0
      let z = -21.2
      if (i < 94) {
        // Forecourt river-pebble & rebar concrete curb beds (keeping central 5.4m entrance walkway clear)
        const side = i % 2 === 0 ? -1 : 1
        x = side * (4.4 + rand() * 17.6)
        z = -22.25 + rand() * 1.45
      } else if (i < 126) {
        // West island [-15.7, -1.5]
        const ang = rand() * Math.PI * 2
        x = -15.7 + Math.cos(ang) * (1.8 + rand() * 1.15)
        z = -1.5 + Math.sin(ang) * (0.65 + rand() * 0.75)
      } else if (i < 152) {
        // East island [15.6, 1.1]
        const ang = rand() * Math.PI * 2
        x = 15.6 + Math.cos(ang) * (1.8 + rand() * 1.15)
        z = 1.1 + Math.sin(ang) * (0.65 + rand() * 0.75)
      } else {
        // Two mid-lot rebar concrete curb & river-pebble clusters ([-10.5, -4.5] and [10.5, -4.5])
        const bed = FOREGROUND_GRAVEL_BEDS[i % 2]
        x = bed.x + (rand() - 0.5) * 2.4
        z = bed.z - 0.35 + (rand() - 0.5) * 0.7
      }
      const heightMeters = 1.1 + rand() * 0.65
      out[i % colors.length].push({
        x,
        y: lotHeight(x, z) + 0.02,
        z,
        rx: (rand() - 0.5) * 0.14,
        ry: rand() * Math.PI * 2,
        rz: (rand() - 0.5) * 0.14,
        sy: heightMeters / 1.42,
        sxz: 0.92 + rand() * 0.28,
      })
    }
    return out
  }, [colors])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    buckets.forEach((items, bIdx) => {
      const m = refs.current[bIdx]
      if (!m || items.length === 0) return
      items.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(it.rx, it.ry, it.rz)
        d.scale.set(it.sxz, it.sy, it.sxz)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
      })
      m.instanceMatrix.needsUpdate = true
      m.computeBoundingSphere()
    })
  }, [buckets])

  return (
    <group>
      {colors.map((_, bIdx) =>
        buckets[bIdx].length > 0 ? (
          <instancedMesh
            key={`holly-${bIdx}`}
            ref={(node) => {
              refs.current[bIdx] = node
            }}
            args={[undefined, undefined, buckets[bIdx].length]}
            geometry={geos[bIdx]}
            material={mat}
            castShadow={false}
            receiveShadow
          />
        ) : null,
      )}
    </group>
  )
})

const FLOWER_SWAY_COLORS = ['#d9381e', '#f27d21', '#ffc82e', '#f7f8f4'] as const

function buildSacredBlossomGeometry(): THREE.BufferGeometry {
  return buildGaillardiaClumpGeometry()
}

/**
 * The sunken hero white 2019 Corolla garlanded as a sacred flower shrine with dense
 * Gaillardia & white daisy blooms erupting out of concrete seams around the car.
 */
const SacredCarFlowerShrine = memo(function SacredCarFlowerShrine({ inside }: { inside: boolean }) {
  const spotRef = useRef<THREE.SpotLight>(null)
  const targetRef = useRef<THREE.Object3D>(null)
  const carFlowerRefs = useRef<(THREE.InstancedMesh | null)[]>([])
  const roofFlowerRefs = useRef<(THREE.InstancedMesh | null)[]>([])
  const groundFlowerRefs = useRef<(THREE.InstancedMesh | null)[]>([])

  const blossomGeo = useMemo(() => buildSacredBlossomGeometry(), [])
  const daisyGeo = useMemo(() => buildWhiteDaisyClumpGeometry(), [])
  const earthMoundMat = useMemo(
    () => storybook({ color: '#394f27', roughness: 0.94, rim: 0.16, rimColor: '#8ba454' }),
    [],
  )
  const stoneMat = useMemo(
    () => storybook({ color: '#787c80', roughness: 0.92, rim: 0.14, flatShading: true }),
    [],
  )
  const moonBeamGeo = useMemo(() => new THREE.CylinderGeometry(1.4, 4.4, 1, 24, 1, true), [])
  const moonBeamMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `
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
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uTime;
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewDir;
          void main() {
            float ndotv = abs( dot( normalize( vNormalW ), normalize( vViewDir ) ) );
            float edge = pow( clamp( ndotv, 0.0, 1.0 ), 2.2 );
            float vert = smoothstep( 0.0, 0.22, vUv.y ) * ( 1.0 - smoothstep( 0.44, 1.0, vUv.y ) );
            float leafDapple = 0.68 + 0.22 * sin( vUv.x * 18.8495 + vUv.y * 4.2 + uTime * 0.35 )
                             + 0.14 * cos( vUv.x * 31.4159 - uTime * 0.24 );
            float alpha = edge * vert * leafDapple * 0.075;
            if ( alpha <= 0.0015 ) discard;
            gl_FragColor = vec4( uColor, alpha );
          }
        `,
        uniforms: {
          uColor: { value: new THREE.Color('#ffbe68') },
          uTime: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  )

  useFrame((state) => {
    moonBeamMat.uniforms.uTime.value = state.clock.elapsedTime
  })

  const flowerMats = useMemo(
    () =>
      FLOWER_SWAY_COLORS.map(
        () =>
          new THREE.MeshStandardMaterial({
            vertexColors: true,
            emissive: new THREE.Color('#281406'),
            emissiveIntensity: 0.12,
            roughness: 0.68,
            metalness: 0.02,
            side: THREE.DoubleSide,
          }),
      ),
    [],
  )

  const { groundBuckets, carBuckets, roofBuckets, earthMounds } = useMemo(() => {
    const rand = mulberry32(9901)
    const gBuckets: Array<Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number; sc: number }>> =
      FLOWER_SWAY_COLORS.map(() => [])
    const cBuckets: Array<Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number; sc: number }>> =
      FLOWER_SWAY_COLORS.map(() => [])
    const rBuckets: Array<Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number; sc: number }>> =
      FLOWER_SWAY_COLORS.map(() => [])

    // 1. 1,850 seam & halo Gaillardia/daisy wildflowers framing the sunken white 2019 Corolla.
    let pushedGround = 0
    for (let i = 0; i < 5500 && pushedGround < 1850; i++) {
      const ang = rand() * Math.PI * 2
      const r = 1.65 + Math.pow(rand(), 1.18) * 10.2
      const lx = Math.sin(ang) * (r * 0.78)
      const lz = Math.cos(ang) * (r * 1.18)
      // Keep chassis, front splitter, boomerang lamps, and all 4 wheels unburied
      if (Math.abs(lx) < 1.24 && Math.abs(lz) < 2.7) continue
      if (lx < -0.95 && lx > -2.45 && lz > -0.55 && lz < 1.1 && rand() > 0.08) continue

      const [wx, , wz] = carPoint(lx, lz)
      if (nearRainBasin(wx, wz, 0.72) || nearForegroundGravel(wx, wz)) continue
      const seam = slabSeamInfo(wx, wz)
      // Beyond immediate 4.2m car halo, hug slab seams so concrete paving slabs show cleanly
      if (r > 4.2 && !seam.inSeam && rand() > 0.22) continue
      const distEdge = Math.max(0, r - 2.3)
      const cluster = 0.78 + 0.44 * fbm(wx * 0.65, wz * 0.65, 2)
      const sc = (0.58 + rand() * 0.56) * cluster * (1 - Math.min(0.32, distEdge * 0.032))
      gBuckets[pushedGround % FLOWER_SWAY_COLORS.length].push({
        x: wx,
        y: lotHeight(wx, wz) + 0.01,
        z: wz,
        rx: (rand() - 0.5) * 0.22,
        ry: rand() * Math.PI * 2,
        rz: (rand() - 0.5) * 0.22,
        sc,
      })
      pushedGround++
    }

    // 2. Tiny subtle flowers strictly along outer cowl corners & lower passenger sill;
    // keeping Super White hood, catamaran grille, J-lamps, roof & driver doors completely clear.
    const carZones = [
      { xMin: -0.78, xMax: 0.78, zMin: 1.14, zMax: 1.26, yBase: 0.88 + CAR_SINK_Y, rxBias: 0.12, rzBias: 0, count: 16 },
      { xMin: -0.76, xMax: 0.76, zMin: -2.18, zMax: -1.92, yBase: 0.88 + CAR_SINK_Y, rxBias: -0.15, rzBias: 0, count: 14 },
      { xMin: 0.96, xMax: 1.04, zMin: -1.45, zMax: 1.45, yBase: 0.22 + CAR_SINK_Y, rxBias: 0, rzBias: -0.3, count: 18 },
    ]

    let idx = 0
    for (const z of carZones) {
      for (let k = 0; k < z.count; k++) {
        const lx = z.xMin + rand() * (z.xMax - z.xMin)
        const lz = z.zMin + rand() * (z.zMax - z.zMin)
        if (lx < -0.74 && lz > -0.9 && lz < 1.1) continue
        if (Math.abs(z.zMin) > 1.0 && Math.abs(lx) < 0.56) continue
        const [wx, , wz] = carPoint(lx, lz)
        cBuckets[idx % FLOWER_SWAY_COLORS.length].push({
          x: wx,
          y: z.yBase + rand() * 0.014,
          z: wz,
          rx: z.rxBias + (rand() - 0.5) * 0.25,
          ry: rand() * Math.PI * 2,
          rz: z.rzBias + (rand() - 0.5) * 0.25,
          sc: 0.28 + rand() * 0.16,
        })
        idx++
      }
    }

    // 3. Low broken-slab & mossy rim framing outer perimeter around tires without hiding wheels or grille
    const mounds = [
      [-1.44, 1.45, 0.9, 0.11, 1.05],
      [1.44, 1.45, 0.9, 0.11, 1.05],
      [-1.44, -1.45, 0.9, 0.11, 1.05],
      [1.44, -1.45, 0.9, 0.11, 1.05],
      [0, 2.78, 1.6, 0.1, 0.7],
      [0, -2.78, 1.6, 0.1, 0.7],
    ].map(([lx, lz, sx, sy, sz], mi) => {
      const [wx, , wz] = carPoint(lx, lz)
      return { x: wx, z: wz, sx, sy, sz, rot: CAR_ROT + mi * 0.4 }
    })

    return { groundBuckets: gBuckets, carBuckets: cBuckets, roofBuckets: rBuckets, earthMounds: mounds }
  }, [])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    groundBuckets.forEach((items, bIdx) => {
      const mesh = groundFlowerRefs.current[bIdx]
      if (!mesh) return
      items.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(it.rx, it.ry, it.rz)
        d.scale.setScalar(it.sc)
        d.updateMatrix()
        mesh.setMatrixAt(i, d.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    })
    carBuckets.forEach((items, bIdx) => {
      const mesh = carFlowerRefs.current[bIdx]
      if (!mesh) return
      items.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(it.rx, it.ry, it.rz)
        d.scale.setScalar(it.sc)
        d.updateMatrix()
        mesh.setMatrixAt(i, d.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    })
    roofBuckets.forEach((items, bIdx) => {
      const mesh = roofFlowerRefs.current[bIdx]
      if (!mesh) return
      items.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(it.rx, it.ry, it.rz)
        d.scale.setScalar(it.sc)
        d.updateMatrix()
        mesh.setMatrixAt(i, d.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    })
    if (spotRef.current && targetRef.current) {
      spotRef.current.target = targetRef.current
      targetRef.current.updateMatrixWorld()
    }
  }, [groundBuckets, carBuckets, roofBuckets, inside])

  useLayoutEffect(
    () => () => {
      blossomGeo.dispose()
      daisyGeo.dispose()
      moonBeamGeo.dispose()
      moonBeamMat.dispose()
      flowerMats.forEach((m) => m.dispose())
    },
    [blossomGeo, daisyGeo, moonBeamGeo, moonBeamMat, flowerMats],
  )

  return (
    <group>
      {/* Warm dusk amber-gold light filtering through leaves onto the white Corolla flower shrine */}
      <object3D ref={targetRef} position={[CAR_POS[0], 0.5, CAR_POS[2]]} />
      <spotLight
        ref={spotRef}
        color="#ffbe6b"
        position={[CAR_POS[0] - 4.2, 10.8, CAR_POS[2] - 4.8]}
        angle={0.56}
        penumbra={0.9}
        intensity={inside ? 10 : 28}
        distance={28}
        decay={1.8}
        castShadow={false}
      />
      {!inside ? (
        <mesh
          geometry={moonBeamGeo}
          material={moonBeamMat}
          position={[CAR_POS[0] - 1.45, 5.1, CAR_POS[2] - 1.65]}
          rotation={[0.32, 0, -0.26]}
          scale={[1.05, 11.8, 1.05]}
          renderOrder={7}
        />
      ) : null}

      {/* Earth & buckled stone mounds framing outer perimeter around tires */}
      {earthMounds.map((m, i) => (
        <group key={`mound-${i}`} position={[m.x, 0.02, m.z]} rotation={[0, m.rot, 0]}>
          <mesh geometry={geo.softBox(0.32)} material={earthMoundMat} scale={[m.sx, m.sy, m.sz]} receiveShadow />
          <mesh geometry={geo.softBox(0.14)} material={stoneMat} position={[0.24, 0.03, -0.14]} rotation={[0.12, 0.4, -0.18]} scale={[0.36, 0.09, 0.32]} receiveShadow />
        </group>
      ))}

      {/* Instanced 3D flowers surrounding & covering the car */}
      {FLOWER_SWAY_COLORS.map((_, bIdx) => (
        <group key={`flower-batch-${bIdx}`}>
          {groundBuckets[bIdx].length > 0 ? (
            <instancedMesh
              ref={(node) => {
                groundFlowerRefs.current[bIdx] = node
              }}
              args={[undefined, undefined, groundBuckets[bIdx].length]}
              geometry={bIdx === 3 ? daisyGeo : blossomGeo}
              material={flowerMats[bIdx]}
              castShadow={false}
              receiveShadow
            />
          ) : null}
          {carBuckets[bIdx].length > 0 ? (
            <instancedMesh
              ref={(node) => {
                carFlowerRefs.current[bIdx] = node
              }}
              args={[undefined, undefined, carBuckets[bIdx].length]}
              geometry={bIdx === 3 ? daisyGeo : blossomGeo}
              material={flowerMats[bIdx]}
              castShadow={false}
              receiveShadow
            />
          ) : null}
          {!inside && roofBuckets[bIdx].length > 0 ? (
            <instancedMesh
              ref={(node) => {
                roofFlowerRefs.current[bIdx] = node
              }}
              args={[undefined, undefined, roofBuckets[bIdx].length]}
              geometry={bIdx === 3 ? daisyGeo : blossomGeo}
              material={flowerMats[bIdx]}
              castShadow={false}
              receiveShadow
            />
          ) : null}
        </group>
      ))}

      {/* Floating sacred pollen & blossom dust drifting in the moonbeam */}
      <Particles
        kind="pollen"
        count={68}
        center={[CAR_POS[0], 1.35, CAR_POS[2]]}
        size={[7.4, 2.8, 7.4]}
        color="#ffe2b0"
        opacity={0.78}
        seed={905}
      />
    </group>
  )
})

const PARKING_CART_SPECS = [
  { id: 'cart-1', x: -15.2, z: 6.4, yaw: 1.9 },
  { id: 'cart-2', x: 12.6, z: -8.4, yaw: -0.7 },
  { id: 'cart-3', x: -11.4, z: -12.2, yaw: 2.6 },
  { id: 'cart-4', x: 15.8, z: -4.2, yaw: 0.45 },
] as const

const PARKING_CONE_SPECS = [
  { id: 'cone-1', x: -18.2, z: -4.4, yaw: 0.2 },
  { id: 'cone-2', x: -17.3, z: -5.3, yaw: -0.4 },
  { id: 'cone-3', x: 17.5, z: -18.1, yaw: 0.8 },
  { id: 'cone-4', x: 16.6, z: -18.9, yaw: -0.2 },
] as const

const PARKING_CAN_SPECS = [
  { id: 'can-1', x: -8.8, z: 4.9, yaw: 0.5 },
  { id: 'can-2', x: 8.6, z: -2.4, yaw: 1.7 },
  { id: 'can-3', x: -5.6, z: -15.6, yaw: 2.1 },
  { id: 'can-4', x: 5.4, z: -18.2, yaw: -0.8 },
  { id: 'can-5', x: -13.2, z: -5.8, yaw: 1.2 },
] as const

const LOT_POLE_XS = [-33, -11, 11, 33] as const

/**
 * Heavy midnight thunderstorm physics engine for the 2030 JEWEL parking lot:
 * wind squalls, sheet lightning + distant thunder, Verlet overhead utility lines,
 * and 60 FPS rigid-body shopping carts, cones, and storm cans.
 */
const ParkingLotPhysicsAndStorm = memo(function ParkingLotPhysicsAndStorm({
  inside,
  gustRef,
  lightningRef,
}: {
  inside: boolean
  gustRef: React.MutableRefObject<{ x: number; z: number }>
  lightningRef: React.MutableRefObject<number>
}) {
  const flashLightRef = useRef<THREE.DirectionalLight>(null)
  const cartRefs = useRef<(THREE.Group | null)[]>([])
  const coneRefs = useRef<(THREE.Group | null)[]>([])
  const canRefs = useRef<(THREE.Group | null)[]>([])
  const wireMeshRef = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const upVec = useMemo(() => new THREE.Vector3(0, 1, 0), [])
  const segDir = useMemo(() => new THREE.Vector3(), [])
  const segMid = useMemo(() => new THREE.Vector3(), [])
  const segQuat = useMemo(() => new THREE.Quaternion(), [])
  const impactCooldown = useRef(0)

  const stormClock = useRef({
    nextFlash: 2.6,
    flashAge: 9,
    thunderDelay: -1,
    seq: 0,
  })

  const wireMat = useMemo(
    () => storybook({ color: '#1b2029', roughness: 0.78, metalness: 0.2, rim: 0.14 }),
    [],
  )
  const propMats = useMemo(
    () => ({
      cone: storybook({ color: '#c45224', roughness: 0.65, metalness: 0.06, rim: 0.24 }),
      stripe: storybook({ color: '#9ba68a', roughness: 0.72, rim: 0.16 }),
      coneBase: storybook({ color: '#222b1e', roughness: 0.94, rim: 0.1 }),
      can: storybook({ color: '#96a198', roughness: 0.44, metalness: 0.62, rim: 0.4 }),
      moss: storybook({ color: '#2e4a21', roughness: 0.96, rim: 0.2, rimColor: '#8ba454' }),
    }),
    [],
  )

  const obstacles = useMemo<RigidObstacle[]>(
    () => [
      { kind: 'box', x: CAR_POS[0], z: CAR_POS[2], hw: 1.55, hd: 2.85, rot: CAR_ROT },
      { kind: 'circle', x: ANCIENT_OAK_POS[0], z: ANCIENT_OAK_POS[2], r: 1.65 },
      { kind: 'circle', x: DOOR_POS[0], z: DOOR_POS[2], r: 1.35 },
      { kind: 'circle', x: SPAWN_POS[0], z: SPAWN_POS[2], r: 1.4 },
      { kind: 'box', x: -19.1, z: -20, hw: 1.1, hd: 2.4, rot: 0.05 },
      { kind: 'box', x: 19.2, z: -9.2, hw: 1.0, hd: 2.0, rot: -0.08 },
      { kind: 'box', x: -15.7, z: -1.5, hw: 2.35, hd: 1.0, rot: 0.04 },
      { kind: 'box', x: 15.6, z: 1.1, hw: 2.35, hd: 1.0, rot: -0.05 },
      { kind: 'box', x: 14.6, z: -14.2, hw: 2.65, hd: 1.6, rot: 0 },
    ],
    [],
  )

  const world = useMemo(
    () =>
      new RigidPropWorld(
        [
          ...PARKING_CART_SPECS.map((s) => ({ ...s, kind: 'cart' as const })),
          ...PARKING_CONE_SPECS.map((s) => ({ ...s, kind: 'cone' as const })),
          ...PARKING_CAN_SPECS.map((s) => ({ ...s, kind: 'can' as const })),
        ],
        { minX: -21.2, maxX: 21.2, minZ: -21.2, maxZ: 8.6 },
        obstacles,
      ),
    [obstacles],
  )

  const cables = useMemo(() => {
    const spans: VerletCable[] = []
    for (let i = 0; i < LOT_POLE_XS.length - 1; i++) {
      const xA = LOT_POLE_XS[i]
      const xB = LOT_POLE_XS[i + 1]
      for (const zOff of [-0.62, 0.62]) {
        spans.push(
          new VerletCable(
            [xA, 6.9, 10.6 + zOff],
            [xB, 6.9, 10.6 + zOff],
            10,
            1.022,
            0.986,
          ),
        )
      }
    }
    return spans
  }, [])

  useFrame((state, rawDt) => {
    if (useGame.getState().phase === 'paused') return
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const reduceMotion = useGame.getState().settings.reduceMotion

    // Gentle warm dusk evening breeze drifting across the overgrown lot.
    const swell = 0.5 + 0.5 * Math.sin(t * 0.38 + Math.sin(t * 0.17) * 1.1)
    const gustMag = (0.38 + swell * 0.55) * (reduceMotion ? 0.35 : 1)
    const gx = Math.cos(0.32 + Math.sin(t * 0.25) * 0.24) * gustMag
    const gz = -Math.sin(0.32 + Math.cos(t * 0.21) * 0.22) * gustMag * 0.65
    gustRef.current.x = gx
    gustRef.current.z = gz
    foliagePhysicsUniforms.uPhysGustVec.value.set(gx * 0.72, gz * 0.72)
    lightningRef.current = 0
    if (flashLightRef.current) flashLightRef.current.intensity = 0
    void stormClock.current

    // Step rigid-body shopping carts, traffic cones & cans.
    const res = world.step(dt, runtime.playerPos, gx, gz)
    impactCooldown.current = Math.max(0, impactCooldown.current - dt)
    if (!inside && res.maxImpact > 1.2 && impactCooldown.current <= 0) {
      impactCooldown.current = 0.38
      audio.cue(res.maxImpact > 2.2 ? 'lever' : 'crunch')
    }

    let ci = 0
    let koi = 0
    let cai = 0
    for (let i = 0; i < world.bodies.length; i++) {
      const b = world.bodies[i]
      if (b.kind === 'cart') {
        const node = cartRefs.current[ci++]
        if (node) {
          node.position.set(b.x, 0, b.z)
          node.rotation.set(0, b.yaw, 0)
        }
      } else if (b.kind === 'cone') {
        const node = coneRefs.current[koi++]
        if (node) {
          node.position.set(b.x, b.tipped > 0.45 ? 0.14 : 0, b.z)
          node.rotation.order = 'YXZ'
          node.rotation.set(b.tipAngle, b.tipAxis, 0)
        }
      } else {
        const node = canRefs.current[cai++]
        if (node) {
          node.position.set(b.x, 0.04, b.z)
          node.rotation.set(0, b.yaw, b.x * 11 + b.z * 11)
        }
      }
    }

    // Step Verlet overhead utility powerlines in 1 instanced draw call.
    const wireMesh = wireMeshRef.current
    if (wireMesh) {
      let inst = 0
      for (let sIdx = 0; sIdx < cables.length; sIdx++) {
        const nodes = cables[sIdx].step(dt, gx * 0.85, gz * 0.85, sIdx * 1.37)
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
          wireMesh.setMatrixAt(inst++, dummy.matrix)
        }
      }
      wireMesh.instanceMatrix.needsUpdate = true
    }
  })

  return (
    <group>
      <directionalLight
        ref={flashLightRef}
        color="#b8d4ff"
        intensity={0}
        position={[-22, 28, -26]}
        castShadow={false}
      />

      {/* Roadside utility poles along the northern highway edge */}
      {LOT_POLE_XS.map((px) => (
        <TelegraphPole key={px} position={[px, 0, 10.6]} next={null} height={7.4} />
      ))}
      <instancedMesh
        ref={wireMeshRef}
        args={[undefined, undefined, 60]}
        geometry={geo.cylinder(5)}
        material={wireMat}
        castShadow={false}
        frustumCulled={false}
      />

      {/* 4 wind- & collision-driven 2030 steel shopping carts */}
      {PARKING_CART_SPECS.map((c, idx) => (
        <group
          key={c.id}
          ref={(node) => {
            cartRefs.current[idx] = node
          }}
          position={[c.x, 0, c.z]}
          rotation={[0, c.yaw, 0]}
        >
          <ShoppingCart position={[0, 0, 0]} rotation={0} dynamic />
          <mesh
            geometry={geo.blob()}
            material={propMats.moss}
            position={[0, 0.54, 0.04]}
            scale={[0.42, 0.14, 0.52]}
          />
        </group>
      ))}

      {/* 4 reflective storm cones */}
      {PARKING_CONE_SPECS.map((cone, idx) => (
        <group
          key={cone.id}
          ref={(node) => {
            coneRefs.current[idx] = node
          }}
          position={[cone.x, 0, cone.z]}
        >
          <mesh geometry={geo.softBox(0.02)} material={propMats.coneBase} position={[0, 0.02, 0]} scale={[0.38, 0.04, 0.38]} castShadow />
          <mesh geometry={geo.cone(10)} material={propMats.cone} position={[0, 0.34, 0]} scale={[0.14, 0.64, 0.14]} castShadow />
          <mesh geometry={geo.cone(10)} material={propMats.stripe} position={[0, 0.44, 0]} scale={[0.095, 0.12, 0.095]} />
        </group>
      ))}

      {/* 5 rolling aluminum storm cans */}
      {PARKING_CAN_SPECS.map((can, idx) => (
        <group
          key={can.id}
          ref={(node) => {
            canRefs.current[idx] = node
          }}
          position={[can.x, 0.04, can.z]}
        >
          <mesh geometry={geo.cylinder(8)} material={propMats.can} rotation={[0, 0, Math.PI / 2]} scale={[0.036, 0.125, 0.036]} castShadow />
        </group>
      ))}
    </group>
  )
})

function CartCorral() {
  const position: [number, number, number] = [14.6, 0, -14.2]
  const mat = useMemo(
    () => storybook({ color: '#4c544e', roughness: 0.78, metalness: 0.34, rim: 0.32, rimColor: '#f5ae68' }),
    [],
  )
  const mossMat = useMemo(
    () => storybook({ color: '#2b441e', roughness: 0.96, rim: 0.2, rimColor: '#8ba454' }),
    [],
  )
  useColliders(
    () => [{ kind: 'box', x: position[0], z: position[2], hw: 2.5, hd: 1.45, rot: 0 }],
    [position[0], position[2]],
  )

  return (
    <group position={position}>
      {[-2.35, 2.35].map((x) => (
        <group key={x} position={[x, 0, 0]}>
          <mesh geometry={geo.cylinder(8)} material={mat} position={[0, 0.7, -1.25]} scale={[0.07, 1.4, 0.07]} castShadow />
          <mesh geometry={geo.cylinder(8)} material={mat} position={[0, 0.7, 1.25]} scale={[0.07, 1.4, 0.07]} castShadow />
          <mesh geometry={geo.box()} material={mat} position={[0, 0.76, 0]} scale={[0.08, 0.08, 2.5]} castShadow />
          <mesh geometry={geo.blob()} material={mossMat} position={[0, 0.14, 0]} scale={[0.9, 0.28, 2.6]} />
        </group>
      ))}
      <mesh geometry={geo.box()} material={mat} position={[0, 1.25, -1.25]} scale={[4.8, 0.08, 0.08]} castShadow />
      <mesh geometry={geo.softBox(0.06)} material={storybook({ color: '#2e412c', roughness: 0.9 })} position={[0, 1.55, -1.24]} scale={[1.8, 0.42, 0.05]} />
      <mesh geometry={geo.blob()} material={mossMat} position={[0, 0.12, -1.25]} scale={[4.6, 0.24, 0.9]} />
      <ShoppingCart position={[-1.1, 0, 0.25]} rotation={0.04} />
      <ShoppingCart position={[-0.25, 0, 0.16]} rotation={-0.02} />
      <ShoppingCart position={[0.62, 0, 0.08]} rotation={0.03} />
      <ShoppingCart position={[1.42, 0, -0.02]} rotation={-0.04} />
    </group>
  )
}

function StoreRoofDetails() {
  const mats = useMemo(
    () => ({
      hvac: storybook({ color: '#3b4239', roughness: 0.88, metalness: 0.2, rim: 0.18 }),
      vent: storybook({ color: '#1e251e', roughness: 0.82, metalness: 0.24, rim: 0.16 }),
      moss: storybook({ color: '#2b441f', roughness: 0.96, rim: 0.2 }),
    }),
    [],
  )

  return (
    <group position={[0, 0, STORE_Z]}>
      {[
        [-6.4, 7.05, -1.8, 3.6, 1.0, 2.4],
        [6.5, 6.75, 1.4, 3.1, 0.82, 2.2],
        [19.2, 5.9, -2.2, 2.3, 0.68, 1.8],
      ].map(([x, y, z, w, h, d], i) => (
        <group key={i} position={[x, y, z]}>
          <mesh geometry={geo.softBox(0.08)} material={mats.hvac} scale={[w, h, d]} castShadow />
          <mesh geometry={geo.blob()} material={mats.moss} position={[0.2, h * 0.45, 0]} scale={[w * 0.72, 0.28, d * 0.75]} />
          <mesh geometry={geo.cylinder(12)} material={mats.vent} position={[0, h * 0.56, 0]} scale={[0.55, 0.08, 0.55]} />
          {[-0.5, 0, 0.5].map((bar) => (
            <mesh key={bar} geometry={geo.box()} material={mats.vent} position={[bar, h * 0.57 + 0.02, 0]} scale={[0.035, 0.035, 0.9]} />
          ))}
        </group>
      ))}
    </group>
  )
}

const WitheredJewelSign = memo(function WitheredJewelSign() {
  const leafAtlas = useMemo(() => getBotanicalLeafAtlas(), [])
  const signVinesRef = useRef<THREE.InstancedMesh>(null)
  const mats = useMemo(() => {
    const vine = new THREE.MeshStandardMaterial({
      map: leafAtlas.map,
      normalMap: leafAtlas.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      color: new THREE.Color('#ffffff'),
      emissive: new THREE.Color('#19220a'),
      emissiveIntensity: 0.14,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      roughness: 0.72,
    })
    attachFoliageWindSway(vine, 0.11, true, 'jewel-sign-vines-v1')
    return {
      backing: storybook({ color: '#1a1916', roughness: 0.94, metalness: 0.14, rim: 0.12 }),
      letterChannel: storybook({ color: '#1d211d', roughness: 0.88, metalness: 0.22, rim: 0.22, rimColor: '#8ba468' }),
      rust: storybook({ color: '#3b261a', roughness: 0.86, metalness: 0.34, rim: 0.16 }),
      vine,
    }
  }, [leafAtlas])
  useLayoutEffect(() => () => mats.vine.dispose(), [mats])

  const signVines = useMemo(() => {
    const rand = mulberry32(5519)
    const shades = ['#25481d', '#335d25', '#446e2a', '#537b2f', '#1d3915']
    // 38 English ivy runners framing the top fascia, side ends & bottom rail so JEWEL reads clearly
    return Array.from({ length: 38 }, (_, i) => {
      const edgeBand = i < 18
      return {
        x: edgeBand ? (i % 2 === 0 ? -4.55 + rand() * 1.15 : 3.45 + rand() * 1.15) : -4.4 + rand() * 8.8,
        y: edgeBand ? -0.85 + rand() * 1.75 : i % 2 === 0 ? 0.85 + rand() * 0.35 : -0.95 - rand() * 0.45,
        z: 0.14 + rand() * 0.14,
        rx: (rand() - 0.5) * 0.28,
        ry: (rand() - 0.5) * 0.95,
        rz: (rand() - 0.5) * 0.55,
        sx: 0.52 + rand() * 0.48,
        sy: 0.62 + rand() * 0.72,
        color: shades[i % shades.length],
      }
    })
  }, [])

  useLayoutEffect(() => {
    const m = signVinesRef.current
    if (!m) return
    const d = new THREE.Object3D()
    const col = new THREE.Color()
    signVines.forEach((v, i) => {
      d.position.set(v.x, v.y, v.z)
      d.rotation.set(v.rx, v.ry, v.rz)
      d.scale.set(v.sx, v.sy, 1)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
      col.set(v.color)
      m.setColorAt(i, col)
    })
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    m.computeBoundingSphere()
  }, [signVines])

  const letters = PARKING_LOT.storeSign.split('')
  const letterConfigs = [
    { x: -3.3, y: 0.0, rot: -0.025, lit: true },
    { x: -1.65, y: -0.02, rot: 0.02, lit: true },
    { x: 0.0, y: -0.04, rot: -0.04, lit: true },
    { x: 1.65, y: -0.01, rot: 0.02, lit: false },
    { x: 3.3, y: -0.03, rot: 0.035, lit: true },
  ]

  return (
    <group position={[0, STORE_HEIGHT * 0.81, STORE_Z + STORE_DEPTH / 2 + 0.34]} rotation={[0.02, 0, -0.015]}>
      {/* Weathered aluminum cabinet backing & mounting bar */}
      <mesh geometry={geo.softBox(0.05)} material={mats.backing} position={[0, 0, -0.06]} scale={[9.8, 2.25, 0.2]} />
      <mesh geometry={geo.box()} material={mats.rust} position={[0, -0.92, 0.04]} scale={[9.3, 0.1, 0.1]} />
      {letters.map((ch, idx) => {
        const cfg = letterConfigs[idx] ?? { x: (idx - 2) * 1.65, y: 0, rot: 0, lit: true }
        return (
          <group key={`${ch}-${idx}`} position={[cfg.x, cfg.y, 0.09]} rotation={[0, 0, cfg.rot]}>
            <mesh geometry={geo.softBox(0.02)} material={mats.letterChannel} position={[0, 0, -0.02]} scale={[1.05, 1.28, 0.14]} />
            <GlowSign
              position={[0, 0, 0.06]}
              text={ch}
              color={cfg.lit ? '#c62332' : '#583236'}
              coreColor={cfg.lit ? '#df303f' : '#6b494c'}
              width={6.6}
              height={1.65}
              light={false}
            />
          </group>
        )
      })}
      {/* Trailing English ivy runners framing the legible JEWEL sign letters */}
      <instancedMesh
        ref={signVinesRef}
        args={[undefined, undefined, signVines.length]}
        geometry={geo.plane()}
        material={mats.vine}
        castShadow={false}
      />
      <pointLight color="#d42b38" intensity={5.5} distance={18} decay={1.8} position={[0, -0.5, 2.6]} />
    </group>
  )
})

function StoreForecourt() {
  const pebbleTex = useMemo(() => makeRiverPebbleTextures(), [])
  const mats = useMemo(
    () => ({
      concrete: storybook({ color: '#7d8084', roughness: 0.92, rim: 0.12 }),
      curb: storybook({ color: '#86898d', roughness: 0.92, rim: 0.14 }),
      gravel: new THREE.MeshStandardMaterial({
        map: pebbleTex.map,
        bumpMap: pebbleTex.bumpMap,
        bumpScale: 0.04,
        color: new THREE.Color('#cfd0d3'),
        roughness: 0.9,
      }),
      bollard: storybook({ color: '#8c2b28', roughness: 0.72, metalness: 0.18, rim: 0.24, rimColor: '#f2b888' }),
    }),
    [pebbleTex],
  )
  useLayoutEffect(
    () => () => {
      pebbleTex.map.dispose()
      pebbleTex.bumpMap.dispose()
      mats.gravel.dispose()
    },
    [pebbleTex, mats],
  )
  return (
    <group>
      <mesh geometry={geo.box()} material={mats.concrete} position={[0, 0.04, -23.65]} scale={[45, 0.08, 3.1]} receiveShadow />
      <mesh geometry={geo.box()} material={mats.gravel} position={[0, 0.015, -21.15]} scale={[45, 0.025, 1.55]} receiveShadow />
      <mesh geometry={geo.softBox(0.08)} material={mats.curb} position={[0, 0.12, -22.05]} scale={[45, 0.24, 0.44]} castShadow receiveShadow />
      {[-2.4, -1.2, 1.2, 2.4].map((x) => (
        <mesh key={x} geometry={geo.cylinder(10)} material={mats.bollard} position={[x, 0.48, -24.25]} scale={[0.14, 0.96, 0.14]} castShadow />
      ))}
    </group>
  )
}

function RoadAndHorizon() {
  const mats = useMemo(
    () => ({
      road: storybook({ color: '#1b2817', roughness: 0.94, metalness: 0.02, rim: 0.1, rimColor: '#738e4c' }),
      curb: storybook({ color: '#2b3e22', roughness: 0.94, rim: 0.16, rimColor: '#829c52' }),
      line: storybook({ color: '#3f4f32', roughness: 0.96, transparent: true, opacity: 0.24 }),
      silhouette: storybook({ color: '#162018', roughness: 0.98, rim: 0.08, rimColor: '#6d544c' }),
      windowDark: storybook({ color: '#0d1410', roughness: 0.9, rim: 0.04 }),
    }),
    [],
  )
  useColliders(() => [{ kind: 'box', x: 0, z: 9.25, hw: 24, hd: 0.25, rot: 0, noCam: true }], [])

  return (
    <group>
      <mesh geometry={geo.box()} material={mats.curb} position={[0, 0.13, 9.4]} scale={[48, 0.25, 0.52]} castShadow receiveShadow />
      <mesh geometry={geo.box()} material={mats.road} position={[0, 0.014, ROAD_Z]} scale={[116, 0.04, 10.8]} receiveShadow />
      {Array.from({ length: 18 }, (_, i) => (
        <mesh
          key={i}
          geometry={geo.box()}
          material={mats.line}
          position={[-51 + i * 6, 0.036, ROAD_Z]}
          scale={[3.0, 0.008, 0.08]}
        />
      ))}
      <mesh geometry={geo.box()} material={mats.curb} position={[0, 0.11, 20.55]} scale={[116, 0.22, 0.36]} />

      {/* Overgrown dead silhouettes beyond the highway */}
      {[
        [-30, 24.2, 16, 4.8],
        [-9, 24.8, 20, 5.8],
        [14, 24.5, 17, 5.1],
        [34, 24.1, 19, 4.5],
      ].map(([x, z, w, h], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh geometry={geo.box()} material={mats.silhouette} position={[0, h / 2, 0]} scale={[w, h, 5]} />
          {[-0.28, 0, 0.28].map((k) => (
            <mesh
              key={k}
              geometry={geo.box()}
              material={mats.windowDark}
              position={[k * w, h * 0.58, -2.52]}
              scale={[1.1, 0.18, 0.04]}
            />
          ))}
        </group>
      ))}
    </group>
  )
}

/** Heavy moss pillows & climbing vines smothering parked cars, carts, lamp bases, utility poles, clutter, and curbs. */
const OvergrownPropsMossAndVines = memo(function OvergrownPropsMossAndVines() {
  const leafAtlas = useMemo(() => getBotanicalLeafAtlas(), [])
  const mossRef = useRef<THREE.InstancedMesh>(null)
  const vineRef = useRef<THREE.InstancedMesh>(null)

  const mossMat = useMemo(
    () => storybook({ color: '#ffffff', roughness: 0.96, rim: 0.22, rimColor: '#98ad52' }),
    [],
  )
  const vineMat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({
      map: leafAtlas.map,
      normalMap: leafAtlas.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      color: new THREE.Color('#ffffff'),
      emissive: new THREE.Color('#19220a'),
      emissiveIntensity: 0.15,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      roughness: 0.72,
    })
    attachFoliageWindSway(m, 0.09, true, 'overgrown-props-vines-v1')
    return m
  }, [leafAtlas])

  useLayoutEffect(() => () => vineMat.dispose(), [vineMat])

  const { mossList, vineList } = useMemo(() => {
    const rand = mulberry32(7291)
    const mList: { x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number; color: string }[] = []
    const vList: { x: number; y: number; z: number; rx: number; ry: number; rz: number; sx: number; sy: number; color: string }[] = []
    const mossCols = ['#27411b', '#345222', '#466127', '#213618']
    const vineCols = ['#26471d', '#335a24', '#466e29', '#577d2f', '#1c3715']
    const pickM = () => mossCols[Math.floor(rand() * mossCols.length)]
    const pickV = () => vineCols[Math.floor(rand() * vineCols.length)]

    // 1. Parked cars ([-19.1, 0, -20] and [19.2, 0, -9.2]) buried in moss mounds & creeping vines
    const derelictCars: [number, number, number][] = [
      [-19.1, -20, 0.05],
      [19.2, -9.2, -0.08],
    ]
    for (const [cx, cz] of derelictCars) {
      mList.push(
        { x: cx, y: 0.88, z: cz + 1.1, sx: 1.5, sy: 0.22, sz: 1.3, ry: rand() * 3, color: pickM() },
        { x: cx, y: 1.24, z: cz - 0.1, sx: 1.35, sy: 0.22, sz: 1.65, ry: rand() * 3, color: pickM() },
        { x: cx, y: 0.85, z: cz - 1.35, sx: 1.45, sy: 0.2, sz: 1.1, ry: rand() * 3, color: pickM() },
        { x: cx - 0.9, y: 0.18, z: cz, sx: 1.1, sy: 0.34, sz: 3.4, ry: 0.05, color: pickM() },
        { x: cx + 0.9, y: 0.18, z: cz, sx: 1.1, sy: 0.34, sz: 3.4, ry: -0.05, color: pickM() },
      )
      for (let k = 0; k < 24; k++) {
        vList.push({
          x: cx + (rand() - 0.5) * 2.1,
          y: 0.35 + rand() * 1.05,
          z: cz + (rand() - 0.5) * 4.1,
          rx: (rand() - 0.5) * 0.7,
          ry: rand() * Math.PI * 2,
          rz: (rand() - 0.5) * 0.7,
          sx: 0.7 + rand() * 0.7,
          sy: 0.8 + rand() * 0.9,
          color: pickV(),
        })
      }
    }

    // 2. All 8 Streetlight pole bases + climbing spiral ivy up the poles
    const lampPosts: [number, number][] = [
      [-12.2, 1.8],
      [6.8, -7],
      [17.2, -16.4],
      [-17.8, -17.2],
      [-18.6, 12.4],
      [18.2, 18.1],
      [-9.4, 14.6],
      [9.8, 15.2],
    ]
    for (const [lx, lz] of lampPosts) {
      mList.push(
        { x: lx, y: 0.14, z: lz, sx: 1.35, sy: 0.32, sz: 1.35, ry: rand() * 3, color: pickM() },
        { x: lx + 0.35, y: 0.1, z: lz - 0.25, sx: 0.95, sy: 0.22, sz: 0.95, ry: rand() * 3, color: pickM() },
      )
      for (let h = 0; h < 12; h++) {
        const ang = h * 0.95 + rand() * 0.5
        const rOff = 0.14 + rand() * 0.14
        vList.push({
          x: lx + Math.cos(ang) * rOff,
          y: 0.35 + h * 0.36 + rand() * 0.2,
          z: lz + Math.sin(ang) * rOff,
          rx: (rand() - 0.5) * 0.5,
          ry: ang,
          rz: (rand() - 0.5) * 0.5,
          sx: 0.55 + rand() * 0.45,
          sy: 0.65 + rand() * 0.6,
          color: pickV(),
        })
      }
    }

    // 3. Roadside utility poles wrapped in base moss & climbing vines
    for (const px of LOT_POLE_XS) {
      mList.push({ x: px, y: 0.16, z: 10.6, sx: 1.5, sy: 0.36, sz: 1.5, ry: rand() * 3, color: pickM() })
      for (let h = 0; h < 10; h++) {
        const ang = h * 1.1 + rand() * 0.4
        vList.push({
          x: px + Math.cos(ang) * 0.22,
          y: 0.4 + h * 0.42,
          z: 10.6 + Math.sin(ang) * 0.22,
          rx: (rand() - 0.5) * 0.4,
          ry: ang,
          rz: (rand() - 0.5) * 0.4,
          sx: 0.65 + rand() * 0.5,
          sy: 0.75 + rand() * 0.6,
          color: pickV(),
        })
      }
    }

    // 4. Isolated English ivy tendrils along concrete curbs (leaving pale rebar blocks visible)
    for (let x = -20.5; x <= 20.5; x += 3.3) {
      mList.push(
        { x: x + (rand() - 0.5) * 0.4, y: 0.09, z: 9.38, sx: 0.95 + rand() * 0.6, sy: 0.16 + rand() * 0.08, sz: 0.65 + rand() * 0.35, ry: rand() * 3, color: pickM() },
      )
      if (rand() > 0.45) {
        vList.push({
          x,
          y: 0.24,
          z: -21.84,
          rx: 0.42,
          ry: (rand() - 0.5) * 0.6,
          rz: (rand() - 0.5) * 0.4,
          sx: 0.52 + rand() * 0.35,
          sy: 0.45 + rand() * 0.35,
          color: pickV(),
        })
      }
    }

    // 5. Cart corral & Clutter stacks wrapped in moss mounds & creeping vines
    const clutterSpots: [number, number][] = [
      [-19.2, -9.6],
      [19.4, -6.2],
      [-4.4, STORE_Z + 8.6],
      [6.8, STORE_Z + 8.2],
      [14.6, -14.2],
    ]
    for (const [cx, cz] of clutterSpots) {
      mList.push(
        { x: cx, y: 0.18, z: cz, sx: 1.9, sy: 0.34, sz: 1.7, ry: rand() * 3, color: pickM() },
        { x: cx + 0.4, y: 0.62, z: cz - 0.2, sx: 0.85, sy: 0.22, sz: 0.85, ry: rand() * 3, color: pickM() },
      )
      for (let k = 0; k < 10; k++) {
        vList.push({
          x: cx + (rand() - 0.5) * 1.6,
          y: 0.35 + rand() * 0.9,
          z: cz + (rand() - 0.5) * 1.5,
          rx: (rand() - 0.5) * 0.6,
          ry: rand() * Math.PI * 2,
          rz: (rand() - 0.5) * 0.6,
          sx: 0.65 + rand() * 0.55,
          sy: 0.75 + rand() * 0.7,
          color: pickV(),
        })
      }
    }

    return { mossList: mList, vineList: vList }
  }, [])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    const col = new THREE.Color()
    if (mossRef.current) {
      const m = mossRef.current
      mossList.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(0, it.ry, 0)
        d.scale.set(it.sx, it.sy, it.sz)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
        col.set(it.color)
        m.setColorAt(i, col)
      })
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
      m.computeBoundingSphere()
    }
    if (vineRef.current) {
      const v = vineRef.current
      vineList.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(it.rx, it.ry, it.rz)
        d.scale.set(it.sx, it.sy, 1)
        d.updateMatrix()
        v.setMatrixAt(i, d.matrix)
        col.set(it.color)
        v.setColorAt(i, col)
      })
      v.instanceMatrix.needsUpdate = true
      if (v.instanceColor) v.instanceColor.needsUpdate = true
      v.computeBoundingSphere()
    }
  }, [mossList, vineList])

  return (
    <group>
      <instancedMesh
        ref={mossRef}
        args={[undefined, undefined, mossList.length]}
        geometry={geo.blob()}
        material={mossMat}
        castShadow={false}
        receiveShadow
      />
      <instancedMesh
        ref={vineRef}
        args={[undefined, undefined, vineList.length]}
        geometry={geo.plane()}
        material={vineMat}
        castShadow={false}
      />
    </group>
  )
})

/** Derelict moss-swallowed vehicles left under the overgrown lot. */
function ParkedVehicle({
  position,
  rotation = 0,
  color,
  size = 'sedan',
}: {
  position: [number, number, number]
  rotation?: number
  color: string
  size?: 'compact' | 'sedan'
}) {
  const dims = size === 'compact'
    ? { width: 1.68, length: 3.55, height: 0.54 }
    : { width: 1.84, length: 4.25, height: 0.62 }
  const mats = useMemo(
    () => ({
      body: storybook({ color, roughness: 0.78, metalness: 0.14, rim: 0.24, rimColor: '#9db468' }),
      glass: storybook({
        color: '#172219',
        roughness: 0.42,
        metalness: 0.1,
        rim: 0.35,
        rimColor: '#8ba874',
      }),
      tyre: storybook({ color: '#1b2219', roughness: 0.96, rim: 0.08 }),
    }),
    [color],
  )
  useColliders(
    () => [{
      kind: 'box',
      x: position[0],
      z: position[2],
      hw: dims.width * 0.54,
      hd: dims.length * 0.54,
      rot: rotation,
    }],
    [position[0], position[2], rotation, dims.width, dims.length],
  )

  return (
    <group position={[position[0], position[1] - 0.1, position[2]]} rotation={[0, rotation, 0]}>
      <mesh
        geometry={geo.softBox(0.12)}
        material={mats.body}
        position={[0, 0.62, 0]}
        scale={[dims.width, dims.height, dims.length]}
        castShadow
        receiveShadow
      />
      <mesh
        geometry={geo.softBox(0.16)}
        material={mats.glass}
        position={[0, 1.02, -0.08]}
        scale={[dims.width * 0.76, dims.height * 0.68, dims.length * 0.46]}
      />
      {[-1, 1].flatMap((side) =>
        [-1, 1].map((end) => (
          <mesh
            key={`${side}-${end}`}
            geometry={geo.cylinder(10)}
            material={mats.tyre}
            position={[side * dims.width * 0.5, 0.32, end * dims.length * 0.31]}
            rotation={[0, 0, Math.PI / 2]}
            scale={[0.3, 0.14, 0.3]}
          />
        )),
      )}
    </group>
  )
}

interface TrafficVehicleState {
  active: boolean
  x: number
  speed: number
  dir: -1 | 1
  audioStarted: boolean
  reported: boolean
}

const TRAFFIC_SHAPES = [
  { width: 1.7, length: 3.6, height: 0.55, cabin: 1.7, color: '#26364c', head: '#f3f7ff', tail: '#f0444e' },
  { width: 1.9, length: 4.3, height: 0.68, cabin: 2.1, color: '#3b3035', head: '#fff1cf', tail: '#df2838' },
  { width: 1.76, length: 3.9, height: 0.6, cabin: 1.85, color: '#303b37', head: '#dbe8ff', tail: '#ff5960' },
  { width: 2.02, length: 4.7, height: 0.8, cabin: 2.45, color: '#242a33', head: '#f8e8c8', tail: '#c92835' },
] as const

/** Seconds the camera spends travelling to the windshield in the callback. */
const WINDSHIELD_MOVE_SECONDS = 1.8
/** Extra grace after the move before a pass may count, so the frame is calm. */
const WINDSHIELD_SETTLE_MS = 420
/** Quiet inside-car hold before Peach may speak, even if traffic arrives early. */
export const OPENING_SILENCE_MS = 6_200
/** Start the stereo pass before screen center so sound and picture arrive together. */
const TRAFFIC_AUDIO_LEAD_X = 18

/** Fixed pool: refs mutate in useFrame; React never receives frame state. */
function RoadTraffic({
  inside,
  callbackFocus,
  callbackArmed,
  onInteriorPass,
}: {
  inside: boolean
  callbackFocus: boolean
  /** True once the windshield camera has settled and a pass may be counted. */
  callbackArmed: boolean
  onInteriorPass: () => void
}) {
  const refs = useRef<(THREE.Group | null)[]>([])
  const states = useRef<TrafficVehicleState[]>(
    TRAFFIC_SHAPES.map(() => ({
      active: false,
      x: 0,
      speed: 0,
      dir: 1,
      audioStarted: false,
      reported: false,
    })),
  )
  const logic = useRef({ inside, next: 0.35, sequence: 0, cursor: 0, runUp: 42 })
  const passCallback = useRef(onInteriorPass)
  passCallback.current = onInteriorPass

  const roadWashTex = useMemo(() => makeSoftRadialTexture(0.9, 2.2), [])
  const mats = useMemo(
    () => ({
      bodies: TRAFFIC_SHAPES.map((shape) =>
        storybook({ color: shape.color, roughness: 0.4, metalness: 0.26, rim: 0.36, rimColor: '#98b4d8' }),
      ),
      glass: storybook({ color: '#111c2a', roughness: 0.12, metalness: 0.12, rim: 0.62, rimColor: '#88a4c6' }),
      tyre: storybook({ color: '#101216', roughness: 0.96, rim: 0.08 }),
      heads: TRAFFIC_SHAPES.map((shape, i) => glow(shape.head, 0.78 + i * 0.06)),
      tails: TRAFFIC_SHAPES.map((shape, i) => glow(shape.tail, 0.74 + i * 0.06)),
      headWashes: TRAFFIC_SHAPES.map(
        (shape) =>
          new THREE.MeshBasicMaterial({
            map: roadWashTex,
            color: new THREE.Color(shape.head),
            transparent: true,
            opacity: 0.22,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            polygonOffset: true,
            polygonOffsetFactor: -3,
            polygonOffsetUnits: -3,
            toneMapped: false,
          }),
      ),
      tailWashes: TRAFFIC_SHAPES.map(
        (shape) =>
          new THREE.MeshBasicMaterial({
            map: roadWashTex,
            color: new THREE.Color(shape.tail),
            transparent: true,
            opacity: 0.24,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            polygonOffset: true,
            polygonOffsetFactor: -3,
            polygonOffsetUnits: -3,
            toneMapped: false,
          }),
      ),
    }),
    [roadWashTex],
  )
  useLayoutEffect(
    () => () => {
      roadWashTex.dispose()
      mats.headWashes.forEach((m) => m.dispose())
      mats.tailWashes.forEach((m) => m.dispose())
    },
    [roadWashTex, mats],
  )

  useEffect(() => {
    const current = logic.current
    const enteringCabin = inside && !current.inside
    current.inside = inside
    if (!enteringCabin) return
    // Do not reset the road when the camera crosses the door. A car already in
    // flight remains in flight, and another starts close enough to be present
    // during the first silence inside.
    current.next = Math.min(current.next, 0.18)
    current.runUp = 28
  }, [inside])

  useEffect(() => {
    runtime.trafficPasses = 0
  }, [])

  // Entering the callback clears the road completely and stops spawning. Any car
  // still crossing belongs to the previous beat, and letting it finish would end
  // the shot before the camera had even arrived.
  useEffect(() => {
    if (!callbackFocus || !logic.current.inside) return
    states.current.forEach((vehicle, i) => {
      vehicle.active = false
      vehicle.audioStarted = false
      vehicle.reported = false
      const group = refs.current[i]
      if (group) group.visible = false
    })
    logic.current.next = Number.POSITIVE_INFINITY
  }, [callbackFocus])

  // Armed: send exactly one car, from a short run-up so it arrives while the
  // shot is still fresh rather than several seconds into a static frame.
  useEffect(() => {
    if (!callbackArmed || !logic.current.inside) return
    logic.current.runUp = 30
    logic.current.next = 0.3
  }, [callbackArmed])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const current = logic.current

    states.current.forEach((vehicle, i) => {
      if (!vehicle.active) return
      const group = refs.current[i]
      if (!group) return
      vehicle.x += vehicle.speed * vehicle.dir * dt
      group.position.x = vehicle.x

      const reachedAudioLead =
        !vehicle.audioStarted &&
        ((vehicle.dir === 1 && vehicle.x >= -TRAFFIC_AUDIO_LEAD_X) ||
          (vehicle.dir === -1 && vehicle.x <= TRAFFIC_AUDIO_LEAD_X))
      if (reachedAudioLead) {
        vehicle.audioStarted = true
        audio.trafficPass({
          direction: vehicle.dir,
          distance: current.inside ? 0.38 : 0.7,
          speed: vehicle.speed / 12,
        })
      }

      const reachedCenter =
        !vehicle.reported &&
        ((vehicle.dir === 1 && vehicle.x >= 0) || (vehicle.dir === -1 && vehicle.x <= 0))
      if (reachedCenter) {
        vehicle.reported = true
        runtime.trafficPasses += 1
        if (current.inside) passCallback.current()
      }

      if (Math.abs(vehicle.x) > 58) {
        vehicle.active = false
        group.visible = false
      }
    })

    current.next -= dt
    if (current.next > 0) return

    let slot = -1
    for (let offset = 0; offset < states.current.length; offset++) {
      const i = (current.cursor + offset) % states.current.length
      if (!states.current[i].active) {
        slot = i
        break
      }
    }
    if (slot < 0) {
      current.next = 1.2
      return
    }

    current.cursor = (slot + 1) % states.current.length
    const vehicle = states.current[slot]
    const group = refs.current[slot]
    const dir: -1 | 1 =
      current.sequence < 2 ? (current.sequence % 2 === 0 ? 1 : -1) : Math.random() > 0.5 ? 1 : -1
    const runUp = current.runUp
    current.runUp = 54
    vehicle.active = true
    vehicle.dir = dir
    vehicle.x = dir === 1 ? -runUp : runUp
    vehicle.speed = 10.5 + ((slot * 2.7 + Math.random() * 4.2) % 7.5)
    vehicle.audioStarted = false
    vehicle.reported = false

    if (group) {
      group.visible = true
      group.position.set(vehicle.x, 0.56, ROAD_Z + (dir === 1 ? -1.65 : 1.65))
      group.rotation.y = dir === 1 ? Math.PI / 2 : -Math.PI / 2
    }

    current.sequence += 1
    current.next = current.inside
      ? current.sequence === 1
        ? 5.2
        : 13 + Math.random() * 18
      : 10 + Math.random() * 17
  })

  return (
    <group>
      {TRAFFIC_SHAPES.map((shape, i) => (
        <group
          key={i}
          ref={(node) => {
            refs.current[i] = node
          }}
          visible={false}
        >
          <mesh geometry={geo.softBox(0.12)} material={mats.bodies[i]} position={[0, 0, 0]} scale={[shape.width, shape.height, shape.length]} />
          <mesh geometry={geo.softBox(0.18)} material={mats.glass} position={[0, shape.height * 0.72, -0.1]} scale={[shape.width * 0.78, shape.height * 0.72, shape.cabin]} />
          {[-1, 1].flatMap((side) =>
            [-1, 1].map((end) => (
              <mesh
                key={`wheel-${side}-${end}`}
                geometry={geo.cylinder(10)}
                material={mats.tyre}
                position={[side * shape.width * 0.5, -shape.height * 0.3, end * shape.length * 0.3]}
                rotation={[0, 0, Math.PI / 2]}
                scale={[0.33, 0.16, 0.33]}
              />
            )),
          )}
          {[-1, 1].map((side) => (
            <mesh
              key={`head-${side}`}
              geometry={geo.softBox(0.03)}
              material={mats.heads[i]}
              position={[side * shape.width * 0.3, 0.04, shape.length * 0.51]}
              scale={[0.28, 0.12, 0.04]}
            />
          ))}
          {[-1, 1].map((side) => (
            <mesh
              key={`tail-${side}`}
              geometry={geo.softBox(0.03)}
              material={mats.tails[i]}
              position={[side * shape.width * 0.3, 0.04, -shape.length * 0.51]}
              scale={[0.24, 0.11, 0.04]}
            />
          ))}
          {/* Wet-road headlight & ruby taillight reflection smears gliding along ROAD_Z. */}
          <mesh
            geometry={geo.plane()}
            material={mats.headWashes[i]}
            position={[0, -0.515, shape.length * 0.5 + 2.8]}
            rotation={[-Math.PI / 2, 0, 0]}
            scale={[shape.width * 2.1, 5.8, 1]}
            renderOrder={3}
          />
          <mesh
            geometry={geo.plane()}
            material={mats.tailWashes[i]}
            position={[0, -0.515, -shape.length * 0.5 - 2.1]}
            rotation={[-Math.PI / 2, 0, 0]}
            scale={[shape.width * 1.75, 4.2, 1]}
            renderOrder={3}
          />
        </group>
      ))}
    </group>
  )
}

/** A folded newspaper catches tiny gusts, then quietly loops beyond the frame. */
function DriftingNewspaper() {
  const ref = useRef<THREE.Group>(null)
  const elapsed = useRef(Math.random() * 20)
  const mat = useMemo(
    () => storybook({ color: '#c9cbd0', roughness: 0.96, rim: 0.3, side: THREE.DoubleSide }),
    [],
  )
  useFrame((state, rawDt) => {
    const paper = ref.current
    if (!paper) return
    elapsed.current += Math.min(rawDt, 0.05)
    const k = (elapsed.current % 28) / 28
    paper.position.set(-18 + k * 37, 0.08 + Math.abs(Math.sin(k * 38)) * 0.14, -2.2 - k * 3.4)
    paper.rotation.set(state.clock.elapsedTime * 1.7, k * 8.5, 0.36)
  })
  return (
    <group ref={ref}>
      <mesh geometry={geo.plane()} material={mat} rotation={[0, 0.08, -0.06]} scale={[0.32, 0.24, 1]} />
      <mesh geometry={geo.plane()} material={mat} position={[0.21, 0.01, 0]} rotation={[0, -0.12, 0.08]} scale={[0.26, 0.22, 1]} />
    </group>
  )
}

type EndingStage =
  | 'roam'
  | 'noticed'
  | 'entering'
  | 'quietInterior'
  | 'conversation'
  | 'message'
  | 'afterglow'

function isInteriorStage(stage: EndingStage) {
  return (
    stage === 'quietInterior' ||
    stage === 'conversation' ||
    stage === 'message' ||
    stage === 'afterglow'
  )
}

function parkingScoreIntensity(stage: EndingStage, approachPlaying: boolean) {
  if (approachPlaying) return isInteriorStage(stage) ? 0.24 : 0.12
  return isInteriorStage(stage) ? 0.78 : 1
}

export function ParkingLotScene() {
  const markReachedParkingLot = useGame((state) => state.markReachedParkingLot)
  const setEndingActive = useGame((state) => state.setEndingActive)
  const endingCallbackReady = useGame((state) => state.endingCallbackReady)
  const endingCallbackDone = useGame((state) => state.endingCallbackDone)
  const setEndingCallbackDone = useGame((state) => state.setEndingCallbackDone)
  const persist = useGame((state) => state.persist)
  const dialogue = useGame((state) => state.dialogue)

  const [stage, setStage] = useState<EndingStage>('roam')
  const [doorOpen, setDoorOpen] = useState(0)
  const [offering, setOffering] = useState(false)
  const [trafficPasses, setTrafficPasses] = useState(0)
  const [openingSilenceReady, setOpeningSilenceReady] = useState(false)
  const [conversationClosed, setConversationClosed] = useState(false)
  const [callbackFocus, setCallbackFocus] = useState(false)
  const [drizzle] = useState(false)
  const gustRef = useRef({ x: 1.8, z: -0.7 })
  const lightningRef = useRef(0)
  /**
   * Counting is armed separately from the camera move.
   *
   * A car already in flight when the callback began used to cross the road
   * centre and be counted as "the" pass, cutting the 1.8 s windshield move short
   * — the whole point of the shot is that she sees the mugs on the dash AND a car
   * go by, and that needs the camera to have arrived first.
   */
  const [callbackArmed, setCallbackArmed] = useState(false)

  const alive = useRef(true)
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const conversationStarted = useRef(false)
  const callbackStarted = useRef(false)
  const callbackReturning = useRef(false)
  const callbackPassStart = useRef(0)
  /** Same count as `trafficPasses`, readable synchronously when arming. */
  const trafficPassCount = useRef(0)
  const openingPassStart = useRef(0)
  const conversationPassStart = useRef(0)
  const stageRef = useRef<EndingStage>(stage)
  const approachPlaying = useRef(false)
  const introFade = useRef({ active: false, startMs: 0, done: false })
  const messageEntered = useRef(false)
  stageRef.current = stage

  useLayoutEffect(() => {
    introFade.current = { active: false, startMs: 0, done: false }
    runtime.whiteLoveLight = 0
    runtime.camPitch = 0.16
    runtime.camDistance = 5.48
    runtime.camDistanceTarget = 5.48
  }, [])

  const inside = isInteriorStage(stage)

  const schedule = useCallback((fn: () => void, delayMs: number) => {
    const id = setTimeout(() => {
      timers.current.delete(id)
      if (alive.current) fn()
    }, delayMs)
    timers.current.add(id)
    return id
  }, [])

  useEffect(() => {
    alive.current = true
    const ownedTimers = timers.current
    return () => {
      alive.current = false
      ownedTimers.forEach(clearTimeout)
      ownedTimers.clear()
      runtime.whiteLoveLight = 0
      runtime.holdControl('ending', false)
      if (conversationStarted.current) useGame.getState().endDialogue()
    }
  }, [])

  const syncApproachMix = useCallback((playing: boolean) => {
    approachPlaying.current = playing
    audio.setMusicIntensity(parkingScoreIntensity(stageRef.current, playing))
  }, [])

  // Audio owns the instant of arrival. The camera intro deliberately waits
  // 350 ms, but APPROACH begins as soon as this scene mounts. The keyed audio
  // engine makes StrictMode's repeated effect setup harmless. The song plays
  // as the car's radio: born muffled, opened up by the proximity drive below.
  useEffect(() => {
    let entryActive = true
    void audio.music('lot')
    void audio.playOptional(APPROACH_SONG, 'music', {
      radio: true,
      loop: true,
      brokenMusicBox: true,
      onEnded: () => {
        if (alive.current) syncApproachMix(false)
      },
    }).then((played) => {
      if (entryActive && alive.current) syncApproachMix(played)
    })
    return () => {
      entryActive = false
    }
  }, [syncApproachMix])

  // The radio sounds like a decaying music box: across the overgrown lot it
  // drifts softly through leaves, opening up as she approaches the sunken Corolla.
  useFrame(() => {
    const fade = introFade.current
    if (fade.active && !fade.done) {
      const elapsedMs = performance.now() - fade.startMs
      const t = clamp01(elapsedMs / 2600)
      const eased = t * t * (3 - 2 * t)
      useGame.getState().setFade(1 - eased)
      if (t >= 1) fade.done = true
    }

    // Keep whiteLoveLight calm at 0 across all stages (no blinding white explosion).
    runtime.whiteLoveLight = 0

    const dx = runtime.playerPos.x - CAR_POS[0]
    const dz = runtime.playerPos.z - CAR_POS[2]
    const distance = Math.hypot(dx, dz)
    const proximity =
      isInteriorStage(stageRef.current) || stageRef.current === 'entering'
        ? 1
        : 1 - clamp01((distance - 4) / 34)
    audio.setOptionalProximity(APPROACH_SONG, 'music', proximity)
  })

  // Static calm spawn framing gently fades in from black over ~2.6 seconds
  // using wall-clock performance.now() as the dusk scene emerges.
  useSceneIntro(() => {
    markReachedParkingLot()
    persist()
    useGame.getState().setFade(1)
    introFade.current = { active: true, startMs: performance.now(), done: false }
  }, 0.35)

  const onNoticed = useCallback(() => {
    if (stage !== 'roam') return
    setStage('noticed')
    audio.cue('chime')
  }, [stage])

  const onGetIn = useCallback(() => {
    if (stage === 'entering' || inside) return
    setStage('entering')
    runtime.holdControl('ending', true)
    useGame.getState().setPrompt(null)

    const conversationCamera = CAR_MEMORY.cameras.conversation
    const conversationPos = carWorld(conversationCamera.position)
    const conversationLook = carWorld(conversationCamera.lookAt)

    schedule(() => {
      setDoorOpen(1)
      audio.cue('carDoor')
    }, 520)
    schedule(() => {
      setDoorOpen(0)
      audio.cue('doorClose')
    }, 4_350)

    void director
      .play(
        [
          {
            pos: carWorld([-3.8, 1.72, 1.55]),
            look: carWorld([-0.65, 1.08, 0.1]),
            duration: 0.1,
            fov: 52,
          },
          {
            pos: carWorld([-2.35, 1.48, 0.72]),
            look: carWorld([-0.54, 1.1, -0.1]),
            duration: 1.45,
            ease: 'smoother',
            fov: 49,
          },
          {
            pos: carWorld([-1.18, 1.42, -0.12]),
            look: carWorld([-0.2, 1.22, 0.5]),
            duration: 1.55,
            ease: 'smoother',
            fov: 47,
          },
          {
            pos: conversationPos,
            look: conversationLook,
            duration: 2.2,
            ease: 'smoother',
            fov: conversationCamera.fov,
          },
        ],
        { unskippable: true, returnTime: 0.5 },
      )
      .then((result) => {
        if (result === 'cancelled') return
        if (!alive.current) return
        openingPassStart.current = trafficPassCount.current
        setStage('quietInterior')
        void audio.ambience('car', 2.4)
        void audio.music('ending', 6, approachPlaying.current ? 0.24 : 0.78)

        // She is in, beside him. The camera simply stays here — looking at
        // Peach — for the whole conversation and note. No mid-scene reframe:
        // the one thing this moment should not do is move around.
        void director.play(
          [
            {
              pos: conversationPos,
              look: conversationLook,
              duration: 0.1,
              fov: conversationCamera.fov,
            },
            {
              pos: conversationPos,
              look: conversationLook,
              duration: 300,
              ease: 'linear',
              fov: conversationCamera.fov,
            },
          ],
          { unskippable: true, returnTime: 1.2 },
        )

        schedule(() => {
          setOpeningSilenceReady(true)
        }, OPENING_SILENCE_MS)
      })
  }, [inside, schedule, stage])

  useEffect(() => {
    if (
      stage !== 'quietInterior' ||
      !openingSilenceReady ||
      trafficPasses <= openingPassStart.current ||
      conversationStarted.current
    ) {
      return
    }
    conversationStarted.current = true
    conversationPassStart.current = trafficPassCount.current
    setStage('conversation')
    useGame.getState().startDialogue(
      PEACHY_GREETING.map((text) => ({ speaker: PERSON.displayName, text })),
    )
  }, [openingSilenceReady, stage, trafficPasses])

  useEffect(() => {
    if (stage !== 'conversation' || !conversationStarted.current || dialogue) return
    setConversationClosed(true)
  }, [dialogue, stage])

  const triggerQuietPhotoEnding = useCallback(() => {
    if (messageEntered.current || !alive.current) return
    messageEntered.current = true
    setStage('message')
    setOffering(true)
    audio.cue('memory')
    // Smoothly open the calm romantic couple photo overlay after a gentle ~900ms beat
    schedule(() => setEndingActive(true), 900)

    const conversationPos = carWorld(CAR_MEMORY.cameras.conversation.position)
    const conversationLook = carWorld(CAR_MEMORY.cameras.conversation.lookAt)
    const duskPos: [number, number, number] = [CAR_POS[0] - 3.6, 2.5, CAR_POS[2] + 7.6]
    const duskLook: [number, number, number] = [0, 2.3, STORE_Z * 0.42]
    void director.play(
      [
        { pos: conversationPos, look: conversationLook, duration: 0.1, fov: CAR_MEMORY.cameras.conversation.fov },
        { pos: duskPos, look: duskLook, duration: 2.8, ease: 'smoother', fov: 56 },
        { pos: duskPos, look: duskLook, duration: 300, ease: 'linear', fov: 56 },
      ],
      { unskippable: true, returnTime: 0.4 },
    )
  }, [schedule, setEndingActive])

  useEffect(() => {
    if (stage !== 'conversation' || !conversationClosed || messageEntered.current) {
      return
    }
    if (trafficPasses > conversationPassStart.current) {
      triggerQuietPhotoEnding()
      return
    }
    // Trigger calmly within ~1.2s after closing conversation or on next passing car
    schedule(() => {
      triggerQuietPhotoEnding()
    }, 1200)
  }, [conversationClosed, schedule, stage, trafficPasses, triggerQuietPhotoEnding])

  useEffect(() => {
    if (
      !endingCallbackReady ||
      endingCallbackDone ||
      stage !== 'message' ||
      callbackStarted.current
    ) {
      return
    }

    callbackStarted.current = true
    setStage('afterglow')
    setCallbackFocus(true)

    const lovePos: [number, number, number] = [CAR_POS[0] - 3.6, 2.5, CAR_POS[2] + 7.6]
    const loveLook: [number, number, number] = [0, 2.3, STORE_Z * 0.42]
    const loveDriftPos: [number, number, number] = [CAR_POS[0] - 3.2, 2.65, CAR_POS[2] + 7.2]
    void director.play(
      [
        { pos: lovePos, look: loveLook, duration: 0.1, fov: 56 },
        { pos: loveDriftPos, look: loveLook, duration: 2.8, ease: 'smoother', fov: 56 },
        { pos: loveDriftPos, look: loveLook, duration: 300, ease: 'linear', fov: 56 },
      ],
      { unskippable: true, returnTime: 0.4 },
    )

    // Arm pass baseline cleanly after gentle afterglow drift settles.
    schedule(() => {
      callbackPassStart.current = trafficPassCount.current
      setCallbackArmed(true)
    }, WINDSHIELD_MOVE_SECONDS * 1000 + WINDSHIELD_SETTLE_MS)
  }, [endingCallbackDone, endingCallbackReady, schedule, stage])

  useEffect(() => {
    if (
      !callbackFocus ||
      !callbackArmed ||
      endingCallbackDone ||
      trafficPasses <= callbackPassStart.current ||
      callbackReturning.current
    ) {
      return
    }

    callbackReturning.current = true
    const lovePos: [number, number, number] = [CAR_POS[0] - 3.6, 2.5, CAR_POS[2] + 7.6]
    const loveLook: [number, number, number] = [0, 2.3, STORE_Z * 0.42]
    const loveDriftPos: [number, number, number] = [CAR_POS[0] - 3.2, 2.65, CAR_POS[2] + 7.2]

    void director
      .play(
        [
          { pos: loveDriftPos, look: loveLook, duration: 0.1, fov: 56 },
          { pos: lovePos, look: loveLook, duration: 2.6, ease: 'smoother', fov: 56 },
        ],
        { unskippable: true, returnTime: 0.08 },
      )
      .then((result) => {
        if (result === 'cancelled') return
        if (!alive.current) return
        setCallbackFocus(false)
        setEndingCallbackDone(true)
        void director.play(
          [
            { pos: lovePos, look: loveLook, duration: 0.1, fov: 56 },
            { pos: lovePos, look: loveLook, duration: 300, ease: 'linear', fov: 56 },
          ],
          { unskippable: true, returnTime: 0.4 },
        )
      })
  }, [
    callbackArmed,
    callbackFocus,
    endingCallbackDone,
    setEndingCallbackDone,
    trafficPasses,
  ])

  const noticedOrLater = stage !== 'roam'

  return (
    <SceneKit
      chapter="parkingLot"
      palette={palette}
      height={lotHeight}
      bounds={{ minX: -23, maxX: 23, minZ: -24.6, maxZ: 9.05 }}
      spawn={{ position: SPAWN_POS, facing: SPAWN_FACING }}
      ambience="parkingLot"
      music="lot"
      stars={0.22}
      wind={0.24}
      surface="grass"
      withCharacter={!inside && stage !== 'entering'}
      guideAfter={0}
      mist={0.48}
      mistColor="#c4784c"
      mistHeight={0.82}
      shadowRadius={44}
      fogLayer={15}
      fogGround={0.24}
      volumetricLight={0.22}
      volumetricColor="#ffaa5c"
      fadeIn={0}
      fadeHold={Number.POSITIVE_INFINITY}
    >
      <CameraFraming distance={inside ? 5.2 : 5.48} lookHeight={inside ? 0.9 : 1.23} />

      <Terrain
        height={lotHeight}
        width={120}
        depth={74}
        center={[0, -5]}
        step={1.4}
        palette={palette}
        tint={lotTint}
      />
      {/* Seam-constrained green leaf clumps (0.22-0.34m, no tall 0.68m reeds) along slab expansion joints */}
      <GrassField
        count={4200}
        center={[0, -5]}
        size={[108, 68]}
        height={lotHeight}
        accept={acceptLotGrass}
        colorA="#45782c"
        colorB="#264b19"
        seed={191}
        bladeHeight={0.28}
        sway={0.2}
      />
      <GrassField
        count={2400}
        center={[0, -5]}
        size={[104, 66]}
        height={lotHeight}
        accept={acceptLotTallGrass}
        colorA="#568934"
        colorB="#2f5a20"
        seed={192}
        bladeHeight={0.34}
        sway={0.22}
      />
      <GrassField
        count={3400}
        center={[0, -6]}
        size={[72, 50]}
        height={lotHeight}
        accept={acceptLotShortTurf}
        colorA="#3b6e24"
        colorB="#234517"
        seed={193}
        bladeHeight={0.22}
        sway={0.16}
      />
      <GrassField
        count={1800}
        center={[0, -6]}
        size={[116, 74]}
        height={lotHeight}
        accept={acceptLotUndergrowth}
        colorA="#345a25"
        colorB="#1d3616"
        seed={194}
        bladeHeight={0.34}
        sway={0.22}
      />
      {/* Outer-edge & woodland ferns */}
      <FernField
        count={700}
        center={[0, -6]}
        size={[106, 68]}
        height={lotHeight}
        accept={acceptLotFerns}
        color="#2e5624"
        seed={291}
      />
      <FernField
        count={450}
        center={[0, -6]}
        size={[116, 74]}
        height={lotHeight}
        accept={acceptLotUndergrowth}
        color="#25441d"
        seed={296}
      />
      {/* Fiery Gaillardia (#d9381e, #f27d21, #ffc82e) & white daisy sprays along concrete slab seams */}
      <FlowerField
        count={650}
        center={[0, -6]}
        size={[88, 58]}
        height={lotHeight}
        accept={acceptConcreteSeamFlora}
        colors={['#d9381e', '#f27d21', '#ffc82e', '#f7f8f4']}
        scale={0.84}
        seed={297}
      />
      <FlowerField
        count={400}
        center={[0, -7]}
        size={[68, 46]}
        height={lotHeight}
        accept={acceptConcreteSeamFlora}
        colors={['#d9381e', '#f27d21', '#ffc82e', '#f7f8f4']}
        scale={0.76}
        seed={298}
      />
      {/* Wild shrubs & brambles hugging curbs, islands, and outer woodlines */}
      <BushField
        count={220}
        center={[0, -6]}
        size={[104, 68]}
        height={lotHeight}
        accept={acceptLotBrambles}
        colorA="#27471d"
        colorB="#3b612a"
        scale={0.8}
        collideAbove={99}
        sway={0.18}
        seed={292}
      />
      <BushField
        count={140}
        center={[0, -6]}
        size={[116, 74]}
        height={lotHeight}
        accept={acceptLotUndergrowth}
        colorA="#1b3116"
        colorB="#2a471f"
        scale={1.08}
        collideAbove={99}
        sway={0.18}
        seed={299}
      />
      <RockField
        count={88}
        center={[0, -6]}
        size={[112, 72]}
        height={lotHeight}
        accept={acceptLotUndergrowth}
        color="#64686d"
        collide={false}
        seed={293}
      />
      <LogField
        count={22}
        center={[0, -8]}
        size={[112, 68]}
        height={lotHeight}
        accept={acceptLotLogs}
        seed={294}
      />
      <PerimeterTreeline />
      <AncientLotColossusTree />
      <GroundContactShadows />
      <ConcretePavingSlabGrid />
      <GaillardiaSeamField />
      <HollyhockStalkField />
      <AsphaltDetails />
      <CrackedConcreteFissures />
      <WetAsphaltPuddles drizzle={drizzle} lightningRef={lightningRef} />
      <DuskSunsetGodRays inside={inside} />
      <FootstepPuddleWakes active={!inside && stage !== 'entering'} />
      <LampAtmosphere />
      <ParkingLines />
      <StoreForecourt />
      <RoadAndHorizon />
      <ParkingLotPhysicsAndStorm inside={inside} gustRef={gustRef} lightningRef={lightningRef} />

      {/* Warm golden-amber sunset mist drifting through the ruined storefront & oaks */}
      <MistRibbons
        count={8}
        center={[0, 0, -20.5]}
        size={[40, 0.75, 5.2]}
        color="#c48a6c"
        opacity={0.05}
        ribbonScale={[13.5, 5.4]}
        altitude={0.44}
        seed={741}
      />
      <MistRibbons
        count={7}
        center={[-27.5, 0, -9]}
        size={[10, 1.1, 36]}
        color="#c9885c"
        opacity={0.08}
        ribbonScale={[12, 6]}
        altitude={0.48}
        seed={742}
      />
      <MistRibbons
        count={7}
        center={[27.5, 0, -9]}
        size={[10, 1.1, 36]}
        color="#c9885c"
        opacity={0.08}
        ribbonScale={[12, 6]}
        altitude={0.48}
        seed={743}
      />

      <WitheredJewelSign />
      <AbandonedJewelRuin100Yr />
      <StoreRoofDetails />

      <PlantedIsland position={[-15.7, 0, -1.5]} rotation={0.04} />
      <PlantedIsland position={[15.6, 0, 1.1]} rotation={-0.05} />
      <CartCorral />
      <OvergrownPropsMossAndVines />
      <ParkedVehicle position={[-19.1, 0, -20]} rotation={0.05} color="#2b3828" />
      <ParkedVehicle position={[19.2, 0, -9.2]} rotation={-0.08} color="#3a342a" size="compact" />
      <PettableDog id="durk-lot" dialogueId="dog.durk" dialogueAgainId="dog.durk.again" position={[11.2, 0, -15.8]} rotation={1.35} behavior="sleep" seed={79} />
      <PettableDog id="apollo-lot" name={APOLLO_NAME} coat="apollo" registerToCompass={false} dialogueId="dog.apollo" dialogueAgainId="dog.apollo.again" position={[-12.6, 0, -18.4]} rotation={-0.6} behavior="sleep" seed={80} />

      <Streetlight position={[-12.2, 0, 1.8]} color={PARKING_LOT.lampColor} on realLight intensity={14} flicker={false} />
      <Streetlight position={[6.8, 0, -7]} color={PARKING_LOT.lampColor} on realLight intensity={16} flicker={false} />
      <Streetlight position={[17.2, 0, -16.4]} color={PARKING_LOT.lampColor} on />
      <Streetlight position={[-17.8, 0, -17.2]} color={PARKING_LOT.lampColor} on flicker={false} />
      <Streetlight position={[-18.6, 0, 12.4]} color="#e8a86a" on realLight intensity={8} flicker={false} />
      <Streetlight position={[18.2, 0, 18.1]} color="#e8a86a" on />
      <Streetlight position={[-9.4, 0, 14.6]} color="#e8a86a" on flicker={false} />
      <Streetlight position={[9.8, 0, 15.2]} color={PARKING_LOT.lampColor} on />

      {/* A lot that has been used: a second corral of carts drifted out of line,
          bins against the storefront, stacked pallets, a cart abandoned in a bay.
          None of it is interactive — it is here so the last place in the game is
          somewhere real rather than a stage with one car on it. */}
      {/* Well out of the arrival sightline. At (-6.2, 4.8) this cart sat seven
          metres in front of her the moment the chapter opened and, catching the
          rim light side-on, read as a bright slab floating over the asphalt — the
          first thing anyone saw in the last chapter of the game. */}
      <Clutter position={[-19.2, 0, -9.6]} rotation={0.4} seed={41} />
      <Clutter position={[19.4, 0, -6.2]} rotation={-1.3} seed={42} />
      <Clutter position={[-4.4, 0, STORE_Z + 8.6]} rotation={1.6} seed={43} />
      <Clutter position={[6.8, 0, STORE_Z + 8.2]} rotation={-0.5} seed={44} />

      {/* Bulbs still strung along the shopfront canopy from some promotion that
          ended. Half of them are dead, which is the point. */}
      <StringLights from={[-13, STORE_Z + 8.9]} to={[-1, STORE_Z + 8.9]} height={4.1} sag={0.5} count={9} color="#e8d9c0" lit={false} posts={false} />
      <StringLights from={[1, STORE_Z + 8.9]} to={[13, STORE_Z + 8.9]} height={4.1} sag={0.5} count={9} color="#ffd8a0" posts={false} />

      {/* Warm golden dusk spores, pollen, twilight fireflies, and falling oak leaves */}
      <Particles kind="pollen" count={95} center={[0, 1.9, -6]} size={[44, 3.6, 34]} color="#ffd482" seed={179} opacity={0.42} />
      <Particles kind="dust" count={36} center={[-1.8, 2.8, -8.5]} size={[18, 4.8, 16]} color="#ffe09c" seed={181} opacity={0.34} />
      <Particles kind="firefly" count={34} center={[0, 1.5, -10]} size={[42, 2.8, 30]} color="#ffd77a" seed={171} opacity={0.68} />
      <Particles kind="leaf" count={18} center={[ANCIENT_OAK_POS[0], 3.8, ANCIENT_OAK_POS[2]]} size={[18, 5.5, 18]} color="#6f8740" seed={177} opacity={0.75} />
      {drizzle ? (
        <>
          <StormDownpour inside={inside} gustRef={gustRef} lightningRef={lightningRef} />
          <Particles
            kind="rain"
            count={240}
            followPlayer
            center={[0, 4.5, 0]}
            size={[30, 12, 30]}
            seed={183}
            opacity={inside ? 0.1 : 0.26}
          />
          <DrizzleSplashRings />
        </>
      ) : null}

      <RoadTraffic
        inside={inside}
        callbackFocus={callbackFocus}
        callbackArmed={callbackArmed}
        onInteriorPass={() => {
          trafficPassCount.current += 1
          setTrafficPasses((count) => count + 1)
        }}
      />
      <DriftingNewspaper />
      <FlutteringReceipt />

      <Interactable
        id="lot-lamp"
        verb="inspect"
        label="the streetlight"
        position={[6.8, 0, -7]}
        radius={2.4}
        enabled={() => !inside}
        onInteract={() => useGame.getState().startDialogue(getDialogue('lot.lamp'))}
      />

      {/* 100-year sunken car stuck in the earth, garlanded as a sacred flower shrine */}
      <Car
        position={[CAR_POS[0], CAR_SINK_Y, CAR_POS[2]]}
        rotation={CAR_ROT}
        interiorLightOn={doorOpen > 0.05}
        driverDoorOpen={doorOpen}
        showDashboardPeach={CAR_MEMORY.dashboard.showPeach}
        showMirrorCharm={CAR_MEMORY.mirror.showCharm}
        instrumentGlow={CAR_MEMORY.dashboard.instrumentGlow}
        dashboardGlowColor={CAR_MEMORY.dashboard.glowColor}
        showDashboardMugs={stage === 'afterglow'}
        stormGlass={drizzle}
        thunderPulseRef={lightningRef}
      />
      <SacredCarFlowerShrine inside={inside} />
      <HeroCarAura stage={stage} doorOpen={doorOpen} />

      {inside ? (
        <group position={[CAR_POS[0], 0.65 + CAR_SINK_Y, CAR_POS[2]]} rotation={[0, CAR_ROT, 0]}>
          {/* Cheetah is now the camera. Rendering her whole seated model would put
              geometry inside the first-person eye line and turn the sit-down into
              an invisible back-seat shot. */}
          <group
            position={[
              (CAR_MEMORY.driver === 'person' ? -1 : 1) *
                Math.abs(CAR_MEMORY.seats.person.position[0]),
              CAR_MEMORY.seats.person.position[1],
              CAR_MEMORY.seats.person.position[2],
            ]}
            rotation={[0, CAR_MEMORY.seats.person.rotation, 0]}
            scale={0.66}
          >
            <SeatedPerson
              position={[0, 0, 0]}
              turnToward={
                stage === 'quietInterior'
                  ? -0.16
                  : stage === 'conversation'
                    ? -0.84
                    : -0.56
              }
              warmth={
                stage === 'conversation'
                  ? 0.72
                  : stage === 'message' || stage === 'afterglow'
                    ? 0.42
                    : 0.08
              }
            />
          </group>

          {offering ? (
            <mesh
              geometry={geo.softBox(0.02)}
              material={glow('#f6ecd8', 0.88)}
              position={[0.12, 0.91, 0.16]}
              rotation={[0.48, -0.15, -0.1]}
              scale={[0.26, 0.018, 0.19]}
            />
          ) : null}

          {CAR_MEMORY.mirror.showReflection ? (
            <group position={[0, 0.86, 0.53]} rotation={[0, Math.PI, 0]} scale={[0.065, 0.065, 0.065]}>
              <GlowSign
                position={[0, 0, 0]}
                text={
                  CAR_MEMORY.mirror.reverseText
                    ? CAR_MEMORY.mirror.reflectionText.split('').reverse().join('')
                    : CAR_MEMORY.mirror.reflectionText
                }
                color={PARKING_LOT.storeSignColor}
                coreColor="#ff4052"
                width={6.4}
                height={1.45}
                light={false}
              />
            </group>
          ) : null}
        </group>
      ) : null}

      <Trigger
        position={[CAR_POS[0], 0, CAR_POS[2]]}
        radius={8.8}
        enabled={stage === 'roam'}
        onEnter={onNoticed}
      />

      <Interactable
        id="get-in"
        verb="enter"
        position={DOOR_POS}
        radius={3.6}
        priority={-2}
        enabled={() => noticedOrLater && !inside && stage !== 'entering'}
        onInteract={onGetIn}
      />

      {stage === 'message' || stage === 'afterglow' ? <WindshieldConstellation /> : null}
    </SceneKit>
  )
}

function WindshieldConstellation() {
  const mat = useMemo(() => glow('#ffd9b8', 0.34, false), [])
  const points = useMemo(() => {
    const cheetah: [number, number][] = [
      [-0.95, 0.15],
      [-0.62, 0.3],
      [-0.2, 0.42],
      [0.28, 0.36],
      [0.66, 0.5],
      [0.95, 0.78],
    ]
    return cheetah.map(([x, y]) => {
      const local = carPoint(x * 0.55, 1.35)
      return [local[0], 1.45 + CAR_SINK_Y + y * 0.2, local[2]] as [number, number, number]
    })
  }, [])

  return (
    <group>
      {points.map((point, i) => (
        <mesh key={i} geometry={geo.sphere(6)} material={mat} position={point} scale={0.022} />
      ))}
    </group>
  )
}
