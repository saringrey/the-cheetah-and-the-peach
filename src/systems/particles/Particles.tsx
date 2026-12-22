import { useRef, useMemo, useLayoutEffect, memo } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { mulberry32, clamp01 } from '../../utils/math'
import { useGame } from '../../store/gameStore'
import { runtime } from '../../store/runtime'
import { glow } from '../../utils/assets'
import { windUniforms } from '../environment/nature'
import { useQualityProfile } from '../performance/useQualityProfile'

/**
 * One pooled, instanced particle system used for every drifting thing in the
 * game: fireflies, pollen, falling leaves, dust, moths, embers, petals, rain,
 * and snow crystals.
 *
 * Everything is a single InstancedMesh (plus an optional instanced soft radial
 * halo pass for glowing/glinting motes) with one matrix upload per frame. No
 * per-particle React components, no allocation in the update loop.
 */

export type ParticleKind =
  | 'firefly'
  | 'pollen'
  | 'leaf'
  | 'dust'
  | 'moth'
  | 'ember'
  | 'petal'
  | 'rain'
  | 'snow'

interface ParticlesProps {
  kind: ParticleKind
  count: number
  /** Box the particles live inside, centred on `center`. */
  center?: [number, number, number]
  size?: [number, number, number]
  color?: string
  /** Optional per-instance colour palette (e.g. varied autumn maple & birch leaves). */
  colors?: string[]
  scale?: number
  /** Follows the player so a small pool covers a large region. */
  followPlayer?: boolean
  opacity?: number
  seed?: number
}

const KIND_DEFAULTS: Record<
  ParticleKind,
  { color: string; scale: number; speed: number; rise: number; flicker: number; opacity: number }
> = {
  firefly: { color: '#ffd08a', scale: 0.056, speed: 0.36, rise: 0.05, flicker: 1, opacity: 1 },
  pollen: { color: '#ffeec8', scale: 0.032, speed: 0.2, rise: 0.075, flicker: 0.45, opacity: 0.78 },
  leaf: { color: '#d09a52', scale: 0.115, speed: 0.78, rise: -0.52, flicker: 0, opacity: 1 },
  dust: { color: '#e6e2d8', scale: 0.028, speed: 0.15, rise: 0.025, flicker: 0.38, opacity: 0.56 },
  moth: { color: '#e8dcc4', scale: 0.06, speed: 0.9, rise: 0, flicker: 0.4, opacity: 0.9 },
  ember: { color: '#ffb066', scale: 0.042, speed: 0.28, rise: 0.42, flicker: 0.85, opacity: 0.95 },
  petal: { color: '#ffc9c2', scale: 0.078, speed: 0.44, rise: -0.22, flicker: 0, opacity: 0.95 },
  rain: { color: '#9fb2cd', scale: 0.9, speed: 0.12, rise: -7.5, flicker: 0, opacity: 0.3 },
  snow: { color: '#eef5ff', scale: 0.052, speed: 0.38, rise: -0.68, flicker: 0.35, opacity: 0.88 },
}

const FIREFLY_WARM_TONES = ['#ffd884', '#ffc470', '#ffe49e', '#ffba6b']

const HALO_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 origin = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
    float s = length( instanceMatrix[0].xyz );
    vec4 viewOrigin = viewMatrix * origin;
    vec3 viewPos = viewOrigin.xyz + vec3( position.xy * s, 0.0 );
    gl_Position = projectionMatrix * vec4( viewPos, 1.0 );
  }
`

const HALO_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uSparkle;
  varying vec2 vUv;
  void main() {
    vec2 d = vUv * 2.0 - 1.0;
    float r = length( d );
    if ( r > 1.0 ) discard;
    // Silky Gaussian orb falloff with zero polygon edge.
    float orb = exp( -r * r * 5.0 ) * ( 1.0 - smoothstep( 0.68, 1.0, r ) );
    // Delicate 4-point star glint for sunlit dust motes, pollen, and snow crystals.
    float crossGlint = ( exp( -abs( d.x ) * 16.0 ) * exp( -abs( d.y ) * 3.6 )
      + exp( -abs( d.y ) * 16.0 ) * exp( -abs( d.x ) * 3.6 ) ) * uSparkle;
    float a = ( orb + crossGlint ) * uOpacity;
    if ( a <= 0.002 ) discard;
    vec3 col = mix( uColor, vec3( 1.0, 0.97, 0.9 ), orb * 0.38 + crossGlint * 0.45 );
    gl_FragColor = vec4( col, a );
  }
`

export const Particles = memo(function Particles({
  kind,
  count,
  center = [0, 0, 0],
  size = [40, 6, 40],
  color,
  colors,
  scale,
  followPlayer = false,
  opacity,
  seed = 1234,
}: ParticlesProps) {
  const def = KIND_DEFAULTS[kind]
  const { particles: density } = useQualityProfile().profile
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const n = Math.max(0, Math.round(count * density))

  const mesh = useRef<THREE.InstancedMesh>(null)
  const haloMesh = useRef<THREE.InstancedMesh>(null)
  const anchor = useRef(new THREE.Vector3(...center))

  const data = useMemo(() => {
    const rand = mulberry32(seed)
    return Array.from({ length: n }, () => ({
      x: (rand() - 0.5) * size[0],
      y: rand() * size[1],
      z: (rand() - 0.5) * size[2],
      phase: rand() * Math.PI * 2,
      speed: 0.6 + rand() * 0.9,
      wobble: 0.4 + rand() * 1.4,
      spin: (rand() - 0.5) * 2.4,
      scaleJitter: 0.7 + rand() * 0.7,
      glintFreq: 0.9 + rand() * 1.35,
    }))
  }, [n, size[0], size[1], size[2], seed])

  const geometry = useMemo(() => {
    if (kind === 'leaf') {
      // Sculpted curved autumn leaf silhouette rather than a flat rectangle.
      const shape = new THREE.Shape()
      shape.moveTo(-0.5, 0)
      shape.quadraticCurveTo(-0.22, 0.34, 0.06, 0.28)
      shape.quadraticCurveTo(0.28, 0.42, 0.5, 0)
      shape.quadraticCurveTo(0.28, -0.42, 0.06, -0.28)
      shape.quadraticCurveTo(-0.22, -0.34, -0.5, 0)
      const g = new THREE.ShapeGeometry(shape, 5)
      const pos = g.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i)
        const y = pos.getY(i)
        pos.setZ(i, 0.09 * Math.cos(x * 2.4) - 0.06 * Math.abs(y))
      }
      g.computeVertexNormals()
      return g
    }
    if (kind === 'petal') {
      const shape = new THREE.Shape()
      shape.moveTo(-0.45, 0)
      shape.quadraticCurveTo(-0.08, 0.36, 0.46, 0.04)
      shape.quadraticCurveTo(0.02, -0.36, -0.45, 0)
      const g = new THREE.ShapeGeometry(shape, 4)
      const pos = g.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i)
        pos.setZ(i, 0.06 * Math.cos(x * 2.8))
      }
      g.computeVertexNormals()
      return g
    }
    if (kind === 'snow') {
      // Crisp 6-point hexagonal frost crystal silhouette.
      const shape = new THREE.Shape()
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2
        const r = i % 2 === 0 ? 0.5 : 0.22
        if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r)
        else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r)
      }
      shape.closePath()
      return new THREE.ShapeGeometry(shape, 1)
    }
    if (kind === 'rain') {
      // A thin vertical streak; falling fast, it reads as drizzle.
      return new THREE.PlaneGeometry(0.02, 0.42)
    }
    return new THREE.SphereGeometry(0.5, 6, 4)
  }, [kind])

  const haloGeometry = useMemo(() => new THREE.PlaneGeometry(1, 1), [])

  useLayoutEffect(
    () => () => {
      geometry.dispose()
      haloGeometry.dispose()
    },
    [geometry, haloGeometry],
  )

  const resolvedPalette = useMemo(() => {
    if (colors && colors.length > 0) return colors
    if (kind === 'firefly' && !color) return FIREFLY_WARM_TONES
    return null
  }, [colors, kind, color])

  const usePalette = Boolean(resolvedPalette && resolvedPalette.length > 0)
  const material = useMemo(() => {
    const c = usePalette ? '#ffffff' : (color ?? def.color)
    const o = opacity ?? def.opacity
    const lit = kind === 'firefly' || kind === 'ember'
    if (lit) return glow(c, o, false)
    return new THREE.MeshBasicMaterial({
      color: new THREE.Color(c),
      transparent: true,
      opacity: o,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: true,
    })
  }, [color, opacity, kind, usePalette, def.color, def.opacity])

  useLayoutEffect(() => {
    const m = mesh.current
    if (!m || !resolvedPalette || resolvedPalette.length === 0 || n === 0) return
    const rand = mulberry32(seed + 99)
    const c = new THREE.Color()
    for (let i = 0; i < n; i++) {
      c.set(resolvedPalette[Math.floor(rand() * resolvedPalette.length)])
      m.setColorAt(i, c)
    }
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  }, [resolvedPalette, n, seed])

  // Glowing and sunlit-glinting particles cast a soft camera-facing radial halo
  // (plus delicate cross sparkle for sunlit motes & snow crystals) so they read
  // as living light even on thermal quality tiers where mipmap Bloom is off.
  const hasHalo =
    kind === 'firefly' ||
    kind === 'ember' ||
    kind === 'pollen' ||
    kind === 'dust' ||
    kind === 'snow'

  const haloMaterial = useMemo(() => {
    if (!hasHalo) return null
    const baseHex = color ?? def.color
    const baseOpacity =
      kind === 'firefly'
        ? 0.34
        : kind === 'ember'
          ? 0.36
          : kind === 'pollen'
            ? 0.28
            : kind === 'snow'
              ? 0.22
              : 0.2
    const sparkle =
      kind === 'pollen'
        ? 0.56
        : kind === 'dust'
          ? 0.46
          : kind === 'snow'
            ? 0.62
            : 0.14
    return new THREE.ShaderMaterial({
      vertexShader: HALO_VERT,
      fragmentShader: HALO_FRAG,
      uniforms: {
        uColor: { value: new THREE.Color(baseHex) },
        uOpacity: { value: baseOpacity * (opacity ?? def.opacity) },
        uSparkle: { value: sparkle },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    })
  }, [hasHalo, color, opacity, kind, def.color, def.opacity])
  useLayoutEffect(() => () => haloMaterial?.dispose(), [haloMaterial])

  const dummy = useMemo(() => new THREE.Object3D(), [])

  useLayoutEffect(() => {
    if (n === 0) return
    dummy.position.set(0, 0, 0)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.setScalar(0.0001)
    dummy.updateMatrix()
    const m = mesh.current
    const halo = haloMesh.current
    for (let i = 0; i < n; i++) {
      m?.setMatrixAt(i, dummy.matrix)
      halo?.setMatrixAt(i, dummy.matrix)
    }
    if (m) m.instanceMatrix.needsUpdate = true
    if (halo) halo.instanceMatrix.needsUpdate = true
  }, [dummy, n, hasHalo])

  useFrame((state, rawDt) => {
    const m = mesh.current
    if (!m || n === 0) return
    if (useGame.getState().phase === 'paused') return

    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const motion = reduceMotion ? 0.35 : 1
    const wind = windUniforms.uWind.value
    const gustWave =
      (0.55 + 0.45 * Math.sin(t * 0.42) + 0.26 * Math.sin(t * 1.13 + 1.4)) * wind

    if (followPlayer) {
      // Re-centre on the player, wrapping particles that fall behind.
      anchor.current.x = runtime.playerPos.x
      anchor.current.z = runtime.playerPos.z
      anchor.current.y = center[1] + runtime.playerPos.y
    }

    const ax = anchor.current.x
    const ay = anchor.current.y
    const az = anchor.current.z
    const hw = size[0] / 2
    const hd = size[2] / 2
    const halo = haloMesh.current

    for (let i = 0; i < n; i++) {
      const p = data[i]

      if (kind === 'firefly' || kind === 'moth') {
        // Organic figure-of-eight wander with gentle vertical hovering.
        p.x += Math.sin(t * 0.42 * p.speed + p.phase) * def.speed * dt * p.wobble * motion
        p.z += Math.cos(t * 0.33 * p.speed + p.phase * 1.7) * def.speed * dt * p.wobble * motion
        p.y +=
          (Math.sin(t * 0.58 * p.speed + p.phase * 0.6) + Math.sin(t * 0.23 + p.phase * 2.1) * 0.45) *
          def.speed *
          0.42 *
          dt *
          motion
        if (p.y > size[1]) p.y = size[1] - 0.1
        if (p.y < 0.08) p.y = 0.08
      } else if (kind === 'leaf' || kind === 'petal' || kind === 'snow') {
        // Swirling wind-gust trajectories with buoyant eddy lifts & cross-breeze curls.
        const swirlX = Math.sin(t * 0.95 * p.speed + p.phase + p.z * 0.12)
        const swirlZ = Math.cos(t * 0.78 * p.speed + p.phase * 1.3 + p.x * 0.12)
        const gustLift =
          Math.max(0, Math.sin(t * 0.58 + p.phase * 1.4 + p.x * 0.09)) *
          (kind === 'snow' ? 0.18 : 0.32) *
          wind
        p.y += (def.rise * p.speed + gustLift) * dt * motion
        p.x += (swirlX * def.speed + gustWave * (kind === 'snow' ? 0.48 : 0.62) * p.wobble * 0.5) * dt * motion
        p.z += (swirlZ * def.speed * 0.68 + Math.sin(t * 0.37 + p.phase) * gustWave * 0.24) * dt * motion
        if (p.y < 0) {
          p.y = size[1]
          p.x = (Math.random() - 0.5) * size[0]
          p.z = (Math.random() - 0.5) * size[2]
        }
      } else if (kind === 'rain') {
        // Falls straight and fast with subtle wind slant.
        p.y += def.rise * dt * p.speed * motion
        p.x += (Math.sin(p.phase) * def.speed + wind * 0.28) * dt * motion
        if (p.y < 0) {
          p.y = size[1]
          p.x = (Math.random() - 0.5) * size[0]
          p.z = (Math.random() - 0.5) * size[2]
        }
      } else {
        // Sunlit dust motes, pollen, and embers: lazy buoyant air-current curls.
        const curlX = Math.sin(t * 0.46 * p.speed + p.phase + p.y * 0.5)
        const curlZ = Math.cos(t * 0.39 * p.speed + p.phase * 1.2 + p.x * 0.15)
        p.y += (def.rise * p.speed + Math.sin(t * 0.55 + p.phase) * 0.03) * dt * motion
        p.x += (curlX * def.speed + gustWave * 0.14) * dt * motion
        p.z += curlZ * def.speed * dt * motion
        if (p.y > size[1]) p.y = 0
        if (p.y < 0) p.y = size[1]
      }

      // Wrap inside the box so the pool never drifts away.
      if (p.x > hw) p.x -= size[0]
      else if (p.x < -hw) p.x += size[0]
      if (p.z > hd) p.z -= size[2]
      else if (p.z < -hd) p.z += size[2]

      dummy.position.set(ax + p.x, ay + p.y, az + p.z)

      let s = (scale ?? def.scale) * p.scaleJitter
      let haloMult = 3.6
      if (kind === 'firefly') {
        // Warm, lingering firefly pulse with gentle dusk/night bioluminescent peaks.
        const wave = 0.5 + 0.5 * Math.sin(t * (1.05 + p.speed * 0.85) + p.phase * 3.1)
        const glowPulse = 0.32 + 0.68 * wave * wave
        s *= glowPulse
        haloMult = 3.4 + 2.2 * wave * wave
      } else if (kind === 'pollen' || kind === 'dust' || kind === 'snow') {
        // Sunlit mote sparkle cadence: quiet drift punctuated by crisp golden/frost glints.
        const shimmer = 0.5 + 0.5 * Math.sin(t * p.glintFreq + p.phase * 3.7)
        const glint = Math.pow(shimmer, 5.0)
        s *= 0.78 + 0.22 * shimmer + glint * 0.42
        haloMult = (kind === 'snow' ? 2.4 : 2.8) + glint * 3.8
      } else if (def.flicker > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(t * (1.4 + p.speed) + p.phase * 3)
        s *= 1 - def.flicker * 0.55 * (1 - pulse)
        haloMult = 3.2 + pulse * 1.4
      }
      dummy.scale.setScalar(Math.max(0.0001, s))

      if (kind === 'leaf' || kind === 'petal') {
        const flutter = Math.sin(t * 2.4 * p.speed + p.phase) * 0.55
        dummy.rotation.set(
          t * p.spin * 0.65 + flutter,
          t * p.spin + gustWave * 0.35,
          p.phase + Math.cos(t * 1.6 * p.speed + p.phase) * 0.48,
        )
      } else if (kind === 'snow') {
        dummy.rotation.set(t * p.spin * 0.35, t * p.spin * 0.5, p.phase + t * 0.4)
      } else {
        dummy.rotation.set(0, 0, 0)
      }

      dummy.updateMatrix()
      m.setMatrixAt(i, dummy.matrix)

      // Billboarded soft radial halo breathes and glints with its particle core.
      if (halo) {
        dummy.rotation.set(0, 0, 0)
        dummy.scale.setScalar(Math.max(0.0001, s * haloMult))
        dummy.updateMatrix()
        halo.setMatrixAt(i, dummy.matrix)
      }
    }
    m.instanceMatrix.needsUpdate = true
    if (halo) halo.instanceMatrix.needsUpdate = true
  })

  if (n === 0) return null

  return (
    <>
      <instancedMesh
        ref={mesh}
        args={[undefined, undefined, n]}
        geometry={geometry}
        material={material}
        frustumCulled={false}
        renderOrder={kind === 'firefly' || kind === 'ember' ? 10 : 5}
      />
      {haloMaterial ? (
        <instancedMesh
          ref={haloMesh}
          args={[undefined, undefined, n]}
          geometry={haloGeometry}
          material={haloMaterial}
          frustumCulled={false}
          renderOrder={9}
        />
      ) : null}
    </>
  )
})

/**
 * The guide: a small cluster of peach-colored lights that drifts toward the
 * current objective.
 *
 * Two things summon it. The idle timer, which decides on her behalf that she is
 * lost; and the paper star (Q), which is her asking. The star's clock wins, and
 * is counted down here — the wisps are the only thing that runs every frame and
 * cares about it.
 */
export function GuideWisps({
  color = '#ffb877',
  count = 7,
  /** Seconds of not-progressing before they appear. */
  after = 14,
}: {
  color?: string
  count?: number
  after?: number
}) {
  const mesh = useRef<THREE.InstancedMesh>(null)
  const haloRef = useRef<THREE.InstancedMesh>(null)
  const strength = useRef(0)
  const pos = useRef(new THREE.Vector3())
  const started = useRef(false)
  const dummy = useMemo(() => new THREE.Object3D(), [])

  useLayoutEffect(() => {
    if (mesh.current) mesh.current.visible = false
    if (haloRef.current) haloRef.current.visible = false
  }, [count])
  const geometry = useMemo(() => new THREE.SphereGeometry(0.5, 6, 4), [])
  const haloGeometry = useMemo(() => new THREE.PlaneGeometry(1, 1), [])
  const material = useMemo(() => glow(color, 1, false), [color])
  const haloMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: HALO_VERT,
        fragmentShader: HALO_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color(color) },
          uOpacity: { value: 0.42 },
          uSparkle: { value: 0.28 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [color],
  )
  const offsets = useMemo(() => {
    const rand = mulberry32(4242)
    return Array.from({ length: count }, () => ({
      phase: rand() * Math.PI * 2,
      speed: 0.7 + rand() * 0.8,
      radius: 0.25 + rand() * 0.6,
      height: rand() * 0.7,
    }))
  }, [count])

  useLayoutEffect(
    () => () => {
      geometry.dispose()
      haloGeometry.dispose()
      haloMaterial.dispose()
    },
    [geometry, haloGeometry, haloMaterial],
  )

  useFrame((state, rawDt) => {
    const m = mesh.current
    const halo = haloRef.current
    if (!m) return
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const s = useGame.getState()

    const playable = s.phase === 'playing' && !s.dialogue && !s.cinematic
    if (runtime.questGuideSeconds > 0 && playable) {
      runtime.questGuideSeconds = Math.max(0, runtime.questGuideSeconds - dt)
    }

    const objective = runtime.objective
    const summoned = runtime.questGuideSeconds > 0
    const shouldShow =
      playable && objective !== null && (summoned || runtime.idleSeconds > after)

    // A summoned guide arrives briskly; an idle-triggered one still fades in
    // gently, so it never feels like the game shouting at her.
    const rate = summoned ? 4 : 1.2
    strength.current += (clamp01(shouldShow ? 1 : 0) - strength.current) * Math.min(1, dt * rate)

    if (strength.current < 0.01) {
      m.visible = false
      if (halo) halo.visible = false
      started.current = false
      return
    }
    m.visible = true
    if (halo) halo.visible = true

    // They set out from beside the player and drift toward the objective,
    // looping back once they arrive.
    if (!started.current) {
      pos.current.set(runtime.playerPos.x, runtime.playerPos.y + 1.1, runtime.playerPos.z)
      started.current = true
    }
    if (objective) {
      const dx = objective.x - pos.current.x
      const dz = objective.z - pos.current.z
      const d = Math.hypot(dx, dz)
      if (d < 1.4) {
        // Arrived — restart from the player so the trail reads as a path.
        pos.current.set(runtime.playerPos.x, runtime.playerPos.y + 1.1, runtime.playerPos.z)
      } else {
        const speed = 2.6
        pos.current.x += (dx / d) * speed * dt
        pos.current.z += (dz / d) * speed * dt
        const ground = runtime.sampleHeight(pos.current.x, pos.current.z)
        const targetY = (Number.isFinite(ground) ? ground : 0) + 1.05
        pos.current.y += (targetY - pos.current.y) * Math.min(1, dt * 3)
      }
    }

    for (let i = 0; i < offsets.length; i++) {
      const o = offsets[i]
      const a = t * o.speed + o.phase
      dummy.position.set(
        pos.current.x + Math.sin(a) * o.radius,
        pos.current.y + o.height + Math.sin(a * 1.7) * 0.18,
        pos.current.z + Math.cos(a * 1.3) * o.radius,
      )
      dummy.rotation.set(0, 0, 0)
      const pulse = 0.6 + 0.4 * Math.sin(t * 2.1 + o.phase * 2)
      const coreScale = 0.075 * pulse * strength.current
      dummy.scale.setScalar(coreScale)
      dummy.updateMatrix()
      m.setMatrixAt(i, dummy.matrix)

      if (halo) {
        dummy.scale.setScalar(coreScale * 4.4)
        dummy.updateMatrix()
        halo.setMatrixAt(i, dummy.matrix)
      }
    }
    m.instanceMatrix.needsUpdate = true
    if (halo) halo.instanceMatrix.needsUpdate = true
  })

  return (
    <>
      <instancedMesh
        ref={mesh}
        args={[undefined, undefined, count]}
        geometry={geometry}
        material={material}
        frustumCulled={false}
        renderOrder={20}
      />
      <instancedMesh
        ref={haloRef}
        args={[undefined, undefined, count]}
        geometry={haloGeometry}
        material={haloMaterial}
        frustumCulled={false}
        renderOrder={19}
      />
    </>
  )
}
