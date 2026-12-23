import { useRef, useMemo, useLayoutEffect, memo } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { useFrame } from '@react-three/fiber'
import { geo, storybook, glow, roundedBoxGeometry } from '../../utils/assets'
import { runtime, type Collider } from '../../store/runtime'
import { CAR, PERSON } from '../../content/characters'
import { windUniforms } from './nature'
import { CarSuspensionSpring, Pendulum2D } from '../physics/worldPhysics'
import { mulberry32 } from '../../utils/math'

/**
 * Structures and objects.
 *
 * Everything is built from the cached primitives in `utils/assets`, so a whole
 * town shares a handful of geometries and materials. Anything solid registers
 * its own collider on mount and removes it on unmount.
 */

/** Registers colliders for the lifetime of a component. */
export function useColliders(make: () => Collider[], deps: unknown[]) {
  useLayoutEffect(() => {
    const cols = make()
    if (!cols.length) return
    runtime.colliders.push(...cols)
    return () => {
      runtime.colliders = runtime.colliders.filter((c) => !cols.includes(c))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

/* ────────────────────────────────────────────────────────────────────────────
 * Lanterns and lights
 * ──────────────────────────────────────────────────────────────────────────── */

export const Lantern = memo(function Lantern({
  position,
  color = '#ffb877',
  lit = true,
  height = 2.6,
  style = 'post',
  /** Only a couple of lanterns per scene should cast a real light. */
  realLight = false,
  intensity = 10,
}: {
  position: [number, number, number]
  color?: string
  lit?: boolean
  height?: number
  style?: 'post' | 'hanging' | 'floating'
  realLight?: boolean
  intensity?: number
}) {
  const glassRef = useRef<THREE.Mesh>(null)
  const coreRef = useRef<THREE.Mesh>(null)
  const lightRef = useRef<THREE.PointLight>(null)
  const mats = useMemo(
    () => ({
      wood: storybook({ color: '#5d4636', roughness: 0.9, rim: 0.26 }),
      metal: storybook({ color: '#3b342d', roughness: 0.48, metalness: 0.42, rim: 0.52, rimColor: '#ffe5be' }),
      glass: glow(color, lit ? 0.92 : 0.25),
      core: glow('#fff6e2', lit ? 1 : 0.12),
      rimShell: storybook({
        color: lit ? color : '#5a6370',
        roughness: 0.14,
        metalness: 0.08,
        rim: lit ? 0.95 : 0.48,
        rimColor: lit ? '#fff4dc' : '#b4cbe4',
        transparent: true,
        opacity: lit ? 0.34 : 0.28,
        depthWrite: false,
      }),
    }),
    [color, lit],
  )

  useFrame((state) => {
    if (!lit) return
    // Lanterns breathe rather than flicker — a slow, warm pulse.
    const t = state.clock.elapsedTime
    const p = 0.89 + Math.sin(t * 1.3 + position[0] * 2.1) * 0.09 + Math.sin(t * 2.9 + position[2] * 1.7) * 0.03
    if (glassRef.current) glassRef.current.scale.setScalar(0.34 * p)
    if (coreRef.current) coreRef.current.scale.setScalar(0.17 * (0.94 + (p - 0.89) * 1.1))
    if (lightRef.current) lightRef.current.intensity = intensity * p
  })

  useColliders(
    () => (style === 'post' ? [{ kind: 'circle', x: position[0], z: position[2], r: 0.22 }] : []),
    [position[0], position[2], style],
  )

  const glassY = height + (style === 'post' ? 0.1 : -0.22)
  const glassZ = style === 'post' ? 0.28 : 0

  return (
    <group position={position}>
      {style === 'post' && (
        <>
          <mesh geometry={geo.cylinder(7)} material={mats.wood} position={[0, height / 2, 0]} scale={[0.11, height, 0.11]} castShadow />
          <mesh geometry={geo.box()} material={mats.metal} position={[0, height, 0.14]} scale={[0.06, 0.06, 0.3]} />
        </>
      )}
      {style === 'hanging' && (
        <mesh geometry={geo.cylinder(5)} material={mats.metal} position={[0, height + 0.2, 0]} scale={[0.02, 0.4, 0.02]} />
      )}

      {/* cap & wrought-iron base finial */}
      <mesh
        geometry={geo.cone(7)}
        material={mats.metal}
        position={[0, height + (style === 'post' ? 0.32 : 0), glassZ]}
        scale={[0.42, 0.24, 0.42]}
        castShadow
      />
      <mesh
        geometry={geo.cylinder(8)}
        material={mats.metal}
        position={[0, glassY - 0.19, glassZ]}
        scale={[0.24, 0.055, 0.24]}
      />
      {/* incandescent core, glowing bulb, and glass rim glint shell */}
      <mesh
        ref={glassRef}
        geometry={geo.sphere(10)}
        material={mats.glass}
        position={[0, glassY, glassZ]}
        scale={0.34}
      />
      {lit ? (
        <mesh
          ref={coreRef}
          geometry={geo.sphere(8)}
          material={mats.core}
          position={[0, glassY + 0.01, glassZ]}
          scale={0.17}
        />
      ) : null}
      <mesh
        geometry={geo.sphere(12)}
        material={mats.rimShell}
        position={[0, glassY, glassZ]}
        scale={0.39}
      />
      {lit ? (
        <Glint
          position={[0, glassY, glassZ]}
          color={color}
          size={2.35}
        />
      ) : null}
      {realLight && lit ? (
        <pointLight
          ref={lightRef}
          color={color}
          intensity={intensity}
          distance={13}
          decay={2}
          position={[0, glassY, glassZ]}
        />
      ) : null}
    </group>
  )
})


/** Radial falloff with delicate optical lens glint rays painted once and shared. */
let _glareTex: THREE.Texture | null = null
function glareTexture() {
  if (_glareTex) return _glareTex
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const ctx = c.getContext('2d')!
  const mid = 128

  // Smooth exponential atmospheric core glow.
  const g = ctx.createRadialGradient(mid, mid, 0, mid, mid, mid)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.14, 'rgba(255,252,244,0.72)')
  g.addColorStop(0.32, 'rgba(255,255,255,0.28)')
  g.addColorStop(0.62, 'rgba(255,255,255,0.065)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 256, 256)

  // Subtle 4-point optical glass-glint cross streaks (soft & painterly).
  ctx.save()
  ctx.translate(mid, mid)
  for (let i = 0; i < 2; i++) {
    ctx.save()
    ctx.rotate((i * Math.PI) / 2)
    ctx.scale(1, 0.085)
    const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, mid * 0.88)
    sg.addColorStop(0, 'rgba(255,255,255,0.42)')
    sg.addColorStop(0.35, 'rgba(255,255,255,0.12)')
    sg.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = sg
    ctx.beginPath()
    ctx.arc(0, 0, mid * 0.88, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  ctx.restore()

  _glareTex = new THREE.CanvasTexture(c)
  _glareTex.colorSpace = THREE.SRGBColorSpace
  return _glareTex
}

/** Wide, ultra-soft atmospheric halo texture for volumetric lamp mist scatter. */
let _haloTex: THREE.Texture | null = null
function haloTexture() {
  if (_haloTex) return _haloTex
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')!
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, 'rgba(255,255,255,0.58)')
  g.addColorStop(0.3, 'rgba(255,255,255,0.26)')
  g.addColorStop(0.65, 'rgba(255,255,255,0.06)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  _haloTex = new THREE.CanvasTexture(c)
  _haloTex.colorSpace = THREE.SRGBColorSpace
  return _haloTex
}

const glareMats = new Map<string, THREE.SpriteMaterial>()
function glareMaterial(color: string) {
  let m = glareMats.get(color)
  if (!m) {
    m = new THREE.SpriteMaterial({
      map: glareTexture(),
      color: new THREE.Color(color),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: true,
      toneMapped: false,
    })
    glareMats.set(color, m)
  }
  return m
}

const haloMats = new Map<string, THREE.SpriteMaterial>()
function haloMaterial(color: string) {
  let m = haloMats.get(color)
  if (!m) {
    m = new THREE.SpriteMaterial({
      map: haloTexture(),
      color: new THREE.Color(color),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: true,
      toneMapped: false,
    })
    haloMats.set(color, m)
  }
  return m
}

/**
 * The soft bloom + outer atmospheric halo around a light source. Sprites always
 * face the camera, so this reads cleanly from every angle without extra lights.
 */
export const Glint = memo(function Glint({
  position,
  color = '#ffb877',
  size = 1.6,
  intensity = 1,
}: {
  position: [number, number, number]
  color?: string
  size?: number
  intensity?: number
}) {
  const ref = useRef<THREE.Sprite>(null)
  const haloRef = useRef<THREE.Sprite>(null)
  const worldPosition = useMemo(() => new THREE.Vector3(), [])
  // Opacity changes per light and per frame. Sharing the cached base material
  // made the last-updated lamp silently control every lamp of the same color.
  const mat = useMemo(() => glareMaterial(color).clone(), [color])
  const outerMat = useMemo(() => haloMaterial(color).clone(), [color])

  useLayoutEffect(
    () => () => {
      mat.dispose()
      outerMat.dispose()
    },
    [mat, outerMat],
  )

  useFrame((state) => {
    const sp = ref.current
    if (!sp) return
    // Breathe with the lamp, and swell gently as the camera approaches —
    // which is what makes it feel like light in damp air rather than a decal.
    const t = state.clock.elapsedTime
    const pulse = 0.91 + Math.sin(t * 1.4 + position[0] * 2.3) * 0.09
    sp.getWorldPosition(worldPosition)
    const d = state.camera.position.distanceTo(worldPosition)
    const near = 1 + Math.max(0, 1 - d / 14) * 0.45
    const s = size * pulse * near * intensity
    sp.scale.set(s, s, s)
    mat.opacity = 0.44 * intensity * pulse

    const halo = haloRef.current
    if (halo) {
      const hs = s * 2.15
      halo.scale.set(hs, hs, hs)
      outerMat.opacity = 0.17 * intensity * pulse
    }
  })

  return (
    <group position={position}>
      <sprite ref={haloRef} material={outerMat} renderOrder={11} />
      <sprite ref={ref} material={mat} renderOrder={12} />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Buildings
 * ──────────────────────────────────────────────────────────────────────────── */

interface BuildingProps {
  position: [number, number, number]
  rotation?: number
  width?: number
  depth?: number
  height?: number
  wall?: string
  roof?: string
  trim?: string
  /** Lit windows. */
  windowsLit?: boolean
  windowColor?: string
  roofStyle?: 'gable' | 'flat' | 'hip'
  collide?: boolean
}

export const House = memo(function House({
  position,
  rotation = 0,
  width = 5,
  depth = 4.5,
  height = 3.2,
  wall = '#e8d3b4',
  roof = '#a8624c',
  trim = '#7d5a45',
  windowsLit = false,
  windowColor = '#ffcf8f',
  roofStyle = 'gable',
  collide = true,
}: BuildingProps) {
  const mats = useMemo(
    () => ({
      wall: storybook({ color: wall, roughness: 0.95, rim: 0.24, gradient: 0.24 }),
      roof: storybook({ color: roof, roughness: 0.92, rim: 0.3, gradient: 0.28 }),
      trim: storybook({ color: trim, roughness: 0.9, rim: 0.26 }),
      glass: glow(windowColor, windowsLit ? 1 : 0.16),
      dark: storybook({ color: '#4a3a30', roughness: 0.9 }),
    }),
    [wall, roof, trim, windowColor, windowsLit],
  )

  const bodyGeo = useMemo(() => roundedBoxGeometry(1, 1, 1, 0.09, 1), [])
  useLayoutEffect(() => () => bodyGeo.dispose(), [bodyGeo])

  useColliders(
    () =>
      collide
        ? [
            {
              kind: 'box',
              x: position[0],
              z: position[2],
              hw: width / 2,
              hd: depth / 2,
              rot: rotation,
            },
          ]
        : [],
    [position[0], position[2], width, depth, rotation, collide],
  )

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      {/* body */}
      <mesh
        geometry={bodyGeo}
        material={mats.wall}
        position={[0, height / 2, 0]}
        scale={[width, height, depth]}
        castShadow
        receiveShadow
      />

      {/* roof */}
      {roofStyle === 'gable' ? (
        <mesh
          geometry={geo.cone(4)}
          material={mats.roof}
          position={[0, height + width * 0.22, 0]}
          rotation={[0, Math.PI / 4, 0]}
          scale={[width * 0.86, width * 0.46, depth * 0.98]}
          castShadow
        />
      ) : roofStyle === 'hip' ? (
        <mesh
          geometry={geo.cone(4)}
          material={mats.roof}
          position={[0, height + width * 0.16, 0]}
          rotation={[0, Math.PI / 4, 0]}
          scale={[width * 0.92, width * 0.34, depth * 1.02]}
          castShadow
        />
      ) : (
        <mesh
          geometry={bodyGeo}
          material={mats.roof}
          position={[0, height + 0.09, 0]}
          scale={[width * 1.06, 0.2, depth * 1.06]}
          castShadow
        />
      )}

      {/* door */}
      <mesh
        geometry={geo.box()}
        material={mats.dark}
        position={[0, 0.72, depth / 2 + 0.02]}
        scale={[0.78, 1.44, 0.08]}
      />
      <mesh
        geometry={geo.box()}
        material={mats.trim}
        position={[0, 1.48, depth / 2 + 0.04]}
        scale={[0.94, 0.1, 0.12]}
      />

      {/* windows */}
      {[-1, 1].map((s) => (
        <group key={s}>
          <mesh
            geometry={geo.box()}
            material={mats.glass}
            position={[s * width * 0.28, height * 0.62, depth / 2 + 0.03]}
            scale={[0.72, 0.72, 0.06]}
          />
          <mesh
            geometry={geo.box()}
            material={mats.trim}
            position={[s * width * 0.28, height * 0.62, depth / 2 + 0.05]}
            scale={[0.82, 0.07, 0.07]}
          />
          <mesh
            geometry={geo.box()}
            material={mats.trim}
            position={[s * width * 0.28, height * 0.62, depth / 2 + 0.05]}
            scale={[0.07, 0.82, 0.07]}
          />
        </group>
      ))}

      {/* side window */}
      <mesh
        geometry={geo.box()}
        material={mats.glass}
        position={[width / 2 + 0.03, height * 0.6, 0]}
        scale={[0.06, 0.66, 0.66]}
      />
    </group>
  )
})

/** Flat, distant building silhouettes for the reality chapters. */
export const BuildingSilhouette = memo(function BuildingSilhouette({
  position,
  width = 14,
  height = 6,
  depth = 10,
  color = '#3f4550',
  litWindows = 0,
  windowColor = '#ffd39a',
}: {
  position: [number, number, number]
  width?: number
  height?: number
  depth?: number
  color?: string
  litWindows?: number
  windowColor?: string
}) {
  const mat = useMemo(() => storybook({ color, roughness: 0.95, rim: 0.16, gradient: 0.2 }), [color])
  // These are distant, ordinary windows—not UI-bright beacons. Keeping them
  // inside tone mapping and the scene fog gives the reality half real depth.
  const winMat = useMemo(
    () =>
      storybook({
        color: windowColor,
        emissive: windowColor,
        emissiveIntensity: 0.82,
        roughness: 0.72,
        rim: 0.04,
        gradient: 0,
      }),
    [windowColor],
  )
  const windows = useMemo(() => {
    const out: [number, number][] = []
    const cols = Math.floor(width / 2.4)
    const rows = Math.floor(height / 2.2)
    let placed = 0
    for (let r = 0; r < rows && placed < litWindows; r++) {
      for (let c = 0; c < cols && placed < litWindows; c++) {
        // Deterministic scatter so the same windows are lit every run.
        if (((r * 7 + c * 13) % 5) < 2) {
          out.push([(c - (cols - 1) / 2) * 2.4, 1.6 + r * 2.2])
          placed++
        }
      }
    }
    return out
  }, [width, height, litWindows])

  return (
    <group position={position}>
      <mesh
        geometry={geo.box()}
        material={mat}
        position={[0, height / 2, 0]}
        scale={[width, height, depth]}
        castShadow
        receiveShadow
      />
      {windows.map((w, i) => (
        <mesh
          key={i}
          geometry={geo.box()}
          material={winMat}
          position={[w[0], w[1], depth / 2 + 0.05]}
          scale={[1.0, 1.1, 0.06]}
        />
      ))}
    </group>
  )
})


/* ────────────────────────────────────────────────────────────────────────────
 * A strip mall, and the sign above it.
 * ──────────────────────────────────────────────────────────────────────────── */

const signTextures = new Map<string, THREE.Texture>()
function signTexture(text: string, color: string, coreColor: string) {
  const key = text + color + coreColor
  let t = signTextures.get(key)
  if (t) return t
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 256
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, c.width, c.height)
  ctx.font = "600 168px ui-serif, 'Iowan Old Style', Palatino, Georgia, serif"
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  // A soft halo under the letters so the sign glows rather than just being lit.
  ctx.shadowColor = color
  ctx.shadowBlur = 46
  ctx.fillStyle = color
  ctx.fillText(text, c.width / 2, c.height / 2 + 6)
  ctx.shadowBlur = 22
  ctx.fillStyle = coreColor
  ctx.fillText(text, c.width / 2, c.height / 2 + 6)
  t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  signTextures.set(key, t)
  return t
}

/** Illuminated storefront lettering. Unlit and untonemapped, so bloom takes it. */
export const GlowSign = memo(function GlowSign({
  position,
  rotation = 0,
  text,
  color = '#ffd9a0',
  width = 12,
  height = 3,
  light = true,
  coreColor = '#ffffff',
}: {
  position: [number, number, number]
  rotation?: number
  text: string
  color?: string
  width?: number
  height?: number
  light?: boolean
  /** Letter core; defaults white for existing signs. Set to red for neon-red text. */
  coreColor?: string
}) {
  const map = useMemo(() => signTexture(text, color, coreColor), [text, color, coreColor])
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map,
        transparent: true,
        toneMapped: false,
        depthWrite: false,
        // A glowing sign reads THROUGH the haze; fogging it would erase it at
        // exactly the distance it is meant to be seen from.
        fog: false,
      }),
    [map],
  )
  useLayoutEffect(() => () => mat.dispose(), [mat])

  const lightRef = useRef<THREE.PointLight>(null)
  useFrame((state) => {
    if (!lightRef.current) return
    // A tired ballast: mostly steady, with a slow shallow waver.
    const t = state.clock.elapsedTime
    lightRef.current.intensity = 26 * (0.93 + Math.sin(t * 2.1) * 0.05 + Math.sin(t * 0.7) * 0.02)
  })

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={geo.plane()} material={mat} scale={[width, height, 1]} renderOrder={11} />
      {light ? (
        <pointLight ref={lightRef} color={color} intensity={26} distance={34} decay={2} position={[0, -1, 2]} />
      ) : null}
    </group>
  )
})

/**
 * A single low strip-mall block: dark brick, a run of storefront glass under a
 * flat canopy, and a sign over the middle unit.
 */
export const Stripmall = memo(function Stripmall({
  position,
  rotation = 0,
  width = 44,
  height = 6.5,
  depth = 14,
  wall = '#2a2730',
  glass = '#c8b98a',
  signText = '',
  signColor = '#ffd9a0',
  closed = false,
}: {
  position: [number, number, number]
  rotation?: number
  width?: number
  height?: number
  depth?: number
  wall?: string
  glass?: string
  signText?: string
  signColor?: string
  /** Darkens the shopfront and adds a visibly secured central entrance. */
  closed?: boolean
}) {
  const mats = useMemo(
    () => ({
      wall: storybook({ color: wall, roughness: 0.96, rim: 0.18, gradient: 0.2 }),
      band: storybook({ color: '#1d1b24', roughness: 0.9, rim: 0.22 }),
      glass: closed
        ? storybook({
            color: '#080d16',
            roughness: 0.28,
            metalness: 0.16,
            rim: 0.38,
            rimColor: '#64748b',
            transparent: true,
            opacity: 0.9,
            depthWrite: false,
          })
        : glow(glass, 0.62),
      frame: storybook({ color: '#15141a', roughness: 0.85, rim: 0.3 }),
      vestibule: storybook({
        color: '#05080e',
        roughness: 0.22,
        metalness: 0.22,
        rim: 0.34,
        rimColor: '#7a8596',
      }),
      hardware: storybook({ color: '#5c626a', roughness: 0.38, metalness: 0.62, rim: 0.5 }),
      lock: glow('#9f2934', 0.72),
    }),
    [wall, glass, closed],
  )

  useColliders(
    () => [{ kind: 'box', x: position[0], z: position[2], hw: width / 2, hd: depth / 2, rot: rotation }],
    [position[0], position[2], width, depth, rotation],
  )

  // A run of lit shopfronts along the front face.
  const bays = Math.max(3, Math.round(width / 5.5))

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      {/* block */}
      <mesh
        geometry={geo.box()}
        material={mats.wall}
        position={[0, height / 2, 0]}
        scale={[width, height, depth]}
        castShadow
        receiveShadow
      />
      {/* parapet */}
      <mesh
        geometry={geo.box()}
        material={mats.band}
        position={[0, height + 0.35, 0]}
        scale={[width + 0.5, 0.7, depth + 0.5]}
        castShadow
      />
      {/* canopy over the walkway */}
      <mesh
        geometry={geo.box()}
        material={mats.band}
        position={[0, 3.5, depth / 2 + 1.3]}
        scale={[width, 0.28, 2.6]}
        castShadow
      />
      {/* shopfronts */}
      {Array.from({ length: bays }, (_, i) => {
        const x = (i - (bays - 1) / 2) * (width / bays)
        return (
          <group key={i} position={[x, 0, depth / 2 + 0.06]}>
            <mesh geometry={geo.box()} material={mats.glass} position={[0, 1.6, 0]} scale={[width / bays - 0.7, 2.9, 0.08]} />
            <mesh geometry={geo.box()} material={mats.frame} position={[0, 1.6, 0.07]} scale={[0.16, 2.9, 0.1]} />
            <mesh geometry={geo.box()} material={mats.frame} position={[0, 3.1, 0.07]} scale={[width / bays - 0.7, 0.18, 0.12]} />
            {closed ? (
              <mesh
                geometry={geo.box()}
                material={mats.frame}
                position={[0, 1.54, 0.08]}
                scale={[width / bays - 0.82, 0.055, 0.11]}
              />
            ) : null}
          </group>
        )
      })}
      {closed ? (
        <group position={[0, 0, depth / 2 + 0.18]}>
          {/* Recessed double doors, crossbar, and small night lock. */}
          {[-0.62, 0.62].map((x) => (
            <group key={x} position={[x, 0, 0]}>
              <mesh
                geometry={geo.box()}
                material={mats.vestibule}
                position={[0, 1.48, 0]}
                scale={[1.12, 2.72, 0.1]}
              />
              <mesh
                geometry={geo.box()}
                material={mats.frame}
                position={[0, 2.87, 0.04]}
                scale={[1.18, 0.12, 0.12]}
              />
              <mesh
                geometry={geo.box()}
                material={mats.hardware}
                position={[x < 0 ? 0.4 : -0.4, 1.42, 0.09]}
                scale={[0.045, 0.52, 0.05]}
              />
            </group>
          ))}
          <mesh geometry={geo.box()} material={mats.frame} position={[0, 1.5, 0.05]} scale={[0.14, 2.9, 0.14]} />
          <mesh geometry={geo.box()} material={mats.hardware} position={[0, 1.32, 0.11]} scale={[1.7, 0.07, 0.06]} />
          <mesh geometry={geo.softBox(0.03)} material={mats.lock} position={[0, 1.18, 0.16]} scale={[0.18, 0.23, 0.07]} />
        </group>
      ) : null}
      {signText ? (
        <GlowSign
          position={[0, height * 0.78, depth / 2 + 0.35]}
          text={signText}
          color={signColor}
          width={Math.min(width * 0.3, 13)}
          height={Math.min(width * 0.3, 13) / 4}
        />
      ) : null}
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Small furniture and scenery
 * ──────────────────────────────────────────────────────────────────────────── */

export const Bench = memo(function Bench({
  position,
  rotation = 0,
  color = '#8a6547',
}: {
  position: [number, number, number]
  rotation?: number
  color?: string
}) {
  const wood = useMemo(() => storybook({ color, roughness: 0.92, rim: 0.28 }), [color])
  const iron = useMemo(() => storybook({ color: '#40382f', roughness: 0.7, metalness: 0.25 }), [])
  useColliders(
    () => [{ kind: 'box', x: position[0], z: position[2], hw: 0.9, hd: 0.35, rot: rotation }],
    [position[0], position[2], rotation],
  )
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={geo.softBox(0.05)} material={wood} position={[0, 0.45, 0]} scale={[1.8, 0.1, 0.55]} castShadow receiveShadow />
      <mesh geometry={geo.softBox(0.05)} material={wood} position={[0, 0.78, -0.24]} rotation={[0.22, 0, 0]} scale={[1.8, 0.1, 0.42]} castShadow />
      {[-0.72, 0.72].map((x) => (
        <mesh key={x} geometry={geo.box()} material={iron} position={[x, 0.22, 0]} scale={[0.09, 0.45, 0.5]} castShadow />
      ))}
    </group>
  )
})

/**
 * The same two imperfect mugs appear twice: once quietly beside the river and
 * once on the final dashboard. They share geometry, materials, and proportions
 * so the callback reads without a caption.
 */
export const MugPair = memo(function MugPair({
  position,
  rotation = 0,
  scale = 1,
}: {
  position: [number, number, number]
  rotation?: number
  scale?: number
}) {
  const mats = useMemo(
    () => ({
      peach: storybook({ color: '#b96f5d', roughness: 0.9, rim: 0.34, gradient: 0.22 }),
      blue: storybook({ color: '#526777', roughness: 0.9, rim: 0.34, gradient: 0.24 }),
      coffee: storybook({ color: '#251713', roughness: 0.72, rim: 0.08 }),
    }),
    [],
  )

  return (
    <group position={position} rotation={[0, rotation, 0]} scale={scale}>
      {([
        [-0.17, -0.08, mats.peach],
        [0.17, 0.1, mats.blue],
      ] as [number, number, THREE.Material][]).map(([x, turn, material], i) => (
        <group key={x} position={[x, 0, i * -0.025]} rotation={[0, turn, 0]}>
          <mesh
            geometry={geo.cylinder(14)}
            material={material}
            position={[0, 0.14, 0]}
            scale={[0.15, 0.28, 0.15]}
            castShadow
          />
          <mesh
            geometry={geo.torus(12)}
            material={material}
            position={[i === 0 ? -0.15 : 0.15, 0.16, 0]}
            scale={[0.13, 0.13, 0.55]}
            castShadow
          />
          <mesh
            geometry={geo.cylinder(14)}
            material={mats.coffee}
            position={[0, 0.284, 0]}
            scale={[0.125, 0.012, 0.125]}
          />
        </group>
      ))}
    </group>
  )
})

export const Fence = memo(function Fence({
  points,
  color = '#8f7355',
  height = 1.0,
  spacing = 1.3,
  collide = true,
}: {
  points: [number, number][]
  color?: string
  height?: number
  spacing?: number
  collide?: boolean
}) {
  const mat = useMemo(() => storybook({ color, roughness: 0.95, rim: 0.26 }), [color])
  const postRef = useRef<THREE.InstancedMesh>(null)
  const railRef = useRef<THREE.InstancedMesh>(null)

  const { posts, rails } = useMemo(() => {
    const posts: { x: number; z: number }[] = []
    const rails: { x: number; z: number; len: number; rot: number }[] = []
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i]
      const [bx, bz] = points[i + 1]
      const len = Math.hypot(bx - ax, bz - az)
      const n = Math.max(1, Math.round(len / spacing))
      const rot = Math.atan2(bx - ax, bz - az)
      for (let j = 0; j < n; j++) {
        const t = j / n
        posts.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t })
      }
      rails.push({ x: (ax + bx) / 2, z: (az + bz) / 2, len, rot })
    }
    const last = points[points.length - 1]
    posts.push({ x: last[0], z: last[1] })
    return { posts, rails }
  }, [points, spacing])

  useColliders(
    () =>
      collide
        ? rails.map((r) => ({
            kind: 'box' as const,
            x: r.x,
            z: r.z,
            hw: 0.1,
            hd: r.len / 2,
            rot: r.rot,
          }))
        : [],
    [rails, collide],
  )

  useLayoutEffect(() => {
    const p = postRef.current
    const r = railRef.current
    if (!p || !r) return
    const d = new THREE.Object3D()
    posts.forEach((pt, i) => {
      d.position.set(pt.x, height / 2, pt.z)
      d.rotation.set(0, 0, 0)
      d.scale.set(0.1, height, 0.1)
      d.updateMatrix()
      p.setMatrixAt(i, d.matrix)
    })
    p.instanceMatrix.needsUpdate = true
    rails.forEach((rl, i) => {
      d.position.set(rl.x, height * 0.66, rl.z)
      d.rotation.set(0, rl.rot, 0)
      d.scale.set(0.06, 0.09, rl.len)
      d.updateMatrix()
      r.setMatrixAt(i, d.matrix)
    })
    r.instanceMatrix.needsUpdate = true
  }, [posts, rails, height])

  if (!posts.length) return null
  return (
    <group>
      <instancedMesh ref={postRef} args={[geo.box(), mat, posts.length]} castShadow frustumCulled={false} />
      <instancedMesh ref={railRef} args={[geo.box(), mat, rails.length]} castShadow frustumCulled={false} />
    </group>
  )
})

export interface BridgeDeckSpec {
  position: [number, number, number]
  rotation?: number
  length?: number
  width?: number
  arch?: number
}

const BRIDGE_DECK_APRON = 0.9

/**
 * Samples the walkable top surface of a `<Bridge>` at world `(x, z)`, blending
 * smoothly onto `terrainY` across a short entry apron at both open ends.
 */
export function sampleBridgeDeck(
  x: number,
  z: number,
  spec: BridgeDeckSpec,
  terrainY: number,
): number {
  const rotation = spec.rotation ?? 0
  const length = spec.length ?? 7
  const width = spec.width ?? 2.6
  const arch = spec.arch ?? 0.5

  const cos = Math.cos(rotation)
  const sin = Math.sin(rotation)
  const dx = x - spec.position[0]
  const dz = z - spec.position[2]
  // Inverse of Three.js Y-rotation: worldX = px + lx*cos + lz*sin, worldZ = pz - lx*sin + lz*cos
  const lx = dx * cos - dz * sin
  const lz = dx * sin + dz * cos

  const halfW = width * 0.5
  const halfL = length * 0.5
  if (Math.abs(lx) > halfW || Math.abs(lz) > halfL + BRIDGE_DECK_APRON) {
    return terrainY
  }

  const absLz = Math.abs(lz)
  const endY = spec.position[1] + 0.05
  let deckSurfaceY: number
  if (absLz <= halfL) {
    const t = lz / length + 0.5
    deckSurfaceY = spec.position[1] + Math.sin(t * Math.PI) * arch + 0.05
  } else {
    const u = 1 - (absLz - halfL) / BRIDGE_DECK_APRON
    const blend = u * u * (3 - 2 * u)
    deckSurfaceY = terrainY + (endY - terrainY) * blend
  }

  return Math.max(terrainY, deckSurfaceY)
}

export const Bridge = memo(function Bridge({
  position,
  rotation = 0,
  length = 7,
  width = 2.6,
  color = '#8a6a4a',
  arch = 0.5,
}: {
  position: [number, number, number]
  rotation?: number
  length?: number
  width?: number
  color?: string
  arch?: number
}) {
  const wood = useMemo(() => storybook({ color, roughness: 0.94, rim: 0.26 }), [color])
  const planks = Math.round(length / 0.5)
  const ref = useRef<THREE.InstancedMesh>(null)

  useColliders(
    () => {
      const cos = Math.cos(rotation)
      const sin = Math.sin(rotation)
      const halfW = width * 0.5
      const hd = (length * 0.92) * 0.5
      return [-1, 1].map((s) => {
        const lx = s * halfW
        return {
          kind: 'box' as const,
          x: position[0] + lx * cos,
          z: position[2] - lx * sin,
          hw: 0.08,
          hd,
          rot: -rotation,
          noCam: true,
        }
      })
    },
    [position[0], position[2], rotation, length, width],
  )

  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    for (let i = 0; i < planks; i++) {
      const t = i / (planks - 1)
      const z = (t - 0.5) * length
      const y = Math.sin(t * Math.PI) * arch
      d.position.set(0, y, z)
      d.rotation.set(Math.cos(t * Math.PI) * arch * 0.28, 0, 0)
      d.scale.set(width, 0.12, 0.42)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
    }
    m.instanceMatrix.needsUpdate = true
  }, [planks, length, width, arch])

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <instancedMesh ref={ref} args={[geo.softBox(0.04), wood, planks]} castShadow receiveShadow frustumCulled={false} />
      {[-1, 1].map((s) => (
        <group key={s}>
          {Array.from({ length: 5 }, (_, i) => {
            const t = i / 4
            const z = (t - 0.5) * length * 0.9
            const y = Math.sin(t * Math.PI) * arch
            return (
              <mesh
                key={i}
                geometry={geo.box()}
                material={wood}
                position={[(s * width) / 2, y + 0.45, z]}
                scale={[0.09, 0.85, 0.09]}
                castShadow
              />
            )
          })}
          <mesh
            geometry={geo.box()}
            material={wood}
            position={[(s * width) / 2, arch * 0.6 + 0.86, 0]}
            rotation={[0, 0, 0]}
            scale={[0.08, 0.08, length * 0.92]}
            castShadow
          />
        </group>
      ))}
    </group>
  )
})

export const Stall = memo(function Stall({
  position,
  rotation = 0,
  awningA = '#d9705e',
  awningB = '#f2e2c8',
  wood = '#8a6547',
  /** What sits on the counter. */
  goods = 'bread' as 'bread' | 'flowers' | 'books',
}: {
  position: [number, number, number]
  rotation?: number
  awningA?: string
  awningB?: string
  wood?: string
  goods?: 'bread' | 'flowers' | 'books'
}) {
  const mats = useMemo(
    () => ({
      wood: storybook({ color: wood, roughness: 0.93, rim: 0.26 }),
      a: storybook({ color: awningA, roughness: 0.95, rim: 0.34 }),
      b: storybook({ color: awningB, roughness: 0.95, rim: 0.34 }),
      bread: storybook({ color: '#d9a35f', roughness: 0.9, rim: 0.3 }),
      leaf: storybook({ color: '#5d8544', roughness: 0.95 }),
    }),
    [wood, awningA, awningB],
  )

  useColliders(
    () => [{ kind: 'box', x: position[0], z: position[2], hw: 1.5, hd: 0.6, rot: rotation }],
    [position[0], position[2], rotation],
  )

  const flowerColors = ['#f6a8b8', '#ffd98a', '#e9e4f2', '#ff9e7d', '#c9a8e8']

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      {/* counter */}
      <mesh geometry={geo.softBox(0.05)} material={mats.wood} position={[0, 0.5, 0]} scale={[3, 0.14, 1.1]} castShadow receiveShadow />
      <mesh geometry={geo.box()} material={mats.wood} position={[0, 0.22, 0]} scale={[2.8, 0.44, 0.9]} castShadow />

      {/* posts + awning stripes */}
      {[-1.4, 1.4].map((x) => (
        <mesh key={x} geometry={geo.cylinder(6)} material={mats.wood} position={[x, 1.1, -0.3]} scale={[0.08, 2.2, 0.08]} castShadow />
      ))}
      {Array.from({ length: 7 }, (_, i) => (
        <mesh
          key={i}
          geometry={geo.box()}
          material={i % 2 === 0 ? mats.a : mats.b}
          position={[-1.29 + i * 0.43, 2.05, 0.28]}
          rotation={[0.42, 0, 0]}
          scale={[0.43, 0.06, 1.5]}
          castShadow
        />
      ))}

      {/* goods */}
      {goods === 'bread' &&
        Array.from({ length: 6 }, (_, i) => (
          <mesh
            key={i}
            geometry={geo.capsule(7)}
            material={mats.bread}
            position={[-1.1 + i * 0.44, 0.63, (i % 2) * 0.24 - 0.12]}
            rotation={[0, i * 0.6, Math.PI / 2]}
            scale={[0.1, 0.13, 0.1]}
            castShadow
          />
        ))}
      {goods === 'flowers' &&
        flowerColors.map((c, i) => (
          <group key={c} position={[-1.1 + i * 0.55, 0.57, 0]}>
            <mesh geometry={geo.cylinder(7)} material={mats.wood} scale={[0.19, 0.3, 0.19]} position={[0, 0.15, 0]} castShadow />
            {Array.from({ length: 4 }, (_, j) => (
              <group key={j}>
                <mesh geometry={geo.cylinder(4)} material={mats.leaf} position={[(j - 1.5) * 0.06, 0.42, 0]} scale={[0.014, 0.32, 0.014]} />
                <mesh
                  geometry={geo.sphere(7)}
                  material={storybook({ color: c, roughness: 0.9, rim: 0.45 })}
                  position={[(j - 1.5) * 0.06, 0.58, 0]}
                  scale={[0.1, 0.07, 0.1]}
                />
              </group>
            ))}
          </group>
        ))}
      {goods === 'books' &&
        Array.from({ length: 8 }, (_, i) => (
          <mesh
            key={i}
            geometry={geo.box()}
            material={storybook({
              color: ['#8a5a4a', '#4a6a7a', '#6a5a8a', '#7a7a4a'][i % 4],
              roughness: 0.92,
              rim: 0.28,
            })}
            position={[-1.2 + i * 0.32, 0.64, i % 2 === 0 ? -0.1 : 0.15]}
            rotation={[0, i * 0.3, 0]}
            scale={[0.24, 0.14, 0.34]}
            castShadow
          />
        ))}
    </group>
  )
})


/* ────────────────────────────────────────────────────────────────────────────
 * Small clutter. Crates, barrels, planters, woodpiles, guardrails — the things
 * that make a place look lived in rather than laid out.
 * ──────────────────────────────────────────────────────────────────────────── */

/** A stack of crates and a barrel or two, leaning against something. */
export const Clutter = memo(function Clutter({
  position,
  rotation = 0,
  seed = 1,
  wood = '#7d5f42',
  wood2 = '#8f6f4e',
}: {
  position: [number, number, number]
  rotation?: number
  seed?: number
  wood?: string
  wood2?: string
}) {
  const mats = useMemo(
    () => ({
      a: storybook({ color: wood, roughness: 0.96, rim: 0.26, gradient: 0.28 }),
      b: storybook({ color: wood2, roughness: 0.96, rim: 0.3, gradient: 0.28 }),
      hoop: storybook({ color: '#4a4038', roughness: 0.7, metalness: 0.3, rim: 0.4 }),
    }),
    [wood, wood2],
  )
  const rand = useMemo(() => mulberry32(seed * 977), [seed])
  const pieces = useMemo(() => {
    const out: { kind: 'crate' | 'barrel'; x: number; y: number; z: number; s: number; r: number }[] = []
    const n = 2 + Math.floor(rand() * 3)
    let stackY = 0
    for (let i = 0; i < n; i++) {
      const kind = rand() > 0.55 ? 'barrel' : 'crate'
      const sc = 0.45 + rand() * 0.3
      if (kind === 'crate' && rand() > 0.5 && i > 0) {
        // stack it on the last one
        out.push({ kind, x: (rand() - 0.5) * 0.14, y: stackY + sc / 2, z: (rand() - 0.5) * 0.14, s: sc, r: rand() * 0.7 })
        stackY += sc
      } else {
        out.push({ kind, x: (rand() - 0.5) * 1.5, y: sc / 2, z: (rand() - 0.5) * 1.2, s: sc, r: rand() * Math.PI })
        stackY = sc
      }
    }
    return out
  }, [rand])

  useColliders(
    () => [{ kind: 'circle', x: position[0], z: position[2], r: 0.85 }],
    [position[0], position[2]],
  )

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      {pieces.map((p, i) =>
        p.kind === 'crate' ? (
          <mesh
            key={i}
            geometry={geo.softBox(0.04)}
            material={i % 2 ? mats.a : mats.b}
            position={[p.x, p.y, p.z]}
            rotation={[0, p.r, 0]}
            scale={[p.s, p.s, p.s]}
            castShadow
            receiveShadow
          />
        ) : (
          <group key={i} position={[p.x, p.y, p.z]} rotation={[0, p.r, 0]}>
            <mesh geometry={geo.cylinder(12)} material={mats.b} scale={[p.s * 0.82, p.s, p.s * 0.82]} castShadow receiveShadow />
            <mesh geometry={geo.cylinder(12)} material={mats.hoop} position={[0, p.s * 0.26, 0]} scale={[p.s * 0.86, p.s * 0.08, p.s * 0.86]} />
            <mesh geometry={geo.cylinder(12)} material={mats.hoop} position={[0, -p.s * 0.26, 0]} scale={[p.s * 0.86, p.s * 0.08, p.s * 0.86]} />
          </group>
        ),
      )}
    </group>
  )
})

/** A planter box with something growing out of it. */
export const Planter = memo(function Planter({
  position,
  rotation = 0,
  wood = '#6b5039',
  leaf = '#4a6b3c',
  bloom = '#e8a0a8',
}: {
  position: [number, number, number]
  rotation?: number
  wood?: string
  leaf?: string
  bloom?: string
}) {
  const mats = useMemo(
    () => ({
      box: storybook({ color: wood, roughness: 0.95, rim: 0.28 }),
      soil: storybook({ color: '#3a2c22', roughness: 1, rim: 0.1 }),
      leaf: storybook({ color: leaf, roughness: 0.97, rim: 0.32 }),
      bloom: storybook({ color: bloom, roughness: 0.9, rim: 0.44 }),
    }),
    [wood, leaf, bloom],
  )
  useColliders(
    () => [{ kind: 'box', x: position[0], z: position[2], hw: 0.62, hd: 0.34, rot: rotation }],
    [position[0], position[2], rotation],
  )
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={geo.softBox(0.04)} material={mats.box} position={[0, 0.24, 0]} scale={[1.2, 0.48, 0.62]} castShadow receiveShadow />
      <mesh geometry={geo.box()} material={mats.soil} position={[0, 0.47, 0]} scale={[1.06, 0.06, 0.5]} />
      {[-0.36, 0, 0.36].map((x, i) => (
        <group key={x} position={[x, 0.5, (i % 2 ? 0.08 : -0.08)]}>
          <mesh geometry={geo.blob()} material={mats.leaf} position={[0, 0.16, 0]} scale={[0.42, 0.3, 0.36]} castShadow />
          <mesh geometry={geo.sphere(8)} material={mats.bloom} position={[0.1, 0.3, 0.05]} scale={[0.11, 0.08, 0.11]} />
          <mesh geometry={geo.sphere(8)} material={mats.bloom} position={[-0.08, 0.27, -0.04]} scale={[0.09, 0.07, 0.09]} />
        </group>
      ))}
    </group>
  )
})

/** A stack of split logs against a wall. */
export const Woodpile = memo(function Woodpile({
  position,
  rotation = 0,
  color = '#6b5039',
  rows = 3,
  perRow = 5,
}: {
  position: [number, number, number]
  rotation?: number
  color?: string
  rows?: number
  perRow?: number
}) {
  const mat = useMemo(() => storybook({ color, roughness: 0.98, rim: 0.26, gradient: 0.3 }), [color])
  const end = useMemo(() => storybook({ color: '#c9a87c', roughness: 0.95, rim: 0.3 }), [])
  useColliders(
    () => [{ kind: 'box', x: position[0], z: position[2], hw: (perRow * 0.24) / 2 + 0.1, hd: 0.5, rot: rotation }],
    [position[0], position[2], rotation, perRow],
  )
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      {Array.from({ length: rows }, (_, r) =>
        Array.from({ length: perRow - (r % 2) }, (_, c) => {
          const x = (c - (perRow - 1 - (r % 2)) / 2) * 0.24 + (r % 2 ? 0.12 : 0)
          const y = 0.12 + r * 0.22
          return (
            <group key={`${r}-${c}`} position={[x, y, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <mesh geometry={geo.cylinder(8)} material={mat} scale={[0.21, 0.9, 0.21]} castShadow receiveShadow />
              <mesh geometry={geo.cylinder(8)} material={end} position={[0, 0.451, 0]} scale={[0.19, 0.02, 0.19]} />
            </group>
          )
        }),
      )}
    </group>
  )
})

/** Roadside guardrail — a run of posts with a rail across them. */
export const Guardrail = memo(function Guardrail({
  points,
  color = '#8a8d92',
  height = 0.72,
  spacing = 3.2,
}: {
  points: [number, number][]
  color?: string
  height?: number
  spacing?: number
}) {
  const mat = useMemo(
    () => storybook({ color, roughness: 0.6, metalness: 0.35, rim: 0.45 }),
    [color],
  )
  const postRef = useRef<THREE.InstancedMesh>(null)
  const railRef = useRef<THREE.InstancedMesh>(null)

  const { posts, rails } = useMemo(() => {
    const posts: { x: number; z: number; y: number }[] = []
    const rails: { x: number; z: number; y: number; len: number; rot: number }[] = []
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i]
      const [bx, bz] = points[i + 1]
      const len = Math.hypot(bx - ax, bz - az)
      const n = Math.max(1, Math.round(len / spacing))
      const rot = Math.atan2(bx - ax, bz - az)
      for (let j = 0; j < n; j++) {
        const t = j / n
        const x = ax + (bx - ax) * t
        const z = az + (bz - az) * t
        posts.push({ x, z, y: runtime.sampleHeight(x, z) })
      }
      const mx = (ax + bx) / 2
      const mz = (az + bz) / 2
      rails.push({ x: mx, z: mz, y: runtime.sampleHeight(mx, mz), len, rot })
    }
    const last = points[points.length - 1]
    posts.push({ x: last[0], z: last[1], y: runtime.sampleHeight(last[0], last[1]) })
    return { posts, rails }
  }, [points, spacing])

  useLayoutEffect(() => {
    const p = postRef.current
    const r = railRef.current
    if (!p || !r) return
    const d = new THREE.Object3D()
    posts.forEach((pt, i) => {
      d.position.set(pt.x, pt.y + height / 2, pt.z)
      d.rotation.set(0, 0, 0)
      d.scale.set(0.1, height, 0.1)
      d.updateMatrix()
      p.setMatrixAt(i, d.matrix)
    })
    p.instanceMatrix.needsUpdate = true
    rails.forEach((rl, i) => {
      d.position.set(rl.x, rl.y + height * 0.88, rl.z)
      d.rotation.set(0, rl.rot, 0)
      d.scale.set(0.07, 0.3, rl.len)
      d.updateMatrix()
      r.setMatrixAt(i, d.matrix)
    })
    r.instanceMatrix.needsUpdate = true
  }, [posts, rails, height])

  if (!posts.length) return null
  return (
    <group>
      <instancedMesh ref={postRef} args={[geo.box(), mat, posts.length]} castShadow frustumCulled={false} />
      <instancedMesh ref={railRef} args={[geo.softBox(0.05), mat, rails.length]} castShadow frustumCulled={false} />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Motifs — the cheetah and the peach, appearing as objects
 * ──────────────────────────────────────────────────────────────────────────── */

export const PeachObject = memo(function PeachObject({
  position,
  scale = 1,
  color = '#f6a488',
  emissive = false,
  float = false,
}: {
  position: [number, number, number]
  scale?: number
  color?: string
  emissive?: boolean
  float?: boolean
}) {
  const ref = useRef<THREE.Group>(null)
  const mats = useMemo(
    () => ({
      flesh: emissive
        ? glow(color, 0.95)
        : storybook({
            color,
            roughness: 0.85,
            rim: 0.5,
            rimColor: '#ffe0c8',
            gradient: 0.28,
            gradientColor: '#c9604a',
          }),
      leaf: storybook({ color: '#5d8544', roughness: 0.9, rim: 0.4 }),
      stem: storybook({ color: '#6b4a35', roughness: 0.95 }),
    }),
    [color, emissive],
  )

  useFrame((state) => {
    if (!float || !ref.current) return
    const t = state.clock.elapsedTime
    ref.current.position.y = position[1] + Math.sin(t * 0.9) * 0.09
    ref.current.rotation.y = t * 0.35
  })

  return (
    <group ref={ref} position={position} scale={scale}>
      {/* two lobes with a cleft, which is what makes it read as a peach */}
      <mesh geometry={geo.sphere(14)} material={mats.flesh} position={[-0.045, 0, 0]} scale={[0.3, 0.3, 0.3]} castShadow />
      <mesh geometry={geo.sphere(14)} material={mats.flesh} position={[0.045, 0, 0]} scale={[0.3, 0.3, 0.3]} castShadow />
      <mesh geometry={geo.cylinder(5)} material={mats.stem} position={[0, 0.17, 0]} scale={[0.018, 0.09, 0.018]} />
      <mesh geometry={geo.sphere(8)} material={mats.leaf} position={[0.09, 0.19, 0.02]} rotation={[0, 0, -0.5]} scale={[0.12, 0.025, 0.06]} />
    </group>
  )
})

export const CheetahFigure = memo(function CheetahFigure({
  position,
  rotation = 0,
  scale = 1,
  color = '#e8a13c',
  spots = '#4a3520',
  emissive = false,
  /** Trots gently in place, for the spirit version. */
  animate = false,
}: {
  position: [number, number, number]
  rotation?: number
  scale?: number
  color?: string
  spots?: string
  emissive?: boolean
  animate?: boolean
}) {
  const legs = useRef<THREE.Group[]>([])
  const body = useRef<THREE.Group>(null)
  const mats = useMemo(
    () => ({
      coat: emissive
        ? glow(color, 0.9)
        : storybook({ color, roughness: 0.9, rim: 0.45, rimColor: '#ffe6bc', gradient: 0.24 }),
      spot: emissive ? glow(color, 0.6) : storybook({ color: spots, roughness: 0.9, rim: 0.2 }),
    }),
    [color, spots, emissive],
  )

  useFrame((state) => {
    if (!animate) return
    const t = state.clock.elapsedTime
    legs.current.forEach((l, i) => {
      if (l) l.rotation.x = Math.sin(t * 6 + i * Math.PI * 0.5) * 0.5
    })
    if (body.current) body.current.position.y = Math.abs(Math.sin(t * 6)) * 0.035
  })

  const spotPositions: [number, number, number][] = [
    [0.1, 0.12, 0.1], [-0.14, 0.1, -0.06], [0.18, 0.06, -0.12],
    [-0.05, 0.14, 0.18], [0.02, 0.08, -0.2],
  ]

  return (
    <group position={position} rotation={[0, rotation, 0]} scale={scale}>
      <group ref={body}>
        {/* torso */}
        <mesh geometry={geo.capsule(9)} material={mats.coat} position={[0, 0.38, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.17, 0.32, 0.17]} castShadow />
        {/* haunch + shoulder */}
        <mesh geometry={geo.sphere(10)} material={mats.coat} position={[0, 0.4, -0.24]} scale={[0.2, 0.2, 0.2]} castShadow />
        <mesh geometry={geo.sphere(10)} material={mats.coat} position={[0, 0.39, 0.22]} scale={[0.18, 0.18, 0.18]} />
        {/* neck + head */}
        <mesh geometry={geo.capsule(8)} material={mats.coat} position={[0, 0.47, 0.36]} rotation={[1.15, 0, 0]} scale={[0.09, 0.12, 0.09]} />
        <mesh geometry={geo.sphere(12)} material={mats.coat} position={[0, 0.54, 0.47]} scale={[0.13, 0.12, 0.15]} castShadow />
        {/* muzzle */}
        <mesh geometry={geo.sphere(8)} material={mats.coat} position={[0, 0.5, 0.57]} scale={[0.07, 0.06, 0.08]} />
        {/* ears */}
        {[-0.06, 0.06].map((x) => (
          <mesh key={x} geometry={geo.sphere(6)} material={mats.coat} position={[x, 0.62, 0.44]} scale={[0.045, 0.05, 0.02]} />
        ))}
        {/* tail */}
        <mesh geometry={geo.capsule(6)} material={mats.coat} position={[0, 0.44, -0.44]} rotation={[-0.9, 0, 0]} scale={[0.035, 0.16, 0.035]} />
        {/* spots */}
        {!emissive &&
          spotPositions.map((p, i) => (
            <mesh key={i} geometry={geo.sphere(5)} material={mats.spot} position={[p[0], 0.36 + p[1], p[2]]} scale={0.035} />
          ))}
      </group>
      {/* legs */}
      {([[0.1, 0.2], [-0.1, 0.2], [0.1, -0.2], [-0.1, -0.2]] as [number, number][]).map((p, i) => (
        <group
          key={i}
          position={[p[0], 0.3, p[1]]}
          ref={(el) => {
            if (el) legs.current[i] = el
          }}
        >
          <mesh geometry={geo.capsule(5)} material={mats.coat} position={[0, -0.14, 0]} scale={[0.04, 0.11, 0.04]} castShadow />
        </group>
      ))}
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Bedroom furniture
 * ──────────────────────────────────────────────────────────────────────────── */

export const Bed = memo(function Bed({
  position,
  rotation = 0,
  frame = '#9c7550',
  sheet = '#f7ece0',
  blanket = '#f0a084',
}: {
  position: [number, number, number]
  rotation?: number
  frame?: string
  sheet?: string
  blanket?: string
}) {
  const mats = useMemo(
    () => ({
      frame: storybook({ color: frame, roughness: 0.92, rim: 0.28 }),
      sheet: storybook({ color: sheet, roughness: 1, rim: 0.32 }),
      blanket: storybook({ color: blanket, roughness: 1, rim: 0.34, gradient: 0.28 }),
      pillow: storybook({ color: '#fffaf2', roughness: 1, rim: 0.4 }),
    }),
    [frame, sheet, blanket],
  )
  useColliders(
    () => [{ kind: 'box', x: position[0], z: position[2], hw: 0.75, hd: 1.1, rot: rotation }],
    [position[0], position[2], rotation],
  )
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={geo.softBox(0.06)} material={mats.frame} position={[0, 0.22, 0]} scale={[1.5, 0.32, 2.2]} castShadow receiveShadow />
      <mesh geometry={geo.softBox(0.08)} material={mats.sheet} position={[0, 0.44, 0]} scale={[1.44, 0.18, 2.1]} castShadow />
      <mesh geometry={geo.softBox(0.1)} material={mats.blanket} position={[0, 0.5, -0.35]} scale={[1.46, 0.16, 1.3]} castShadow />
      <mesh geometry={geo.softBox(0.12)} material={mats.pillow} position={[0, 0.58, 0.82]} scale={[0.86, 0.22, 0.42]} castShadow />
      <mesh geometry={geo.softBox(0.05)} material={mats.frame} position={[0, 0.72, 1.14]} scale={[1.5, 0.9, 0.12]} castShadow />
    </group>
  )
})

export const Desk = memo(function Desk({
  position,
  rotation = 0,
  color = '#9c7550',
}: {
  position: [number, number, number]
  rotation?: number
  color?: string
}) {
  const mat = useMemo(() => storybook({ color, roughness: 0.92, rim: 0.28 }), [color])
  useColliders(
    () => [{ kind: 'box', x: position[0], z: position[2], hw: 0.7, hd: 0.35, rot: rotation }],
    [position[0], position[2], rotation],
  )
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={geo.softBox(0.04)} material={mat} position={[0, 0.76, 0]} scale={[1.4, 0.08, 0.66]} castShadow receiveShadow />
      {([[-0.62, -0.26], [0.62, -0.26], [-0.62, 0.26], [0.62, 0.26]] as [number, number][]).map((p, i) => (
        <mesh key={i} geometry={geo.box()} material={mat} position={[p[0], 0.38, p[1]]} scale={[0.08, 0.76, 0.08]} castShadow />
      ))}
    </group>
  )
})

/** A window with a curtain that moves in the draught. */
export const CurtainWindow = memo(function CurtainWindow({
  position,
  rotation = 0,
  width = 1.5,
  height = 1.7,
  curtain = '#f7ece0',
  glowColor = '#fff0d0',
}: {
  position: [number, number, number]
  rotation?: number
  width?: number
  height?: number
  curtain?: string
  glowColor?: string
}) {
  const left = useRef<THREE.Mesh>(null)
  const right = useRef<THREE.Mesh>(null)
  const mats = useMemo(
    () => ({
      frame: storybook({ color: '#e8dcc8', roughness: 0.9, rim: 0.3 }),
      curtain: storybook({ color: curtain, roughness: 1, rim: 0.42, transparent: true, opacity: 0.94 }),
      light: glow(glowColor, 0.9),
    }),
    [curtain, glowColor],
  )

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const w = windUniforms.uWind.value
    // The curtain breathes: a slow billow with a faster ripple on top.
    const s = (Math.sin(t * 0.7) * 0.6 + Math.sin(t * 1.9) * 0.4) * 0.1 * w
    if (left.current) {
      left.current.rotation.z = -0.05 + s
      left.current.position.z = 0.06 + Math.abs(s) * 0.5
    }
    if (right.current) {
      right.current.rotation.z = 0.05 - s * 0.8
      right.current.position.z = 0.06 + Math.abs(s) * 0.4
    }
  })

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      {/* the bright outside */}
      <mesh geometry={geo.plane()} material={mats.light} position={[0, 0, -0.04]} scale={[width, height, 1]} />
      {/* frame */}
      <mesh geometry={geo.box()} material={mats.frame} position={[0, height / 2 + 0.05, 0]} scale={[width + 0.2, 0.1, 0.14]} />
      <mesh geometry={geo.box()} material={mats.frame} position={[0, -height / 2 - 0.05, 0]} scale={[width + 0.2, 0.1, 0.16]} />
      {[-1, 1].map((s) => (
        <mesh key={s} geometry={geo.box()} material={mats.frame} position={[(s * (width + 0.1)) / 2, 0, 0]} scale={[0.1, height + 0.2, 0.14]} />
      ))}
      <mesh geometry={geo.box()} material={mats.frame} position={[0, 0, 0]} scale={[0.06, height, 0.1]} />
      {/* curtains, hinged at the top corners */}
      <mesh
        ref={left}
        geometry={geo.plane()}
        material={mats.curtain}
        position={[-width * 0.3, -height * 0.06, 0.06]}
        scale={[width * 0.52, height * 1.05, 1]}
      />
      <mesh
        ref={right}
        geometry={geo.plane()}
        material={mats.curtain}
        position={[width * 0.3, -height * 0.06, 0.06]}
        scale={[width * 0.52, height * 1.05, 1]}
      />
    </group>
  )
})

export const PictureFrame = memo(function PictureFrame({
  position,
  rotation = 0,
  scale = 1,
  image = null,
  tint = '#c9a88a',
}: {
  position: [number, number, number]
  rotation?: number
  scale?: number
  image?: string | null
  tint?: string
}) {
  const mats = useMemo(
    () => ({
      wood: storybook({ color: '#8a6547', roughness: 0.9, rim: 0.3 }),
      plate: storybook({ color: tint, roughness: 0.95, rim: 0.22 }),
    }),
    [tint],
  )
  const texture = useMemo(() => {
    if (!image) return null
    const loader = new THREE.TextureLoader()
    // Failure is silent: the plate simply stays blank.
    return loader.load(image, undefined, undefined, () => {})
  }, [image])

  const photoMat = useMemo(() => {
    if (!texture) return null
    return new THREE.MeshBasicMaterial({ map: texture, toneMapped: true })
  }, [texture])

  useLayoutEffect(() => () => photoMat?.dispose(), [photoMat])

  return (
    <group position={position} rotation={[0, rotation, 0]} scale={scale}>
      <mesh geometry={geo.box()} material={mats.wood} scale={[0.52, 0.42, 0.04]} castShadow />
      <mesh
        geometry={geo.plane()}
        material={photoMat ?? mats.plate}
        position={[0, 0, 0.025]}
        scale={[0.42, 0.32, 1]}
      />
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Mountain & road furniture
 * ──────────────────────────────────────────────────────────────────────────── */

export const StoneMarker = memo(function StoneMarker({
  position,
  scale = 1,
  color = '#a8a294',
}: {
  position: [number, number, number]
  scale?: number
  color?: string
}) {
  const mat = useMemo(
    () => storybook({ color, roughness: 0.98, rim: 0.26, flatShading: true }),
    [color],
  )
  useColliders(
    () => [{ kind: 'circle', x: position[0], z: position[2], r: 0.4 * scale }],
    [position[0], position[2], scale],
  )
  return (
    <group position={position} scale={scale}>
      {[0.62, 0.46, 0.34, 0.24].map((s, i) => (
        <mesh
          key={i}
          geometry={geo.blob()}
          material={mat}
          position={[Math.sin(i * 2.1) * 0.05, 0.16 + i * 0.28, Math.cos(i * 1.7) * 0.05]}
          rotation={[0, i * 0.9, 0]}
          scale={[s, s * 0.62, s * 0.85]}
          castShadow
          receiveShadow
        />
      ))}
    </group>
  )
})

export const WindChimes = memo(function WindChimes({
  position,
  color = '#c8b48a',
}: {
  position: [number, number, number]
  color?: string
}) {
  const group = useRef<THREE.Group>(null)
  const mats = useMemo(
    () => ({
      wood: storybook({ color: '#6b5039', roughness: 0.94 }),
      metal: storybook({ color, roughness: 0.4, metalness: 0.55, rim: 0.6 }),
    }),
    [color],
  )
  useFrame((state) => {
    if (!group.current) return
    const t = state.clock.elapsedTime
    const w = windUniforms.uWind.value
    group.current.rotation.z = Math.sin(t * 1.6) * 0.13 * w
    group.current.rotation.x = Math.cos(t * 1.1) * 0.09 * w
  })
  useColliders(() => [{ kind: 'circle', x: position[0], z: position[2], r: 0.2 }], [position[0], position[2]])
  return (
    <group position={position}>
      <mesh geometry={geo.cylinder(6)} material={mats.wood} position={[0, 1.3, 0]} scale={[0.07, 2.6, 0.07]} castShadow />
      <mesh geometry={geo.box()} material={mats.wood} position={[0, 2.6, 0.2]} scale={[0.06, 0.06, 0.44]} />
      <group ref={group} position={[0, 2.55, 0.4]}>
        {[-0.12, -0.04, 0.04, 0.12].map((x, i) => (
          <mesh
            key={x}
            geometry={geo.cylinder(6)}
            material={mats.metal}
            position={[x, -0.22 - i * 0.03, 0]}
            scale={[0.022, 0.4 - i * 0.05, 0.022]}
            castShadow
          />
        ))}
      </group>
    </group>
  )
})

const STREET_CONE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vWorld = world.xyz;
    vNormalW = normalize( mat3( modelMatrix ) * normal );
    vViewDir = normalize( cameraPosition - world.xyz );
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const STREET_CONE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vWorld;
  void main() {
    // Cylindrical Fresnel fade: dense along the axis, invisible at grazing edges.
    float ndotv = abs( dot( normalize( vNormalW ), normalize( vViewDir ) ) );
    float edge = pow( clamp( ndotv, 0.0, 1.0 ), 1.75 );
    // Brightest just under the fixture lens (vUv.y = 1), dissolving before ground.
    float vertical = pow( clamp( vUv.y, 0.0, 1.0 ), 1.35 )
      * smoothstep( 0.0, 0.24, vUv.y )
      * ( 1.0 - smoothstep( 0.93, 1.0, vUv.y ) );
    float mist = 0.87 + 0.13 * sin( vWorld.y * 2.0 - uTime * 0.52 + vWorld.x * 0.4 + vWorld.z * 0.4 );
    float alpha = edge * vertical * mist * uOpacity;
    if ( alpha <= 0.002 ) discard;
    vec3 col = mix( uColor, vec3( 1.0, 0.96, 0.88 ), vertical * 0.24 );
    gl_FragColor = vec4( col, alpha );
  }
`

let _streetConeGeo: THREE.CylinderGeometry | null = null
function streetConeGeometry() {
  if (!_streetConeGeo) {
    _streetConeGeo = new THREE.CylinderGeometry(0.24, 2.35, 1, 16, 1, true)
  }
  return _streetConeGeo
}

export const Streetlight = memo(function Streetlight({
  position,
  color = '#ffb15e',
  height = 7,
  on = true,
  realLight = false,
  intensity = 34,
  flicker = true,
}: {
  position: [number, number, number]
  color?: string
  height?: number
  on?: boolean
  realLight?: boolean
  intensity?: number
  /** Defaults to the original sodium-lamp stutter. False keeps output stable. */
  flicker?: boolean
}) {
  const mats = useMemo(
    () => ({
      pole: storybook({ color: '#4a4d52', roughness: 0.62, metalness: 0.34, rim: 0.38, rimColor: '#dbe5f5' }),
      diffuserRim: storybook({
        color: on ? color : '#5a6069',
        roughness: 0.16,
        metalness: 0.1,
        rim: on ? 0.92 : 0.38,
        rimColor: '#fff4dc',
        transparent: true,
        opacity: on ? 0.38 : 0.25,
        depthWrite: false,
      }),
    }),
    [color, on],
  )
  const lampMat = useMemo(() => {
    const m = glow(color, on ? 1 : 0.12).clone()
    m.transparent = true
    return m
  }, [color, on])
  const coneMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: STREET_CONE_VERT,
        fragmentShader: STREET_CONE_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color(color) },
          uOpacity: { value: 0.145 },
          uTime: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [color],
  )
  useLayoutEffect(
    () => () => {
      lampMat.dispose()
      coneMat.dispose()
    },
    [lampMat, coneMat],
  )

  const lampRef = useRef<THREE.PointLight>(null)
  const lampMesh = useRef<THREE.Mesh>(null)
  const flickerState = useRef({ next: 3 + Math.abs(position[0]) % 7, active: 0, level: 1 })

  useFrame((state, dt) => {
    if (!on) return
    const t = state.clock.elapsedTime
    const f = flickerState.current

    // Old sodium lamps buzz continuously and, every so often, stutter.
    if (flicker) {
      if (f.active > 0) {
        f.active -= dt
        // A stutter is a few fast dips, not a strobe.
        const k = Math.sin(t * 47 + position[0]) * Math.sin(t * 19.3)
        f.level = k > 0.1 ? 0.18 + Math.random() * 0.25 : 1
        if (f.active <= 0) f.level = 1
      } else {
        f.next -= dt
        if (f.next <= 0) {
          f.next = 6 + Math.random() * 16
          f.active = 0.18 + Math.random() * 0.5
        }
        f.level = 1
      }
    } else {
      f.active = 0
      f.level = 1
    }

    const buzz = flicker ? 0.94 + Math.sin(t * 7.3 + position[0]) * 0.06 : 1
    const level = f.level * buzz
    if (lampRef.current) lampRef.current.intensity = intensity * level
    if (lampMesh.current) {
      lampMat.opacity = 0.35 + 0.65 * level
    }
    coneMat.uniforms.uTime.value = t
    coneMat.uniforms.uOpacity.value = 0.145 * level
  })
  useColliders(() => [{ kind: 'circle', x: position[0], z: position[2], r: 0.22 }], [position[0], position[2]])
  const coneHeight = Math.max(2.2, height - 0.55)
  return (
    <group position={position}>
      <mesh geometry={geo.cylinder(8)} material={mats.pole} position={[0, height / 2, 0]} scale={[0.16, height, 0.16]} castShadow />
      <mesh geometry={geo.cylinder(8)} material={mats.pole} position={[0.5, height - 0.1, 0]} rotation={[0, 0, Math.PI / 2]} scale={[0.1, 1.1, 0.1]} castShadow />
      <mesh geometry={geo.softBox(0.1)} material={mats.pole} position={[1.0, height - 0.22, 0]} scale={[0.72, 0.2, 0.4]} castShadow />
      <mesh ref={lampMesh} geometry={geo.softBox(0.06)} material={lampMat} position={[1.0, height - 0.34, 0]} scale={[0.6, 0.1, 0.32]} />
      <mesh geometry={geo.softBox(0.08)} material={mats.diffuserRim} position={[1.0, height - 0.36, 0]} scale={[0.66, 0.12, 0.38]} />
      {on ? (
        <>
          <mesh
            geometry={streetConeGeometry()}
            material={coneMat}
            position={[1.0, height - 0.36 - coneHeight / 2, 0]}
            scale={[1, coneHeight, 1]}
            renderOrder={10}
          />
          <Glint position={[1.0, height - 0.36, 0]} color={color} size={flicker ? 4.4 : 3.0} />
        </>
      ) : null}
      {realLight && on ? (
        <pointLight ref={lampRef} color={color} intensity={intensity} distance={26} decay={2} position={[1.0, height - 0.4, 0]} />
      ) : null}
    </group>
  )
})

export const ShoppingCart = memo(function ShoppingCart({
  position,
  rotation = 0,
  dynamic = false,
  dynamicRef,
}: {
  position: [number, number, number]
  rotation?: number
  /** Set true when driven by RigidPropWorld so it does not register a freezing static collider. */
  dynamic?: boolean
  dynamicRef?: (node: THREE.Group | null) => void
}) {
  const localRef = useRef<THREE.Group>(null)
  const windSeed = Math.abs(position[0] * 0.71 + position[2] * 0.43 + rotation * 2.9)
  const windPhase = windSeed % (Math.PI * 2)
  const windRate = 0.68 + (windSeed % 0.27)
  const windAmplitude = 0.008 + (windSeed % 0.006)
  const mats = useMemo(
    () => ({
      chrome: storybook({
        color: '#b2bac4',
        roughness: 0.28,
        metalness: 0.74,
        rim: 0.62,
        rimColor: '#dce8f6',
      }),
      wire: storybook({
        color: '#7f8996',
        roughness: 0.36,
        metalness: 0.62,
        rim: 0.44,
        transparent: true,
        opacity: 0.62,
      }),
      handle: storybook({ color: '#c82032', roughness: 0.42, metalness: 0.08, rim: 0.35 }),
      wheel: storybook({ color: '#1a1d22', roughness: 0.85, rim: 0.14 }),
    }),
    [],
  )
  useFrame((state) => {
    // Static carts gently shiver in storm gusts; dynamic carts are driven by RigidPropWorld.
    if (!dynamic && localRef.current) {
      localRef.current.rotation.z =
        Math.sin(state.clock.elapsedTime * windRate + windPhase) * windAmplitude
    }
  })
  useColliders(
    () => (dynamic ? [] : [{ kind: 'circle', x: position[0], z: position[2], r: 0.45 }]),
    [position[0], position[2], dynamic],
  )
  return (
    <group
      ref={(node) => {
        localRef.current = node
        dynamicRef?.(node)
      }}
      position={position}
      rotation={[0, rotation, 0]}
    >
      {/* Tubular lower A-frame rails & rear base crossbar */}
      {[-0.25, 0.25].map((x) => (
        <mesh key={`rail-${x}`} geometry={geo.box()} material={mats.chrome} position={[x, 0.16, 0]} scale={[0.032, 0.032, 0.82]} castShadow />
      ))}
      <mesh geometry={geo.box()} material={mats.chrome} position={[0, 0.16, -0.39]} scale={[0.52, 0.032, 0.032]} />
      <mesh geometry={geo.box()} material={mats.chrome} position={[0, 0.16, 0.39]} scale={[0.42, 0.03, 0.03]} />
      {/* Angled rear push-frame uprights supporting basket & handle */}
      {[-0.26, 0.26].map((x) => (
        <mesh key={`upright-${x}`} geometry={geo.box()} material={mats.chrome} position={[x, 0.54, -0.4]} rotation={[-0.2, 0, 0]} scale={[0.032, 0.82, 0.032]} castShadow />
      ))}
      {/* Open-wire upper basket frame & vertical wire ribs */}
      <mesh geometry={geo.box()} material={mats.wire} position={[0, 0.68, 0.02]} scale={[0.58, 0.36, 0.78]} castShadow />
      <mesh geometry={geo.box()} material={mats.chrome} position={[0, 0.86, 0.04]} scale={[0.62, 0.035, 0.82]} />
      <mesh geometry={geo.box()} material={mats.chrome} position={[0, 0.49, 0.02]} scale={[0.56, 0.03, 0.76]} />
      {[-0.3, -0.1, 0.1, 0.3].map((z) => (
        <group key={`rib-${z}`}>
          <mesh geometry={geo.box()} material={mats.chrome} position={[-0.295, 0.68, z]} scale={[0.018, 0.36, 0.018]} />
          <mesh geometry={geo.box()} material={mats.chrome} position={[0.295, 0.68, z]} scale={[0.018, 0.36, 0.018]} />
        </group>
      ))}
      {/* Signature JEWEL red push handle & child seat gate */}
      <mesh geometry={geo.cylinder(8)} material={mats.handle} position={[0, 0.94, -0.48]} rotation={[0, 0, Math.PI / 2]} scale={[0.026, 0.62, 0.026]} castShadow />
      <mesh geometry={geo.box()} material={mats.handle} position={[0, 0.76, -0.28]} scale={[0.52, 0.026, 0.22]} />
      {/* 4 caster forks & rubber wheels */}
      {([[-0.25, 0.36], [0.25, 0.36], [-0.26, -0.36], [0.26, -0.36]] as [number, number][]).map((p, i) => (
        <group key={i} position={[p[0], 0.075, p[1]]}>
          <mesh geometry={geo.box()} material={mats.chrome} position={[0, 0.05, 0]} scale={[0.04, 0.08, 0.04]} />
          <mesh geometry={geo.cylinder(10)} material={mats.wheel} rotation={[0, 0, Math.PI / 2]} scale={[0.14, 0.046, 0.14]} />
        </group>
      ))}
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * The car (2030 sculpt, 3-DOF suspension spring, mirror pendulum, rain glass)
 * ──────────────────────────────────────────────────────────────────────────── */

const STORM_GLASS_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vWorld = world.xyz;
    vNormalW = normalize( mat3( modelMatrix ) * normal );
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const STORM_GLASS_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uThunder;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormalW;

  float rgHash( vec2 p ) {
    return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
  }

  void main() {
    if ( uIntensity <= 0.01 ) discard;
    vec3 viewDir = normalize( cameraPosition - vWorld );
    vec3 n = normalize( vNormalW );
    float fres = pow( 1.0 - abs( dot( n, viewDir ) ), 2.2 );

    // World-anchored raindrop grid sliding down steep windshield & side glass
    vec2 gUv = vec2( vWorld.x * 8.5 + vWorld.z * 6.0, vWorld.y * 10.5 );
    float colId = floor( gUv.x * 3.8 );
    float speed = 0.75 + rgHash( vec2( colId, 3.1 ) ) * 0.85;
    float tShift = uTime * speed + rgHash( vec2( colId, 9.7 ) ) * 12.0;

    vec2 cellUv = vec2( gUv.x * 3.8, gUv.y * 1.45 + tShift );
    vec2 cell = floor( cellUv );
    vec2 f = fract( cellUv ) - 0.5;
    float h = rgHash( cell );
    vec2 jitter = ( vec2( rgHash( cell + 1.3 ), rgHash( cell + 7.1 ) ) - 0.5 ) * 0.44;
    float drop = step( 0.42, h ) * smoothstep( 0.24, 0.04, length( ( f - jitter ) * vec2( 1.25, 0.72 ) ) );

    // Fine trail behind moving streaks
    float streakMask = step( 0.56, h ) * smoothstep( 0.14, 0.0, abs( f.x - jitter.x ) ) * smoothstep( -0.45, 0.35, f.y - jitter.y ) * step( f.y, jitter.y + 0.08 );

    // Keep the driver-to-Peach sightline subtle so faces & road callback stay crisp
    float edgeMask = clamp( 0.28 + fres * 0.95, 0.0, 1.0 );
    float bead = clamp( drop * 0.85 + streakMask * 0.42, 0.0, 1.0 ) * edgeMask * uIntensity;
    if ( bead <= 0.008 ) discard;

    vec3 sodiumAndJewel = mix( vec3( 0.96, 0.78, 0.54 ), vec3( 0.92, 0.32, 0.38 ), smoothstep( -1.0, 1.0, sin( vWorld.z * 2.5 ) ) * 0.35 );
    vec3 skyFlash = vec3( 0.78, 0.88, 1.0 ) * ( 0.38 + uThunder * 1.4 );
    vec3 col = mix( sodiumAndJewel, skyFlash, 0.42 + uThunder * 0.4 );
    gl_FragColor = vec4( col, clamp( bead * 0.44, 0.0, 0.46 ) );
  }
`

interface BodyStation {
  z: number
  pts: [number, number, number][]
}

/**
 * Lofts a closed symmetrical automotive body cross-section across longitudinal
 * `z` stations (`z` ascending), keeping end caps split from flank normals.
 */
function buildLoftedBody(stations: BodyStation[]): THREE.BufferGeometry {
  const m = stations[0].pts.length
  const n = stations.length
  const pos: number[] = []
  const idx: number[] = []

  for (let j = 0; j < n; j++) {
    const { pts } = stations[j]
    for (let i = 0; i < m; i++) {
      pos.push(pts[i][0], pts[i][1], pts[i][2])
    }
  }
  for (let j = 0; j < n - 1; j++) {
    const row0 = j * m
    const row1 = (j + 1) * m
    for (let i = 0; i < m; i++) {
      const iNext = (i + 1) % m
      const a = row0 + i
      const b = row0 + iNext
      const c = row1 + iNext
      const d = row1 + i
      idx.push(a, d, c, a, c, b)
    }
  }

  // Separate end-cap vertices so flat front/rear faces do not bend flank normals.
  const addCap = (station: BodyStation, front: boolean) => {
    const base = pos.length / 3
    let cx = 0
    let cy = 0
    let cz = 0
    for (const [px, py, pz] of station.pts) {
      cx += px
      cy += py
      cz += pz
    }
    cx /= m
    cy /= m
    cz /= m
    pos.push(cx, cy, cz)
    for (const [px, py, pz] of station.pts) {
      pos.push(px, py, pz)
    }
    for (let i = 0; i < m; i++) {
      const iNext = (i + 1) % m
      if (front) {
        idx.push(base, base + 1 + iNext, base + 1 + i)
      } else {
        idx.push(base, base + 1 + i, base + 1 + iNext)
      }
    }
  }

  addCap(stations[0], false)
  addCap(stations[n - 1], true)

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** Smoothly builds a symmetrical cross-section loop with optional plan-view corner sweep. */
function makeSymCrossSection(
  rightHalf: [number, number][],
  zBase: number,
  cornerSweep = 0,
): [number, number, number][] {
  const zAt = (x: number) => zBase + cornerSweep * Math.pow(Math.abs(x) / 0.86, 2)
  const pts: [number, number, number][] = []
  for (const [x, y] of rightHalf) pts.push([x, y, zAt(x)])
  for (let i = rightHalf.length - 2; i >= 1; i--) {
    const mx = -rightHalf[i][0]
    pts.push([mx, rightHalf[i][1], zAt(mx)])
  }
  return pts
}

/** Circular wheel-arch ceiling height at longitudinal offset `dz` from axle. */
function wheelArchY(z: number, axleZ: number, archRadius = 0.39, centerY = 0.335): number {
  const dz = Math.abs(z - axleZ)
  if (dz >= archRadius) return 0
  return centerY + Math.sqrt(Math.max(0, archRadius * archRadius - dz * dz))
}

/** Evaluates sculpted 2019 Corolla sedan cross-section dimensions at longitudinal `z`. */
function evalCorollaSection(z: number, width: number, frontAxleZ: number, rearAxleZ: number) {
  const hw = width * 0.5
  const s = THREE.MathUtils.smoothstep
  const frontTaper = 1 - 0.12 * s(z, 1.8, 2.31)
  const rearTaper = 1 - 0.1 * s(-z, 1.8, 2.31)
  const wScale = Math.min(frontTaper, rearTaper)

  // Realistic curved plan-view wrap at front bumper & rear bumper corners.
  const cornerSweep =
    z > 1.82
      ? -0.13 * s(z, 1.82, 2.31)
      : z < -1.82
        ? 0.1 * s(-z, 1.82, 2.31)
        : 0

  const fArch = wheelArchY(z, frontAxleZ, 0.395, 0.335)
  const rArch = wheelArchY(z, rearAxleZ, 0.395, 0.335)
  const archCeiling = Math.max(fArch, rArch)
  const archRimFlare =
    0.028 * Math.exp(-Math.pow((z - frontAxleZ) / 0.34, 2)) +
    0.026 * Math.exp(-Math.pow((z - rearAxleZ) / 0.34, 2))

  let topY = 1.03
  let creaseBump = 0
  if (z >= 0.84) {
    const u = s(z, 0.84, 2.31)
    topY = 1.035 - 0.08 * Math.pow(u, 1.25) - 0.175 * Math.pow(u, 3.2)
    creaseBump = 0.017 * Math.sin(Math.min(1, u * 1.15) * Math.PI)
  } else if (z <= -1.36) {
    const u = s(-z, 1.36, 2.31)
    const lip = 0.022 * Math.exp(-Math.pow((z + 2.22) / 0.09, 2))
    topY = 1.035 - 0.025 * u + lip - 0.06 * Math.pow(u, 5.0)
  }

  // Smooth rising side beltline crease from front fender (y=0.88) into rear quarter (y=1.00).
  const beltT = THREE.MathUtils.clamp((0.9 - z) / 3.1, 0, 1)
  const beltYBase = 0.88 + 0.115 * beltT
  const beltY = Math.min(topY - 0.018, Math.max(beltYBase, archCeiling + 0.11))

  const shoulderY = Math.max(beltY + 0.04, topY - 0.025)
  const lowerYBase =
    z > 1.75
      ? 0.25 + 0.11 * s(z, 1.75, 2.31)
      : z < -1.78
        ? 0.25 + 0.12 * s(-z, 1.78, 2.31)
        : 0.24
  const lowerSideY = Math.max(lowerYBase, archCeiling)
  const midY = Math.max((beltY + lowerSideY) * 0.54, lowerSideY + 0.05)

  const sideX = hw * wScale + archRimFlare
  // Realistic sedan tumblehome so front & rear doors shade identically with the fenders.
  const shoulderX = sideX * 0.895
  const beltX = sideX * 0.945
  const creaseX = 0.44 * wScale
  const bottomY = Math.max(0.22, lowerYBase)

  const inArch = archCeiling > 0.34
  const lowerX = inArch ? hw * 0.72 : sideX * 0.93
  const underX = inArch ? hw * 0.64 : sideX * 0.8

  return {
    z,
    wScale,
    cornerSweep,
    topY,
    creaseBump,
    creaseX,
    shoulderX,
    shoulderY,
    beltX,
    beltY,
    sideX,
    midY,
    lowerX,
    lowerSideY,
    underX,
    bottomY,
    inArch,
  }
}

/** Evaluates sculpted 2019 Corolla sedan body station for any longitudinal `z`. */
function sampleCorollaStation(z: number, width: number, frontAxleZ: number, rearAxleZ: number): BodyStation {
  const sec = evalCorollaSection(z, width, frontAxleZ, rearAxleZ)
  const rightHalf: [number, number][] = [
    [0, sec.topY],
    [0.24 * sec.wScale, sec.topY - 0.008],
    [sec.creaseX, sec.topY - 0.012 + sec.creaseBump],
    [sec.shoulderX, sec.shoulderY],
    [sec.beltX, sec.beltY],
    [sec.sideX, sec.midY],
    [sec.lowerX, sec.lowerSideY],
    [sec.underX, sec.inArch ? sec.lowerSideY : sec.bottomY],
    [0, sec.bottomY - 0.01],
  ]

  return { z, pts: makeSymCrossSection(rightHalf, z, sec.cornerSweep) }
}

/** Builds a curved window glass shell spanning two lateral profile rails. */
function buildCurvedGlass(
  z0: number,
  y0: number,
  w0: number,
  z1: number,
  y1: number,
  w1: number,
  crownZ = 0.03,
  segU = 10,
  segV = 6,
): THREE.BufferGeometry {
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  for (let j = 0; j <= segV; j++) {
    const v = j / segV
    const zBase = THREE.MathUtils.lerp(z0, z1, v)
    const yBase = THREE.MathUtils.lerp(y0, y1, v)
    const halfW = THREE.MathUtils.lerp(w0, w1, v)
    for (let i = 0; i <= segU; i++) {
      const uNorm = i / segU
      const u = uNorm * 2 - 1
      const arch = 1 - u * u
      pos.push(u * halfW, yBase + arch * 0.02, zBase + arch * crownZ * Math.sin(v * Math.PI))
      uv.push(uNorm, v)
    }
  }
  const stride = segU + 1
  for (let j = 0; j < segV; j++) {
    for (let i = 0; i < segU; i++) {
      const a = j * stride + i
      const b = a + 1
      const c = a + stride + 1
      const d = a + stride
      idx.push(a, d, c, a, c, b)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** Builds all sculpted exterior & glass geometries for the 2019 Toyota Corolla sedan. */
function buildCorollaGeometries(width: number, len: number) {
  const halfLen = len * 0.5
  const frontAxleZ = 1.42
  const rearAxleZ = -1.28

  const frontZs = [0.84, 0.96, 1.08, 1.18, 1.28, 1.36, 1.42, 1.48, 1.56, 1.66, 1.78, 1.92, 2.06, 2.18, 2.26, halfLen]
  const frontBody = buildLoftedBody(frontZs.map((z) => sampleCorollaStation(z, width, frontAxleZ, rearAxleZ)))

  const rearZs = [-halfLen, -2.24, -2.14, -2.0, -1.84, -1.68, -1.56, -1.44, -1.36, -1.28, -1.2, -1.1, -0.98, -0.86, -0.54, -0.18]
  const rearBody = buildLoftedBody(rearZs.map((z) => sampleCorollaStation(z, width, frontAxleZ, rearAxleZ)))

  const buildDoorSkin = (side: -1 | 1) => {
    const hingeX = side * (width * 0.5 - 0.04)
    const hingeY = 0.75
    const hingeZ = 0.84
    const zSamples = [0, -0.25, -0.52, -0.78, -1.02]
    const pos: number[] = []
    const idx: number[] = []
    for (let j = 0; j < zSamples.length; j++) {
      const lz = zSamples[j]
      const sec = evalCorollaSection(hingeZ + lz, width, frontAxleZ, rearAxleZ)
      const sx = side * sec.shoulderX - hingeX
      const bx = side * sec.beltX - hingeX
      const mx = side * sec.sideX - hingeX
      const lx = side * sec.lowerX - hingeX
      const ix = Math.min(sx * side, lx * side) * side - side * 0.055
      const ring: [number, number][] =
        side > 0
          ? [
              [sx, sec.shoulderY - hingeY],
              [bx, sec.beltY - hingeY],
              [mx, sec.midY - hingeY],
              [lx, sec.lowerSideY - hingeY],
              [ix, sec.lowerSideY - hingeY],
              [ix, sec.shoulderY - hingeY],
            ]
          : [
              [sx, sec.shoulderY - hingeY],
              [ix, sec.shoulderY - hingeY],
              [ix, sec.lowerSideY - hingeY],
              [lx, sec.lowerSideY - hingeY],
              [mx, sec.midY - hingeY],
              [bx, sec.beltY - hingeY],
            ]
      for (const [rx, ry] of ring) pos.push(rx, ry, lz)
    }
    const m = 6
    for (let j = 0; j < zSamples.length - 1; j++) {
      const r0 = j * m
      const r1 = (j + 1) * m
      for (let i = 0; i < m; i++) {
        const iN = (i + 1) % m
        idx.push(r0 + i, r0 + iN, r1 + iN, r0 + i, r1 + iN, r1 + i)
      }
    }
    for (const [startRow, sign] of [
      [0, true],
      [(zSamples.length - 1) * m, false],
    ] as const) {
      const base = pos.length / 3
      let cx = 0
      let cy = 0
      const z = pos[startRow * 3 + 2]
      for (let i = 0; i < m; i++) {
        cx += pos[(startRow + i) * 3]
        cy += pos[(startRow + i) * 3 + 1]
      }
      pos.push(cx / m, cy / m, z)
      for (let i = 0; i < m; i++) {
        pos.push(pos[(startRow + i) * 3], pos[(startRow + i) * 3 + 1], z)
      }
      for (let i = 0; i < m; i++) {
        const iN = (i + 1) % m
        if (sign) idx.push(base, base + 1 + iN, base + 1 + i)
        else idx.push(base, base + 1 + i, base + 1 + iN)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    return g
  }

  // Trapezoidal front door window glass & matching sash frame conforming to A-pillar rake.
  const buildDoorWindow = (side: -1 | 1) => {
    const g = new THREE.BufferGeometry()
    const verts = new Float32Array([
      side * -0.075, 0.23, -0.04,
      side * -0.065, 0.26, -1.01,
      side * -0.28, 0.92, -1.01,
      side * -0.28, 0.91, -0.50,
    ])
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3))
    g.setIndex(side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2])
    g.computeVertexNormals()
    return g
  }

  const buildDoorSash = (side: -1 | 1) => {
    const sashCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * -0.075, 0.23, -0.03),
      new THREE.Vector3(side * -0.28, 0.91, -0.50),
      new THREE.Vector3(side * -0.28, 0.92, -1.01),
      new THREE.Vector3(side * -0.065, 0.26, -1.01),
    ])
    return new THREE.TubeGeometry(sashCurve, 22, 0.022, 6, false)
  }

  const roofStations: BodyStation[] = [
    [-0.94, 0.56, 1.69, 1.72],
    [-0.64, 0.57, 1.7, 1.745],
    [-0.24, 0.58, 1.705, 1.755],
    [0.12, 0.57, 1.705, 1.748],
    [0.36, 0.56, 1.7, 1.728],
  ].map(([z, rw, edgeY, crownY]) => ({
    z,
    pts: makeSymCrossSection(
      [
        [0, crownY],
        [rw * 0.52, THREE.MathUtils.lerp(crownY, edgeY, 0.35)],
        [rw, edgeY],
        [rw * 0.96, edgeY - 0.036],
        [0, crownY - 0.038],
      ],
      z,
    ),
  }))
  const roofPanel = buildLoftedBody(roofStations)

  const pillarParts: THREE.BufferGeometry[] = []
  for (const s of [-1, 1]) {
    const railCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.785, 1.01, 0.87),
      new THREE.Vector3(s * 0.72, 1.27, 0.72),
      new THREE.Vector3(s * 0.64, 1.51, 0.54),
      new THREE.Vector3(s * 0.56, 1.705, 0.34),
      new THREE.Vector3(s * 0.57, 1.712, -0.18),
      new THREE.Vector3(s * 0.56, 1.695, -0.9),
      new THREE.Vector3(s * 0.67, 1.47, -1.16),
      new THREE.Vector3(s * 0.75, 1.25, -1.32),
      new THREE.Vector3(s * 0.79, 1.03, -1.46),
    ])
    const tube = new THREE.TubeGeometry(railCurve, 34, 0.042, 8, false)
    pillarParts.push(tube.index ? tube.toNonIndexed() : tube)
  }
  const pillars = mergeGeometries(pillarParts, false)
  for (const p of pillarParts) p.dispose()

  // Sculpted tapered C-pillar sails smoothly linking roof arch -> quarter beltline -> trunk deck.
  const cPillarParts: THREE.BufferGeometry[] = []
  for (const s of [-1, 1]) {
    const zBot = [-1.49, -1.38, -1.27]
    const zTop = [-1.05, -0.97, -0.90]
    const xBot = [s * 0.77, s * 0.785, s * 0.795]
    const xTop = [s * 0.56, s * 0.565, s * 0.57]
    const yBot = 1.015
    const yTop = 1.675
    const pos: number[] = []
    const idx: number[] = []
    for (let row = 0; row <= 3; row++) {
      const t = row / 3
      for (let col = 0; col < 3; col++) {
        pos.push(
          THREE.MathUtils.lerp(xBot[col], xTop[col], t),
          THREE.MathUtils.lerp(yBot, yTop, t),
          THREE.MathUtils.lerp(zBot[col], zTop[col], t),
        )
      }
      // Inner lip thickness for solid side-profile view
      for (let col = 2; col >= 0; col--) {
        pos.push(
          THREE.MathUtils.lerp(xBot[col], xTop[col], t) - s * 0.055,
          THREE.MathUtils.lerp(yBot, yTop, t) - 0.015,
          THREE.MathUtils.lerp(zBot[col], zTop[col], t),
        )
      }
    }
    const ringLen = 6
    for (let row = 0; row < 3; row++) {
      const r0 = row * ringLen
      const r1 = (row + 1) * ringLen
      for (let i = 0; i < ringLen; i++) {
        const iN = (i + 1) % ringLen
        if (s > 0) idx.push(r0 + i, r1 + iN, r0 + iN, r0 + i, r1 + i, r1 + iN)
        else idx.push(r0 + i, r0 + iN, r1 + iN, r0 + i, r1 + iN, r1 + i)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    cPillarParts.push(g.toNonIndexed())
  }
  const cPillarSails = mergeGeometries(cPillarParts, false)
  for (const p of cPillarParts) p.dispose()

  const windshieldGlass = buildCurvedGlass(0.87, 1.02, 0.75, 0.35, 1.69, 0.55, 0.055, 12, 8)
  const rearGlass = buildCurvedGlass(-0.91, 1.68, 0.55, -1.44, 1.03, 0.75, -0.05, 12, 8)

  const rearSideParts: THREE.BufferGeometry[] = []
  for (const s of [-1, 1]) {
    const g = new THREE.BufferGeometry()
    const verts = new Float32Array([
      s * 0.80, 0.99, -0.19,
      s * 0.79, 1.02, -1.28,
      s * 0.585, 1.66, -0.92,
      s * 0.585, 1.68, -0.19,
    ])
    const uvs = new Float32Array([0, 0, 1, 0, 0.75, 1, 0, 1])
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3))
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    g.setIndex(s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2])
    g.computeVertexNormals()
    rearSideParts.push(g.toNonIndexed())
  }
  const rearSideGlass = mergeGeometries(rearSideParts, false)
  for (const p of rearSideParts) p.dispose()

  // Blacked-out rear-door quarter-window dividers, 4-door shut seams & left rear fuel door.
  const trimDetailParts: THREE.BufferGeometry[] = []
  for (const s of [-1, 1]) {
    // Vertical blacked-out rear-door / quarter-window divider (z ~ -1.03)
    const quarterWindowDivider = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.795, 1.005, -1.04),
      new THREE.Vector3(s * 0.7, 1.32, -1.02),
      new THREE.Vector3(s * 0.6, 1.635, -1.0),
    ])
    const divTube = new THREE.TubeGeometry(quarterWindowDivider, 10, 0.018, 6, false)
    trimDetailParts.push(divTube.index ? divTube.toNonIndexed() : divTube)

    // Trailing rearDoor shut line curving cleanly around the rear wheel arch (-1.16 -> -0.89)
    const rearDoorShutPts: [number, number, number][] = [
      [-1.16, 0.99, 0.004],
      [-1.14, 0.86, 0.005],
      [-1.04, 0.68, 0.006],
      [-0.92, 0.48, 0.005],
      [-0.89, 0.27, 0.004],
    ].map(([wz, wy, lift]) => {
      const sec = evalCorollaSection(wz, width, frontAxleZ, rearAxleZ)
      const t = THREE.MathUtils.clamp((wy - sec.midY) / Math.max(0.05, sec.beltY - sec.midY), 0, 1)
      const xSurf = wy >= sec.midY ? THREE.MathUtils.lerp(sec.sideX, sec.beltX, t) : THREE.MathUtils.lerp(sec.lowerX, sec.sideX, THREE.MathUtils.clamp((wy - sec.lowerSideY) / Math.max(0.05, sec.midY - sec.lowerSideY), 0, 1))
      return [s * (xSurf + lift), wy, wz]
    })
    const rearDoorShutCurve = new THREE.CatmullRomCurve3(rearDoorShutPts.map(([px, py, pz]) => new THREE.Vector3(px, py, pz)))
    const rearDoorShutTube = new THREE.TubeGeometry(rearDoorShutCurve, 14, 0.0065, 5, false)
    trimDetailParts.push(rearDoorShutTube.index ? rearDoorShutTube.toNonIndexed() : rearDoorShutTube)

    // B-pillar vertical shut seam separating front & rear doors (-0.18)
    const bSec = evalCorollaSection(-0.18, width, frontAxleZ, rearAxleZ)
    const bSeamCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * (bSec.shoulderX + 0.004), bSec.shoulderY, -0.18),
      new THREE.Vector3(s * (bSec.beltX + 0.005), bSec.beltY, -0.18),
      new THREE.Vector3(s * (bSec.sideX + 0.005), bSec.midY, -0.18),
      new THREE.Vector3(s * (bSec.lowerX + 0.004), bSec.lowerSideY, -0.18),
    ])
    const bSeamTube = new THREE.TubeGeometry(bSeamCurve, 10, 0.0065, 5, false)
    trimDetailParts.push(bSeamTube.index ? bSeamTube.toNonIndexed() : bSeamTube)

    // Front-door leading shut seam (+0.84)
    const fSec = evalCorollaSection(0.84, width, frontAxleZ, rearAxleZ)
    const fSeamCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * (fSec.shoulderX + 0.004), fSec.shoulderY, 0.84),
      new THREE.Vector3(s * (fSec.beltX + 0.005), fSec.beltY, 0.84),
      new THREE.Vector3(s * (fSec.sideX + 0.005), fSec.midY, 0.84),
      new THREE.Vector3(s * (fSec.lowerX + 0.004), fSec.lowerSideY, 0.84),
    ])
    const fSeamTube = new THREE.TubeGeometry(fSeamCurve, 10, 0.0065, 5, false)
    trimDetailParts.push(fSeamTube.index ? fSeamTube.toNonIndexed() : fSeamTube)
  }

  // Driver-side (-X) rear quarter fuelDoor outline seam (z ~ -1.68, y ~ 0.88).
  const fuelDoorPts = (
    [
      [-1.75, 0.945],
      [-1.61, 0.945],
      [-1.61, 0.815],
      [-1.75, 0.815],
    ] as const
  ).map(([fz, fy]) => {
    const sec = evalCorollaSection(fz, width, frontAxleZ, rearAxleZ)
    const t = THREE.MathUtils.clamp((fy - sec.midY) / Math.max(0.05, sec.beltY - sec.midY), 0, 1)
    const xSurf = THREE.MathUtils.lerp(sec.sideX, sec.beltX, t)
    return new THREE.Vector3(-(xSurf + 0.003), fy, fz)
  })
  const fuelDoorLoop = new THREE.CatmullRomCurve3(fuelDoorPts, true)
  const fuelDoorTube = new THREE.TubeGeometry(fuelDoorLoop, 20, 0.0055, 5, true)
  trimDetailParts.push(fuelDoorTube.index ? fuelDoorTube.toNonIndexed() : fuelDoorTube)

  const trimDetails = mergeGeometries(trimDetailParts, false)
  for (const p of trimDetailParts) p.dispose()

  const wNi = windshieldGlass.toNonIndexed()
  const rNi = rearGlass.toNonIndexed()
  const rsCopy = rearSideGlass.clone()
  const rainGlassShell = mergeGeometries([wNi, rNi, rsCopy], false)
  wNi.dispose()
  rNi.dispose()
  rsCopy.dispose()

  return {
    frontBody,
    rearBody,
    driverDoor: buildDoorSkin(-1),
    passengerDoor: buildDoorSkin(1),
    driverDoorGlass: buildDoorWindow(-1),
    passengerDoorGlass: buildDoorWindow(1),
    driverDoorSash: buildDoorSash(-1),
    passengerDoorSash: buildDoorSash(1),
    roofPanel,
    pillars,
    cPillarSails,
    trimDetails,
    windshieldGlass,
    rearGlass,
    rearSideGlass,
    rainGlassShell,
  }
}

/** Builds merged wavy 3D S-curve hair strands for SeatedPerson (big, messy, collar-length). */
function buildSeatedWavyHairGeometries() {
  const mainParts: THREE.BufferGeometry[] = []
  const shadowParts: THREE.BufferGeometry[] = []

  const pushStrand = (
    pts: [number, number, number][],
    radius: number,
    segments: number,
    taper: number,
    isShadow: boolean,
  ) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)))
    const g = new THREE.TubeGeometry(curve, segments, radius, 6, false)
    if (taper > 0) {
      const pos = g.attributes.position
      const tmp = new THREE.Vector3()
      for (let i = 0; i <= segments; i++) {
        const t = i / segments
        const center = curve.getPointAt(t)
        const shrink = taper * t * t
        for (let j = 0; j <= 6; j++) {
          const idx = i * 7 + j
          tmp.fromBufferAttribute(pos, idx).lerp(center, shrink)
          pos.setXYZ(idx, tmp.x, tmp.y, tmp.z)
        }
      }
      g.computeVertexNormals()
    }
    const nonIdx = g.index ? g.toNonIndexed() : g
    if (nonIdx !== g) g.dispose()
    ;(isShadow ? shadowParts : mainParts).push(nonIdx)
  }

  for (let i = 0; i < 28; i++) {
    const f = i / 27
    const a = -2.44 + f * 4.88
    const mess = Math.sin(i * 3.4 + 0.5) * 0.11
    const rBase = 0.214 + 0.022 * Math.cos(i * 2.3)
    const tipY = -0.175 + 0.048 * Math.abs(Math.sin(a * 0.6)) + (Math.sin(i * 2.7) * 0.5 + 0.5) * 0.03
    const crownY = 0.228 + Math.sin(i * 2.1) * 0.014
    const pts: [number, number, number][] = []
    for (let k = 0; k <= 5; k++) {
      const t = k / 5
      const env = Math.sin(Math.pow(t, 0.72) * Math.PI * 0.88)
      const flare = t > 0.7 ? ((t - 0.7) / 0.3) * 0.026 : 0
      const r = rBase * (0.3 + 0.84 * env) + flare + Math.sin(t * Math.PI * 2.4 + i * 1.4) * 0.018 * t
      const ang = a + mess + Math.sin(t * Math.PI * 2.6 + i * 1.4) * 0.2 * (0.35 + 0.65 * t)
      const y = THREE.MathUtils.lerp(crownY, tipY, Math.pow(t, 0.9))
      pts.push([Math.sin(ang) * r, y, -Math.cos(ang) * (r * 1.04) - 0.012])
    }
    pushStrand(pts, 0.0205 + 0.0022 * Math.sin(i * 1.9), 12, 0.62, i % 3 === 1)
  }

  for (let i = 0; i < 13; i++) {
    const f = (i - 6) / 6
    const x0 = f * 0.165 + 0.012
    const wave = Math.sin(i * 2.2 + 0.4) * 0.025
    const sideDrop = Math.abs(f) > 0.64 ? 0.072 : 0.024 * (0.5 + 0.5 * Math.cos(i * 1.7))
    pushStrand(
      [
        [x0 * 0.4, 0.222, 0.028],
        [x0 * 0.88 + 0.018 + wave * 0.4, 0.192, 0.138],
        [x0 * 1.08 + 0.028 - wave * 0.6, 0.142, 0.205],
        [x0 * 1.18 + 0.014 + wave * 0.5, 0.09 - sideDrop, 0.202],
      ],
      0.0195 + 0.002 * (i % 2),
      10,
      0.7,
      i % 2 === 1,
    )
  }

  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const zOff = 0.075 - k * 0.042
      pushStrand(
        [
          [s * 0.175, 0.158, zOff],
          [s * 0.225, 0.09, zOff - 0.016],
          [s * 0.21, 0.02, zOff + 0.02],
          [s * 0.202, -0.06, zOff + 0.004],
        ],
        0.0195,
        9,
        0.66,
        k === 1,
      )
    }
  }

  const mainGeo = mergeGeometries(mainParts, false)
  const shadowGeo = mergeGeometries(shadowParts, false)
  for (const p of mainParts) p.dispose()
  for (const p of shadowParts) p.dispose()
  return { mainGeo, shadowGeo }
}

export const Car = memo(function Car({
  position,
  rotation = 0,
  interiorLightOn = false,
  passengerDoorOpen = 0,
  driverDoorOpen = 0,
  showDashboardPeach = true,
  showMirrorCharm = true,
  instrumentGlow = true,
  dashboardGlowColor = CAR.dashboardLight,
  showDashboardMugs = false,
  stormGlass = false,
  thunderPulse = 0,
  thunderPulseRef,
}: {
  position: [number, number, number]
  rotation?: number
  interiorLightOn?: boolean
  /** 0..1 — how far the passenger door has swung open. */
  passengerDoorOpen?: number
  /** 0..1 — how far the driver door has swung open. Driver side is local -X. */
  driverDoorOpen?: number
  showDashboardPeach?: boolean
  showMirrorCharm?: boolean
  instrumentGlow?: boolean
  dashboardGlowColor?: string
  showDashboardMugs?: boolean
  /** Renders animated raindrop beads and trickles across exterior glass surfaces. */
  stormGlass?: boolean
  /** 0..1 thunder/lightning flash intensity reacting on the rain glass. */
  thunderPulse?: number
  /** Zero-rerender ref override for per-frame thunder/lightning intensity. */
  thunderPulseRef?: React.MutableRefObject<number>
}) {
  const chassisRef = useRef<THREE.Group>(null)
  const passengerDoorRef = useRef<THREE.Group>(null)
  const driverDoorRef = useRef<THREE.Group>(null)
  const charmRef = useRef<THREE.Group>(null)
  const domeRef = useRef<THREE.PointLight>(null)
  const domeLensRef = useRef<THREE.Mesh>(null)
  const dashRef = useRef<THREE.Mesh>(null)
  const screenRef = useRef<THREE.Mesh>(null)

  const suspension = useMemo(() => new CarSuspensionSpring(11.5, 0.54), [])
  const charmPendulum = useMemo(() => new Pendulum2D(28, 1.85, 0.44), [])
  const prevDriverDoor = useRef(0)
  const prevPassengerDoor = useRef(0)
  const prevInterior = useRef(interiorLightOn)
  const prevThunder = useRef(0)

  const dims = useMemo(() => {
    switch (CAR.style) {
      case 'sedan':
        return { len: 4.62, width: 1.8, cabinLen: 2.34, cabinBack: -0.1 }
      case 'wagon':
        return { len: 4.6, width: 1.9, cabinLen: 2.7, cabinBack: -0.3 }
      default:
        return { len: 4.0, width: 1.8, cabinLen: 2.0, cabinBack: -0.15 }
    }
  }, [])

  const corollaGeos = useMemo(
    () => buildCorollaGeometries(dims.width, dims.len),
    [dims.width, dims.len],
  )

  const mats = useMemo(() => {
    const paint = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(CAR.body),
      roughness: 0.24,
      metalness: 0.06,
      clearcoat: 0.88,
      clearcoatRoughness: 0.18,
      reflectivity: 0.9,
    })
    const roofPaint =
      CAR.roof === CAR.body
        ? paint
        : new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(CAR.roof),
            roughness: 0.24,
            metalness: 0.06,
            clearcoat: 0.88,
            clearcoatRoughness: 0.18,
            reflectivity: 0.9,
          })
    return {
      body: paint,
      roof: roofPaint,
      trim: storybook({ color: CAR.trim, roughness: 0.5, metalness: 0.18, rim: 0.34 }),
      grilleMesh: storybook({ color: '#111419', roughness: 0.68, metalness: 0.28, rim: 0.18 }),
      satinBar: storybook({ color: '#c4ccd6', roughness: 0.32, metalness: 0.7, rim: 0.56 }),
      chrome: storybook({ color: '#dfe5ee', roughness: 0.15, metalness: 0.92, rim: 0.72 }),
      glass: storybook({
        color: CAR.glassTint,
        roughness: 0.07,
        metalness: 0.14,
        rim: 0.82,
        rimColor: '#cfe2f5',
        transparent: true,
        opacity: 0.52,
      }),
      tyre: storybook({ color: '#191a1e', roughness: 0.88, rim: 0.2 }),
      alloy: storybook({ color: '#d7dde5', roughness: 0.22, metalness: 0.84, rim: 0.64 }),
      rotor: storybook({ color: '#8f969e', roughness: 0.36, metalness: 0.82, rim: 0.42 }),
      caliper: storybook({ color: '#782226', roughness: 0.4, metalness: 0.38, rim: 0.3 }),
      seat: storybook({ color: CAR.seats, roughness: 0.94, rim: 0.28 }),
      seatInset: storybook({ color: '#393e48', roughness: 0.96, rim: 0.2, gradient: 0.3 }),
      interior: storybook({ color: CAR.interior, roughness: 0.95, rim: 0.22 }),
      console: storybook({ color: '#242931', roughness: 0.78, metalness: 0.08, rim: 0.3 }),
      mirror: storybook({
        color: '#16202b',
        roughness: 0.14,
        metalness: 0.64,
        rim: 0.62,
        rimColor: '#b9d2e7',
      }),
      dash: glow(dashboardGlowColor, instrumentGlow ? 0.9 : 0.08).clone(),
      screen: glow('#62b0ea', instrumentGlow ? 0.72 : 0.06).clone(),
      domeLens: glow('#242730', 0.88).clone(),
      lamp: glow('#eef4ff', 0.9),
      tail: glow('#e61c2e', 0.92),
      amberMarker: glow('#ffaa44', 0.76),
    }
  }, [dashboardGlowColor, instrumentGlow])

  const rainGlassMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: STORM_GLASS_VERT,
        fragmentShader: STORM_GLASS_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: stormGlass ? 1 : 0 },
          uThunder: { value: 0 },
        },
      }),
    [stormGlass],
  )

  useLayoutEffect(() => {
    return () => {
      corollaGeos.frontBody.dispose()
      corollaGeos.rearBody.dispose()
      corollaGeos.driverDoor.dispose()
      corollaGeos.passengerDoor.dispose()
      corollaGeos.driverDoorGlass.dispose()
      corollaGeos.passengerDoorGlass.dispose()
      corollaGeos.driverDoorSash.dispose()
      corollaGeos.passengerDoorSash.dispose()
      corollaGeos.roofPanel.dispose()
      corollaGeos.pillars.dispose()
      corollaGeos.cPillarSails.dispose()
      corollaGeos.trimDetails.dispose()
      corollaGeos.windshieldGlass.dispose()
      corollaGeos.rearGlass.dispose()
      corollaGeos.rearSideGlass.dispose()
      corollaGeos.rainGlassShell.dispose()
      mats.body.dispose()
      if (mats.roof !== mats.body) mats.roof.dispose()
      mats.dash.dispose()
      mats.screen.dispose()
      mats.domeLens.dispose()
      rainGlassMat.dispose()
    }
  }, [corollaGeos, mats, rainGlassMat])

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)

    if (driverDoorOpen > 0.1 && prevDriverDoor.current <= 0.1) {
      suspension.setStaticLoad(-0.006, -0.008)
      suspension.impulse(-0.14, -0.025, -0.14)
      charmPendulum.impulse(1.8, 0.9)
    } else if (driverDoorOpen <= 0.05 && prevDriverDoor.current > 0.05) {
      suspension.setStaticLoad(-0.008, -0.004)
      suspension.impulse(-0.11, 0.03, 0.18)
      charmPendulum.impulse(-2.6, 1.4)
    }
    if (passengerDoorOpen > 0.1 && prevPassengerDoor.current <= 0.1) {
      suspension.impulse(-0.12, -0.02, 0.13)
      charmPendulum.impulse(-1.4, 0.7)
    }
    if (interiorLightOn !== prevInterior.current) {
      suspension.impulse(-0.09, -0.018, -0.09)
      charmPendulum.impulse(1.2, -0.8)
    }
    const tp = thunderPulseRef ? thunderPulseRef.current : thunderPulse
    if (tp > 0.45 && prevThunder.current <= 0.45) {
      suspension.impulse(-0.035, 0.01, 0.04)
      charmPendulum.impulse(0.65, 0.45)
    }
    prevDriverDoor.current = driverDoorOpen
    prevPassengerDoor.current = passengerDoorOpen
    prevInterior.current = interiorLightOn
    prevThunder.current = tp

    const sus = suspension.step(dt)
    if (chassisRef.current) {
      chassisRef.current.position.y = sus.heaveY
      chassisRef.current.rotation.x = sus.pitchX
      chassisRef.current.rotation.z = sus.rollZ
    }
    if (charmRef.current) {
      const microJitter = Math.sin(state.clock.elapsedTime * 11.4) * 0.012
      const sw = charmPendulum.step(dt, sus.accelX + microJitter, sus.accelZ)
      charmRef.current.rotation.z = sw.thetaX
      charmRef.current.rotation.x = sw.thetaZ
    }

    rainGlassMat.uniforms.uTime.value = state.clock.elapsedTime
    rainGlassMat.uniforms.uIntensity.value = stormGlass ? 1 : 0
    rainGlassMat.uniforms.uThunder.value = tp

    if (passengerDoorRef.current) {
      const target = -passengerDoorOpen * 1.05
      passengerDoorRef.current.rotation.y +=
        (target - passengerDoorRef.current.rotation.y) * Math.min(1, dt * 4)
    }
    if (driverDoorRef.current) {
      const target = driverDoorOpen * 1.05
      driverDoorRef.current.rotation.y +=
        (target - driverDoorRef.current.rotation.y) * Math.min(1, dt * 4)
    }
    if (domeRef.current) {
      const target = interiorLightOn ? 0.34 : 0.09
      domeRef.current.intensity += (target - domeRef.current.intensity) * Math.min(1, dt * 2.4)
    }
    if (domeLensRef.current) {
      const m = domeLensRef.current.material as THREE.MeshBasicMaterial
      const targetOpacity = interiorLightOn ? 0.35 : 0.88
      m.opacity += (targetOpacity - m.opacity) * Math.min(1, dt * 3)
      m.color.setHex(interiorLightOn ? 0xffe6be : 0x242730)
    }
    if (dashRef.current) {
      const m = dashRef.current.material as THREE.MeshBasicMaterial
      const target = instrumentGlow ? (interiorLightOn ? 0.95 : 0.38) : 0.08
      m.opacity += (target - m.opacity) * Math.min(1, dt * 2)
    }
    if (screenRef.current) {
      const m = screenRef.current.material as THREE.MeshBasicMaterial
      const target = instrumentGlow ? (interiorLightOn ? 0.82 : 0.32) : 0.06
      m.opacity += (target - m.opacity) * Math.min(1, dt * 2)
    }
  })

  useColliders(
    () => [
      { kind: 'box', x: position[0], z: position[2], hw: dims.width / 2 + 0.15, hd: dims.len / 2 + 0.15, rot: rotation },
    ],
    [position[0], position[2], rotation, dims],
  )

  const wheelPositions: [number, number][] = [
    [dims.width / 2 - 0.08, 1.42],
    [-dims.width / 2 + 0.08, 1.42],
    [dims.width / 2 - 0.08, -1.28],
    [-dims.width / 2 + 0.08, -1.28],
  ]

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <group ref={chassisRef}>
        {/* 2019 Toyota Corolla E210 sculpted front clip (twin hood creases) & rear body */}
        <mesh geometry={corollaGeos.frontBody} material={mats.body} castShadow receiveShadow />
        <mesh geometry={corollaGeos.rearBody} material={mats.body} castShadow receiveShadow />

        {/* Lower rocker sill, cabin floorpan & recessed door jambs */}
        <mesh geometry={geo.softBox(0.04)} material={mats.interior} position={[0, 0.28, 0.08]} scale={[1.44, 0.11, 2.0]} receiveShadow />
        {[-1, 1].map((side) => (
          <group key={`sill-${side}`}>
            <mesh geometry={geo.softBox(0.025)} material={mats.trim} position={[side * 0.72, 0.28, 0.32]} scale={[0.12, 0.11, 1.02]} />
            {[1.42, -1.28].map((az) => (
              <mesh
                key={`well-${az}`}
                geometry={geo.cylinder(14)}
                material={mats.trim}
                position={[side * (dims.width * 0.36), 0.42, az]}
                rotation={[0, 0, Math.PI / 2]}
                scale={[0.72, 0.22, 0.72]}
              />
            ))}
          </group>
        ))}

        {/* Sleek roof panel, curved A/B/C pillars, tapered C-pillar sails & white shark-fin antenna */}
        <mesh geometry={corollaGeos.roofPanel} material={mats.roof} castShadow receiveShadow />
        <mesh geometry={corollaGeos.pillars} material={mats.roof} castShadow />
        <mesh geometry={corollaGeos.cPillarSails} material={mats.roof} castShadow receiveShadow />
        <mesh geometry={corollaGeos.trimDetails} material={mats.trim} />
        <mesh geometry={corollaGeos.windshieldGlass} material={mats.glass} />
        <mesh geometry={corollaGeos.rearGlass} material={mats.glass} />
        <mesh geometry={corollaGeos.rearSideGlass} material={mats.glass} />
        {stormGlass ? (
          <mesh geometry={corollaGeos.rainGlassShell} material={rainGlassMat} scale={1.003} renderOrder={9} />
        ) : null}

        {/* White roof shark-fin antenna */}
        <group position={[0, 1.725, -0.74]}>
          <mesh geometry={geo.cone(8)} material={mats.roof} position={[0, 0.04, 0]} rotation={[-0.45, 0, 0]} scale={[0.048, 0.11, 0.15]} />
          <mesh geometry={geo.softBox(0.015)} material={mats.roof} position={[0, 0.015, -0.02]} scale={[0.056, 0.032, 0.16]} />
        </group>

        {/* Blacked-out B-pillars, rear door window beltline trim, continuous lower rocker crease & rear pull handles */}
        {[-1, 1].map((side) => (
          <group key={`pillars-${side}`}>
            <mesh
              geometry={geo.softBox(0.014)}
              material={mats.trim}
              position={[side * 0.69, 1.35, -0.18]}
              rotation={[0, 0, side * 0.305]}
              scale={[0.036, 0.68, 0.11]}
            />
            <mesh
              geometry={geo.box()}
              material={mats.trim}
              position={[side * 0.802, 1.005, -0.74]}
              rotation={[0.024, 0, 0]}
              scale={[0.028, 0.028, 1.14]}
            />
            {/* Continuous lower rocker/character crease across rear door */}
            <mesh
              geometry={geo.softBox(0.008)}
              material={mats.body}
              position={[side * 0.866, 0.37, -0.54]}
              scale={[0.018, 0.024, 0.68]}
            />
            {/* Rear passenger door pull handle (z ~ -0.96) with dark recessed handle cup */}
            <group position={[side * 0.862, 0.925, -0.96]} rotation={[0, 0, side * 0.13]}>
              <mesh geometry={geo.softBox(0.01)} material={mats.trim} position={[side * -0.004, 0, 0]} scale={[0.026, 0.044, 0.195]} />
              <mesh geometry={geo.softBox(0.012)} material={mats.body} position={[side * 0.012, 0, 0]} scale={[0.026, 0.032, 0.19]} />
            </group>
          </group>
        ))}

        {/* Windshield cowl + dual wiper arms */}
        <mesh geometry={geo.softBox(0.02)} material={mats.trim} position={[0, 1.01, 0.88]} scale={[1.44, 0.045, 0.14]} />
        {[-0.36, 0.18].map((wx) => (
          <mesh
            key={`wiper-${wx}`}
            geometry={geo.box()}
            material={mats.trim}
            position={[wx, 1.045, 0.86]}
            rotation={[-0.22, -0.06, 0]}
            scale={[0.5, 0.016, 0.022]}
          />
        ))}

        {/* Signature 2019 Corolla front catamaran wide trapezoidal dark-mesh lower grille, outer C-blades, slim V-wing upper grille & chrome Toyota oval */}
        <group position={[0, 0, dims.len * 0.5]}>
          <mesh geometry={geo.softBox(0.025)} material={mats.trim} position={[0, 0.41, -0.006]} scale={[0.82, 0.27, 0.065]} />
          <mesh geometry={geo.softBox(0.018)} material={mats.grilleMesh} position={[0, 0.41, 0.008]} scale={[0.76, 0.22, 0.055]} />
          {[-1, 1].map((s) => (
            <group key={`glwing-${s}`} position={[s * 0.46, 0.41, -0.036]} rotation={[0, s * 0.24, 0]}>
              <mesh geometry={geo.softBox(0.02)} material={mats.trim} scale={[0.34, 0.26, 0.06]} />
              <mesh geometry={geo.softBox(0.015)} material={mats.grilleMesh} position={[0, 0, 0.012]} scale={[0.3, 0.21, 0.05]} />
            </group>
          ))}
          {[0.34, 0.41, 0.48].map((gy) => (
            <mesh key={`gslat-${gy}`} geometry={geo.box()} material={mats.trim} position={[0, gy, 0.036]} scale={[0.76, 0.014, 0.018]} />
          ))}
          <mesh geometry={geo.softBox(0.015)} material={mats.trim} position={[0, 0.248, -0.018]} scale={[1.48, 0.04, 0.13]} />
          {[-1, 1].map((s) => (
            <group key={`cintake-${s}`} position={[s * 0.67, 0.445, -0.085]} rotation={[0, s * 0.36, 0]}>
              <mesh geometry={geo.softBox(0.015)} material={mats.trim} position={[0, 0, 0.02]} scale={[0.15, 0.23, 0.06]} />
              <mesh geometry={geo.box()} material={mats.trim} position={[s * -0.05, 0.105, 0.035]} scale={[0.14, 0.026, 0.05]} />
              <mesh geometry={geo.box()} material={mats.trim} position={[s * -0.05, -0.105, 0.035]} scale={[0.14, 0.026, 0.05]} />
            </group>
          ))}
          {[-1, 1].map((s) => (
            <group key={`vwing-${s}`}>
              <mesh
                geometry={geo.softBox(0.01)}
                material={mats.grilleMesh}
                position={[s * 0.24, 0.688, -0.01]}
                rotation={[0, s * -0.18, s * 0.08]}
                scale={[0.48, 0.062, 0.055]}
              />
              <mesh
                geometry={geo.box()}
                material={mats.chrome}
                position={[s * 0.25, 0.665, 0.012]}
                rotation={[0, s * -0.18, s * 0.08]}
                scale={[0.5, 0.018, 0.024]}
              />
            </group>
          ))}
          <group position={[0, 0.688, 0.026]}>
            <mesh geometry={geo.cylinder(16)} material={mats.grilleMesh} rotation={[Math.PI / 2, 0, 0]} scale={[0.11, 0.02, 0.078]} />
            <mesh geometry={geo.torus(16)} material={mats.chrome} scale={[0.112, 0.078, 0.08]} />
            <mesh geometry={geo.torus(14)} material={mats.chrome} scale={[0.046, 0.076, 0.07]} />
            <mesh geometry={geo.torus(14)} material={mats.chrome} position={[0, 0.014, 0.002]} scale={[0.088, 0.034, 0.06]} />
          </group>
        </group>

        {/* Sharp J-boomerang Bi-LED projector headlamps + DRL light-guides */}
        {[-1, 1].map((s) => (
          <group key={`headlamp-${s}`} position={[s * 0.61, 0.72, dims.len * 0.5 - 0.105]} rotation={[0, s * 0.4, 0]}>
            <mesh geometry={geo.softBox(0.02)} material={mats.trim} scale={[0.39, 0.115, 0.12]} />
            {[-0.08, 0.05].map((px, idx) => (
              <group key={idx} position={[px * s, 0.008, 0.048]}>
                <mesh geometry={geo.cylinder(12)} material={mats.chrome} rotation={[Math.PI / 2, 0, 0]} scale={[0.054, 0.025, 0.054]} />
                <mesh geometry={geo.sphere(10)} material={mats.lamp} position={[0, 0, 0.01]} scale={0.04} />
              </group>
            ))}
            <mesh geometry={geo.softBox(0.008)} material={mats.lamp} position={[0, -0.04, 0.05]} scale={[0.37, 0.02, 0.03]} />
            <mesh geometry={geo.softBox(0.008)} material={mats.lamp} position={[s * 0.178, -0.005, 0.035]} rotation={[0, 0, s * -0.4]} scale={[0.022, 0.095, 0.03]} />
            <mesh geometry={geo.softBox(0.01)} material={mats.amberMarker} position={[s * 0.188, 0.02, -0.018]} scale={[0.032, 0.06, 0.055]} />
          </group>
        ))}

        {/* Rear wraparound boomerang crimson LED taillamps joined by satin trunk bar */}
        <group position={[0, 0, -dims.len * 0.5]}>
          {[-1, 1].map((s) => (
            <group key={`taillamp-${s}`} position={[s * 0.64, 0.945, 0.068]} rotation={[0, s * -0.32, 0]}>
              <mesh geometry={geo.softBox(0.02)} material={mats.trim} scale={[0.39, 0.125, 0.11]} />
              <mesh geometry={geo.softBox(0.012)} material={mats.tail} position={[0, 0.022, -0.045]} scale={[0.36, 0.044, 0.034]} />
              <mesh geometry={geo.softBox(0.012)} material={mats.tail} position={[s * 0.148, -0.015, -0.03]} rotation={[0, 0, s * 0.36]} scale={[0.055, 0.095, 0.045]} />
              <mesh geometry={geo.box()} material={mats.lamp} position={[s * -0.09, -0.024, -0.047]} scale={[0.14, 0.028, 0.024]} />
            </group>
          ))}
          <mesh geometry={geo.softBox(0.008)} material={mats.satinBar} position={[0, 0.96, 0.008]} scale={[0.92, 0.026, 0.03]} />
          <group position={[0, 0.89, 0.002]}>
            <mesh geometry={geo.torus(14)} material={mats.chrome} scale={[0.088, 0.062, 0.07]} />
            <mesh geometry={geo.torus(12)} material={mats.chrome} scale={[0.036, 0.06, 0.06]} />
          </group>
          <mesh geometry={geo.softBox(0.01)} material={mats.trim} position={[0, 0.72, -0.008]} scale={[0.38, 0.18, 0.02]} />
          <mesh geometry={geo.softBox(0.025)} material={mats.trim} position={[0, 0.34, -0.004]} scale={[1.38, 0.16, 0.09]} />
          <mesh
            geometry={geo.cylinder(12)}
            material={mats.chrome}
            position={[0.52, 0.28, -0.038]}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[0.052, 0.12, 0.052]}
          />
        </group>

        {/* Detailed 2019 Corolla interior: seats, floating 8" infotainment screen, hooded gauges, steering wheel, shifter & wide 0.88 headliner */}
        <group position={[0, 0.95, dims.cabinBack]}>
          {[-0.42, 0.42].map((x) => (
            <group key={x} position={[x, 0.12, -0.24]}>
              <mesh geometry={geo.softBox(0.06)} material={mats.seat} scale={[0.54, 0.13, 0.58]} />
              <mesh geometry={geo.softBox(0.08)} material={mats.seat} position={[0, 0.19, -0.27]} rotation={[0.14, 0, 0]} scale={[0.54, 0.3, 0.14]} />
              <mesh geometry={geo.softBox(0.025)} material={mats.seatInset} position={[0, 0.075, 0.02]} scale={[0.38, 0.03, 0.4]} />
              <mesh
                geometry={geo.softBox(0.025)}
                material={mats.seatInset}
                position={[0, 0.19, -0.19]}
                rotation={[0.14, 0, 0]}
                scale={[0.38, 0.2, 0.025]}
              />
              <mesh geometry={geo.softBox(0.055)} material={mats.seat} position={[0, 0.4, -0.32]} scale={[0.23, 0.11, 0.11]} />
            </group>
          ))}
          <mesh geometry={geo.softBox(0.05)} material={mats.interior} position={[0, 0.16, 0.9]} scale={[dims.width * 0.82, 0.24, 0.38]} />
          <mesh geometry={geo.softBox(0.01)} material={mats.satinBar} position={[0, 0.22, 0.71]} scale={[dims.width * 0.78, 0.024, 0.04]} />
          <mesh geometry={geo.softBox(0.04)} material={mats.console} position={[0, -0.02, 0.8]} scale={[dims.width * 0.74, 0.16, 0.18]} />
          <mesh geometry={geo.softBox(0.04)} material={mats.console} position={[-0.42, 0.3, 0.8]} scale={[0.48, 0.17, 0.24]} />
          <mesh
            ref={dashRef}
            geometry={geo.softBox(0.025)}
            material={mats.dash}
            position={[-0.42, 0.295, 0.68]}
            scale={[0.36, 0.08, 0.04]}
          />
          {[-0.51, -0.33].map((gx) => (
            <mesh
              key={`gauge-${gx}`}
              geometry={geo.torus(14)}
              material={mats.chrome}
              position={[gx, 0.295, 0.665]}
              scale={[0.095, 0.095, 0.04]}
            />
          ))}
          {/* Floating 8" center infotainment tablet display */}
          <group position={[0.02, 0.36, 0.73]} rotation={[-0.1, 0, 0]}>
            <mesh geometry={geo.softBox(0.018)} material={mats.trim} scale={[0.28, 0.165, 0.028]} />
            <mesh ref={screenRef} geometry={geo.softBox(0.012)} material={mats.screen} position={[0, 0, -0.012]} scale={[0.245, 0.135, 0.012]} />
            {[-0.128, 0.128].map((kx) => (
              <mesh key={`knob-${kx}`} geometry={geo.cylinder(8)} material={mats.chrome} position={[kx, -0.055, -0.014]} rotation={[Math.PI / 2, 0, 0]} scale={[0.016, 0.016, 0.016]} />
            ))}
          </group>
          <group position={[-0.42, 0.34, 0.5]} rotation={[-0.2, 0, 0]}>
            <mesh geometry={geo.torus(18)} material={mats.console} scale={[0.34, 0.34, 0.48]} />
            <mesh geometry={geo.cylinder(12)} material={mats.console} rotation={[Math.PI / 2, 0, 0]} scale={[0.105, 0.075, 0.105]} />
            <mesh geometry={geo.torus(12)} material={mats.chrome} position={[0, 0, -0.038]} scale={[0.04, 0.028, 0.03]} />
            {[0, Math.PI, -Math.PI / 2].map((angle) => (
              <mesh
                key={angle}
                geometry={geo.box()}
                material={angle < 0 ? mats.satinBar : mats.console}
                position={[Math.cos(angle) * 0.105, Math.sin(angle) * 0.105, 0]}
                rotation={[0, 0, angle]}
                scale={[0.21, 0.034, 0.032]}
              />
            ))}
            <mesh
              geometry={geo.cylinder(8)}
              material={mats.console}
              position={[0, 0, 0.16]}
              rotation={[Math.PI / 2, 0, 0]}
              scale={[0.05, 0.34, 0.05]}
            />
          </group>
          <mesh geometry={geo.softBox(0.05)} material={mats.console} position={[0, 0.06, 0.18]} scale={[0.26, 0.18, 0.92]} />
          <mesh geometry={geo.cylinder(8)} material={mats.chrome} position={[0, 0.21, 0.34]} rotation={[0.18, 0, 0]} scale={[0.028, 0.2, 0.028]} />
          <mesh geometry={geo.softBox(0.02)} material={mats.console} position={[0, 0.31, 0.3]} scale={[0.065, 0.06, 0.085]} />
          {[-0.085, 0.085].map((cx) => (
            <mesh
              key={`cup-${cx}`}
              geometry={geo.torus(12)}
              material={mats.satinBar}
              position={[cx, 0.17, 0.02]}
              rotation={[Math.PI / 2, 0, 0]}
              scale={[0.09, 0.09, 0.22]}
            />
          ))}
          {/* Wide 0.88 headliner, recessed dome lamp bezel + subtle lens, and rear-view mirror */}
          <mesh geometry={geo.softBox(0.03)} material={mats.interior} position={[0, 0.755, -0.14]} scale={[dims.width * 0.88, 0.036, dims.cabinLen * 0.7]} />
          <group position={[0, 0.736, -0.06]}>
            <mesh geometry={geo.softBox(0.012)} material={mats.console} scale={[0.13, 0.018, 0.08]} />
            <mesh ref={domeLensRef} geometry={geo.softBox(0.008)} material={mats.domeLens} position={[0, -0.006, 0]} scale={[0.09, 0.012, 0.05]} />
          </group>
          <group position={[0, 0.6, 0.66]}>
            <mesh geometry={geo.box()} material={mats.console} position={[0, 0.14, 0.06]} scale={[0.04, 0.2, 0.04]} />
            <mesh geometry={geo.softBox(0.035)} material={mats.console} scale={[0.56, 0.18, 0.08]} />
            <mesh
              geometry={geo.plane()}
              material={mats.mirror}
              position={[0, 0, -0.046]}
              rotation={[0, Math.PI, 0]}
              scale={[0.46, 0.125, 1]}
            />
          </group>
          {showDashboardPeach ? (
            <PeachObject position={[0.42, 0.3, 0.82]} scale={0.55} color={CAR.dashCharmColor} />
          ) : null}
          {showMirrorCharm ? (
            <group ref={charmRef} position={[0, 0.55, 0.62]}>
              <mesh geometry={geo.cylinder(4)} material={mats.interior} position={[0, -0.09, 0]} scale={[0.008, 0.18, 0.008]} />
              <CheetahFigure position={[0, -0.32, 0]} scale={0.24} color={CAR.mirrorCharmColor} />
            </group>
          ) : null}
          {showDashboardMugs ? (
            <MugPair
              position={[0.24, 0.3, 0.8]}
              rotation={Math.PI}
              scale={0.44}
            />
          ) : null}
          <pointLight ref={domeRef} color="#ffe0b8" intensity={0} distance={3.2} decay={2} position={[0, 0.5, -0.15]} />
        </group>

        {/* Passenger front door (+X) with flush tumblehome skin, character crease, pull handle & door-mounted mirror */}
        <group ref={passengerDoorRef} position={[dims.width / 2 - 0.04, 0.75, 0.84]}>
          <mesh geometry={corollaGeos.passengerDoor} material={mats.body} castShadow receiveShadow />
          <mesh geometry={geo.softBox(0.025)} material={mats.interior} position={[-0.11, -0.05, -0.51]} scale={[0.036, 0.48, 0.92]} />
          <mesh geometry={geo.softBox(0.015)} material={mats.console} position={[-0.132, -0.12, -0.5]} scale={[0.05, 0.06, 0.44]} />
          <mesh geometry={geo.softBox(0.008)} material={mats.body} position={[0.006, -0.38, -0.51]} scale={[0.018, 0.024, 0.94]} />
          <mesh geometry={geo.box()} material={mats.trim} position={[-0.06, 0.248, -0.51]} rotation={[0.036, 0, 0]} scale={[0.028, 0.028, 0.99]} />
          <mesh geometry={corollaGeos.passengerDoorGlass} material={mats.glass} />
          <mesh geometry={corollaGeos.passengerDoorSash} material={mats.trim} />
          <group position={[-0.006, 0.14, -0.8]} rotation={[0, 0, 0.13]}>
            <mesh geometry={geo.softBox(0.01)} material={mats.trim} position={[-0.002, 0, 0]} scale={[0.026, 0.044, 0.195]} />
            <mesh geometry={geo.softBox(0.012)} material={mats.body} position={[0.012, 0, 0]} scale={[0.026, 0.032, 0.19]} />
          </group>
          <group position={[-0.01, 0.3, -0.16]} rotation={[0, -0.18, 0]}>
            <mesh geometry={geo.softBox(0.014)} material={mats.trim} position={[0.03, -0.02, 0]} rotation={[0, 0, 0.3]} scale={[0.09, 0.045, 0.055]} />
            <mesh geometry={geo.softBox(0.028)} material={mats.body} position={[0.1, 0.015, 0]} scale={[0.15, 0.092, 0.1]} castShadow />
            <mesh geometry={geo.plane()} material={mats.mirror} position={[0.1, 0.015, -0.052]} rotation={[0, Math.PI, 0]} scale={[0.125, 0.072, 1]} />
            <mesh geometry={geo.box()} material={mats.amberMarker} position={[0.11, 0.012, 0.052]} scale={[0.11, 0.014, 0.012]} />
          </group>
        </group>

        {/* Driver front door (-X) with flush tumblehome skin, character crease, pull handle & pivoting mirror */}
        <group ref={driverDoorRef} position={[-dims.width / 2 + 0.04, 0.75, 0.84]}>
          <mesh geometry={corollaGeos.driverDoor} material={mats.body} castShadow receiveShadow />
          <mesh geometry={geo.softBox(0.025)} material={mats.interior} position={[0.11, -0.05, -0.51]} scale={[0.036, 0.48, 0.92]} />
          <mesh geometry={geo.softBox(0.015)} material={mats.console} position={[0.132, -0.12, -0.5]} scale={[0.05, 0.06, 0.44]} />
          <mesh geometry={geo.softBox(0.008)} material={mats.body} position={[-0.006, -0.38, -0.51]} scale={[0.018, 0.024, 0.94]} />
          <mesh geometry={geo.box()} material={mats.trim} position={[0.06, 0.248, -0.51]} rotation={[0.036, 0, 0]} scale={[0.028, 0.028, 0.99]} />
          <mesh geometry={corollaGeos.driverDoorGlass} material={mats.glass} />
          <mesh geometry={corollaGeos.driverDoorSash} material={mats.trim} />
          <group position={[0.006, 0.14, -0.8]} rotation={[0, 0, -0.13]}>
            <mesh geometry={geo.softBox(0.01)} material={mats.trim} position={[0.002, 0, 0]} scale={[0.026, 0.044, 0.195]} />
            <mesh geometry={geo.softBox(0.012)} material={mats.body} position={[-0.012, 0, 0]} scale={[0.026, 0.032, 0.19]} />
          </group>
          <group position={[0.01, 0.3, -0.16]} rotation={[0, 0.18, 0]}>
            <mesh geometry={geo.softBox(0.014)} material={mats.trim} position={[-0.03, -0.02, 0]} rotation={[0, 0, -0.3]} scale={[0.09, 0.045, 0.055]} />
            <mesh geometry={geo.softBox(0.028)} material={mats.body} position={[-0.1, 0.015, 0]} scale={[0.15, 0.092, 0.1]} castShadow />
            <mesh geometry={geo.plane()} material={mats.mirror} position={[-0.1, 0.015, -0.052]} rotation={[0, Math.PI, 0]} scale={[0.125, 0.072, 1]} />
            <mesh geometry={geo.box()} material={mats.amberMarker} position={[-0.11, 0.012, 0.052]} scale={[0.11, 0.014, 0.012]} />
          </group>
        </group>
      </group>

      {/* 10-spoke machined 17" Corolla alloy wheels, vented brake rotors & calipers */}
      {wheelPositions.map((p, i) => {
        const side = p[0] >= 0 ? 1 : -1
        return (
          <group key={i} position={[p[0], 0.335, p[1]]} rotation={[0, 0, Math.PI / 2]}>
            <mesh geometry={geo.cylinder(22)} material={mats.tyre} scale={[0.67, 0.22, 0.67]} castShadow />
            <mesh geometry={geo.cylinder(16)} material={mats.trim} scale={[0.46, 0.225, 0.46]} />
            <mesh geometry={geo.cylinder(16)} material={mats.rotor} position={[0, side * -0.015, 0]} scale={[0.34, 0.035, 0.34]} />
            <mesh geometry={geo.softBox(0.015)} material={mats.caliper} position={[0.05, side * -0.02, -0.11]} scale={[0.11, 0.065, 0.075]} />
            <mesh geometry={geo.torus(20)} material={mats.alloy} position={[0, side * -0.108, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.46, 0.46, 0.16]} />
            <mesh geometry={geo.cylinder(14)} material={mats.alloy} position={[0, side * -0.088, 0]} scale={[0.125, 0.065, 0.125]} />
            <mesh geometry={geo.cylinder(12)} material={mats.chrome} position={[0, side * -0.112, 0]} scale={[0.068, 0.022, 0.068]} />
            {[0, 1, 2, 3, 4].map((sector) => {
              const baseAngle = (sector / 5) * Math.PI * 2
              return [-0.17, 0.17].map((offset, k) => {
                const a = baseAngle + offset
                return (
                  <mesh
                    key={`${sector}-${k}`}
                    geometry={geo.box()}
                    material={mats.alloy}
                    position={[Math.cos(a) * 0.132, side * -0.104, Math.sin(a) * 0.132]}
                    rotation={[0, -a + offset * 0.38, 0]}
                    scale={[0.19, 0.022, 0.022]}
                  />
                )
              })
            })}
          </group>
        )
      })}
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * The other character — seated, inside the car
 * ──────────────────────────────────────────────────────────────────────────── */

export const SeatedPerson = memo(function SeatedPerson({
  position,
  rotation = 0,
  /** 0 = facing forward, 1 = turned toward the passenger seat. */
  turnToward = 0,
  /** 0 = neutral, 1 = a small settled smile. */
  warmth = 0,
  /** Render downward calves & shoes/boots for open outdoor benches. */
  showLegs = false,
}: {
  position: [number, number, number]
  rotation?: number
  turnToward?: number
  warmth?: number
  showLegs?: boolean
}) {
  const head = useRef<THREE.Group>(null)
  const torso = useRef<THREE.Group>(null)
  const eyes = useRef<THREE.Group>(null)
  const mouth = useRef<THREE.Group>(null)
  const turn = useRef(0)
  const smile = useRef(0)
  const blink = useRef({ next: 2.8, age: 1 })

  const wavyHairGeos = useMemo(() => buildSeatedWavyHairGeometries(), [])
  useLayoutEffect(
    () => () => {
      wavyHairGeos.mainGeo.dispose()
      wavyHairGeos.shadowGeo.dispose()
    },
    [wavyHairGeos],
  )

  const mats = useMemo(
    () => ({
      skin: storybook({ color: PERSON.skin, roughness: 0.92, rim: 0.24 }),
      hair: storybook({ color: PERSON.hair, roughness: 0.85, rim: 0.4 }),
      hairShadow: storybook({ color: PERSON.hairShadow, roughness: 0.88, rim: 0.24 }),
      shirt: storybook({ color: PERSON.shirt, roughness: 0.95, rim: 0.3 }),
      jacket: storybook({ color: PERSON.jacket, roughness: 0.92, rim: 0.34, gradient: 0.26 }),
      pants: storybook({ color: '#242e3d', roughness: 0.94, rim: 0.22, gradient: 0.22 }),
      shoes: storybook({ color: '#3b281e', roughness: 0.78, rim: 0.24 }),
      eye: storybook({ color: '#2e2320', roughness: 0.5, rim: 0 }),
      mouth: storybook({ color: '#5d3732', roughness: 0.82, rim: 0.08 }),
      glasses: storybook({ color: PERSON.glassesColor, roughness: 0.3, metalness: 0.4, rim: 0.6 }),
      facial: storybook({ color: PERSON.facialHairColor, roughness: 0.92, rim: 0.14 }),
    }),
    [],
  )

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime
    const cycle = (t + 4.2) % 21
    const roadGlance =
      cycle < 4.6
        ? 1
        : cycle < 6.4
          ? 1 - (cycle - 4.6) / 1.8
          : cycle > 18.5
            ? (cycle - 18.5) / 2.5
            : 0
    const targetTurn = turnToward * (1 - roadGlance * 0.72)
    turn.current += (targetTurn - turn.current) * Math.min(1, dt * 1.65)
    smile.current += (warmth - smile.current) * Math.min(1, dt * 1.1)

    if (head.current) {
      head.current.rotation.y = turn.current * 0.85 + Math.sin(t * 0.31) * 0.018
      head.current.rotation.x = Math.sin(t * 0.43) * 0.014 - turn.current * 0.05
    }
    if (torso.current) {
      torso.current.rotation.y = turn.current * 0.28
      torso.current.rotation.z = Math.sin(t * 0.13 + 1.4) * 0.009
      torso.current.position.y = Math.sin(t * 0.17 + 0.8) * 0.006
      // breathing
      torso.current.scale.y = 1 + Math.sin(t * 1.1) * 0.008
    }

    const b = blink.current
    if (b.age < 0.16) {
      b.age += dt
    } else {
      b.next -= dt
      if (b.next <= 0) {
        b.age = 0
        b.next = 2.7 + ((Math.sin(t * 12.7) + 1) * 0.5) * 3.9
      }
    }
    if (eyes.current) {
      const close = b.age < 0.16 ? Math.sin((b.age / 0.16) * Math.PI) : 0
      eyes.current.scale.y = Math.max(0.08, 1 - close * 0.94)
      eyes.current.position.x = roadGlance * 0.012
    }
    if (mouth.current) {
      mouth.current.scale.y = 0.45 + smile.current * 0.9
      mouth.current.position.y = -0.115 + smile.current * 0.008
    }
  })

  const outer = PERSON.wearsJacket ? mats.jacket : mats.shirt

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <group ref={torso}>
        {/* seated torso */}
        <mesh geometry={geo.capsule(10)} material={outer} position={[0, 0.3, 0]} scale={[0.34, 0.26, 0.28]} castShadow />
        {PERSON.wearsJacket && (
          <mesh geometry={geo.capsule(10)} material={mats.shirt} position={[0, 0.28, 0.06]} scale={[0.2, 0.22, 0.2]} />
        )}
        {/* thighs, going forward */}
        {[-0.14, 0.14].map((x) => (
          <mesh
            key={x}
            geometry={geo.capsule(7)}
            material={showLegs ? mats.pants : outer}
            position={[x, 0.06, 0.26]}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[0.12, 0.24, 0.12]}
          />
        ))}
        {/* arms & hands resting comfortably on lap */}
        {[-0.28, 0.28].map((x) => (
          <mesh key={x} geometry={geo.capsule(8)} material={outer} position={[x, 0.22, 0.11]} rotation={[0.78, 0, x < 0 ? 0.16 : -0.16]} scale={[0.088, 0.19, 0.088]} />
        ))}
        {[-0.2, 0.2].map((x) => (
          <mesh key={`h${x}`} geometry={geo.softBox(0.025)} material={mats.skin} position={[x, 0.12, 0.25]} rotation={[0.22, 0, 0]} scale={[0.075, 0.055, 0.095]} />
        ))}

        {/* head */}
        <group ref={head} position={[0, 0.66, 0]}>
          <mesh geometry={geo.cylinder(8)} material={mats.skin} position={[0, -0.12, 0]} scale={[0.08, 0.14, 0.08]} />
          <mesh geometry={geo.sphere(18)} material={mats.skin} scale={[0.4, 0.44, 0.4]} castShadow />
          {PERSON.hairStyle === 'buzzed' ? (
            <mesh geometry={geo.sphere(16)} material={mats.hair} position={[0, 0.05, -0.02]} scale={[0.41, 0.42, 0.41]} castShadow />
          ) : (
            <group>
              {/* Big messy wavy multi-part 3D hair sculpt: full brow/temple hairline under-shell, billowy crown lobes, finer S-wave curls, tousled bangs & shaggy nape */}
              <mesh geometry={geo.sphere(16)} material={mats.hair} position={[0, 0.084, -0.014]} scale={[0.465, 0.36, 0.465]} castShadow />
              <mesh geometry={geo.sphere(14)} material={mats.hairShadow} position={[0, 0.118, 0.065]} scale={[0.37, 0.21, 0.28]} />
              <mesh geometry={geo.sphere(12)} material={mats.hair} position={[-0.145, 0.078, 0.052]} rotation={[0, 0.28, 0.16]} scale={[0.14, 0.19, 0.18]} />
              <mesh geometry={geo.sphere(12)} material={mats.hair} position={[0.145, 0.078, 0.052]} rotation={[0, -0.28, -0.16]} scale={[0.14, 0.19, 0.18]} />
              <mesh geometry={geo.blob()} material={mats.hairShadow} position={[0, 0.125, -0.08]} scale={[0.44, 0.25, 0.42]} />
              {[
                [-0.08, 0.175, 0.02, 0.22, 0.15, 0.23, 0.1, -0.2, 0.18],
                [0.09, 0.17, 0.01, 0.23, 0.15, 0.22, -0.08, 0.2, -0.18],
                [0.0, 0.185, -0.06, 0.26, 0.14, 0.24, -0.12, 0, 0.06],
                [-0.14, 0.115, -0.04, 0.18, 0.17, 0.22, 0, 0.15, 0.24],
                [0.14, 0.112, -0.04, 0.18, 0.17, 0.22, 0, -0.15, -0.24],
                [-0.08, -0.085, -0.175, 0.16, 0.17, 0.14, 0.24, -0.2, 0.1],
                [0.08, -0.085, -0.175, 0.16, 0.17, 0.14, 0.24, 0.2, -0.1],
                [0.0, -0.125, -0.185, 0.19, 0.15, 0.13, 0.3, 0, 0],
              ].map(([px, py, pz, sx, sy, sz, rx, ry, rz], idx) => (
                <mesh
                  key={`hlobe-${idx}`}
                  geometry={geo.blob()}
                  material={idx % 2 === 0 ? mats.hair : mats.hairShadow}
                  position={[px, py, pz]}
                  rotation={[rx, ry, rz]}
                  scale={[sx, sy, sz]}
                  castShadow
                />
              ))}
              <mesh geometry={wavyHairGeos.mainGeo} material={mats.hair} castShadow />
              <mesh geometry={wavyHairGeos.shadowGeo} material={mats.hairShadow} castShadow />
            </group>
          )}
          {/* Eyes blink on their own uneven clock. Head motion handles the rare
              look toward the road; eye motion stays almost imperceptible. */}
          <group ref={eyes}>
            <mesh geometry={geo.sphere(8)} material={mats.eye} position={[0.105, 0.01, 0.19]} scale={[0.05, 0.055, 0.03]} />
            <mesh geometry={geo.sphere(8)} material={mats.eye} position={[-0.105, 0.01, 0.19]} scale={[0.05, 0.055, 0.03]} />
          </group>
          <group ref={mouth} position={[0, -0.115, 0.205]}>
            <mesh geometry={geo.box()} material={mats.mouth} position={[-0.028, 0, 0]} rotation={[0, 0, -0.2]} scale={[0.065, 0.012, 0.018]} />
            <mesh geometry={geo.box()} material={mats.mouth} position={[0.028, 0, 0]} rotation={[0, 0, 0.2]} scale={[0.065, 0.012, 0.018]} />
          </group>
          {PERSON.glasses && (
            <group position={[0, 0.01, 0.2]}>
              {[-0.105, 0.105].map((x) => (
                <mesh key={x} geometry={geo.torus(12)} material={mats.glasses} position={[x, 0, 0]} scale={[0.17, 0.17, 0.5]} />
              ))}
              <mesh geometry={geo.box()} material={mats.glasses} scale={[0.08, 0.012, 0.012]} />
            </group>
          )}
          {PERSON.facialHair && (
            <group>
              {/* Chin beard cradle snug to lower jaw & chin */}
              <mesh geometry={geo.sphere(12)} material={mats.facial} position={[0, -0.158, 0.112]} scale={[0.165, 0.082, 0.084]} />
              <mesh geometry={geo.sphere(10)} material={mats.facial} position={[0, -0.192, 0.096]} scale={[0.135, 0.056, 0.082]} />
              {/* Lower jawline straps strictly below upper cheek */}
              {[-0.122, 0.122].map((x) => (
                <mesh
                  key={`jaw-${x}`}
                  geometry={geo.softBox(0.016)}
                  material={mats.facial}
                  position={[x, -0.142, 0.076]}
                  rotation={[0.42, x > 0 ? 0.52 : -0.52, x > 0 ? -0.34 : 0.34]}
                  scale={[0.03, 0.048, 0.13]}
                />
              ))}
              {/* Slim ear/temple sideburns connecting hairline to jaw */}
              {[-0.191, 0.191].map((x) => (
                <mesh
                  key={`burn-${x}`}
                  geometry={geo.softBox(0.01)}
                  material={mats.facial}
                  position={[x, -0.058, 0.016]}
                  rotation={[0.14, 0, x < 0 ? 0.12 : -0.12]}
                  scale={[0.022, 0.102, 0.032]}
                />
              ))}
              {/* Trimmed mustache & soul patch */}
              {[-0.034, 0.034].map((x) => (
                <mesh
                  key={`stache-${x}`}
                  geometry={geo.softBox(0.01)}
                  material={mats.facial}
                  position={[x, -0.093, 0.186]}
                  rotation={[0, x > 0 ? -0.18 : 0.18, x < 0 ? 0.22 : -0.22]}
                  scale={[0.062, 0.018, 0.024]}
                />
              ))}
              <mesh geometry={geo.softBox(0.008)} material={mats.facial} position={[0, -0.134, 0.168]} scale={[0.028, 0.024, 0.02]} />
            </group>
          )}
        </group>
      </group>
      {showLegs && (
        <group>
          {[-0.14, 0.14].map((x) => (
            <group key={`leg-${x}`}>
              <mesh
                geometry={geo.capsule(7)}
                material={mats.pants}
                position={[x, -0.17, 0.42]}
                rotation={[-0.06, 0, 0]}
                scale={[0.105, 0.21, 0.105]}
                castShadow
              />
              <mesh
                geometry={geo.softBox(0.04)}
                material={mats.shoes}
                position={[x, -0.43, 0.47]}
                scale={[0.12, 0.11, 0.23]}
                castShadow
              />
            </group>
          ))}
        </group>
      )}
    </group>
  )
})


/* ────────────────────────────────────────────────────────────────────────────
 * A figure with no features — a shape the light does not land on.
 * Used once, outside the cottage. It approaches, speaks, and is gone.
 * ──────────────────────────────────────────────────────────────────────────── */

export const Silhouette = memo(function Silhouette({
  position,
  rotation = 0,
  /** 0 = not there, 1 = fully present. */
  presence = 1,
  /** Walks toward this point as `presence` rises. */
  approachFrom = 0,
  scale = 1,
}: {
  position: [number, number, number]
  rotation?: number
  presence?: number
  approachFrom?: number
  scale?: number
}) {
  const root = useRef<THREE.Group>(null)
  const body = useRef<THREE.Group>(null)
  const shown = useRef(0)

  /**
   * Unlit black, with a cool rim along its edge.
   *
   * A pure `#05050a` figure was the original art direction and it was invisible:
   * once the chapters went properly moonlit there was nothing for near-black to
   * be darker *than*, so the beat played to an empty yard. The rim is the fix —
   * a thin cold edge where the surface turns away from the camera, which is what
   * moonlight actually does to a person standing in the dark. The interior stays
   * absolutely featureless, so it still reads as an absence rather than a body.
   */
  const mat = useMemo(() => {
    const m = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#05050a'),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: true,
    })
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vSilN;
           varying vec3 vSilV;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vec4 silWorld = modelMatrix * vec4( transformed, 1.0 );
           vSilN = normalize( mat3( modelMatrix ) * normal );
           vSilV = normalize( cameraPosition - silWorld.xyz );`,
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vSilN;
           varying vec3 vSilV;`,
        )
        .replace(
          '#include <fog_fragment>',
          `{
             float silRim = pow( 1.0 - clamp( dot( normalize( vSilN ), normalize( vSilV ) ), 0.0, 1.0 ), 3.4 );
             gl_FragColor.rgb += vec3( 0.34, 0.4, 0.56 ) * silRim * 0.85;
           }
           #include <fog_fragment>`,
        )
    }
    m.customProgramCacheKey = () => 'silhouette-rim'
    return m
  }, [])
  useLayoutEffect(() => () => mat.dispose(), [mat])

  useFrame((state, dt) => {
    shown.current += (presence - shown.current) * Math.min(1, dt * 1.6)
    mat.opacity = shown.current * 0.94

    const g = root.current
    if (g) {
      // Drifts in from further back as it becomes present.
      g.position.set(
        position[0],
        position[1],
        position[2] - approachFrom * (1 - shown.current),
      )
      g.rotation.y = rotation
      g.visible = shown.current > 0.01
    }
    if (body.current) {
      const t = state.clock.elapsedTime
      // Barely breathing. Just enough that it is not a statue.
      body.current.position.y = Math.sin(t * 0.9) * 0.015
      body.current.rotation.z = Math.sin(t * 0.45) * 0.012
    }
  })

  return (
    <group ref={root} position={position} rotation={[0, rotation, 0]} scale={scale}>
      <group ref={body}>
        <mesh geometry={geo.capsule(10)} material={mat} position={[0, 0.78, 0]} scale={[0.26, 0.3, 0.22]} />
        <mesh geometry={geo.sphere(16)} material={mat} position={[0, 1.32, 0]} scale={[0.34, 0.38, 0.33]} />
        {[-0.26, 0.26].map((x) => (
          <mesh key={x} geometry={geo.capsule(7)} material={mat} position={[x, 0.86, 0]} scale={[0.09, 0.2, 0.09]} />
        ))}
        {[-0.11, 0.11].map((x) => (
          <mesh key={`l${x}`} geometry={geo.capsule(7)} material={mat} position={[x, 0.3, 0]} scale={[0.1, 0.22, 0.1]} />
        ))}
      </group>
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * A wooden park sign.
 * ──────────────────────────────────────────────────────────────────────────── */

export const ParkSign = memo(function ParkSign({
  position,
  rotation = 0,
  scale = 1,
  wood = '#6b5039',
  face = '#c9b088',
  text = '',
  lit = false,
  lightColor = '#ffd29a',
}: {
  position: [number, number, number]
  rotation?: number
  scale?: number
  wood?: string
  face?: string
  /** Carved into the board. Drawn to a canvas, so no font file is fetched. */
  text?: string
  /** A small local lamp for signs that must remain readable after dark. */
  lit?: boolean
  lightColor?: string
}) {
  // The lettering is painted into a CanvasTexture with the same system serif the
  // interface uses. No loader, no network, no font asset.
  const lettering = useMemo(() => {
    if (!text) return null
    const c = document.createElement('canvas')
    c.width = 1024
    c.height = 256
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = face
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.fillStyle = '#4a3524'
    ctx.font = "600 104px ui-serif, 'Iowan Old Style', Palatino, Georgia, serif"
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, c.width / 2, c.height / 2 + 4)
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 4
    return tex
  }, [text, face])

  useLayoutEffect(() => () => lettering?.dispose(), [lettering])

  const mats = useMemo(
    () => ({
      post: storybook({ color: wood, roughness: 0.95, rim: 0.26 }),
      face: storybook({ color: face, roughness: 0.94, rim: 0.4, gradient: 0.24 }),
      lamp: storybook({ color: '#3f3830', roughness: 0.62, metalness: 0.25, rim: 0.3 }),
      bulb: glow(lightColor, 0.74),
    }),
    [wood, face, lightColor],
  )

  const boardMat = useMemo(() => {
    if (!lettering) return null
    return new THREE.MeshStandardMaterial({
      map: lettering,
      roughness: 0.94,
      metalness: 0,
      emissive: lit ? new THREE.Color(lightColor) : new THREE.Color(0x000000),
      emissiveMap: lit ? lettering : null,
      emissiveIntensity: lit ? 0.38 : 0,
    })
  }, [lettering, lit, lightColor])
  useLayoutEffect(() => () => boardMat?.dispose(), [boardMat])
  useColliders(
    () => [{ kind: 'circle', x: position[0], z: position[2], r: 0.5 * scale }],
    [position[0], position[2], scale],
  )
  return (
    <group position={position} rotation={[0, rotation, 0]} scale={scale}>
      {[-0.75, 0.75].map((x) => (
        <mesh key={x} geometry={geo.cylinder(7)} material={mats.post} position={[x, 0.85, 0]} scale={[0.13, 1.7, 0.13]} castShadow />
      ))}
      <mesh geometry={geo.softBox(0.05)} material={mats.face} position={[0, 1.5, 0]} scale={[2.0, 0.72, 0.12]} castShadow receiveShadow />
      {/* a routed border, which is what makes it read as a park sign */}
      <mesh geometry={geo.softBox(0.04)} material={mats.post} position={[0, 1.5, 0.07]} scale={[1.82, 0.56, 0.02]} />
      <mesh
        geometry={geo.plane()}
        material={boardMat ?? mats.face}
        position={[0, 1.5, 0.086]}
        scale={[1.7, 0.44, 1]}
      />
      <mesh geometry={geo.cone(6)} material={mats.post} position={[0, 1.95, 0]} scale={[0.36, 0.22, 0.16]} />
      {lit ? (
        <>
          <mesh
            geometry={geo.cylinder(6)}
            material={mats.lamp}
            position={[0, 2.14, 0.28]}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[0.035, 0.42, 0.035]}
          />
          <mesh
            geometry={geo.sphere(8)}
            material={mats.bulb}
            position={[0, 2.14, 0.69]}
            scale={0.09}
          />
          <Glint position={[0, 2.14, 0.69]} color={lightColor} size={0.95} intensity={0.72} />
        </>
      ) : null}
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Set dressing
 *
 * Three props that do most of the work of making an outdoor space look inhabited
 * rather than staged: a strung line of bulbs overhead, something to gather
 * around, and something that tells you where you are. All share the cached
 * geometry and instance their repeated parts, so each is one or two draw calls.
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * A catenary of small bulbs between two points.
 *
 * The sag is the whole effect: a straight line of lights reads as a diagram, a
 * hanging one reads as something somebody put up. Bulbs are instanced, so a
 * hundred of them across a square cost one draw call plus the two posts.
 */
const BULB_HALO_VERT = /* glsl */ `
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

const BULB_HALO_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    vec2 d = vUv * 2.0 - 1.0;
    float r = length( d );
    if ( r > 1.0 ) discard;
    float radial = exp( -r * r * 4.6 ) * ( 1.0 - smoothstep( 0.65, 1.0, r ) );
    float crossGlint = ( exp( -abs( d.x ) * 14.0 ) * exp( -abs( d.y ) * 3.8 )
      + exp( -abs( d.y ) * 14.0 ) * exp( -abs( d.x ) * 3.8 ) ) * 0.24;
    float a = ( radial + crossGlint ) * uOpacity;
    if ( a <= 0.002 ) discard;
    gl_FragColor = vec4( mix( uColor, vec3( 1.0, 0.96, 0.88 ), radial * 0.35 ), a );
  }
`

export const StringLights = memo(function StringLights({
  from,
  to,
  height = 4.2,
  sag = 0.9,
  count = 11,
  color = '#ffc98a',
  lit = true,
  posts = true,
}: {
  from: [number, number]
  to: [number, number]
  /** Height of both ends above ground. */
  height?: number
  /** How far the middle of the line droops below the ends. */
  sag?: number
  count?: number
  color?: string
  lit?: boolean
  /** Draw a supporting post at each end. Off when hanging between buildings. */
  posts?: boolean
}) {
  const bulbs = useRef<THREE.InstancedMesh>(null)
  const bulbHalos = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const mats = useMemo(
    () => ({
      wire: storybook({ color: '#2a2620', roughness: 0.9, rim: 0.1 }),
      post: storybook({ color: '#6b5039', roughness: 0.94, rim: 0.28 }),
      bulb: glow(color, lit ? 1 : 0.22, false),
    }),
    [color, lit],
  )
  const bulbHaloMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: BULB_HALO_VERT,
        fragmentShader: BULB_HALO_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color(color) },
          uOpacity: { value: 0.42 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [color],
  )
  useLayoutEffect(() => () => bulbHaloMat.dispose(), [bulbHaloMat])

  /** Points along the curve, plus the short wire segments that join them. */
  const { points, segments } = useMemo(() => {
    const pts: THREE.Vector3[] = []
    for (let i = 0; i < count; i++) {
      const k = count === 1 ? 0.5 : i / (count - 1)
      // A parabola is indistinguishable from a catenary at this scale and is
      // one multiply instead of a cosh.
      const droop = sag * 4 * k * (1 - k)
      pts.push(
        new THREE.Vector3(
          from[0] + (to[0] - from[0]) * k,
          height - droop,
          from[1] + (to[1] - from[1]) * k,
        ),
      )
    }
    const segs = pts.slice(0, -1).map((p, i) => {
      const q = pts[i + 1]
      const mid = p.clone().lerp(q, 0.5)
      return { mid, len: p.distanceTo(q), dir: q.clone().sub(p).normalize() }
    })
    return { points: pts, segments: segs }
  }, [from, to, height, sag, count])

  useLayoutEffect(() => {
    const mesh = bulbs.current
    if (!mesh) return
    points.forEach((p, i) => {
      dummy.position.set(p.x, p.y - 0.1, p.z)
      dummy.rotation.set(0, 0, 0)
      // Alternate sizes so the line has a rhythm instead of a beat.
      dummy.scale.setScalar(i % 2 === 0 ? 0.13 : 0.1)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()

    const halos = bulbHalos.current
    if (halos) {
      points.forEach((p, i) => {
        dummy.position.set(p.x, p.y - 0.1, p.z)
        dummy.rotation.set(0, 0, 0)
        dummy.scale.setScalar(i % 2 === 0 ? 0.72 : 0.56)
        dummy.updateMatrix()
        halos.setMatrixAt(i, dummy.matrix)
      })
      halos.instanceMatrix.needsUpdate = true
      halos.computeBoundingSphere()
    }
  }, [dummy, points, lit])

  useFrame((state) => {
    if (!lit) return
    const t = state.clock.elapsedTime
    bulbHaloMat.uniforms.uOpacity.value = 0.36 + 0.08 * Math.sin(t * 1.45 + from[0] * 0.7)
  })

  const up = useMemo(() => new THREE.Vector3(0, 1, 0), [])

  return (
    <group>
      {segments.map((s, i) => (
        <mesh
          key={i}
          geometry={geo.cylinder(5)}
          material={mats.wire}
          position={[s.mid.x, s.mid.y, s.mid.z]}
          quaternion={new THREE.Quaternion().setFromUnitVectors(up, s.dir)}
          scale={[0.018, s.len, 0.018]}
        />
      ))}
      <instancedMesh
        ref={bulbs}
        args={[undefined, undefined, points.length]}
        geometry={geo.sphere(8)}
        material={mats.bulb}
        frustumCulled={false}
      />
      {lit ? (
        <instancedMesh
          ref={bulbHalos}
          args={[undefined, undefined, points.length]}
          geometry={geo.plane()}
          material={bulbHaloMat}
          frustumCulled={false}
          renderOrder={11}
        />
      ) : null}
      {lit ? (
        <pointLight
          color={color}
          intensity={5}
          distance={14}
          decay={2}
          position={[(from[0] + to[0]) / 2, height - sag, (from[1] + to[1]) / 2]}
        />
      ) : null}
      {posts
        ? ([from, to] as [number, number][]).map((p, i) => (
            <mesh
              key={`post-${i}`}
              geometry={geo.cylinder(7)}
              material={mats.post}
              position={[p[0], height / 2, p[1]]}
              scale={[0.09, height, 0.09]}
              castShadow
            />
          ))
        : null}
    </group>
  )
})

const WELL_WATER_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const WELL_WATER_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length( p );
    if ( r > 1.0 ) discard;
    vec3 viewDir = normalize( cameraPosition - vWorld );
    float fres = pow( 1.0 - clamp( viewDir.y, 0.0, 1.0 ), 2.4 );

    // Concentric stone-rim ripples + fine animated glint caustics.
    float ripple = sin( r * 22.0 - uTime * 1.9 ) * 0.5 + 0.5;
    float rimRing = smoothstep( 0.62, 0.96, r ) * ( 0.45 + 0.55 * sin( r * 28.0 - uTime * 2.4 ) );
    float sparkle = sin( p.x * 16.0 + uTime * 2.1 ) * sin( p.y * 15.0 - uTime * 1.7 );
    sparkle = smoothstep( 0.62, 1.0, sparkle );

    vec3 deepCol = vec3( 0.06, 0.11, 0.17 );
    vec3 skyTint = vec3( 0.38, 0.52, 0.68 );
    vec3 col = mix( deepCol, skyTint, fres * 0.52 + ripple * 0.08 );
    col += vec3( 0.92, 0.96, 1.0 ) * ( sparkle * 0.34 + rimRing * 0.14 );
    gl_FragColor = vec4( col, 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

/** A low stone well. Something for a square to be arranged around. */
export const Well = memo(function Well({
  position,
  rotation = 0,
}: {
  position: [number, number, number]
  rotation?: number
}) {
  const mats = useMemo(
    () => ({
      stone: storybook({ color: '#9a9083', roughness: 0.98, rim: 0.22, gradient: 0.3 }),
      wood: storybook({ color: '#6b5039', roughness: 0.94, rim: 0.28 }),
      rope: storybook({ color: '#c9b48a', roughness: 1, rim: 0.2 }),
    }),
    [],
  )
  const waterMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: WELL_WATER_VERT,
        fragmentShader: WELL_WATER_FRAG,
        uniforms: { uTime: { value: 0 } },
      }),
    [],
  )
  useLayoutEffect(() => () => waterMat.dispose(), [waterMat])
  useFrame((state) => {
    waterMat.uniforms.uTime.value = state.clock.elapsedTime
  })

  useColliders(
    () => [{ kind: 'circle', x: position[0], z: position[2], r: 1.05 }],
    [position[0], position[2]],
  )

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={geo.cylinder(16)} material={mats.stone} position={[0, 0.42, 0]} scale={[1.9, 0.84, 1.9]} castShadow receiveShadow />
      {/* Shimmering dark water with shore-rim ripples and sky glint inside the shaft. */}
      <mesh
        geometry={geo.plane()}
        material={waterMat}
        position={[0, 0.61, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[1.5, 1.5, 1]}
      />
      <mesh geometry={geo.cylinder(16)} material={mats.stone} position={[0, 0.86, 0]} scale={[2.0, 0.14, 2.0]} castShadow />
      {/* Two uprights, a crossbeam, a winch and a bucket on a rope. */}
      {[-0.78, 0.78].map((x) => (
        <mesh key={x} geometry={geo.softBox(0.04)} material={mats.wood} position={[x, 1.7, 0]} scale={[0.14, 1.6, 0.14]} castShadow />
      ))}
      <mesh geometry={geo.softBox(0.05)} material={mats.wood} position={[0, 2.5, 0]} rotation={[0, 0, 0]} scale={[1.9, 0.16, 0.5]} castShadow />
      <mesh geometry={geo.cylinder(10)} material={mats.wood} position={[0, 2.24, 0]} rotation={[0, 0, Math.PI / 2]} scale={[0.11, 1.5, 0.11]} />
      <mesh geometry={geo.cylinder(5)} material={mats.rope} position={[0.3, 1.78, 0]} scale={[0.02, 0.9, 0.02]} />
      <mesh geometry={geo.cylinder(10)} material={mats.wood} position={[0.3, 1.24, 0]} scale={[0.26, 0.28, 0.26]} castShadow />
    </group>
  )
})

/**
 * A fingerpost. Arms point wherever the scene needs the player to look, and the
 * lettering is drawn to a canvas — the same trick `ParkSign` uses, so there is
 * still no font asset anywhere in the build.
 */
export const Signpost = memo(function Signpost({
  position,
  rotation = 0,
  arms,
  wood = '#6b5039',
  face = '#c9b088',
}: {
  position: [number, number, number]
  rotation?: number
  /** Each arm's text, its bearing in radians, and its height up the post. */
  arms: { text: string; angle: number; height: number }[]
  wood?: string
  face?: string
}) {
  const mats = useMemo(
    () => ({
      post: storybook({ color: wood, roughness: 0.94, rim: 0.3, gradient: 0.28 }),
      face: storybook({ color: face, roughness: 0.96, rim: 0.34 }),
    }),
    [wood, face],
  )

  const boards = useMemo(
    () =>
      arms.map((arm) => {
        const c = document.createElement('canvas')
        c.width = 256
        c.height = 64
        const ctx = c.getContext('2d')
        if (!ctx) return null
        ctx.fillStyle = face
        ctx.fillRect(0, 0, c.width, c.height)
        ctx.fillStyle = 'rgba(60, 42, 30, 0.86)'
        ctx.font = '600 30px ui-serif, Georgia, serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(arm.text, c.width / 2, c.height / 2 + 1)
        const tex = new THREE.CanvasTexture(c)
        tex.colorSpace = THREE.SRGBColorSpace
        tex.anisotropy = 4
        return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 })
      }),
    [arms, face],
  )

  useLayoutEffect(
    () => () => {
      boards.forEach((m) => {
        m?.map?.dispose()
        m?.dispose()
      })
    },
    [boards],
  )

  useColliders(
    () => [{ kind: 'circle', x: position[0], z: position[2], r: 0.28 }],
    [position[0], position[2]],
  )

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh geometry={geo.cylinder(8)} material={mats.post} position={[0, 1.3, 0]} scale={[0.16, 2.6, 0.16]} castShadow />
      <mesh geometry={geo.cone(8)} material={mats.post} position={[0, 2.68, 0]} scale={[0.26, 0.24, 0.26]} />
      {arms.map((arm, i) => (
        <group key={i} rotation={[0, arm.angle, 0]}>
          <mesh
            geometry={geo.softBox(0.04)}
            material={mats.face}
            position={[0.62, arm.height, 0]}
            scale={[1.16, 0.3, 0.06]}
            castShadow
          />
          {/* A pointed end, so it reads as directional at a glance. */}
          <mesh
            geometry={geo.cone(4)}
            material={mats.face}
            position={[1.26, arm.height, 0]}
            rotation={[0, 0, -Math.PI / 2]}
            scale={[0.3, 0.22, 0.06]}
          />
          {boards[i] ? (
            <mesh
              geometry={geo.plane()}
              material={boards[i]!}
              position={[0.62, arm.height, 0.032]}
              scale={[1.04, 0.22, 1]}
            />
          ) : null}
        </group>
      ))}
    </group>
  )
})

/**
 * A telegraph pole, optionally strung to the next one along.
 *
 * Wires are the cheapest way to make an empty road read as a road to somewhere:
 * they give the eye a line to follow into the distance and they imply a town at
 * the end of it. Each pole draws its own two spans as thin sagging cylinders,
 * built the same way `StringLights` builds its catenary.
 */
export const TelegraphPole = memo(function TelegraphPole({
  position,
  next,
  height = 7.4,
}: {
  position: [number, number, number]
  /** World position of the following pole, or null at the end of the line. */
  next: [number, number, number] | null
  height?: number
}) {
  const mats = useMemo(
    () => ({
      pole: storybook({ color: '#4a3f34', roughness: 0.96, rim: 0.24, gradient: 0.3 }),
      wire: storybook({ color: '#1d1a20', roughness: 0.9, rim: 0.08 }),
    }),
    [],
  )

  useColliders(
    () => [{ kind: 'circle', x: position[0], z: position[2], r: 0.3 }],
    [position[0], position[2]],
  )

  const up = useMemo(() => new THREE.Vector3(0, 1, 0), [])

  /** Two wires, each sagging, split into a few segments so the droop shows. */
  const spans = useMemo(() => {
    if (!next) return []
    const STEPS = 5
    const SAG = 0.85
    const out: { mid: THREE.Vector3; len: number; dir: THREE.Vector3 }[] = []
    for (const offset of [-0.62, 0.62]) {
      const a = new THREE.Vector3(position[0] + offset, position[1] + height - 0.5, position[2])
      const b = new THREE.Vector3(next[0] + offset, next[1] + height - 0.5, next[2])
      let prev = a.clone()
      for (let i = 1; i <= STEPS; i++) {
        const k = i / STEPS
        const p = a.clone().lerp(b, k)
        p.y -= SAG * 4 * k * (1 - k)
        out.push({
          mid: prev.clone().lerp(p, 0.5),
          len: prev.distanceTo(p),
          dir: p.clone().sub(prev).normalize(),
        })
        prev = p
      }
    }
    return out
  }, [position, next, height])

  return (
    <group>
      <mesh
        geometry={geo.cylinder(8)}
        material={mats.pole}
        position={[position[0], position[1] + height / 2, position[2]]}
        scale={[0.19, height, 0.19]}
        castShadow
      />
      {/* Crossarm, and the two insulator stubs the wires leave from. */}
      <mesh
        geometry={geo.softBox(0.04)}
        material={mats.pole}
        position={[position[0], position[1] + height - 0.5, position[2]]}
        scale={[1.5, 0.13, 0.13]}
        castShadow
      />
      {[-0.62, 0.62].map((x) => (
        <mesh
          key={x}
          geometry={geo.cylinder(6)}
          material={mats.pole}
          position={[position[0] + x, position[1] + height - 0.36, position[2]]}
          scale={[0.07, 0.2, 0.07]}
        />
      ))}
      {spans.map((s, i) => (
        <mesh
          key={i}
          geometry={geo.cylinder(4)}
          material={mats.wire}
          position={[s.mid.x, s.mid.y, s.mid.z]}
          quaternion={new THREE.Quaternion().setFromUnitVectors(up, s.dir)}
          scale={[0.022, s.len, 0.022]}
        />
      ))}
    </group>
  )
})

export { roundedBoxGeometry }
