import * as THREE from 'three'
import { clamp, clamp01, mulberry32 } from '../../utils/math'
import type { Pendulum2D } from './worldPhysics'

/* ════════════════════════════════════════════════════════════════════════════
 * BROAD PHYSICS — a deterministic, coupled 3D world for the "Signal Decay" level.
 *
 *   1. SpatialHashGrid        XZ broadphase (zero-alloc after warm-up)
 *   2. Rigid bodies           spheres roll, boxes slide/tilt; sequential impulses,
 *                             heightfield terrain, static XZ obstacles, sleeping,
 *                             and two-way player (vertical capsule) momentum transfer
 *   3. SuspensionBridgeSolver catenary deck, springs between planks + hangers
 *   4. VerletClothPatch       structural + shear + bend, wind, tearing, collision
 *   5. BuoyancyField          dispersive waves, Archimedes lift, quadratic drag, splashes
 *   6. ForceFieldVolume       vortex / updraft / attractor / repulsor (+ anti-gravity)
 *   7. Fracture + pads + pulses
 *
 * Determinism: no Math.random, no wall-clock. dt is clamped to <= 0.033 and sliced
 * into sub-steps of <= 1/120 s. Every public input is sanitised and velocities are
 * clamped, so a bad number can never turn the world into NaN.
 *
 * Conventions (documented because the scene relies on them):
 *   - Bodies: x/y/z is the CENTRE. spheres/cores/shards are spheres of `radius`;
 *     crates/crts/monoliths are UPRIGHT axis-aligned boxes (yaw is visual only,
 *     rx/rz are slope-following wobble). Default halfExtents are derived from radius.
 *   - ForceFieldVolume: `position` is the CENTRE of a vertical cylinder of `radius`
 *     x `height` (spans y - height/2 .. y + height/2). `strength` is an acceleration
 *     (m/s²) so heavy and light debris behave alike.
 *   - Player: `playerPos` is the FEET. The capsule spans playerPos.y .. +1.8.
 *   - Pendulums registered with registerPendulum are only IMPULSED here; the scene
 *     keeps stepping them itself.
 * ════════════════════════════════════════════════════════════════════════════ */

const MAX_DT = 0.033
const SUB_DT = 1 / 120
const MAX_SUBSTEPS = 4
const G = 9.81
const MAX_BODIES = 320
const MAX_SPEED = 40
const MAX_SPIN = 30
const PLAYER_RADIUS = 0.44
const PLAYER_HEIGHT = 1.8
const PLAYER_MASS = 80
const SOLVER_ITERATIONS = 8
const SLEEP_TIME = 0.6

const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback

const smooth01 = (t: number) => {
  const x = clamp01(t)
  return x * x * (3 - 2 * x)
}

function hashString(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/* ════════════════════════════════════════════════════════════════════════════
 * Public types
 * ════════════════════════════════════════════════════════════════════════════ */

export type RigidBody3DKind = 'crate' | 'sphere' | 'crt' | 'core' | 'monolith' | 'shard'

export interface RigidBody3DSpec {
  id: string
  kind: RigidBody3DKind
  position: [number, number, number]
  velocity?: [number, number, number]
  angularVelocity?: [number, number, number]
  mass?: number
  radius?: number
  restitution?: number
  friction?: number
  gravityScale?: number
  halfExtents?: [number, number, number]
  tag?: string
}

export interface RigidBody3DState {
  id: string
  kind: RigidBody3DKind
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  rx: number
  ry: number
  rz: number
  wx: number
  wy: number
  wz: number
  mass: number
  invMass: number
  radius: number
  restitution: number
  friction: number
  gravityScale: number
  sleeping: boolean
  grounded: boolean
  /** 0..1 fraction of the body volume below the (wavy) water surface. */
  submerged: number
  /** 0..1, jumps on hard impacts and decays. */
  impact: number
  tag?: string
}

export type ForceFieldKind = 'vortex' | 'updraft' | 'attractor' | 'repulsor'

export interface ForceFieldVolume {
  id: string
  kind: ForceFieldKind
  position: [number, number, number]
  radius: number
  height: number
  strength: number
  active: boolean
  /** 0..1 fraction of gravity cancelled inside the volume (debris hovers / orbits). */
  antiGravity?: number
}

export interface BroadWorldBounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  minY?: number
}

export type StaticObstacle2D =
  | { kind: 'circle'; x: number; z: number; r: number }
  | { kind: 'box'; x: number; z: number; hw: number; hd: number; rot?: number }

export interface BroadStepStats {
  bodies: number
  awake: number
  collisions: number
  maxImpact: number
  splashes: number
  /** Total mass-equivalent (kg) currently pressing on bridge decks (bodies + player). */
  bridgeLoad: number
  padCompressed: boolean
}

/** Additive: surface-crossing events from the last step (for splash VFX). */
export interface SplashEvent {
  id: string
  x: number
  z: number
  y: number
  speed: number
}

/* ════════════════════════════════════════════════════════════════════════════
 * 1. Spatial hash grid (XZ). Candidate pairs are de-duplicated without any hash set:
 *    a pair is only emitted in the cell holding the min corner of the intersection of
 *    both cell ranges, which both entries are guaranteed to cover.
 * ════════════════════════════════════════════════════════════════════════════ */

export class SpatialHashGrid {
  readonly cellSize: number
  private readonly inv: number
  private readonly cells = new Map<number, number[]>()
  private readonly pool: number[][] = []
  private readonly usedCells: number[][] = []
  private readonly usedCx: number[] = []
  private readonly usedCz: number[] = []
  private count = 0
  private entId = new Int32Array(128)
  private entX = new Float64Array(128)
  private entZ = new Float64Array(128)
  private entR = new Float64Array(128)
  private entX0 = new Int32Array(128)
  private entZ0 = new Int32Array(128)
  private stamp = new Uint32Array(128)
  private stampGen = 0

  constructor(cellSize = 2.5) {
    this.cellSize = cellSize > 1e-3 && Number.isFinite(cellSize) ? cellSize : 2.5
    this.inv = 1 / this.cellSize
  }

  private static key(cx: number, cz: number): number {
    return (cx & 0xffff) * 65536 + (cz & 0xffff)
  }

  clear(): void {
    for (let i = 0; i < this.usedCells.length; i++) {
      const arr = this.usedCells[i]
      arr.length = 0
      this.pool.push(arr)
    }
    this.usedCells.length = 0
    this.usedCx.length = 0
    this.usedCz.length = 0
    this.cells.clear()
    this.count = 0
  }

  private grow(): void {
    const n = this.entId.length * 2
    const growI = (a: Int32Array) => {
      const b = new Int32Array(n)
      b.set(a)
      return b
    }
    const growF = (a: Float64Array) => {
      const b = new Float64Array(n)
      b.set(a)
      return b
    }
    this.entId = growI(this.entId)
    this.entX0 = growI(this.entX0)
    this.entZ0 = growI(this.entZ0)
    this.entX = growF(this.entX)
    this.entZ = growF(this.entZ)
    this.entR = growF(this.entR)
    this.stamp = new Uint32Array(n)
    this.stampGen = 0
  }

  insert(id: number, x: number, z: number, radius: number): void {
    x = num(x, 0)
    z = num(z, 0)
    radius = Math.max(0, num(radius, 0))
    if (this.count >= this.entId.length) this.grow()
    const slot = this.count++
    const cx0 = Math.floor((x - radius) * this.inv)
    const cx1 = Math.min(cx0 + 63, Math.floor((x + radius) * this.inv))
    const cz0 = Math.floor((z - radius) * this.inv)
    const cz1 = Math.min(cz0 + 63, Math.floor((z + radius) * this.inv))
    this.entId[slot] = id
    this.entX[slot] = x
    this.entZ[slot] = z
    this.entR[slot] = radius
    this.entX0[slot] = cx0
    this.entZ0[slot] = cz0
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const k = SpatialHashGrid.key(cx, cz)
        let arr = this.cells.get(k)
        if (!arr) {
          arr = this.pool.pop() ?? []
          this.cells.set(k, arr)
          this.usedCells.push(arr)
          this.usedCx.push(cx)
          this.usedCz.push(cz)
        }
        arr.push(slot)
      }
    }
  }

  queryRadius(x: number, z: number, radius: number, out: number[] = []): number[] {
    out.length = 0
    x = num(x, 0)
    z = num(z, 0)
    radius = Math.max(0, num(radius, 0))
    if (this.stampGen >= 0xfffffff0) {
      this.stamp.fill(0)
      this.stampGen = 0
    }
    const gen = ++this.stampGen
    const cx0 = Math.floor((x - radius) * this.inv)
    const cx1 = Math.min(cx0 + 63, Math.floor((x + radius) * this.inv))
    const cz0 = Math.floor((z - radius) * this.inv)
    const cz1 = Math.min(cz0 + 63, Math.floor((z + radius) * this.inv))
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const arr = this.cells.get(SpatialHashGrid.key(cx, cz))
        if (!arr) continue
        for (let i = 0; i < arr.length; i++) {
          const s = arr[i]
          if (this.stamp[s] === gen) continue
          this.stamp[s] = gen
          const dx = this.entX[s] - x
          const dz = this.entZ[s] - z
          const rr = radius + this.entR[s]
          if (dx * dx + dz * dz <= rr * rr) out.push(this.entId[s])
        }
      }
    }
    return out
  }

  /**
   * Candidate pairs sharing at least one cell, each exactly once, ids ascending.
   * Tuples already present in `out` are reused, so a persistent `out` never allocates.
   */
  queryPairs(out: [number, number][] = []): [number, number][] {
    let n = 0
    for (let u = 0; u < this.usedCells.length; u++) {
      const arr = this.usedCells[u]
      const cx = this.usedCx[u]
      const cz = this.usedCz[u]
      for (let i = 0; i < arr.length; i++) {
        const s1 = arr[i]
        for (let j = i + 1; j < arr.length; j++) {
          const s2 = arr[j]
          const mx = this.entX0[s1] > this.entX0[s2] ? this.entX0[s1] : this.entX0[s2]
          const mz = this.entZ0[s1] > this.entZ0[s2] ? this.entZ0[s1] : this.entZ0[s2]
          if (mx !== cx || mz !== cz) continue
          let a = this.entId[s1]
          let b = this.entId[s2]
          if (a > b) {
            const t = a
            a = b
            b = t
          }
          const tup = out[n]
          if (tup) {
            tup[0] = a
            tup[1] = b
          } else {
            out[n] = [a, b]
          }
          n++
        }
      }
    }
    out.length = n
    return out
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * 5. Buoyancy field: waterLevel + 4 dispersive sine waves (deep-water dispersion
 *    ω = sqrt(g k), so short waves are faster-oscillating and travel slower).
 * ════════════════════════════════════════════════════════════════════════════ */

const WAVE_DIR_X = new Float64Array(4)
const WAVE_DIR_Z = new Float64Array(4)
const WAVE_K = new Float64Array(4)
const WAVE_W = new Float64Array(4)
const WAVE_A = new Float64Array(4)
const WAVE_P = new Float64Array(4)
;(() => {
  // [dirX, dirZ, wavelength, amplitude, phase]
  const defs: number[][] = [
    [1, 0.2, 14, 0.15, 0.3],
    [0.6, 0.8, 8.5, 0.1, 1.7],
    [-0.4, 0.9, 5.2, 0.06, 4.1],
    [0.9, -0.5, 3.1, 0.035, 2.2],
  ]
  for (let i = 0; i < 4; i++) {
    const [dx, dz, len, amp, ph] = defs[i]
    const m = Math.hypot(dx, dz)
    WAVE_DIR_X[i] = dx / m
    WAVE_DIR_Z[i] = dz / m
    WAVE_K[i] = (Math.PI * 2) / len
    WAVE_W[i] = Math.sqrt(G * WAVE_K[i])
    WAVE_A[i] = amp
    WAVE_P[i] = ph
  }
})()

export class BuoyancyField {
  waterLevel: number
  /** kg/m³ — body "nominal densities" in this file are expressed against this. */
  waterDensity = 1000

  constructor(waterLevel = 0) {
    this.waterLevel = num(waterLevel, 0)
  }

  sampleWaveHeight(x: number, z: number, time: number): number {
    let h = this.waterLevel
    for (let i = 0; i < 4; i++) {
      h +=
        WAVE_A[i] *
        Math.sin(
          (WAVE_DIR_X[i] * x + WAVE_DIR_Z[i] * z) * WAVE_K[i] - WAVE_W[i] * time + WAVE_P[i],
        )
    }
    return h
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * 3. Suspension bridge
 *
 * Node i (planks[i], i = 0..N-1) sits at fraction (i+1)/(N+1) of the span; the two
 * anchors at fraction 0 and 1 are fixed. With displacement u_i = y_i - rest_i
 * (rest = catenary under dead load) the plank obeys
 *     m u'' = -kh u + ks (u[i-1] - 2u + u[i+1]) - c u' + F
 * i.e. a damped discrete string on an elastic foundation. A point load F on the
 * infinite chain sags by F / (2 sqrt(kh ks)); the constants below give ~0.25 m for
 * an 80 kg walker. Roll is a separate torsion spring driven by lateral load offset.
 * ════════════════════════════════════════════════════════════════════════════ */

export interface BridgePlank {
  x: number
  y: number
  z: number
  vy: number
  roll: number
  vRoll: number
}

export interface BridgeOptions {
  start: [number, number, number]
  end: [number, number, number]
  plankCount?: number
  width?: number
  sag?: number
}

const PLANK_MASS = 8
const PLANK_HANGER_K = 628
const PLANK_STRUCT_K = 3925
const PLANK_DAMPING = 55
const PLANK_ROLL_K = 2600
const PLANK_ROLL_C = 80
const PLANK_ROLL_COUPLING = 800

export class SuspensionBridgeSolver {
  readonly planks: BridgePlank[]
  readonly start: [number, number, number]
  readonly end: [number, number, number]
  readonly width: number
  /** Horizontal span length (m) and unit direction/perpendicular in XZ. */
  readonly length: number
  readonly spacing: number
  /** Last frame's total applied load in newtons (for HUD / stats). */
  loadN = 0
  private readonly dirX: number
  private readonly dirZ: number
  private readonly perpX: number
  private readonly perpZ: number
  private readonly restY: Float64Array
  private readonly load: Float64Array
  private readonly torque: Float64Array
  private readonly rollInertia: number
  private pendingLoadN = 0
  private acc = 0
  // scratch result of sampleDeck()
  deckY = 0
  deckVy = 0

  constructor(opts: BridgeOptions) {
    const s = opts.start
    const e = opts.end
    this.start = [num(s[0], 0), num(s[1], 0), num(s[2], 0)]
    this.end = [num(e[0], 0), num(e[1], 0), num(e[2], 0)]
    const n = clamp(Math.round(num(opts.plankCount, 14)), 2, 64)
    this.width = clamp(num(opts.width, 2.4), 0.4, 12)
    const dx = this.end[0] - this.start[0]
    const dz = this.end[2] - this.start[2]
    this.length = Math.max(0.5, Math.hypot(dx, dz))
    this.dirX = dx / this.length
    this.dirZ = dz / this.length
    this.perpX = -this.dirZ
    this.perpZ = this.dirX
    this.spacing = this.length / (n + 1)
    const sag = clamp(num(opts.sag, 0.6), 0, 4)
    // Catenary profile: 0 at the anchors, 1 at mid-span, y = cosh shape.
    const a = 2.2
    const coshA = Math.cosh(a)
    this.planks = []
    this.restY = new Float64Array(n)
    this.load = new Float64Array(n)
    this.torque = new Float64Array(n)
    this.rollInertia = (PLANK_MASS * this.width * this.width) / 12
    for (let i = 0; i < n; i++) {
      const t = (i + 1) / (n + 1)
      const c = (coshA - Math.cosh(a * (2 * t - 1))) / (coshA - 1)
      const y = this.start[1] + (this.end[1] - this.start[1]) * t - sag * c
      this.restY[i] = y
      this.planks.push({
        x: this.start[0] + dx * t,
        y,
        z: this.start[2] + dz * t,
        vy: 0,
        roll: 0,
        vRoll: 0,
      })
    }
  }

  /** Largest downward deflection from rest (m, >= 0). */
  get maxDeflection(): number {
    let m = 0
    for (let i = 0; i < this.planks.length; i++) {
      const d = this.restY[i] - this.planks[i].y
      if (d > m) m = d
    }
    return m
  }

  /** Point load (newtons, downward positive) shared between the two nearest planks. */
  applyLoadAt(x: number, z: number, forceN: number): void {
    forceN = num(forceN, 0)
    if (forceN === 0) return
    const rx = num(x, 0) - this.start[0]
    const rz = num(z, 0) - this.start[2]
    const along = rx * this.dirX + rz * this.dirZ
    const lat = rx * this.perpX + rz * this.perpZ
    if (along < 0 || along > this.length || Math.abs(lat) > this.width * 0.5 + 0.35) return
    const f = along / this.spacing - 1
    const i0 = Math.floor(f)
    const w1 = f - i0
    const n = this.load.length
    const latC = clamp(lat, -this.width * 0.5, this.width * 0.5)
    if (i0 >= 0 && i0 < n) {
      this.load[i0] += forceN * (1 - w1)
      this.torque[i0] -= forceN * (1 - w1) * latC
    }
    if (i0 + 1 >= 0 && i0 + 1 < n) {
      this.load[i0 + 1] += forceN * w1
      this.torque[i0 + 1] -= forceN * w1 * latC
    }
    this.pendingLoadN += forceN
  }

  /** Instant velocity kick (impulse in N·s) spread over planks within `radius`. */
  applyVerticalImpulseAt(x: number, z: number, impulseY: number, radius = 1.5): void {
    impulseY = num(impulseY, 0)
    radius = Math.max(1e-3, num(radius, 1.5))
    if (impulseY === 0) return
    x = num(x, 0)
    z = num(z, 0)
    for (let i = 0; i < this.planks.length; i++) {
      const p = this.planks[i]
      const dx = p.x - x
      const dz = p.z - z
      const d = Math.sqrt(dx * dx + dz * dz)
      if (d >= radius) continue
      const w = (1 - d / radius) * (1 - d / radius)
      const dv = (impulseY * w) / PLANK_MASS
      p.vy = clamp(p.vy + dv, -12, 12)
      const lat = (x - this.start[0]) * this.perpX + (z - this.start[2]) * this.perpZ
      const planeLat =
        (p.x - this.start[0]) * this.perpX + (p.z - this.start[2]) * this.perpZ
      p.vRoll = clamp(p.vRoll + (impulseY * w * (lat - planeLat)) / this.rollInertia, -8, 8)
    }
  }

  /**
   * Fills deckY/deckVy and returns true if (x,z) lies on the deck footprint.
   * Heights are linearly interpolated between neighbouring nodes (anchors included);
   * roll tilts the deck across its width.
   */
  sampleDeck(x: number, z: number): boolean {
    const rx = x - this.start[0]
    const rz = z - this.start[2]
    const along = rx * this.dirX + rz * this.dirZ
    if (along < 0 || along > this.length) return false
    const lat = rx * this.perpX + rz * this.perpZ
    if (lat < -this.width * 0.5 || lat > this.width * 0.5) return false
    const n = this.planks.length
    const f = along / this.spacing
    let i0 = Math.floor(f)
    if (i0 > n) i0 = n
    const w = f - i0
    let y0: number
    let v0: number
    let r0: number
    let y1: number
    let v1: number
    let r1: number
    if (i0 <= 0) {
      y0 = this.start[1]
      v0 = 0
      r0 = 0
    } else {
      const p = this.planks[i0 - 1]
      y0 = p.y
      v0 = p.vy
      r0 = p.roll
    }
    if (i0 >= n) {
      y1 = this.end[1]
      v1 = 0
      r1 = 0
    } else {
      const p = this.planks[i0]
      y1 = p.y
      v1 = p.vy
      r1 = p.roll
    }
    this.deckY = y0 + (y1 - y0) * w + (r0 + (r1 - r0) * w) * lat
    this.deckVy = v0 + (v1 - v0) * w
    return true
  }

  sampleDeckHeight(x: number, z: number): number | null {
    return this.sampleDeck(num(x, 0), num(z, 0)) ? this.deckY : null
  }

  step(rawDt: number): void {
    const dt = clamp(num(rawDt, 0), 0, MAX_DT)
    this.acc += dt
    let steps = 0
    const n = this.planks.length
    while (this.acc >= SUB_DT - 1e-9 && steps < MAX_SUBSTEPS) {
      this.acc -= SUB_DT
      steps++
      const h = SUB_DT
      for (let i = 0; i < n; i++) {
        const p = this.planks[i]
        const u = p.y - this.restY[i]
        const uL = i > 0 ? this.planks[i - 1].y - this.restY[i - 1] : 0
        const uR = i < n - 1 ? this.planks[i + 1].y - this.restY[i + 1] : 0
        // Carried mass (bodies/player on the plank) rides with it: m_eff = m + load/g.
        // Damping scales with it so a loaded deck keeps a constant damping ratio.
        const mEff = PLANK_MASS + Math.max(0, this.load[i]) / G
        const f =
          -PLANK_HANGER_K * u +
          PLANK_STRUCT_K * (uL - 2 * u + uR) -
          PLANK_DAMPING * (mEff / PLANK_MASS) * p.vy -
          this.load[i]
        // `load` is downward-positive newtons
        p.vy = clamp(p.vy + (f / mEff) * h, -12, 12)
        const rL = i > 0 ? this.planks[i - 1].roll : 0
        const rR = i < n - 1 ? this.planks[i + 1].roll : 0
        const tq =
          this.torque[i] -
          PLANK_ROLL_K * p.roll -
          PLANK_ROLL_C * p.vRoll +
          PLANK_ROLL_COUPLING * (rL - 2 * p.roll + rR)
        p.vRoll = clamp(p.vRoll + (tq / this.rollInertia) * h, -8, 8)
      }
      for (let i = 0; i < n; i++) {
        const p = this.planks[i]
        p.y += p.vy * h
        p.roll = clamp(p.roll + p.vRoll * h, -0.4, 0.4)
        const u = p.y - this.restY[i]
        if (u < -3) {
          p.y = this.restY[i] - 3
          p.vy = Math.max(0, p.vy)
        } else if (u > 3) {
          p.y = this.restY[i] + 3
          p.vy = Math.min(0, p.vy)
        }
      }
    }
    if (steps >= MAX_SUBSTEPS) this.acc = 0
    if (dt > 0) {
      this.loadN = this.pendingLoadN
      this.pendingLoadN = 0
      this.load.fill(0)
      this.torque.fill(0)
    }
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * 4. Verlet cloth patch. Fixed 1/120 s sub-steps (accumulator), 6 Gauss-Seidel
 *    constraint passes. Velocity is implicit in (pos - prev), so an impulse is
 *    delivered by moving `prev`.
 * ════════════════════════════════════════════════════════════════════════════ */

/** Index buffer for a cols x rows vertex grid, same triangulation as THREE.PlaneGeometry. */
export function buildClothIndex(cols: number, rows: number): Uint16Array {
  cols = Math.max(2, Math.floor(num(cols, 2)))
  rows = Math.max(2, Math.floor(num(rows, 2)))
  const out = new Uint16Array((cols - 1) * (rows - 1) * 6)
  let k = 0
  for (let iy = 0; iy < rows - 1; iy++) {
    for (let ix = 0; ix < cols - 1; ix++) {
      const a = ix + cols * iy
      const b = ix + cols * (iy + 1)
      const c = ix + 1 + cols * (iy + 1)
      const d = ix + 1 + cols * iy
      out[k++] = a
      out[k++] = b
      out[k++] = d
      out[k++] = b
      out[k++] = c
      out[k++] = d
    }
  }
  return out
}

export interface ClothOptions {
  topLeft: [number, number, number]
  topRight: [number, number, number]
  height: number
  cols?: number
  rows?: number
  damping?: number
}

const CLOTH_ITERATIONS = 6
const CLOTH_AERO = 0.32
const CLOTH_THICKNESS = 0.03

export class VerletClothPatch {
  readonly cols: number
  readonly rows: number
  readonly positions: Float32Array
  private readonly count: number
  private readonly px: Float64Array
  private readonly py: Float64Array
  private readonly pz: Float64Array
  private readonly qx: Float64Array
  private readonly qy: Float64Array
  private readonly qz: Float64Array
  private readonly inv: Float64Array
  private readonly fx: Float64Array
  private readonly fy: Float64Array
  private readonly fz: Float64Array
  private readonly ca: Int32Array
  private readonly cb: Int32Array
  private readonly cRest: Float64Array
  private readonly cK: Float64Array
  private readonly gust: Float64Array
  private readonly keepPerSub: number
  private acc = 0
  private time = 0
  private syncCount = 0
  private minX = 0
  private maxX = 0
  private minY = 0
  private maxY = 0
  private minZ = 0
  private maxZ = 0
  private readonly restX: Float64Array
  private readonly restY: Float64Array
  private readonly restZ: Float64Array

  constructor(opts: ClothOptions) {
    this.cols = clamp(Math.round(num(opts.cols, 12)), 2, 48)
    this.rows = clamp(Math.round(num(opts.rows, 10)), 2, 48)
    const cols = this.cols
    const rows = this.rows
    const n = cols * rows
    this.count = n
    // `damping` = velocity retained per 1/60 s (default 0.992) -> per sub-step.
    const damping = clamp(num(opts.damping, 0.992), 0.8, 1)
    this.keepPerSub = Math.pow(damping, SUB_DT * 60)
    this.px = new Float64Array(n)
    this.py = new Float64Array(n)
    this.pz = new Float64Array(n)
    this.qx = new Float64Array(n)
    this.qy = new Float64Array(n)
    this.qz = new Float64Array(n)
    this.inv = new Float64Array(n).fill(1)
    this.fx = new Float64Array(n)
    this.fy = new Float64Array(n)
    this.fz = new Float64Array(n)
    this.restX = new Float64Array(n)
    this.restY = new Float64Array(n)
    this.restZ = new Float64Array(n)
    this.gust = new Float64Array(cols)
    this.positions = new Float32Array(n * 3)
    const tl = opts.topLeft
    const tr = opts.topRight
    const height = Math.max(0.2, num(opts.height, 3))
    const dy = height / (rows - 1)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c
        const t = c / (cols - 1)
        this.restX[i] = num(tl[0], 0) + (num(tr[0], 1) - num(tl[0], 0)) * t
        this.restY[i] = num(tl[1], 0) + (num(tr[1], 0) - num(tl[1], 0)) * t - dy * r
        this.restZ[i] = num(tl[2], 0) + (num(tr[2], 0) - num(tl[2], 0)) * t
      }
    }
    // Constraints: structural (h+v), shear (diagonals), bend (skip-one).
    const pairs: number[] = []
    const rest: number[] = []
    const k: number[] = []
    const add = (a: number, b: number, stiff: number) => {
      pairs.push(a, b)
      rest.push(
        Math.hypot(
          this.restX[a] - this.restX[b],
          this.restY[a] - this.restY[b],
          this.restZ[a] - this.restZ[b],
        ),
      )
      k.push(stiff)
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c
        if (c < cols - 1) add(i, i + 1, 1)
        if (r < rows - 1) add(i, i + cols, 1)
        if (c < cols - 1 && r < rows - 1) {
          add(i, i + cols + 1, 0.8)
          add(i + 1, i + cols, 0.8)
        }
        if (c < cols - 2) add(i, i + 2, 0.35)
        if (r < rows - 2) add(i, i + cols * 2, 0.35)
      }
    }
    const m = rest.length
    this.ca = new Int32Array(m)
    this.cb = new Int32Array(m)
    this.cRest = new Float64Array(m)
    this.cK = new Float64Array(m)
    for (let i = 0; i < m; i++) {
      this.ca[i] = pairs[i * 2]
      this.cb[i] = pairs[i * 2 + 1]
      this.cRest[i] = rest[i]
      this.cK[i] = k[i]
    }
    this.reset()
  }

  /** Restore the hanging rest pose (top row pinned). */
  reset(): void {
    for (let i = 0; i < this.count; i++) {
      this.px[i] = this.qx[i] = this.restX[i]
      this.py[i] = this.qy[i] = this.restY[i]
      this.pz[i] = this.qz[i] = this.restZ[i]
      this.inv[i] = i < this.cols ? 0 : 1
    }
    this.acc = 0
    this.writePositions()
    this.updateBounds()
  }

  unpinSlot(col: number): void {
    const c = Math.floor(num(col, -1))
    if (c < 0 || c >= this.cols) return
    this.inv[c] = 1
  }

  /** Radial velocity kick: dv = strength * (1 - d/radius)² away from `origin` (m/s). */
  applyImpulse(origin: [number, number, number], radius: number, strength: number): void {
    radius = Math.max(1e-3, num(radius, 1))
    strength = clamp(num(strength, 0), -30, 30)
    const ox = num(origin[0], 0)
    const oy = num(origin[1], 0)
    const oz = num(origin[2], 0)
    for (let i = 0; i < this.count; i++) {
      if (this.inv[i] === 0) continue
      let dx = this.px[i] - ox
      let dy = this.py[i] - oy
      let dz = this.pz[i] - oz
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (d >= radius) continue
      if (d < 1e-5) {
        dx = 0
        dy = 0
        dz = 1
      } else {
        dx /= d
        dy /= d
        dz /= d
      }
      const f = 1 - d / radius
      const dv = strength * f * f * SUB_DT
      this.qx[i] -= dx * dv
      this.qy[i] -= dy * dv
      this.qz[i] -= dz * dv
    }
  }

  /** Pushes particles out of a sphere and removes their inward velocity (+ a little drag). */
  collideSphere(cx: number, cy: number, cz: number, radius: number): void {
    this.collideSegment(cx, cy, cz, cx, cy, cz, radius)
  }

  /** Capsule (segment a-b with radius) collision used for the player. */
  collideSegment(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    radius: number,
  ): void {
    radius = num(radius, 0)
    if (radius <= 0) return
    const m = radius + CLOTH_THICKNESS + 0.1
    if (
      Math.min(ax, bx) - m > this.maxX ||
      Math.max(ax, bx) + m < this.minX ||
      Math.min(ay, by) - m > this.maxY ||
      Math.max(ay, by) + m < this.minY ||
      Math.min(az, bz) - m > this.maxZ ||
      Math.max(az, bz) + m < this.minZ
    ) {
      return
    }
    const sx = bx - ax
    const sy = by - ay
    const sz = bz - az
    const segLen2 = sx * sx + sy * sy + sz * sz
    const R = radius + CLOTH_THICKNESS
    for (let i = 0; i < this.count; i++) {
      if (this.inv[i] === 0) continue
      let t = 0
      if (segLen2 > 1e-9) {
        t = clamp(
          ((this.px[i] - ax) * sx + (this.py[i] - ay) * sy + (this.pz[i] - az) * sz) / segLen2,
          0,
          1,
        )
      }
      let dx = this.px[i] - (ax + sx * t)
      let dy = this.py[i] - (ay + sy * t)
      let dz = this.pz[i] - (az + sz * t)
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 >= R * R) continue
      let d = Math.sqrt(d2)
      if (d < 1e-6) {
        dx = 0
        dy = 0
        dz = 1
        d = 1
      }
      const nx = dx / d
      const ny = dy / d
      const nz = dz / d
      this.px[i] += nx * (R - d)
      this.py[i] += ny * (R - d)
      this.pz[i] += nz * (R - d)
      // Cancel inward normal velocity, scrub tangential velocity (friction/drag).
      let vx = this.px[i] - this.qx[i]
      let vy = this.py[i] - this.qy[i]
      let vz = this.pz[i] - this.qz[i]
      const vn = vx * nx + vy * ny + vz * nz
      if (vn < 0) {
        vx -= vn * nx
        vy -= vn * ny
        vz -= vn * nz
      }
      vx *= 0.7
      vy *= 0.7
      vz *= 0.7
      this.qx[i] = this.px[i] - vx
      this.qy[i] = this.py[i] - vy
      this.qz[i] = this.pz[i] - vz
      this.positions[i * 3] = this.px[i]
      this.positions[i * 3 + 1] = this.py[i]
      this.positions[i * 3 + 2] = this.pz[i]
    }
  }

  /** Keeps particles above a heightfield. Cheap pre-test on the bottom row. */
  clampAbove(sample: (x: number, z: number) => number, margin = 0.04): void {
    let need = false
    const base = (this.rows - 1) * this.cols
    for (let c = 0; c < this.cols; c++) {
      const i = base + c
      if (this.py[i] < sample(this.px[i], this.pz[i]) + margin) {
        need = true
        break
      }
    }
    if (!need) return
    for (let i = 0; i < this.count; i++) {
      if (this.inv[i] === 0) continue
      const h = sample(this.px[i], this.pz[i]) + margin
      if (this.py[i] < h) {
        this.py[i] = h
        // ground friction: scrub horizontal velocity
        this.qx[i] += (this.px[i] - this.qx[i]) * 0.4
        this.qz[i] += (this.pz[i] - this.qz[i]) * 0.4
        this.qy[i] = this.py[i]
        this.positions[i * 3 + 1] = h
      }
    }
  }

  step(dt: number, windX: number, windY: number, windZ: number): void {
    this.acc += clamp(num(dt, 0), 0, MAX_DT)
    windX = clamp(num(windX, 0), -40, 40)
    windY = clamp(num(windY, 0), -40, 40)
    windZ = clamp(num(windZ, 0), -40, 40)
    let steps = 0
    while (this.acc >= SUB_DT - 1e-9 && steps < MAX_SUBSTEPS) {
      this.acc -= SUB_DT
      steps++
      this.subStep(SUB_DT, windX, windY, windZ)
    }
    if (steps >= MAX_SUBSTEPS) this.acc = 0
    if (steps > 0) {
      this.writePositions()
      this.updateBounds()
      if (!Number.isFinite(this.positions[0] + this.positions[this.positions.length - 1])) {
        this.reset()
      }
    }
  }

  private subStep(h: number, wx: number, wy: number, wz: number): void {
    const { cols, rows, px, py, pz, qx, qy, qz, inv, fx, fy, fz } = this
    this.time += h
    const t = this.time
    for (let c = 0; c < cols; c++) {
      this.gust[c] = 1 + 0.22 * Math.sin(t * 1.9 + c * 0.55) + 0.1 * Math.sin(t * 3.3 + c * 1.3)
    }
    fx.fill(0)
    fy.fill(0)
    fz.fill(0)
    const windy = wx * wx + wy * wy + wz * wz > 1e-6
    const invH = 1 / h
    if (windy) {
      // Aerodynamic force per triangle: a ∝ -(n·v_rel)|n·v_rel| n, split over its vertices.
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = r * cols + c
          const b = a + cols
          const d = a + 1
          const e = b + 1
          const g = this.gust[c]
          this.aeroTri(a, b, d, wx * g, wy * g, wz * g, invH)
          this.aeroTri(b, e, d, wx * g, wy * g, wz * g, invH)
        }
      }
    }
    const keep = this.keepPerSub
    const gh = -G * h * h
    const hh = h * h
    for (let i = 0; i < this.count; i++) {
      if (inv[i] === 0) {
        qx[i] = px[i]
        qy[i] = py[i]
        qz[i] = pz[i]
        continue
      }
      let vx = (px[i] - qx[i]) * keep
      let vy = (py[i] - qy[i]) * keep
      let vz = (pz[i] - qz[i]) * keep
      const v2 = vx * vx + vy * vy + vz * vz
      if (v2 > 0.25) {
        // clamp displacement per sub-step at 0.5 m
        const s = 0.5 / Math.sqrt(v2)
        vx *= s
        vy *= s
        vz *= s
      }
      qx[i] = px[i]
      qy[i] = py[i]
      qz[i] = pz[i]
      px[i] += vx + fx[i] * hh
      py[i] += vy + gh + fy[i] * hh
      pz[i] += vz + fz[i] * hh
    }
    const { ca, cb, cRest, cK } = this
    const m = cRest.length
    for (let it = 0; it < CLOTH_ITERATIONS; it++) {
      for (let k = 0; k < m; k++) {
        const a = ca[k]
        const b = cb[k]
        const wa = inv[a]
        const wb = inv[b]
        const ws = wa + wb
        if (ws === 0) continue
        const dx = px[b] - px[a]
        const dy = py[b] - py[a]
        const dz = pz[b] - pz[a]
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (len < 1e-9) continue
        const corr = ((len - cRest[k]) / len) * (cK[k] / ws)
        px[a] += dx * corr * wa
        py[a] += dy * corr * wa
        pz[a] += dz * corr * wa
        px[b] -= dx * corr * wb
        py[b] -= dy * corr * wb
        pz[b] -= dz * corr * wb
      }
    }
  }

  private aeroTri(
    a: number,
    b: number,
    c: number,
    wx: number,
    wy: number,
    wz: number,
    invH: number,
  ): void {
    const { px, py, pz, qx, qy, qz, fx, fy, fz } = this
    const e1x = px[b] - px[a]
    const e1y = py[b] - py[a]
    const e1z = pz[b] - pz[a]
    const e2x = px[c] - px[a]
    const e2y = py[c] - py[a]
    const e2z = pz[c] - pz[a]
    let nx = e1y * e2z - e1z * e2y
    let ny = e1z * e2x - e1x * e2z
    let nz = e1x * e2y - e1y * e2x
    const a2 = Math.sqrt(nx * nx + ny * ny + nz * nz)
    if (a2 < 1e-9) return
    nx /= a2
    ny /= a2
    nz /= a2
    const vx = ((px[a] - qx[a] + px[b] - qx[b] + px[c] - qx[c]) * invH) / 3
    const vy = ((py[a] - qy[a] + py[b] - qy[b] + py[c] - qy[c]) * invH) / 3
    const vz = ((pz[a] - qz[a] + pz[b] - qz[b] + pz[c] - qz[c]) * invH) / 3
    const vn = (vx - wx) * nx + (vy - wy) * ny + (vz - wz) * nz
    // Triangle area / (3 vertices) normalised by the rest area of one particle cell.
    const area = a2 * 0.5
    const f = (-CLOTH_AERO * vn * Math.abs(vn) * area) / (this.cellArea() * 3)
    const clampF = clamp(f, -60, 60)
    const ax = nx * clampF
    const ay = ny * clampF
    const az = nz * clampF
    fx[a] += ax
    fy[a] += ay
    fz[a] += az
    fx[b] += ax
    fy[b] += ay
    fz[b] += az
    fx[c] += ax
    fy[c] += ay
    fz[c] += az
  }

  private cellAreaCache = 0
  private cellArea(): number {
    if (this.cellAreaCache === 0) {
      // rest area of one quad: |right edge| x |down edge| (shear-free at rest)
      const w = Math.hypot(
        this.restX[1] - this.restX[0],
        this.restY[1] - this.restY[0],
        this.restZ[1] - this.restZ[0],
      )
      const hgt = Math.hypot(
        this.restX[this.cols] - this.restX[0],
        this.restY[this.cols] - this.restY[0],
        this.restZ[this.cols] - this.restZ[0],
      )
      this.cellAreaCache = Math.max(1e-4, w * hgt)
    }
    return this.cellAreaCache
  }

  private writePositions(): void {
    const out = this.positions
    for (let i = 0; i < this.count; i++) {
      out[i * 3] = this.px[i]
      out[i * 3 + 1] = this.py[i]
      out[i * 3 + 2] = this.pz[i]
    }
  }

  private updateBounds(): void {
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    let z0 = Infinity
    let z1 = -Infinity
    for (let i = 0; i < this.count; i++) {
      const x = this.px[i]
      const y = this.py[i]
      const z = this.pz[i]
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      if (z < z0) z0 = z
      if (z > z1) z1 = z
    }
    this.minX = x0
    this.maxX = x1
    this.minY = y0
    this.maxY = y1
    this.minZ = z0
    this.maxZ = z1
  }

  /** Particle accessors for tests/HUD. */
  particleY(col: number, row: number): number {
    return this.py[row * this.cols + col]
  }

  /** Writes positions into geometry.attributes.position (creating it if needed). */
  syncGeometry(geometry: THREE.BufferGeometry): void {
    let attr = geometry.getAttribute('position') as THREE.BufferAttribute | undefined
    if (!attr || attr.count !== this.count) {
      attr = new THREE.BufferAttribute(new Float32Array(this.positions.length), 3)
      attr.setUsage(THREE.DynamicDrawUsage)
      geometry.setAttribute('position', attr)
    }
    if (!geometry.index || geometry.index.count !== (this.cols - 1) * (this.rows - 1) * 6) {
      geometry.setIndex(new THREE.BufferAttribute(buildClothIndex(this.cols, this.rows), 1))
    }
    ;(attr.array as Float32Array).set(this.positions)
    attr.needsUpdate = true
    const first = this.syncCount === 0
    if (first || this.syncCount % 3 === 0) geometry.computeVertexNormals()
    if (first || this.syncCount % 8 === 0) geometry.computeBoundingSphere()
    this.syncCount++
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * 7a. Compile pad: a Hookean plate. The world feeds `currentMass`; compression is
 *     m_eff c'' = M g - k c - d c' (clamped to [0, maxTravel]). `activated` latches
 *     once compression stays above the trigger threshold for ~0.4 s.
 * ════════════════════════════════════════════════════════════════════════════ */

const PAD_HOLD_TIME = 0.4
const PAD_PLATE_MASS = 1.5

export interface CompilePadOptions {
  id: string
  x: number
  z: number
  radius?: number
  restY?: number
  maxTravel?: number
  stiffness?: number
  damping?: number
  triggerMass?: number
}

export class CompilePadSpring {
  readonly id: string
  readonly x: number
  readonly z: number
  readonly radius: number
  readonly restY: number
  readonly maxTravel: number
  readonly triggerMass: number
  readonly stiffness: number
  readonly damping: number
  /** Compression (m) at which the latch timer runs. */
  readonly threshold: number
  compression = 0
  velocity = 0
  currentMass = 0
  activated = false
  progress = 0
  private hold = 0
  private acc = 0

  constructor(opts: CompilePadOptions) {
    this.id = String(opts.id)
    this.x = num(opts.x, 0)
    this.z = num(opts.z, 0)
    this.radius = clamp(num(opts.radius, 1.2), 0.2, 12)
    this.restY = num(opts.restY, 0)
    this.maxTravel = clamp(num(opts.maxTravel, 0.25), 0.02, 2)
    this.triggerMass = clamp(num(opts.triggerMass, 10), 0.1, 2000)
    this.stiffness = clamp(
      num(opts.stiffness, (this.triggerMass * G) / (0.55 * this.maxTravel)),
      10,
      1e6,
    )
    this.damping = clamp(
      num(opts.damping, 2 * 0.8 * Math.sqrt(this.stiffness * (PAD_PLATE_MASS + this.triggerMass * 0.5))),
      0,
      1e5,
    )
    this.threshold = Math.min(
      0.85 * ((this.triggerMass * G) / this.stiffness),
      0.95 * this.maxTravel,
    )
  }

  /** Current plate surface height. */
  get plateY(): number {
    return this.restY - this.compression
  }

  reset(): void {
    this.compression = 0
    this.velocity = 0
    this.currentMass = 0
    this.activated = false
    this.progress = 0
    this.hold = 0
  }

  step(rawDt: number): void {
    const dt = clamp(num(rawDt, 0), 0, MAX_DT)
    this.acc += dt
    let steps = 0
    while (this.acc >= SUB_DT - 1e-9 && steps < MAX_SUBSTEPS) {
      this.acc -= SUB_DT
      steps++
      const h = SUB_DT
      const mEff = PAD_PLATE_MASS + this.currentMass
      const f = this.currentMass * G - this.stiffness * this.compression - this.damping * this.velocity
      this.velocity = clamp(this.velocity + (f / mEff) * h, -3, 3)
      this.compression += this.velocity * h
      if (this.compression < 0) {
        this.compression = 0
        this.velocity = Math.max(0, this.velocity)
      } else if (this.compression > this.maxTravel) {
        this.compression = this.maxTravel
        this.velocity = Math.min(0, this.velocity)
      }
    }
    if (steps >= MAX_SUBSTEPS) this.acc = 0
    if (dt > 0) {
      if (this.compression >= this.threshold) this.hold += dt
      else this.hold = Math.max(0, this.hold - dt)
      if (this.hold >= PAD_HOLD_TIME) this.activated = true
      this.progress = this.activated
        ? 1
        : 0.5 * clamp01(this.compression / this.threshold) +
          0.5 * clamp01(this.hold / PAD_HOLD_TIME)
    }
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * 2. Rigid bodies
 *
 * Shapes. Spheres (sphere/core/shard) are true rolling spheres: inertia 2/5 m r²,
 * friction impulses couple linear and angular velocity, so a ball released on a
 * slope rolls at 5/7 g sinθ. Boxes (crate/crt/monolith) are upright AABBs: they
 * slide with Coulomb friction and only wobble visually (rx/rz) - that keeps stacks
 * rock-stable without a full OBB manifold generator.
 *
 * Solver. Per sub-step: integrate forces -> build speculative contacts (pairs from the
 * hash grid, player capsule, terrain/deck/pad) -> 8 Gauss-Seidel passes of
 * accumulated normal impulses (clamped >= 0) + clamped Coulomb friction -> integrate
 * positions. Speculative contacts (target closing speed -sep/h) never tunnel; a capped
 * Baumgarte bias removes residual penetration; restitution only above 1.2 m/s.
 * ════════════════════════════════════════════════════════════════════════════ */

interface KindDef {
  radius: number
  mass: number
  restitution: number
  friction: number
  /** Nominal material density (kg/m³) used ONLY for buoyancy (mass-independent). */
  density: number
  sphere: boolean
}

const KIND_DEFS: Record<RigidBody3DKind, KindDef> = {
  crate: { radius: 0.55, mass: 6, restitution: 0.22, friction: 0.7, density: 450, sphere: false },
  sphere: { radius: 0.45, mass: 3, restitution: 0.62, friction: 0.45, density: 600, sphere: true },
  crt: { radius: 0.55, mass: 8, restitution: 0.15, friction: 0.6, density: 1300, sphere: false },
  core: { radius: 0.32, mass: 12, restitution: 0.35, friction: 0.5, density: 900, sphere: true },
  monolith: { radius: 1.1, mass: 40, restitution: 0.05, friction: 0.8, density: 2600, sphere: false },
  shard: { radius: 0.22, mass: 0.8, restitution: 0.4, friction: 0.55, density: 700, sphere: true },
}

const BOUNCE_THRESHOLD = 1.2

class Body implements RigidBody3DState {
  id = ''
  kind: RigidBody3DKind = 'crate'
  x = 0
  y = 0
  z = 0
  vx = 0
  vy = 0
  vz = 0
  rx = 0
  ry = 0
  rz = 0
  wx = 0
  wy = 0
  wz = 0
  mass = 1
  invMass = 1
  radius = 0.5
  restitution = 0.3
  friction = 0.6
  gravityScale = 1
  sleeping = false
  grounded = false
  submerged = 0
  impact = 0
  tag?: string
  // shape
  isSphere = false
  hx = 0.4
  hy = 0.4
  hz = 0.4
  footR = 0.5
  invI = 0
  density = 500
  // orientation quaternion (spheres)
  qx = 0
  qy = 0
  qz = 0
  qw = 1
  // bookkeeping
  sleepT = 0
  spawnX = 0
  spawnY = 0
  spawnZ = 0
  phase = 0
  relPrev = 1
  touching = false
  inField = false
  // ground contact (terrain / deck / pad)
  gHas = false
  gnx = 0
  gny = 1
  gnz = 0
  gsep = 0
  gv = 0
  gcb = 0
  gvn0 = 0
  gjn = 0
  gjtx = 0
  gjty = 0
  gjtz = 0
  gSrc = 0
  supKg = 0
  supT = 99
  supSrc = 0
}

class Contact {
  a!: Body
  b!: Body
  nx = 0
  ny = 1
  nz = 0
  ra = 0
  rb = 0
  ima = 0
  imb = 0
  iIa = 0
  iIb = 0
  K = 1
  Kt = 1
  cb = 0
  mu = 0.5
  jn = 0
  jtx = 0
  jty = 0
  jtz = 0
  vn0 = 0
  sep = 0
}

interface PendulumEntry {
  id: string
  x: number
  y: number
  z: number
  pendulum: Pendulum2D
}

function eulerToQuat(b: Body): void {
  const c1 = Math.cos(b.rx * 0.5)
  const c2 = Math.cos(b.ry * 0.5)
  const c3 = Math.cos(b.rz * 0.5)
  const s1 = Math.sin(b.rx * 0.5)
  const s2 = Math.sin(b.ry * 0.5)
  const s3 = Math.sin(b.rz * 0.5)
  // three.js 'XYZ' order
  b.qx = s1 * c2 * c3 + c1 * s2 * s3
  b.qy = c1 * s2 * c3 - s1 * c2 * s3
  b.qz = c1 * c2 * s3 + s1 * s2 * c3
  b.qw = c1 * c2 * c3 - s1 * s2 * s3
}

function quatToEuler(b: Body): void {
  const { qx: x, qy: y, qz: z, qw: w } = b
  const m11 = 1 - 2 * (y * y + z * z)
  const m12 = 2 * (x * y - z * w)
  const m13 = 2 * (x * z + y * w)
  const m22 = 1 - 2 * (x * x + z * z)
  const m23 = 2 * (y * z - x * w)
  const m32 = 2 * (y * z + x * w)
  const m33 = 1 - 2 * (x * x + y * y)
  b.ry = Math.asin(clamp(m13, -1, 1))
  if (Math.abs(m13) < 0.9999999) {
    b.rx = Math.atan2(-m23, m33)
    b.rz = Math.atan2(-m12, m11)
  } else {
    b.rx = Math.atan2(m32, m22)
    b.rz = 0
  }
}

export interface BroadWorldOptions {
  bounds: BroadWorldBounds
  sampleTerrainHeight: (x: number, z: number) => number
  gravityY?: number
  waterLevel?: number | null
  obstacles?: StaticObstacle2D[]
}

export class BroadPhysicsWorld {
  gravityY: number
  readonly bodies: RigidBody3DState[]
  readonly forceFields: ForceFieldVolume[] = []
  readonly bridges: SuspensionBridgeSolver[] = []
  readonly cloths: VerletClothPatch[] = []
  readonly compilePads: CompilePadSpring[] = []
  readonly buoyancy: BuoyancyField | null
  /** Additive: surface-crossing events of the last step. */
  readonly splashEvents: SplashEvent[] = []
  /** Additive: velocity change (m/s) the bodies would impart on the player this step. */
  readonly playerReaction = new THREE.Vector3()
  /** Additive: player velocity derived from successive playerPos. */
  readonly playerVelocity = new THREE.Vector3()
  /** Additive: top of a body the player's feet are resting on (null if none). */
  playerSupportHeight: number | null = null
  readonly bounds: BroadWorldBounds
  obstacles: StaticObstacle2D[]

  private readonly list: Body[] = []
  private readonly sampleTerrain: (x: number, z: number) => number
  private readonly grid = new SpatialHashGrid(2.5)
  private readonly pairBuf: [number, number][] = []
  private readonly contacts: Contact[] = []
  private nContacts = 0
  private readonly pendulums: PendulumEntry[] = []
  private readonly splashPool: SplashEvent[] = []
  private padAccum: number[] = []
  private simTime = 0
  private fractureSeq = 0
  private lastCollisions = 0
  private playerSeeded = false
  private playerActive = false
  private prevPx = 0
  private prevPy = 0
  private prevPz = 0
  private px = 0
  private py = 0
  private pz = 0
  private readonly playerBody = new Body()
  // scratch (field accumulation, terrain normal, contact geometry)
  private fAx = 0
  private fAy = 0
  private fAz = 0
  private fDamp = 0
  private fAnti = 0
  private cnx = 0
  private cny = 1
  private cnz = 0
  private csep = 0
  private splashCount = 0

  constructor(opts: BroadWorldOptions) {
    this.bounds = {
      minX: num(opts.bounds.minX, -100),
      maxX: num(opts.bounds.maxX, 100),
      minZ: num(opts.bounds.minZ, -100),
      maxZ: num(opts.bounds.maxZ, 100),
      minY: opts.bounds.minY === undefined ? undefined : num(opts.bounds.minY, -1000),
    }
    this.sampleTerrain = opts.sampleTerrainHeight
    this.gravityY = clamp(num(opts.gravityY, -9.81), -60, 60)
    this.obstacles = opts.obstacles ?? []
    this.buoyancy =
      opts.waterLevel === null || opts.waterLevel === undefined
        ? null
        : new BuoyancyField(opts.waterLevel)
    this.bodies = this.list
    const pb = this.playerBody
    pb.id = '__player__'
    pb.mass = PLAYER_MASS
    pb.invMass = 1 / PLAYER_MASS
    pb.friction = 0.4
    pb.restitution = 0.1
    pb.isSphere = true
  }

  /** Simulation seconds elapsed. */
  get time(): number {
    return this.simTime
  }

  setGravity(y: number): void {
    this.gravityY = clamp(num(y, -9.81), -60, 60)
  }

  /* ───────────────────────────── registration ───────────────────────────── */

  addBody(spec: RigidBody3DSpec): RigidBody3DState {
    const def = KIND_DEFS[spec.kind] ?? KIND_DEFS.crate
    if (this.getBody(spec.id)) this.removeBody(spec.id)
    const b = new Body()
    b.id = String(spec.id)
    b.kind = KIND_DEFS[spec.kind] ? spec.kind : 'crate'
    b.tag = spec.tag
    b.isSphere = def.sphere
    const he = spec.halfExtents
    let radius = clamp(num(spec.radius, def.radius), 0.05, 6)
    if (he && !def.sphere) {
      b.hx = clamp(num(he[0], 0.4), 0.03, 6)
      b.hy = clamp(num(he[1], 0.4), 0.03, 6)
      b.hz = clamp(num(he[2], 0.4), 0.03, 6)
      if (spec.radius === undefined) radius = clamp(Math.hypot(b.hx, b.hy, b.hz), 0.05, 8)
    } else if (b.kind === 'crt') {
      b.hx = radius * 0.8
      b.hy = radius * 0.7
      b.hz = radius * 0.7
    } else if (b.kind === 'monolith') {
      b.hx = radius * 0.38
      b.hy = radius
      b.hz = radius * 0.38
    } else {
      b.hx = b.hy = b.hz = radius * 0.8
    }
    b.radius = radius
    b.footR = def.sphere ? radius : Math.hypot(b.hx, b.hz)
    b.mass = clamp(num(spec.mass, def.mass), 0.02, 5000)
    b.invMass = 1 / b.mass
    b.invI = def.sphere ? 1 / (0.4 * b.mass * radius * radius) : 0
    b.restitution = clamp(num(spec.restitution, def.restitution), 0, 0.98)
    b.friction = clamp(num(spec.friction, def.friction), 0, 2)
    b.gravityScale = clamp(num(spec.gravityScale, 1), -3, 3)
    b.density = def.density
    b.x = b.spawnX = num(spec.position?.[0], 0)
    b.y = b.spawnY = num(spec.position?.[1], 0)
    b.z = b.spawnZ = num(spec.position?.[2], 0)
    b.vx = clamp(num(spec.velocity?.[0], 0), -MAX_SPEED, MAX_SPEED)
    b.vy = clamp(num(spec.velocity?.[1], 0), -MAX_SPEED, MAX_SPEED)
    b.vz = clamp(num(spec.velocity?.[2], 0), -MAX_SPEED, MAX_SPEED)
    b.wx = clamp(num(spec.angularVelocity?.[0], 0), -MAX_SPIN, MAX_SPIN)
    b.wy = clamp(num(spec.angularVelocity?.[1], 0), -MAX_SPIN, MAX_SPIN)
    b.wz = clamp(num(spec.angularVelocity?.[2], 0), -MAX_SPIN, MAX_SPIN)
    b.phase = (hashString(b.id) % 6283) / 1000
    eulerToQuat(b)
    b.relPrev = 1
    this.list.push(b)
    return b
  }

  removeBody(id: string): boolean {
    for (let i = 0; i < this.list.length; i++) {
      if (this.list[i].id === id) {
        this.list.splice(i, 1)
        return true
      }
    }
    return false
  }

  getBody(id: string): RigidBody3DState | undefined {
    for (let i = 0; i < this.list.length; i++) if (this.list[i].id === id) return this.list[i]
    return undefined
  }

  addForceField(field: ForceFieldVolume): ForceFieldVolume {
    field.radius = Math.max(0.05, num(field.radius, 1))
    field.height = Math.max(0.05, num(field.height, 1))
    field.strength = num(field.strength, 0)
    for (let i = 0; i < this.forceFields.length; i++) {
      if (this.forceFields[i].id === field.id) {
        this.forceFields[i] = field
        return field
      }
    }
    this.forceFields.push(field)
    return field
  }

  setForceFieldActive(id: string, active: boolean): void {
    for (let i = 0; i < this.forceFields.length; i++) {
      if (this.forceFields[i].id === id) this.forceFields[i].active = !!active
    }
  }

  addBridge(b: SuspensionBridgeSolver | BridgeOptions): SuspensionBridgeSolver {
    const bridge = b instanceof SuspensionBridgeSolver ? b : new SuspensionBridgeSolver(b)
    this.bridges.push(bridge)
    return bridge
  }

  addCloth(c: VerletClothPatch | ClothOptions): VerletClothPatch {
    const cloth = c instanceof VerletClothPatch ? c : new VerletClothPatch(c)
    this.cloths.push(cloth)
    return cloth
  }

  addCompilePad(p: CompilePadSpring | CompilePadOptions): CompilePadSpring {
    const pad = p instanceof CompilePadSpring ? p : new CompilePadSpring(p)
    this.compilePads.push(pad)
    this.padAccum.push(0)
    return pad
  }

  registerPendulum(id: string, position: [number, number, number], pendulum: Pendulum2D): void {
    const entry: PendulumEntry = {
      id,
      x: num(position[0], 0),
      y: num(position[1], 0),
      z: num(position[2], 0),
      pendulum,
    }
    for (let i = 0; i < this.pendulums.length; i++) {
      if (this.pendulums[i].id === id) {
        this.pendulums[i] = entry
        return
      }
    }
    this.pendulums.push(entry)
  }

  /* ───────────────────────────── fracture & pulse ───────────────────────────── */

  /**
   * Replaces a body with `shardCount` sphere shards. Masses sum to the original, burst
   * velocities are shifted to zero net momentum (so total linear momentum is exactly
   * preserved) and the shard spins are solved so total angular momentum about the
   * centre of mass (orbital + spin) equals the original body's I·ω.
   */
  fractureBody(id: string, shardCount = 8, burstSpeed = 4): RigidBody3DState[] {
    const idx = this.list.findIndex((b) => b.id === id)
    if (idx < 0) return []
    const src = this.list[idx]
    let n = clamp(Math.round(num(shardCount, 8)), 2, 24)
    n = Math.min(n, MAX_BODIES - (this.list.length - 1))
    if (n < 2) return []
    const speed = clamp(num(burstSpeed, 4), 0, 25)
    const rng = mulberry32(hashString(id) ^ Math.imul(++this.fractureSeq, 2654435761))
    const M = src.mass
    const R = src.radius
    const rs = Math.max(0.04, R * Math.pow(n, -1 / 3) * 0.8)

    const m = new Array<number>(n)
    let wsum = 0
    for (let i = 0; i < n; i++) {
      m[i] = 0.6 + 0.8 * rng()
      wsum += m[i]
    }
    for (let i = 0; i < n; i++) m[i] = (m[i] / wsum) * M

    // Fibonacci directions, jittered. r = offset from COM, b = burst velocity.
    const rX = new Array<number>(n)
    const rY = new Array<number>(n)
    const rZ = new Array<number>(n)
    const bX = new Array<number>(n)
    const bY = new Array<number>(n)
    const bZ = new Array<number>(n)
    let cx = 0
    let cy = 0
    let cz = 0
    for (let i = 0; i < n; i++) {
      const y = 1 - (2 * (i + 0.5)) / n
      const rad = Math.sqrt(Math.max(0, 1 - y * y))
      const phi = i * 2.399963 + rng() * 0.5
      const dx = Math.cos(phi) * rad
      const dz = Math.sin(phi) * rad
      const off = R * (0.55 + 0.2 * rng())
      rX[i] = dx * off
      rY[i] = y * off
      rZ[i] = dz * off
      const s = speed * (0.7 + 0.6 * rng())
      bX[i] = dx * s + (rng() - 0.5) * 0.3 * speed
      bY[i] = y * s + (rng() - 0.5) * 0.3 * speed + speed * 0.25
      bZ[i] = dz * s + (rng() - 0.5) * 0.3 * speed
      cx += m[i] * rX[i]
      cy += m[i] * rY[i]
      cz += m[i] * rZ[i]
    }
    cx /= M
    cy /= M
    cz /= M
    let pbx = 0
    let pby = 0
    let pbz = 0
    for (let i = 0; i < n; i++) {
      rX[i] -= cx
      rY[i] -= cy
      rZ[i] -= cz
      pbx += m[i] * bX[i]
      pby += m[i] * bY[i]
      pbz += m[i] * bZ[i]
    }
    pbx /= M
    pby /= M
    pbz /= M
    // orbital angular momentum about the COM, and shard spin inertias
    let lx = 0
    let ly = 0
    let lz = 0
    let iSum = 0
    for (let i = 0; i < n; i++) {
      bX[i] -= pbx
      bY[i] -= pby
      bZ[i] -= pbz
      lx += m[i] * (rY[i] * bZ[i] - rZ[i] * bY[i])
      ly += m[i] * (rZ[i] * bX[i] - rX[i] * bZ[i])
      lz += m[i] * (rX[i] * bY[i] - rY[i] * bX[i])
      iSum += 0.4 * m[i] * rs * rs
    }
    const iOld = 0.4 * M * R * R
    const wsx = (iOld * src.wx - lx) / iSum
    const wsy = (iOld * src.wy - ly) / iSum
    const wsz = (iOld * src.wz - lz) / iSum
    // zero-sum random tumble (inertia-weighted mean removed -> momentum unchanged)
    const dwx = new Array<number>(n)
    const dwy = new Array<number>(n)
    const dwz = new Array<number>(n)
    let mx = 0
    let my = 0
    let mz = 0
    for (let i = 0; i < n; i++) {
      dwx[i] = (rng() - 0.5) * 2 * (speed / R + 1)
      dwy[i] = (rng() - 0.5) * 2 * (speed / R + 1)
      dwz[i] = (rng() - 0.5) * 2 * (speed / R + 1)
      mx += m[i] * dwx[i]
      my += m[i] * dwy[i]
      mz += m[i] * dwz[i]
    }
    mx /= M
    my /= M
    mz /= M

    this.list.splice(idx, 1)
    const out: RigidBody3DState[] = []
    for (let i = 0; i < n; i++) {
      const shard = this.addBody({
        id: `${id}-shard-${i}`,
        kind: 'shard',
        position: [src.x + rX[i], src.y + rY[i], src.z + rZ[i]],
        velocity: [src.vx + bX[i], src.vy + bY[i], src.vz + bZ[i]],
        angularVelocity: [wsx + dwx[i] - mx, wsy + dwy[i] - my, wsz + dwz[i] - mz],
        mass: m[i],
        radius: rs,
        restitution: 0.4,
        friction: 0.55,
        gravityScale: src.gravityScale,
        tag: src.tag,
      })
      out.push(shard)
    }
    return out
  }

  /**
   * Radial pulse. Impulse (N·s) on a body at distance d is
   * impulse · f(d/radius) with f = (1/(1+4u) − 0.2)/0.8, a 1/distance-like falloff that
   * reaches exactly 0 at the edge. Returns the number of rigid bodies affected.
   */
  emitSignalPulse(origin: [number, number, number], radius: number, impulse: number): number {
    const ox = num(origin[0], 0)
    const oy = num(origin[1], 0)
    const oz = num(origin[2], 0)
    radius = Math.max(0.05, num(radius, 1))
    impulse = clamp(num(impulse, 0), -2000, 2000)
    if (impulse === 0) return 0
    const falloff = (d: number) => (1 / (1 + (4 * d) / radius) - 0.2) / 0.8
    let affected = 0
    for (let i = 0; i < this.list.length; i++) {
      const b = this.list[i]
      let dx = b.x - ox
      let dy = b.y - oy
      let dz = b.z - oz
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (d >= radius) continue
      if (d < 1e-4) {
        dx = 0
        dy = 1
        dz = 0
      } else {
        dx /= d
        dy /= d
        dz /= d
      }
      dy += 0.35
      const inv = 1 / Math.hypot(dx, dy, dz)
      const dv = clamp((impulse * falloff(d)) * b.invMass, -14, 14)
      b.vx += dx * inv * dv
      b.vy += dy * inv * dv
      b.vz += dz * inv * dv
      b.sleeping = false
      b.sleepT = 0
      b.impact = Math.max(b.impact, clamp01(Math.abs(dv) / 8))
      affected++
    }
    for (let k = 0; k < this.bridges.length; k++) {
      const br = this.bridges[k]
      for (let i = 0; i < br.planks.length; i++) {
        const p = br.planks[i]
        const d = Math.hypot(p.x - ox, p.y - oy, p.z - oz)
        if (d >= radius) continue
        br.applyVerticalImpulseAt(p.x, p.z, impulse * falloff(d) * (p.y >= oy ? 1 : -1), 0.5)
      }
    }
    for (let k = 0; k < this.cloths.length; k++) {
      this.cloths[k].applyImpulse([ox, oy, oz], radius, impulse * 0.15)
    }
    for (let k = 0; k < this.pendulums.length; k++) {
      const p = this.pendulums[k]
      const dx = p.x - ox
      const dz = p.z - oz
      const d = Math.sqrt(dx * dx + (p.y - oy) * (p.y - oy) + dz * dz)
      if (d >= radius) continue
      const dh = Math.hypot(dx, dz)
      const ux = dh > 1e-4 ? dx / dh : 0
      const uz = dh > 1e-4 ? dz / dh : 1
      const mag = impulse * falloff(d) * 0.06
      p.pendulum.impulse(ux * mag, uz * mag)
    }
    return affected
  }

  /* ───────────────────────────── stepping ───────────────────────────── */

  step(rawDt: number, playerPos: THREE.Vector3, wind: [number, number, number] = [0, 0, 0]): BroadStepStats {
    const dt = clamp(num(rawDt, 0), 0, MAX_DT)
    this.px = num(playerPos?.x, 0)
    this.py = num(playerPos?.y, 0)
    this.pz = num(playerPos?.z, 0)
    this.splashCount = 0
    this.splashEvents.length = 0
    let bridgeLoadKg = 0

    if (dt > 0) {
      this.updatePlayerVelocity(dt)
      const steps = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(dt / SUB_DT - 1e-6)))
      const h = dt / steps
      const decay = Math.exp(-4 * dt)
      for (let i = 0; i < this.list.length; i++) this.list[i].impact *= decay
      this.playerReaction.set(0, 0, 0)
      this.playerSupportHeight = null
      for (let k = 0; k < this.padAccum.length; k++) this.padAccum[k] = 0
      for (let s = 0; s < steps; s++) this.substep(h, steps, this.simTime + s * h)
      this.simTime += dt
      bridgeLoadKg = this.finishFrame(dt, wind)
    } else {
      for (let i = 0; i < this.bridges.length; i++) bridgeLoadKg += this.bridges[i].loadN / G
    }

    let awake = 0
    let maxImpact = 0
    for (let i = 0; i < this.list.length; i++) {
      const b = this.list[i]
      if (!b.sleeping) awake++
      if (b.impact > maxImpact) maxImpact = b.impact
    }
    let padCompressed = false
    for (let k = 0; k < this.compilePads.length; k++) {
      const p = this.compilePads[k]
      if (p.activated || p.compression >= p.threshold) padCompressed = true
    }
    return {
      bodies: this.list.length,
      awake,
      collisions: this.lastCollisions,
      maxImpact,
      splashes: this.splashCount,
      bridgeLoad: bridgeLoadKg,
      padCompressed,
    }
  }

  private updatePlayerVelocity(dt: number): void {
    const pv = this.playerVelocity
    if (!this.playerSeeded) {
      this.playerSeeded = true
      pv.set(0, 0, 0)
    } else {
      const dx = this.px - this.prevPx
      const dy = this.py - this.prevPy
      const dz = this.pz - this.prevPz
      if (dx * dx + dy * dy + dz * dz > 16) {
        pv.set(0, 0, 0) // teleport
      } else {
        const inv = 1 / dt
        const a = 0.6
        pv.x += (clamp(dx * inv, -12, 12) - pv.x) * a
        pv.y += (clamp(dy * inv, -12, 12) - pv.y) * a
        pv.z += (clamp(dz * inv, -12, 12) - pv.z) * a
      }
    }
    this.prevPx = this.px
    this.prevPy = this.py
    this.prevPz = this.pz
    this.playerActive = true
  }

  private terrain(x: number, z: number): number {
    const v = this.sampleTerrain(x, z)
    return v === v && v > -1e6 && v < 1e6 ? v : 0
  }

  private substep(h: number, steps: number, t0: number): void {
    const list = this.list
    const n = list.length
    this.nContacts = 0

    // 1. forces + velocity integration
    for (let i = 0; i < n; i++) {
      const b = list[i]
      b.touching = false
      if (b.sleeping) {
        if (this.forceFields.length > 0) {
          this.fieldAccel(b)
          if (b.inField) this.wake(b)
        }
        continue
      }
      b.grounded = false
      b.gHas = false
      this.integrateForces(b, h, t0)
    }

    // 2. broadphase + contacts
    this.grid.clear()
    for (let i = 0; i < n; i++) this.grid.insert(i, list[i].x, list[i].z, list[i].footR)
    const pairs = this.grid.queryPairs(this.pairBuf)
    for (let k = 0; k < pairs.length; k++) {
      const a = list[pairs[k][0]]
      const b = list[pairs[k][1]]
      if (a.sleeping && b.sleeping) continue
      this.buildPair(a, b, h)
    }
    const pb = this.playerBody
    if (this.playerActive) {
      pb.vx = this.playerVelocity.x
      pb.vy = this.playerVelocity.y
      pb.vz = this.playerVelocity.z
      this.buildPlayerContacts(h)
    }
    for (let i = 0; i < n; i++) {
      const b = list[i]
      if (!b.sleeping) this.buildGround(b, h)
    }
    const contactsThisStep = this.nContacts

    // 3. solve
    for (let it = 0; it < SOLVER_ITERATIONS; it++) {
      for (let k = 0; k < contactsThisStep; k++) this.solvePair(this.contacts[k])
      for (let i = 0; i < n; i++) {
        const b = list[i]
        if (!b.sleeping && b.gHas) this.solveGround(b)
      }
    }
    if (this.playerActive) {
      this.playerReaction.x += pb.vx - this.playerVelocity.x
      this.playerReaction.y += pb.vy - this.playerVelocity.y
      this.playerReaction.z += pb.vz - this.playerVelocity.z
    }

    // 4. post-solve bookkeeping (impacts, support flags, loads)
    let collisions = 0
    for (let k = 0; k < contactsThisStep; k++) {
      const c = this.contacts[k]
      if (c.jn <= 0) continue
      if (c.a !== pb && c.b !== pb) collisions++
      if (c.vn0 < -BOUNCE_THRESHOLD) {
        const imp = clamp01(-c.vn0 / 8)
        if (c.a !== pb && !c.a.sleeping) c.a.impact = Math.max(c.a.impact, imp)
        if (c.b !== pb && !c.b.sleeping) c.b.impact = Math.max(c.b.impact, imp)
      }
      if (c.a !== pb) c.a.touching = true
      if (c.b !== pb) c.b.touching = true
      if (c.ny > 0.5) c.b.grounded = true
      else if (c.ny < -0.5 && c.a !== pb) c.a.grounded = true
    }
    this.lastCollisions = collisions
    const invSteps = 1 / steps
    for (let i = 0; i < n; i++) {
      const b = list[i]
      if (b.sleeping) continue
      if (b.gHas) {
        if (b.gjn > 0 && b.gvn0 < -BOUNCE_THRESHOLD) {
          b.impact = Math.max(b.impact, clamp01(-b.gvn0 / 8))
          // visual wobble kick for boxes
          if (!b.isSphere) {
            const k = clamp(-b.gvn0, 0, 8) * 0.12
            b.wx += k * Math.sin(b.phase + t0 * 7)
            b.wz += k * Math.cos(b.phase + t0 * 7)
          }
        }
        if (b.gsep < 0.08) b.grounded = true
      }
      // Deck / pad weight. Contact impulses flicker on a moving surface, so the settled
      // weight (own mass, or the whole stack above it) is remembered for ~0.12 s.
      if (b.gHas && b.gSrc !== 0 && b.gsep < 0.12 && b.gjn > 0 && b.gvn0 > -1.5) {
        b.supKg = clamp(b.gjn / (G * h), b.mass, b.mass * 6)
        b.supT = 0
        b.supSrc = b.gSrc
      } else {
        b.supT += h
      }
      if (b.supSrc !== 0 && b.supT < 0.12) {
        if (b.supSrc === 1) this.deckLoadBody(b, b.supKg * G * invSteps)
        else this.padAccum[this.padIndexAt(b)] += b.supKg * invSteps
      }
    }

    // 5. integrate positions, orientation, obstacles, bounds
    for (let i = 0; i < n; i++) {
      const b = list[i]
      if (!b.sleeping) this.integratePosition(b, h)
    }
  }

  private wake(b: Body): void {
    b.sleeping = false
    b.sleepT = 0
  }

  private deckLoadBody(b: Body, forceN: number): void {
    for (let k = 0; k < this.bridges.length; k++) {
      if (this.bridges[k].sampleDeck(b.x, b.z)) {
        this.bridges[k].applyLoadAt(b.x, b.z, forceN)
        return
      }
    }
  }

  private padIndexAt(b: Body): number {
    for (let k = 0; k < this.compilePads.length; k++) {
      const p = this.compilePads[k]
      const dx = b.x - p.x
      const dz = b.z - p.z
      if (dx * dx + dz * dz <= p.radius * p.radius) return k
    }
    return 0
  }

  /* ───────────────────────────── force fields ───────────────────────────── */

  /**
   * Accumulates field accelerations for body b into fAx/fAy/fAz, extra velocity damping
   * into fDamp and the cancelled-gravity fraction into fAnti. Sets b.inField.
   */
  private fieldAccel(b: Body): void {
    this.fAx = 0
    this.fAy = 0
    this.fAz = 0
    this.fDamp = 0
    this.fAnti = 0
    b.inField = false
    const fields = this.forceFields
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i]
      if (!f.active) continue
      const halfH = f.height * 0.5
      const dy = b.y - f.position[1]
      if (dy > halfH || dy < -halfH) continue
      const dx = b.x - f.position[0]
      const dz = b.z - f.position[2]
      const d2 = dx * dx + dz * dz
      const R = f.radius
      if (d2 >= R * R) continue
      const d = Math.sqrt(d2)
      const u = d / R
      // radial profile (1 on the axis -> 0 at the wall), soft vertical taper at the caps
      const tv = smooth01((halfH - Math.abs(dy)) / (halfH * 0.3 + 1e-6))
      const w = (1 - u * u) * tv
      if (w <= 0.001) continue
      b.inField = true
      const s = f.strength
      const inv = d > 1e-3 ? 1 / d : 0
      switch (f.kind) {
        case 'vortex': {
          // Relax tangential speed to a swirl target, feed forward the centripetal
          // acceleration v²/r and spring the radius toward 0.4R, so debris ORBITS
          // (a bare tangential force would simply fling it out of the volume).
          const tx = -dz * inv
          const tz = dx * inv
          const ex = dx * inv
          const ez = dz * inv
          const vth = b.vx * tx + b.vz * tz
          const vr = b.vx * ex + b.vz * ez
          const target = 0.4 * s * w
          const inward = Math.min(40, (vth * vth) / Math.max(d, 0.4)) + 3 * (d - 0.4 * R)
          const at = (target - vth) * 2.5
          const ar = -inward - 2.5 * vr * w
          this.fAx += tx * at + ex * ar
          this.fAz += tz * at + ez * ar
          this.fAy += 0.5 * s * w * (-dy / halfH) - 1.5 * w * b.vy
          break
        }
        case 'updraft': {
          this.fAy += s * w
          this.fAx -= dx * inv * 0.25 * s * w * u
          this.fAz -= dz * inv * 0.25 * s * w * u
          this.fDamp += 0.6 * w
          break
        }
        case 'attractor': {
          const d3 = Math.sqrt(d2 + dy * dy)
          const soft = d3 < 0.6 ? d3 / 0.6 : 1
          const k = d3 > 1e-3 ? (-s * w * soft) / d3 : 0
          this.fAx += dx * k
          this.fAy += dy * k
          this.fAz += dz * k
          this.fDamp += 0.35 * w
          break
        }
        case 'repulsor': {
          const d3 = Math.sqrt(d2 + dy * dy)
          const k = d3 > 1e-3 ? (s * w * (0.4 + 0.6 * (1 - u))) / d3 : 0
          if (d3 > 1e-3) {
            this.fAx += dx * k
            this.fAy += dy * k
            this.fAz += dz * k
          } else {
            this.fAy += s * w
          }
          break
        }
      }
      const anti = clamp01(f.antiGravity ?? 0) * clamp01(w * 3)
      if (anti > this.fAnti) this.fAnti = anti
    }
  }

  /* ───────────────────────────── per-body forces ───────────────────────────── */

  private integrateForces(b: Body, h: number, t: number): void {
    b.inField = false
    let damp = 0
    let ax = 0
    let ay = 0
    let az = 0
    if (this.forceFields.length > 0) {
      this.fieldAccel(b)
      ax = this.fAx
      ay = this.fAy
      az = this.fAz
      damp = this.fDamp
    }
    ay += this.gravityY * b.gravityScale * (1 - this.fAnti * (b.inField ? 1 : 0))
    b.vx += ax * h
    b.vy += ay * h
    b.vz += az * h
    if (damp > 0) {
      const k = 1 / (1 + damp * h)
      b.vx *= k
      b.vy *= k
      b.vz *= k
    }
    if (this.buoyancy) this.applyBuoyancy(b, h, t)
    else b.submerged = 0
    // light air drag
    const air = 1 - 0.05 * h
    b.vx *= air
    b.vy *= air
    b.vz *= air
    const sp2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz
    if (sp2 > MAX_SPEED * MAX_SPEED || sp2 !== sp2) {
      if (sp2 !== sp2) {
        b.vx = b.vy = b.vz = 0
      } else {
        const s = MAX_SPEED / Math.sqrt(sp2)
        b.vx *= s
        b.vy *= s
        b.vz *= s
      }
    }
  }

  /**
   * Archimedes: the buoyant ACCELERATION is |g|·(ρw/ρb)·s where s is the submerged
   * volume fraction (sphere: spherical-cap formula; box: depth/height). Equilibrium is
   * therefore at s = ρb/ρw, i.e. the density-implied depth. Drag is linear + quadratic
   * in velocity relative to a slowly rotating drift current, applied as a bounded
   * velocity relaxation so it can never overshoot.
   */
  private applyBuoyancy(b: Body, h: number, t: number): void {
    const bu = this.buoyancy as BuoyancyField
    const ext = b.isSphere ? b.radius : b.hy
    const bottom = b.y - ext
    if (bottom > bu.waterLevel + 0.55) {
      b.submerged = 0
      b.relPrev = 1
      return
    }
    const surface = bu.sampleWaveHeight(b.x, b.z, t)
    const rel = b.y - surface
    // surface crossing -> splash
    if (b.relPrev * rel < 0 && Math.abs(b.vy) > 2.2) this.recordSplash(b, surface)
    b.relPrev = rel === 0 ? 1e-6 : rel
    const depth = surface - bottom
    let s: number
    if (depth <= 0) s = 0
    else if (b.isSphere) {
      const d = Math.min(depth, 2 * ext)
      s = (d * d * (3 * ext - d)) / (4 * ext * ext * ext)
    } else {
      s = clamp01(depth / (2 * ext))
    }
    b.submerged = s
    if (s <= 0) return
    const ratio = bu.waterDensity / b.density
    const g = Math.abs(this.gravityY) * Math.max(0, b.gravityScale)
    b.vy += g * ratio * s * h
    // gentle drift current
    const cx = 0.22 * Math.cos(t * 0.07)
    const cz = 0.12 * Math.sin(t * 0.05 + 1)
    const rvx = b.vx - cx
    const rvy = b.vy
    const rvz = b.vz - cz
    const speed = Math.sqrt(rvx * rvx + rvy * rvy + rvz * rvz)
    const k = Math.min(0.9, s * (1.8 + (0.35 * ratio * speed) / ext) * h)
    b.vx -= rvx * k
    b.vy -= rvy * k
    b.vz -= rvz * k
    const ka = Math.max(0, 1 - Math.min(0.9, 2.5 * s * h))
    b.wx *= ka
    b.wy *= ka
    b.wz *= ka
    if (b.sleeping) this.wake(b)
  }

  private recordSplash(b: Body, surface: number): void {
    this.splashCount++
    let ev = this.splashPool[this.splashEvents.length]
    if (!ev) {
      ev = { id: '', x: 0, z: 0, y: 0, speed: 0 }
      this.splashPool.push(ev)
    }
    ev.id = b.id
    ev.x = b.x
    ev.z = b.z
    ev.y = surface
    ev.speed = Math.abs(b.vy)
    this.splashEvents.push(ev)
    b.impact = Math.max(b.impact, clamp01(Math.abs(b.vy) / 10))
  }

  /* ───────────────────────────── contact generation ───────────────────────────── */

  private sphereBox(s: Body, bx: Body): void {
    const qx = clamp(s.x, bx.x - bx.hx, bx.x + bx.hx)
    const qy = clamp(s.y, bx.y - bx.hy, bx.y + bx.hy)
    const qz = clamp(s.z, bx.z - bx.hz, bx.z + bx.hz)
    const dx = s.x - qx
    const dy = s.y - qy
    const dz = s.z - qz
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 > 1e-10) {
      const d = Math.sqrt(d2)
      this.cnx = dx / d
      this.cny = dy / d
      this.cnz = dz / d
      this.csep = d - s.radius
      return
    }
    // centre inside the box: leave through the nearest face
    const px = bx.hx - Math.abs(s.x - bx.x)
    const py = bx.hy - Math.abs(s.y - bx.y)
    const pz = bx.hz - Math.abs(s.z - bx.z)
    this.cnx = this.cny = this.cnz = 0
    let pen: number
    if (py <= px && py <= pz) {
      this.cny = s.y >= bx.y ? 1 : -1
      pen = py
    } else if (px <= pz) {
      this.cnx = s.x >= bx.x ? 1 : -1
      pen = px
    } else {
      this.cnz = s.z >= bx.z ? 1 : -1
      pen = pz
    }
    this.csep = -pen - s.radius
  }

  private buildPair(a: Body, b: Body, h: number): void {
    let ra = 0
    let rb = 0
    if (a.isSphere) {
      if (b.isSphere) {
        const dx = b.x - a.x
        const dy = b.y - a.y
        const dz = b.z - a.z
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
        this.csep = d - a.radius - b.radius
        if (this.csep > 0.3) return
        if (d < 1e-6) {
          this.cnx = 0
          this.cny = 1
          this.cnz = 0
        } else {
          this.cnx = dx / d
          this.cny = dy / d
          this.cnz = dz / d
        }
        ra = a.radius
        rb = b.radius
      } else {
        this.sphereBox(a, b)
        if (this.csep > 0.3) return
        this.cnx = -this.cnx
        this.cny = -this.cny
        this.cnz = -this.cnz
        ra = a.radius
      }
    } else if (b.isSphere) {
      this.sphereBox(b, a)
      if (this.csep > 0.3) return
      rb = b.radius
    } else {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const dz = b.z - a.z
      const ox = a.hx + b.hx - Math.abs(dx)
      const oy = a.hy + b.hy - Math.abs(dy)
      const oz = a.hz + b.hz - Math.abs(dz)
      this.cnx = this.cny = this.cnz = 0
      let pen: number
      if (oy <= ox + 0.01 && oy <= oz + 0.01) {
        this.cny = dy >= 0 ? 1 : -1
        pen = oy
      } else if (ox <= oz) {
        this.cnx = dx >= 0 ? 1 : -1
        pen = ox
      } else {
        this.cnz = dz >= 0 ? 1 : -1
        pen = oz
      }
      this.csep = -pen
      if (this.csep > 0.3) return
    }
    this.pushContact(a, b, ra, rb, h)
  }

  /** Adds a contact for the geometry currently in cnx/cny/cnz/csep (normal a -> b). */
  private pushContact(a: Body, b: Body, ra: number, rb: number, h: number): void {
    const nx = this.cnx
    const ny = this.cny
    const nz = this.cnz
    const sep = this.csep
    const vn0 = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny + (b.vz - a.vz) * nz
    if (sep + vn0 * h > 0.02) return
    // an awake body touching a sleeper wakes it if it is moving
    if (a.sleeping !== b.sleeping && sep < 0.06) {
      const aw = a.sleeping ? b : a
      const sl = a.sleeping ? a : b
      if (aw.vx * aw.vx + aw.vy * aw.vy + aw.vz * aw.vz > 0.04) this.wake(sl)
    }
    const ima = a.sleeping ? 0 : a.invMass
    const imb = b.sleeping ? 0 : b.invMass
    if (ima + imb === 0) return
    let c = this.contacts[this.nContacts]
    if (!c) {
      c = new Contact()
      this.contacts[this.nContacts] = c
    }
    this.nContacts++
    const iIa = a.sleeping ? 0 : a.invI
    const iIb = b.sleeping ? 0 : b.invI
    c.a = a
    c.b = b
    c.nx = nx
    c.ny = ny
    c.nz = nz
    c.ra = ra
    c.rb = rb
    c.ima = ima
    c.imb = imb
    c.iIa = iIa
    c.iIb = iIb
    c.K = ima + imb
    c.Kt = c.K + iIa * ra * ra + iIb * rb * rb
    c.mu = Math.sqrt(a.friction * b.friction)
    c.sep = sep
    c.vn0 = vn0
    c.jn = 0
    c.jtx = c.jty = c.jtz = 0
    let bias = sep < 0 ? Math.min(3, (0.2 * Math.max(0, -sep - 0.005)) / h) : -sep / h
    if (vn0 < -BOUNCE_THRESHOLD && sep + vn0 * h < 0.02) {
      bias = Math.max(bias, -0.5 * (a.restitution + b.restitution) * vn0)
    }
    c.cb = bias
  }

  private buildPlayerContacts(h: number): void {
    const pb = this.playerBody
    const px = this.px
    const py = this.py
    const pz = this.pz
    const ya = py + PLAYER_RADIUS
    const yb = py + PLAYER_HEIGHT - PLAYER_RADIUS
    const list = this.list
    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      const ext = b.isSphere ? b.radius : b.hy
      if (b.y + ext < py - 0.05 || b.y - ext > py + PLAYER_HEIGHT + 0.05) continue
      const dx0 = b.x - px
      const dz0 = b.z - pz
      const reach = b.footR + PLAYER_RADIUS + 0.15
      if (dx0 * dx0 + dz0 * dz0 > reach * reach) continue
      const cy = clamp(b.y, ya, yb)
      let rb = 0
      if (b.isSphere) {
        const dy = b.y - cy
        const d = Math.sqrt(dx0 * dx0 + dy * dy + dz0 * dz0)
        this.csep = d - b.radius - PLAYER_RADIUS
        if (d < 1e-6) {
          this.cnx = 1
          this.cny = 0
          this.cnz = 0
        } else {
          this.cnx = dx0 / d
          this.cny = dy / d
          this.cnz = dz0 / d
        }
        rb = b.radius
      } else {
        const qx = clamp(px, b.x - b.hx, b.x + b.hx)
        const qy = clamp(cy, b.y - b.hy, b.y + b.hy)
        const qz = clamp(pz, b.z - b.hz, b.z + b.hz)
        const dx = qx - px
        const dy = qy - cy
        const dz = qz - pz
        const d2 = dx * dx + dy * dy + dz * dz
        if (d2 > 1e-10) {
          const d = Math.sqrt(d2)
          this.cnx = dx / d
          this.cny = dy / d
          this.cnz = dz / d
          this.csep = d - PLAYER_RADIUS
        } else {
          const ox = b.hx - Math.abs(px - b.x)
          const oz = b.hz - Math.abs(pz - b.z)
          this.cny = 0
          if (ox <= oz) {
            this.cnx = b.x >= px ? 1 : -1
            this.cnz = 0
            this.csep = -ox - PLAYER_RADIUS
          } else {
            this.cnx = 0
            this.cnz = b.z >= pz ? 1 : -1
            this.csep = -oz - PLAYER_RADIUS
          }
        }
      }
      if (this.csep > 0.3) continue
      if (this.cny < -0.7) {
        // body is under the player's feet: standing support, not a push
        const top = b.y + ext
        if (py >= top - 0.3 && py <= top + 0.4) {
          if (this.playerSupportHeight === null || top > this.playerSupportHeight) {
            this.playerSupportHeight = top
          }
        }
        continue
      }
      this.pushContact(pb, b, 0, rb, h)
    }
  }

  /**
   * Chooses the surface under a body (terrain, then bridge deck, then pad plate) and
   * builds its speculative ground contact. Terrain normals use a central difference.
   */
  private buildGround(b: Body, h: number): void {
    b.gHas = false
    b.gSrc = 0
    const sphere = b.isSphere
    const e0 = sphere ? b.radius : b.hy
    let gy = this.terrain(b.x, b.z)
    let src = 0
    let gv = 0
    for (let k = 0; k < this.bridges.length; k++) {
      const br = this.bridges[k]
      if (br.sampleDeck(b.x, b.z) && br.deckY > gy && b.y - e0 >= br.deckY - 0.35) {
        gy = br.deckY
        gv = br.deckVy
        src = 1
        break
      }
    }
    for (let k = 0; k < this.compilePads.length; k++) {
      const p = this.compilePads[k]
      const dx = b.x - p.x
      const dz = b.z - p.z
      if (dx * dx + dz * dz <= p.radius * p.radius && b.y - e0 >= p.plateY - 0.35) {
        gy = p.plateY
        gv = -p.velocity
        src = 2
        break
      }
    }
    const speed = Math.abs(b.vy) + Math.abs(b.vx) + Math.abs(b.vz)
    let nx = 0
    let ny = 1
    let nz = 0
    if (src === 0) {
      const foot = sphere ? b.radius : b.hx + b.hz
      if (b.y - e0 - gy > 0.4 + foot * 0.9 + speed * h * 2) return
      const eps = clamp(e0 * 0.6, 0.2, 0.6)
      const dhdx = (this.terrain(b.x + eps, b.z) - this.terrain(b.x - eps, b.z)) / (2 * eps)
      const dhdz = (this.terrain(b.x, b.z + eps) - this.terrain(b.x, b.z - eps)) / (2 * eps)
      const inv = 1 / Math.sqrt(dhdx * dhdx + 1 + dhdz * dhdz)
      nx = -dhdx * inv
      ny = inv
      nz = -dhdz * inv
    }
    const ext = sphere ? b.radius : b.hy * ny + Math.abs(nx) * b.hx + Math.abs(nz) * b.hz
    let sep = (b.y - gy) * ny - ext
    const vn0 = b.vx * nx + (b.vy - gv) * ny + b.vz * nz
    if (sep + vn0 * h > 0.02) return
    if (sep < -0.3) {
      b.y += (-sep - 0.05) / Math.max(ny, 0.2)
      sep = -0.05
    }
    b.gHas = true
    b.gnx = nx
    b.gny = ny
    b.gnz = nz
    b.gsep = sep
    b.gv = gv
    b.gSrc = src
    b.gvn0 = vn0
    b.gjn = 0
    b.gjtx = b.gjty = b.gjtz = 0
    let bias = sep < 0 ? Math.min(3, (0.2 * Math.max(0, -sep - 0.005)) / h) : -sep / h
    if (vn0 < -BOUNCE_THRESHOLD && sep + vn0 * h < 0.02) bias = Math.max(bias, -b.restitution * vn0)
    b.gcb = bias
  }

  /* ───────────────────────────── solver ───────────────────────────── */

  private solvePair(c: Contact): void {
    const a = c.a
    const b = c.b
    const nx = c.nx
    const ny = c.ny
    const nz = c.nz
    const ra = c.ra
    const rb = c.rb
    // contact velocity of b relative to a, including spin: v + w × r
    let rvx = b.vx - rb * (b.wy * nz - b.wz * ny) - (a.vx + ra * (a.wy * nz - a.wz * ny))
    let rvy = b.vy - rb * (b.wz * nx - b.wx * nz) - (a.vy + ra * (a.wz * nx - a.wx * nz))
    let rvz = b.vz - rb * (b.wx * ny - b.wy * nx) - (a.vz + ra * (a.wx * ny - a.wy * nx))
    const vn = rvx * nx + rvy * ny + rvz * nz
    const old = c.jn
    const nj = Math.max(0, old + (c.cb - vn) / c.K)
    const dj = nj - old
    c.jn = nj
    if (dj !== 0) {
      const px = dj * nx
      const py = dj * ny
      const pz = dj * nz
      a.vx -= px * c.ima
      a.vy -= py * c.ima
      a.vz -= pz * c.ima
      b.vx += px * c.imb
      b.vy += py * c.imb
      b.vz += pz * c.imb
      rvx += px * (c.ima + c.imb)
      rvy += py * (c.ima + c.imb)
      rvz += pz * (c.ima + c.imb)
    }
    if (c.mu <= 0 || nj <= 0) return
    const vn2 = rvx * nx + rvy * ny + rvz * nz
    const tx = rvx - vn2 * nx
    const ty = rvy - vn2 * ny
    const tz = rvz - vn2 * nz
    let jx = c.jtx - tx / c.Kt
    let jy = c.jty - ty / c.Kt
    let jz = c.jtz - tz / c.Kt
    const jm = Math.sqrt(jx * jx + jy * jy + jz * jz)
    const lim = c.mu * nj
    if (jm > lim) {
      const s = lim / jm
      jx *= s
      jy *= s
      jz *= s
    }
    const dx = jx - c.jtx
    const dy = jy - c.jty
    const dz = jz - c.jtz
    c.jtx = jx
    c.jty = jy
    c.jtz = jz
    a.vx -= dx * c.ima
    a.vy -= dy * c.ima
    a.vz -= dz * c.ima
    b.vx += dx * c.imb
    b.vy += dy * c.imb
    b.vz += dz * c.imb
    if (c.iIa > 0) {
      const k = c.iIa * ra
      a.wx -= k * (ny * dz - nz * dy)
      a.wy -= k * (nz * dx - nx * dz)
      a.wz -= k * (nx * dy - ny * dx)
    }
    if (c.iIb > 0) {
      const k = c.iIb * rb
      b.wx -= k * (ny * dz - nz * dy)
      b.wy -= k * (nz * dx - nx * dz)
      b.wz -= k * (nx * dy - ny * dx)
    }
  }

  /** Ground is a static (or deck/pad-moving) surface; the body is the "b" side. */
  private solveGround(b: Body): void {
    const nx = b.gnx
    const ny = b.gny
    const nz = b.gnz
    const sphere = b.isSphere
    const r = sphere ? b.radius : 0
    const im = b.invMass
    let rvx = b.vx - r * (b.wy * nz - b.wz * ny)
    let rvy = b.vy - b.gv - r * (b.wz * nx - b.wx * nz)
    let rvz = b.vz - r * (b.wx * ny - b.wy * nx)
    const vn = rvx * nx + rvy * ny + rvz * nz
    const old = b.gjn
    const nj = Math.max(0, old + (b.gcb - vn) / im)
    const dj = nj - old
    b.gjn = nj
    if (dj !== 0) {
      b.vx += dj * nx * im
      b.vy += dj * ny * im
      b.vz += dj * nz * im
      rvx += dj * nx * im
      rvy += dj * ny * im
      rvz += dj * nz * im
    }
    if (nj <= 0 || b.friction <= 0) return
    const vn2 = rvx * nx + rvy * ny + rvz * nz
    const tx = rvx - vn2 * nx
    const ty = rvy - vn2 * ny
    const tz = rvz - vn2 * nz
    const Kt = im + (sphere ? b.invI * r * r : 0)
    let jx = b.gjtx - tx / Kt
    let jy = b.gjty - ty / Kt
    let jz = b.gjtz - tz / Kt
    const jm = Math.sqrt(jx * jx + jy * jy + jz * jz)
    const lim = b.friction * nj
    if (jm > lim) {
      const s = lim / jm
      jx *= s
      jy *= s
      jz *= s
    }
    const dx = jx - b.gjtx
    const dy = jy - b.gjty
    const dz = jz - b.gjtz
    b.gjtx = jx
    b.gjty = jy
    b.gjtz = jz
    b.vx += dx * im
    b.vy += dy * im
    b.vz += dz * im
    if (sphere) {
      const k = b.invI * r
      b.wx -= k * (ny * dz - nz * dy)
      b.wy -= k * (nz * dx - nx * dz)
      b.wz -= k * (nx * dy - ny * dx)
    }
  }

  /* ───────────────────────────── integration ───────────────────────────── */

  private integratePosition(b: Body, h: number): void {
    const sp2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz
    if (sp2 > MAX_SPEED * MAX_SPEED) {
      const s = MAX_SPEED / Math.sqrt(sp2)
      b.vx *= s
      b.vy *= s
      b.vz *= s
    }
    const w2 = b.wx * b.wx + b.wy * b.wy + b.wz * b.wz
    if (w2 > MAX_SPIN * MAX_SPIN) {
      const s = MAX_SPIN / Math.sqrt(w2)
      b.wx *= s
      b.wy *= s
      b.wz *= s
    }
    b.x += b.vx * h
    b.y += b.vy * h
    b.z += b.vz * h
    const onGround = b.gHas && b.gsep < 0.06
    if (b.isSphere) {
      // q' = ½ ω q (world-frame ω), then renormalise
      const hh = 0.5 * h
      const qx = b.qx
      const qy = b.qy
      const qz = b.qz
      const qw = b.qw
      let nqx = qx + hh * (b.wx * qw + b.wy * qz - b.wz * qy)
      let nqy = qy + hh * (b.wy * qw + b.wz * qx - b.wx * qz)
      let nqz = qz + hh * (b.wz * qw + b.wx * qy - b.wy * qx)
      let nqw = qw + hh * (-b.wx * qx - b.wy * qy - b.wz * qz)
      const il = 1 / Math.sqrt(nqx * nqx + nqy * nqy + nqz * nqz + nqw * nqw)
      nqx *= il
      nqy *= il
      nqz *= il
      nqw *= il
      b.qx = nqx
      b.qy = nqy
      b.qz = nqz
      b.qw = nqw
      // rolling resistance on ground, tiny air spin damping otherwise
      const k = Math.max(0, 1 - (onGround ? 0.8 : 0.1) * h)
      b.wx *= k
      b.wy *= k
      b.wz *= k
    } else {
      b.ry += b.wy * h
      if (onGround) b.wy *= Math.max(0, 1 - 2.5 * h)
    }
    this.resolveStatics(b)
    if (b.y !== b.y || b.x !== b.x || b.z !== b.z || b.vx !== b.vx || b.vy !== b.vy || b.vz !== b.vz) {
      // never propagate NaN: fall back to the spawn point at rest
      b.x = b.spawnX
      b.y = b.spawnY
      b.z = b.spawnZ
      b.vx = b.vy = b.vz = 0
      b.wx = b.wy = b.wz = 0
    }
  }

  private resolveStatics(b: Body): void {
    const rad = b.isSphere ? b.radius : Math.max(b.hx, b.hz) * 1.05
    const obs = this.obstacles
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i]
      let nx = 0
      let nz = 0
      let pen = 0
      if (o.kind === 'circle') {
        const dx = b.x - o.x
        const dz = b.z - o.z
        const minD = o.r + rad
        const d2 = dx * dx + dz * dz
        if (d2 >= minD * minD) continue
        const d = Math.sqrt(d2)
        if (d > 1e-5) {
          nx = dx / d
          nz = dz / d
        } else {
          nx = 1
        }
        pen = minD - d
      } else {
        const rot = o.rot ?? 0
        const cs = Math.cos(-rot)
        const sn = Math.sin(-rot)
        const lx = (b.x - o.x) * cs - (b.z - o.z) * sn
        const lz = (b.x - o.x) * sn + (b.z - o.z) * cs
        const cx = clamp(lx, -o.hw, o.hw)
        const cz = clamp(lz, -o.hd, o.hd)
        const dlx = lx - cx
        const dlz = lz - cz
        const d2 = dlx * dlx + dlz * dlz
        if (d2 >= rad * rad) continue
        let lnx = 0
        let lnz = 0
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2)
          lnx = dlx / d
          lnz = dlz / d
          pen = rad - d
        } else {
          const ox = o.hw - Math.abs(lx)
          const oz = o.hd - Math.abs(lz)
          if (ox < oz) {
            lnx = lx >= 0 ? 1 : -1
            pen = ox + rad
          } else {
            lnz = lz >= 0 ? 1 : -1
            pen = oz + rad
          }
        }
        const cw = Math.cos(rot)
        const sw = Math.sin(rot)
        nx = lnx * cw - lnz * sw
        nz = lnx * sw + lnz * cw
      }
      b.x += nx * pen
      b.z += nz * pen
      const vn = b.vx * nx + b.vz * nz
      if (vn < 0) {
        const e = Math.min(b.restitution, 0.6)
        b.vx -= (1 + e) * vn * nx
        b.vz -= (1 + e) * vn * nz
        if (vn < -BOUNCE_THRESHOLD) b.impact = Math.max(b.impact, clamp01(-vn / 8))
      }
    }
    // world bounds (soft walls) and optional kill floor
    const bd = this.bounds
    const e = b.restitution * 0.6
    if (b.x < bd.minX + rad) {
      b.x = bd.minX + rad
      if (b.vx < 0) b.vx = -b.vx * e
    } else if (b.x > bd.maxX - rad) {
      b.x = bd.maxX - rad
      if (b.vx > 0) b.vx = -b.vx * e
    }
    if (b.z < bd.minZ + rad) {
      b.z = bd.minZ + rad
      if (b.vz < 0) b.vz = -b.vz * e
    } else if (b.z > bd.maxZ - rad) {
      b.z = bd.maxZ - rad
      if (b.vz > 0) b.vz = -b.vz * e
    }
    if (bd.minY !== undefined) {
      const ext = b.isSphere ? b.radius : b.hy
      if (b.y < bd.minY + ext) {
        b.y = bd.minY + ext
        if (b.vy < 0) b.vy = -b.vy * e
        b.grounded = true
      }
    }
  }

  /* ───────────────────────────── per-frame coupling ───────────────────────────── */

  /** Sleep, orientation output, cloth, bridge, pad. Returns bridge load in kg. */
  private finishFrame(dt: number, wind: [number, number, number]): number {
    const list = this.list
    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      if (b.sleeping) continue
      // orientation output
      if (b.isSphere) {
        quatToEuler(b)
      } else {
        // boxes follow the ground normal with a damped spring; wx/wz are the wobble rates
        let tx = 0
        let tz = 0
        if (b.gHas && b.gsep < 0.12) {
          tx = Math.atan2(b.gnz, b.gny)
          tz = -Math.atan2(b.gnx, b.gny)
        }
        const kS = 120
        const cD = 9
        b.wx += (-kS * (b.rx - tx) - cD * b.wx) * dt
        b.wz += (-kS * (b.rz - tz) - cD * b.wz) * dt
        b.wx = clamp(b.wx, -8, 8)
        b.wz = clamp(b.wz, -8, 8)
        b.rx = clamp(b.rx + b.wx * dt, -0.6, 0.6)
        b.rz = clamp(b.rz + b.wz * dt, -0.6, 0.6)
        if (b.ry > Math.PI) b.ry -= Math.PI * 2
        else if (b.ry < -Math.PI) b.ry += Math.PI * 2
      }
      // sleeping
      const sp2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz
      const w2 = b.isSphere ? b.wx * b.wx + b.wy * b.wy + b.wz * b.wz : b.wy * b.wy
      const supported = (b.gHas && b.gsep < 0.08) || b.touching
      const player =
        this.playerActive &&
        Math.abs(b.x - this.px) < b.footR + 1.2 &&
        Math.abs(b.z - this.pz) < b.footR + 1.2
      const blocked = b.inField || b.submerged > 0.02 || (b.supSrc !== 0 && b.supT < 0.3) || player
      if (supported && !blocked && sp2 < 0.0064 && w2 < 0.0225) {
        b.sleepT += dt
        if (b.sleepT > SLEEP_TIME) {
          b.sleeping = true
          b.vx = b.vy = b.vz = 0
          b.wx = b.wy = b.wz = 0
        }
      } else {
        b.sleepT = 0
      }
    }

    // cloth: player capsule + moving bodies, wind, ground
    const wxv = num(wind?.[0], 0)
    const wyv = num(wind?.[1], 0)
    const wzv = num(wind?.[2], 0)
    for (let k = 0; k < this.cloths.length; k++) {
      const cl = this.cloths[k]
      cl.step(dt, wxv, wyv, wzv)
      if (this.playerActive) {
        cl.collideSegment(
          this.px,
          this.py + PLAYER_RADIUS,
          this.pz,
          this.px,
          this.py + PLAYER_HEIGHT - PLAYER_RADIUS,
          this.pz,
          PLAYER_RADIUS,
        )
      }
      for (let i = 0; i < list.length; i++) {
        const b = list[i]
        if (b.sleeping) continue
        cl.collideSphere(b.x, b.y, b.z, b.isSphere ? b.radius : Math.max(b.hx, b.hy, b.hz))
      }
      cl.clampAbove((x, z) => this.terrain(x, z))
    }

    // bridges: player weight, then integrate
    let kg = 0
    for (let k = 0; k < this.bridges.length; k++) {
      const br = this.bridges[k]
      if (this.playerActive && br.sampleDeck(this.px, this.pz)) {
        if (this.py <= br.deckY + 0.4 && this.py >= br.deckY - 0.7) {
          br.applyLoadAt(this.px, this.pz, PLAYER_MASS * G)
        }
      }
      br.step(dt)
      kg += br.loadN / G
    }

    // pads: contact weight (+ player), then Hookean plate
    for (let k = 0; k < this.compilePads.length; k++) {
      const p = this.compilePads[k]
      let target = this.padAccum[k]
      if (this.playerActive) {
        const dx = this.px - p.x
        const dz = this.pz - p.z
        if (
          dx * dx + dz * dz <= p.radius * p.radius &&
          this.py >= p.plateY - 0.5 &&
          this.py <= p.plateY + 0.35
        ) {
          target += PLAYER_MASS
        }
      }
      p.currentMass += (target - p.currentMass) * (1 - Math.exp(-dt / 0.05))
      if (p.currentMass < 1e-3 && target === 0) p.currentMass = 0
      p.step(dt)
    }
    return kg
  }
}
