import { useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { runtime } from '../../store/runtime'
import { frameInput } from '../input/frame'
import { useGame } from '../../store/gameStore'
import { director } from './director'
import { damp, clamp, clamp01, smoothstep } from '../../utils/math'

const PITCH_MIN = -0.42
const PITCH_MAX = 1.02
const LOOK_SCALE = 0.0022
const BASE_FOV = 55

const _desired = new THREE.Vector3()
const _target = new THREE.Vector3()
const _probe = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _focus = new THREE.Vector3()
const _renderPos = new THREE.Vector3()

/**
 * Critically-damped spring step along one axis (Game Programming Gems 4).
 * C1 continuous with zero overshoot, so camera motion starts and settles like
 * a damped gimbal rather than snapping on velocity changes.
 */
function smoothDampAxis(
  current: number,
  target: number,
  velocity: number,
  smoothTime: number,
  dt: number,
): [number, number] {
  const omega = 2 / Math.max(0.0001, smoothTime)
  const x = omega * dt
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const change = current - target
  const temp = (velocity + omega * change) * dt
  const nextVel = (velocity - omega * temp) * exp
  const nextVal = target + (change + temp) * exp
  return [nextVal, nextVel]
}

function smoothDampVec(
  current: THREE.Vector3,
  target: THREE.Vector3,
  vel: THREE.Vector3,
  smoothTimeXZ: number,
  smoothTimeY: number,
  dt: number,
) {
  ;[current.x, vel.x] = smoothDampAxis(current.x, target.x, vel.x, smoothTimeXZ, dt)
  ;[current.y, vel.y] = smoothDampAxis(current.y, target.y, vel.y, smoothTimeY, dt)
  ;[current.z, vel.z] = smoothDampAxis(current.z, target.z, vel.z, smoothTimeXZ, dt)
}

/**
 * Third-person follow camera.
 *
 * Deliberately not OrbitControls: this owns its own critically-damped follow
 * spring, obstruction handling, vista elevation framing, interactable focal
 * ease, and clean handover to the cinematic director and back.
 */
export function FollowCamera() {
  const { camera } = useThree()
  const smoothPos = useRef(new THREE.Vector3())
  const posVel = useRef(new THREE.Vector3())
  const smoothLook = useRef(new THREE.Vector3())
  const lookVel = useRef(new THREE.Vector3())
  const lookAhead = useRef(new THREE.Vector3())
  const lookAheadVel = useRef(new THREE.Vector3())
  const focusOffset = useRef(new THREE.Vector3())
  const focusVel = useRef(new THREE.Vector3())
  const lastPlayerPos = useRef(new THREE.Vector3())
  const lastResetEpoch = useRef(runtime.movementResetEpoch)
  const initialised = useRef(false)
  const currentDist = useRef(runtime.camDistance)
  const vistaFactor = useRef(0)
  const breathClock = useRef(0)

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const s = useGame.getState()
    const settings = s.settings
    const cam = camera as THREE.PerspectiveCamera

    director.update(dt)

    // ── mouse / stick look ──────────────────────────────────────────────
    const canLook = s.phase === 'playing' && !s.dialogue && !director.isActive()
    if (canLook) {
      const sens = settings.mouseSensitivity * LOOK_SCALE
      runtime.camYaw -= frameInput.lookX * sens
      const pitchDelta = frameInput.lookY * sens * (settings.invertY ? -1 : 1)
      runtime.camPitch = clamp(runtime.camPitch + pitchDelta, PITCH_MIN, PITCH_MAX)
    }

    const calm = settings.reduceCameraMotion || settings.reduceMotion
    const pitch = runtime.camPitch
    const yaw = runtime.camYaw

    // ── dynamic elevation / vista framing ───────────────────────────────
    // Climbing high terrain (Big Hill, Mountain ridge) smoothly opens up the
    // framing to reveal the horizon; cozy interiors (camDistanceTarget < 3.8)
    // and clearings stay intimate.
    const camOverride =
      runtime.devCamDistanceOverride !== null && Number.isFinite(runtime.devCamDistanceOverride)
        ? clamp(runtime.devCamDistanceOverride, 1.2, 40)
        : null
    const playerY = runtime.playerPos.y
    const openFactor = smoothstep(((camOverride ?? runtime.camDistanceTarget) - 3.6) / 1.0)
    const altitudeFactor = smoothstep((playerY - 3.5) / 14.5)
    let dropFactor = 0
    if (openFactor > 0.01) {
      const aheadX = runtime.playerPos.x - Math.sin(yaw) * 12
      const aheadZ = runtime.playerPos.z - Math.cos(yaw) * 12
      const aheadGround = runtime.sampleHeight(aheadX, aheadZ)
      if (Number.isFinite(aheadGround)) {
        dropFactor = smoothstep((playerY - aheadGround - 2.0) / 10.0)
      }
    }
    const vistaTarget =
      openFactor * clamp01(altitudeFactor * 0.72 + dropFactor * 0.45) * (calm ? 0.45 : 1)
    vistaFactor.current = damp(vistaFactor.current, vistaTarget, 1.5, dt)

    // ── gentle directional look-ahead ───────────────────────────────────
    // Velocity-weighted lead lets the composition acknowledge where she is
    // walking. Critically damped so turns glide smoothly; absent in calm mode.
    const lead = calm ? 0 : Math.min(0.7, runtime.playerSpeed * 0.165)
    _probe.set(Math.sin(runtime.playerFacing) * lead, 0, Math.cos(runtime.playerFacing) * lead)
    smoothDampVec(lookAhead.current, _probe, lookAheadVel.current, 0.34, 0.34, dt)

    // ── focal ease toward nearby interactable when interacting / aiming ─
    _focus.set(0, 0, 0)
    const interacting = s.dialogue !== null
    const aiming = s.prompt !== null
    if (s.phase === 'playing' && !director.isActive() && (interacting || aiming)) {
      const px = runtime.playerPos.x
      const pz = runtime.playerPos.z
      const fx = Math.sin(runtime.playerFacing)
      const fz = Math.cos(runtime.playerFacing)
      let bestScore = Infinity
      let bestX = 0
      let bestY = 0
      let bestZ = 0
      let found = false

      for (const item of runtime.interactables.values()) {
        if (!interacting && item.enabled && !item.enabled()) continue
        const dx = item.position[0] - px
        const dz = item.position[2] - pz
        const dist = Math.hypot(dx, dz)
        const maxDist = interacting ? item.radius * 1.35 + 1.0 : item.radius
        if (dist > maxDist) continue
        const facing = dist > 0.001 ? (dx / dist) * fx + (dz / dist) * fz : 1
        const score = dist * (1.35 - clamp01(facing) * 0.45) + (item.priority ?? 0)
        if (score < bestScore) {
          bestScore = score
          bestX = item.position[0]
          const itemGround = runtime.sampleHeight(item.position[0], item.position[2])
          bestY = Number.isFinite(itemGround)
            ? Math.max(item.position[1], itemGround + 0.95)
            : item.position[1] + 0.95
          bestZ = item.position[2]
          found = true
        }
      }

      if (found) {
        const baseLookY = runtime.playerPos.y + runtime.camLookHeight
        _focus.set(bestX - px, bestY - baseLookY, bestZ - pz)
        const weight = interacting ? (calm ? 0.2 : 0.34) : calm ? 0.08 : 0.14
        const maxShift = interacting ? 1.15 : 0.5
        _focus.multiplyScalar(weight)
        if (_focus.lengthSq() > maxShift * maxShift) _focus.setLength(maxShift)
      }
    }
    smoothDampVec(focusOffset.current, _focus, focusVel.current, 0.3, 0.3, dt)

    const vistaLookLift = vistaFactor.current * 0.42
    _target.set(
      runtime.playerPos.x + lookAhead.current.x + focusOffset.current.x,
      runtime.playerPos.y + runtime.camLookHeight + vistaLookLift + focusOffset.current.y,
      runtime.playerPos.z + lookAhead.current.z + focusOffset.current.z,
    )

    // Contextual distance: pull in gently when running or conversing, widen smoothly on high vistas.
    const runPull = runtime.playerRunning && !calm ? 0.36 : 0
    const dialoguePull = interacting && !calm && openFactor > 0.2 ? 0.42 : 0
    const vistaPullBack = vistaFactor.current * 2.15
    const desiredDist =
      camOverride ??
      Math.max(2.2, runtime.camDistanceTarget + vistaPullBack - runPull - dialoguePull)
    runtime.camDistance = damp(runtime.camDistance, desiredDist, 2.4, dt)

    const horiz = Math.cos(pitch) * runtime.camDistance
    const bump = 0.35 * Math.min(1, runtime.camDistance / 5)
    _desired.set(
      _target.x + Math.sin(yaw) * horiz,
      _target.y + Math.sin(pitch) * runtime.camDistance + bump,
      _target.z + Math.cos(yaw) * horiz,
    )

    // ── obstruction: pull the camera in rather than clipping through ────
    // March the ray from the player outward; stop at terrain or a collider.
    let allowed = runtime.camDistance
    _dir.copy(_desired).sub(_target)
    const fullLen = _dir.length()
    if (fullLen > 0.001) {
      _dir.divideScalar(fullLen)
      const steps = 10
      for (let i = 1; i <= steps; i++) {
        const d = (fullLen * i) / steps
        _probe.copy(_target).addScaledVector(_dir, d)
        const ground = runtime.sampleHeight(_probe.x, _probe.z)
        let blocked = Number.isFinite(ground) && _probe.y < ground + 0.55
        if (!blocked && !runtime.devNoclip) {
          for (let c = 0; c < runtime.colliders.length; c++) {
            const col = runtime.colliders[c]
            if (col.noCam) continue
            if (col.kind === 'circle') {
              const dx = _probe.x - col.x
              const dz = _probe.z - col.z
              if (dx * dx + dz * dz < (col.r + 0.3) * (col.r + 0.3)) {
                blocked = true
                break
              }
            } else {
              const cos = Math.cos(-col.rot)
              const sin = Math.sin(-col.rot)
              const rx = (_probe.x - col.x) * cos - (_probe.z - col.z) * sin
              const rz = (_probe.x - col.x) * sin + (_probe.z - col.z) * cos
              if (Math.abs(rx) < col.hw + 0.3 && Math.abs(rz) < col.hd + 0.3) {
                blocked = true
                break
              }
            }
          }
        }
        if (blocked) {
          allowed = Math.max(Math.min(2.0, runtime.camDistance), d - fullLen / steps)
          break
        }
      }
    }

    const obstructed = allowed < runtime.camDistance - 0.05
    if (allowed < runtime.camDistance) {
      // Snap in fast (so nothing clips), ease back out slowly (so it is calm).
      currentDist.current = Math.min(currentDist.current, allowed)
    }
    currentDist.current = damp(currentDist.current, Math.min(allowed, runtime.camDistance), 4.2, dt)

    const usedHoriz = Math.cos(pitch) * currentDist.current
    const usedBump = 0.35 * Math.min(1, currentDist.current / 5)
    _desired.set(
      _target.x + Math.sin(yaw) * usedHoriz,
      _target.y + Math.sin(pitch) * currentDist.current + usedBump,
      _target.z + Math.cos(yaw) * usedHoriz,
    )
    // Never let the camera end up under the ground.
    const camGround = runtime.sampleHeight(_desired.x, _desired.z)
    if (Number.isFinite(camGround) && _desired.y < camGround + 0.5) _desired.y = camGround + 0.5

    // ── critically-damped follow + instant teleport snap ────────────────
    const teleported =
      initialised.current && runtime.playerPos.distanceToSquared(lastPlayerPos.current) > 9
    lastPlayerPos.current.copy(runtime.playerPos)

    if (lastResetEpoch.current !== runtime.movementResetEpoch) {
      lastResetEpoch.current = runtime.movementResetEpoch
      posVel.current.set(0, 0, 0)
      lookVel.current.set(0, 0, 0)
      lookAheadVel.current.set(0, 0, 0)
      focusVel.current.set(0, 0, 0)
    }

    if (!initialised.current || teleported) {
      smoothPos.current.copy(_desired)
      smoothLook.current.copy(_target)
      posVel.current.set(0, 0, 0)
      lookVel.current.set(0, 0, 0)
      lookAhead.current.set(0, 0, 0)
      lookAheadVel.current.set(0, 0, 0)
      focusOffset.current.set(0, 0, 0)
      focusVel.current.set(0, 0, 0)
      vistaFactor.current = vistaTarget
      initialised.current = true
    } else {
      const posSmooth = obstructed ? 0.08 : calm ? 0.13 : 0.22
      const lookSmooth = calm ? 0.1 : 0.16
      smoothDampVec(smoothPos.current, _desired, posVel.current, posSmooth, posSmooth * 1.18, dt)
      smoothDampVec(smoothLook.current, _target, lookVel.current, lookSmooth, lookSmooth, dt)
    }

    // ── subtle organic idle breathing ───────────────────────────────────
    _renderPos.copy(smoothPos.current)
    if (!calm && !director.isActive()) {
      breathClock.current += dt
      const restWeight = clamp01(1 - runtime.playerSpeed / 2.2)
      const bt = breathClock.current
      const breathY = (Math.sin(bt * 1.15) * 0.02 + Math.sin(bt * 0.52 + 1.1) * 0.01) * restWeight
      const breathSide = Math.sin(bt * 0.72 + 0.6) * 0.015 * restWeight
      _renderPos.x += Math.cos(yaw) * breathSide
      _renderPos.z -= Math.sin(yaw) * breathSide
      _renderPos.y += breathY
      const renderGround = runtime.sampleHeight(_renderPos.x, _renderPos.z)
      if (Number.isFinite(renderGround) && _renderPos.y < renderGround + 0.5) {
        _renderPos.y = renderGround + 0.5
      }
    }

    // ── hand over to the director when a cinematic is running ───────────
    const vistaFov = BASE_FOV + (calm ? 0 : vistaFactor.current * 6.0)
    const fovOffset = Number.isFinite(runtime.devFovOffset)
      ? clamp(runtime.devFovOffset, -25, 35)
      : 0
    const gameplayFov = clamp(vistaFov + fovOffset, 25, 105)
    const b = director.blend
    if (b > 0.001) {
      cam.position.lerpVectors(_renderPos, director.pos, b)
      _probe.lerpVectors(smoothLook.current, director.look, b)
      cam.lookAt(_probe)
      const targetFov = director.fov ?? vistaFov
      const nextFov = damp(cam.fov, gameplayFov + (targetFov - gameplayFov) * b, 6, dt)
      if (Math.abs(cam.fov - nextFov) > 0.005) {
        cam.fov = nextFov
        cam.updateProjectionMatrix()
      }
    } else {
      cam.position.copy(_renderPos)
      cam.lookAt(smoothLook.current)
      if (Math.abs(cam.fov - gameplayFov) > 0.01) {
        cam.fov = damp(cam.fov, gameplayFov, 3.2, dt)
        cam.updateProjectionMatrix()
      }
    }
  })

  return null
}
