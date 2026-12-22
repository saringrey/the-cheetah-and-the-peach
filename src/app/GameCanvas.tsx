import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { Canvas, addAfterEffect, useFrame, useThree } from '@react-three/fiber'
import {
  EffectComposer,
  Bloom,
  Vignette,
  SMAA,
  HueSaturation,
} from '@react-three/postprocessing'
import { BlendFunction } from 'postprocessing'

import { useGame } from '../store/gameStore'
import { runtime } from '../store/runtime'
import { input } from '../game/input/input'
import { writeFrameInput, frameInput } from '../game/input/frame'
import { isStagePhase, useStageCovers } from '../store/stageStore'
import { audio } from '../systems/audio/audio'
import { autoQuality } from '../systems/performance/quality'
import { useQualityProfile } from '../systems/performance/useQualityProfile'
import { budgetedFrameDuration } from '../systems/performance/frameBudget'
import { director } from '../game/camera/director'
import { PALETTES } from '../systems/environment/palettes'
import { MoonlitGrade } from '../systems/environment/MoonlitGrade'
import { clamp, damp } from '../utils/math'

import { TitleScene } from '../scenes/title/TitleScene'
import { CabinScene } from '../scenes/cabin/CabinScene'
import { CottageScene } from '../scenes/cottage/CottageScene'
import { TownScene } from '../scenes/town/TownScene'
import { StormRoadScene } from '../scenes/stormRoad/StormRoadScene'
import { AfterRainScene } from '../scenes/afterRain/AfterRainScene'
import { SignalDecayScene } from '../scenes/signalDecay/SignalDecayScene'
import { ForestScene } from '../scenes/forest/ForestScene'
import { CrossingScene } from '../scenes/crossing/CrossingScene'
import { MountainScene } from '../scenes/mountain/MountainScene'
import { TransitionScene } from '../scenes/transition/TransitionScene'
import { ParkingLotScene } from '../scenes/parkingLot/ParkingLotScene'

/** Seconds the paper star keeps the guide lit after she holds it up. */
export const QUEST_GUIDE_SECONDS = 12

/* ── input ─────────────────────────────────────────────────────────────────
 * Polled once per frame, before everything else, so the controller, camera and
 * interaction driver all see the same frame's edges.
 * ────────────────────────────────────────────────────────────────────────── */
function InputPump() {
  useEffect(() => {
    // Store transitions are synchronous, while a rendered frame can arrive
    // later. Keep the input boundary in step immediately so the first movement
    // key after closing Pause/Dialogue cannot be discarded during that gap.
    const syncGameplayFocus = (state: ReturnType<typeof useGame.getState>) => {
      input.gameplayFocus = state.phase === 'playing' && !state.dialogue
    }
    syncGameplayFocus(useGame.getState())
    return useGame.subscribe(syncGameplayFocus)
  }, [])

  useFrame((_, dt) => {
    const s = useGame.getState()
    const snap = input.poll(dt)
    writeFrameInput(snap)

    if (snap.pausePressed) {
      if (s.dialogue) s.endDialogue()
      else if (s.phase === 'journal') s.toggleJournal()
      else if (s.phase === 'playing' || s.phase === 'paused') s.togglePause()
      audio.cue('uiBack')
    }
    if (snap.journalPressed && (s.phase === 'playing' || s.phase === 'journal')) {
      s.toggleJournal()
      audio.cue('journal')
    }
    // The paper star: her own way of asking "which way?". Puts time on the guide
    // clock, which lights the wisps and shows the compass without waiting for
    // the idle timer to decide she is lost.
    if (snap.questPressed && s.phase === 'playing' && !s.dialogue && !s.cinematic) {
      runtime.questGuideSeconds = QUEST_GUIDE_SECONDS
      audio.cue('chime')
    }
    // Advancing dialogue is handled here so it works with keyboard and pad alike.
    if (s.dialogue && snap.interactPressed) {
      frameInput.interactPressed = false
      s.advanceDialogue()
      audio.cue('ui')
    }
    // Skipping a cinematic.
    if (s.cinematic && s.cinematicSkippable && (snap.interactPressed || snap.anyPressed)) {
      frameInput.interactPressed = false
      director.skip()
    }
  }, -1000)
  return null
}

/* ── quality ───────────────────────────────────────────────────────────── */
const AUTO_DPR_COOLDOWN_MS = 4000

function QualityManager() {
  const setDpr = useThree((s) => s.setDpr)
  const gl = useThree((s) => s.gl)
  const { settings, tier, profile } = useQualityProfile()
  const chapter = useGame((s) => s.save.chapter)
  const phase = useGame((s) => s.phase)
  const sceneEpoch = useGame((s) => s.sceneEpoch)
  const covered = useStageCovers()
  const shadowElapsed = useRef(Number.POSITIVE_INFINITY)
  const lastWallFrame = useRef(performance.now())
  const appliedDpr = useRef<number | null>(null)
  const lastAutoDprAt = useRef(0)
  const lastManualKey = useRef(`${settings.quality}:${settings.resolutionScale}`)

  useLayoutEffect(() => {
    // Cap DPR: a Retina panel at native resolution is 4x the pixels for no
    // visible gain in a stylized game.
    const dpr = Math.min(profile.dpr, window.devicePixelRatio || 1, 1.35)
    const manualKey = `${settings.quality}:${settings.resolutionScale}`
    const manualChanged = manualKey !== lastManualKey.current
    lastManualKey.current = manualKey

    const now = performance.now()
    const isInitial = appliedDpr.current === null
    const dprDelta = appliedDpr.current === null ? Infinity : Math.abs(dpr - appliedDpr.current)
    const autoReady =
      settings.quality !== 'auto' ||
      manualChanged ||
      isInitial ||
      (dprDelta >= 0.04 && now - lastAutoDprAt.current >= AUTO_DPR_COOLDOWN_MS)

    if (autoReady && dprDelta > 1e-4) {
      setDpr(dpr)
      appliedDpr.current = dpr
      runtime.effectiveDpr = dpr
      if (settings.quality === 'auto' && !isInitial && !manualChanged) {
        lastAutoDprAt.current = now
      }
    } else if (appliedDpr.current !== null) {
      runtime.effectiveDpr = appliedDpr.current
    }

    gl.shadowMap.enabled = profile.shadows !== 'off'
    gl.shadowMap.type = THREE.PCFShadowMap
    // Shadow maps are the most expensive second render of the scene. Updating
    // them at 20–30 Hz is visually smooth but avoids rebuilding a 1K/2K map on
    // every display refresh.
    gl.shadowMap.autoUpdate = false
    gl.shadowMap.needsUpdate = true
    shadowElapsed.current = 0
    runtime.activeQuality = tier
  }, [profile, setDpr, gl, tier, settings.quality, settings.resolutionScale])

  // Warm up auto-quality and refresh shadows + render lists cleanly on chapter swaps
  // so scene compilation never causes spurious DPR drops or null shadow maps on frame 0.
  useLayoutEffect(() => {
    autoQuality.warmup(2.0)
    lastWallFrame.current = performance.now()
    if (gl.shadowMap.enabled) {
      gl.shadowMap.needsUpdate = true
      shadowElapsed.current = 0
    }
    return () => {
      gl.renderLists.dispose()
    }
  }, [gl, chapter, phase, sceneEpoch, covered])

  useFrame((_, dt) => {
    // R3F receives our monotonic simulation clock, so `dt` is intentionally a
    // fixed budget step. Diagnostics and Auto quality must use actual wall
    // cadence or a struggling GPU still reports a perfect synthetic 16.7 ms.
    const now = performance.now()
    const wallDt = (now - lastWallFrame.current) / 1000
    lastWallFrame.current = now
    if (wallDt > 0 && wallDt < 0.2) {
      if (settings.quality === 'auto') autoQuality.update(wallDt)
      const sampleMs = wallDt * 1000
      runtime.frameMs =
        runtime.frameMs > 0 ? runtime.frameMs * 0.9 + sampleMs * 0.1 : sampleMs
      runtime.fps = runtime.frameMs > 0 ? 1000 / runtime.frameMs : 0
    }

    if (profile.shadows !== 'off') {
      shadowElapsed.current += dt
      const shadowInterval = profile.shadows === 'high' ? 1 / 24 : 1 / 15
      if (shadowElapsed.current >= shadowInterval) {
        shadowElapsed.current %= shadowInterval
        gl.shadowMap.needsUpdate = true
      }
    }
  }, -900)

  return null
}

/**
 * Count the whole frame, including post-processing passes. WebGLRenderer resets
 * its counters for each render call by default, which made the old debug probe
 * report only the final fullscreen pass.
 */
function RenderStats() {
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const sampledFrames = useRef(0)
  const announced = useRef(false)

  useEffect(() => {
    // Debug-only probe. The game is set at night, so a screenshot is a poor
    // way to check whether something is the size it should be; this lets an
    // automated pass measure the scene graph directly. Compile-time gated, so
    // it is never present in a normal build.
    const debugWindow = window as unknown as Record<string, unknown>
    if (import.meta.env.VITE_ENABLE_DEBUG_TOOLS === 'true') debugWindow.__cpScene = scene

    const previousAutoReset = gl.info.autoReset
    gl.info.autoReset = false
    const removeAfterEffect = addAfterEffect(() => {
      runtime.drawCalls = gl.info.render.calls
      runtime.triangles = gl.info.render.triangles
      runtime.shaderPrograms = gl.info.programs?.length ?? 0
      runtime.framebufferWidth = gl.domElement.width
      runtime.framebufferHeight = gl.domElement.height

      // A document load is not proof that a WebGL game rendered. Sample one
      // framebuffer pixel occasionally until a real frame is present, then
      // publish a platform-neutral readiness signal for the macOS host and
      // automated smoke checks. This runs once per page lifetime.
      if (!announced.current && ++sampledFrames.current % 12 === 0) {
        const context = gl.getContext()
        const pixel = new Uint8Array(4)
        context.readPixels(
          Math.max(0, Math.floor(gl.domElement.width / 2)),
          Math.max(0, Math.floor(gl.domElement.height / 2)),
          1,
          1,
          context.RGBA,
          context.UNSIGNED_BYTE,
          pixel,
        )
        const hasFrame =
          gl.domElement.width > 0 &&
          gl.domElement.height > 0 &&
          scene.children.length > 0 &&
          pixel[0] + pixel[1] + pixel[2] > 3

        if (hasFrame) {
          const rendererInfo = context.getExtension('WEBGL_debug_renderer_info')
          const renderer = rendererInfo
            ? String(context.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL))
            : String(context.getParameter(context.RENDERER))
          runtime.rendererName = renderer
          announced.current = true
          document.documentElement.dataset.webglReady = 'true'
          window.dispatchEvent(
            new CustomEvent('cheetah-peach-render-ready', {
              detail: {
                width: gl.domElement.width,
                height: gl.domElement.height,
                renderer,
                pixel: Array.from(pixel),
              },
            }),
          )
        }
      }
    })
    return () => {
      removeAfterEffect()
      delete document.documentElement.dataset.webglReady
      gl.info.autoReset = previousAutoReset
      delete debugWindow.__cpScene
    }
  }, [gl, scene])

  useFrame(() => gl.info.reset(), -10_000)
  return null
}

/**
 * Chapter-local exposure keeps the warm cottage from clipping while allowing
 * the forest, descent, and parking lot to retain their authored ground detail.
 * It is eased on the render loop, so chapter changes feel like the eye slowly
 * adapting instead of a brightness switch.
 */
function ExposureManager() {
  const gl = useThree((s) => s.gl)
  const chapter = useGame((s) => s.save.chapter)
  const phase = useGame((s) => s.phase)
  const palette = PALETTES[phase === 'title' ? 'title' : chapter] ?? PALETTES.cottage

  useFrame((_, rawDt) => {
    gl.toneMappingExposure = damp(
      gl.toneMappingExposure,
      palette.exposure,
      2.4,
      Math.min(rawDt, 0.05),
    )
  }, -850)

  return null
}

/* ── post-processing ───────────────────────────────────────────────────── */
function Post() {
  const { profile } = useQualityProfile()
  const chapter = useGame((s) => s.save.chapter)
  const phase = useGame((s) => s.phase)
  const palette = PALETTES[phase === 'title' ? 'title' : chapter] ?? PALETTES.cottage

  const enableBloom = profile.bloom
  const enableSmaa = profile.smaa

  return (
    <EffectComposer enableNormalPass={false} multisampling={0}>
      {enableSmaa ? <SMAA /> : <></>}
      {enableBloom ? (
        <Bloom
          intensity={palette.bloomIntensity * 0.58}
          luminanceThreshold={0.55}
          luminanceSmoothing={0.22}
          mipmapBlur
          radius={0.5}
        />
      ) : (
        <></>
      )}
      <HueSaturation saturation={palette.saturation} hue={0} blendFunction={BlendFunction.NORMAL} />
      <MoonlitGrade
        brightness={palette.brightness ?? -0.035}
        contrast={palette.contrast ?? 0.14}
      />
      <Vignette
        offset={0.16}
        darkness={palette.vignette}
        blendFunction={BlendFunction.NORMAL}
      />
    </EffectComposer>
  )
}

/* ── debug world overlay ───────────────────────────────────────────────────
 * Rendered inside <Canvas> ONLY when devShowColliders or devShowOriginGrid is
 * enabled. Returns null and allocates zero GPU resources when disabled.
 * ────────────────────────────────────────────────────────────────────────── */
const DEBUG_CIRCLE_SEGMENTS = 24
const DEBUG_GRID_HALF = 24
const DEBUG_GRID_STEP = 2
const _circlePtsX = new Float64Array(DEBUG_CIRCLE_SEGMENTS)
const _circlePtsY = new Float64Array(DEBUG_CIRCLE_SEGMENTS)
const _circlePtsZ = new Float64Array(DEBUG_CIRCLE_SEGMENTS)

function safeSampleHeight(x: number, z: number): number {
  const y = runtime.sampleHeight(x, z)
  return Number.isFinite(y) ? y : 0
}

type Rgb = readonly [number, number, number]

function createSegmentWriter(totalSegs: number) {
  const positions = new Float32Array(totalSegs * 6)
  const colors = new Float32Array(totalSegs * 6)
  let cursor = 0

  const add = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    rgb: Rgb,
  ) => {
    const base = cursor * 6
    positions[base] = ax
    positions[base + 1] = ay
    positions[base + 2] = az
    positions[base + 3] = bx
    positions[base + 4] = by
    positions[base + 5] = bz
    colors[base] = rgb[0]
    colors[base + 1] = rgb[1]
    colors[base + 2] = rgb[2]
    colors[base + 3] = rgb[0]
    colors[base + 4] = rgb[1]
    colors[base + 5] = rgb[2]
    cursor += 1
  }

  const toGeometry = () => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geometry.computeBoundingSphere()
    return geometry
  }

  return { add, toGeometry }
}

const COLOR_CIRCLE: Rgb = [0.28, 0.94, 1.0]
const COLOR_CIRCLE_NOCAM: Rgb = [1.0, 0.72, 0.28]
const COLOR_BOX: Rgb = [0.35, 1.0, 0.62]
const COLOR_BOX_NOCAM: Rgb = [1.0, 0.58, 0.3]
const COLOR_BOUNDS: Rgb = [0.77, 0.51, 1.0]

function buildColliderDebugGeometry(): { geometry: THREE.BufferGeometry; hasSegments: boolean } {
  const colliders = runtime.colliders
  const bounds = runtime.bounds
  const hasBounds =
    Number.isFinite(bounds.minX) &&
    Number.isFinite(bounds.maxX) &&
    Number.isFinite(bounds.minZ) &&
    Number.isFinite(bounds.maxZ) &&
    bounds.maxX > bounds.minX &&
    bounds.maxZ > bounds.minZ

  const bxSegs = hasBounds ? clamp(Math.ceil((bounds.maxX - bounds.minX) / 4), 1, 64) : 0
  const bzSegs = hasBounds ? clamp(Math.ceil((bounds.maxZ - bounds.minZ) / 4), 1, 64) : 0

  let totalSegs = hasBounds ? 2 * (bxSegs + bzSegs) : 0
  for (let i = 0; i < colliders.length; i++) {
    totalSegs += colliders[i].kind === 'circle' ? DEBUG_CIRCLE_SEGMENTS * 2 + 4 : 12
  }

  if (totalSegs === 0) return { geometry: new THREE.BufferGeometry(), hasSegments: false }

  const writer = createSegmentWriter(totalSegs)

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i]
    if (c.kind === 'circle') {
      const color = c.noCam ? COLOR_CIRCLE_NOCAM : COLOR_CIRCLE
      for (let k = 0; k < DEBUG_CIRCLE_SEGMENTS; k++) {
        const angle = (k / DEBUG_CIRCLE_SEGMENTS) * Math.PI * 2
        const px = c.x + Math.cos(angle) * c.r
        const pz = c.z + Math.sin(angle) * c.r
        _circlePtsX[k] = px
        _circlePtsZ[k] = pz
        _circlePtsY[k] = safeSampleHeight(px, pz)
      }
      for (let k = 0; k < DEBUG_CIRCLE_SEGMENTS; k++) {
        const next = (k + 1) % DEBUG_CIRCLE_SEGMENTS
        const ax = _circlePtsX[k]
        const ay = _circlePtsY[k]
        const az = _circlePtsZ[k]
        const bx = _circlePtsX[next]
        const by = _circlePtsY[next]
        const bz = _circlePtsZ[next]
        writer.add(ax, ay + 0.14, az, bx, by + 0.14, bz, color)
        writer.add(ax, ay + 1.15, az, bx, by + 1.15, bz, color)
        if (k % 6 === 0) writer.add(ax, ay + 0.14, az, ax, ay + 1.15, az, color)
      }
    } else {
      const color = c.noCam ? COLOR_BOX_NOCAM : COLOR_BOX
      // Match collision.ts local-to-world transform exactly.
      const cos = Math.cos(c.rot)
      const sin = Math.sin(c.rot)
      const signs: readonly [number, number][] = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]
      const xs: number[] = []
      const ys: number[] = []
      const zs: number[] = []
      for (let k = 0; k < 4; k++) {
        const lx = signs[k][0] * c.hw
        const lz = signs[k][1] * c.hd
        const wx = c.x + (lx * cos - lz * sin)
        const wz = c.z + (lx * sin + lz * cos)
        xs.push(wx)
        zs.push(wz)
        ys.push(safeSampleHeight(wx, wz))
      }
      for (let k = 0; k < 4; k++) {
        const next = (k + 1) & 3
        writer.add(xs[k], ys[k] + 0.12, zs[k], xs[next], ys[next] + 0.12, zs[next], color)
        writer.add(xs[k], ys[k] + 1.35, zs[k], xs[next], ys[next] + 1.35, zs[next], color)
        writer.add(xs[k], ys[k] + 0.12, zs[k], xs[k], ys[k] + 1.35, zs[k], color)
      }
    }
  }

  if (hasBounds) {
    const dx = (bounds.maxX - bounds.minX) / bxSegs
    const dz = (bounds.maxZ - bounds.minZ) / bzSegs
    for (let i = 0; i < bxSegs; i++) {
      const x0 = bounds.minX + i * dx
      const x1 = bounds.minX + (i + 1) * dx
      writer.add(
        x0,
        safeSampleHeight(x0, bounds.minZ) + 0.22,
        bounds.minZ,
        x1,
        safeSampleHeight(x1, bounds.minZ) + 0.22,
        bounds.minZ,
        COLOR_BOUNDS,
      )
      writer.add(
        x0,
        safeSampleHeight(x0, bounds.maxZ) + 0.22,
        bounds.maxZ,
        x1,
        safeSampleHeight(x1, bounds.maxZ) + 0.22,
        bounds.maxZ,
        COLOR_BOUNDS,
      )
    }
    for (let i = 0; i < bzSegs; i++) {
      const z0 = bounds.minZ + i * dz
      const z1 = bounds.minZ + (i + 1) * dz
      writer.add(
        bounds.minX,
        safeSampleHeight(bounds.minX, z0) + 0.22,
        z0,
        bounds.minX,
        safeSampleHeight(bounds.minX, z1) + 0.22,
        z1,
        COLOR_BOUNDS,
      )
      writer.add(
        bounds.maxX,
        safeSampleHeight(bounds.maxX, z0) + 0.22,
        z0,
        bounds.maxX,
        safeSampleHeight(bounds.maxX, z1) + 0.22,
        z1,
        COLOR_BOUNDS,
      )
    }
  }

  return { geometry: writer.toGeometry(), hasSegments: true }
}

const GRID_COLOR: Rgb = [0.32, 0.45, 0.66]
const GRID_AXIS_CENTER: Rgb = [0.48, 0.72, 0.96]

function buildOriginGridGeometry(): THREE.BufferGeometry {
  const half = DEBUG_GRID_HALF
  const step = DEBUG_GRID_STEP
  const lines = (half * 2) / step + 1
  const segsPerLine = (half * 2) / step
  const writer = createSegmentWriter(2 * lines * segsPerLine + 3)

  for (let coord = -half; coord <= half; coord += step) {
    const color = coord === 0 ? GRID_AXIS_CENTER : GRID_COLOR
    for (let sweep = -half; sweep < half; sweep += step) {
      writer.add(
        coord,
        safeSampleHeight(coord, sweep) + 0.06,
        sweep,
        coord,
        safeSampleHeight(coord, sweep + step) + 0.06,
        sweep + step,
        color,
      )
      writer.add(
        sweep,
        safeSampleHeight(sweep, coord) + 0.06,
        coord,
        sweep + step,
        safeSampleHeight(sweep + step, coord) + 0.06,
        coord,
        color,
      )
    }
  }

  const originY = safeSampleHeight(0, 0) + 0.1
  writer.add(0, originY, 0, 4, originY, 0, [1.0, 0.35, 0.4])
  writer.add(0, originY, 0, 0, originY + 4, 0, [0.37, 1.0, 0.55])
  writer.add(0, originY, 0, 0, originY, 4, [0.35, 0.66, 1.0])

  return writer.toGeometry()
}

function ColliderOverlay() {
  const beaconGroupRef = useRef<THREE.Group>(null)
  const beaconDiamondRef = useRef<THREE.Mesh>(null)
  const lastCollidersRef = useRef<typeof runtime.colliders | null>(null)
  const lastCollidersLen = useRef(-1)
  const lastSampleRef = useRef<typeof runtime.sampleHeight | null>(null)
  const lastBoundsRef = useRef<typeof runtime.bounds | null>(null)

  const lineMaterial = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        vertexColors: true,
        toneMapped: false,
        transparent: true,
        opacity: 0.92,
      }),
    [],
  )
  const lineObj = useMemo(() => {
    const obj = new THREE.LineSegments(new THREE.BufferGeometry(), lineMaterial)
    obj.name = 'debug-collider-wireframes'
    obj.frustumCulled = false
    return obj
  }, [lineMaterial])

  const beaconMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#ffe45e',
        wireframe: true,
        toneMapped: false,
        transparent: true,
        opacity: 0.95,
      }),
    [],
  )
  const beaconGeos = useMemo(
    () => ({
      diamond: new THREE.OctahedronGeometry(0.45, 0),
      ring: new THREE.RingGeometry(0.62, 0.8, 24),
      pillar: new THREE.CylinderGeometry(0.055, 0.055, 10, 6, 1, true),
    }),
    [],
  )

  const syncColliders = useCallback(() => {
    if (
      lastCollidersRef.current === runtime.colliders &&
      lastCollidersLen.current === runtime.colliders.length &&
      lastSampleRef.current === runtime.sampleHeight &&
      lastBoundsRef.current === runtime.bounds
    ) {
      return
    }
    lastCollidersRef.current = runtime.colliders
    lastCollidersLen.current = runtime.colliders.length
    lastSampleRef.current = runtime.sampleHeight
    lastBoundsRef.current = runtime.bounds
    const { geometry, hasSegments } = buildColliderDebugGeometry()
    const prev = lineObj.geometry
    lineObj.geometry = geometry
    lineObj.visible = hasSegments
    prev.dispose()
  }, [lineObj])

  useLayoutEffect(() => {
    syncColliders()
  }, [syncColliders])

  useEffect(
    () => () => {
      lineObj.geometry.dispose()
      lineMaterial.dispose()
      beaconGeos.diamond.dispose()
      beaconGeos.ring.dispose()
      beaconGeos.pillar.dispose()
      beaconMaterial.dispose()
    },
    [lineObj, lineMaterial, beaconGeos, beaconMaterial],
  )

  useFrame((state, rawDt) => {
    syncColliders()
    const group = beaconGroupRef.current
    if (!group) return
    const obj = runtime.objective
    if (!obj) {
      group.visible = false
      return
    }
    group.visible = true
    const groundY = safeSampleHeight(obj.x, obj.z)
    group.position.set(obj.x, Math.max(obj.y, groundY), obj.z)
    const diamond = beaconDiamondRef.current
    if (diamond) {
      const dt = Math.min(rawDt, 0.05)
      diamond.rotation.y += dt * 1.4
      diamond.position.y = 2.1 + Math.sin(state.clock.elapsedTime * 2.6) * 0.2
    }
  })

  return (
    <>
      <primitive object={lineObj} />
      <group ref={beaconGroupRef} name="debug-objective-beacon" visible={false}>
        <mesh
          ref={beaconDiamondRef}
          name="debug-objective-diamond"
          geometry={beaconGeos.diamond}
          material={beaconMaterial}
          position={[0, 2.1, 0]}
        />
        <mesh
          name="debug-objective-ring"
          geometry={beaconGeos.ring}
          material={beaconMaterial}
          position={[0, 0.18, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
        />
        <mesh
          name="debug-objective-pillar"
          geometry={beaconGeos.pillar}
          material={beaconMaterial}
          position={[0, 5.0, 0]}
        />
      </group>
    </>
  )
}

function OriginGridOverlay() {
  const lastSampleRef = useRef<typeof runtime.sampleHeight | null>(null)
  const lineMaterial = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        vertexColors: true,
        toneMapped: false,
        transparent: true,
        opacity: 0.72,
      }),
    [],
  )
  const lineObj = useMemo(() => {
    const obj = new THREE.LineSegments(new THREE.BufferGeometry(), lineMaterial)
    obj.name = 'debug-origin-grid'
    obj.frustumCulled = false
    return obj
  }, [lineMaterial])

  const syncGrid = useCallback(() => {
    if (lastSampleRef.current === runtime.sampleHeight) return
    lastSampleRef.current = runtime.sampleHeight
    const next = buildOriginGridGeometry()
    const prev = lineObj.geometry
    lineObj.geometry = next
    prev.dispose()
  }, [lineObj])

  useLayoutEffect(() => {
    syncGrid()
  }, [syncGrid])

  useEffect(
    () => () => {
      lineObj.geometry.dispose()
      lineMaterial.dispose()
    },
    [lineObj, lineMaterial],
  )

  useFrame(() => {
    syncGrid()
  })

  return <primitive object={lineObj} />
}

function DebugWorldOverlay() {
  const covered = useStageCovers()
  const [flags, setFlags] = useState(() => ({
    colliders: runtime.devShowColliders,
    grid: runtime.devShowOriginGrid,
  }))

  useFrame(() => {
    const colliders = runtime.devShowColliders
    const grid = runtime.devShowOriginGrid
    if (colliders !== flags.colliders || grid !== flags.grid) {
      setFlags({ colliders, grid })
    }
  })

  if (covered || (!flags.colliders && !flags.grid)) return null

  return (
    <group name="debug-world-overlay">
      {flags.colliders ? <ColliderOverlay /> : null}
      {flags.grid ? <OriginGridOverlay /> : null}
    </group>
  )
}

/* ── scene router ──────────────────────────────────────────────────────── */
function SceneRouter() {
  const covered = useStageCovers()
  const phase = useGame((s) => s.phase)
  const chapter = useGame((s) => s.save.chapter)
  const epoch = useGame((s) => s.sceneEpoch)

  // The cabin stage draws these phases itself. TitleScene is the fallback for
  // when the stage could not start.
  if (covered) return null
  if (isStagePhase(phase)) {
    return <TitleScene key={`title-${epoch}`} />
  }

  switch (chapter) {
    case 'cabin':
      return <CabinScene key={`cabin-${epoch}`} />
    case 'cottage':
      return <CottageScene key={`cottage-${epoch}`} />
    case 'town':
      return <TownScene key={`town-${epoch}`} />
    case 'stormRoad':
      return <StormRoadScene key={`stormRoad-${epoch}`} />
    case 'signalDecay':
      return <SignalDecayScene key={`signalDecay-${epoch}`} />
    case 'afterRain':
      return <AfterRainScene key={`afterRain-${epoch}`} />
    case 'forest':
      return <ForestScene key={`forest-${epoch}`} />
    case 'crossing':
      return <CrossingScene key={`crossing-${epoch}`} />
    case 'mountain':
      return <MountainScene key={`mountain-${epoch}`} />
    case 'transition':
      return <TransitionScene key={`transition-${epoch}`} />
    case 'parkingLot':
    case 'ending':
      return <ParkingLotScene key={`lot-${epoch}`} />
    default:
      return <TitleScene key={`title-${epoch}`} />
  }
}

/* ── frame budget + tab visibility ─────────────────────────────────────── */
function FrameScheduler() {
  const advance = useThree((s) => s.advance)
  const phase = useGame((s) => s.phase)
  // The title is a quiet background behind compositor-driven DOM UI. A 20 Hz
  // world update keeps fireflies and constellation shimmer alive while cutting
  // one third of the idle GPU submissions of the previous 30 Hz cap. Gameplay
  // remains responsive at 60 Hz.
  const targetFps = phase === 'playing' ? 60 : 20
  const covered = useStageCovers()
  const renderTime = useRef(0)

  useEffect(() => {
    if (covered) return
    // Nothing polled input while the cabin was up. Forget what was pressed
    // there, or an Escape in the menus would pause the story as it opens.
    input.clear()
    // Automation escape hatch: ?alwaysRun=1 drives frames from a Web Worker
    // timer, which browsers do not throttle in hidden tabs — so smoke tests
    // and headless drivers can play through while the tab is occluded.
    if (new URLSearchParams(window.location.search).has('alwaysRun')) {
      const src = 'setInterval(() => postMessage(0), 17)'
      const workerUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
      const worker = new Worker(workerUrl)
      worker.onmessage = () => {
        renderTime.current += 1 / 60
        advance(renderTime.current)
      }
      return () => {
        worker.terminate()
        URL.revokeObjectURL(workerUrl)
      }
    }

    let lastFrame = performance.now()
    let raf = 0

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (document.hidden) return
      const elapsed = now - lastFrame
      if (elapsed > 250) {
        lastFrame = now
        return
      }
      const delivered = budgetedFrameDuration(elapsed, targetFps)
      if (delivered === 0) return
      lastFrame = Math.min(now, lastFrame + delivered)
      // The manual R3F clock consumes seconds, not the browser's millisecond
      // timestamp. Own a monotonic timeline so switching 30↔60 FPS never jumps
      // or reverses simulation time.
      renderTime.current += delivered / 1000
      advance(renderTime.current)
    }

    const onVis = () => {
      if (!document.hidden) lastFrame = performance.now()
    }

    raf = requestAnimationFrame(tick)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [advance, targetFps, covered])

  return null
}

/* ── WebGL failure fallback ────────────────────────────────────────────── */
function webglAvailable() {
  try {
    const c = document.createElement('canvas')
    return !!(
      window.WebGLRenderingContext &&
      (c.getContext('webgl2') || c.getContext('webgl'))
    )
  } catch {
    return false
  }
}

export function GameCanvas() {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasElementRef = useRef<HTMLCanvasElement | null>(null)
  const [webglOk] = useState(webglAvailable)
  const [contextLost, setContextLost] = useState(false)
  const onContextLost = useCallback((event: Event) => {
    event.preventDefault()
    setContextLost(true)
  }, [])
  const onContextRestored = useCallback(() => {
    setContextLost(false)
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    input.attach(el)
    return () => input.detach(el)
  }, [])

  useEffect(
    () => () => {
      canvasElementRef.current?.removeEventListener('webglcontextlost', onContextLost)
      canvasElementRef.current?.removeEventListener('webglcontextrestored', onContextRestored)
      canvasElementRef.current = null
    },
    [onContextLost, onContextRestored],
  )

  if (!webglOk || contextLost) {
    return (
      <div className="webgl-error" ref={containerRef}>
        <div className="webgl-error__inner">
          <h1>This little world needs WebGL.</h1>
          <p>
            {contextLost
              ? 'The graphics context was lost. Reloading the page usually brings it back.'
              : 'Your browser could not start WebGL. Try Chrome or Safari on macOS, and make sure hardware acceleration is switched on.'}
          </p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="game-canvas" ref={containerRef}>
      <Canvas
        shadows="percentage"
        dpr={[1, 1.35]}
        frameloop="never"
        gl={{
          antialias: false,
          powerPreference: 'low-power',
          alpha: false,
          stencil: false,
          depth: true,
        }}
        camera={{ fov: 55, near: 0.15, far: 700, position: [0, 3, 8] }}
        onCreated={({ gl, scene }) => {
          gl.outputColorSpace = THREE.SRGBColorSpace
          gl.toneMapping = THREE.ACESFilmicToneMapping
          gl.toneMappingExposure = PALETTES.title.exposure
          gl.shadowMap.type = THREE.PCFShadowMap
          gl.setClearColor(new THREE.Color('#12101a'))
          scene.matrixWorldAutoUpdate = true
          canvasElementRef.current = gl.domElement
          gl.domElement.addEventListener('webglcontextlost', onContextLost)
          gl.domElement.addEventListener('webglcontextrestored', onContextRestored)
        }}
      >
        <InputPump />
        <RenderStats />
        <QualityManager />
        <ExposureManager />
        <FrameScheduler />
        <DebugWorldOverlay />
        <Suspense fallback={null}>
          <SceneRouter />
        </Suspense>
        <Post />
      </Canvas>
    </div>
  )
}
