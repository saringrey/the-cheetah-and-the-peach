import { Suspense, useMemo, useRef, useLayoutEffect, memo } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { useGLTF, useTexture } from '@react-three/drei'
import { geo, storybook, roundedBoxGeometry } from '../../utils/assets'
import { mulberry32, clamp01 } from '../../utils/math'
import { useGame } from '../../store/gameStore'
import { runtime, type Collider } from '../../store/runtime'
import { audio } from '../audio/audio'
import { useQualityProfile } from '../performance/useQualityProfile'
import type { Palette } from './palettes'
import {
  getBotanicalHardwoodGeometries,
  getBotanicalLeafAtlas,
  getHollowSpruceGeometries,
  stampGroundAO,
  useHollowBundle,
} from './hollowAssets'
import { foliagePhysicsUniforms, stepFoliagePhysics } from '../physics/worldPhysics'

/* ────────────────────────────────────────────────────────────────────────────
 * Wind
 * A single shared uniform object drives every swaying thing in the scene, so
 * canopies, grass and flowers all move in the same gust.
 * ──────────────────────────────────────────────────────────────────────────── */

export const windUniforms = {
  uTime: { value: 0 },
  uWind: { value: 1 },
}

export function WindDriver({
  strength = 1,
  gustX,
  gustZ,
}: {
  strength?: number
  gustX?: number
  gustZ?: number
}) {
  useFrame((state, rawDt) => {
    const t = state.clock.elapsedTime
    windUniforms.uTime.value = t
    const reduce = useGame.getState().settings.reduceMotion
    const w = strength * (reduce ? 0.3 : 1)
    windUniforms.uWind.value = w
    const gx = gustX ?? (Math.sin(t * 0.68) * 0.6 + 0.55) * w
    const gz = gustZ ?? (Math.cos(t * 0.49) * 0.45 - 0.32) * w
    stepFoliagePhysics(Math.min(rawDt, 0.05), runtime.playerPos, gx, gz)
  })
  return null
}

/**
 * Clones a cached storybook material while preserving its custom shader hooks
 * so callers can safely add per-field sway or texture overrides and dispose it.
 */
function cloneStorybook(opts: Parameters<typeof storybook>[0]): THREE.MeshStandardMaterial {
  const base = storybook(opts)
  const mat = base.clone()
  mat.onBeforeCompile = base.onBeforeCompile
  mat.customProgramCacheKey = base.customProgramCacheKey
  return mat
}

interface SwayUniformBag {
  uGustAmount: { value: number }
  uGustPower: { value: number }
  uGustFreq: { value: number }
  uGlintStrength: { value: number }
  uGlintColor: { value: THREE.Color }
  uPlayerPush: { value: number }
}

/**
 * Adds a travelling wind-gust wave, optional player-parting spring physics,
 * and subtle dew/sun-glint tip sheen to any MeshStandardMaterial.
 *
 * Strictly idempotent across React 19 StrictMode double-effects and prop updates.
 */
function applySway(
  mat: THREE.MeshStandardMaterial,
  amount: number,
  bendPower: number,
  frequency: number,
  instanced: boolean,
  glintStrength = 0.2,
  glintColor = '#ffe6be',
  playerPush = 0,
) {
  const existing = mat.userData.__swayUniforms as SwayUniformBag | undefined
  if (existing) {
    existing.uGustAmount.value = amount
    existing.uGustPower.value = bendPower
    existing.uGustFreq.value = frequency
    existing.uGlintStrength.value = glintStrength
    existing.uGlintColor.value.set(glintColor)
    existing.uPlayerPush.value = playerPush
    return
  }

  const baseCompile =
    (mat.userData.__baseOnBeforeCompile as THREE.Material['onBeforeCompile'] | undefined) ??
    mat.onBeforeCompile
  mat.userData.__baseOnBeforeCompile = baseCompile
  const hasBase = Boolean(baseCompile && baseCompile !== THREE.Material.prototype.onBeforeCompile)

  const bag: SwayUniformBag = {
    uGustAmount: { value: amount },
    uGustPower: { value: bendPower },
    uGustFreq: { value: frequency },
    uGlintStrength: { value: glintStrength },
    uGlintColor: { value: new THREE.Color(glintColor) },
    uPlayerPush: { value: playerPush },
  }
  mat.userData.__swayUniforms = bag

  mat.onBeforeCompile = (shader, renderer) => {
    if (hasBase) baseCompile(shader, renderer)
    shader.uniforms.uWindTime = windUniforms.uTime
    shader.uniforms.uWindStrength = windUniforms.uWind
    shader.uniforms.uGustAmount = bag.uGustAmount
    shader.uniforms.uGustPower = bag.uGustPower
    shader.uniforms.uGustFreq = bag.uGustFreq
    shader.uniforms.uGlintStrength = bag.uGlintStrength
    shader.uniforms.uGlintColor = bag.uGlintColor
    shader.uniforms.uPlayerPush = bag.uPlayerPush
    shader.uniforms.uPhysPlayerPos = foliagePhysicsUniforms.uPhysPlayerPos
    shader.uniforms.uPhysPlayerTrail = foliagePhysicsUniforms.uPhysPlayerTrail
    shader.uniforms.uPhysGustVec = foliagePhysicsUniforms.uPhysGustVec

    if (!shader.vertexShader.includes('uniform float uWindTime;')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uWindTime;
           uniform float uWindStrength;
           uniform float uGustAmount;
           uniform float uGustPower;
           uniform float uGustFreq;
           uniform float uPlayerPush;
           uniform vec3 uPhysPlayerPos;
           uniform vec3 uPhysPlayerTrail;
           uniform vec2 uPhysGustVec;
           varying float vSwayTip;
           varying float vGustWave;
           varying vec3 vSwayWorld;
           varying vec3 vSwayNormalW;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           {
             mat4 swMatL = modelMatrix;
             #ifdef USE_INSTANCING
               swMatL = modelMatrix * instanceMatrix;
             #endif
             vec3 swayOrigin = swMatL[3].xyz;
             float swayH = max( transformed.y, 0.0 );
             float swayW = pow( clamp( swayH / max( uGustAmount * 0.0001 + 2.0, 0.001 ), 0.0, 1.0 ), uGustPower );
             float ph = swayOrigin.x * 0.35 + swayOrigin.z * 0.27;

             // Coherent travelling wind-gust wave front + directional gust vector
             float waveFront = dot( swayOrigin.xz, vec2( 0.105, 0.082 ) ) - uWindTime * ( 0.82 + uGustFreq * 0.35 );
             float gustWave = 0.5 + 0.5 * sin( waveFront );
             gustWave *= gustWave;
             float crossSwell = sin( dot( swayOrigin.xz, vec2( -0.068, 0.125 ) ) - uWindTime * 0.46 );
             float flutter = sin( uWindTime * uGustFreq * 1.95 + ph * 2.2 + swayH * 1.4 ) * 0.28;
             float gust = ( 0.32 + 0.92 * gustWave ) * ( 0.68 + 0.32 * crossSwell ) + flutter;
             float amp = uGustAmount * uWindStrength * swayW * swayH;

             vec2 gustBias = vec2(
               0.88 + clamp( uPhysGustVec.x * 0.28, -0.45, 0.45 ),
               0.5 + clamp( uPhysGustVec.y * 0.28, -0.45, 0.45 )
             );
             vec3 worldDelta = vec3(
               gust * amp * gustBias.x,
               -abs( gust * amp ) * 0.12,
               ( gust * gustBias.y + cos( uWindTime * uGustFreq * 0.51 + ph * 1.4 ) * 0.34 ) * amp
             );

             // Real-time interactive player-parting spring wake in grass / ferns / bushes
             if ( uPlayerPush > 0.01 && abs( swayOrigin.y - uPhysPlayerPos.y ) < 2.4 ) {
               vec2 seg = uPhysPlayerTrail.xz - uPhysPlayerPos.xz;
               float segLen2 = dot( seg, seg );
               float proj = segLen2 > 1e-5 ? clamp( dot( swayOrigin.xz - uPhysPlayerPos.xz, seg ) / segLen2, 0.0, 1.0 ) : 0.0;
               vec2 wakePt = uPhysPlayerPos.xz + seg * proj;
               vec2 awayNow = swayOrigin.xz - uPhysPlayerPos.xz;
               vec2 awayWake = swayOrigin.xz - wakePt;
               float dNow = length( awayNow );
               float dWake = length( awayWake );
               float pushNow = smoothstep( 1.25, 0.14, dNow );
               float pushWake = smoothstep( 1.08, 0.14, dWake ) * 0.68;
               float push = max( pushNow, pushWake ) * uPlayerPush * clamp( swayW * 1.45 + 0.12, 0.0, 1.0 );
               vec2 pushDir = dNow <= dWake + 0.14
                 ? normalize( awayNow + vec2( 0.0013, 0.0019 ) )
                 : normalize( awayWake + vec2( 0.0013, 0.0019 ) );
               worldDelta.x += pushDir.x * push * 0.62;
               worldDelta.z += pushDir.y * push * 0.62;
               worldDelta.y -= push * 0.32;
             }

             // Convert world displacement cleanly into rotated/scaled local coordinates
             vec3 lc0 = swMatL[0].xyz;
             vec3 lc1 = swMatL[1].xyz;
             vec3 lc2 = swMatL[2].xyz;
             transformed += vec3(
               dot( lc0, worldDelta ) / max( dot( lc0, lc0 ), 1e-5 ),
               dot( lc1, worldDelta ) / max( dot( lc1, lc1 ), 1e-5 ),
               dot( lc2, worldDelta ) / max( dot( lc2, lc2 ), 1e-5 )
             );
             vSwayTip = clamp( swayH / 1.35, 0.0, 1.0 );
             vGustWave = gustWave * clamp( uWindStrength, 0.0, 1.5 );
           }`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           {
             mat4 swMat = modelMatrix;
             #ifdef USE_INSTANCING
               swMat = modelMatrix * instanceMatrix;
             #endif
             vSwayWorld = ( swMat * vec4( transformed, 1.0 ) ).xyz;
             vec3 swC0 = swMat[0].xyz;
             vec3 swC1 = swMat[1].xyz;
             vec3 swC2 = swMat[2].xyz;
             vec3 swN = swC0 * ( objectNormal.x / max( dot( swC0, swC0 ), 1e-6 ) )
                      + swC1 * ( objectNormal.y / max( dot( swC1, swC1 ), 1e-6 ) )
                      + swC2 * ( objectNormal.z / max( dot( swC2, swC2 ), 1e-6 ) );
             vSwayNormalW = normalize( swN );
           }`,
        )
    }

    if (!shader.fragmentShader.includes('uniform float uGlintStrength;')) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uWindTime;
           uniform float uGlintStrength;
           uniform vec3 uGlintColor;
           varying float vSwayTip;
           varying float vGustWave;
           varying vec3 vSwayWorld;
           varying vec3 vSwayNormalW;`,
        )
        .replace(
          '#include <tonemapping_fragment>',
          `{
             if ( uGlintStrength > 0.001 ) {
               vec3 swV = normalize( cameraPosition - vSwayWorld );
               vec3 swN = normalize( vSwayNormalW );
               if ( !gl_FrontFacing ) swN = -swN;
               float swFres = pow( 1.0 - max( dot( swN, swV ), 0.0 ), 2.6 );
               float swUp = clamp( swN.y * 0.5 + 0.5, 0.0, 1.0 );
               float swCamDist = length( cameraPosition - vSwayWorld );
               float swDist = 1.0 - smoothstep( 16.0, 62.0, swCamDist );
               float swPinFade = 1.0 - smoothstep( 4.0, 24.0, swCamDist );
               // Jittered radial dew pinpoint on sunlit tips (zero flat square tiles).
               vec2 dewPos = vSwayWorld.xz * 15.0 + vec2( vSwayWorld.y * 4.7, -vSwayWorld.y * 3.9 );
               vec2 dewCell = floor( dewPos );
               vec2 dewFrac = fract( dewPos ) - 0.5;
               vec2 dewHash = fract( sin( vec2(
                 dot( dewCell, vec2( 127.1, 311.7 ) ),
                 dot( dewCell, vec2( 269.5, 183.3 ) )
               ) ) * 43758.5453 );
               float dewPick = fract( sin( dot( dewCell, vec2( 419.2, 371.9 ) ) ) * 43758.5453 );
               vec2 dewJitter = ( dewHash - 0.5 ) * 0.68;
               float dewSpot = smoothstep( 0.13, 0.0, length( dewFrac - dewJitter ) );
               float dewFlash = pow( 0.5 + 0.5 * sin( dewPick * 48.0 + uWindTime * 0.95 ), 12.0 );
               float dewPinpoint = step( 0.85, dewPick ) * dewSpot * dewFlash;
               float tipMask = 0.32 + 0.68 * vSwayTip;
               float gustSheen = swFres * ( 0.44 + 0.56 * vGustWave ) * ( 0.35 + 0.65 * swUp ) * swDist;
               gl_FragColor.rgb += uGlintColor * ( gustSheen + dewPinpoint * 0.85 * swPinFade ) * tipMask * uGlintStrength;
             }
           }
           #include <tonemapping_fragment>`,
        )
    }
  }
  mat.customProgramCacheKey = () => `${hasBase ? 'sb' : 'std'}-sway-glint-v3-${instanced ? 1 : 0}`
  mat.needsUpdate = true
}

/** Refresh static instance bounds so Three can cull whole off-screen fields. */
function refreshInstanceBounds(...meshes: (THREE.InstancedMesh | null)[]) {
  for (const mesh of meshes) {
    if (!mesh) continue
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingBox()
    mesh.computeBoundingSphere()
    // Vertex sway happens after CPU bounds are calculated.
    if (mesh.boundingSphere) mesh.boundingSphere.radius += 1
  }
}

/* ────────────────────────────────────────────────────────────────────────────
 * Trees
 * Instanced trunks + instanced canopies. A "forest" of 300 trees is 2 draw
 * calls plus one per extra canopy layer.
 * ──────────────────────────────────────────────────────────────────────────── */

export type TreeStyle = 'round' | 'pine' | 'willow' | 'roadside' | 'bare' | 'palmless'

export interface TreeSpec {
  x: number
  z: number
  y?: number
  scale?: number
  rotation?: number
  style?: TreeStyle
}

type TexturedTreeVariant = 'tree01' | 'tree04' | 'pine01' | 'birch01' | 'dead01'

const TEXTURED_TREE_STRIDE = 5

const TREE_ASSET_URLS = {
  tree01: '/models/trees/quaternius/tree-01.glb',
  tree04: '/models/trees/quaternius/tree-04.glb',
  pine01: '/models/trees/quaternius/pine-01.glb',
  birch01: '/models/trees/quaternius/birch-01.glb',
  dead01: '/models/trees/quaternius/dead-tree-01.glb',
  bark: '/models/trees/quaternius/textures/Tree_Bark.jpg',
  leaves: '/models/trees/quaternius/textures/Tree_Leaves.png',
  pineLeaves: '/models/trees/quaternius/textures/Pine_Leaves.png',
  birchBark: '/models/trees/quaternius/textures/Birch_Bark.png',
  birchLeaves: '/models/trees/quaternius/textures/Birch_Leaves_Green.png',
} as const

function texturedTreeVariant(tree: TreeSpec, index: number, fallback: TreeStyle): TexturedTreeVariant {
  const style = tree.style ?? fallback
  if (style === 'pine') return 'pine01'
  if (style === 'roadside') return 'birch01'
  if (style === 'bare' || style === 'palmless') return 'dead01'
  if (style === 'willow') return 'tree04'
  return index % (TEXTURED_TREE_STRIDE * 2) === 2 ? 'tree04' : 'tree01'
}

function usesTexturedTree(tree: TreeSpec, index: number, fallback: TreeStyle) {
  return index % TEXTURED_TREE_STRIDE === 2 && (tree.style ?? fallback) !== 'palmless'
}

interface TreeFieldProps {
  trees: TreeSpec[]
  palette: Palette
  style?: TreeStyle
  trunkColor?: string
  canopyA?: string
  canopyB?: string
  /** Optional rich per-tree foliage palette (e.g. autumn crimson, amber, gold, russet, pine). */
  canopyPalette?: string[]
  /** Registers trunk colliders so she cannot walk through them. */
  collide?: boolean
  collideRadius?: number
  castShadow?: boolean
  sway?: number
}

export const TreeField = memo(function TreeField({
  trees,
  palette,
  style = 'round',
  trunkColor = '#6b5039',
  canopyA,
  canopyB,
  canopyPalette,
  collide = true,
  collideRadius = 0.6,
  castShadow = true,
  sway = 0.045,
}: TreeFieldProps) {
  const hollow = useHollowBundle()
  const { foliage: density } = useQualityProfile().profile
  const list = useMemo(() => {
    if (density >= 1) return trees
    const keep = Math.max(1, Math.round(trees.length * clamp01(density)))
    // Deterministic thinning: keep an even stride so the shape of the wood survives.
    const stride = trees.length / keep
    return Array.from({ length: keep }, (_, i) => trees[Math.floor(i * stride)])
  }, [trees, density])

  const hwATrunk = useRef<THREE.InstancedMesh>(null)
  const hwAFoliage = useRef<THREE.InstancedMesh>(null)
  const hwBTrunk = useRef<THREE.InstancedMesh>(null)
  const hwBFoliage = useRef<THREE.InstancedMesh>(null)
  const pineTrunk = useRef<THREE.InstancedMesh>(null)
  const pineNeedles = useRef<THREE.InstancedMesh>(null)

  const leafAtlas = useMemo(() => getBotanicalLeafAtlas(), [])
  const hwGeo0 = useMemo(() => getBotanicalHardwoodGeometries(0), [])
  const hwGeo1 = useMemo(() => getBotanicalHardwoodGeometries(1), [])
  const spruceGeo = useMemo(() => getHollowSpruceGeometries(0), [])

  const { hw0, hw1, pines } = useMemo(() => {
    const hw0List: { tree: TreeSpec; origIndex: number }[] = []
    const hw1List: { tree: TreeSpec; origIndex: number }[] = []
    const pineList: { tree: TreeSpec; origIndex: number }[] = []
    list.forEach((tree, i) => {
      if (usesTexturedTree(tree, i, style)) return
      const st = tree.style ?? style
      if (st === 'pine') {
        pineList.push({ tree, origIndex: i })
      } else if (i % 2 === 0) {
        hw0List.push({ tree, origIndex: i })
      } else {
        hw1List.push({ tree, origIndex: i })
      }
    })
    return { hw0: hw0List, hw1: hw1List, pines: pineList }
  }, [list, style])

  const usePerTreePalette = Boolean(canopyPalette && canopyPalette.length > 0)
  const mats = useMemo(() => {
    const white = new THREE.Color('#ffffff')
    const trunk = hollow
      ? cloneStorybook({ color: '#b89678', roughness: 0.94, rim: 0.16 })
      : storybook({ color: trunkColor, roughness: 0.94, rim: 0.16 })
    if (hollow) {
      trunk.map = hollow.textures.bark
      trunk.normalMap = hollow.textures.barkN
      trunk.normalScale = new THREE.Vector2(0.9, 0.9)
      trunk.color = new THREE.Color(trunkColor).lerp(white, 0.45)
      trunk.needsUpdate = true
    }

    const leafColorA = usePerTreePalette
      ? white.clone()
      : new THREE.Color(canopyA ?? palette.foliageA).lerp(white, 0.35)
    const leafColorB = usePerTreePalette
      ? white.clone()
      : new THREE.Color(canopyB ?? palette.foliageB).lerp(white, 0.35)

    const makeBotanicalLeaf = (col: THREE.Color) => {
      const m = cloneStorybook({
        color: '#ffffff',
        roughness: 0.88,
        rim: 0.34,
        gradient: 0.24,
        gradientColor: palette.ambientGround,
        side: THREE.DoubleSide,
      })
      m.color.copy(col)
      m.map = leafAtlas.map
      m.normalMap = leafAtlas.normalMap
      m.normalScale = new THREE.Vector2(0.85, 0.85)
      m.alphaTest = 0.34
      m.needsUpdate = true
      return m
    }

    const leafA = makeBotanicalLeaf(leafColorA)
    const leafB = makeBotanicalLeaf(leafColorB)

    const pineTex = hollow?.textures.fir ?? leafAtlas.map
    const pineMat = cloneStorybook({
      color: '#ffffff',
      roughness: 0.9,
      rim: 0.28,
      gradient: 0.24,
      gradientColor: palette.ambientGround,
      side: THREE.DoubleSide,
    })
    pineMat.color = new THREE.Color(canopyB ?? palette.foliageB).lerp(
      white,
      hollow?.textures.fir ? 0.56 : 0.42,
    )
    pineMat.map = pineTex
    pineMat.alphaTest = 0.36
    pineMat.needsUpdate = true

    return { trunk, leafA, leafB, pineMat, ownsTrunk: Boolean(hollow) }
  }, [trunkColor, canopyA, canopyB, palette, hollow, usePerTreePalette, leafAtlas])

  // Canopies sway with the travelling wind-gust wave; trunks stay put.
  useLayoutEffect(() => {
    if (sway > 0) {
      applySway(mats.leafA, sway * 0.72, 1.35, 0.55, true, 0.2, palette.accentWarm, 0)
      applySway(mats.leafB, sway * 0.65, 1.35, 0.62, true, 0.16, palette.accentWarm, 0)
      applySway(mats.pineMat, sway * 0.58, 1.45, 0.6, true, 0.14, palette.accentWarm, 0)
    }
  }, [mats, sway, palette.accentWarm])

  useLayoutEffect(() => {
    return () => {
      mats.leafA.dispose()
      mats.leafB.dispose()
      mats.pineMat.dispose()
      if (mats.ownsTrunk) mats.trunk.dispose()
    }
  }, [mats])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    const colA = new THREE.Color()
    const colB = new THREE.Color()

    const fillHardwoodGroup = (
      entries: { tree: TreeSpec; origIndex: number }[],
      trunkMesh: THREE.InstancedMesh | null,
      foliageMesh: THREE.InstancedMesh | null,
    ) => {
      if (!trunkMesh || !foliageMesh || entries.length === 0) return
      entries.forEach(({ tree, origIndex }, i) => {
        const s = tree.scale ?? 1
        const y = tree.y ?? 0
        const rot = tree.rotation ?? 0
        const st = tree.style ?? style

        d.position.set(tree.x, y, tree.z)
        d.rotation.set(0, rot, 0)
        const sx = st === 'willow' ? 1.2 * s : st === 'roadside' ? 0.92 * s : s
        const sy = st === 'willow' ? 0.92 * s : st === 'roadside' ? 1.08 * s : s
        d.scale.set(sx, sy, sx)
        d.updateMatrix()
        trunkMesh.setMatrixAt(i, d.matrix)

        if (st === 'bare') {
          d.position.set(tree.x, y - 60, tree.z)
          d.scale.setScalar(0.0001)
          d.updateMatrix()
        }
        foliageMesh.setMatrixAt(i, d.matrix)

        const toneNoise = Math.sin(tree.x * 0.37 + tree.z * 0.29 + origIndex * 1.13)
        const coolNoise = Math.cos(tree.x * 0.19 - tree.z * 0.43 + origIndex * 0.71)
        if (canopyPalette && canopyPalette.length > 0) {
          const hex =
            canopyPalette[
              (origIndex * 7 + Math.round(Math.abs(tree.x + tree.z))) % canopyPalette.length
            ]
          colA.set(hex).offsetHSL(toneNoise * 0.014, coolNoise * 0.05, toneNoise * 0.045)
        } else {
          const shadeA = 0.96 + toneNoise * 0.12
          colA.setRGB(
            clamp01(shadeA + coolNoise * 0.06),
            clamp01(shadeA + toneNoise * 0.05),
            clamp01(shadeA - coolNoise * 0.05),
          )
        }
        foliageMesh.setColorAt(i, colA)
      })
      if (foliageMesh.instanceColor) foliageMesh.instanceColor.needsUpdate = true
      refreshInstanceBounds(trunkMesh, foliageMesh)
    }

    fillHardwoodGroup(hw0, hwATrunk.current, hwAFoliage.current)
    fillHardwoodGroup(hw1, hwBTrunk.current, hwBFoliage.current)

    if (pineTrunk.current && pineNeedles.current && pines.length > 0) {
      const pmT = pineTrunk.current
      const pmN = pineNeedles.current
      pines.forEach(({ tree, origIndex }, i) => {
        const s = tree.scale ?? 1
        const y = tree.y ?? 0
        const rot = tree.rotation ?? 0
        d.position.set(tree.x, y, tree.z)
        d.rotation.set(0, rot, 0)
        d.scale.set(s, s, s)
        d.updateMatrix()
        pmT.setMatrixAt(i, d.matrix)
        pmN.setMatrixAt(i, d.matrix)

        const toneNoise = Math.sin(tree.x * 0.37 + tree.z * 0.29 + origIndex * 1.13)
        const coolNoise = Math.cos(tree.x * 0.19 - tree.z * 0.43 + origIndex * 0.71)
        const shade = 0.95 + toneNoise * 0.1
        colB.setRGB(
          clamp01(shade - coolNoise * 0.03),
          clamp01(shade + toneNoise * 0.05),
          clamp01(shade + 0.04 + coolNoise * 0.04),
        )
        pmN.setColorAt(i, colB)
      })
      if (pmN.instanceColor) pmN.instanceColor.needsUpdate = true
      refreshInstanceBounds(pmT, pmN)
    }

    const cols: Collider[] = []
    list.forEach((tree) => {
      const s = tree.scale ?? 1
      stampGroundAO(tree.x, tree.z, 2.35 * s, 0.44)
      if (collide) cols.push({ kind: 'circle', x: tree.x, z: tree.z, r: collideRadius * s })
    })

    if (collide && cols.length) {
      runtime.colliders.push(...cols)
      return () => {
        runtime.colliders = runtime.colliders.filter((c) => !cols.includes(c))
      }
    }
  }, [list, hw0, hw1, pines, style, collide, collideRadius, canopyPalette])

  if (list.length === 0) return null

  return (
    <group>
      {hw0.length > 0 ? (
        <>
          <instancedMesh
            ref={hwATrunk}
            args={[undefined, undefined, hw0.length]}
            geometry={hwGeo0.trunk}
            material={mats.trunk}
            castShadow={castShadow}
            receiveShadow
          />
          <instancedMesh
            ref={hwAFoliage}
            args={[undefined, undefined, hw0.length]}
            geometry={hwGeo0.foliage}
            material={mats.leafA}
            castShadow={false}
            receiveShadow
          />
        </>
      ) : null}
      {hw1.length > 0 ? (
        <>
          <instancedMesh
            ref={hwBTrunk}
            args={[undefined, undefined, hw1.length]}
            geometry={hwGeo1.trunk}
            material={mats.trunk}
            castShadow={castShadow}
            receiveShadow
          />
          <instancedMesh
            ref={hwBFoliage}
            args={[undefined, undefined, hw1.length]}
            geometry={hwGeo1.foliage}
            material={mats.leafB}
            castShadow={false}
            receiveShadow
          />
        </>
      ) : null}
      {pines.length > 0 ? (
        <>
          <instancedMesh
            ref={pineTrunk}
            args={[undefined, undefined, pines.length]}
            geometry={spruceGeo.trunk}
            material={mats.trunk}
            castShadow={castShadow}
            receiveShadow
          />
          <instancedMesh
            ref={pineNeedles}
            args={[undefined, undefined, pines.length]}
            geometry={spruceGeo.needles}
            material={mats.pineMat}
            castShadow={false}
            receiveShadow
          />
        </>
      ) : null}
      <Suspense fallback={null}>
        <TexturedTreeAccents
          trees={list}
          palette={palette}
          style={style}
          trunkColor={trunkColor}
          canopyA={canopyA}
          canopyB={canopyB}
          canopyPalette={canopyPalette}
          sway={sway}
        />
      </Suspense>
    </group>
  )
})

interface TreeAssetPart {
  geometry: THREE.BufferGeometry
  materialName: string
}

function assetParts(scene: THREE.Group): TreeAssetPart[] {
  const parts: TreeAssetPart[] = []
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    const material = Array.isArray(object.material) ? object.material[0] : object.material
    parts.push({
      geometry: object.geometry,
      materialName: material?.name ?? '',
    })
  })
  return parts
}

function TreeAssetPartInstances({
  geometry,
  material,
  trees,
  modelScale,
  leafColors,
}: {
  geometry: THREE.BufferGeometry
  material: THREE.Material
  trees: TreeSpec[]
  modelScale: number
  leafColors?: string[]
}) {
  const ref = useRef<THREE.InstancedMesh>(null)

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    const col = new THREE.Color()
    const white = new THREE.Color('#ffffff')
    trees.forEach((tree, index) => {
      const scale = (tree.scale ?? 1) * modelScale
      dummy.position.set(tree.x, tree.y ?? 0, tree.z)
      dummy.rotation.set(0, tree.rotation ?? 0, 0)
      dummy.scale.set(scale, scale, scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(index, dummy.matrix)
      if (leafColors && leafColors.length > 0) {
        const hex = leafColors[(index * 5 + Math.round(Math.abs(tree.x + tree.z))) % leafColors.length]
        col.set(hex).lerp(white, 0.32)
        mesh.setColorAt(index, col)
      }
    })
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage)
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    refreshInstanceBounds(mesh)
  }, [trees, modelScale, leafColors])

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, trees.length]}
      geometry={geometry}
      material={material}
      castShadow={false}
      receiveShadow
    />
  )
}

function TexturedTreeVariantInstances({
  scene,
  trees,
  modelScale,
  materialFor,
  leafColors,
}: {
  scene: THREE.Group
  trees: TreeSpec[]
  modelScale: number
  materialFor: (name: string) => THREE.Material
  leafColors?: string[]
}) {
  const parts = useMemo(() => assetParts(scene), [scene])
  if (trees.length === 0) return null
  return (
    <group>
      {parts.map((part, index) => {
        const isLeaves = part.materialName.toLowerCase().includes('leaves') && !part.materialName.toLowerCase().includes('pine')
        return (
          <TreeAssetPartInstances
            key={`${part.materialName}-${index}`}
            geometry={part.geometry}
            material={materialFor(part.materialName)}
            trees={trees}
            modelScale={modelScale}
            leafColors={isLeaves ? leafColors : undefined}
          />
        )
      })}
    </group>
  )
}

function TexturedTreeAccents({
  trees,
  palette,
  style,
  trunkColor,
  canopyA,
  canopyB,
  canopyPalette,
  sway,
}: {
  trees: TreeSpec[]
  palette: Palette
  style: TreeStyle
  trunkColor: string
  canopyA?: string
  canopyB?: string
  canopyPalette?: string[]
  sway: number
}) {
  const tree01 = useGLTF(TREE_ASSET_URLS.tree01).scene
  const tree04 = useGLTF(TREE_ASSET_URLS.tree04).scene
  const pine01 = useGLTF(TREE_ASSET_URLS.pine01).scene
  const birch01 = useGLTF(TREE_ASSET_URLS.birch01).scene
  const dead01 = useGLTF(TREE_ASSET_URLS.dead01).scene

  const barkMap = useTexture(TREE_ASSET_URLS.bark)
  const leafMap = useTexture(TREE_ASSET_URLS.leaves)
  const pineLeafMap = useTexture(TREE_ASSET_URLS.pineLeaves)
  const birchBarkMap = useTexture(TREE_ASSET_URLS.birchBark)
  const birchLeafMap = useTexture(TREE_ASSET_URLS.birchLeaves)

  const variants = useMemo(() => {
    const result: Record<TexturedTreeVariant, TreeSpec[]> = {
      tree01: [],
      tree04: [],
      pine01: [],
      birch01: [],
      dead01: [],
    }
    trees.forEach((tree, index) => {
      if (!usesTexturedTree(tree, index, style)) return
      result[texturedTreeVariant(tree, index, style)].push(tree)
    })
    return result
  }, [trees, style])

  useLayoutEffect(() => {
    for (const texture of [barkMap, leafMap, pineLeafMap, birchBarkMap, birchLeafMap]) {
      texture.colorSpace = THREE.SRGBColorSpace
      texture.flipY = false
      texture.anisotropy = 4
      texture.needsUpdate = true
    }
  }, [barkMap, leafMap, pineLeafMap, birchBarkMap, birchLeafMap])

  const useCustomLeaves = Boolean(canopyPalette && canopyPalette.length > 0)
  const materials = useMemo(() => {
    const leafTintA = useCustomLeaves
      ? new THREE.Color('#ffffff')
      : new THREE.Color(canopyA ?? palette.foliageA).lerp(new THREE.Color('#ffffff'), 0.58)
    const leafTintB = useCustomLeaves
      ? new THREE.Color('#ffffff')
      : new THREE.Color(canopyB ?? palette.foliageB).lerp(new THREE.Color('#ffffff'), 0.64)
    const pineTint = new THREE.Color(canopyB ?? palette.foliageB).lerp(new THREE.Color('#ffffff'), 0.55)
    const makeLeaf = (map: THREE.Texture, color: THREE.Color) =>
      new THREE.MeshStandardMaterial({
        map,
        color,
        roughness: 0.94,
        metalness: 0,
        alphaTest: 0.34,
        side: THREE.DoubleSide,
      })

    return {
      bark: new THREE.MeshStandardMaterial({
        map: barkMap,
        color: new THREE.Color(trunkColor).lerp(new THREE.Color('#ffffff'), 0.34),
        roughness: 0.96,
      }),
      leaves: makeLeaf(leafMap, leafTintA),
      pineLeaves: makeLeaf(pineLeafMap, pineTint),
      birchBark: new THREE.MeshStandardMaterial({
        map: birchBarkMap,
        color: new THREE.Color('#eee9dd'),
        roughness: 0.98,
      }),
      birchLeaves: makeLeaf(birchLeafMap, leafTintB),
    }
  }, [
    barkMap,
    leafMap,
    pineLeafMap,
    birchBarkMap,
    birchLeafMap,
    trunkColor,
    canopyA,
    canopyB,
    palette,
    useCustomLeaves,
  ])

  useLayoutEffect(() => {
    if (sway > 0) {
      applySway(materials.leaves, sway * 0.72, 1.5, 0.55, true, 0.18, palette.accentWarm)
      applySway(materials.pineLeaves, sway * 0.58, 1.6, 0.62, true, 0.14, palette.accentWarm)
      applySway(materials.birchLeaves, sway * 0.76, 1.5, 0.68, true, 0.2, palette.accentWarm)
    }
  }, [materials, sway, palette.accentWarm])

  useLayoutEffect(() => {
    return () => {
      Object.values(materials).forEach((material) => material.dispose())
    }
  }, [materials])

  const materialFor = (name: string) => {
    const key = name.toLowerCase()
    if (key.includes('birch_bark')) return materials.birchBark
    if (key.includes('birch_leaves')) return materials.birchLeaves
    if (key.includes('pine_leaves')) return materials.pineLeaves
    if (key.includes('leaves')) return materials.leaves
    return materials.bark
  }

  return (
    <group>
      <TexturedTreeVariantInstances scene={tree01} trees={variants.tree01} modelScale={0.94} materialFor={materialFor} leafColors={canopyPalette} />
      <TexturedTreeVariantInstances scene={tree04} trees={variants.tree04} modelScale={0.86} materialFor={materialFor} leafColors={canopyPalette} />
      <TexturedTreeVariantInstances scene={pine01} trees={variants.pine01} modelScale={0.72} materialFor={materialFor} />
      <TexturedTreeVariantInstances scene={birch01} trees={variants.birch01} modelScale={0.58} materialFor={materialFor} leafColors={canopyPalette} />
      <TexturedTreeVariantInstances scene={dead01} trees={variants.dead01} modelScale={0.96} materialFor={materialFor} />
    </group>
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * Grass — instanced tufts with per-instance sway.
 * ──────────────────────────────────────────────────────────────────────────── */

interface ScatterProps {
  count: number
  /** Area to scatter over. */
  center?: [number, number]
  size?: [number, number]
  height: (x: number, z: number) => number
  /** Return false to reject a candidate position (paths, water, buildings). */
  accept?: (x: number, z: number, y: number) => boolean
  seed?: number
}

function scatter({ count, center = [0, 0], size = [60, 60], height, accept, seed = 7 }: ScatterProps) {
  const rand = mulberry32(seed)
  const out: { x: number; z: number; y: number; s: number; r: number }[] = []
  let attempts = 0
  const maxAttempts = count * 12
  while (out.length < count && attempts < maxAttempts) {
    attempts++
    const x = center[0] + (rand() - 0.5) * size[0]
    const z = center[1] + (rand() - 0.5) * size[1]
    const y = height(x, z)
    if (!Number.isFinite(y)) continue
    if (accept && !accept(x, z, y)) continue
    out.push({ x, z, y, s: 0.65 + rand() * 0.75, r: rand() * Math.PI * 2 })
  }
  return out
}

export const GrassField = memo(function GrassField({
  count = 900,
  center,
  size,
  height,
  accept,
  colorA = '#7fa858',
  colorB = '#5d8544',
  seed = 21,
  bladeHeight = 0.42,
  sway = 0.16,
}: ScatterProps & {
  colorA?: string
  colorB?: string
  bladeHeight?: number
  sway?: number
}) {
  const { foliage: density } = useQualityProfile().profile
  const n = Math.max(0, Math.round(count * density))
  const ref = useRef<THREE.InstancedMesh>(null)

  const items = useMemo(
    () => scatter({ count: n, center, size, height, accept, seed }),
    [n, center?.[0], center?.[1], size?.[0], size?.[1], height, accept, seed],
  )

  // 2030 dense 18-blade Hollow-inspired grass tuft: varied arched, twisted blades
  const geometry = useMemo(() => {
    const rand = mulberry32(8123)
    const parts: THREE.BufferGeometry[] = []
    for (let i = 0; i < 18; i++) {
      const bladeH = 0.56 + rand() * 0.62
      const bladeW = 0.085 + rand() * 0.075
      const lean = 0.14 + rand() * 0.28
      const rDist = Math.sqrt(rand()) * 0.22
      const rAng = rand() * Math.PI * 2
      const ox = Math.cos(rAng) * rDist
      const oz = Math.sin(rAng) * rDist
      const p = new THREE.PlaneGeometry(bladeW, bladeH, 1, 3)
      p.translate(0, bladeH * 0.5, 0)
      const pos = p.attributes.position as THREE.BufferAttribute
      for (let v = 0; v < pos.count; v++) {
        const yn = clamp01(pos.getY(v) / bladeH)
        pos.setX(v, pos.getX(v) * Math.pow(Math.max(0, 1 - yn), 0.78) * (1 + (1 - yn) * 0.25))
        pos.setZ(v, pos.getZ(v) + yn * yn * lean)
      }
      p.computeVertexNormals()
      p.rotateY((i / 18) * Math.PI * 2 + rand() * 0.45)
      p.translate(ox, 0, oz)
      parts.push(p)
    }
    const merged = mergeGeometries(parts)
    parts.forEach((p) => p.dispose())
    return merged
  }, [])

  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  const material = useMemo(
    () =>
      cloneStorybook({
        color: colorA,
        roughness: 0.92,
        rim: 0.34,
        gradient: 0.45,
        gradientColor: colorB,
        side: THREE.DoubleSide,
      }),
    [colorA, colorB],
  )

  useLayoutEffect(() => {
    applySway(material, sway, 1.6, 0.9, true, 0.32, '#ffebc8', 1.0)
  }, [material, sway])

  useLayoutEffect(() => () => material.dispose(), [material])

  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    const col = new THREE.Color()
    items.forEach((it, i) => {
      d.position.set(it.x, it.y, it.z)
      d.rotation.set(0, it.r, 0)
      d.scale.set(it.s, bladeHeight * 2 * it.s, it.s)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
      const patch = Math.sin(it.x * 0.22 + it.z * 0.17) * 0.5 + 0.5
      const j = ((i * 37) % 19) / 19 - 0.5
      col.setRGB(
        clamp01(0.9 + patch * 0.18 + j * 0.08),
        clamp01(0.92 + patch * 0.14 - j * 0.04),
        clamp01(0.84 + (1 - patch) * 0.14 + j * 0.06),
      )
      m.setColorAt(i, col)
    })
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    refreshInstanceBounds(m)
  }, [items, bladeHeight])

  if (items.length === 0) return null
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={geometry}
      material={material}
      receiveShadow
    />
  )
})

/** Minimal geometry merge — avoids pulling in three's addons for one function. */
function mergeGeometries(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry()
  const posArrays: Float32Array[] = []
  const normArrays: Float32Array[] = []
  const uvArrays: Float32Array[] = []
  const indices: number[] = []
  let offset = 0

  for (const g of list) {
    const p = g.attributes.position as THREE.BufferAttribute
    const nrm = g.attributes.normal as THREE.BufferAttribute
    const uv = g.attributes.uv as THREE.BufferAttribute
    posArrays.push(p.array as Float32Array)
    normArrays.push(nrm.array as Float32Array)
    uvArrays.push(uv.array as Float32Array)
    const idx = g.index
    if (idx) {
      for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + offset)
    } else {
      for (let i = 0; i < p.count; i++) indices.push(i + offset)
    }
    offset += p.count
  }

  const concat = (arrays: Float32Array[]) => {
    const total = arrays.reduce((s, a) => s + a.length, 0)
    const res = new Float32Array(total)
    let o = 0
    for (const a of arrays) {
      res.set(a, o)
      o += a.length
    }
    return res
  }

  out.setAttribute('position', new THREE.BufferAttribute(concat(posArrays), 3))
  out.setAttribute('normal', new THREE.BufferAttribute(concat(normArrays), 3))
  out.setAttribute('uv', new THREE.BufferAttribute(concat(uvArrays), 2))
  out.setIndex(indices)
  return out
}

/* ────────────────────────────────────────────────────────────────────────────
 * Flowers, mushrooms, rocks
 * ──────────────────────────────────────────────────────────────────────────── */

export const FlowerField = memo(function FlowerField({
  count = 120,
  center,
  size,
  height,
  accept,
  seed = 55,
  colors = ['#f6a8b8', '#ffd98a', '#e9e4f2', '#ff9e7d'],
  scale = 1,
  /** 0..1 — flowers bloom outward as this rises. Used by memory reactions. */
  bloom = 1,
}: ScatterProps & { colors?: string[]; scale?: number; bloom?: number }) {
  const { foliage: density } = useQualityProfile().profile
  const n = Math.max(0, Math.round(count * density))
  const items = useMemo(
    () => scatter({ count: n, center, size, height, accept, seed }),
    [n, center?.[0], center?.[1], size?.[0], size?.[1], height, accept, seed],
  )

  const groups = useMemo(() => {
    // Split by colour so each colour is one instanced draw call.
    const buckets: { color: string; items: typeof items }[] = colors.map((c) => ({ color: c, items: [] }))
    items.forEach((it, i) => buckets[i % buckets.length].items.push(it))
    return buckets.filter((b) => b.items.length > 0)
  }, [items, colors])

  return (
    <group>
      {groups.map((b) => (
        <FlowerBucket key={b.color} color={b.color} items={b.items} scale={scale} bloom={bloom} />
      ))}
    </group>
  )
})

/** How close she has to be for a flower to open, in metres. */
const BLOOM_RADIUS = 3.4
/**
 * Minimum seconds between jingles.
 *
 * A dense meadow crosses dozens of flowers' thresholds in the same frame. Left
 * unlimited that is thirty overlapping figures — a chord, not a phrase. Spacing
 * them out turns a walk into something that sounds played.
 */
const BLOOM_CHIME_GAP = 0.85

function FlowerBucket({
  color,
  items,
  scale,
  bloom,
}: {
  color: string
  items: { x: number; z: number; y: number; s: number; r: number }[]
  scale: number
  bloom: number
}) {
  const headRef = useRef<THREE.InstancedMesh>(null)
  const stemRef = useRef<THREE.InstancedMesh>(null)
  const bloomRef = useRef(bloom)
  bloomRef.current = bloom
  /**
   * Per-flower openness, eased toward a proximity target every frame.
   *
   * `bloom` is the authored floor — memory reactions still drive the whole field
   * at once — and this is added on top, so a meadow that is already open just
   * opens a little further where she walks, while a closed one wakes as she
   * passes. Values live in a Float32Array because there is one per instance and
   * they are written every frame; a React state array would be absurd here.
   */
  const openRef = useRef<Float32Array>(new Float32Array(0))
  /** True once a flower has played its note, so each only ever chimes once. */
  const chimedRef = useRef<Uint8Array>(new Uint8Array(0))
  /** Rate-limits the jingle: a dense patch must not fire thirty notes at once. */
  const lastChime = useRef(0)

  const headMat = useMemo(
    () => cloneStorybook({ color, roughness: 0.88, rim: 0.45, gradient: 0.2 }),
    [color],
  )
  const stemMat = useMemo(
    () => cloneStorybook({ color: '#5d8544', roughness: 0.96, rim: 0.2 }),
    [],
  )

  useLayoutEffect(() => {
    applySway(headMat, 0.1, 1.2, 1.1, true, 0.22, '#fff0d0')
    applySway(stemMat, 0.1, 1.2, 1.1, true, 0.14, '#e6f0c8')
    return () => {
      headMat.dispose()
      stemMat.dispose()
    }
  }, [headMat, stemMat])

  const write = () => {
    const h = headRef.current
    const s = stemRef.current
    if (!h || !s) return
    const d = new THREE.Object3D()
    const base = clamp01(bloomRef.current)
    const open = openRef.current
    items.forEach((it, i) => {
      const stemH = 0.3 * it.s * scale
      d.position.set(it.x, it.y + stemH / 2, it.z)
      d.rotation.set(0, it.r, 0)
      d.scale.set(0.028, stemH, 0.028)
      d.updateMatrix()
      s.setMatrixAt(i, d.matrix)

      // Closed flowers are a small tight bud; open ones are wider than tall.
      const b = clamp01(base * (0.34 + 0.66 * (open[i] ?? 0)))
      d.position.set(it.x, it.y + stemH, it.z)
      d.rotation.set(0, it.r, 0)
      const hs = 0.13 * it.s * scale * b
      d.scale.set(hs, hs * (0.6 + 0.5 * (1 - (open[i] ?? 0))), hs)
      d.updateMatrix()
      h.setMatrixAt(i, d.matrix)
    })
    h.instanceMatrix.needsUpdate = true
    s.instanceMatrix.needsUpdate = true
  }

  useLayoutEffect(() => {
    openRef.current = new Float32Array(items.length)
    chimedRef.current = new Uint8Array(items.length)
    write()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, scale])

  const lastBloom = useRef(bloom)
  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const px = runtime.playerPos.x
    const pz = runtime.playerPos.z
    const open = openRef.current
    const chimed = chimedRef.current
    let changed = Math.abs(lastBloom.current - bloomRef.current) > 0.002
    lastBloom.current = bloomRef.current

    let toChime = 0
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      const dist = Math.hypot(it.x - px, it.z - pz)
      const target = dist > BLOOM_RADIUS ? 0 : 1 - dist / BLOOM_RADIUS
      const prev = open[i]
      // Opens briskly, closes slowly — a path of open flowers stays behind her
      // for a few seconds, which is most of why it reads as her doing it.
      const rate = target > prev ? 3.4 : 0.55
      open[i] = prev + (target - prev) * Math.min(1, dt * rate)
      if (Math.abs(open[i] - prev) > 0.0015) changed = true
      // The note belongs to the moment of opening, not to being near.
      if (!chimed[i] && open[i] > 0.5) {
        chimed[i] = 1
        toChime++
      } else if (chimed[i] && open[i] < 0.08) {
        // Re-arm once fully closed, so walking back through plays again.
        chimed[i] = 0
      }
    }

    if (toChime > 0) {
      const now = state.clock.elapsedTime
      if (now - lastChime.current > BLOOM_CHIME_GAP) {
        lastChime.current = now
        audio.cue('bloom')
      }
    }

    if (changed) write()
  })

  return (
    <group>
      <instancedMesh
        ref={stemRef}
        args={[undefined, undefined, items.length]}
        geometry={geo.cylinder(5)}
        material={stemMat}
        frustumCulled={false}
      />
      <instancedMesh
        ref={headRef}
        args={[undefined, undefined, items.length]}
        geometry={geo.sphere(8)}
        material={headMat}
        frustumCulled={false}
        castShadow={false}
      />
    </group>
  )
}

export const RockField = memo(function RockField({
  count = 30,
  center,
  size,
  height,
  accept,
  seed = 91,
  color = '#8c8a84',
  scale = 1,
  collide = true,
}: ScatterProps & { color?: string; scale?: number; collide?: boolean }) {
  const hollow = useHollowBundle()
  const items = useMemo(
    () => scatter({ count, center, size, height, accept, seed }),
    [count, center?.[0], center?.[1], size?.[0], size?.[1], height, accept, seed],
  )
  const ref = useRef<THREE.InstancedMesh>(null)
  const scan0 = useRef<THREE.InstancedMesh>(null)
  const scan1 = useRef<THREE.InstancedMesh>(null)
  const scan2 = useRef<THREE.InstancedMesh>(null)

  const mat = useMemo(() => {
    if (!hollow) {
      return storybook({
        color,
        roughness: 0.86,
        metalness: 0.05,
        rim: 0.28,
        gradient: 0.26,
        flatShading: true,
      })
    }
    const m = cloneStorybook({
      color: '#ffffff',
      roughness: 0.85,
      metalness: 0.06,
      rim: 0.28,
      gradient: 0.25,
      flatShading: false,
    })
    m.map = hollow.textures.rock
    m.normalMap = hollow.textures.rockN
    m.normalScale = new THREE.Vector2(0.95, 0.95)
    m.color = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.45)
    m.needsUpdate = true
    return m
  }, [color, hollow])

  useLayoutEffect(() => {
    if (!hollow) return
    return () => mat.dispose()
  }, [hollow, mat])

  const buckets = useMemo(() => {
    const b: [typeof items, typeof items, typeof items] = [[], [], []]
    items.forEach((it, i) => b[i % 3].push(it))
    return b
  }, [items])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    const col = new THREE.Color()
    const cols: Collider[] = []
    if (hollow && hollow.meshes.rocks.length >= 3) {
      const refs = [scan0.current, scan1.current, scan2.current]
      buckets.forEach((list, bi) => {
        const mesh = refs[bi]
        if (!mesh) return
        list.forEach((it, i) => {
          const s = it.s * scale
          d.position.set(it.x, it.y - s * 0.16, it.z)
          d.rotation.set((it.r % 0.4) - 0.2, it.r, 0)
          d.scale.setScalar(s * 0.95)
          d.updateMatrix()
          mesh.setMatrixAt(i, d.matrix)
          const shade = 0.86 + ((i * 29 + bi * 13) % 17) / 17 * 0.24
          const warm = Math.sin(it.x * 0.31 + it.z * 0.27) * 0.05
          col.setRGB(clamp01(shade + warm), clamp01(shade + warm * 0.3), clamp01(shade - warm * 0.6))
          mesh.setColorAt(i, col)
          stampGroundAO(it.x, it.z, s * 1.65, 0.46)
          if (collide && s > 0.8) cols.push({ kind: 'circle', x: it.x, z: it.z, r: s * 0.55 })
        })
        mesh.instanceMatrix.needsUpdate = true
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      })
    } else if (ref.current) {
      const m = ref.current
      items.forEach((it, i) => {
        const s = it.s * scale
        d.position.set(it.x, it.y + s * 0.22, it.z)
        d.rotation.set(it.r * 0.3, it.r, it.r * 0.2)
        d.scale.set(s * 1.2, s * 0.75, s)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
        const shade = 0.86 + ((i * 29) % 17) / 17 * 0.24
        col.setRGB(clamp01(shade), clamp01(shade), clamp01(shade))
        m.setColorAt(i, col)
        stampGroundAO(it.x, it.z, s * 1.45, 0.4)
        if (collide && s > 0.8) cols.push({ kind: 'circle', x: it.x, z: it.z, r: s * 0.5 })
      })
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
    if (cols.length) {
      runtime.colliders.push(...cols)
      return () => {
        runtime.colliders = runtime.colliders.filter((c) => !cols.includes(c))
      }
    }
  }, [items, buckets, scale, collide, hollow])

  if (items.length === 0) return null
  if (hollow && hollow.meshes.rocks.length >= 3) {
    return (
      <group>
        {buckets.map((list, bi) =>
          list.length > 0 ? (
            <instancedMesh
              key={bi}
              ref={bi === 0 ? scan0 : bi === 1 ? scan1 : scan2}
              args={[undefined, undefined, list.length]}
              geometry={hollow.meshes.rocks[bi]}
              material={mat}
              castShadow
              receiveShadow
              frustumCulled={false}
            />
          ) : null,
        )}
      </group>
    )
  }
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={geo.blob()}
      material={mat}
      castShadow
      receiveShadow
      frustumCulled={false}
    />
  )
})

interface RockTrailProps {
  /** Polyline the trail follows, in world XZ. */
  path: [number, number][]
  height: (x: number, z: number) => number
  /** Roughly how far either side of the centre line the stones sit. */
  edge?: number
  /** Stones placed per world-metre of path length (before random thinning). */
  density?: number
  seed?: number
  color?: string
  scale?: number
}

/**
 * Two loose lines of small stones bordering a path, so a walker can read the
 * route ahead the way a real trail is edged by kicked-aside rocks. Purely
 * decorative and navigational — the pebbles are small and carry no colliders,
 * so she can still step over them. Reused for the forest and mountain trails.
 */
export const RockTrail = memo(function RockTrail({
  path,
  height,
  edge = 1.9,
  density = 0.85,
  seed = 71,
  color = '#877c70',
  scale = 1,
}: RockTrailProps) {
  const items = useMemo(() => {
    const rand = mulberry32(seed)
    const out: { x: number; z: number; y: number; s: number; r: number }[] = []
    for (let i = 0; i < path.length - 1; i++) {
      const [ax, az] = path[i]
      const [bx, bz] = path[i + 1]
      const dx = bx - ax
      const dz = bz - az
      const segLen = Math.hypot(dx, dz)
      if (segLen < 1e-4) continue
      const tx = dx / segLen
      const tz = dz / segLen
      // Left-hand perpendicular in XZ.
      const nx = -tz
      const nz = tx
      const steps = Math.max(1, Math.round(segLen * density))
      for (let s = 0; s < steps; s++) {
        const f = (s + 0.5) / steps
        const cx = ax + dx * f
        const cz = az + dz * f
        for (const side of [-1, 1] as const) {
          // Leave gaps, so the border reads as scattered rather than a kerb.
          if (rand() > 0.78) continue
          const off = edge + (rand() - 0.5) * 0.8
          const along = (rand() - 0.5) * (segLen / steps) * 0.7
          const x = cx + nx * side * off + tx * along
          const z = cz + nz * side * off + tz * along
          const y = height(x, z)
          if (!Number.isFinite(y)) continue
          out.push({ x, z, y, s: 0.26 + rand() * 0.32, r: rand() * Math.PI * 2 })
        }
      }
    }
    return out
  }, [path, height, edge, density, seed])

  const ref = useRef<THREE.InstancedMesh>(null)
  const mat = useMemo(
    () => storybook({ color, roughness: 0.98, rim: 0.26, gradient: 0.34, flatShading: true }),
    [color],
  )

  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    items.forEach((it, i) => {
      const sc = it.s * scale
      d.position.set(it.x, it.y + sc * 0.14, it.z)
      d.rotation.set(it.r * 0.25, it.r, it.r * 0.2)
      d.scale.set(sc * 1.3, sc * 0.55, sc)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
    })
    m.instanceMatrix.needsUpdate = true
  }, [items, scale])

  if (items.length === 0) return null
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={geo.blob()}
      material={mat}
      castShadow
      receiveShadow
      frustumCulled={false}
    />
  )
})

export const MushroomField = memo(function MushroomField({
  count = 40,
  center,
  size,
  height,
  accept,
  seed = 77,
  capColor = '#c96b5c',
  glowColor = '#8fe6d0',
  radius = 4.2,
}: ScatterProps & {
  capColor?: string
  /** Colour the caps wake up in as she passes. */
  glowColor?: string
  /** How close she has to be before they light, in metres. */
  radius?: number
}) {
  const items = useMemo(
    () => scatter({ count, center, size, height, accept, seed }),
    [count, center?.[0], center?.[1], size?.[0], size?.[1], height, accept, seed],
  )
  const capRef = useRef<THREE.InstancedMesh>(null)
  const stemRef = useRef<THREE.InstancedMesh>(null)
  const glowRef = useRef<THREE.InstancedMesh>(null)
  const capMat = useMemo(() => storybook({ color: capColor, roughness: 0.85, rim: 0.4 }), [capColor])
  const stemMat = useMemo(() => storybook({ color: '#efe2cd', roughness: 0.95, rim: 0.3 }), [])
  /**
   * The glow is a separate additive halo mesh rather than emissive on the cap.
   *
   * Instances of one mesh share a material, so per-mushroom brightness cannot
   * come from a uniform — it has to be geometry. Scaling a halo per instance is
   * free (it is a matrix write we are already doing) and gives a soft bloom the
   * cap itself could never produce.
   */
  const glowMat = useMemo(
    () => new THREE.MeshBasicMaterial({
      color: new THREE.Color(glowColor),
      transparent: true,
      // Bright enough for the bloom pass to catch it. At 0.5 the halo was
      // technically present and visually indistinguishable from a slightly paler
      // cap — the glow only reads as a glow once it blooms.
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: true,
    }),
    [glowColor],
  )
  useLayoutEffect(() => () => glowMat.dispose(), [glowMat])

  /** Per-instance lit amount, eased toward the proximity target each frame. */
  const litRef = useRef<Float32Array>(new Float32Array(0))

  const writeStatic = useCallbackRef(() => {
    const c = capRef.current
    const s = stemRef.current
    if (!c || !s) return
    const d = new THREE.Object3D()
    items.forEach((it, i) => {
      const sc = it.s * 0.5
      d.position.set(it.x, it.y + sc * 0.16, it.z)
      d.rotation.set(0, it.r, 0)
      d.scale.set(sc * 0.16, sc * 0.34, sc * 0.16)
      d.updateMatrix()
      s.setMatrixAt(i, d.matrix)

      d.position.set(it.x, it.y + sc * 0.33, it.z)
      d.scale.set(sc * 0.44, sc * 0.3, sc * 0.44)
      d.updateMatrix()
      c.setMatrixAt(i, d.matrix)
    })
    c.instanceMatrix.needsUpdate = true
    s.instanceMatrix.needsUpdate = true
  })

  useLayoutEffect(() => {
    litRef.current = new Float32Array(items.length)
    writeStatic()
  }, [items, writeStatic])

  useFrame((state, rawDt) => {
    const g = glowRef.current
    if (!g || items.length === 0) return
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const px = runtime.playerPos.x
    const pz = runtime.playerPos.z
    const lit = litRef.current
    const d = new THREE.Object3D()
    let anyLit = false

    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      const dist = Math.hypot(it.x - px, it.z - pz)
      // Wakes within `radius`, brightest right beside her.
      const target = dist > radius ? 0 : 1 - dist / radius
      // Rises quickly, falls away slowly, so a walk leaves a trail behind her.
      const rate = target > lit[i] ? 4.5 : 1.1
      lit[i] += (target - lit[i]) * Math.min(1, dt * rate)
      if (lit[i] < 0.004) continue
      anyLit = true

      const sc = it.s * 0.5
      // Each breathes on its own phase, so the patch shimmers rather than pulses.
      const breathe = 0.86 + 0.14 * Math.sin(t * 1.7 + it.r * 6.1)
      // Comfortably larger than the cap, so the halo reads as light coming off
      // it rather than as the cap having changed colour.
      const size = sc * 1.75 * lit[i] * breathe
      d.position.set(it.x, it.y + sc * 0.34, it.z)
      d.rotation.set(0, 0, 0)
      d.scale.set(size, size * 0.78, size)
      d.updateMatrix()
      g.setMatrixAt(i, d.matrix)
    }

    // Collapse anything that has gone dark, so it stops drawing.
    for (let i = 0; i < items.length; i++) {
      if (lit[i] >= 0.004) continue
      d.position.set(items[i].x, items[i].y, items[i].z)
      d.rotation.set(0, 0, 0)
      d.scale.setScalar(0)
      d.updateMatrix()
      g.setMatrixAt(i, d.matrix)
    }

    g.instanceMatrix.needsUpdate = true
    g.visible = anyLit
  })

  if (items.length === 0) return null
  return (
    <group>
      <instancedMesh
        ref={stemRef}
        args={[undefined, undefined, items.length]}
        geometry={geo.cylinder(6)}
        material={stemMat}
        frustumCulled={false}
      />
      <instancedMesh
        ref={capRef}
        args={[undefined, undefined, items.length]}
        geometry={geo.sphere(10)}
        material={capMat}
        castShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={glowRef}
        args={[undefined, undefined, items.length]}
        geometry={geo.sphere(8)}
        material={glowMat}
        frustumCulled={false}
        visible={false}
        renderOrder={7}
      />
    </group>
  )
})

/** A stable callback that always sees the latest closure. */
function useCallbackRef(fn: () => void) {
  const ref = useRef(fn)
  ref.current = fn
  return useMemo(() => () => ref.current(), [])
}


/* ────────────────────────────────────────────────────────────────────────────
 * Undergrowth: bushes, ferns and fallen logs.
 * These are what stop a region reading as "ground with trees on it" — they
 * break up the floor plane and give the middle distance something to hold.
 * All instanced, all respecting the foliage-density setting.
 * ──────────────────────────────────────────────────────────────────────────── */

export const BushField = memo(function BushField({
  count = 90,
  center,
  size,
  height,
  accept,
  seed = 301,
  colorA,
  colorB,
  scale = 1,
  /** Bigger bushes become obstacles; small ones stay walkable. */
  collideAbove = 1.35,
  sway = 0.07,
}: ScatterProps & {
  colorA?: string
  colorB?: string
  scale?: number
  collideAbove?: number
  sway?: number
}) {
  const { foliage: density } = useQualityProfile().profile
  const n = Math.max(0, Math.round(count * density))
  const items = useMemo(
    () => scatter({ count: n, center, size, height, accept, seed }),
    [n, center?.[0], center?.[1], size?.[0], size?.[1], height, accept, seed],
  )

  const lower = useRef<THREE.InstancedMesh>(null)
  const upper = useRef<THREE.InstancedMesh>(null)

  const mats = useMemo(
    () => ({
      a: cloneStorybook({ color: colorA ?? '#3f5c38', roughness: 0.94, rim: 0.3, gradient: 0.34 }),
      b: cloneStorybook({ color: colorB ?? '#2c452b', roughness: 0.94, rim: 0.24, gradient: 0.34 }),
    }),
    [colorA, colorB],
  )

  useLayoutEffect(() => {
    if (sway > 0) {
      applySway(mats.a, sway, 1.4, 0.7, true, 0.18, '#ffe6be', 0.38)
      applySway(mats.b, sway * 0.8, 1.4, 0.8, true, 0.14, '#ffe6be', 0.38)
    }
  }, [mats, sway])

  useLayoutEffect(() => {
    return () => {
      mats.a.dispose()
      mats.b.dispose()
    }
  }, [mats])

  useLayoutEffect(() => {
    const lo = lower.current
    const up = upper.current
    if (!lo || !up) return
    const d = new THREE.Object3D()
    const col = new THREE.Color()
    const cols: Collider[] = []
    items.forEach((it, i) => {
      const sc = it.s * scale
      d.position.set(it.x, it.y + sc * 0.3, it.z)
      d.rotation.set(0, it.r, 0)
      d.scale.set(sc * 1.5, sc * 0.85, sc * 1.4)
      d.updateMatrix()
      lo.setMatrixAt(i, d.matrix)

      // A second, smaller lobe so the silhouette is not a single dome.
      d.position.set(it.x + Math.sin(it.r) * sc * 0.4, it.y + sc * 0.62, it.z + Math.cos(it.r) * sc * 0.35)
      d.rotation.set(0, it.r * 1.7, 0)
      d.scale.set(sc * 1.0, sc * 0.7, sc * 0.95)
      d.updateMatrix()
      up.setMatrixAt(i, d.matrix)

      const tone = 0.9 + Math.sin(it.x * 0.31 + it.z * 0.23 + i) * 0.12
      const warm = Math.cos(it.x * 0.19 - it.z * 0.27) * 0.06
      col.setRGB(clamp01(tone + warm), clamp01(tone + warm * 0.25), clamp01(tone - warm * 0.5))
      lo.setColorAt(i, col)
      col.setRGB(clamp01(tone * 0.94 + warm * 0.8), clamp01(tone * 0.96), clamp01(tone * 0.98 - warm * 0.3))
      up.setColorAt(i, col)

      if (sc >= collideAbove) cols.push({ kind: 'circle', x: it.x, z: it.z, r: sc * 0.55 })
      stampGroundAO(it.x, it.z, sc * 1.35, 0.34)
    })
    lo.instanceMatrix.needsUpdate = true
    up.instanceMatrix.needsUpdate = true
    if (lo.instanceColor) lo.instanceColor.needsUpdate = true
    if (up.instanceColor) up.instanceColor.needsUpdate = true
    if (cols.length) {
      runtime.colliders.push(...cols)
      return () => {
        runtime.colliders = runtime.colliders.filter((c) => !cols.includes(c))
      }
    }
  }, [items, scale, collideAbove])

  if (items.length === 0) return null
  return (
    <group>
      <instancedMesh
        ref={lower}
        args={[undefined, undefined, items.length]}
        geometry={geo.blob()}
        material={mats.a}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={upper}
        args={[undefined, undefined, items.length]}
        geometry={geo.blob()}
        material={mats.b}
        castShadow
        frustumCulled={false}
      />
    </group>
  )
})

/** Fallen trunks & photogrammetry weathered tree stumps. */
export const LogField = memo(function LogField({
  count = 14,
  center,
  size,
  height,
  accept,
  seed = 401,
  color = '#5a4534',
  scale = 1,
}: ScatterProps & { color?: string; scale?: number }) {
  const hollow = useHollowBundle()
  const items = useMemo(
    () => scatter({ count, center, size, height, accept, seed }),
    [count, center?.[0], center?.[1], size?.[0], size?.[1], height, accept, seed],
  )
  const ref = useRef<THREE.InstancedMesh>(null)
  const stumpRef = useRef<THREE.InstancedMesh>(null)

  const { logs, stumps } = useMemo(() => {
    if (!hollow) return { logs: items, stumps: [] as typeof items }
    return {
      logs: items.filter((_, i) => i % 2 === 0),
      stumps: items.filter((_, i) => i % 2 === 1),
    }
  }, [items, hollow])

  const mat = useMemo(() => {
    if (!hollow) return storybook({ color, roughness: 0.96, rim: 0.2, gradient: 0.28 })
    const m = cloneStorybook({ color: '#ffffff', roughness: 0.96, rim: 0.2, gradient: 0.28 })
    m.map = hollow.textures.bark
    m.normalMap = hollow.textures.barkN
    m.color = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.42)
    m.needsUpdate = true
    return m
  }, [color, hollow])

  const stumpMat = useMemo(() => {
    if (!hollow) return null
    const m = cloneStorybook({ color: '#ffffff', roughness: 0.95, rim: 0.18, gradient: 0.24 })
    m.map = hollow.textures.stump
    m.normalMap = hollow.textures.stumpN
    m.color = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.55)
    m.needsUpdate = true
    return m
  }, [color, hollow])

  useLayoutEffect(() => {
    return () => {
      if (hollow) mat.dispose()
      stumpMat?.dispose()
    }
  }, [hollow, mat, stumpMat])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    const cols: Collider[] = []
    if (ref.current && logs.length > 0) {
      const m = ref.current
      logs.forEach((it, i) => {
        const len = (2.2 + it.s * 2.4) * scale
        const rad = 0.24 * it.s * scale
        d.position.set(it.x, it.y + rad, it.z)
        d.rotation.set(Math.PI / 2, it.r, it.r * 0.12)
        d.scale.set(rad * 2, len, rad * 2)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
        stampGroundAO(it.x, it.z, len * 0.55, 0.42)
        cols.push({ kind: 'circle', x: it.x, z: it.z, r: Math.max(0.5, rad * 2.2) })
      })
      m.instanceMatrix.needsUpdate = true
    }
    if (stumpRef.current && stumps.length > 0) {
      const sm = stumpRef.current
      stumps.forEach((it, i) => {
        const sc = (0.75 + it.s * 0.55) * scale
        d.position.set(it.x, it.y, it.z)
        d.rotation.set(0, it.r, 0)
        d.scale.setScalar(sc)
        d.updateMatrix()
        sm.setMatrixAt(i, d.matrix)
        stampGroundAO(it.x, it.z, sc * 1.3, 0.48)
        cols.push({ kind: 'circle', x: it.x, z: it.z, r: Math.max(0.45, sc * 0.48) })
      })
      sm.instanceMatrix.needsUpdate = true
    }
    runtime.colliders.push(...cols)
    return () => {
      runtime.colliders = runtime.colliders.filter((c) => !cols.includes(c))
    }
  }, [logs, stumps, scale])

  if (items.length === 0) return null
  return (
    <group>
      {logs.length > 0 ? (
        <instancedMesh
          ref={ref}
          args={[undefined, undefined, logs.length]}
          geometry={geo.cylinder(10)}
          material={mat}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      ) : null}
      {hollow && stumpMat && stumps.length > 0 ? (
        <instancedMesh
          ref={stumpRef}
          args={[undefined, undefined, stumps.length]}
          geometry={hollow.meshes.stump}
          material={stumpMat}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      ) : null}
    </group>
  )
})

/** Low ferns — real photogrammetry forest fern clusters when Hollow assets load. */
export const FernField = memo(function FernField({
  count = 200,
  center,
  size,
  height,
  accept,
  seed = 501,
  color = '#37552f',
}: ScatterProps & { color?: string }) {
  const hollow = useHollowBundle()
  const { foliage: density } = useQualityProfile().profile
  const n = Math.max(0, Math.round(count * density))
  const items = useMemo(
    () => scatter({ count: n, center, size, height, accept, seed }),
    [n, center?.[0], center?.[1], size?.[0], size?.[1], height, accept, seed],
  )
  const ref = useRef<THREE.InstancedMesh>(null)
  const scan0 = useRef<THREE.InstancedMesh>(null)
  const scan1 = useRef<THREE.InstancedMesh>(null)

  const mat = useMemo(() => {
    if (!hollow) {
      return cloneStorybook({ color, roughness: 0.94, rim: 0.28, gradient: 0.36, side: THREE.DoubleSide })
    }
    const m = new THREE.MeshStandardMaterial({
      map: hollow.textures.fern,
      normalMap: hollow.textures.fernN,
      color: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.48),
      roughness: 0.88,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
    })
    return m
  }, [color, hollow])

  useLayoutEffect(() => {
    applySway(mat, 0.11, 1.5, 0.85, true, 0.26, '#ffeac8', 0.85)
    return () => mat.dispose()
  }, [mat])

  const fallbackGeo = useMemo(() => {
    const parts: THREE.BufferGeometry[] = []
    for (let i = 0; i < 4; i++) {
      const p = new THREE.PlaneGeometry(0.5, 0.34, 1, 2)
      p.translate(0.25, 0, 0)
      p.rotateZ(0.5)
      p.rotateY((i / 4) * Math.PI * 2)
      parts.push(p)
    }
    const merged = mergeGeometries(parts)
    parts.forEach((p) => p.dispose())
    return merged
  }, [])
  useLayoutEffect(() => () => fallbackGeo.dispose(), [fallbackGeo])

  const buckets = useMemo(() => {
    const b: [typeof items, typeof items] = [[], []]
    items.forEach((it, i) => b[i % 2].push(it))
    return b
  }, [items])

  useLayoutEffect(() => {
    const d = new THREE.Object3D()
    const col = new THREE.Color()
    if (hollow && hollow.meshes.ferns.length >= 1) {
      const refs = [scan0.current, scan1.current]
      buckets.forEach((list, bi) => {
        const m = refs[bi]
        if (!m) return
        list.forEach((it, i) => {
          const sc = 0.72 + it.s * 0.85
          d.position.set(it.x, it.y, it.z)
          d.rotation.set(0, it.r, 0)
          d.scale.setScalar(sc)
          d.updateMatrix()
          m.setMatrixAt(i, d.matrix)
          const tint = 0.88 + Math.sin(it.x * 0.25 + it.z * 0.21 + i) * 0.13
          col.setRGB(clamp01(tint + 0.04), clamp01(tint + 0.02), clamp01(tint - 0.04))
          m.setColorAt(i, col)
          stampGroundAO(it.x, it.z, sc * 0.55, 0.24)
        })
        m.instanceMatrix.needsUpdate = true
        if (m.instanceColor) m.instanceColor.needsUpdate = true
      })
    } else if (ref.current) {
      const m = ref.current
      items.forEach((it, i) => {
        d.position.set(it.x, it.y + 0.04, it.z)
        d.rotation.set(0, it.r, 0)
        d.scale.setScalar(0.7 + it.s * 0.8)
        d.updateMatrix()
        m.setMatrixAt(i, d.matrix)
        const tint = 0.88 + Math.sin(it.x * 0.25 + it.z * 0.21 + i) * 0.13
        col.setRGB(clamp01(tint + 0.04), clamp01(tint + 0.02), clamp01(tint - 0.04))
        m.setColorAt(i, col)
      })
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
  }, [items, buckets, hollow])

  if (items.length === 0) return null
  if (hollow && hollow.meshes.ferns.length >= 1) {
    const g0 = hollow.meshes.ferns[0]
    const g1 = hollow.meshes.ferns[1] ?? g0
    return (
      <group>
        {buckets[0].length > 0 ? (
          <instancedMesh
            ref={scan0}
            args={[undefined, undefined, buckets[0].length]}
            geometry={g0}
            material={mat}
            receiveShadow
            frustumCulled={false}
          />
        ) : null}
        {buckets[1].length > 0 ? (
          <instancedMesh
            ref={scan1}
            args={[undefined, undefined, buckets[1].length]}
            geometry={g1}
            material={mat}
            receiveShadow
            frustumCulled={false}
          />
        ) : null}
      </group>
    )
  }
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={fallbackGeo}
      material={mat}
      receiveShadow
      frustumCulled={false}
    />
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Water — a shader plane with rolling ripples and a sun glint.
 * ──────────────────────────────────────────────────────────────────────────── */

// `fog_pars_vertex` declares vFogDepth and `fog_vertex` fills it from mvPosition.
// A fully custom ShaderMaterial does not get those for free — three only injects
// the *fragment* tonemapping/colorspace pars automatically.
const WATER_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  uniform float uTime;
  uniform float uAmp;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying float vWave;
  void main() {
    vUv = uv;
    vec3 p = position;
    float a1 = p.x * 0.36 + uTime * 0.85;
    float a2 = p.y * 0.49 - uTime * 0.64;
    float a3 = ( p.x + p.y ) * 0.21 + uTime * 0.44;
    float a4 = ( p.x * 0.72 - p.y * 0.58 ) * 0.52 - uTime * 1.15;
    float w = sin( a1 ) * 0.46
            + sin( a2 ) * 0.34
            + sin( a3 ) * 0.36
            + sin( a4 ) * 0.18;
    p.z += w * uAmp;
    vWave = w;

    // Analytical surface slope for crisp undulating light reflections.
    float dwDx = ( cos( a1 ) * 0.46 * 0.36 + cos( a3 ) * 0.36 * 0.21 + cos( a4 ) * 0.18 * 0.3744 ) * uAmp;
    float dwDy = ( cos( a2 ) * 0.34 * 0.49 + cos( a3 ) * 0.36 * 0.21 - cos( a4 ) * 0.18 * 0.3016 ) * uAmp;
    vec3 localN = normalize( vec3( -dwDx * 2.4, -dwDy * 2.4, 1.0 ) );
    vNormalW = normalize( mat3( modelMatrix ) * localN );

    vec4 world = modelMatrix * vec4( p, 1.0 );
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    #include <fog_vertex>
    gl_Position = projectionMatrix * mvPosition;
  }
`

const WATER_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform vec3 uShallow;
  uniform vec3 uDeep;
  uniform vec3 uGlint;
  uniform vec3 uSunDir;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying float vWave;

  float wHash( vec2 p ) {
    return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453123 );
  }

  float wNoise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    vec2 u = f * f * ( 3.0 - 2.0 * f );
    return mix(
      mix( wHash( i ), wHash( i + vec2( 1.0, 0.0 ) ), u.x ),
      mix( wHash( i + vec2( 0.0, 1.0 ) ), wHash( i + vec2( 1.0, 1.0 ) ), u.x ),
      u.y
    );
  }

  void main() {
    vec3 viewDir = normalize( cameraPosition - vWorld );
    vec2 wp = vWorld.xz;

    // Domain-warped organic water flow — eliminates all Cartesian polka-dot / grid patterns.
    vec2 flowA = vec2( uTime * 0.34, -uTime * 0.21 );
    vec2 flowB = vec2( -uTime * 0.26, uTime * 0.31 );
    vec2 warp = vec2(
      wNoise( wp * 0.42 + flowA ) - 0.5,
      wNoise( wp * 0.42 + flowB + vec2( 7.3, 4.1 ) ) - 0.5
    );
    vec2 q1 = wp * 1.15 + warp * 1.45 + vec2( uTime * 0.52, -uTime * 0.38 );
    vec2 q2 = mat2( 0.82, -0.57, 0.57, 0.82 ) * ( wp * 2.15 - warp * 1.15 ) + vec2( -uTime * 0.46, uTime * 0.62 );
    float n1 = wNoise( q1 );
    float n2 = wNoise( q2 );
    float n3 = wNoise( mat2( 0.53, 0.85, -0.85, 0.53 ) * wp * 3.7 + warp * 1.6 + vec2( uTime * 0.88, uTime * 0.54 ) );

    // Finite-difference organic capillary slopes for living reflections & glints.
    float nx = ( wNoise( q1 + vec2( 0.14, 0.0 ) ) - n1 ) * 0.65 + ( wNoise( q2 + vec2( 0.14, 0.0 ) ) - n2 ) * 0.48;
    float nz = ( wNoise( q1 + vec2( 0.0, 0.14 ) ) - n1 ) * 0.65 + ( wNoise( q2 + vec2( 0.0, 0.14 ) ) - n2 ) * 0.48;
    vec3 n = normalize( vNormalW + vec3( nx * 0.82, 0.0, nz * 0.82 ) );

    float fres = pow( 1.0 - clamp( dot( n, viewDir ), 0.0, 1.0 ), 2.6 );

    // Depth color gradient + organic submerged caustic undertone.
    float caustic = n1 * 0.6 + n2 * 0.4;
    vec3 col = mix( uDeep, uShallow, clamp( vWave * 0.32 + 0.46 + ( caustic - 0.5 ) * 0.28, 0.0, 1.0 ) );

    // Fresnel sky & twilight tint across grazing water angles.
    vec3 skyReflect = mix( uShallow * 1.24, uGlint * 0.82 + uShallow * 0.42, 0.4 );
    col = mix( col, skyReflect, fres * 0.6 );

    // Organic sun/moon reflection column & broken wave-crest sparkles (strictly inside reflection path).
    vec3 sd = normalize( uSunDir );
    vec3 refl = reflect( -sd, n );
    float specBroad = pow( max( dot( refl, viewDir ), 0.0 ), 20.0 );
    float specTight = pow( max( dot( refl, viewDir ), 0.0 ), 110.0 );
    float toSun = clamp( dot( normalize( vec3( viewDir.x, 0.0, viewDir.z ) ), normalize( vec3( sd.x, 0.0, sd.z ) ) ), 0.0, 1.0 );
    float band = pow( toSun, 5.5 );

    float organicCrest = smoothstep( 0.58, 0.88, n2 * 0.58 + n3 * 0.42 );
    float microFlash = smoothstep( 0.72, 0.94, n3 * 0.62 + n2 * 0.38 );
    float sparkleFade = 1.0 - smoothstep( 26.0, 92.0, length( cameraPosition - vWorld ) );
    float reflectionMask = clamp( band * 0.85 + specBroad * 1.25, 0.0, 1.35 );

    col += uGlint * ( band * 0.22 + specBroad * 0.48 + specTight * 1.15 ) * ( 0.45 + 0.55 * sparkleFade );
    col += mix( uGlint, vec3( 1.0 ), 0.38 ) * ( organicCrest * 0.45 + microFlash * 0.95 ) * reflectionMask * sparkleFade;

    // Organic shore/edge ripples & soft foam along wave crests.
    float edgeDist = min( min( vUv.x, 1.0 - vUv.x ), min( vUv.y, 1.0 - vUv.y ) );
    float shoreZone = 1.0 - smoothstep( 0.0, 0.13, edgeDist );
    float shoreWave = smoothstep( 0.38, 0.9, sin( edgeDist * 62.0 - uTime * 2.1 + ( n1 - 0.5 ) * 6.0 ) * 0.5 + 0.5 );
    float shoreFoam = shoreZone * ( 0.18 + 0.38 * shoreWave );
    float crestFoam = smoothstep( 0.84, 1.26, vWave + ( n2 - 0.5 ) * 0.22 ) * 0.2;
    col = mix( col, mix( vec3( 0.96, 0.98, 1.0 ), uGlint, 0.25 ), clamp( shoreFoam + crestFoam, 0.0, 0.52 ) );

    gl_FragColor = vec4( col, uOpacity );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

export const Water = memo(function Water({
  width,
  depth,
  position = [0, 0, 0],
  shallow = '#6fa8a8',
  deep = '#2f5560',
  glint = '#ffc890',
  sunDir = [0.7, 0.3, -0.6],
  amplitude = 0.08,
  opacity = 0.94,
  segments = 48,
}: {
  width: number
  depth: number
  position?: [number, number, number]
  shallow?: string
  deep?: string
  glint?: string
  sunDir?: [number, number, number]
  amplitude?: number
  opacity?: number
  segments?: number
}) {
  const geometry = useMemo(
    () => new THREE.PlaneGeometry(width, depth, segments, segments),
    [width, depth, segments],
  )
  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: WATER_VERT,
        fragmentShader: WATER_FRAG,
        transparent: opacity < 1,
        fog: true,
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {
            uTime: { value: 0 },
            uAmp: { value: amplitude },
            uShallow: { value: new THREE.Color(shallow) },
            uDeep: { value: new THREE.Color(deep) },
            uGlint: { value: new THREE.Color(glint) },
            uSunDir: { value: new THREE.Vector3(...sunDir) },
            uOpacity: { value: opacity },
          },
        ]),
      }),
    [shallow, deep, glint, amplitude, opacity, sunDir[0], sunDir[1], sunDir[2]],
  )
  useLayoutEffect(() => () => material.dispose(), [material])

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime
  })

  return (
    <mesh
      geometry={geometry}
      material={material}
      position={position}
      rotation={[-Math.PI / 2, 0, 0]}
      renderOrder={2}
    />
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Reeds — instanced, at the water's edge.
 * ──────────────────────────────────────────────────────────────────────────── */

export const Reeds = memo(function Reeds({
  count = 160,
  center,
  size,
  height,
  accept,
  seed = 33,
  color = '#7d8f52',
}: ScatterProps & { color?: string }) {
  const { foliage: density } = useQualityProfile().profile
  const n = Math.max(0, Math.round(count * density))
  const items = useMemo(
    () => scatter({ count: n, center, size, height, accept, seed }),
    [n, center?.[0], center?.[1], size?.[0], size?.[1], height, accept, seed],
  )
  const ref = useRef<THREE.InstancedMesh>(null)
  const mat = useMemo(
    () => cloneStorybook({ color, roughness: 0.95, rim: 0.35, side: THREE.DoubleSide }),
    [color],
  )
  useLayoutEffect(() => {
    applySway(mat, 0.24, 1.5, 0.75, true, 0.22, '#ffe6be', 0.75)
    return () => mat.dispose()
  }, [mat])

  const geometry = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.07, 1, 1, 4)
    g.translate(0, 0.5, 0)
    return g
  }, [])
  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    items.forEach((it, i) => {
      d.position.set(it.x, it.y, it.z)
      d.rotation.set(0, it.r, 0)
      d.scale.set(1, 1.1 + it.s * 0.9, 1)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
    })
    m.instanceMatrix.needsUpdate = true
  }, [items])

  if (items.length === 0) return null
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={geometry}
      material={mat}
      frustumCulled={false}
    />
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Light shafts — moonlight through the canopy.
 *
 * An open cone stands in for a volume of lit air. The trick that makes it read
 * as light rather than as a translucent plastic cone is the view term: a
 * fragment whose surface faces the camera is one you are looking THROUGH the
 * belly of, so more air lies behind it and it should be brighter, while the
 * silhouette edge — where the surface is edge-on — should vanish. That is the
 * opposite of a fresnel rim, and it is what erases the geometry's outline from
 * every angle, so no rotation ever shows a hard edge.
 *
 * A cone is rotationally symmetric, so nothing here needs billboarding.
 * ──────────────────────────────────────────────────────────────────────────── */

const SHAFT_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vViewDirW;
  varying float vAxis;

  void main() {
    // 0 at the wide top (the canopy gap), 1 at the narrow bottom.
    vAxis = clamp( 0.5 - position.y, 0.0, 1.0 );
    vec4 world = modelMatrix * vec4( position, 1.0 );
    vNormalW = normalize( mat3( modelMatrix ) * normal );
    vViewDirW = normalize( cameraPosition - world.xyz );
    vec4 mvPosition = viewMatrix * world;
    vFogDepth = - mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
  }
`

const SHAFT_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  varying vec3 vNormalW;
  varying vec3 vViewDirW;
  varying float vAxis;

  void main() {
    // Facing the camera => looking through the depth of the cone => brighter.
    float through = abs( dot( normalize( vNormalW ), normalize( vViewDirW ) ) );
    through = pow( through, 1.6 );
    // Brightest just under the canopy, gone before it reaches the ground.
    float fall = ( 1.0 - smoothstep( 0.42, 1.0, vAxis ) ) * smoothstep( 0.0, 0.14, vAxis );
    // The canopy above breathes in the wind, so the light below it should too:
    // a slow occlusion swell plus a faint ripple sliding down the shaft.
    float sway = 0.82 + 0.18 * sin( uTime * 0.32 + vAxis * 2.2 );
    float ripple = 0.92 + 0.08 * sin( uTime * 1.1 - vAxis * 9.0 );
    float alpha = through * fall * sway * ripple * uOpacity;
    if ( alpha <= 0.002 ) discard;
    gl_FragColor = vec4( uColor, alpha );
    #include <fog_fragment>
  }
`

export const LightShafts = memo(function LightShafts({
  positions,
  color = '#ffe0a8',
  opacity = 0.12,
  height = 12,
  radius = 1.6,
  tilt = 0.28,
  azimuth,
}: {
  positions: [number, number, number][]
  color?: string
  opacity?: number
  height?: number
  radius?: number
  tilt?: number
  /** Optional shared direction around the vertical axis. */
  azimuth?: number
}) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        // A custom ShaderMaterial gets no fog plumbing for free — the varying has
        // to be declared and written by hand or the fragment chunk will not link.
        vertexShader: `varying float vFogDepth;\n${SHAFT_VERT}`,
        fragmentShader: `#include <fog_pars_fragment>\n${SHAFT_FRAG}`,
        uniforms: {
          uColor: { value: new THREE.Color(color) },
          // The view term averages well under 1, so the authored opacity is
          // scaled up to keep the same on-screen strength as the old flat cone.
          uOpacity: { value: opacity * 2.6 },
          uTime: { value: 0 },
          fogColor: { value: new THREE.Color('#000000') },
          fogNear: { value: 1 },
          fogFar: { value: 100 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: true,
      }),
    [color, opacity],
  )
  useLayoutEffect(() => () => mat.dispose(), [mat])

  useFrame((state) => {
    mat.uniforms.uTime.value = state.clock.elapsedTime
  })

  const geometry = useMemo(() => new THREE.ConeGeometry(radius, height, 14, 1, true), [radius, height])
  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  return (
    <group>
      {positions.map((p, i) => (
        <mesh
          key={i}
          geometry={geometry}
          material={mat}
          position={[p[0], p[1] + height / 2, p[2]]}
          rotation={[tilt, azimuth ?? i * 1.3, 0]}
          renderOrder={8}
        />
      ))}
    </group>
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Ground-mist haze ribbons — soft drifting atmospheric veils hovering over
 * creeks, hollows, lakes, and alpine valleys in a single instanced draw call.
 * ──────────────────────────────────────────────────────────────────────────── */

const RIBBON_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  uniform float uTime;
  uniform float uWind;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vPhase;

  void main() {
    vUv = uv;
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    vec3 origin = m[3].xyz;
    vPhase = origin.x * 0.17 + origin.z * 0.23;
    vec3 p = position;
    // Gentle slow drift along the ribbon axis without lifting off its hollow.
    p.x += sin( uTime * 0.24 + vPhase ) * 0.14 * ( 0.4 + 0.6 * uWind );
    p.z += cos( uTime * 0.19 + vPhase * 1.3 ) * 0.08;
    vec4 world = m * vec4( p, 1.0 );
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    #include <fog_vertex>
    gl_Position = projectionMatrix * mvPosition;
  }
`

const RIBBON_FRAG = /* glsl */ `
  #include <fog_pars_fragment>
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vPhase;

  void main() {
    // Smooth elliptical feathering eliminates all quad borders.
    vec2 centered = ( vUv - 0.5 ) * 2.0;
    float radial = 1.0 - smoothstep( 0.18, 1.0, length( centered ) );
    radial *= radial;

    // Drifting multi-band mist tendrils.
    float drift = uTime * 0.18;
    float w1 = 0.5 + 0.5 * sin( vUv.x * 9.0 - drift * 1.4 + vPhase + sin( vUv.y * 5.0 + drift * 0.7 ) * 0.8 );
    float w2 = 0.5 + 0.5 * cos( vUv.x * 5.5 + vUv.y * 6.5 - drift * 0.9 + vPhase * 1.7 );
    float wisp = smoothstep( 0.18, 0.88, w1 * 0.62 + w2 * 0.52 );

    // Fade softly when the camera gets close or looks sharply edge-on.
    vec3 toCam = cameraPosition - vWorld;
    float camDist = length( toCam );
    float nearFade = smoothstep( 2.2, 6.5, camDist );
    float farFade = 1.0 - smoothstep( 45.0, 115.0, camDist );
    float alpha = radial * wisp * nearFade * farFade * uOpacity;
    if ( alpha <= 0.002 ) discard;

    gl_FragColor = vec4( uColor, alpha );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

export const MistRibbons = memo(function MistRibbons({
  count = 14,
  center = [0, 0, 0],
  size = [48, 1.6, 48],
  height,
  color = '#d9c5a8',
  opacity = 0.16,
  ribbonScale = [14, 6],
  altitude = 0.7,
  seed = 701,
}: {
  count?: number
  center?: [number, number, number]
  size?: [number, number, number]
  height?: (x: number, z: number) => number
  color?: string
  opacity?: number
  ribbonScale?: [number, number]
  altitude?: number
  seed?: number
}) {
  const { particles: density } = useQualityProfile().profile
  const n = Math.max(0, Math.round(count * Math.max(0.5, density)))
  const ref = useRef<THREE.InstancedMesh>(null)

  const [cx0, cy0, cz0] = center
  const [sx0, sy0, sz0] = size
  const [rsx, rsz] = ribbonScale
  const items = useMemo(() => {
    const rand = mulberry32(seed)
    return Array.from({ length: n }, () => {
      const x = cx0 + (rand() - 0.5) * sx0
      const z = cz0 + (rand() - 0.5) * sz0
      const baseY = height ? height(x, z) : cy0
      const y = (Number.isFinite(baseY) ? baseY : cy0) + altitude + rand() * sy0
      return {
        x,
        y,
        z,
        rot: rand() * Math.PI * 2,
        sx: rsx * (0.72 + rand() * 0.62),
        sz: rsz * (0.72 + rand() * 0.56),
      }
    })
  }, [n, cx0, cy0, cz0, sx0, sy0, sz0, height, altitude, rsx, rsz, seed])

  const geometry = useMemo(() => {
    const g = new THREE.PlaneGeometry(1, 1, 1, 1)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])
  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: RIBBON_VERT,
        fragmentShader: RIBBON_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: true,
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {
            uTime: windUniforms.uTime,
            uWind: windUniforms.uWind,
            uColor: { value: new THREE.Color(color) },
            uOpacity: { value: opacity },
          },
        ]),
      }),
    [color, opacity],
  )
  useLayoutEffect(() => () => material.dispose(), [material])

  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const d = new THREE.Object3D()
    items.forEach((it, i) => {
      d.position.set(it.x, it.y, it.z)
      d.rotation.set(0, it.rot, 0)
      d.scale.set(it.sx, 1, it.sz)
      d.updateMatrix()
      m.setMatrixAt(i, d.matrix)
    })
    refreshInstanceBounds(m)
  }, [items])

  if (items.length === 0) return null
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, items.length]}
      geometry={geometry}
      material={material}
      renderOrder={4}
    />
  )
})

export { roundedBoxGeometry }
