import * as THREE from 'three'
import { clamp, clamp01 } from '../../utils/math'

/* ════════════════════════════════════════════════════════════════════════════
 * 1. Shared Foliage Player-Parting & Wind Gust Uniforms (Zero Allocation)
 * ════════════════════════════════════════════════════════════════════════════ */

export const foliagePhysicsUniforms = {
  uPhysPlayerPos: { value: new THREE.Vector3(0, -100, 0) },
  uPhysPlayerVel: { value: new THREE.Vector3(0, 0, 0) },
  uPhysPlayerTrail: { value: new THREE.Vector3(0, -100, 0) },
  uPhysGustVec: { value: new THREE.Vector2(0, 0) },
}

const _prevPhysPos = new THREE.Vector3(0, -100, 0)
let _physSeeded = false

/**
 * Steps the shared foliage player-parting wake and directional storm gust field.
 * Called once per frame from WindDriver (Zero per-frame heap allocations).
 */
export function stepFoliagePhysics(
  dt: number,
  playerPos: THREE.Vector3,
  gustX = 0,
  gustZ = 0,
): void {
  const safeDt = clamp(dt, 0.0005, 0.05)
  const cur = foliagePhysicsUniforms.uPhysPlayerPos.value
  const trail = foliagePhysicsUniforms.uPhysPlayerTrail.value
  const vel = foliagePhysicsUniforms.uPhysPlayerVel.value

  if (!_physSeeded || cur.distanceToSquared(playerPos) > 25) {
    // Teleport / chapter jump: snap trail cleanly so vegetation doesn't streak across the map.
    cur.copy(playerPos)
    trail.copy(playerPos)
    _prevPhysPos.copy(playerPos)
    vel.set(0, 0, 0)
    _physSeeded = true
  } else {
    cur.copy(playerPos)
    const invDt = 1 / safeDt
    const instVx = clamp((cur.x - _prevPhysPos.x) * invDt, -10, 10)
    const instVz = clamp((cur.z - _prevPhysPos.z) * invDt, -10, 10)
    const vAlpha = 1 - Math.exp(-safeDt * 12)
    vel.x += (instVx - vel.x) * vAlpha
    vel.y = 0
    vel.z += (instVz - vel.z) * vAlpha
    _prevPhysPos.copy(cur)

    // Spring-lagged wake trail so parted grass recovers smoothly (~0.65s).
    const trailAlpha = 1 - Math.exp(-safeDt * 4.2)
    trail.lerp(cur, trailAlpha)
  }

  const g = foliagePhysicsUniforms.uPhysGustVec.value
  const gAlpha = 1 - Math.exp(-safeDt * 7.5)
  g.x += (gustX - g.x) * gAlpha
  g.y += (gustZ - g.y) * gAlpha
}

export function resetFoliagePhysics(): void {
  _physSeeded = false
  foliagePhysicsUniforms.uPhysPlayerPos.value.set(0, -100, 0)
  foliagePhysicsUniforms.uPhysPlayerTrail.value.set(0, -100, 0)
  foliagePhysicsUniforms.uPhysPlayerVel.value.set(0, 0, 0)
  foliagePhysicsUniforms.uPhysGustVec.value.set(0, 0)
}

/* ════════════════════════════════════════════════════════════════════════════
 * 2. 2.5D Deterministic Rigid-Body Prop Solver
 * ════════════════════════════════════════════════════════════════════════════ */

export type RigidPropKind = 'cart' | 'cone' | 'can' | 'branch'

export interface RigidPropSpec {
  id: string
  kind: RigidPropKind
  x: number
  z: number
  yaw?: number
  mass?: number
  radius?: number
  windArea?: number
  drag?: number
  angularDrag?: number
  alignToVelocity?: boolean
  restitution?: number
}

export interface RigidPropState {
  id: string
  kind: RigidPropKind
  x: number
  z: number
  vx: number
  vz: number
  yaw: number
  omega: number
  mass: number
  radius: number
  windArea: number
  drag: number
  angularDrag: number
  alignToVelocity: boolean
  restitution: number
  /** 0 = upright, 1 = knocked sideways (for cones / cans / branches). */
  tipped: number
  tipAngle: number
  tipAxis: number
  impact: number
}

export type RigidObstacle =
  | { kind: 'circle'; x: number; z: number; r: number }
  | { kind: 'box'; x: number; z: number; hw: number; hd: number; rot?: number }

export interface RigidWorldBounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

export interface RigidStepResult {
  totalImpact: number
  maxImpact: number
  impacts: number[]
}

const DEFAULT_PROP_PHYSICS: Record<
  RigidPropKind,
  {
    mass: number
    radius: number
    windArea: number
    drag: number
    angularDrag: number
    alignToVelocity: boolean
    restitution: number
  }
> = {
  cart: {
    mass: 16,
    radius: 0.56,
    windArea: 2.35,
    drag: 2.4,
    angularDrag: 3.6,
    alignToVelocity: true,
    restitution: 0.35,
  },
  cone: {
    mass: 2.6,
    radius: 0.24,
    windArea: 1.45,
    drag: 3.8,
    angularDrag: 4.5,
    alignToVelocity: false,
    restitution: 0.42,
  },
  can: {
    mass: 0.38,
    radius: 0.14,
    windArea: 1.85,
    drag: 1.35,
    angularDrag: 2.0,
    alignToVelocity: true,
    restitution: 0.62,
  },
  branch: {
    mass: 3.2,
    radius: 0.36,
    windArea: 1.15,
    drag: 4.2,
    angularDrag: 5.0,
    alignToVelocity: false,
    restitution: 0.22,
  },
}

function wrapAngle(a: number): number {
  let out = a
  while (out > Math.PI) out -= Math.PI * 2
  while (out < -Math.PI) out += Math.PI * 2
  return out
}

export class RigidPropWorld {
  readonly bodies: RigidPropState[]
  readonly bounds: RigidWorldBounds
  private obstacles: RigidObstacle[]
  private prevPlayerX = 0
  private prevPlayerZ = 0
  private playerSeeded = false
  private simTime = 0
  private readonly impactScratch: number[]

  constructor(
    specs: RigidPropSpec[],
    bounds: RigidWorldBounds,
    obstacles: RigidObstacle[] = [],
  ) {
    this.bounds = { ...bounds }
    this.obstacles = obstacles
    this.bodies = specs.map((spec) => {
      const def = DEFAULT_PROP_PHYSICS[spec.kind]
      return {
        id: spec.id,
        kind: spec.kind,
        x: spec.x,
        z: spec.z,
        vx: 0,
        vz: 0,
        yaw: spec.yaw ?? 0,
        omega: 0,
        mass: spec.mass ?? def.mass,
        radius: spec.radius ?? def.radius,
        windArea: spec.windArea ?? def.windArea,
        drag: spec.drag ?? def.drag,
        angularDrag: spec.angularDrag ?? def.angularDrag,
        alignToVelocity: spec.alignToVelocity ?? def.alignToVelocity,
        restitution: spec.restitution ?? def.restitution,
        tipped: spec.kind === 'can' ? 1 : 0,
        tipAngle: spec.kind === 'can' ? Math.PI * 0.5 : 0,
        tipAxis: spec.yaw ?? 0,
        impact: 0,
      }
    })
    this.impactScratch = new Array(this.bodies.length).fill(0)
  }

  setObstacles(obstacles: RigidObstacle[]): void {
    this.obstacles = obstacles
  }

  step(
    rawDt: number,
    playerPos: THREE.Vector3,
    gustX: number,
    gustZ: number,
    playerVelOverride?: { x: number; z: number },
  ): RigidStepResult {
    const dt = clamp(rawDt, 0.0005, 0.05)
    this.simTime += dt

    let pvx = 0
    let pvz = 0
    if (playerVelOverride) {
      pvx = playerVelOverride.x
      pvz = playerVelOverride.z
    } else if (this.playerSeeded) {
      pvx = clamp((playerPos.x - this.prevPlayerX) / dt, -8, 8)
      pvz = clamp((playerPos.z - this.prevPlayerZ) / dt, -8, 8)
    }
    this.prevPlayerX = playerPos.x
    this.prevPlayerZ = playerPos.z
    this.playerSeeded = true

    const playerRadius = 0.44
    let totalImpact = 0
    let maxImpact = 0

    // 1. Aerodynamic wind gust + linear/angular integration
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i]
      b.impact = 0

      // Per-body turbulent eddy modulation so carts & debris weave realistically
      const turbPhase = this.simTime * 1.45 + b.x * 0.37 + b.z * 0.29 + i * 2.13
      const eddyX = Math.sin(turbPhase) * 0.35 + Math.cos(turbPhase * 1.7) * 0.2
      const eddyZ = Math.cos(turbPhase * 0.92) * 0.35 - Math.sin(turbPhase * 1.4) * 0.2

      const effGustX = gustX * (0.85 + eddyX * 0.35) + eddyX * 0.12
      const effGustZ = gustZ * (0.85 + eddyZ * 0.35) + eddyZ * 0.12
      const gustMag = Math.hypot(effGustX, effGustZ)

      // Static breakaway threshold keeps heavier carts settled until real gusts hit
      const breakaway = b.kind === 'cart' ? Math.max(0, gustMag - 0.55) : gustMag
      const aeroScale = gustMag > 1e-4 ? (breakaway / gustMag) * (b.windArea / b.mass) : 0

      b.vx += effGustX * aeroScale * 1.65 * dt
      b.vz += effGustZ * aeroScale * 1.65 * dt

      // Caster wheels / cylindrical cans align gently into travel heading
      const speed = Math.hypot(b.vx, b.vz)
      if (b.alignToVelocity && speed > 0.12) {
        const targetYaw = Math.atan2(b.vx, b.vz)
        const diff = wrapAngle(targetYaw - b.yaw)
        b.omega += diff * Math.min(3.5, speed * 2.2) * dt
      } else if (gustMag > 0.9) {
        b.omega += Math.sin(turbPhase * 1.3) * 0.18 * (b.windArea / b.mass) * dt
      }

      const linDamp = Math.exp(-b.drag * dt)
      const angDamp = Math.exp(-b.angularDrag * dt)
      b.vx *= linDamp
      b.vz *= linDamp
      b.omega *= angDamp

      b.x += b.vx * dt
      b.z += b.vz * dt
      b.yaw = wrapAngle(b.yaw + b.omega * dt)

      // Tipping spring for cones when struck fast
      if (b.kind === 'cone') {
        const targetTip = b.tipped > 0.5 ? Math.PI * 0.48 : 0
        b.tipAngle += (targetTip - b.tipAngle) * Math.min(1, dt * 8.5)
      }
    }

    // 2. Player-vs-prop momentum exchange
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i]
      const dx = b.x - playerPos.x
      const dz = b.z - playerPos.z
      const minDist = playerRadius + b.radius
      const dist = Math.hypot(dx, dz)
      if (dist >= minDist) continue

      const nx = dist > 1e-4 ? dx / dist : Math.sin(b.yaw)
      const nz = dist > 1e-4 ? dz / dist : Math.cos(b.yaw)
      const overlap = minDist - dist
      b.x += nx * overlap
      b.z += nz * overlap

      const rvx = pvx - b.vx
      const rvz = pvz - b.vz
      const closing = rvx * nx + rvz * nz
      const pushSpeed = Math.max(closing, Math.hypot(pvx, pvz) * 0.45 + 0.65)
      const massFactor = 1.85 / (1 + b.mass * 0.18)
      b.vx += nx * pushSpeed * massFactor
      b.vz += nz * pushSpeed * massFactor

      // Off-center glancing blow imparts spin torque
      const tang = rvx * -nz + rvz * nx
      b.omega += tang * (0.9 / Math.max(0.18, b.radius)) * massFactor

      if (b.kind === 'cone' && pushSpeed > 1.25) {
        b.tipped = 1
        b.tipAxis = Math.atan2(nx, nz)
      }

      const imp = clamp01(pushSpeed / 4.2)
      b.impact = Math.max(b.impact, imp)
    }

    // 3. Prop-vs-prop elastic collisions
    for (let i = 0; i < this.bodies.length; i++) {
      const a = this.bodies[i]
      for (let j = i + 1; j < this.bodies.length; j++) {
        const b = this.bodies[j]
        const dx = b.x - a.x
        const dz = b.z - a.z
        const minDist = a.radius + b.radius
        const dist = Math.hypot(dx, dz)
        if (dist >= minDist) continue

        const nx = dist > 1e-4 ? dx / dist : 1
        const nz = dist > 1e-4 ? dz / dist : 0
        const overlap = minDist - dist
        const invA = 1 / a.mass
        const invB = 1 / b.mass
        const invSum = invA + invB

        a.x -= nx * overlap * (invA / invSum)
        a.z -= nz * overlap * (invA / invSum)
        b.x += nx * overlap * (invB / invSum)
        b.z += nz * overlap * (invB / invSum)

        const relVn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz
        if (relVn < 0) {
          const e = Math.min(a.restitution, b.restitution)
          const jImp = (-(1 + e) * relVn) / invSum
          a.vx -= nx * jImp * invA
          a.vz -= nz * jImp * invA
          b.vx += nx * jImp * invB
          b.vz += nz * jImp * invB
          const imp = clamp01(Math.abs(relVn) / 3.5)
          a.impact = Math.max(a.impact, imp)
          b.impact = Math.max(b.impact, imp)
        }
      }
    }

    // 4. Static obstacle collisions & world boundary clamping
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i]
      for (let k = 0; k < this.obstacles.length; k++) {
        const obs = this.obstacles[k]
        if (obs.kind === 'circle') {
          const dx = b.x - obs.x
          const dz = b.z - obs.z
          const minD = obs.r + b.radius
          const dist = Math.hypot(dx, dz)
          if (dist < minD) {
            const nx = dist > 1e-4 ? dx / dist : 1
            const nz = dist > 1e-4 ? dz / dist : 0
            b.x += nx * (minD - dist)
            b.z += nz * (minD - dist)
            const vn = b.vx * nx + b.vz * nz
            if (vn < 0) {
              b.vx -= (1 + b.restitution) * vn * nx
              b.vz -= (1 + b.restitution) * vn * nz
              b.impact = Math.max(b.impact, clamp01(-vn / 3.2))
            }
          }
        } else {
          const rot = obs.rot ?? 0
          const cos = Math.cos(-rot)
          const sin = Math.sin(-rot)
          const lx = (b.x - obs.x) * cos - (b.z - obs.z) * sin
          const lz = (b.x - obs.x) * sin + (b.z - obs.z) * cos
          const cx = clamp(lx, -obs.hw, obs.hw)
          const cz = clamp(lz, -obs.hd, obs.hd)
          const dlx = lx - cx
          const dlz = lz - cz
          const distSq = dlx * dlx + dlz * dlz
          if (distSq < b.radius * b.radius) {
            let lnx = 0
            let lnz = 0
            let pen = 0
            if (distSq > 1e-6) {
              const dist = Math.sqrt(distSq)
              lnx = dlx / dist
              lnz = dlz / dist
              pen = b.radius - dist
            } else {
              const ox = obs.hw - Math.abs(lx)
              const oz = obs.hd - Math.abs(lz)
              if (ox < oz) {
                lnx = lx >= 0 ? 1 : -1
                pen = ox + b.radius
              } else {
                lnz = lz >= 0 ? 1 : -1
                pen = oz + b.radius
              }
            }
            const cosW = Math.cos(rot)
            const sinW = Math.sin(rot)
            const wnx = lnx * cosW - lnz * sinW
            const wnz = lnx * sinW + lnz * cosW
            b.x += wnx * pen
            b.z += wnz * pen
            const vn = b.vx * wnx + b.vz * wnz
            if (vn < 0) {
              b.vx -= (1 + b.restitution) * vn * wnx
              b.vz -= (1 + b.restitution) * vn * wnz
              b.impact = Math.max(b.impact, clamp01(-vn / 3.2))
            }
          }
        }
      }

      // World boundaries
      const minX = this.bounds.minX + b.radius
      const maxX = this.bounds.maxX - b.radius
      const minZ = this.bounds.minZ + b.radius
      const maxZ = this.bounds.maxZ - b.radius
      if (b.x < minX) {
        b.x = minX
        if (b.vx < 0) b.vx = -b.vx * b.restitution
      } else if (b.x > maxX) {
        b.x = maxX
        if (b.vx > 0) b.vx = -b.vx * b.restitution
      }
      if (b.z < minZ) {
        b.z = minZ
        if (b.vz < 0) b.vz = -b.vz * b.restitution
      } else if (b.z > maxZ) {
        b.z = maxZ
        if (b.vz > 0) b.vz = -b.vz * b.restitution
      }

      this.impactScratch[i] = b.impact
      totalImpact += b.impact
      if (b.impact > maxImpact) maxImpact = b.impact
    }

    return {
      totalImpact,
      maxImpact,
      impacts: this.impactScratch,
    }
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * 3. Verlet Catenary Cable (Overhead Powerlines & String Lights)
 * ════════════════════════════════════════════════════════════════════════════ */

export class VerletCable {
  readonly nodes: THREE.Vector3[]
  private readonly prev: THREE.Vector3[]
  private readonly anchorA = new THREE.Vector3()
  private readonly anchorB = new THREE.Vector3()
  private readonly segLen: number
  private readonly damping: number
  private time = 0

  constructor(
    anchorA: readonly [number, number, number],
    anchorB: readonly [number, number, number],
    segments = 10,
    slack = 1.035,
    damping = 0.985,
  ) {
    const count = Math.max(3, segments + 1)
    this.anchorA.set(anchorA[0], anchorA[1], anchorA[2])
    this.anchorB.set(anchorB[0], anchorB[1], anchorB[2])
    const chord = this.anchorA.distanceTo(this.anchorB)
    this.segLen = (chord * Math.max(1.005, slack)) / (count - 1)
    this.damping = damping
    this.nodes = []
    this.prev = []

    const sagMax = chord * Math.sqrt(Math.max(0, slack * slack - 1)) * 0.45
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1)
      const p = new THREE.Vector3().lerpVectors(this.anchorA, this.anchorB, t)
      p.y -= 4 * t * (1 - t) * sagMax
      this.nodes.push(p)
      this.prev.push(p.clone())
    }
  }

  step(rawDt: number, gustX = 0, gustZ = 0, phaseOffset = 0): readonly THREE.Vector3[] {
    const dt = clamp(rawDt, 0.001, 0.033)
    const dtSq = dt * dt
    this.time += dt

    // Line direction to add realistic transverse vortex flutter
    const spanX = this.anchorB.x - this.anchorA.x
    const spanZ = this.anchorB.z - this.anchorA.z
    const spanLen = Math.hypot(spanX, spanZ) || 1
    const perpX = -spanZ / spanLen
    const perpZ = spanX / spanLen
    const gustMag = Math.hypot(gustX, gustZ)

    const last = this.nodes.length - 1
    for (let i = 1; i < last; i++) {
      const p = this.nodes[i]
      const q = this.prev[i]
      const vx = (p.x - q.x) * this.damping
      const vy = (p.y - q.y) * this.damping
      const vz = (p.z - q.z) * this.damping
      q.copy(p)

      const frac = i / last
      const flutter = Math.sin(this.time * 4.4 + frac * Math.PI * 2 + phaseOffset) * (0.45 + gustMag * 1.1)
      const ax = gustX * 2.3 + perpX * flutter
      const ay = -9.81 + Math.cos(this.time * 3.1 + frac * 3 + phaseOffset) * gustMag * 0.35
      const az = gustZ * 2.3 + perpZ * flutter

      p.x += vx + ax * dtSq
      p.y += vy + ay * dtSq
      p.z += vz + az * dtSq
    }

    // Distance constraint relaxation (4 passes keep cables crisp and inextensible)
    for (let iter = 0; iter < 4; iter++) {
      this.nodes[0].copy(this.anchorA)
      this.nodes[last].copy(this.anchorB)
      for (let i = 0; i < last; i++) {
        const a = this.nodes[i]
        const b = this.nodes[i + 1]
        const dx = b.x - a.x
        const dy = b.y - a.y
        const dz = b.z - a.z
        const dist = Math.hypot(dx, dy, dz) || 1e-5
        const diff = (dist - this.segLen) / dist
        if (i === 0) {
          b.x -= dx * diff
          b.y -= dy * diff
          b.z -= dz * diff
        } else if (i + 1 === last) {
          a.x += dx * diff
          a.y += dy * diff
          a.z += dz * diff
        } else {
          a.x += dx * diff * 0.5
          a.y += dy * diff * 0.5
          a.z += dz * diff * 0.5
          b.x -= dx * diff * 0.5
          b.y -= dy * diff * 0.5
          b.z -= dz * diff * 0.5
        }
      }
    }
    this.nodes[0].copy(this.anchorA)
    this.nodes[last].copy(this.anchorB)
    return this.nodes
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * 4. Spherical 2D Pendulum (Hanging Mirror Charm & Swinging Street Signs)
 * ════════════════════════════════════════════════════════════════════════════ */

export class Pendulum2D {
  thetaX = 0
  thetaZ = 0
  velX = 0
  velZ = 0
  private readonly stiffness: number
  private readonly damping: number
  private readonly maxAngle: number

  constructor(stiffness = 26, damping = 2.6, maxAngle = 0.52) {
    this.stiffness = stiffness
    this.damping = damping
    this.maxAngle = maxAngle
  }

  impulse(dvx: number, dvz: number): void {
    this.velX = clamp(this.velX + dvx, -8, 8)
    this.velZ = clamp(this.velZ + dvz, -8, 8)
  }

  step(rawDt: number, forceX = 0, forceZ = 0): { thetaX: number; thetaZ: number } {
    const dt = clamp(rawDt, 0.0005, 0.033)
    const ax = -this.stiffness * this.thetaX - this.damping * this.velX + forceX
    const az = -this.stiffness * this.thetaZ - this.damping * this.velZ + forceZ
    this.velX += ax * dt
    this.velZ += az * dt
    this.thetaX = clamp(this.thetaX + this.velX * dt, -this.maxAngle, this.maxAngle)
    this.thetaZ = clamp(this.thetaZ + this.velZ * dt, -this.maxAngle, this.maxAngle)
    return { thetaX: this.thetaX, thetaZ: this.thetaZ }
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * 5. 3-DOF Damped Car Suspension Spring
 * ════════════════════════════════════════════════════════════════════════════ */

export interface SuspensionState {
  heaveY: number
  pitchX: number
  rollZ: number
  accelX: number
  accelZ: number
}

export class CarSuspensionSpring {
  heaveY = 0
  pitchX = 0
  rollZ = 0
  private vHeave = 0
  private vPitch = 0
  private vRoll = 0
  private targetHeave = 0
  private targetRoll = 0
  private readonly omega: number
  private readonly zeta: number

  constructor(omega = 11.5, zeta = 0.54) {
    this.omega = omega
    this.zeta = zeta
  }

  setStaticLoad(heaveY: number, rollZ: number): void {
    this.targetHeave = heaveY
    this.targetRoll = rollZ
  }

  impulse(dHeaveVel: number, dPitchVel: number, dRollVel: number): void {
    this.vHeave += dHeaveVel
    this.vPitch += dPitchVel
    this.vRoll += dRollVel
  }

  step(rawDt: number): SuspensionState {
    const dt = clamp(rawDt, 0.0005, 0.033)
    const k = this.omega * this.omega
    const c = 2 * this.zeta * this.omega

    const aHeave = -k * (this.heaveY - this.targetHeave) - c * this.vHeave
    const aPitch = -k * 0.9 * this.pitchX - c * 0.95 * this.vPitch
    const aRoll = -k * (this.rollZ - this.targetRoll) - c * this.vRoll

    this.vHeave += aHeave * dt
    this.vPitch += aPitch * dt
    this.vRoll += aRoll * dt

    this.heaveY = clamp(this.heaveY + this.vHeave * dt, -0.09, 0.06)
    this.pitchX = clamp(this.pitchX + this.vPitch * dt, -0.06, 0.06)
    this.rollZ = clamp(this.rollZ + this.vRoll * dt, -0.08, 0.08)

    return {
      heaveY: this.heaveY,
      pitchX: this.pitchX,
      rollZ: this.rollZ,
      accelX: aRoll * 0.65,
      accelZ: aPitch * 0.65,
    }
  }
}
