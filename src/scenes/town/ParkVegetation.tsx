import { memo, useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import {
  BushField,
  FernField,
  FlowerField,
  GrassField,
  LogField,
  RockField,
  TreeField,
  windUniforms,
  type TreeSpec,
  type TreeStyle,
} from '../../systems/environment/nature'
import type { Palette } from '../../systems/environment/palettes'
import { useQualityProfile } from '../../systems/performance/useQualityProfile'
import { runtime, type Collider } from '../../store/runtime'
import { fogUniforms, geo, storybook } from '../../utils/assets'
import { clamp01, mulberry32 } from '../../utils/math'

export interface ParkVegetationProps {
  palette: Palette
  trails: [number, number][][]
  height: (x: number, z: number) => number
  onParkPath: (x: number, z: number, pad?: number) => boolean
  inWaterOrShore: (x: number, z: number) => boolean
  inHardscapeZone: (x: number, z: number) => boolean
  mainGate: [number, number]
  gateArchX: number
  volleyballPos: [number, number]
  pavilionPos: [number, number]
  clockPos: [number, number]
  gazeboPos: [number, number]
  playgroundPos: [number, number]
  sprayParkPos: [number, number]
  hill: { x: number; z: number; radius: number; height: number }
  canopyPalette: string[]
  scale?: number
}

interface Point2 {
  x: number
  z: number
}

interface TrailSample {
  x: number
  z: number
  tx: number
  tz: number
  nx: number
  nz: number
  trailIndex: number
  t: number
}

interface ParkBounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  cx: number
  cz: number
  spanX: number
  spanZ: number
}

interface TuftSpec {
  x: number
  z: number
  y: number
  rotY: number
  tiltX: number
  tiltZ: number
  scaleH: number
  scaleW: number
  color: string
}

interface MulchBedSpec {
  x: number
  y: number
  z: number
  rx: number
  ry: number
  rz: number
  rotY: number
  color: string
  slopeAlign: boolean
}

interface LeafLitterSpec {
  x: number
  y: number
  z: number
  rx: number
  rz: number
  rotY: number
  color: string
}

interface BollardSpec {
  x: number
  y: number
  z: number
  rotY: number
  shade: number
  markerColor: string
}

interface ReceptacleSpec {
  x: number
  y: number
  z: number
  rotY: number
}

interface OrnamentSpec {
  x: number
  y: number
  z: number
  scale: number
  rotY: number
  foliageColor: string
  bloomColor: string
}

const TALL_GRASS_PALETTE = [
  '#8c9744',
  '#9ca34b',
  '#cda54f',
  '#d8b662',
  '#b8743d',
  '#c68c44',
  '#7e8a40',
  '#dfbf6c',
]

const MULCH_PALETTE = ['#36261b', '#3e2c1f', '#2f2118', '#433022']
const LEAF_LITTER_PALETTE = ['#8f4321', '#ab6e29', '#7d3120', '#9b5825', '#6e4e2a']
const ORNAMENT_FOLIAGE_PALETTE = ['#466b32', '#567c3b', '#3d5e2b', '#658843']
const ORNAMENT_BLOOM_PALETTE = ['#d93228', '#f0b234', '#f6efe4', '#985cc8', '#e66c3a']
const WILDFLOWER_PALETTE = ['#e8b338', '#f2cb46', '#9b6bc8', '#c880d8', '#d46238']

const _up = new THREE.Vector3(0, 1, 0)
const _norm = new THREE.Vector3()
const _slopeQ = new THREE.Quaternion()
const _yawQ = new THREE.Quaternion()

/** Fast integer-keyed 2D spatial hash grid for O(1) proximity and spacing checks. */
class SpatialGrid2D {
  private readonly cellSize: number
  private readonly buckets = new Map<number, Point2[]>()

  constructor(cellSize: number) {
    this.cellSize = cellSize
  }

  private key(cx: number, cz: number): number {
    return (cx + 2048) * 4096 + (cz + 2048)
  }

  add(x: number, z: number): void {
    const cx = Math.floor(x / this.cellSize)
    const cz = Math.floor(z / this.cellSize)
    const k = this.key(cx, cz)
    let list = this.buckets.get(k)
    if (!list) {
      list = []
      this.buckets.set(k, list)
    }
    list.push({ x, z })
  }

  hasWithin(x: number, z: number, radius: number): boolean {
    const r2 = radius * radius
    const span = Math.ceil(radius / this.cellSize)
    const cx0 = Math.floor(x / this.cellSize)
    const cz0 = Math.floor(z / this.cellSize)
    for (let dx = -span; dx <= span; dx++) {
      for (let dz = -span; dz <= span; dz++) {
        const list = this.buckets.get(this.key(cx0 + dx, cz0 + dz))
        if (!list) continue
        for (let i = 0; i < list.length; i++) {
          const p = list[i]
          const ex = p.x - x
          const ez = p.z - z
          if (ex * ex + ez * ez <= r2) return true
        }
      }
    }
    return false
  }
}

function computeParkBounds(trails: [number, number][][], hill: ParkVegetationProps['hill'], scale: number): ParkBounds {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  for (const poly of trails) {
    for (let i = 0; i < poly.length; i++) {
      const [px, pz] = poly[i]
      if (px < minX) minX = px
      if (px > maxX) maxX = px
      if (pz < minZ) minZ = pz
      if (pz > maxZ) maxZ = pz
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -200 * scale
    maxX = 200 * scale
    minZ = -180 * scale
    maxZ = 190 * scale
  } else {
    minX = Math.min(minX, hill.x - hill.radius)
    maxX = Math.max(maxX, hill.x + hill.radius)
    minZ = Math.min(minZ, hill.z - hill.radius)
    maxZ = Math.max(maxZ, hill.z + hill.radius)
  }

  const cx = (minX + maxX) * 0.5
  const cz = (minZ + maxZ) * 0.5
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    cx,
    cz,
    spanX: Math.max(40, maxX - minX),
    spanZ: Math.max(40, maxZ - minZ),
  }
}

function sampleTrails(trails: [number, number][][], step: number): TrailSample[] {
  const out: TrailSample[] = []
  for (let ti = 0; ti < trails.length; ti++) {
    const poly = trails[ti]
    if (poly.length < 2) continue
    let totalLen = 0
    for (let i = 0; i < poly.length - 1; i++) {
      totalLen += Math.hypot(poly[i + 1][0] - poly[i][0], poly[i + 1][1] - poly[i][1])
    }
    if (totalLen < 1e-4) continue

    let accLen = 0
    for (let i = 0; i < poly.length - 1; i++) {
      const [ax, az] = poly[i]
      const [bx, bz] = poly[i + 1]
      const dx = bx - ax
      const dz = bz - az
      const segLen = Math.hypot(dx, dz)
      if (segLen < 1e-4) continue
      const tx = dx / segLen
      const tz = dz / segLen
      const nx = -tz
      const nz = tx
      const steps = Math.max(1, Math.round(segLen / step))
      for (let s = 0; s < steps; s++) {
        const f = (s + 0.5) / steps
        out.push({
          x: ax + dx * f,
          z: az + dz * f,
          tx,
          tz,
          nx,
          nz,
          trailIndex: ti,
          t: (accLen + segLen * f) / totalLen,
        })
      }
      accLen += segLen
    }
  }
  return out
}

function detectShoreUplandPoints(
  bounds: ParkBounds,
  inWaterOrShore: (x: number, z: number) => boolean,
  height: (x: number, z: number) => number,
): Point2[] {
  const out: Point2[] = []
  const pad = 12
  const step = 3.2
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [0.707, 0.707],
    [-0.707, 0.707],
    [0.707, -0.707],
    [-0.707, -0.707],
  ] as const

  for (let x = bounds.minX - pad; x <= bounds.maxX + pad; x += step) {
    for (let z = bounds.minZ - pad; z <= bounds.maxZ + pad; z += step) {
      if (inWaterOrShore(x, z)) continue
      let touchesWater = false
      for (let d = 0; d < dirs.length; d++) {
        const [ox, oz] = dirs[d]
        if (inWaterOrShore(x + ox * 3.8, z + oz * 3.8) || inWaterOrShore(x + ox * 6.8, z + oz * 6.8)) {
          touchesWater = true
          break
        }
      }
      if (!touchesWater) continue
      const y = height(x, z)
      if (Number.isFinite(y)) out.push({ x, z })
    }
  }
  return out
}

function sampleTerrainNormal(height: (x: number, z: number) => number, x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  const eps = 0.85
  const hx0 = height(x - eps, z)
  const hx1 = height(x + eps, z)
  const hz0 = height(x, z - eps)
  const hz1 = height(x, z + eps)
  const gx = Number.isFinite(hx1 - hx0) ? (hx1 - hx0) / (2 * eps) : 0
  const gz = Number.isFinite(hz1 - hz0) ? (hz1 - hz0) / (2 * eps) : 0
  return out.set(-gx, 1, -gz).normalize()
}

/**
 * Samples terrain height at center `(x, z)` and perimeter `(x ± rx, z ± rz)`
 * (plus cardinal axis points) to measure local vertical variation `maxY - minY`.
 */
function sampleHeightSpread(
  height: (x: number, z: number) => number,
  x: number,
  z: number,
  rx: number,
  rz = rx,
): number {
  const yc = height(x, z)
  if (!Number.isFinite(yc)) return Infinity
  let minY = yc
  let maxY = yc
  const offsets: readonly [number, number][] = [
    [-rx, -rz],
    [rx, -rz],
    [-rx, rz],
    [rx, rz],
    [-rx, 0],
    [rx, 0],
    [0, -rz],
    [0, rz],
  ]
  for (let i = 0; i < offsets.length; i++) {
    const [ox, oz] = offsets[i]
    const y = height(x + ox, z + oz)
    if (!Number.isFinite(y)) return Infinity
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return maxY - minY
}

function mergeColoredGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry()
  const posArrays: Float32Array[] = []
  const normArrays: Float32Array[] = []
  const uvArrays: Float32Array[] = []
  const colArrays: Float32Array[] = []
  const indices: number[] = []
  let offset = 0

  for (const g of parts) {
    const p = g.attributes.position as THREE.BufferAttribute
    const n = g.attributes.normal as THREE.BufferAttribute
    const u = g.attributes.uv as THREE.BufferAttribute
    const c = g.attributes.color as THREE.BufferAttribute
    posArrays.push(p.array as Float32Array)
    normArrays.push(n.array as Float32Array)
    uvArrays.push(u.array as Float32Array)
    colArrays.push(c.array as Float32Array)
    const idx = g.index
    if (idx) {
      for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + offset)
    } else {
      for (let i = 0; i < p.count; i++) indices.push(i + offset)
    }
    offset += p.count
  }

  const concat = (arrays: Float32Array[]) => {
    const total = arrays.reduce((sum, a) => sum + a.length, 0)
    const res = new Float32Array(total)
    let ptr = 0
    for (const a of arrays) {
      res.set(a, ptr)
      ptr += a.length
    }
    return res
  }

  out.setAttribute('position', new THREE.BufferAttribute(concat(posArrays), 3))
  out.setAttribute('normal', new THREE.BufferAttribute(concat(normArrays), 3))
  out.setAttribute('uv', new THREE.BufferAttribute(concat(uvArrays), 2))
  out.setAttribute('color', new THREE.BufferAttribute(concat(colArrays), 3))
  out.setIndex(indices)
  out.computeBoundingBox()
  out.computeBoundingSphere()
  return out
}

/**
 * Builds one lush ornamental grass tuft: 10 arched broad/slender blades + 2
 * golden feathery plume stalks, normalized to ~1.0m base height with linear
 * root-to-tip vertex colors.
 */
function buildTallGrassTuftGeometry(): THREE.BufferGeometry {
  const rand = mulberry32(9417)
  const parts: THREE.BufferGeometry[] = []
  const cRoot = new THREE.Color('#5a6732')
  const cMid = new THREE.Color('#9fa24c')
  const cTip = new THREE.Color('#e2c16a')
  const cOuterTip = new THREE.Color('#cf8e46')
  const cStalk = new THREE.Color('#949048')
  const cPlumeBase = new THREE.Color('#dec06d')
  const cPlumeTip = new THREE.Color('#faf0c8')
  const tmp = new THREE.Color()

  const applyVertexColors = (
    g: THREE.BufferGeometry,
    getColor: (yn: number, out: THREE.Color) => void,
    normMaxY: number,
  ) => {
    const pos = g.attributes.position as THREE.BufferAttribute
    const cols = new Float32Array(pos.count * 3)
    for (let v = 0; v < pos.count; v++) {
      const yn = clamp01(pos.getY(v) / normMaxY)
      getColor(yn, tmp)
      cols[v * 3] = tmp.r
      cols[v * 3 + 1] = tmp.g
      cols[v * 3 + 2] = tmp.b
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3))
  }

  // 10 arched blades (6 taller slender inner blades + 4 broader outer blades)
  for (let i = 0; i < 10; i++) {
    const isOuter = i >= 6
    const bladeH = isOuter ? 0.62 + rand() * 0.2 : 0.8 + rand() * 0.22
    const bladeW = isOuter ? 0.072 + rand() * 0.024 : 0.044 + rand() * 0.02
    const lean = isOuter ? 0.34 + rand() * 0.18 : 0.18 + rand() * 0.18
    const yaw = (i / 10) * Math.PI * 2 + (rand() - 0.5) * 0.42
    const ox = Math.cos(yaw) * (0.04 + rand() * 0.075)
    const oz = Math.sin(yaw) * (0.04 + rand() * 0.075)

    const blade = new THREE.PlaneGeometry(bladeW, bladeH, 1, 4)
    blade.translate(0, bladeH * 0.5, 0)
    applyVertexColors(
      blade,
      (yn, out) => {
        if (yn < 0.55) {
          out.copy(cRoot).lerp(cMid, yn / 0.55)
        } else {
          out.copy(cMid).lerp(isOuter ? cOuterTip : cTip, (yn - 0.55) / 0.45)
        }
      },
      bladeH,
    )

    const pos = blade.attributes.position as THREE.BufferAttribute
    for (let v = 0; v < pos.count; v++) {
      const y = pos.getY(v)
      const yn = clamp01(y / bladeH)
      const taper = Math.max(0, 1 - Math.pow(yn, 0.86)) * (1 + (1 - yn) * 0.24)
      pos.setX(v, pos.getX(v) * taper)
      pos.setZ(v, pos.getZ(v) + Math.pow(yn, 1.72) * lean)
      const droop = Math.max(0, yn - 0.55) / 0.45
      pos.setY(v, y - droop * droop * lean * (isOuter ? 0.24 : 0.12))
    }
    blade.computeVertexNormals()
    blade.rotateY(yaw)
    blade.translate(ox, 0, oz)
    parts.push(blade)
  }

  // 2 golden feathery plume stalks
  const basePlumeYaw = rand() * Math.PI * 2
  for (let p = 0; p < 2; p++) {
    const stalkH = p === 0 ? 1.03 : 1.12
    const lean = 0.21 + p * 0.07
    const yaw = basePlumeYaw + p * 2.55 + (rand() - 0.5) * 0.45
    const ox = Math.cos(yaw) * 0.03
    const oz = Math.sin(yaw) * 0.03

    const culm = new THREE.PlaneGeometry(0.022, stalkH, 1, 4)
    culm.translate(0, stalkH * 0.5, 0)
    applyVertexColors(
      culm,
      (yn, out) => {
        out.copy(cRoot).lerp(cStalk, Math.min(1, yn * 1.35))
      },
      stalkH,
    )
    const cPos = culm.attributes.position as THREE.BufferAttribute
    for (let v = 0; v < cPos.count; v++) {
      const y = cPos.getY(v)
      const yn = clamp01(y / stalkH)
      const droop = Math.max(0, yn - 0.62) / 0.38
      cPos.setX(v, cPos.getX(v) * (1 - yn * 0.35))
      cPos.setZ(v, Math.pow(yn, 1.7) * lean)
      cPos.setY(v, y - droop * droop * lean * 0.12)
    }
    culm.computeVertexNormals()
    culm.rotateY(yaw)
    culm.translate(ox, 0, oz)
    parts.push(culm)

    // Crossed feathery plume head aligned identically along the arched upper stalk spine
    const plumeMin = 0.65 * stalkH
    const plumeMax = 1.05 * stalkH
    const plumeLen = plumeMax - plumeMin
    for (let card = 0; card < 2; card++) {
      const plume = new THREE.PlaneGeometry(0.105, plumeLen, 1, 4)
      plume.translate(0, plumeMin + plumeLen * 0.5, 0)
      applyVertexColors(
        plume,
        (yn, out) => {
          const u = clamp01((yn * stalkH - plumeMin) / plumeLen)
          out.copy(cPlumeBase).lerp(cPlumeTip, u)
        },
        stalkH,
      )
      const pPos = plume.attributes.position as THREE.BufferAttribute
      for (let v = 0; v < pPos.count; v++) {
        const yRaw = pPos.getY(v)
        const u = clamp01((yRaw - plumeMin) / plumeLen)
        const env = Math.sin(Math.pow(u, 0.72) * Math.PI)
        const yn = clamp01(yRaw / stalkH)
        const spineZ = Math.pow(yn, 1.7) * lean
        const droop = Math.max(0, yn - 0.62) / 0.38
        const spineY = yRaw - droop * droop * lean * 0.12
        const halfW = pPos.getX(v) * (0.14 + 0.86 * env)
        if (card === 0) {
          pPos.setXYZ(v, halfW, spineY, spineZ)
        } else {
          pPos.setXYZ(v, 0, spineY, spineZ + halfW)
        }
      }
      plume.computeVertexNormals()
      plume.rotateY(yaw)
      plume.translate(ox, 0, oz)
      parts.push(plume)
    }
  }

  const merged = mergeColoredGeometries(parts)
  for (const part of parts) part.dispose()
  return merged
}

/** Organic rounded-top disc for dark shredded-bark mulch beds. */
function buildMulchBedGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.45, 0.52, 1, 16, 1)
  g.translate(0, 0.5, 0)
  const pos = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const ang = Math.atan2(z, x)
    const wobble = 1 + Math.sin(ang * 3 + 0.7) * 0.06 + Math.cos(ang * 5 - 0.4) * 0.04
    pos.setX(i, x * wobble)
    pos.setZ(i, z * wobble)
    if (y > 0.5 && Math.hypot(x, z) < 0.1) {
      pos.setY(i, 1.18)
    }
  }
  g.computeVertexNormals()
  return g
}

/** Organic dappled fallen autumn leaf-litter oval with vertex-colored center-to-edge variation. */
function buildLeafLitterGeometry(): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(0.5, 16)
  g.rotateX(-Math.PI / 2)
  const pos = g.attributes.position as THREE.BufferAttribute
  const cols = new Float32Array(pos.count * 3)
  const inner = new THREE.Color('#7f5940')
  const outer = new THREE.Color('#c89c78')
  const edge = new THREE.Color('#d9b98c')
  const tmp = new THREE.Color()

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const r = Math.hypot(x, z)
    const a = Math.atan2(z, x)
    const mod = r > 0.01 ? 1 + Math.sin(a * 3 + 0.4) * 0.12 + Math.cos(a * 5 - 1.1) * 0.08 : 1
    pos.setX(i, x * mod)
    pos.setZ(i, z * mod)

    const dapple = 0.5 + 0.5 * Math.sin(a * 7 + r * 9)
    if (r < 0.05) {
      tmp.copy(inner)
    } else {
      tmp.copy(outer).lerp(edge, dapple * 0.65)
    }
    cols[i * 3] = tmp.r
    cols[i * 3 + 1] = tmp.g
    cols[i * 3 + 2] = tmp.b
  }

  g.setAttribute('color', new THREE.BufferAttribute(cols, 3))
  g.computeVertexNormals()
  return g
}

const TrailTallGrass = memo(function TrailTallGrass({
  tufts,
  foliage,
}: {
  tufts: TuftSpec[]
  foliage: number
}) {
  // Keep trail borders lush under auto/medium quality while scaling cleanly to 0 if disabled.
  const density = foliage <= 0 ? 0 : Math.pow(clamp01(foliage), 0.42)
  const activeTufts = useMemo(() => {
    if (density >= 0.999) return tufts
    const keep = Math.round(tufts.length * density)
    if (keep <= 0) return []
    const stride = tufts.length / keep
    return Array.from({ length: keep }, (_, i) => tufts[Math.floor(i * stride)])
  }, [tufts, density])

  const meshRef = useRef<THREE.InstancedMesh>(null)
  const geometry = useMemo(() => buildTallGrassTuftGeometry(), [])
  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  const material = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.88,
      metalness: 0,
      side: THREE.DoubleSide,
      vertexColors: true,
    })
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = windUniforms.uTime
      shader.uniforms.uWind = windUniforms.uWind
      shader.uniforms.uFogFloor = fogUniforms.uFogFloor
      shader.uniforms.uFogLayer = fogUniforms.uFogLayer
      shader.uniforms.uFogGround = fogUniforms.uFogGround
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;
           uniform float uWind;
           varying vec3 vTgWorld;
           varying float vTgTip;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           {
             #ifdef USE_INSTANCING
               vec3 tgOrigin = instanceMatrix[3].xyz;
             #else
               vec3 tgOrigin = vec3( modelMatrix[3].xyz );
             #endif
             float tgH = max( transformed.y, 0.0 );
             float tgBend = pow( clamp( tgH / 1.15, 0.0, 1.0 ), 1.6 );
             float tgPhase = tgOrigin.x * 0.31 + tgOrigin.z * 0.27;
             float tgFront = dot( tgOrigin.xz, vec2( 0.105, 0.082 ) ) - uTime * 1.15;
             float tgWave = 0.5 + 0.5 * sin( tgFront );
             tgWave *= tgWave;
             float tgCross = sin( dot( tgOrigin.xz, vec2( -0.072, 0.12 ) ) - uTime * 0.58 );
             float tgFlutter = sin( uTime * 2.45 + tgPhase * 2.1 + tgH * 1.7 ) * 0.24;
             float tgGust = ( 0.34 + 0.92 * tgWave ) * ( 0.72 + 0.28 * tgCross ) + tgFlutter;
             float tgAmp = 0.17 * uWind * tgBend * tgH;
             transformed.x += tgGust * tgAmp * 0.88;
             transformed.z += ( tgGust * 0.52 + cos( uTime * 0.96 + tgPhase * 1.4 ) * 0.26 ) * tgAmp;
             transformed.y -= abs( tgGust * tgAmp ) * 0.14;
             vTgTip = clamp( tgH / 1.1, 0.0, 1.0 );
           }`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec4 tgW = vec4( transformed, 1.0 );
           #ifdef USE_INSTANCING
             tgW = instanceMatrix * tgW;
           #endif
           tgW = modelMatrix * tgW;
           vTgWorld = tgW.xyz;`,
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uFogFloor;
           uniform float uFogLayer;
           uniform float uFogGround;
           varying vec3 vTgWorld;
           varying float vTgTip;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `#include <opaque_fragment>
           {
             // Subtle warm backlit golden-hour sheen on sunlit plume tips
             vec3 tgV = normalize( cameraPosition - vTgWorld );
             vec3 tgN = normalize( transformNormalByInverseViewMatrix( nonPerturbedNormal, viewMatrix ) );
             float tgFres = pow( 1.0 - clamp( dot( tgN, tgV ), 0.0, 1.0 ), 2.6 );
             float tgFade = 1.0 - smoothstep( 18.0, 68.0, length( cameraPosition - vTgWorld ) );
             gl_FragColor.rgb += vec3( 1.0, 0.86, 0.58 ) * tgFres * ( 0.14 + 0.28 * vTgTip ) * tgFade;
           }`,
        )
        .replace(
          '#include <fog_fragment>',
          `#ifdef USE_FOG
             #ifdef FOG_EXP2
               float sbFog = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
             #else
               float sbFog = smoothstep( fogNear, fogFar, vFogDepth );
             #endif
             float sbAlt = clamp( ( vTgWorld.y - uFogFloor ) / max( uFogLayer, 0.001 ), 0.0, 1.0 );
             float sbLayer = exp( -sbAlt * 2.6 );
             sbFog = clamp(
               sbFog * mix( 1.0 - uFogGround * 0.5, 1.0, sbLayer )
                 + ( 1.0 - sbFog ) * sbFog * sbLayer * uFogGround * 2.0,
               0.0, 1.0
             );
             gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, sbFog );
           #endif`,
        )
    }
    mat.customProgramCacheKey = () => 'park-trail-tall-grass-v2'
    return mat
  }, [])
  useLayoutEffect(() => () => material.dispose(), [material])

  useLayoutEffect(() => {
    const mesh = meshRef.current
    if (!mesh || activeTufts.length === 0) return
    const dummy = new THREE.Object3D()
    const col = new THREE.Color()

    for (let i = 0; i < activeTufts.length; i++) {
      const it = activeTufts[i]
      dummy.position.set(it.x, it.y - 0.04, it.z)
      dummy.rotation.set(it.tiltX, it.rotY, it.tiltZ)
      dummy.scale.set(it.scaleW, it.scaleH, it.scaleW)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      mesh.setColorAt(i, col.set(it.color))
    }

    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage)
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingBox()
    mesh.computeBoundingSphere()
    if (mesh.boundingSphere) mesh.boundingSphere.radius += 1.6
  }, [activeTufts])

  if (activeTufts.length === 0) return null
  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, activeTufts.length]}
      geometry={geometry}
      material={material}
      receiveShadow
      castShadow={false}
    />
  )
})

const ParkLandscapingProps = memo(function ParkLandscapingProps({
  mulchBeds,
  leafLitters,
  bollards,
  receptacles,
  ornaments,
  height,
}: {
  mulchBeds: MulchBedSpec[]
  leafLitters: LeafLitterSpec[]
  bollards: BollardSpec[]
  receptacles: ReceptacleSpec[]
  ornaments: OrnamentSpec[]
  height: (x: number, z: number) => number
}) {
  const mulchRef = useRef<THREE.InstancedMesh>(null)
  const leafRef = useRef<THREE.InstancedMesh>(null)
  const bollardPostRef = useRef<THREE.InstancedMesh>(null)
  const bollardBandRef = useRef<THREE.InstancedMesh>(null)
  const binBodyRef = useRef<THREE.InstancedMesh>(null)
  const binHoodRef = useRef<THREE.InstancedMesh>(null)
  const ornFoliageRef = useRef<THREE.InstancedMesh>(null)
  const ornBloomRef = useRef<THREE.InstancedMesh>(null)

  const heightRef = useRef(height)
  heightRef.current = height

  const mulchGeo = useMemo(() => buildMulchBedGeometry(), [])
  const leafGeo = useMemo(() => buildLeafLitterGeometry(), [])

  const mats = useMemo(
    () => ({
      mulch: storybook({ color: '#ffffff', roughness: 0.98, rim: 0.08, gradient: 0.22 }).clone(),
      leaf: new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.96,
        metalness: 0,
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
      bollardPost: storybook({ color: '#ffffff', roughness: 0.92, rim: 0.18, gradient: 0.24 }).clone(),
      bollardBand: storybook({ color: '#ffffff', roughness: 0.55, metalness: 0.15, rim: 0.35 }).clone(),
      binBody: storybook({ color: '#213b2c', roughness: 0.72, metalness: 0.14, rim: 0.24 }).clone(),
      binHood: storybook({ color: '#172b20', roughness: 0.65, metalness: 0.18, rim: 0.26 }).clone(),
      ornFoliage: storybook({ color: '#ffffff', roughness: 0.9, rim: 0.26, gradient: 0.28 }).clone(),
      ornBloom: storybook({ color: '#ffffff', roughness: 0.76, rim: 0.38, gradient: 0.16 }).clone(),
    }),
    [],
  )

  useLayoutEffect(
    () => () => {
      mulchGeo.dispose()
      leafGeo.dispose()
      Object.values(mats).forEach((m) => m.dispose())
    },
    [mulchGeo, leafGeo, mats],
  )

  useLayoutEffect(() => {
    const hFn = heightRef.current
    const d = new THREE.Object3D()
    const col = new THREE.Color()

    const prepMesh = (mesh: THREE.InstancedMesh | null) => {
      if (!mesh) return
      mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage)
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingBox()
      mesh.computeBoundingSphere()
    }

    if (mulchRef.current && mulchBeds.length > 0) {
      const m = mulchRef.current
      for (let i = 0; i < mulchBeds.length; i++) {
        const b = mulchBeds[i]
        d.position.set(b.x, b.y - 0.015, b.z)
        if (b.slopeAlign) {
          sampleTerrainNormal(hFn, b.x, b.z, _norm)
          _slopeQ.setFromUnitVectors(_up, _norm)
          _yawQ.setFromAxisAngle(_up, b.rotY)
          d.quaternion.copy(_slopeQ).multiply(_yawQ)
        } else {
          d.rotation.set(0, b.rotY, 0)
        }
        d.scale.set(b.rx * 2, b.ry, b.rz * 2)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
        m.setColorAt(i, col.set(b.color))
      }
      prepMesh(m)
    }

    if (leafRef.current && leafLitters.length > 0) {
      const m = leafRef.current
      for (let i = 0; i < leafLitters.length; i++) {
        const l = leafLitters[i]
        d.position.set(l.x, l.y + 0.022, l.z)
        sampleTerrainNormal(hFn, l.x, l.z, _norm)
        _slopeQ.setFromUnitVectors(_up, _norm)
        _yawQ.setFromAxisAngle(_up, l.rotY)
        d.quaternion.copy(_slopeQ).multiply(_yawQ)
        d.scale.set(l.rx * 2, 1, l.rz * 2)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
        m.setColorAt(i, col.set(l.color))
      }
      prepMesh(m)
    }

    const cols: Collider[] = []

    if (bollardPostRef.current && bollardBandRef.current && bollards.length > 0) {
      const posts = bollardPostRef.current
      const bands = bollardBandRef.current
      for (let i = 0; i < bollards.length; i++) {
        const b = bollards[i]
        d.position.set(b.x, b.y + 0.44, b.z)
        d.rotation.set(0, b.rotY, 0)
        d.scale.set(0.15, 0.92, 0.15)
        d.updateMatrix()
        posts.setMatrixAt(i, d.matrix)
        col.set('#5c422d').multiplyScalar(b.shade)
        posts.setColorAt(i, col)

        d.position.set(b.x, b.y + 0.76, b.z)
        d.rotation.set(0, b.rotY, 0)
        d.scale.set(0.165, 0.1, 0.165)
        d.updateMatrix()
        bands.setMatrixAt(i, d.matrix)
        bands.setColorAt(i, col.set(b.markerColor))

        cols.push({ kind: 'circle', x: b.x, z: b.z, r: 0.18, noCam: true })
      }
      prepMesh(posts)
      prepMesh(bands)
    }

    if (binBodyRef.current && binHoodRef.current && receptacles.length > 0) {
      const bodies = binBodyRef.current
      const hoods = binHoodRef.current
      for (let i = 0; i < receptacles.length; i++) {
        const r = receptacles[i]
        d.position.set(r.x, r.y + 0.46, r.z)
        d.rotation.set(0, r.rotY, 0)
        d.scale.set(0.52, 0.92, 0.52)
        d.updateMatrix()
        bodies.setMatrixAt(i, d.matrix)

        d.position.set(r.x, r.y + 0.99, r.z)
        d.rotation.set(0.12, r.rotY, 0)
        d.scale.set(0.56, 0.18, 0.56)
        d.updateMatrix()
        hoods.setMatrixAt(i, d.matrix)

        cols.push({ kind: 'circle', x: r.x, z: r.z, r: 0.36, noCam: true })
      }
      prepMesh(bodies)
      prepMesh(hoods)
    }

    if (ornFoliageRef.current && ornBloomRef.current && ornaments.length > 0) {
      const fMesh = ornFoliageRef.current
      const bMesh = ornBloomRef.current
      for (let i = 0; i < ornaments.length; i++) {
        const o = ornaments[i]
        d.position.set(o.x, o.y + 0.16 * o.scale, o.z)
        d.rotation.set(0, o.rotY, 0)
        d.scale.set(0.62 * o.scale, 0.36 * o.scale, 0.58 * o.scale)
        d.updateMatrix()
        fMesh.setMatrixAt(i, d.matrix)
        fMesh.setColorAt(i, col.set(o.foliageColor))

        d.position.set(
          o.x + Math.sin(o.rotY) * 0.06 * o.scale,
          o.y + 0.34 * o.scale,
          o.z + Math.cos(o.rotY) * 0.06 * o.scale,
        )
        d.rotation.set(0.1, o.rotY * 1.4, 0)
        d.scale.set(0.32 * o.scale, 0.25 * o.scale, 0.3 * o.scale)
        d.updateMatrix()
        bMesh.setMatrixAt(i, d.matrix)
        bMesh.setColorAt(i, col.set(o.bloomColor))
      }
      prepMesh(fMesh)
      prepMesh(bMesh)
    }

    if (cols.length > 0) {
      runtime.colliders.push(...cols)
      return () => {
        runtime.colliders = runtime.colliders.filter((c) => !cols.includes(c))
      }
    }
  }, [mulchBeds, leafLitters, bollards, receptacles, ornaments])

  return (
    <group>
      {mulchBeds.length > 0 && (
        <instancedMesh
          ref={mulchRef}
          args={[undefined, undefined, mulchBeds.length]}
          geometry={mulchGeo}
          material={mats.mulch}
          receiveShadow
          castShadow={false}
        />
      )}
      {leafLitters.length > 0 && (
        <instancedMesh
          ref={leafRef}
          args={[undefined, undefined, leafLitters.length]}
          geometry={leafGeo}
          material={mats.leaf}
          receiveShadow
          castShadow={false}
        />
      )}
      {bollards.length > 0 && (
        <>
          <instancedMesh
            ref={bollardPostRef}
            args={[undefined, undefined, bollards.length]}
            geometry={geo.softBox(0.14)}
            material={mats.bollardPost}
            castShadow
            receiveShadow
          />
          <instancedMesh
            ref={bollardBandRef}
            args={[undefined, undefined, bollards.length]}
            geometry={geo.box()}
            material={mats.bollardBand}
            castShadow={false}
            receiveShadow
          />
        </>
      )}
      {receptacles.length > 0 && (
        <>
          <instancedMesh
            ref={binBodyRef}
            args={[undefined, undefined, receptacles.length]}
            geometry={geo.softBox(0.08)}
            material={mats.binBody}
            castShadow
            receiveShadow
          />
          <instancedMesh
            ref={binHoodRef}
            args={[undefined, undefined, receptacles.length]}
            geometry={geo.softBox(0.08)}
            material={mats.binHood}
            castShadow
            receiveShadow
          />
        </>
      )}
      {ornaments.length > 0 && (
        <>
          <instancedMesh
            ref={ornFoliageRef}
            args={[undefined, undefined, ornaments.length]}
            geometry={geo.blob()}
            material={mats.ornFoliage}
            castShadow={false}
            receiveShadow
          />
          <instancedMesh
            ref={ornBloomRef}
            args={[undefined, undefined, ornaments.length]}
            geometry={geo.blob()}
            material={mats.ornBloom}
            castShadow={false}
            receiveShadow
          />
        </>
      )}
    </group>
  )
})

/**
 * Dense, sightline-breaking Ty Warner Park vegetation & landscaping system:
 * trailside ornamental fountain grasses, multi-chamber woodland tree groves,
 * dense undergrowth, and instanced real-world park landscaping details.
 */
export const ParkVegetation = memo(function ParkVegetation({
  palette,
  trails,
  height,
  onParkPath,
  inWaterOrShore,
  inHardscapeZone,
  mainGate,
  gateArchX,
  volleyballPos,
  pavilionPos,
  clockPos,
  gazeboPos,
  playgroundPos,
  sprayParkPos,
  hill,
  canopyPalette,
  scale = 0.68,
}: ParkVegetationProps) {
  const { foliage } = useQualityProfile().profile

  // Keep latest callback props in a ref so re-renders from parent UI/waypoint state
  // never rebuild static InstancedMeshes or scatter fields mid-walk.
  const fnRef = useRef({
    height,
    onParkPath,
    inWaterOrShore,
    inHardscapeZone,
    trails,
  })
  fnRef.current = {
    height,
    onParkPath,
    inWaterOrShore,
    inHardscapeZone,
    trails,
  }

  const trailsSignature = useMemo(
    () =>
      trails
        .map((t) => {
          const first = t[0]
          const last = t[t.length - 1]
          return `${t.length}:${first ? `${first[0].toFixed(1)},${first[1].toFixed(1)}` : ''}:${last ? `${last[0].toFixed(1)},${last[1].toFixed(1)}` : ''}`
        })
        .join('|'),
    [trails],
  )

  const layoutKey = [
    scale.toFixed(4),
    mainGate[0].toFixed(2),
    mainGate[1].toFixed(2),
    gateArchX.toFixed(2),
    volleyballPos[0].toFixed(2),
    volleyballPos[1].toFixed(2),
    pavilionPos[0].toFixed(2),
    pavilionPos[1].toFixed(2),
    clockPos[0].toFixed(2),
    clockPos[1].toFixed(2),
    gazeboPos[0].toFixed(2),
    gazeboPos[1].toFixed(2),
    playgroundPos[0].toFixed(2),
    playgroundPos[1].toFixed(2),
    sprayParkPos[0].toFixed(2),
    sprayParkPos[1].toFixed(2),
    hill.x.toFixed(2),
    hill.z.toFixed(2),
    hill.radius.toFixed(2),
    hill.height.toFixed(2),
    trailsSignature,
  ].join(';')

  const computed = useMemo(() => {
    const s = scale
    const {
      height: hFn,
      onParkPath: onPathFn,
      inWaterOrShore: inWaterFn,
      inHardscapeZone: inHardFn,
      trails: trailList,
    } = fnRef.current

    const rand = mulberry32(4711)
    const bounds = computeParkBounds(trailList, hill, s)
    const trailSamples = sampleTrails(trailList, 0.7)
    const shorePoints = detectShoreUplandPoints(bounds, inWaterFn, hFn)

    const shoreGrid = new SpatialGrid2D(5.5)
    for (let i = 0; i < shorePoints.length; i++) {
      shoreGrid.add(shorePoints[i].x, shorePoints[i].z)
    }

    // Immediate Spawn -> Gate -> Left Volleyball / Right Pavilion sightline box
    const gateMinX = mainGate[0] - 8 * s
    const plazaMaxX = Math.max(volleyballPos[0], pavilionPos[0]) + 18 * s
    const plazaMinZ = Math.min(volleyballPos[1], mainGate[1]) - 15 * s
    const plazaMaxZ = Math.max(pavilionPos[1], mainGate[1]) + 12 * s
    const inPlazaSightline = (x: number, z: number) =>
      x >= gateMinX && x <= plazaMaxX && z >= plazaMinZ && z <= plazaMaxZ

    // Sled Hill SE lookout slope clear zone
    const inHillLookoutSlope = (x: number, z: number) => {
      const dxH = x - hill.x
      const dzH = z - hill.z
      if (Math.hypot(dxH, dzH) < Math.max(9.5, 13.5 * s)) return true
      return dxH > -6 * s && dxH < hill.radius * 0.96 && dzH > -6 * s && dzH < hill.radius * 0.96
    }

    const inWestGateOpening = (x: number, z: number) =>
      x < mainGate[0] + 6 * s && Math.abs(z - mainGate[1]) < Math.max(15, 22 * s)

    const inBridgeToHillSightline = (x: number, z: number) => {
      const ax = -51.0
      const az = 53.25
      const vx = hill.x - ax
      const vz = hill.z - az
      const lenSq = vx * vx + vz * vz
      const t = lenSq > 1e-6 ? THREE.MathUtils.clamp(((x - ax) * vx + (z - az) * vz) / lenSq, 0, 1) : 0
      const px = ax + vx * t
      const pz = az + vz * t
      const dx = x - px
      const dz = z - pz
      return dx * dx + dz * dz < 17 * 17
    }

    const nearLandmark = (x: number, z: number, minDist = 4.6) =>
      Math.hypot(x - clockPos[0], z - clockPos[1]) < minDist ||
      Math.hypot(x - gazeboPos[0], z - gazeboPos[1]) < minDist + 1.1 ||
      Math.hypot(x - playgroundPos[0], z - playgroundPos[1]) < minDist + 0.4 ||
      Math.hypot(x - sprayParkPos[0], z - sprayParkPos[1]) < minDist + 0.4 ||
      Math.hypot(x - pavilionPos[0], z - pavilionPos[1]) < minDist ||
      Math.hypot(x - volleyballPos[0], z - volleyballPos[1]) < minDist

    // ── 1. Sightline-Breaking Woodland Groves (~460 deterministic trees) ───
    const perimeterTrees: TreeSpec[] = []
    const interiorTrees: TreeSpec[] = []
    const treeGrid = new SpatialGrid2D(4.0)

    const canPlaceTree = (x: number, z: number, spacing: number): number | null => {
      if (onPathFn(x, z, 4.35)) return null
      if (inWaterFn(x, z)) return null
      if (inHardFn(x, z)) return null
      if (nearLandmark(x, z, 4.6)) return null
      if (inPlazaSightline(x, z)) return null
      if (inWestGateOpening(x, z)) return null
      if (inHillLookoutSlope(x, z)) return null
      if (inBridgeToHillSightline(x, z)) return null
      if (treeGrid.hasWithin(x, z, spacing)) return null
      const y = hFn(x, z)
      return Number.isFinite(y) ? y : null
    }

    const addPerimeterTree = (
      x: number,
      z: number,
      treeScale: number,
      style: TreeStyle,
      spacing = 3.2,
    ): boolean => {
      if (perimeterTrees.length >= 242) return false
      const y = canPlaceTree(x, z, spacing)
      if (y === null) return false
      treeGrid.add(x, z)
      perimeterTrees.push({
        x,
        z,
        y,
        scale: THREE.MathUtils.clamp(treeScale, 0.95, 2.05),
        rotation: rand() * Math.PI * 2,
        style,
      })
      return true
    }

    const addInteriorTree = (
      x: number,
      z: number,
      treeScale: number,
      style: TreeStyle,
      spacing = 3.1,
    ): boolean => {
      if (interiorTrees.length >= 224) return false
      const y = canPlaceTree(x, z, spacing)
      if (y === null) return false
      treeGrid.add(x, z)
      interiorTrees.push({
        x,
        z,
        y,
        scale: THREE.MathUtils.clamp(treeScale, 0.95, 2.05),
        rotation: rand() * Math.PI * 2,
        style,
      })
      return true
    }

    const pickWoodlandStyle = (r: number): TreeStyle => {
      if (r < 0.28) return 'pine'
      if (r < 0.5) return 'roadside'
      if (r < 0.6) return 'willow'
      return 'round'
    }

    // 1A. Interior Chamber 1: Woodland buffer East of Entrance/Pavilion/Volleyball plaza
    // framing the curved promenade toward Spray Park & Clock Tower
    const bufMinX = plazaMaxX + 2.5 * s
    const bufMaxX = sprayParkPos[0] - 8.0 * s
    const bufMinZ = Math.min(volleyballPos[1], sprayParkPos[1]) - 36 * s
    const bufMaxZ = Math.max(pavilionPos[1], mainGate[1]) + 22 * s
    let attempts = 0
    while (interiorTrees.length < 48 && attempts < 700) {
      attempts++
      const x = bufMinX + rand() * Math.max(12, bufMaxX - bufMinX)
      const z = bufMinZ + rand() * Math.max(20, bufMaxZ - bufMinZ)
      const st = rand() < 0.34 ? 'pine' : rand() < 0.58 ? 'round' : 'roadside'
      addInteriorTree(x, z, 1.05 + rand() * 0.9, st, 3.0)
    }

    // 1B. Interior Chamber 2: Thick conifer + oak copses around Sled Hill W/N/E shoulders & base curve
    const hillTarget = interiorTrees.length + 46
    attempts = 0
    while (interiorTrees.length < hillTarget && attempts < 850) {
      attempts++
      const ang = rand() * Math.PI * 2
      const onBaseCurve = rand() < 0.42
      const r = onBaseCurve
        ? hill.radius * (0.96 + rand() * 0.44)
        : hill.radius * (0.36 + rand() * 0.62)
      const x = hill.x + Math.cos(ang) * r
      const z = hill.z + Math.sin(ang) * r
      const st: TreeStyle = rand() < 0.56 ? 'pine' : rand() < 0.8 ? 'round' : 'roadside'
      addInteriorTree(x, z, 1.0 + rand() * 0.95, st, 2.9)
    }

    // 1C. Interior Chamber 3: Pond-edge willows & birches just upland of shore
    const pondTarget = interiorTrees.length + 34
    if (shorePoints.length > 0) {
      attempts = 0
      while (interiorTrees.length < pondTarget && attempts < 550) {
        attempts++
        const sp = shorePoints[Math.floor(rand() * shorePoints.length)]
        const x = sp.x + (rand() - 0.5) * 4.5
        const z = sp.z + (rand() - 0.5) * 4.5
        const st: TreeStyle = rand() < 0.65 ? 'willow' : 'roadside'
        addInteriorTree(x, z, 1.0 + rand() * 0.85, st, 3.3)
      }
    }

    // 1D. Interior Chamber 4A: Mid-park sightline dividers framing Clock Tower, Playground & Gazebo
    const chamber4aTarget = interiorTrees.length + 26
    const midMinX = sprayParkPos[0] - 4 * s
    const midMaxX = gazeboPos[0] + 18 * s
    const midMinZ = Math.min(gazeboPos[1], playgroundPos[1]) - 30 * s
    const midMaxZ = Math.max(clockPos[1], sprayParkPos[1]) + 28 * s
    attempts = 0
    while (interiorTrees.length < chamber4aTarget && attempts < 650) {
      attempts++
      const x = midMinX + rand() * Math.max(16, midMaxX - midMinX)
      const z = midMinZ + rand() * Math.max(20, midMaxZ - midMinZ)
      addInteriorTree(x, z, 1.0 + rand() * 0.95, pickWoodlandStyle(rand()), 3.4)
    }

    // 1E. Interior Chamber 4B: Trailside shade trees along Loop, North Trail, South Pond Trail & Promenade
    const shadePool = trailSamples.filter(
      (pt) => pt.trailIndex === 0 || pt.trailIndex === 1 || pt.trailIndex === 2 || pt.trailIndex === 4 || pt.trailIndex === 8,
    )
    attempts = 0
    while (interiorTrees.length < 220 && attempts < 2200 && shadePool.length > 0) {
      attempts++
      const pt = shadePool[Math.floor(rand() * shadePool.length)]
      const side = rand() < 0.5 ? -1 : 1
      const offset = 4.6 + rand() * 8.0
      const x = pt.x + pt.nx * side * offset + (rand() - 0.5) * 1.4
      const z = pt.z + pt.nz * side * offset + (rand() - 0.5) * 1.4
      addInteriorTree(x, z, 0.95 + rand() * 1.05, pickWoodlandStyle(rand()), 3.4)
    }

    // Fallback interior copses if any trail pockets had tight exclusions
    attempts = 0
    while (interiorTrees.length < 220 && attempts < 1400) {
      attempts++
      const x = bounds.cx + (rand() - 0.5) * bounds.spanX * 0.86
      const z = bounds.cz + (rand() - 0.5) * bounds.spanZ * 0.86
      addInteriorTree(x, z, 0.98 + rand() * 0.95, pickWoodlandStyle(rand()), 3.5)
    }

    // 1E. Perimeter Screening Ring 1 & 2 (castShadow={false}) wrapping Burr Oak West, N, S, East outfield
    const rx = bounds.spanX * 0.5
    const rz = bounds.spanZ * 0.5
    for (let ring = 0; ring < 2; ring++) {
      const count = ring === 0 ? 84 : 78
      for (let j = 0; j < count; j++) {
        const a = (j / count) * Math.PI * 2 + (rand() - 0.5) * 0.045
        const radialPad = ring === 0 ? 4.5 + rand() * 8.5 : 13.5 + rand() * 13.0
        const x = bounds.cx + Math.cos(a) * (rx + radialPad)
        const z = bounds.cz + Math.sin(a) * (rz + radialPad)
        const st: TreeStyle = j % 3 === 0 ? 'pine' : j % 5 === 0 ? 'roadside' : 'round'
        addPerimeterTree(x, z, 1.1 + rand() * 0.95, st, 3.2)
      }
    }

    // 1F. Sled Hill outer NW/W/N woodland backdrop (castShadow={false})
    attempts = 0
    const hillBackdropGoal = Math.min(240, perimeterTrees.length + 38)
    while (perimeterTrees.length < hillBackdropGoal && attempts < 600) {
      attempts++
      const ang = Math.PI * 0.72 + rand() * Math.PI * 1.15
      const r = hill.radius * (0.62 + rand() * 0.85)
      const x = hill.x + Math.cos(ang) * r
      const z = hill.z + Math.sin(ang) * r
      addPerimeterTree(x, z, 1.15 + rand() * 0.9, rand() < 0.55 ? 'pine' : 'round', 3.1)
    }

    // 1G. Deep interior sightline-blocking backdrop clusters between major park zones
    attempts = 0
    while (perimeterTrees.length < 240 && attempts < 1400) {
      attempts++
      const x = bounds.cx + (rand() - 0.5) * (bounds.spanX + 26)
      const z = bounds.cz + (rand() - 0.5) * (bounds.spanZ + 26)
      // Bias away from the immediate open center lawn to act as deeper screening groves
      const nearEdge =
        Math.abs(x - bounds.cx) > rx * 0.52 ||
        Math.abs(z - bounds.cz) > rz * 0.52 ||
        x > clockPos[0] + 18 * s
      if (!nearEdge && rand() < 0.65) continue
      addPerimeterTree(x, z, 1.0 + rand() * 1.02, pickWoodlandStyle(rand()), 3.4)
    }

    // ── 2. Tall Ornamental Grasses ALONG ALL TRAILS & Landscaping Rings ─────
    const tuftGrid = new SpatialGrid2D(1.5)
    const ringTufts: TuftSpec[] = []
    const trailTufts: TuftSpec[] = []

    const tryAddTuft = (target: TuftSpec[], x: number, z: number, minSep: number): boolean => {
      if (onPathFn(x, z, 2.2)) return false
      if (inWaterFn(x, z)) return false
      if (inHardFn(x, z)) return false
      if (inHillLookoutSlope(x, z)) return false
      if (tuftGrid.hasWithin(x, z, minSep)) return false
      const y = hFn(x, z)
      if (!Number.isFinite(y)) return false

      tuftGrid.add(x, z)
      const patch = Math.sin(x * 0.16 + z * 0.14) * 0.5 + 0.5
      const idx = Math.floor((patch * 0.55 + rand() * 0.45) * TALL_GRASS_PALETTE.length) % TALL_GRASS_PALETTE.length
      target.push({
        x,
        z,
        y,
        rotY: rand() * Math.PI * 2,
        tiltX: (rand() - 0.5) * 0.09,
        tiltZ: (rand() - 0.5) * 0.09,
        scaleH: 0.78 + rand() * 0.74,
        scaleW: 0.84 + rand() * 0.44,
        color: TALL_GRASS_PALETTE[idx],
      })
      return true
    }

    const addRingTufts = (cx0: number, cz0: number, minR: number, maxR: number, count: number) => {
      let placed = 0
      for (let i = 0; i < count * 5 && placed < count; i++) {
        // Golden-angle spiral ensures 360-degree coverage even when early slots accept.
        const a = i * 2.399963 + rand() * 0.4
        const r = minR + rand() * (maxR - minR)
        if (tryAddTuft(ringTufts, cx0 + Math.cos(a) * r, cz0 + Math.sin(a) * r, 0.52)) placed++
      }
    }

    // Gate archway & entrance beds
    addRingTufts(gateArchX + 3.0 * s, mainGate[1], 3.8 * s, 16.5 * s, 70)
    // Clock Tower garden ring
    addRingTufts(clockPos[0], clockPos[1], 2.8 * s, 10.5 * s, 60)
    // Gazebo ornamental border ring
    addRingTufts(gazeboPos[0], gazeboPos[1], 4.2 * s, 12.0 * s, 64)
    // Pavilion lawn border ring
    addRingTufts(pavilionPos[0], pavilionPos[1], 9.0 * s, 21.5 * s, 68)
    // Spray Park apron ring
    addRingTufts(sprayParkPos[0], sprayParkPos[1], 9.5 * s, 19.5 * s, 68)
    // Sled Hill lower flanks (`r >= 0.62 * radius`; SE summit/lookout skipped via tryAddTuft)
    addRingTufts(hill.x, hill.z, hill.radius * 0.62, hill.radius * 1.06, 130)

    // Both shoulders of every trail polyline (`step ~0.7m`, offset `2.35m..5.0m`)
    for (let i = 0; i < trailSamples.length; i++) {
      const pt = trailSamples[i]
      for (const side of [-1, 1] as const) {
        if (rand() < 0.14) continue
        const off = 2.35 + Math.pow(rand(), 1.35) * 2.65
        const along = (rand() - 0.5) * 0.55
        const x = pt.x + pt.nx * side * off + pt.tx * along
        const z = pt.z + pt.nz * side * off + pt.tx * along * 0.3
        tryAddTuft(trailTufts, x, z, 0.54)
      }
    }

    const maxTrailTufts = Math.max(1200, 3050 - ringTufts.length)
    const chosenTrailTufts =
      trailTufts.length <= maxTrailTufts
        ? trailTufts
        : Array.from(
            { length: maxTrailTufts },
            (_, i) => trailTufts[Math.floor((i * trailTufts.length) / maxTrailTufts)],
          )
    const tufts = [...ringTufts, ...chosenTrailTufts]

    // ── 3. Real-World Landscaping Props ────────────────────────────────────
    const mulchBeds: MulchBedSpec[] = []
    const leafLitters: LeafLitterSpec[] = []
    const bollards: BollardSpec[] = []
    const receptacles: ReceptacleSpec[] = []
    const ornaments: OrnamentSpec[] = []

    const kioskX = gateArchX + 5.2
    const kioskZ = mainGate[1] - 4.5

    const addMulchBed = (
      x: number,
      z: number,
      rx: number,
      rz: number,
      ry = 0.06,
      slopeAlign = false,
      skipPathCheck = false,
    ) => {
      if (!skipPathCheck && onPathFn(x, z, 1.85)) return
      if (inWaterFn(x, z) || inHardFn(x, z)) return
      if (sampleHeightSpread(hFn, x, z, rx, rz) > (slopeAlign ? 0.16 : 0.28)) return
      const y = hFn(x, z)
      if (!Number.isFinite(y)) return
      mulchBeds.push({
        x,
        y,
        z,
        rx,
        ry,
        rz,
        rotY: rand() * Math.PI * 2,
        color: MULCH_PALETTE[Math.floor(rand() * MULCH_PALETTE.length)],
        slopeAlign,
      })
    }

    const addOrnamentCluster = (cx0: number, cz0: number, count: number, minR: number, maxR: number, sc = 1.0) => {
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.45
        const r = minR + rand() * (maxR - minR)
        const ox = cx0 + Math.cos(a) * r
        const oz = cz0 + Math.sin(a) * r
        if (onPathFn(ox, oz, 1.8) || inWaterFn(ox, oz) || inHardFn(ox, oz)) continue
        if (Math.abs(ox - kioskX) < 0.65 && Math.abs(oz - kioskZ) < 1.05) continue
        const oy = hFn(ox, oz)
        if (!Number.isFinite(oy)) continue
        ornaments.push({
          x: ox,
          y: oy,
          z: oz,
          scale: sc * (0.78 + rand() * 0.46),
          rotY: rand() * Math.PI * 2,
          foliageColor: ORNAMENT_FOLIAGE_PALETTE[i % ORNAMENT_FOLIAGE_PALETTE.length],
          bloomColor: ORNAMENT_BLOOM_PALETTE[(i + Math.floor(rand() * 3)) % ORNAMENT_BLOOM_PALETTE.length],
        })
      }
    }

    // Gate pier mulch beds & ornamental flowers
    for (const side of [-1, 1] as const) {
      const gx = gateArchX + 1.2
      const gz = mainGate[1] + side * 5.6
      addMulchBed(gx, gz, 2.2, 1.6, 0.055, false, false)
      addOrnamentCluster(gx, gz, 7, 0.25, 1.35, 1.05)

      const gx2 = gateArchX + 4.8
      const gz2 = mainGate[1] + side * 4.7
      addMulchBed(gx2, gz2, 1.5, 1.3, 0.05, false, false)
      addOrnamentCluster(gx2, gz2, 5, 0.2, 1.0, 0.95)
    }

    // Clock Tower mulch collar & ornamental flowerbeds (hugging just outside stone curb)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3
      const bx = clockPos[0] + Math.cos(a) * 3.85
      const bz = clockPos[1] + Math.sin(a) * 3.85
      addMulchBed(bx, bz, 1.05, 0.9, 0.055, false, false)
      addOrnamentCluster(bx, bz, 4, 0.15, 0.8, 0.95)
    }

    // Gazebo perimeter mulch pockets & ornamental flowerbeds
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.52
      const bx = gazeboPos[0] + Math.cos(a) * 4.75
      const bz = gazeboPos[1] + Math.sin(a) * 4.75
      addMulchBed(bx, bz, 1.1, 0.85, 0.055, false, false)
      addOrnamentCluster(bx, bz, 4, 0.15, 0.78, 0.9)
    }

    // Pavilion front corner ornamental beds
    for (const dx of [-10.5 * s, 10.5 * s]) {
      const bx = pavilionPos[0] + dx
      const bz = pavilionPos[1] - 7.8
      addMulchBed(bx, bz, 1.6, 1.15, 0.05, false, false)
      addOrnamentCluster(bx, bz, 5, 0.15, 1.0, 0.95)
    }

    // Grove base bark mulch discs & dappled autumn leaf-litter ovals beneath trees (level ground only)
    const allTrees = [...interiorTrees, ...perimeterTrees]
    for (let i = 0; i < allTrees.length; i++) {
      const tr = allTrees[i]
      const trScale = tr.scale ?? 1
      if (i % 3 === 0 && mulchBeds.length < 130) {
        const mx = tr.x + (rand() - 0.5) * 0.4
        const mz = tr.z + (rand() - 0.5) * 0.4
        const mrx = (1.3 + rand() * 0.8) * Math.min(1.3, trScale)
        const mrz = (1.2 + rand() * 0.8) * Math.min(1.3, trScale)
        addMulchBed(mx, mz, mrx, mrz, 0.045, true, false)
      }
      if (i % 2 === 0 && leafLitters.length < 220) {
        const lx = tr.x + (rand() - 0.5) * 1.6
        const lz = tr.z + (rand() - 0.5) * 1.6
        const lrx = Math.min(1.5, (0.75 + rand() * 0.48) * Math.min(1.25, trScale))
        const lrz = Math.min(1.5, (0.62 + rand() * 0.44) * Math.min(1.25, trScale))
        if (
          !onPathFn(lx, lz, 2.2) &&
          !inWaterFn(lx, lz) &&
          !inHardFn(lx, lz) &&
          sampleHeightSpread(hFn, lx, lz, lrx, lrz) <= 0.16
        ) {
          const ly = hFn(lx, lz)
          if (Number.isFinite(ly)) {
            leafLitters.push({
              x: lx,
              y: ly,
              z: lz,
              rx: lrx,
              rz: lrz,
              rotY: rand() * Math.PI * 2,
              color: LEAF_LITTER_PALETTE[i % LEAF_LITTER_PALETTE.length],
            })
          }
        }
      }
    }

    // Trailside timber bollards / mile-marker posts along trails
    const bollardGrid = new SpatialGrid2D(8.0)
    const bollardMarkers = ['#d8a648', '#c88836', '#e0bc66']
    let distSincePost = 0
    for (let ti = 0; ti < trailList.length; ti++) {
      // Focus bollards along the main perimeter loop, promenade, north hill trail, south pond trail & hill climb
      if (ti > 4 && ti !== 9) continue
      const poly = trailList[ti]
      for (let i = 0; i < poly.length - 1; i++) {
        const [ax, az] = poly[i]
        const [bx, bz] = poly[i + 1]
        const segLen = Math.hypot(bx - ax, bz - az)
        if (segLen < 1e-4) continue
        const tx = (bx - ax) / segLen
        const tz = (bz - az) / segLen
        const nx = -tz
        const nz = tx
        let dAlong = 0
        while (dAlong < segLen) {
          const stepNext = Math.min(segLen, dAlong + 3.0)
          distSincePost += stepNext - dAlong
          dAlong = stepNext
          if (distSincePost >= 24.0) {
            distSincePost = 0
            const cx0 = ax + tx * dAlong
            const cz0 = az + tz * dAlong
            const side = bollardGrid.hasWithin(cx0, cz0, 12) ? 1 : i % 2 === 0 ? 1 : -1
            const px = cx0 + nx * side * 2.15
            const pz = cz0 + nz * side * 2.15
            if (
              !onPathFn(px, pz, 1.85) &&
              !inWaterFn(px, pz) &&
              !inHardFn(px, pz) &&
              !bollardGrid.hasWithin(px, pz, 11.0)
            ) {
              const py = hFn(px, pz)
              if (Number.isFinite(py)) {
                bollardGrid.add(px, pz)
                bollards.push({
                  x: px,
                  y: py,
                  z: pz,
                  rotY: Math.atan2(tx, tz),
                  shade: 0.88 + rand() * 0.24,
                  markerColor: bollardMarkers[bollards.length % bollardMarkers.length],
                })
              }
            }
          }
        }
      }
    }

    // Dark-green park trash receptacles at hubs, oriented toward the nearest trail
    const rawHubSpots: [number, number][] = [
      [gateArchX + 8.6, mainGate[1] - 4.2],
      [gateArchX + 4.8, mainGate[1] + 4.7],
      [volleyballPos[0] - 9.0 * s, volleyballPos[1] + 12.2],
      [pavilionPos[0] - 11.5 * s, pavilionPos[1] - 8.0],
      [sprayParkPos[0] + 4.0 * s, sprayParkPos[1] - 14.0],
      [playgroundPos[0] + 12.0, playgroundPos[1] + 9.0],
      [clockPos[0] - 5.2, clockPos[1] + 3.4],
      [gazeboPos[0] - 6.2, gazeboPos[1] + 3.4],
      [hill.x - 13.0 * s, hill.z + 27.0 * s],
      [clockPos[0] + 6.0 * s, clockPos[1] + 28.0 * s],
    ]

    const canPlaceReceptacle = (x: number, z: number) =>
      !onPathFn(x, z, 1.75) &&
      !inWaterFn(x, z) &&
      !inHardFn(x, z) &&
      Math.hypot(x - kioskX, z - kioskZ) >= 2.2

    for (const [hx, hz] of rawHubSpots) {
      let px = hx
      let pz = hz
      if (!canPlaceReceptacle(px, pz)) {
        let placed = false
        for (const [ox, oz] of [
          [0, 2.2],
          [0, -2.2],
          [2.2, 0],
          [-2.2, 0],
        ]) {
          if (canPlaceReceptacle(px + ox, pz + oz)) {
            px += ox
            pz += oz
            placed = true
            break
          }
        }
        if (!placed) continue
      }
      const py = hFn(px, pz)
      if (!Number.isFinite(py)) continue

      let rotY = 0
      let bestDist = Infinity
      for (let t = 0; t < trailSamples.length; t++) {
        const pt = trailSamples[t]
        const d2 = (pt.x - px) * (pt.x - px) + (pt.z - pz) * (pt.z - pz)
        if (d2 < bestDist) {
          bestDist = d2
          rotY = Math.atan2(pt.x - px, pt.z - pz)
        }
      }
      receptacles.push({ x: px, y: py, z: pz, rotY })
    }

    return {
      bounds,
      treeGrid,
      shoreGrid,
      perimeterTrees,
      interiorTrees,
      tufts,
      mulchBeds,
      leafLitters,
      bollards,
      receptacles,
      ornaments,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey])

  // ── 4. Stable Callbacks for Dense Meadow, Shrub, Fern, Flower, Rock, Log Fields
  const stableHeight = useCallback((x: number, z: number) => fnRef.current.height(x, z), [])

  const stableMeadowAccept = useCallback(
    (x: number, z: number) => {
      const f = fnRef.current
      return !f.onParkPath(x, z, 2.05) && !f.inWaterOrShore(x, z) && !f.inHardscapeZone(x, z)
    },
    [],
  )

  const stableBushAccept = useCallback(
    (x: number, z: number) => {
      const f = fnRef.current
      if (f.onParkPath(x, z, 2.45) || f.inWaterOrShore(x, z) || f.inHardscapeZone(x, z)) return false
      if (sampleHeightSpread(f.height, x, z, 0.95, 0.95) > 0.25) return false
      const dxH = x - hill.x
      const dzH = z - hill.z
      if (Math.hypot(dxH, dzH) < Math.max(9.5, 13.5 * scale)) return false
      if (dxH > -6 * scale && dxH < hill.radius * 0.96 && dzH > -6 * scale && dzH < hill.radius * 0.96) return false

      if (f.onParkPath(x, z, 7.5)) return true
      if (Math.hypot(x - (gateArchX + 2 * scale), z - mainGate[1]) < 14 * scale + 3) return true
      if (computed.shoreGrid.hasWithin(x, z, 7.2)) return true
      if (computed.treeGrid.hasWithin(x, z, 5.8)) return true
      return false
    },
    [computed.shoreGrid, computed.treeGrid, gateArchX, hill.radius, hill.x, hill.z, mainGate, scale],
  )

  const stableFernAccept = useCallback(
    (x: number, z: number) => {
      const f = fnRef.current
      if (f.onParkPath(x, z, 2.2) || f.inWaterOrShore(x, z) || f.inHardscapeZone(x, z)) return false
      return computed.treeGrid.hasWithin(x, z, 6.8) || computed.shoreGrid.hasWithin(x, z, 6.0)
    },
    [computed.shoreGrid, computed.treeGrid],
  )

  const stableFlowerAccept = useCallback(
    (x: number, z: number) => {
      const f = fnRef.current
      if (f.onParkPath(x, z, 2.15) || f.inWaterOrShore(x, z) || f.inHardscapeZone(x, z)) return false
      return (
        f.onParkPath(x, z, 11.5) ||
        Math.hypot(x - gateArchX, z - mainGate[1]) < 16 ||
        Math.hypot(x - clockPos[0], z - clockPos[1]) < 15 ||
        Math.hypot(x - gazeboPos[0], z - gazeboPos[1]) < 16
      )
    },
    [clockPos, gateArchX, gazeboPos, mainGate],
  )

  const stableRockAccept = useCallback(
    (x: number, z: number) => {
      const f = fnRef.current
      if (f.onParkPath(x, z, 2.8) || f.inWaterOrShore(x, z) || f.inHardscapeZone(x, z)) return false
      if (sampleHeightSpread(f.height, x, z, 0.9, 0.9) > 0.25) return false
      if (Math.hypot(x - hill.x, z - hill.z) < hill.radius * 1.15) {
        return Math.hypot(x - hill.x, z - hill.z) > hill.radius * 0.45
      }
      return computed.shoreGrid.hasWithin(x, z, 7.0) || computed.treeGrid.hasWithin(x, z, 5.2)
    },
    [computed.shoreGrid, computed.treeGrid, hill.radius, hill.x, hill.z],
  )

  const stableLogAccept = useCallback(
    (x: number, z: number) => {
      const f = fnRef.current
      if (f.onParkPath(x, z, 3.3) || f.inWaterOrShore(x, z) || f.inHardscapeZone(x, z)) return false
      if (sampleHeightSpread(f.height, x, z, 1.35, 1.35) > 0.25) return false
      const dxH = x - hill.x
      const dzH = z - hill.z
      if (dxH > -5 * scale && dxH < hill.radius * 0.9 && dzH > -5 * scale && dzH < hill.radius * 0.9) return false
      return computed.treeGrid.hasWithin(x, z, 5.8)
    },
    [computed.treeGrid, hill.radius, hill.x, hill.z, scale],
  )

  const fieldCenter: [number, number] = [computed.bounds.cx, computed.bounds.cz]
  const fieldSize: [number, number] = [computed.bounds.spanX * 0.98, computed.bounds.spanZ * 0.98]

  return (
    <group>
      {/* 1. Tall Ornamental Grasses along all trails & landmark landscaping rings */}
      <TrailTallGrass tufts={computed.tufts} foliage={foliage} />

      {/* 2. Sightline-Breaking Woodland Groves (~460 trees across 2 TreeFields) */}
      <TreeField
        trees={computed.perimeterTrees}
        palette={palette}
        trunkColor="#5a4130"
        canopyPalette={canopyPalette}
        castShadow={false}
        sway={0.045}
      />
      <TreeField
        trees={computed.interiorTrees}
        palette={palette}
        trunkColor="#5c4331"
        canopyPalette={canopyPalette}
        castShadow
        sway={0.05}
      />

      {/* 3. Dense Meadow Grass, Hedgerows, Shaded Ferns, Wildflowers, Riprap & Logs */}
      <GrassField
        count={2400}
        center={fieldCenter}
        size={fieldSize}
        height={stableHeight}
        accept={stableMeadowAccept}
        colorA="#849042"
        colorB="#4b5a2b"
        bladeHeight={0.58}
        sway={0.18}
        seed={911}
      />
      <BushField
        count={360}
        center={fieldCenter}
        size={fieldSize}
        height={stableHeight}
        accept={stableBushAccept}
        colorA="#9e4e26"
        colorB="#4f5f2e"
        scale={0.95}
        collideAbove={1.38}
        seed={912}
      />
      <FernField
        count={480}
        center={fieldCenter}
        size={fieldSize}
        height={stableHeight}
        accept={stableFernAccept}
        color="#6f632c"
        seed={913}
      />
      <FlowerField
        count={240}
        center={fieldCenter}
        size={fieldSize}
        height={stableHeight}
        accept={stableFlowerAccept}
        colors={WILDFLOWER_PALETTE}
        scale={1.08}
        seed={914}
      />
      <RockField
        count={68}
        center={fieldCenter}
        size={fieldSize}
        height={stableHeight}
        accept={stableRockAccept}
        color="#847d73"
        scale={0.9}
        seed={915}
      />
      <LogField
        count={28}
        center={fieldCenter}
        size={fieldSize}
        height={stableHeight}
        accept={stableLogAccept}
        color="#5b4534"
        scale={0.92}
        seed={916}
      />

      {/* 4. Instanced Park Landscaping: Mulch Beds, Leaf Litter, Bollards, Bins, Flowerbeds */}
      <ParkLandscapingProps
        mulchBeds={computed.mulchBeds}
        leafLitters={computed.leafLitters}
        bollards={computed.bollards}
        receptacles={computed.receptacles}
        ornaments={computed.ornaments}
        height={stableHeight}
      />
    </group>
  )
})
