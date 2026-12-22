import { useRef, useMemo, useState, useEffect, useCallback, useLayoutEffect, memo } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { geo, glow, storybook } from '../../utils/assets'
import { mulberry32, damp, dampAngle } from '../../utils/math'
import { useGame } from '../../store/gameStore'
import { runtime } from '../../store/runtime'
import { GIRL } from '../../content/characters'
import { WATCHER_MURMURS } from '../../content/whispers'
import { getDialogue } from '../../content/dialogue'
import { audio } from '../audio/audio'
import { Interactable } from '../../game/interactions/interactions'
import { useQualityProfile } from '../performance/useQualityProfile'

/**
 * Small living things.
 *
 * They exist so the world keeps moving when the player stands still. All of
 * them are idle-animated only — nothing here has AI, pathfinding or state.
 */

/* ── Biscuit ────────────────────────────────────────────────────────────────── */

export const BISCUIT_NAME = 'Biscuit'
export const COMET_NAME = 'Comet'
export type BiscuitBehavior = 'sleep' | 'fireflies'

/**
 * Seconds a greeted dog stays excited.
 *
 * Long enough that the tail is clearly going when the dialogue line is on
 * screen, short enough that he settles again before she has walked away.
 */
const DOG_GREET_SECONDS = 4.5

/**
 * Both dogs share one rig and one set of materials.
 *
 * Comet is not a second dog component — he is Biscuit's geometry with a white
 * coat, which is why `coat` exists. Two near-identical 40-mesh components would
 * be two shader programs and two material sets for a difference nobody can name.
 */
export type DogCoat = 'biscuit' | 'comet'

const biscuitMats = {
  brown: storybook({
    color: '#6b422b',
    roughness: 0.94,
    rim: 0.32,
    rimColor: '#dfb080',
    gradient: 0.3,
  }),
  black: storybook({
    color: '#211c1a',
    roughness: 0.92,
    rim: 0.24,
    rimColor: '#88766a',
    gradient: 0.22,
  }),
  eye: storybook({ color: '#0c0908', roughness: 0.14, metalness: 0.12, rim: 0.45, rimColor: '#eef4ff' }),
  collar: storybook({ color: '#6b272c', roughness: 0.72, metalness: 0.08, rim: 0.25 }),
  tag: storybook({ color: '#d8b263', roughness: 0.26, metalness: 0.78, rim: 0.55, rimColor: '#fff2cc' }),
  firefly: glow('#ffd27a', 0.8, false),
  // Comet: white all over, warm rather than blue, so he reads as a dog in
  // moonlight and not as a ghost.
  white: storybook({
    color: '#e8e2d8',
    roughness: 0.93,
    rim: 0.36,
    rimColor: '#fff2dc',
    gradient: 0.28,
  }),
  whiteShade: storybook({
    color: '#cdc5b8',
    roughness: 0.93,
    rim: 0.28,
    rimColor: '#f2e6d2',
    gradient: 0.24,
  }),
}

interface DogLoftRow {
  z: number
  y: number
  rx: number
  ry: number
}

function buildLoftedMesh(rows: readonly DogLoftRow[], radialSegs = 16): THREE.BufferGeometry {
  const xyz: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const v = i / Math.max(1, rows.length - 1)
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2
      xyz.push(Math.sin(a) * r.rx, r.y + Math.cos(a) * r.ry, r.z)
      uv.push(j / radialSegs, v)
      if (i > 0 && j > 0) {
        const cur = i * (radialSegs + 1) + j
        const prev = (i - 1) * (radialSegs + 1) + j
        idx.push(prev - 1, cur - 1, cur, prev - 1, cur, prev)
      }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

function buildVerticalLoft(
  rows: readonly { y: number; z: number; rx: number; rz: number }[],
  radialSegs = 12,
): THREE.BufferGeometry {
  const xyz: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const v = i / Math.max(1, rows.length - 1)
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2
      xyz.push(Math.sin(a) * r.rx, r.y, r.z + Math.cos(a) * r.rz)
      uv.push(j / radialSegs, v)
      if (i > 0 && j > 0) {
        const cur = i * (radialSegs + 1) + j
        const prev = (i - 1) * (radialSegs + 1) + j
        idx.push(prev - 1, cur, cur - 1, prev - 1, prev, cur)
      }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

let cachedDogGeos: {
  torso: THREE.BufferGeometry
  saddle: THREE.BufferGeometry
  head: THREE.BufferGeometry
  muzzle: THREE.BufferGeometry
  ear: THREE.BufferGeometry
  leg: THREE.BufferGeometry
  paw: THREE.BufferGeometry
  tail: THREE.BufferGeometry
} | null = null

function getSculptedDogGeometries() {
  if (cachedDogGeos) return cachedDogGeos
  // Anatomical torso loft (rump z=-0.42 -> waist -> deep ribcage -> shoulder/neck base z=+0.41)
  const torso = buildLoftedMesh(
    [
      { z: -0.42, y: 0.01, rx: 0.004, ry: 0.004 },
      { z: -0.37, y: 0.015, rx: 0.135, ry: 0.135 },
      { z: -0.26, y: 0.025, rx: 0.195, ry: 0.195 },
      { z: -0.1, y: 0.005, rx: 0.18, ry: 0.165 }, // tucked waist
      { z: 0.1, y: -0.025, rx: 0.218, ry: 0.228 }, // deep ribcage
      { z: 0.26, y: 0.01, rx: 0.198, ry: 0.21 }, // muscular chest & withers
      { z: 0.37, y: 0.075, rx: 0.145, ry: 0.155 }, // neck base
      { z: 0.44, y: 0.14, rx: 0.095, ry: 0.105 },
      { z: 0.47, y: 0.175, rx: 0.005, ry: 0.005 },
    ],
    18,
  )
  // Saddle coat marking over shoulders/back
  const saddle = buildLoftedMesh(
    [
      { z: -0.22, y: 0.09, rx: 0.005, ry: 0.005 },
      { z: -0.14, y: 0.08, rx: 0.15, ry: 0.11 },
      { z: 0.04, y: 0.07, rx: 0.19, ry: 0.13 },
      { z: 0.22, y: 0.09, rx: 0.165, ry: 0.12 },
      { z: 0.32, y: 0.125, rx: 0.005, ry: 0.005 },
    ],
    14,
  )
  // Sculpted canine cranium with forehead stop & cheek taper
  const head = buildLoftedMesh(
    [
      { z: -0.17, y: 0.0, rx: 0.005, ry: 0.005 },
      { z: -0.13, y: 0.008, rx: 0.12, ry: 0.125 },
      { z: -0.02, y: 0.015, rx: 0.165, ry: 0.158 },
      { z: 0.08, y: 0.008, rx: 0.145, ry: 0.135 },
      { z: 0.16, y: -0.015, rx: 0.095, ry: 0.09 },
      { z: 0.2, y: -0.028, rx: 0.005, ry: 0.005 },
    ],
    16,
  )
  // Tapered muzzle from brow stop (z=+0.08) to black nose tip (z=+0.31)
  const muzzle = buildLoftedMesh(
    [
      { z: 0.06, y: -0.018, rx: 0.088, ry: 0.078 },
      { z: 0.15, y: -0.028, rx: 0.076, ry: 0.068 },
      { z: 0.24, y: -0.032, rx: 0.058, ry: 0.054 },
      { z: 0.3, y: -0.03, rx: 0.034, ry: 0.032 },
      { z: 0.315, y: -0.026, rx: 0.004, ry: 0.004 },
    ],
    14,
  )
  // Sculpted triangular Shepherd ear (ascending along +Y for outward normals)
  const ear = buildVerticalLoft(
    [
      { z: 0, y: -0.02, rx: 0.056, rz: 0.024 },
      { z: 0.01, y: 0.05, rx: 0.05, rz: 0.018 },
      { z: 0.016, y: 0.13, rx: 0.03, rz: 0.011 },
      { z: 0.02, y: 0.2, rx: 0.005, rz: 0.004 },
    ],
    10,
  )
  // Articulated anatomical limb tapering from ankle (-0.27) up to shoulder/thigh (+0.05)
  const leg = buildVerticalLoft(
    [
      { z: 0.02, y: -0.27, rx: 0.004, rz: 0.004 },
      { z: 0.016, y: -0.25, rx: 0.032, rz: 0.034 },
      { z: 0.012, y: -0.17, rx: 0.038, rz: 0.042 },
      { z: 0.006, y: -0.06, rx: 0.052, rz: 0.058 },
      { z: 0, y: 0.05, rx: 0.068, rz: 0.078 },
    ],
    12,
  )
  // Rounded paw
  const paw = new THREE.SphereGeometry(1, 10, 8)
  paw.scale(0.046, 0.028, 0.064)
  // Curved feathered tail
  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0.07, -0.12),
    new THREE.Vector3(0, 0.18, -0.22),
    new THREE.Vector3(0, 0.29, -0.26),
  ])
  const tail = new THREE.TubeGeometry(tailCurve, 12, 0.048, 8, false)
  const tailPos = tail.attributes.position
  const tTmp = new THREE.Vector3()
  for (let i = 0; i <= 12; i++) {
    const u = i / 12
    const c = tailCurve.getPointAt(u)
    const taper = 0.25 + 0.75 * Math.sin(Math.min(1, u * 0.85 + 0.15) * Math.PI * 0.78)
    for (let j = 0; j <= 8; j++) {
      const idx = i * 9 + j
      tTmp.fromBufferAttribute(tailPos, idx).sub(c).multiplyScalar(taper).add(c)
      tailPos.setXYZ(idx, tTmp.x, tTmp.y, tTmp.z)
    }
  }
  tail.computeVertexNormals()

  cachedDogGeos = { torso, saddle, head, muzzle, ear, leg, paw, tail }
  return cachedDogGeos
}

/**
 * Biscuit is background life, never an objective. Sleeping placements barely
 * breathe; firefly placements trace a small lazy loop around their anchor.
 * Geometry/materials come from shared caches and all motion mutates refs.
 */
export const Biscuit = memo(function Biscuit({
  position,
  rotation = 0,
  behavior = 'sleep',
  roamRadius = 1.25,
  seed = 0,
  groundHeight,
  coat = 'biscuit',
  name = BISCUIT_NAME,
  greeting = 0,
  registerToCompass = true,
}: {
  position: [number, number, number]
  rotation?: number
  behavior?: BiscuitBehavior
  roamRadius?: number
  seed?: number
  groundHeight?: (x: number, z: number) => number
  /** Which dog this is. Comet is the same rig in a white coat. */
  coat?: DogCoat
  /** His name, used by the interaction prompt. */
  name?: string
  /** Rises to 1 when she greets him and decays back down. */
  greeting?: number
  /** Set false on the second dog so the compass keeps pointing at Biscuit. */
  registerToCompass?: boolean
}) {
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const isComet = coat === 'comet'
  const fur = isComet ? biscuitMats.white : biscuitMats.brown
  const furDark = isComet ? biscuitMats.whiteShade : biscuitMats.black
  const greet = useRef(0)
  const root = useRef<THREE.Group>(null)
  const body = useRef<THREE.Group>(null)
  const head = useRef<THREE.Group>(null)
  const earL = useRef<THREE.Mesh>(null)
  const earR = useRef<THREE.Mesh>(null)
  const tail = useRef<THREE.Group>(null)
  const legs = useRef<THREE.Group[]>([])
  const fireflies = useRef<THREE.Group>(null)
  const headYaw = useRef(0)
  const headPitch = useRef(0)
  const phase = seed * 0.731

  /**
   * Tell the compass where he is.
   *
   * Still no marker, prompt, collider or gameplay effect — this is one vector so
   * the paper star can point him out to a player who wants to find him. He roams
   * at most a metre or two, so his anchor is close enough and costs one write per
   * mount rather than one per frame.
   */
  useLayoutEffect(() => {
    if (!registerToCompass) return
    runtime.biscuitPosition = new THREE.Vector3(...position)
    return () => {
      runtime.biscuitPosition = null
    }
  }, [position[0], position[1], position[2], registerToCompass])

  useFrame((state, rawDt) => {
    const dog = root.current
    if (!dog) return

    const motion = reduceMotion ? 0 : 1
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime

    // Greeting decays on its own clock so the caller only has to say "yes".
    greet.current = greeting > greet.current
      ? greeting
      : Math.max(0, greet.current - dt / DOG_GREET_SECONDS)
    const g = greet.current

    const px = runtime.playerPos.x - (position[0] + dog.position.x)
    const pz = runtime.playerPos.z - (position[2] + dog.position.z)
    const distToPlayer = Math.hypot(px, pz)
    const nearPlayer = distToPlayer < 6.5 ? Math.max(0, 1 - distToPlayer / 6.5) : 0

    if (behavior === 'sleep') {
      dog.position.set(0, 0, 0)
      dog.rotation.y = rotation
      // Warm, steady breathing with gentle chest expansion; perks up when she walks close or greets him.
      const breath = Math.sin(t * (0.85 + g * 2.4 + nearPlayer * 0.35) + phase)
      if (body.current) {
        body.current.scale.y = 1 + breath * (0.018 + g * 0.024) * motion
        body.current.scale.x = 1 - breath * (0.008 + g * 0.008) * motion
      }
      if (head.current) {
        let lookYaw = Math.sin(t * 0.24 + phase) * 0.09 * motion
        if (nearPlayer > 0.05 || g > 0.05) {
          let rel = Math.atan2(px, pz) - rotation
          while (rel > Math.PI) rel -= Math.PI * 2
          while (rel < -Math.PI) rel += Math.PI * 2
          const clampedRel = Math.max(-0.85, Math.min(0.85, rel))
          lookYaw = clampedRel * Math.min(1, nearPlayer * 1.15 + g)
        }
        const wantPitch = 0.18 - g * 0.34 - nearPlayer * 0.14
        headYaw.current = damp(headYaw.current, lookYaw, 3.2, dt)
        headPitch.current = damp(headPitch.current, wantPitch, 3.4, dt)
        head.current.rotation.y = headYaw.current
        head.current.rotation.x = headPitch.current
        head.current.rotation.z = -0.08 + Math.sin(t * 0.34 + phase) * 0.028 * motion + g * 0.08
      }
      // Occasional sleepy ear twitch & alert perk when she nears.
      const twitchCycle = Math.pow(Math.max(0, Math.sin(t * 0.92 + phase * 3.1)), 22) * motion
      const perk = (g * 0.22 + nearPlayer * 0.12) * motion
      if (earL.current) earL.current.rotation.z = 0.2 - perk - twitchCycle * 0.24
      if (earR.current) earR.current.rotation.z = -0.2 + perk + twitchCycle * 0.12
      if (tail.current) {
        tail.current.rotation.y =
          -0.3 + Math.sin(t * (0.28 + nearPlayer * 2.4 + g * 26) + phase) * (0.08 + nearPlayer * 0.14 + g * 0.58) * motion
      }
      return
    }

    const a = t * 0.22 * motion + phase
    const x = Math.sin(a) * roamRadius
    const z = Math.cos(a * 1.07) * roamRadius * 0.62
    const nextA = a + 0.015
    const nextX = Math.sin(nextA) * roamRadius
    const nextZ = Math.cos(nextA * 1.07) * roamRadius * 0.62
    const worldY = groundHeight?.(position[0] + x, position[2] + z) ?? position[1]

    dog.position.set(x, worldY - position[1], z)
    const heading = motion ? Math.atan2(nextX - x, nextZ - z) : rotation
    dog.rotation.y = heading
    if (body.current) {
      body.current.position.y = Math.sin(t * 3.1 + phase) * 0.016 * motion
      body.current.scale.y = 1 + Math.sin(t * 1.8 + phase) * 0.014 * motion
      body.current.rotation.z = Math.sin(t * 1.55 + phase) * 0.022 * motion
    }
    if (head.current) {
      let targetYaw = Math.sin(t * 0.85 + phase) * 0.22 * motion
      let targetPitch = -0.05 + Math.sin(t * 1.35 + phase) * 0.075 * motion
      if (nearPlayer > 0.25 || g > 0.05) {
        let rel = Math.atan2(px, pz) - heading
        while (rel > Math.PI) rel -= Math.PI * 2
        while (rel < -Math.PI) rel += Math.PI * 2
        const blend = Math.min(1, Math.max(g, (nearPlayer - 0.25) * 1.2))
        targetYaw = targetYaw * (1 - blend) + Math.max(-0.9, Math.min(0.9, rel)) * blend
        targetPitch = targetPitch * (1 - blend) - 0.14 * blend
      }
      headYaw.current = damp(headYaw.current, targetYaw, 4.5, dt)
      headPitch.current = damp(headPitch.current, targetPitch, 4.5, dt)
      head.current.rotation.x = headPitch.current
      head.current.rotation.y = headYaw.current
      head.current.rotation.z = Math.sin(t * 0.65 + phase) * 0.06 * motion
    }
    const earBounce = Math.sin(t * 3.1 + phase) * 0.08 * motion
    if (earL.current) earL.current.rotation.z = 0.2 - earBounce - g * 0.14
    if (earR.current) earR.current.rotation.z = -0.2 + earBounce + g * 0.14
    if (tail.current) {
      tail.current.rotation.x =
        -0.5 + Math.sin(t * (2.6 + g * 22) + phase) * (0.28 + g * 0.5) * motion
      tail.current.rotation.y = Math.cos(t * (3.2 + g * 14) + phase) * (0.14 + g * 0.24) * motion
    }
    legs.current.forEach((leg, i) => {
      leg.rotation.x = Math.sin(t * 3.1 + phase + (i % 2) * Math.PI) * 0.24 * motion
    })

    if (fireflies.current) {
      const ahead = a + 0.68
      fireflies.current.position.set(
        Math.sin(ahead) * roamRadius * 1.05,
        0.72 + Math.sin(t * 1.7 + phase) * 0.18 * motion,
        Math.cos(ahead * 1.07) * roamRadius * 0.68,
      )
      fireflies.current.scale.setScalar(0.86 + 0.24 * Math.sin(t * 3.6 + phase))
    }
  })

  const dogGeo = useMemo(() => getSculptedDogGeometries(), [])
  const sleeping = behavior === 'sleep'

  return (
    <group name={name} position={position}>
      <group ref={root} rotation={[0, rotation, 0]}>
        <group ref={body}>
          <group position={[0, sleeping ? 0.22 : 0.56, 0]}>
            <mesh geometry={dogGeo.torso} material={fur} castShadow receiveShadow />
            {/* Dark Shepherd saddle marking draped across his ribs and shoulders. */}
            <mesh geometry={dogGeo.saddle} material={furDark} castShadow />
            {/* Collar & glint ID tag at the neck base */}
            <mesh
              geometry={geo.torus(14)}
              material={biscuitMats.collar}
              position={[0, 0.08, 0.38]}
              rotation={[Math.PI * 0.36, 0, 0]}
              scale={[0.145, 0.155, 0.38]}
            />
            <mesh
              geometry={geo.sphere(8)}
              material={biscuitMats.tag}
              position={[0, -0.04, 0.46]}
              scale={[0.024, 0.028, 0.008]}
            />
          </group>

          <group
            ref={head}
            position={[0, sleeping ? 0.32 : 0.78, sleeping ? 0.46 : 0.44]}
            rotation={[sleeping ? 0.18 : 0, 0, sleeping ? -0.08 : 0]}
          >
            <mesh geometry={dogGeo.head} material={fur} castShadow />
            <mesh geometry={dogGeo.muzzle} material={furDark} castShadow />
            {[-0.125, 0.125].map((x) => (
              <mesh
                key={x}
                ref={x < 0 ? earL : earR}
                geometry={dogGeo.ear}
                material={furDark}
                position={[x, 0.11, -0.02]}
                rotation={[0.08, 0, x < 0 ? 0.2 : -0.2]}
                castShadow
              />
            ))}
            {[-0.072, 0.072].map((x) => (
              <mesh
                key={x}
                geometry={geo.sphere(8)}
                material={biscuitMats.eye}
                position={[x, 0.032, 0.135]}
                scale={[0.024, 0.026, 0.02]}
              />
            ))}
            {/* Wet leather nose tip */}
            <mesh
              geometry={geo.sphere(8)}
              material={biscuitMats.eye}
              position={[0, -0.025, 0.308]}
              scale={[0.038, 0.028, 0.025]}
            />
          </group>

          {(sleeping
            ? ([
                [-0.145, 0.07, 0.38],
                [0.145, 0.07, 0.38],
                [-0.175, 0.09, -0.26],
                [0.175, 0.09, -0.26],
              ] as [number, number, number][])
            : ([
                [-0.165, 0.36, 0.24],
                [0.165, 0.36, 0.24],
                [-0.17, 0.38, -0.26],
                [0.17, 0.38, -0.26],
              ] as [number, number, number][])).map(([x, y, z], i) => (
            <group
              key={i}
              ref={(node) => {
                if (node) legs.current[i] = node
              }}
              position={[x, y, z]}
            >
              <mesh
                geometry={dogGeo.leg}
                material={i > 1 ? furDark : fur}
                rotation={sleeping ? [-Math.PI / 2, 0, 0] : [0, 0, 0]}
                scale={[1, sleeping ? 0.85 : 1.32, 1]}
                castShadow
              />
              {!sleeping ? (
                <mesh
                  geometry={dogGeo.paw}
                  material={fur}
                  position={[0, -0.34, 0.03]}
                  castShadow
                />
              ) : null}
            </group>
          ))}

          <group ref={tail} position={[0, sleeping ? 0.24 : 0.61, -0.4]} rotation={[-0.45, -0.3, 0]}>
            <mesh geometry={dogGeo.tail} material={furDark} castShadow />
          </group>
        </group>
      </group>

      {behavior === 'fireflies' ? (
        <group ref={fireflies} position={[0, 0.72, 0.8]}>
          <mesh geometry={geo.sphere(6)} material={biscuitMats.firefly} scale={0.045} />
          <mesh geometry={geo.sphere(6)} material={biscuitMats.firefly} position={[0.22, 0.16, -0.12]} scale={0.028} />
        </group>
      ) : null}
    </group>
  )
})

/* ── Cat ─────────────────────────────────────────────────────────────────── */

export const Cat = memo(function Cat({
  position,
  rotation = 0,
  color = '#c99a63',
  /** Rises when petted. */
  content = 0,
  /** Metres she wanders from her anchor. 0 keeps her sitting still. */
  roamRadius = 2.6,
  seed = 0,
  groundHeight,
}: {
  position: [number, number, number]
  rotation?: number
  color?: string
  content?: number
  roamRadius?: number
  seed?: number
  groundHeight?: (x: number, z: number) => number
}) {
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const root = useRef<THREE.Group>(null)
  const tail = useRef<THREE.Group>(null)
  const head = useRef<THREE.Group>(null)
  const body = useRef<THREE.Group>(null)
  const phase = seed * 1.317
  const mats = useMemo(
    () => ({
      fur: storybook({ color, roughness: 0.95, rim: 0.45, rimColor: '#ffe6c0' }),
      dark: storybook({ color: '#4a3a2c', roughness: 0.9 }),
    }),
    [color],
  )

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const motion = reduceMotion ? 0 : 1

    // She wanders a slow figure-of-eight around her spot, and stops wandering
    // while she is being petted — a cat that walks off mid-scratch is a cat
    // nobody is petting.
    const g = root.current
    if (g && roamRadius > 0) {
      const settle = 1 - Math.min(1, content) * 0.92
      const a = t * 0.09 * motion * settle + phase
      const x = Math.sin(a) * roamRadius
      const z = Math.sin(a * 2) * roamRadius * 0.5
      const nx = Math.sin(a + 0.02) * roamRadius
      const nz = Math.sin((a + 0.02) * 2) * roamRadius * 0.5
      const worldY = groundHeight?.(position[0] + x, position[2] + z) ?? position[1]
      g.position.set(x, worldY - position[1], z)
      // Only turn while actually travelling, or she spins on the spot.
      if (motion && settle > 0.25) g.rotation.y = Math.atan2(nx - x, nz - z)
    }

    if (tail.current) tail.current.rotation.x = -0.6 + Math.sin(t * (1.1 + content * 1.4)) * (0.22 + content * 0.3)
    if (head.current) {
      head.current.rotation.y = Math.sin(t * 0.35) * 0.22
      head.current.rotation.z = content * 0.12
    }
    // The purr made visible: a fast shallow tremor through the body.
    if (body.current) {
      body.current.scale.y =
        1 + Math.sin(t * 1.4) * 0.014 + Math.sin(t * 34) * 0.006 * Math.min(1, content) * motion
    }
  })

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <group ref={root}>
      <group ref={body}>
        {/* loaf shape — sitting */}
        <mesh geometry={geo.capsule(9)} material={mats.fur} position={[0, 0.17, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.14, 0.16, 0.14]} castShadow />
        <group ref={head} position={[0, 0.3, 0.14]}>
          <mesh geometry={geo.sphere(12)} material={mats.fur} scale={[0.12, 0.11, 0.11]} castShadow />
          {[-0.06, 0.06].map((x) => (
            <mesh key={x} geometry={geo.cone(4)} material={mats.fur} position={[x, 0.09, -0.01]} scale={[0.06, 0.08, 0.04]} />
          ))}
          <mesh geometry={geo.sphere(6)} material={mats.dark} position={[0.045, 0.005, 0.1]} scale={[0.022, 0.026, 0.012]} />
          <mesh geometry={geo.sphere(6)} material={mats.dark} position={[-0.045, 0.005, 0.1]} scale={[0.022, 0.026, 0.012]} />
        </group>
        <group ref={tail} position={[0, 0.14, -0.16]}>
          <mesh geometry={geo.capsule(5)} material={mats.fur} position={[0, 0.06, -0.08]} rotation={[0.5, 0, 0]} scale={[0.03, 0.13, 0.03]} />
        </group>
      </group>
      </group>
    </group>
  )
})

/* ── Duck ────────────────────────────────────────────────────────────────── */

const RIPPLE_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec2 vUv;
  varying float vProgress;
  void main() {
    vUv = uv;
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    // Encode ring expansion progress in uniform XZ scale: 0.16 -> 1.35.
    float radius = length( m[0].xyz );
    vProgress = clamp( ( radius - 0.16 ) / 1.19, 0.0, 1.0 );
    vec4 mvPosition = viewMatrix * m * vec4( position, 1.0 );
    #include <fog_vertex>
    gl_Position = projectionMatrix * mvPosition;
  }
`

const RIPPLE_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform vec3 uColor;
  varying vec2 vUv;
  varying float vProgress;
  void main() {
    float r = length( ( vUv - 0.5 ) * 2.0 );
    // Crisp concentric ring peak that widens and softens as it expands outward.
    float thickness = mix( 0.14, 0.07, vProgress );
    float ring = 1.0 - smoothstep( 0.0, thickness, abs( r - 0.82 ) );
    float innerEcho = ( 1.0 - smoothstep( 0.0, 0.09, abs( r - 0.56 ) ) ) * 0.42;
    float fade = smoothstep( 0.0, 0.14, vProgress ) * pow( 1.0 - vProgress, 1.65 );
    float alpha = ( ring + innerEcho ) * fade * 0.48;
    if ( alpha <= 0.004 ) discard;
    gl_FragColor = vec4( uColor, alpha );
    #include <fog_fragment>
  }
`

export const Ducks = memo(function Ducks({
  path,
  count = 4,
  waterLevel = 0,
  speed = 0.018,
}: {
  /** Loop the ducks paddle around. */
  path: [number, number][]
  count?: number
  waterLevel?: number
  speed?: number
}) {
  const group = useRef<THREE.Group>(null)
  const refs = useRef<THREE.Group[]>([])
  const headRefs = useRef<THREE.Group[]>([])
  const rippleRef = useRef<THREE.InstancedMesh>(null)
  const rippleDummy = useMemo(() => new THREE.Object3D(), [])
  const ringsPerDuck = 3

  const mats = useMemo(
    () => ({
      body: storybook({ color: '#f2ede2', roughness: 0.95, rim: 0.45 }),
      head: storybook({ color: '#4f6b46', roughness: 0.9, rim: 0.4 }),
      bill: storybook({ color: '#e8b04a', roughness: 0.85, rim: 0.4 }),
    }),
    [],
  )

  const rippleGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(1, 1)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])
  const rippleMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: RIPPLE_VERT,
        fragmentShader: RIPPLE_FRAG,
        transparent: true,
        depthWrite: false,
        fog: true,
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          { uColor: { value: new THREE.Color('#dcebe8') } },
        ]),
      }),
    [],
  )
  useLayoutEffect(
    () => () => {
      rippleGeo.dispose()
      rippleMat.dispose()
    },
    [rippleGeo, rippleMat],
  )

  const sample = (t: number): [number, number] => {
    const n = path.length
    const f = ((t % 1) + 1) % 1
    const i = Math.floor(f * n)
    const j = (i + 1) % n
    const k = f * n - i
    return [
      path[i][0] + (path[j][0] - path[i][0]) * k,
      path[i][1] + (path[j][1] - path[i][1]) * k,
    ]
  }

  useFrame((state) => {
    const now = state.clock.elapsedTime
    const t = now * speed
    const rm = rippleRef.current
    for (let i = 0; i < count; i++) {
      const g = refs.current[i]
      if (!g) continue
      const at = t - i * 0.035
      const [x, z] = sample(at)
      const [nx, nz] = sample(at + 0.01)
      const heading = Math.atan2(nx - x, nz - z)
      g.position.set(x, waterLevel + 0.08 + Math.sin(now * 1.6 + i * 1.7) * 0.015, z)
      g.rotation.y = heading
      g.rotation.z = Math.sin(now * 2.1 + i * 1.9) * 0.045
      g.rotation.x = Math.cos(now * 1.4 + i) * 0.03

      const h = headRefs.current[i]
      if (h) {
        h.rotation.y = Math.sin(now * 0.65 + i * 2.3) * 0.34
        h.rotation.x = Math.sin(now * 1.15 + i * 1.1) * 0.1
      }

      if (rm) {
        for (let r = 0; r < ringsPerDuck; r++) {
          const cycle = (now * 0.36 + i * 0.27 + r / ringsPerDuck) % 1
          // Each ring stays anchored slightly behind the duck where it spawned.
          const trailAt = at - cycle * 0.012
          const [rx, rz] = sample(trailAt)
          const radius = 0.18 + cycle * 1.14
          rippleDummy.position.set(rx, waterLevel + 0.022, rz)
          rippleDummy.rotation.set(0, 0, 0)
          rippleDummy.scale.set(radius, 1, radius)
          rippleDummy.updateMatrix()
          rm.setMatrixAt(i * ringsPerDuck + r, rippleDummy.matrix)
        }
      }
    }
    if (rm) rm.instanceMatrix.needsUpdate = true
  })

  return (
    <group ref={group}>
      {Array.from({ length: count }, (_, i) => (
        <group
          key={i}
          ref={(el) => {
            if (el) refs.current[i] = el
          }}
        >
          <mesh geometry={geo.capsule(8)} material={mats.body} rotation={[Math.PI / 2, 0, 0]} scale={[0.1, 0.11, 0.09]} castShadow />
          <group
            ref={(el) => {
              if (el) headRefs.current[i] = el
            }}
            position={[0, 0.13, 0.09]}
          >
            <mesh geometry={geo.sphere(10)} material={mats.head} scale={[0.07, 0.075, 0.07]} />
            <mesh geometry={geo.cone(6)} material={mats.bill} position={[0, -0.01, 0.07]} rotation={[Math.PI / 2, 0, 0]} scale={[0.04, 0.07, 0.03]} />
          </group>
          <mesh geometry={geo.sphere(6)} material={mats.body} position={[0, 0.06, -0.13]} scale={[0.05, 0.05, 0.07]} />
        </group>
      ))}
      <instancedMesh
        ref={rippleRef}
        args={[undefined, undefined, count * ringsPerDuck]}
        geometry={rippleGeo}
        material={rippleMat}
        frustumCulled={false}
        renderOrder={3}
      />
    </group>
  )
})

/* ── Deer ────────────────────────────────────────────────────────────────── */

export const Deer = memo(function Deer({
  position,
  rotation = 0,
  color = '#b08658',
  /** Looks at the player when she is close. */
  alertRadius = 9,
}: {
  position: [number, number, number]
  rotation?: number
  color?: string
  alertRadius?: number
}) {
  const head = useRef<THREE.Group>(null)
  const body = useRef<THREE.Group>(null)
  const alert = useRef(0)
  const mats = useMemo(
    () => ({
      coat: storybook({ color, roughness: 0.94, rim: 0.42, rimColor: '#ffe0b8' }),
      belly: storybook({ color: '#e8d5b8', roughness: 0.95, rim: 0.3 }),
      dark: storybook({ color: '#3a2c22', roughness: 0.9 }),
    }),
    [color],
  )

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime
    const d = Math.hypot(runtime.playerPos.x - position[0], runtime.playerPos.z - position[2])
    alert.current = damp(alert.current, d < alertRadius ? 1 : 0, 3, dt)

    if (head.current) {
      // Grazing when calm, head up and turned toward her when she is near.
      const graze = (1 - alert.current) * (0.75 + Math.sin(t * 0.5) * 0.12)
      head.current.rotation.x = graze
      const toPlayer = Math.atan2(
        runtime.playerPos.x - position[0],
        runtime.playerPos.z - position[2],
      ) - rotation
      head.current.rotation.y = alert.current * Math.max(-1.1, Math.min(1.1, toPlayer))
    }
    if (body.current) body.current.position.y = Math.sin(t * 1.1) * 0.008
  })

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <group ref={body}>
        <mesh geometry={geo.capsule(9)} material={mats.coat} position={[0, 0.72, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.26, 0.4, 0.26]} castShadow />
        <mesh geometry={geo.capsule(7)} material={mats.belly} position={[0, 0.62, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.2, 0.32, 0.16]} />
        {/* neck */}
        <mesh geometry={geo.capsule(7)} material={mats.coat} position={[0, 0.95, 0.34]} rotation={[0.8, 0, 0]} scale={[0.11, 0.24, 0.11]} castShadow />
        <group ref={head} position={[0, 1.16, 0.5]}>
          <mesh geometry={geo.capsule(8)} material={mats.coat} position={[0, 0, 0.08]} rotation={[Math.PI / 2, 0, 0]} scale={[0.09, 0.14, 0.09]} castShadow />
          {[-0.06, 0.06].map((x) => (
            <mesh key={x} geometry={geo.cone(5)} material={mats.coat} position={[x, 0.08, -0.02]} scale={[0.06, 0.1, 0.03]} />
          ))}
          <mesh geometry={geo.sphere(6)} material={mats.dark} position={[0.05, 0.0, 0.15]} scale={[0.022, 0.026, 0.014]} />
          <mesh geometry={geo.sphere(6)} material={mats.dark} position={[-0.05, 0.0, 0.15]} scale={[0.022, 0.026, 0.014]} />
        </group>
        {/* legs */}
        {([[0.14, 0.24], [-0.14, 0.24], [0.14, -0.24], [-0.14, -0.24]] as [number, number][]).map((p, i) => (
          <mesh key={i} geometry={geo.capsule(5)} material={mats.coat} position={[p[0], 0.3, p[1]]} scale={[0.05, 0.2, 0.05]} castShadow />
        ))}
        <mesh geometry={geo.sphere(6)} material={mats.belly} position={[0, 0.82, -0.4]} scale={0.07} />
      </group>
    </group>
  )
})

/* ── Butterflies ─────────────────────────────────────────────────────────── */

export const Butterflies = memo(function Butterflies({
  count = 8,
  center = [0, 0, 0],
  radius = 12,
  height = 1.2,
  colors = ['#ffd9a0', '#f6a8b8', '#e9e4f2'],
  seed = 314,
}: {
  count?: number
  center?: [number, number, number]
  radius?: number
  height?: number
  colors?: string[]
  seed?: number
}) {
  const { particles: density } = useQualityProfile().profile
  const n = Math.max(0, Math.round(count * density))
  const refs = useRef<THREE.Group[]>([])
  const wingsL = useRef<THREE.Mesh[]>([])
  const wingsR = useRef<THREE.Mesh[]>([])

  const paths = useMemo(() => {
    const rand = mulberry32(seed)
    return Array.from({ length: n }, () => ({
      cx: center[0] + (rand() - 0.5) * radius * 2,
      cz: center[2] + (rand() - 0.5) * radius * 2,
      r: 0.9 + rand() * 2.4,
      speed: 0.35 + rand() * 0.5,
      phase: rand() * Math.PI * 2,
      bob: 0.2 + rand() * 0.5,
      color: colors[Math.floor(rand() * colors.length)],
      flap: 9 + rand() * 6,
    }))
  }, [n, center[0], center[2], radius, seed])

  const mats = useMemo(() => {
    const map = new Map<string, THREE.MeshStandardMaterial>()
    for (const c of colors) {
      map.set(
        c,
        storybook({
          color: c,
          roughness: 0.95,
          rim: 0.5,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.95,
        }),
      )
    }
    return map
  }, [colors])

  const wingGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.13, 0.1)
    g.translate(0.065, 0, 0)
    return g
  }, [])
  useLayoutEffect(() => () => wingGeo.dispose(), [wingGeo])

  useFrame((state) => {
    const t = state.clock.elapsedTime
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i]
      const g = refs.current[i]
      if (!g) continue
      const a = t * p.speed + p.phase
      const nextA = a + 0.05
      const x = p.cx + Math.sin(a) * p.r + Math.sin(a * 2.3) * 0.42
      const z = p.cz + Math.cos(a * 1.13) * p.r
      const nx = p.cx + Math.sin(nextA) * p.r + Math.sin(nextA * 2.3) * 0.42
      const nz = p.cz + Math.cos(nextA * 1.13) * p.r
      const ground = runtime.sampleHeight(x, z)
      // Alternate lively wingbeat bursts with gentle floating glides.
      const glide = 0.55 + 0.45 * Math.sin(t * 0.9 + p.phase * 2.1)
      g.position.set(
        x,
        (Number.isFinite(ground) ? ground : 0) + height + Math.sin(a * 1.9) * p.bob + glide * 0.14,
        z,
      )
      g.rotation.y = Math.atan2(nx - x, nz - z)
      g.rotation.z = Math.sin(a * 1.7) * 0.22
      const flap = Math.sin(t * p.flap + p.phase) * (0.45 + 0.65 * glide)
      const l = wingsL.current[i]
      const r = wingsR.current[i]
      if (l) l.rotation.y = flap
      if (r) r.rotation.y = Math.PI - flap
    }
  })

  if (n === 0) return null

  return (
    <group>
      {paths.map((p, i) => (
        <group
          key={i}
          ref={(el) => {
            if (el) refs.current[i] = el
          }}
        >
          <mesh
            geometry={wingGeo}
            material={mats.get(p.color)!}
            ref={(el) => {
              if (el) wingsL.current[i] = el
            }}
          />
          <mesh
            geometry={wingGeo}
            material={mats.get(p.color)!}
            ref={(el) => {
              if (el) wingsR.current[i] = el
            }}
            rotation={[0, Math.PI, 0]}
          />
        </group>
      ))}
    </group>
  )
})

/* ── Dusk firefly moths ──────────────────────────────────────────────────── */

export const FireflyMoths = memo(function FireflyMoths({
  count = 7,
  center = [0, 0, 0],
  radius = 8,
  height = 1.6,
  wingColor = '#f5dfb8',
  glowColor = '#ffcf86',
  seed = 612,
}: {
  count?: number
  center?: [number, number, number]
  radius?: number
  height?: number
  wingColor?: string
  glowColor?: string
  seed?: number
}) {
  const { particles: density } = useQualityProfile().profile
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const n = Math.max(0, Math.round(count * density))
  const refs = useRef<THREE.Group[]>([])
  const wingsL = useRef<THREE.Mesh[]>([])
  const wingsR = useRef<THREE.Mesh[]>([])
  const cores = useRef<THREE.Mesh[]>([])

  const [cx0, cy0, cz0] = center
  const moths = useMemo(() => {
    const rand = mulberry32(seed)
    return Array.from({ length: n }, () => ({
      cx: cx0 + (rand() - 0.5) * radius * 1.6,
      cz: cz0 + (rand() - 0.5) * radius * 1.6,
      rx: 0.7 + rand() * 1.8,
      rz: 0.7 + rand() * 1.8,
      speed: 0.42 + rand() * 0.45,
      phase: rand() * Math.PI * 2,
      bob: 0.18 + rand() * 0.42,
      flap: 11 + rand() * 5,
    }))
  }, [n, cx0, cz0, radius, seed])

  const wingMat = useMemo(
    () =>
      storybook({
        color: wingColor,
        emissive: glowColor,
        emissiveIntensity: 0.35,
        roughness: 0.85,
        rim: 0.6,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.88,
      }),
    [wingColor, glowColor],
  )
  const coreMat = useMemo(() => glow(glowColor, 0.82, false), [glowColor])
  const wingGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.11, 0.085)
    g.translate(0.055, 0, 0)
    return g
  }, [])
  useLayoutEffect(() => () => wingGeo.dispose(), [wingGeo])

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const motion = reduceMotion ? 0.35 : 1
    for (let i = 0; i < moths.length; i++) {
      const m = moths[i]
      const g = refs.current[i]
      if (!g) continue
      const a = t * m.speed * motion + m.phase
      const na = a + 0.06
      const x = m.cx + Math.sin(a) * m.rx + Math.cos(a * 1.9) * 0.25
      const z = m.cz + Math.cos(a * 1.09) * m.rz
      const nx = m.cx + Math.sin(na) * m.rx + Math.cos(na * 1.9) * 0.25
      const nz = m.cz + Math.cos(na * 1.09) * m.rz
      const ground = runtime.sampleHeight(x, z)
      g.position.set(
        x,
        (Number.isFinite(ground) ? ground : cy0) + height + Math.sin(a * 1.65) * m.bob,
        z,
      )
      g.rotation.y = Math.atan2(nx - x, nz - z)
      const flap = Math.sin(t * m.flap * motion + m.phase) * 0.85
      const l = wingsL.current[i]
      const r = wingsR.current[i]
      if (l) l.rotation.y = flap
      if (r) r.rotation.y = Math.PI - flap
      const core = cores.current[i]
      if (core) {
        const pulse = 0.72 + 0.38 * Math.sin(t * 2.6 + m.phase * 2.3)
        core.scale.setScalar(0.055 * pulse)
      }
    }
  })

  if (n === 0) return null
  return (
    <group>
      {moths.map((_, i) => (
        <group
          key={i}
          ref={(el) => {
            if (el) refs.current[i] = el
          }}
        >
          <mesh
            geometry={wingGeo}
            material={wingMat}
            ref={(el) => {
              if (el) wingsL.current[i] = el
            }}
          />
          <mesh
            geometry={wingGeo}
            material={wingMat}
            ref={(el) => {
              if (el) wingsR.current[i] = el
            }}
            rotation={[0, Math.PI, 0]}
          />
          <mesh
            geometry={geo.sphere(6)}
            material={coreMat}
            scale={0.055}
            ref={(el) => {
              if (el) cores.current[i] = el
            }}
          />
        </group>
      ))}
    </group>
  )
})

/* ── Distant birds ───────────────────────────────────────────────────────── */

export const Birds = memo(function Birds({
  count = 9,
  center = [0, 0, 0],
  altitude = 42,
  radius = 90,
  color = '#4a4a52',
  seed = 808,
}: {
  count?: number
  center?: [number, number, number]
  altitude?: number
  radius?: number
  color?: string
  seed?: number
}) {
  const { particles: density } = useQualityProfile().profile
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const n = Math.max(0, Math.round(count * density))
  const ref = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const mat = useMemo(
    () => storybook({ color, roughness: 0.95, rim: 0.3, side: THREE.DoubleSide, transparent: true, opacity: 0.65 }),
    [color],
  )
  // Swept four-triangle soaring silhouette (inner & outer arched wing panels).
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const v = new Float32Array([
      // Left inner wing
      0, 0.04, 0.24,  -0.32, 0.12, 0.02,  0, 0.02, -0.18,
      // Left outer swept tip
      -0.32, 0.12, 0.02,  -0.68, -0.02, -0.16,  0, 0.02, -0.18,
      // Right inner wing
      0, 0.04, 0.24,  0, 0.02, -0.18,  0.32, 0.12, 0.02,
      // Right outer swept tip
      0.32, 0.12, 0.02,  0, 0.02, -0.18,  0.68, -0.02, -0.16,
    ])
    g.setAttribute('position', new THREE.BufferAttribute(v, 3))
    g.computeVertexNormals()
    return g
  }, [])
  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  const flock = useMemo(() => {
    const rand = mulberry32(seed)
    return Array.from({ length: n }, () => ({
      r: radius * (0.48 + rand() * 0.54),
      ecc: 0.78 + rand() * 0.42,
      speed: 0.032 + rand() * 0.028,
      dir: rand() < 0.65 ? 1 : -1,
      phase: rand() * Math.PI * 2,
      y: altitude + (rand() - 0.5) * 14,
      scale: 1.25 + rand() * 1.45,
      flap: 4.5 + rand() * 3.5,
    }))
  }, [n, radius, altitude, seed])

  useFrame((state) => {
    const m = ref.current
    if (!m) return
    const t = state.clock.elapsedTime
    const motion = reduceMotion ? 0.35 : 1
    flock.forEach((b, i) => {
      const a = t * b.speed * b.dir * motion + b.phase
      const na = a + 0.04 * b.dir
      const x = center[0] + Math.sin(a) * b.r
      const z = center[2] + Math.cos(a) * b.r * b.ecc
      const nx = center[0] + Math.sin(na) * b.r
      const nz = center[2] + Math.cos(na) * b.r * b.ecc
      const thermal = Math.sin(a * 2.2 + b.phase) * 3.2
      dummy.position.set(x, b.y + thermal, z)
      // Alternate slow thermal glides with gentle wingbeats and bank into the curve.
      const beatEnvelope = Math.max(0, Math.sin(t * 0.45 + b.phase * 1.7))
      const wingPitch = Math.sin(t * b.flap + b.phase) * 0.34 * beatEnvelope
      const heading = Math.atan2(nx - x, nz - z)
      const bank = b.dir * (0.24 + 0.14 * Math.sin(a * 2))
      dummy.rotation.set(wingPitch, heading, bank)
      dummy.scale.set(b.scale, b.scale * (0.82 + 0.36 * Math.abs(Math.sin(t * b.flap + b.phase)) * beatEnvelope), b.scale)
      dummy.updateMatrix()
      m.setMatrixAt(i, dummy.matrix)
    })
    m.instanceMatrix.needsUpdate = true
  })

  if (n === 0) return null
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, n]}
      geometry={geometry}
      material={mat}
      frustumCulled={false}
    />
  )
})

/* ── Townsfolk ───────────────────────────────────────────────────────────── */

export interface NpcAppearance {
  skin?: string
  hair?: string
  top?: string
  bottom?: string
  /** Slightly different heights read as different people at a glance. */
  height?: number
  apron?: string
}

export const Npc = memo(function Npc({
  position,
  rotation = 0,
  look = GIRL.skin,
  appearance = {},
  /** Turns to face the player when she is close enough to talk. */
  faceRadius = 4,
  busy = false,
}: {
  position: [number, number, number]
  rotation?: number
  look?: string
  appearance?: NpcAppearance
  faceRadius?: number
  busy?: boolean
}) {
  const root = useRef<THREE.Group>(null)
  const torso = useRef<THREE.Group>(null)
  const head = useRef<THREE.Group>(null)
  const armL = useRef<THREE.Group>(null)
  const armR = useRef<THREE.Group>(null)
  const facing = useRef(rotation)

  const a = {
    skin: appearance.skin ?? look,
    hair: appearance.hair ?? '#4a352a',
    top: appearance.top ?? '#8a9ab0',
    bottom: appearance.bottom ?? '#5d6472',
    height: appearance.height ?? 1,
    apron: appearance.apron,
  }

  const mats = useMemo(
    () => ({
      skin: storybook({ color: a.skin, roughness: 0.92, rim: 0.32 }),
      hair: storybook({ color: a.hair, roughness: 0.85, rim: 0.4 }),
      top: storybook({ color: a.top, roughness: 0.95, rim: 0.3, gradient: 0.24 }),
      bottom: storybook({ color: a.bottom, roughness: 0.95, rim: 0.26 }),
      apron: a.apron ? storybook({ color: a.apron, roughness: 0.97, rim: 0.34 }) : null,
      eye: storybook({ color: '#3a2a26', roughness: 0.5, rim: 0 }),
    }),
    [a.skin, a.hair, a.top, a.bottom, a.apron],
  )

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime
    const d = Math.hypot(runtime.playerPos.x - position[0], runtime.playerPos.z - position[2])
    const want =
      d < faceRadius
        ? Math.atan2(runtime.playerPos.x - position[0], runtime.playerPos.z - position[2])
        : rotation
    let delta = want - facing.current
    while (delta > Math.PI) delta -= Math.PI * 2
    while (delta < -Math.PI) delta += Math.PI * 2
    facing.current += delta * Math.min(1, dt * 3)
    if (root.current) root.current.rotation.y = facing.current

    // Idle: weight shift and breathing. If busy, the arms work at something.
    if (torso.current) {
      torso.current.rotation.z = Math.sin(t * 0.5 + position[0]) * 0.025
      torso.current.scale.y = 1 + Math.sin(t * 1.2 + position[2]) * 0.012
    }
    if (head.current) {
      head.current.rotation.y = Math.sin(t * 0.33 + position[0]) * 0.2
      head.current.rotation.x = Math.sin(t * 0.27) * 0.05
    }
    if (busy) {
      if (armL.current) armL.current.rotation.x = -0.9 + Math.sin(t * 2.4) * 0.35
      if (armR.current) armR.current.rotation.x = -0.9 + Math.sin(t * 2.4 + 1.1) * 0.35
    } else {
      if (armL.current) armL.current.rotation.x = Math.sin(t * 0.6) * 0.06
      if (armR.current) armR.current.rotation.x = Math.sin(t * 0.6 + 0.6) * 0.06
    }
  })

  const h = a.height

  return (
    <group ref={root} position={position} rotation={[0, rotation, 0]} scale={[1, h, 1]}>
      <group ref={torso} position={[0, 0.52, 0]}>
        <mesh geometry={geo.capsule(9)} material={mats.top} position={[0, 0.26, 0]} scale={[0.3, 0.26, 0.24]} castShadow />
        {mats.apron && (
          <mesh geometry={geo.plane()} material={mats.apron} position={[0, 0.14, 0.14]} scale={[0.36, 0.55, 1]} />
        )}
        <group ref={armL} position={[0.2, 0.4, 0]}>
          <mesh geometry={geo.capsule(6)} material={mats.top} position={[0, -0.16, 0]} scale={[0.09, 0.16, 0.09]} />
          <mesh geometry={geo.sphere(8)} material={mats.skin} position={[0, -0.34, 0]} scale={0.085} />
        </group>
        <group ref={armR} position={[-0.2, 0.4, 0]}>
          <mesh geometry={geo.capsule(6)} material={mats.top} position={[0, -0.16, 0]} scale={[0.09, 0.16, 0.09]} />
          <mesh geometry={geo.sphere(8)} material={mats.skin} position={[0, -0.34, 0]} scale={0.085} />
        </group>
        <group ref={head} position={[0, 0.66, 0]}>
          <mesh geometry={geo.cylinder(7)} material={mats.skin} position={[0, -0.11, 0]} scale={[0.07, 0.12, 0.07]} />
          <mesh geometry={geo.sphere(16)} material={mats.skin} scale={[0.38, 0.4, 0.37]} castShadow />
          <mesh geometry={geo.sphere(14)} material={mats.hair} position={[0, 0.04, -0.03]} scale={[0.4, 0.4, 0.39]} />
          <mesh geometry={geo.sphere(6)} material={mats.eye} position={[0.095, 0, 0.17]} scale={[0.042, 0.05, 0.026]} />
          <mesh geometry={geo.sphere(6)} material={mats.eye} position={[-0.095, 0, 0.17]} scale={[0.042, 0.05, 0.026]} />
        </group>
      </group>
      {/* legs */}
      {[-0.1, 0.1].map((x) => (
        <mesh key={x} geometry={geo.capsule(6)} material={mats.bottom} position={[x, 0.28, 0]} scale={[0.1, 0.2, 0.1]} castShadow />
      ))}
    </group>
  )
})

/* ── Watchers ────────────────────────────────────────────────────────────── */

/**
 * Someone standing where she has to walk past.
 *
 * They do nothing. They do not block, they cannot be talked to, and they never
 * follow. All they do is turn their head to track her the whole way past, and
 * murmur half a sentence about her once she is close enough to hear it and not
 * close enough to answer.
 *
 * That is the entire design, and it is deliberate: the thing being modelled is
 * not a threat, it is the specific tiredness of being watched and discussed by
 * people who were never going to say it to your face. A watcher who confronted
 * her would be a smaller, more ordinary kind of bad.
 *
 * The murmur is picked per instance from `WATCHER_MURMURS` and never repeats
 * back-to-back within a chapter, because hearing the same line twice turns them
 * from people into a machine.
 */
export const Watcher = memo(function Watcher({
  position,
  rotation = 0,
  appearance = {},
  /** Metres at which the head starts tracking her. */
  watchRadius = 16,
  /** Metres at which the murmur fires. */
  murmurRadius = 7,
  seed = 0,
}: {
  position: [number, number, number]
  rotation?: number
  appearance?: NpcAppearance
  watchRadius?: number
  murmurRadius?: number
  seed?: number
}) {
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const root = useRef<THREE.Group>(null)
  const head = useRef<THREE.Group>(null)
  const torso = useRef<THREE.Group>(null)
  const facing = useRef(rotation)
  /** True while she is inside the murmur radius; re-arms when she leaves. */
  const armed = useRef(true)
  const rand = useMemo(() => mulberry32(seed * 7919 + 13), [seed])
  const phase = useMemo(() => rand() * Math.PI * 2, [rand])

  const a = {
    skin: appearance.skin ?? '#8d7a6b',
    hair: appearance.hair ?? '#241c18',
    top: appearance.top ?? '#3a3742',
    bottom: appearance.bottom ?? '#2a2830',
    height: appearance.height ?? 1,
  }

  const mats = useMemo(
    () => ({
      // Deliberately desaturated and dim: they should read as figures rather
      // than as characters, and never pull focus from anything lit.
      skin: storybook({ color: a.skin, roughness: 0.96, rim: 0.22, rimColor: '#8fa0bd' }),
      hair: storybook({ color: a.hair, roughness: 0.92, rim: 0.24, rimColor: '#7f8ba3' }),
      top: storybook({ color: a.top, roughness: 0.97, rim: 0.2, gradient: 0.3 }),
      bottom: storybook({ color: a.bottom, roughness: 0.97, rim: 0.18 }),
      eye: storybook({ color: '#0b0a0c', roughness: 0.4, rim: 0 }),
    }),
    [a.skin, a.hair, a.top, a.bottom],
  )

  useFrame((state, rawDt) => {
    const g = root.current
    if (!g) return
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const motion = reduceMotion ? 0 : 1

    const dx = runtime.playerPos.x - position[0]
    const dz = runtime.playerPos.z - position[2]
    const dist = Math.hypot(dx, dz)

    // Track her with the head and shoulders, not the feet. Someone who turns
    // their whole body to follow you is menacing; someone whose head follows you
    // while they carry on standing there is worse.
    if (dist < watchRadius) {
      const want = Math.atan2(dx, dz)
      facing.current = dampAngle(facing.current, want, 2.4, dt)
    }
    if (head.current) {
      head.current.rotation.y = (facing.current - rotation) * 0.72
      head.current.rotation.x = Math.sin(t * 0.5 + phase) * 0.02 * motion
    }
    if (torso.current) {
      torso.current.rotation.y = (facing.current - rotation) * 0.24
      torso.current.scale.y = 1 + Math.sin(t * 0.7 + phase) * 0.009 * motion
    }

    if (dist > murmurRadius * 1.5) {
      armed.current = true
      return
    }
    if (!armed.current || dist > murmurRadius) return

    const s = useGame.getState()
    if (s.phase !== 'playing' || s.dialogue || s.cinematic) return
    armed.current = false
    s.showWhisper(nextMurmur(), 'murmur')
  })

  return (
    <group ref={root} position={position} rotation={[0, rotation, 0]} scale={a.height}>
      <group ref={torso}>
        <mesh geometry={geo.capsule(8)} material={mats.top} position={[0, 0.86, 0]} scale={[0.19, 0.24, 0.15]} castShadow />
        {[-0.2, 0.2].map((x) => (
          <mesh key={x} geometry={geo.capsule(6)} material={mats.top} position={[x, 0.84, 0]} scale={[0.062, 0.2, 0.062]} castShadow />
        ))}
        <group ref={head} position={[0, 1.24, 0]}>
          <mesh geometry={geo.sphere(12)} material={mats.skin} scale={[0.115, 0.13, 0.115]} castShadow />
          <mesh geometry={geo.sphere(10)} material={mats.hair} position={[0, 0.035, -0.012]} scale={[0.125, 0.115, 0.125]} />
          {[-0.045, 0.045].map((x) => (
            <mesh key={x} geometry={geo.sphere(6)} material={mats.eye} position={[x, 0.012, 0.098]} scale={[0.017, 0.022, 0.01]} />
          ))}
        </group>
      </group>
      {[-0.075, 0.075].map((x) => (
        <mesh key={x} geometry={geo.capsule(6)} material={mats.bottom} position={[x, 0.3, 0]} scale={[0.085, 0.22, 0.085]} castShadow />
      ))}
    </group>
  )
})

/**
 * Next murmur, never the same one twice in a row.
 *
 * Module-level rather than per-instance on purpose: two watchers ten metres
 * apart repeating each other reads as a bug, not as a crowd.
 */
let lastMurmur = -1
function nextMurmur(): string {
  let i = Math.floor(Math.random() * WATCHER_MURMURS.length)
  if (i === lastMurmur) i = (i + 1) % WATCHER_MURMURS.length
  lastMurmur = i
  return WATCHER_MURMURS[i]
}

/* ── A dog you can say hello to ──────────────────────────────────────────── */

/**
 * `Biscuit` plus the one thing he was always missing: a way to say hello.
 *
 * Kept as a wrapper rather than folded into `Biscuit` so the plain background dog
 * still exists for places where an interaction prompt would be intrusive — and
 * so this owns the greeting state, which is React state and therefore has no
 * business inside a component that runs a frame loop for the whole rig.
 *
 * Petting is deliberately unlimited and rewards nothing. He is a dog.
 */
export const PettableDog = memo(function PettableDog({
  id,
  name = BISCUIT_NAME,
  coat = 'biscuit',
  position,
  rotation = 0,
  behavior = 'sleep',
  roamRadius = 1.25,
  seed = 0,
  groundHeight,
  registerToCompass = true,
  dialogueId,
  dialogueAgainId,
}: {
  /** Unique interaction id, e.g. `biscuit-town`. */
  id: string
  name?: string
  coat?: DogCoat
  position: [number, number, number]
  rotation?: number
  behavior?: BiscuitBehavior
  roamRadius?: number
  seed?: number
  groundHeight?: (x: number, z: number) => number
  registerToCompass?: boolean
  dialogueId: string
  dialogueAgainId: string
}) {
  const [greeting, setGreeting] = useState(0)
  const pets = useRef(0)
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (settle.current) clearTimeout(settle.current)
    },
    [],
  )

  const onPet = useCallback(() => {
    pets.current += 1
    setGreeting(1)
    audio.cue('bark')
    // Ride the same clock the rig decays on, then let React agree with it.
    if (settle.current) clearTimeout(settle.current)
    settle.current = setTimeout(() => setGreeting(0), 4500)
    useGame.getState().startDialogue(
      getDialogue(pets.current > 1 ? dialogueAgainId : dialogueId),
    )
  }, [dialogueId, dialogueAgainId])

  return (
    <>
      <Biscuit
        position={position}
        rotation={rotation}
        behavior={behavior}
        roamRadius={roamRadius}
        seed={seed}
        groundHeight={groundHeight}
        coat={coat}
        name={name}
        greeting={greeting}
        registerToCompass={registerToCompass}
      />
      <Interactable
        id={id}
        verb="pet"
        label={name}
        position={[position[0], 0, position[2]]}
        radius={2.6}
        onInteract={onPet}
      />
    </>
  )
})
