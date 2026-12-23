import { useMemo, useState, useCallback, useLayoutEffect, useRef } from 'react'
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
  BushField,
  FernField,
  LogField,
  MushroomField,
  LightShafts,
  MistRibbons,
  RockTrail,
  Water,
  type TreeSpec,
} from '../../systems/environment/nature'
import {
  Silhouette,
  Lantern,
  Woodpile,
  Clutter,
  Planter,
  Fence,
  Bed,
  Desk,
  CurtainWindow,
  PictureFrame,
  PeachObject,
  CheetahFigure,
  Bench,
  Bridge,
  sampleBridgeDeck,
  type BridgeDeckSpec,
  Signpost,
  useColliders,
} from '../../systems/environment/props'
import { Particles } from '../../systems/particles/Particles'
import { Birds, Butterflies, FireflyMoths, PettableDog, APOLLO_NAME } from '../../systems/environment/creatures'
import { Interactable } from '../../game/interactions/interactions'
import { PALETTES } from '../../systems/environment/palettes'
import { stampGroundAO, useHollowBundle } from '../../systems/environment/hollowAssets'
import { mulberry32, fbm, distToPath } from '../../utils/math'
import { runtime } from '../../store/runtime'
import { useGame } from '../../store/gameStore'
import { director } from '../../game/camera/director'
import { getDialogue } from '../../content/dialogue'
import { OPENING_LINE, CHAPTER_TITLES } from '../../content/gameContent'
import { audio } from '../../systems/audio/audio'
import { geo, storybook, glow } from '../../utils/assets'

const palette = PALETTES.cottage

/** Rich Hollow-autumn foliage spectrum: sugar maple, burnt sienna, golden birch, honey oak, deep spruce. */
const AUTUMN_CANOPY = [
  '#c94722',
  '#de7820',
  '#e7ae32',
  '#a62d1e',
  '#d26126',
  '#d8962a',
  '#315434',
]

/** How long she has the autumn clearing to herself before the distant figure appears on the trail. */
const SILHOUETTE_DELAY_MS = 22_000

/** Main autumn trail from the cabin porch steps east across the creek footbridge toward Ty Warner Park. */
const PATH: [number, number][] = [
  [0, 4.4],
  [3.6, 8.2],
  [12, 10.2],
  [20.5, 9.2],
  [28.5, 9.0],
  [38, 7.6],
  [50, 7.0],
]

/** Scenic exploration loop winding around the cabin clearing, west overlook bench, and north woodlot. */
const CLEARING_WALK: [number, number][] = [
  [0, 5.6],
  [-8, 9.5],
  [-16.5, 11.5],
  [-21, 3.5],
  [-17, -9.5],
  [-7.5, -13.5],
  [4.5, -11.5],
  [10.5, -3.5],
  [5.2, 6.8],
]

type StaticPiece = {
  position: [number, number, number]
  scale: [number, number, number]
  rotation?: [number, number, number]
  color?: string
}

const piece = (
  position: [number, number, number],
  scale: [number, number, number],
  rotation?: [number, number, number],
  color?: string,
): StaticPiece => ({ position, scale, rotation, color })

function InstancedPieces({
  items,
  geometry,
  material,
  castShadow = false,
  receiveShadow = false,
}: {
  items: StaticPiece[]
  geometry: THREE.BufferGeometry
  material: THREE.Material
  castShadow?: boolean
  receiveShadow?: boolean
}) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh || items.length === 0) return
    const col = new THREE.Color()
    items.forEach((item, i) => {
      dummy.position.set(...item.position)
      dummy.rotation.set(...(item.rotation ?? [0, 0, 0]))
      dummy.scale.set(...item.scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      if (item.color) mesh.setColorAt(i, col.set(item.color))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [dummy, items])

  if (items.length === 0) return null
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={geometry}
      material={material}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
    />
  )
}

/* ── Stacked-Log Autumn Cabin (interior + exterior + porch) ───────────────── */

const CABIN_W = 6.2
const CABIN_D = 6.2
const HALF_W = CABIN_W / 2
const HALF_D = CABIN_D / 2
const LOG_R = 0.27
const WALL_H = 2.86
const OVERHANG = 0.34

function buildCabinLogs() {
  const logs: StaticPiece[] = []
  const caps: StaticPiece[] = []
  const rand = mulberry32(9021)
  const tones = ['#8b5c3b', '#986642', '#7f5234', '#a16e47']
  const pick = () => tones[Math.floor(rand() * tones.length)]

  // Horizontal log courses with notched corner overlaps, openings cut for the
  // front door (south +Z: x in -0.82..0.82), west window (z in 0.5..2.3), and
  // east morning window (z in -1.9..-0.3).
  let row = 0
  for (let y = 0.22; y <= WALL_H; y += 0.26, row++) {
    const zShift = (row % 2) * 0.04
    const lenX = CABIN_W + OVERHANG * 2
    const lenZ = CABIN_D + OVERHANG * 2

    // North wall (-Z): solid logs
    const northCol = pick()
    logs.push(piece([0, y, -HALF_D], [LOG_R, lenX, LOG_R], [0, 0, Math.PI / 2], northCol))
    for (const s of [-1, 1]) {
      caps.push(piece([s * (lenX / 2), y, -HALF_D], [LOG_R * 0.94, 0.02, LOG_R * 0.94], [0, 0, Math.PI / 2]))
    }

    // South front wall (+Z): doorway opening x in [-0.82, 0.82] below y = 2.55
    const southCol = pick()
    if (y < 2.55) {
      const segW = HALF_W + OVERHANG - 0.84
      const cx = (HALF_W + OVERHANG + 0.84) / 2
      for (const s of [-1, 1]) {
        logs.push(piece([s * cx, y, HALF_D], [LOG_R, segW, LOG_R], [0, 0, Math.PI / 2], southCol))
        caps.push(piece([s * (HALF_W + OVERHANG), y, HALF_D], [LOG_R * 0.94, 0.02, LOG_R * 0.94], [0, 0, Math.PI / 2]))
      }
    } else {
      logs.push(piece([0, y, HALF_D], [LOG_R, lenX, LOG_R], [0, 0, Math.PI / 2], southCol))
      for (const s of [-1, 1]) {
        caps.push(piece([s * (lenX / 2), y, HALF_D], [LOG_R * 0.94, 0.02, LOG_R * 0.94], [0, 0, Math.PI / 2]))
      }
    }

    // West wall (-X): window opening z in [0.55, 2.25] for y in [0.75, 2.25]
    const westCol = pick()
    const yW = y + 0.13 + zShift
    if (yW > 0.72 && yW < 2.28) {
      const spanA = 0.55 - (-HALF_D - OVERHANG)
      const midA = (-HALF_D - OVERHANG + 0.55) / 2
      const spanB = HALF_D + OVERHANG - 2.25
      const midB = (2.25 + HALF_D + OVERHANG) / 2
      logs.push(piece([-HALF_W, yW, midA], [LOG_R, spanA, LOG_R], [Math.PI / 2, 0, 0], westCol))
      logs.push(piece([-HALF_W, yW, midB], [LOG_R, spanB, LOG_R], [Math.PI / 2, 0, 0], westCol))
    } else {
      logs.push(piece([-HALF_W, yW, 0], [LOG_R, lenZ, LOG_R], [Math.PI / 2, 0, 0], westCol))
    }
    for (const s of [-1, 1]) {
      caps.push(piece([-HALF_W, yW, s * (lenZ / 2)], [LOG_R * 0.94, 0.02, LOG_R * 0.94], [Math.PI / 2, 0, 0]))
    }

    // East wall (+X): morning sun window z in [-1.85, -0.35] for y in [0.85, 2.25]
    const eastCol = pick()
    if (yW > 0.82 && yW < 2.28) {
      const spanA = -1.85 - (-HALF_D - OVERHANG)
      const midA = (-HALF_D - OVERHANG - 1.85) / 2
      const spanB = HALF_D + OVERHANG - -0.35
      const midB = (-0.35 + HALF_D + OVERHANG) / 2
      logs.push(piece([HALF_W, yW, midA], [LOG_R, spanA, LOG_R], [Math.PI / 2, 0, 0], eastCol))
      logs.push(piece([HALF_W, yW, midB], [LOG_R, spanB, LOG_R], [Math.PI / 2, 0, 0], eastCol))
    } else {
      logs.push(piece([HALF_W, yW, 0], [LOG_R, lenZ, LOG_R], [Math.PI / 2, 0, 0], eastCol))
    }
    for (const s of [-1, 1]) {
      caps.push(piece([HALF_W, yW, s * (lenZ / 2)], [LOG_R * 0.94, 0.02, LOG_R * 0.94], [Math.PI / 2, 0, 0]))
    }
  }

  return { logs, caps }
}

const CABIN_LOGS = buildCabinLogs()

const FLOOR_PLANKS = Array.from({ length: 14 }, (_, i) =>
  piece(
    [-2.85 + i * 0.44, 0.095, (i % 2) * 0.015],
    [0.425, 0.035, 6.08],
    undefined,
    i % 3 === 0 ? '#8c6240' : i % 3 === 1 ? '#996d49' : '#82593a',
  ),
)

const PORCH_PLANKS = Array.from({ length: 14 }, (_, i) =>
  piece(
    [-2.85 + i * 0.44, 0.085, 3.85],
    [0.42, 0.04, 1.48],
    undefined,
    i % 2 ? '#875c3c' : '#7b5235',
  ),
)

const CHIMNEY_STONES: StaticPiece[] = (() => {
  const rand = mulberry32(512)
  const out: StaticPiece[] = []
  const shades = ['#6e6966', '#827b76', '#5e5a59', '#91877f']
  for (let y = 0.2; y < 5.35; y += 0.26) {
    const taper = y > 3.1 ? 0.82 : 1
    for (let ix = -1; ix <= 1; ix++) {
      for (let iz = -1; iz <= 1; iz++) {
        out.push(
          piece(
            [-HALF_W - 0.18 + ix * 0.2 * taper, y, -0.85 + iz * 0.24 * taper],
            [0.26 * taper, 0.25, 0.3 * taper],
            [0, (rand() - 0.5) * 0.08, 0],
            shades[Math.floor(rand() * shades.length)],
          ),
        )
      }
    }
  }
  return out
})()

const ROOF_LEAVES: StaticPiece[] = (() => {
  const rand = mulberry32(804)
  const out: StaticPiece[] = []
  const pitch = 0.54
  for (let i = 0; i < 68; i++) {
    const side = rand() < 0.5 ? -1 : 1
    const dist = 0.3 + rand() * 3.3
    const z = (rand() - 0.5) * 6.8
    const x = side * dist
    const y = 4.78 - dist * Math.tan(pitch) + 0.06
    out.push(
      piece(
        [x, y, z],
        [0.22 + rand() * 0.16, 0.02, 0.18 + rand() * 0.14],
        [0, rand() * Math.PI, -side * pitch],
        AUTUMN_CANOPY[Math.floor(rand() * (AUTUMN_CANOPY.length - 1))],
      ),
    )
  }
  return out
})()

function AutumnLogCabin() {
  const hollow = useHollowBundle()
  const roofRef = useRef<THREE.Group>(null)
  const southUpperRef = useRef<THREE.Group>(null)
  const hearthLightRef = useRef<THREE.PointLight>(null)
  const emberMeshRef = useRef<THREE.Mesh>(null)
  const camera = useThree((s) => s.camera)

  useLayoutEffect(() => {
    stampGroundAO(0, 0.4, 5.4, 0.65)
    stampGroundAO(0, 3.9, 3.2, 0.45)
  }, [])

  // Keep the pitched gable roof out of the follow-camera's way while she is still indoors,
  // and reveal the entire cabin silhouette the moment she steps out onto the porch.
  useFrame((state) => {
    const inside =
      Math.abs(runtime.playerPos.x) < 3.15 &&
      runtime.playerPos.z > -3.15 &&
      runtime.playerPos.z < 3.05
    const camInside = Math.hypot(camera.position.x, camera.position.z) < 4.6 && camera.position.y < 4.2
    const hideOverhead = inside && camInside
    if (roofRef.current) roofRef.current.visible = !hideOverhead
    if (southUpperRef.current) southUpperRef.current.visible = !(inside && camera.position.z > 2.6)

    const t = state.clock.elapsedTime
    const flicker = 1 + 0.12 * Math.sin(t * 7.4) + 0.07 * Math.sin(t * 14.2 + 1.3)
    if (hearthLightRef.current) hearthLightRef.current.intensity = 1.25 * flicker
    if (emberMeshRef.current) {
      emberMeshRef.current.scale.set(0.18 * (0.94 + 0.08 * flicker), 0.085 * flicker, 0.36)
    }
  })

  const mats = useMemo(() => {
    const barkBase = storybook({
      color: '#ffffff',
      roughness: 0.92,
      rim: 0.16,
      gradient: 0.16,
    })
    const bark = hollow ? barkBase.clone() : barkBase
    if (hollow) {
      bark.onBeforeCompile = barkBase.onBeforeCompile
      bark.customProgramCacheKey = barkBase.customProgramCacheKey
      bark.map = hollow.textures.bark
      bark.normalMap = hollow.textures.barkN
      bark.normalScale = new THREE.Vector2(0.85, 0.85)
      bark.needsUpdate = true
    }
    return {
      bark,
      ownsBark: Boolean(hollow),
      sawn: storybook({ color: '#cfa373', roughness: 0.88, rim: 0.2 }),
      wood: storybook({ color: '#ffffff', roughness: 0.93, rim: 0.18, gradient: 0.2 }),
      trim: storybook({ color: '#e6d7c0', roughness: 0.88, rim: 0.25 }),
      coral: storybook({ color: '#b64938', roughness: 0.78, rim: 0.28, gradient: 0.18 }),
      shingle: storybook({ color: '#5c3b2b', roughness: 0.94, rim: 0.22, gradient: 0.28 }),
      stone: storybook({ color: '#ffffff', roughness: 0.96, rim: 0.18, gradient: 0.24 }),
      rugA: storybook({ color: '#8f4338', roughness: 1, rim: 0.22 }),
      rugB: storybook({ color: '#cfa97a', roughness: 1, rim: 0.2 }),
      brass: storybook({ color: '#c89b4e', roughness: 0.36, metalness: 0.55, rim: 0.45 }),
      ember: glow('#ff7e36', 0.95),
      sunGlass: glow('#ffe4b5', 0.75),
      cream: storybook({ color: '#f3e7d4', roughness: 0.6, rim: 0.2 }),
    }
  }, [hollow])

  useLayoutEffect(() => {
    return () => {
      if (mats.ownsBark) mats.bark.dispose()
    }
  }, [mats])

  const pitch = 0.54
  const slopeLen = 4.15

  return (
    <group>
      {/* Foundation stone plinth & interior timber plank floor */}
      <mesh
        geometry={geo.box()}
        material={storybook({ color: '#6b6561', roughness: 0.98, rim: 0.14 })}
        position={[0, 0.035, 0.35]}
        scale={[6.7, 0.1, 7.6]}
        receiveShadow
      />
      <InstancedPieces items={FLOOR_PLANKS} geometry={geo.box()} material={mats.wood} receiveShadow />
      <InstancedPieces items={PORCH_PLANKS} geometry={geo.box()} material={mats.wood} receiveShadow />

      {/* Porch steps leading down into the autumn yard */}
      <mesh geometry={geo.softBox(0.04)} material={mats.sawn} position={[0, 0.055, 4.78]} scale={[1.85, 0.08, 0.46]} receiveShadow castShadow />
      <mesh geometry={geo.softBox(0.04)} material={mats.sawn} position={[0, 0.02, 5.14]} scale={[2.05, 0.05, 0.44]} receiveShadow />

      {/* Stacked round cedar log walls & sawn corner caps */}
      <InstancedPieces items={CABIN_LOGS.logs} geometry={geo.cylinder(12)} material={mats.bark} castShadow receiveShadow />
      <InstancedPieces items={CABIN_LOGS.caps} geometry={geo.cylinder(12)} material={mats.sawn} />

      {/* Doorway timber casing & open coral-plank cabin door swung out onto the porch */}
      <mesh geometry={geo.box()} material={mats.trim} position={[-0.86, 1.34, HALF_D]} scale={[0.14, 2.56, 0.34]} castShadow />
      <mesh geometry={geo.box()} material={mats.trim} position={[0.86, 1.34, HALF_D]} scale={[0.14, 2.56, 0.34]} castShadow />
      <mesh geometry={geo.box()} material={mats.trim} position={[0, 2.64, HALF_D]} scale={[1.88, 0.14, 0.36]} castShadow />
      {/* Swung-open coral plank door welcoming her out into the autumn morning */}
      <group position={[-0.82, 0.12, HALF_D + 0.06]} rotation={[0, -2.18, 0]}>
        <mesh geometry={geo.softBox(0.03)} material={mats.coral} position={[0.72, 1.2, 0]} scale={[1.44, 2.38, 0.08]} castShadow />
        <mesh geometry={geo.box()} material={mats.trim} position={[0.72, 0.55, 0.045]} scale={[1.26, 0.1, 0.03]} />
        <mesh geometry={geo.box()} material={mats.trim} position={[0.72, 1.85, 0.045]} scale={[1.26, 0.1, 0.03]} />
        <mesh geometry={geo.sphere(10)} material={mats.brass} position={[1.28, 1.16, 0.07]} scale={0.07} />
      </group>

      {/* Porch posts & timber porch awning */}
      {[-2.75, -1.15, 1.15, 2.75].map((x) => (
        <mesh
          key={x}
          geometry={geo.cylinder(10)}
          material={mats.sawn}
          position={[x, 1.38, 4.48]}
          scale={[0.16, 2.62, 0.16]}
          castShadow
        />
      ))}
      {/* Low porch railing on left and right */}
      {[-2.0, 2.0].map((x) => (
        <group key={x}>
          <mesh geometry={geo.box()} material={mats.sawn} position={[x, 0.78, 4.48]} scale={[1.55, 0.08, 0.1]} castShadow />
          <mesh geometry={geo.box()} material={mats.sawn} position={[x, 0.24, 4.48]} scale={[1.55, 0.06, 0.08]} />
          {[-0.54, -0.18, 0.18, 0.54].map((dx) => (
            <mesh key={dx} geometry={geo.cylinder(6)} material={mats.trim} position={[x + dx, 0.51, 4.48]} scale={[0.045, 0.5, 0.045]} />
          ))}
        </group>
      ))}

      {/* East sunlit morning window frame + golden panes */}
      <group position={[HALF_W, 1.55, -1.1]}>
        <mesh geometry={geo.box()} material={mats.trim} position={[0, 0.74, 0]} scale={[0.34, 0.1, 1.66]} />
        <mesh geometry={geo.box()} material={mats.trim} position={[0, -0.74, 0]} scale={[0.38, 0.1, 1.72]} />
        <mesh geometry={geo.box()} material={mats.trim} position={[0, 0, -0.78]} scale={[0.34, 1.54, 0.1]} />
        <mesh geometry={geo.box()} material={mats.trim} position={[0, 0, 0.78]} scale={[0.34, 1.54, 0.1]} />
        <mesh geometry={geo.box()} material={mats.trim} position={[0, 0, 0]} scale={[0.28, 1.46, 0.05]} />
        <mesh geometry={geo.box()} material={mats.trim} position={[0, 0.08, 0]} scale={[0.28, 0.05, 1.5]} />
        <mesh geometry={geo.plane()} material={mats.sunGlass} position={[-0.02, 0, 0]} rotation={[0, -Math.PI / 2, 0]} scale={[1.46, 1.38, 1]} />
      </group>

      {/* Stone chimney & interior hearth with warm morning embers */}
      <InstancedPieces items={CHIMNEY_STONES} geometry={geo.softBox(0.12)} material={mats.stone} castShadow receiveShadow />
      <group position={[-HALF_W + 0.34, 0, -0.85]}>
        <mesh geometry={geo.box()} material={storybook({ color: '#5c3c28', roughness: 0.9 })} position={[0.12, 1.26, 0]} scale={[0.48, 0.12, 1.72]} castShadow />
        <mesh geometry={geo.box()} material={storybook({ color: '#1e1715', roughness: 1 })} position={[-0.04, 0.58, 0]} scale={[0.36, 0.98, 1.06]} />
        <mesh geometry={geo.cylinder(8)} material={storybook({ color: '#3b261b', roughness: 0.95 })} position={[0.06, 0.22, -0.14]} rotation={[Math.PI / 2, 0, 0.15]} scale={[0.16, 0.62, 0.16]} />
        <mesh geometry={geo.cylinder(8)} material={storybook({ color: '#472d1f', roughness: 0.95 })} position={[0.08, 0.21, 0.14]} rotation={[Math.PI / 2, 0, -0.2]} scale={[0.15, 0.58, 0.15]} />
        <mesh ref={emberMeshRef} geometry={geo.sphere(10)} material={mats.ember} position={[0.06, 0.17, 0.02]} scale={[0.18, 0.08, 0.36]} />
        <pointLight ref={hearthLightRef} color="#ff8d44" intensity={1.25} distance={4.4} decay={2} position={[0.38, 0.48, 0]} />
      </group>

      {/* Pitched cedar-shingle gable roof, porch roof & settled autumn leaves */}
      <group ref={roofRef}>
        {[-1, 1].map((s) => (
          <group key={s}>
            <mesh
              geometry={geo.box()}
              material={mats.shingle}
              position={[s * 1.82, 3.82, 0.2]}
              rotation={[0, 0, -s * pitch]}
              scale={[slopeLen, 0.14, 7.4]}
              castShadow
              receiveShadow
            />
            <mesh
              geometry={geo.box()}
              material={mats.trim}
              position={[s * 1.82, 3.76, 3.92]}
              rotation={[0, 0, -s * pitch]}
              scale={[slopeLen + 0.08, 0.16, 0.08]}
            />
            <mesh
              geometry={geo.box()}
              material={mats.trim}
              position={[s * 1.82, 3.76, -3.52]}
              rotation={[0, 0, -s * pitch]}
              scale={[slopeLen + 0.08, 0.16, 0.08]}
            />
          </group>
        ))}
        {/* Gable end log triangles & loft round window */}
        <group ref={southUpperRef}>
          {[3.15, 3.45, 3.75, 4.05, 4.35].map((y, idx) => {
            const span = Math.max(0.7, (4.72 - y) * 3.4)
            return (
              <group key={y}>
                <mesh geometry={geo.cylinder(10)} material={mats.bark} position={[0, y, HALF_D]} rotation={[0, 0, Math.PI / 2]} scale={[0.24, span, 0.24]} castShadow />
                <mesh geometry={geo.cylinder(10)} material={mats.bark} position={[0, y, -HALF_D]} rotation={[0, 0, Math.PI / 2]} scale={[0.24, span, 0.24]} castShadow />
                {idx === 2 ? (
                  <mesh geometry={geo.cylinder(20)} material={mats.sunGlass} position={[0, y + 0.1, HALF_D + 0.13]} rotation={[Math.PI / 2, 0, 0]} scale={[0.52, 0.04, 0.52]} />
                ) : null}
              </group>
            )
          })}
          {/* Porch shed awning */}
          <mesh
            geometry={geo.box()}
            material={mats.shingle}
            position={[0, 2.74, 3.92]}
            rotation={[0.22, 0, 0]}
            scale={[6.55, 0.11, 1.68]}
            castShadow
          />
        </group>
        <InstancedPieces items={ROOF_LEAVES} geometry={geo.softBox(0.2)} material={mats.wood} />
      </group>

      {/* Braided cabin hearth rug */}
      <mesh geometry={geo.cylinder(28)} material={mats.rugA} position={[0, 0.118, 0.55]} scale={[2.55, 0.018, 2.05]} receiveShadow />
      <mesh geometry={geo.cylinder(28)} material={mats.rugB} position={[0, 0.122, 0.55]} scale={[2.05, 0.018, 1.62]} receiveShadow />
      <mesh geometry={geo.cylinder(28)} material={mats.rugA} position={[0, 0.126, 0.55]} scale={[1.45, 0.018, 1.12]} receiveShadow />

      {/* Cabin interior furnishings & last night's cinnamon toast plate */}
      <Bed position={[-1.85, 0.08, -1.75]} rotation={0.08} />
      <Desk position={[2.05, 0.08, -2.2]} rotation={-0.16} />
      <CurtainWindow
        position={[-2.96, 1.52, 1.4]}
        rotation={Math.PI / 2}
        curtain="#f2dec6"
        glowColor="#ffd8a4"
      />

      {/* Low timber sideboard with the peach keepsake & last night's cinnamon toast plate */}
      <mesh geometry={geo.softBox(0.05)} material={mats.sawn} position={[0.35, 0.48, -2.58]} scale={[1.56, 0.78, 0.56]} castShadow receiveShadow />
      <mesh geometry={geo.cylinder(20)} material={mats.cream} position={[-0.12, 0.89, -2.52]} scale={[0.3, 0.025, 0.3]} />
      <mesh geometry={geo.cylinder(14)} material={mats.coral} position={[0.14, 0.94, -2.58]} scale={[0.09, 0.11, 0.09]} />

      {/* Journal, wildflower jar, photograph, little cheetah & peach */}
      <mesh
        geometry={geo.softBox(0.03)}
        material={storybook({ color: '#8a553f', roughness: 0.88, rim: 0.3 })}
        position={[1.78, 0.94, -2.2]}
        rotation={[0, 0.38, 0]}
        scale={[0.34, 0.07, 0.44]}
        castShadow
      />
      <mesh geometry={geo.cylinder(10)} material={glow('#fff3da', 0.55)} position={[2.55, 1.02, -2.3]} scale={[0.14, 0.28, 0.14]} />
      <FlowerField count={4} center={[2.55, -2.3]} size={[0.14, 0.14]} height={() => 1.12} seed={3} scale={0.82} colors={['#e88b38', '#f2c14e', '#d1493b']} />
      <PictureFrame position={[2.32, 1.1, -2.06]} rotation={-0.28} scale={0.8} />
      <PictureFrame position={[0.18, 1.88, -2.92]} rotation={-0.02} scale={0.88} tint="#d89d6a" />

      <mesh geometry={geo.box()} material={mats.sawn} position={[-2.42, 1.72, -2.86]} scale={[1.18, 0.06, 0.44]} />
      <CheetahFigure position={[-2.42, 1.76, -2.86]} rotation={0.65} scale={0.42} />
      <PeachObject position={[0.42, 0.96, -2.46]} scale={0.68} />

      {/* Golden autumn morning sunbeams slanting through the east window, west window, and open doorway */}
      <LightShafts
        positions={[
          [2.1, 0.12, -1.1],
          [-2.05, 0.22, 1.35],
          [-0.1, 0.12, 2.5],
        ]}
        color="#ffd79a"
        opacity={0.14}
        height={3.15}
        radius={0.82}
        tilt={0.72}
        azimuth={-Math.PI / 3}
      />

      {/* Morning indoor fill + sunlit doorway spill */}
      <pointLight color="#ffd8a8" intensity={2.4} distance={7.2} decay={1.8} position={[0.2, 2.45, -0.2]} />
      <pointLight color="#ffe2b8" intensity={1.9} distance={6.4} decay={1.8} position={[1.9, 1.7, -1.0]} />
      <pointLight color="#ffc98c" intensity={1.6} distance={5.6} decay={1.8} position={[0, 1.8, 3.4]} />

      {/* Gentle chimney woodsmoke drifting into the crisp autumn air */}
      <Particles
        kind="dust"
        count={30}
        center={[-HALF_W - 0.18, 6.2, -0.85]}
        size={[1.05, 2.8, 1.05]}
        color="#f2e6d8"
        scale={0.15}
        opacity={0.3}
        seed={93}
      />
      {/* Warm rising fireplace micro-embers & sunlit dust motes dancing in the cabin sunbeams */}
      <Particles
        kind="ember"
        count={12}
        center={[-HALF_W + 0.46, 0.35, -0.85]}
        size={[0.36, 0.72, 0.65]}
        color="#ff9d4c"
        scale={0.018}
        opacity={0.78}
        seed={49}
      />
      <Particles
        kind="pollen"
        count={34}
        center={[0.2, 0.38, -0.1]}
        size={[5.4, 2.35, 5.4]}
        color="#ffe8bc"
        scale={0.022}
        opacity={0.44}
        seed={47}
      />
    </group>
  )
}

const CREEK_X = 24.5
const CREEK_WATER_Y = -0.46

const COTTAGE_BRIDGE: BridgeDeckSpec = {
  position: [24.4, 0.14, 9.1],
  rotation: Math.PI / 2,
  length: 8.6,
  width: 2.3,
  arch: 0.68,
}

function cottageTerrainHeight(x: number, z: number) {
  // Level clearing around the cabin & porch so indoor/porch footing is crisp,
  // rolling autumn hills beyond, and a shallow woodland creek channel at x≈24.5.
  const d = Math.hypot(x, z - 1)
  const flat = Math.min(1, Math.max(0, (d - 13.5) / 21))
  const rolling = fbm(x * 0.028 + 3.1, z * 0.028, 3) * 2.8 * flat
  const ridge = Math.max(0, d - 54) * 0.34

  // Autumn creek channel running north–south near x = 24.5 (bridged at z = 9).
  const creekDist = Math.abs(x - (CREEK_X + Math.sin(z * 0.08) * 2.2))
  const creekCut = creekDist < 4.2 ? -0.92 * Math.cos((creekDist / 4.2) * Math.PI * 0.5) ** 2 : 0

  return rolling + ridge + creekCut
}

function cottageHeight(x: number, z: number) {
  return sampleBridgeDeck(x, z, COTTAGE_BRIDGE, cottageTerrainHeight(x, z))
}

function isOnPath(x: number, z: number) {
  return distToPath(x, z, PATH).dist < 2.15 || distToPath(x, z, CLEARING_WALK).dist < 1.45
}

function inCreek(x: number, z: number) {
  return Math.abs(x - (CREEK_X + Math.sin(z * 0.08) * 2.2)) < 3.6
}

export function CottageScene() {
  const [left, setLeft] = useState(false)
  const [figure, setFigure] = useState(0)
  const [figureAt, setFigureAt] = useState<[number, number]>([14, 10])
  const [figureFacing, setFigureFacing] = useState(Math.PI)

  const revealFigure = useCallback(() => {
    const px = runtime.playerPos.x
    const pz = runtime.playerPos.z
    const x = Math.min(44, Math.max(14, px + 10))
    const z = pz + (px < 8 ? 2.2 : 0.6)
    setFigureAt([x, z])
    setFigureFacing(Math.atan2(px - x, pz - z))
    setFigure(1)
  }, [])

  // Cabin walls, porch railing, furniture & creek bridge railings
  useColliders(
    () => [
      // Stacked-log cabin walls (doorway open on south +Z between x = -0.78 and +0.78)
      { kind: 'box', x: 0, z: -3.1, hw: 3.25, hd: 0.26, rot: 0 },
      { kind: 'box', x: -3.1, z: 0, hw: 0.26, hd: 3.25, rot: 0 },
      { kind: 'box', x: 3.1, z: 0, hw: 0.26, hd: 3.25, rot: 0 },
      { kind: 'box', x: -2.05, z: 3.1, hw: 1.25, hd: 0.26, rot: 0 },
      { kind: 'box', x: 2.05, z: 3.1, hw: 1.25, hd: 0.26, rot: 0 },
      // Porch railings (leaving wide central steps open from x = -1.1 to +1.1)
      { kind: 'box', x: -2.0, z: 4.48, hw: 0.82, hd: 0.16, rot: 0 },
      { kind: 'box', x: 2.0, z: 4.48, hw: 0.82, hd: 0.16, rot: 0 },
      // Interior furniture
      { kind: 'box', x: -1.85, z: -1.75, hw: 0.92, hd: 1.05, rot: 0.08 },
      { kind: 'box', x: 2.05, z: -2.2, hw: 0.72, hd: 0.45, rot: -0.16 },
      { kind: 'box', x: 0.35, z: -2.58, hw: 0.8, hd: 0.32, rot: 0 },
    ],
    [],
  )

  useObjective(
    left ? [49, 0, 7] : [0, 0, 6.2],
    left ? 'the autumn trail to Ty Warner Park' : 'the open cabin door',
  )

  // Opening cinematic: golden morning sunbeams inside the log cabin, looking toward the open autumn doorway.
  useSceneIntro(() => {
    const s = useGame.getState()
    s.setNarration(OPENING_LINE)
    void director
      .play(
        [
          { pos: [-1.8, 1.85, 1.4], look: [0.4, 1.0, -1.6], duration: 0.1 },
          { pos: [-0.9, 1.58, -1.1], look: [0.1, 1.05, 3.2], duration: 4.2 },
          { pos: [0.15, 1.62, -2.2], look: [0.15, 1.05, 4.4], duration: 3.2 },
        ],
        { skipAfter: 1.2, returnTime: 1.0 },
      )
      .then((result) => {
        if (result === 'cancelled') return
        s.setNarration(null)
        const card = CHAPTER_TITLES.cottage
        s.showChapterCard(card.title, card.subtitle)
      })
  }, 0.75)

  const trees = useMemo<TreeSpec[]>(() => {
    const rand = mulberry32(202)
    const out: TreeSpec[] = []
    for (let i = 0; i < 270; i++) {
      const x = (rand() - 0.5) * 136
      const z = (rand() - 0.5) * 136
      const d = Math.hypot(x, z - 1)
      if (d < 13.5) continue
      if (distToPath(x, z, PATH).dist < 4.4) continue
      if (distToPath(x, z, CLEARING_WALK).dist < 3.4) continue
      if (inCreek(x, z)) continue
      if (Math.abs(x - 49) < 7 && Math.abs(z - 7) < 7) continue
      const roll = rand()
      out.push({
        x,
        z,
        y: cottageHeight(x, z),
        scale: 0.85 + rand() * 0.95,
        rotation: rand() * Math.PI * 2,
        style: roll < 0.22 ? 'pine' : roll < 0.46 ? 'roadside' : 'round',
      })
    }
    // Outer autumn ridge canopy framing the horizon
    for (let j = 0; j < 110; j++) {
      const angle = (j / 110) * Math.PI * 2 + rand() * 0.05
      const rad = 54 + rand() * 18
      const x = Math.cos(angle) * rad
      const z = Math.sin(angle) * rad
      if (Math.abs(x - 50) < 9 && Math.abs(z - 7) < 9) continue
      out.push({
        x,
        z,
        y: cottageHeight(x, z),
        scale: 1.05 + rand() * 0.9,
        rotation: rand() * Math.PI * 2,
        style: j % 4 === 0 ? 'pine' : 'round',
      })
    }
    return out
  }, [])

  const accept = useCallback(
    (x: number, z: number) => Math.hypot(x, z - 0.5) > 7.8 && !isOnPath(x, z) && !inCreek(x, z),
    [],
  )

  const talk = (id: string) => () => {
    useGame.getState().startDialogue(getDialogue(id))
    audio.cue('ui')
  }

  return (
    <SceneKit
      chapter="cottage"
      palette={palette}
      height={cottageHeight}
      bounds={{ minX: -64, maxX: 58, minZ: -60, maxZ: 60 }}
      spawn={{ position: [0.15, 0.095, -0.35], facing: 0 }}
      ambience="bedroom"
      music="cottage"
      stars={0.08}
      wind={1.15}
      surface="grass"
      mist={0.62}
      mistHeight={0.95}
      mistColor="#d8a97c"
      fogLayer={11}
      fogGround={0.54}
      volumetricLight={0.13}
      volumetricColor="#ffd79e"
    >
      <CameraFraming distance={3.25} lookHeight={0.96} />
      <Clouds count={12} height={64} spread={320} color="#fff1dc" opacity={0.68} />

      <Terrain
        height={cottageTerrainHeight}
        width={150}
        depth={150}
        step={1.6}
        palette={palette}
        tint={cottageTint}
        season="autumn"
      />

      {/* ── The Log Cabin ───────────────────────────────────────────────── */}
      <AutumnLogCabin />

      {/* ── Cabin interior inspections ──────────────────────────────────── */}
      <Interactable id="bedroom-journal" verb="inspect" label="her journal" position={[1.78, 0.9, -2.2]} radius={1.6} onInteract={talk('bedroom.journal')} />
      <Interactable id="bedroom-window" verb="inspect" label="the window" position={[-2.9, 1.2, 1.4]} radius={1.7} onInteract={talk('bedroom.window')} />
      <Interactable id="bedroom-cheetah" verb="inspect" label="the little cheetah" position={[-2.42, 1.7, -2.86]} radius={1.7} onInteract={talk('bedroom.cheetah')} />
      <Interactable id="bedroom-peach" verb="inspect" label="the peach" position={[0.42, 0.95, -2.46]} radius={1.5} onInteract={talk('bedroom.peach')} />
      <Interactable id="bedroom-frame" verb="inspect" label="the photograph" position={[2.32, 1.0, -2.06]} radius={1.5} onInteract={talk('bedroom.frame')} />
      <Interactable id="bedroom-flowers" verb="inspect" label="the autumn wildflowers" position={[2.55, 0.98, -2.3]} radius={1.4} onInteract={talk('bedroom.flowers')} />
      <Interactable id="cabin-morning-hearth" verb="inspect" label="the warm embers" position={[-2.65, 0.6, -0.85]} radius={1.55} onInteract={talk('cottage.hearth')} />
      <Interactable id="cabin-toast-plate" verb="inspect" label="last night’s plate" position={[-0.12, 0.9, -2.52]} radius={1.45} onInteract={talk('cottage.toastPlate')} />

      {/* ── Sparkling Autumn Woodland Creek & Footbridge ────────────────── */}
      <Water
        width={7.5}
        depth={136}
        position={[CREEK_X, CREEK_WATER_Y, 0]}
        shallow="#5f7d6e"
        deep="#2c443e"
        glint="#ffd294"
        sunDir={palette.sunDir}
      />
      <Bridge
        position={COTTAGE_BRIDGE.position}
        rotation={COTTAGE_BRIDGE.rotation}
        length={COTTAGE_BRIDGE.length}
        width={COTTAGE_BRIDGE.width}
        arch={COTTAGE_BRIDGE.arch}
      />
      <Interactable
        id="cottage-creek"
        verb="inspect"
        label="the autumn creek"
        position={[24.4, 0.3, 11.4]}
        radius={2.6}
        onInteract={talk('cottage.creek')}
      />

      {/* Distant figure down the leaf-strewn trail */}
      <Silhouette
        position={[figureAt[0], cottageHeight(figureAt[0], figureAt[1]), figureAt[1]]}
        rotation={figureFacing}
        presence={figure}
        approachFrom={5}
      />

      {/* ── The Autumn Clearing, Porch Yard & Explore Loop ──────────────── */}
      <Fence points={[[-6.2, 13], [-7.5, 5], [-8.2, -5.5]]} />
      <Fence points={[[6.4, 13], [11.5, 13.4], [18.5, 12.2]]} />
      <Fence points={[[-14.5, 14.2], [-20.5, 11.5], [-23.5, 4.5]]} collide={false} />

      <Lantern position={[0.95, 2.52, 4.38]} style="hanging" height={0} color="#ffc47e" />
      <Lantern position={[3.6, cottageHeight(3.6, 6.4), 6.4]} realLight intensity={4.5} />
      <Lantern position={[15.5, cottageHeight(15.5, 10.8), 10.8]} />
      <Lantern position={[33, cottageHeight(33, 8.5), 8.5]} />
      <Lantern position={[-15.2, cottageHeight(-15.2, 11.8), 11.8]} />

      {/* Scenic overlook bench on the west side of the cabin clearing so she can walk around & take in the woods */}
      <Bench
        position={[-16.8, cottageHeight(-16.8, 12.4) + 0.06, 12.4]}
        rotation={Math.atan2(0 - -16.8, 2 - 12.4)}
      />
      <Interactable
        id="cottage-clearing-bench"
        verb="sit"
        label="the clearing bench"
        position={[-16.8, 0, 12.4]}
        radius={2.2}
        onInteract={talk('cottage.clearingBench')}
      />

      {/* Trailhead fingerpost pointing around the cabin woods and onward to Ty Warner Park */}
      <Signpost
        position={[10, cottageHeight(10, 11.2), 11.2]}
        rotation={-0.25}
        arms={[
          { text: 'Ty Warner Park', angle: 0.15, height: 2.08 },
          { text: 'Cabin Clearing', angle: 3.1, height: 1.72 },
        ]}
      />
      <Interactable
        id="cottage-sign"
        verb="inspect"
        label="the trail sign"
        position={[10, 0, 11.2]}
        radius={2.2}
        onInteract={talk('cottage.sign')}
      />

      {/* Durk basking by the sunny porch steps, Apollo chasing falling autumn leaves across the yard */}
      <PettableDog
        id="durk-cottage"
        dialogueId="dog.durk"
        dialogueAgainId="dog.durk.again"
        position={[2.35, cottageHeight(2.35, 5.45), 5.45]}
        rotation={-0.75}
        behavior="sleep"
        seed={11}
      />
      <PettableDog
        id="apollo-cottage"
        name={APOLLO_NAME}
        coat="apollo"
        registerToCompass={false}
        dialogueId="dog.apollo"
        dialogueAgainId="dog.apollo.again"
        position={[-4.2, cottageHeight(-4.2, 8.6), 8.6]}
        behavior="fireflies"
        roamRadius={2.4}
        seed={12}
        groundHeight={cottageHeight}
      />

      {/* Stepping out of the cabin door for the first time: panoramic sweep of the autumn woods & cabin */}
      <Trigger
        position={[0, 0, 5.5]}
        radius={2.3}
        onEnter={() => {
          if (left) return
          setLeft(true)
          void audio.ambience('cottage', 2.5)
          void director
            .play(
              [
                { pos: [0, 1.9, 9.2], look: [0, 2.1, 0], duration: 0.1 },
                { pos: [-5.5, 3.4, 13.8], look: [12, 2.2, 4], duration: 3.2 },
                { pos: [-7.2, 4.3, 15.2], look: [36, 2.8, 6], duration: 2.8 },
              ],
              { skipAfter: 1.0 },
            )
            .then((result) => {
              if (result === 'cancelled') return
              setTimeout(revealFigure, SILHOUETTE_DELAY_MS)
              setTimeout(() => {
                useGame.getState().startDialogue([
                  { speaker: null, text: 'I was nothing when I met you.' },
                ])
              }, SILHOUETTE_DELAY_MS + 3200)
              setTimeout(() => setFigure(0), SILHOUETTE_DELAY_MS + 11000)
            })
        }}
      />

      {/* East trailhead exit → Ty Warner Park (first mission!). */}
      <Trigger
        position={[49.5, 0, 7]}
        radius={3.6}
        onEnter={() => {
          useGame.getState().transitionToChapter('town')
        }}
      />

      {/* ── Hollow-Grade Autumn Forest, Photogrammetry Scans & Foliage ───── */}
      <TreeField
        trees={trees}
        palette={palette}
        trunkColor="#5c422f"
        canopyPalette={AUTUMN_CANOPY}
        sway={0.055}
      />
      <RockTrail path={PATH} height={cottageHeight} edge={2.25} density={0.75} color="#847261" />
      <GrassField
        count={1250}
        center={[4, 4]}
        size={[120, 120]}
        height={cottageHeight}
        accept={accept}
        colorA="#9e823c"
        colorB="#665327"
        seed={23}
      />
      <FlowerField
        count={135}
        center={[6, 8]}
        size={[82, 74]}
        height={cottageHeight}
        accept={accept}
        colors={['#e89438', '#f4c752', '#d45338', '#f2e4c8']}
        seed={29}
      />
      <RockField count={28} center={[0, 0]} size={[118, 118]} height={cottageHeight} accept={accept} seed={31} color="#7e756c" scale={0.92} />
      <BushField
        count={88}
        center={[2, 4]}
        size={[115, 115]}
        height={cottageHeight}
        accept={accept}
        seed={33}
        colorA="#b55427"
        colorB="#7d3b1e"
      />
      <FernField count={310} center={[2, 4]} size={[110, 110]} height={cottageHeight} accept={accept} seed={35} color="#9c5e2c" />
      <MushroomField count={30} center={[5, 9]} size={[34, 18]} height={cottageHeight} accept={accept} seed={88} capColor="#c4563c" glowColor="#ffd089" />
      <LogField count={14} center={[-4, -8]} size={[96, 88]} height={cottageHeight} accept={accept} seed={37} color="#5e4330" />

      {/* Cabin yard details: stacked firewood, autumn planters, crates */}
      <Woodpile position={[-4.5, cottageHeight(-4.5, 0.8), 0.8]} rotation={0.22} />
      <Woodpile position={[4.3, cottageHeight(4.3, -1.6), -1.6]} rotation={-1.45} />
      <Clutter position={[4.4, cottageHeight(4.4, 2.8), 2.8]} rotation={-0.4} seed={3} />
      <Planter position={[-1.65, cottageHeight(-1.65, 4.85), 4.85]} rotation={0.1} bloom="#e06b2f" />
      <Planter position={[1.65, cottageHeight(1.65, 4.85), 4.85]} rotation={-0.12} bloom="#f2b23d" />

      {/* ── Drifting Morning Mist, Swirling 3D Autumn Leaves & Golden Motes ── */}
      <MistRibbons
        count={12}
        center={[CREEK_X, 0, 6]}
        size={[16, 1.2, 62]}
        height={cottageHeight}
        color="#e4c39b"
        opacity={0.14}
        ribbonScale={[14, 6.5]}
        altitude={0.55}
        seed={411}
      />
      <MistRibbons
        count={10}
        center={[-10, 0, 8]}
        size={[46, 1.4, 44]}
        height={cottageHeight}
        color="#dfb78a"
        opacity={0.11}
        ribbonScale={[16, 7.5]}
        altitude={0.65}
        seed={413}
      />
      <LightShafts
        positions={[
          [16, cottageHeight(16, 11), 11],
          [-14, cottageHeight(-14, 9), 9],
          [32, cottageHeight(32, 6), 6],
        ]}
        color="#ffd79e"
        opacity={0.09}
        height={13}
        radius={2.2}
        tilt={0.38}
        azimuth={-0.65}
      />
      <Particles
        kind="leaf"
        count={210}
        center={[0, 3.5, 0]}
        size={[52, 11, 52]}
        colors={AUTUMN_CANOPY.slice(0, 6)}
        scale={0.14}
        followPlayer
        seed={404}
      />
      <Particles kind="firefly" count={26} center={[18, 1.3, 9]} size={[36, 2.6, 10]} color={palette.accentWarm} seed={41} />
      <Particles kind="pollen" count={42} center={[6, 1.8, 6]} size={[48, 4.5, 40]} color="#ffe5b4" seed={43} />
      <Butterflies count={8} center={[8, 0, 9]} radius={13} />
      <FireflyMoths count={6} center={[24, 0, 9]} radius={8} height={1.4} glowColor="#ffd086" seed={415} />
      <Birds count={9} center={[0, 0, -28]} altitude={38} radius={84} />
    </SceneKit>
  )
}

const pathColor = new THREE.Color('#9f7b56')
const creekBedColor = new THREE.Color('#4a4339')

function cottageTint(x: number, z: number) {
  if (inCreek(x, z)) return creekBedColor
  return isOnPath(x, z) ? pathColor : null
}
