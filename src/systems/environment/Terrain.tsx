import { useMemo, useLayoutEffect, memo } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { storybook } from '../../utils/assets'
import { runtime } from '../../store/runtime'
import type { Palette } from './palettes'
import {
  GROUND_AO_SPAN,
  getCloudTexture,
  getGroundAOTexture,
  useHollowBundle,
} from './hollowAssets'

export interface TerrainProps {
  /** World-space height function. Must be cheap: it is also used for collision. */
  height: (x: number, z: number) => number
  /** Extent of the mesh, centred on `center`. */
  width: number
  depth: number
  center?: [number, number]
  /** Grid resolution. 1 vertex per `step` metres. */
  step?: number
  palette: Palette
  /** Optional per-vertex tint, e.g. to paint a path or a shoreline. */
  tint?: (x: number, z: number, height: number) => THREE.Color | null
  /** Slope above which the steep colour is used. */
  rockAt?: number
  rockColor?: string
  receiveShadow?: boolean
  /** Seasonal ground detail, e.g. fallen autumn leaves gathered along trails and hollows. */
  season?: 'default' | 'autumn'
}

const dummyTex = (() => {
  const t = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1)
  t.needsUpdate = true
  return t
})()

/**
 * Hollow-grade terrain mesh generated from an analytic height function.
 *
 * Combines palette vertex colours with normal-mapped Poly Haven soil & trail
 * textures (/hollow/dirt, mud, height), procedural fallen-leaf carpets, baked
 * ground ambient occlusion under trees/structures, and a live contact shadow
 * beneath the player's boots — all in a single draw call.
 */
export const Terrain = memo(function Terrain({
  height,
  width,
  depth,
  center = [0, 0],
  step = 2,
  palette,
  tint,
  rockAt = 0.9,
  rockColor,
  receiveShadow = true,
  season = 'default',
}: TerrainProps) {
  const hollow = useHollowBundle()

  const geometry = useMemo(() => {
    const segX = Math.max(2, Math.round(width / step))
    const segZ = Math.max(2, Math.round(depth / step))
    const g = new THREE.PlaneGeometry(width, depth, segX, segZ)
    g.rotateX(-Math.PI / 2)
    g.translate(center[0], 0, center[1])

    const pos = g.attributes.position as THREE.BufferAttribute
    const colors = new Float32Array(pos.count * 3)
    const trailAttr = new Float32Array(pos.count)

    const cLow = new THREE.Color(palette.groundB)
    const cHigh = new THREE.Color(palette.groundA)
    const cRock = new THREE.Color(rockColor ?? palette.path)
    const tmp = new THREE.Color()

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      const y = height(x, z)
      pos.setY(i, Number.isFinite(y) ? y : 0)
    }

    const eps = step
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)

      const hx = height(x + eps, z) - height(x - eps, z)
      const hz = height(x, z + eps) - height(x, z - eps)
      const slope = Math.hypot(hx, hz) / (2 * eps)

      const t = THREE.MathUtils.clamp(y / 14 + 0.35, 0, 1)
      tmp.copy(cLow).lerp(cHigh, t)

      const rockMix = THREE.MathUtils.clamp((slope - rockAt) / 0.7, 0, 1)
      if (rockMix > 0) tmp.lerp(cRock, rockMix * 0.85)

      let onTrail = 0
      if (tint) {
        const t2 = tint(x, z, y)
        if (t2) {
          tmp.lerp(t2, 1)
          onTrail = 1
        }
      }
      trailAttr[i] = onTrail

      const v = (Math.sin(x * 0.7) * Math.cos(z * 0.63) + Math.sin(x * 0.21 + z * 0.17)) * 0.018
      const warmDrift = Math.sin(x * 0.065 + z * 0.052) * 0.022
      const coolHollow = Math.cos(x * 0.09 - z * 0.078) * 0.014
      colors[i * 3] = THREE.MathUtils.clamp(tmp.r + v + warmDrift, 0, 1)
      colors[i * 3 + 1] = THREE.MathUtils.clamp(tmp.g + v + warmDrift * 0.45 + coolHollow * 0.4, 0, 1)
      colors[i * 3 + 2] = THREE.MathUtils.clamp(tmp.b + v - warmDrift * 0.35 + coolHollow, 0, 1)
    }

    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    g.setAttribute('aTrail', new THREE.BufferAttribute(trailAttr, 1))
    g.computeVertexNormals()
    return g
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height, width, depth, center[0], center[1], step, palette, rockAt, rockColor, tint])

  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  const uniforms = useMemo(
    () => ({
      uHasHollowTex: { value: 0 },
      uDirtMap: { value: dummyTex as THREE.Texture },
      uDirtNormal: { value: dummyTex as THREE.Texture },
      uMudMap: { value: dummyTex as THREE.Texture },
      uMudNormal: { value: dummyTex as THREE.Texture },
      uReliefMap: { value: dummyTex as THREE.Texture },
      uCloudMap: { value: getCloudTexture() as THREE.Texture },
      uGroundAO: { value: getGroundAOTexture() },
      uGroundAOSpan: { value: GROUND_AO_SPAN },
      uWalker: { value: new THREE.Vector3(0, -100, 0) },
      uAutumn: { value: season === 'autumn' ? 1 : 0 },
      uTerrainTime: { value: 0 },
      uTerrainSunDir: { value: new THREE.Vector3(...palette.sunDir).normalize() },
      uTerrainGlint: {
        value: new THREE.Color(palette.accentWarm).lerp(new THREE.Color(palette.sun), 0.45),
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  useLayoutEffect(() => {
    uniforms.uAutumn.value = season === 'autumn' ? 1 : 0
    uniforms.uTerrainSunDir.value.set(...palette.sunDir).normalize()
    uniforms.uTerrainGlint.value
      .set(palette.accentWarm)
      .lerp(new THREE.Color(palette.sun), 0.45)
    if (hollow) {
      uniforms.uDirtMap.value = hollow.textures.dirt
      uniforms.uDirtNormal.value = hollow.textures.dirtN
      uniforms.uMudMap.value = hollow.textures.mud
      uniforms.uMudNormal.value = hollow.textures.mudN
      uniforms.uReliefMap.value = hollow.textures.height
      uniforms.uHasHollowTex.value = 1
    }
  }, [hollow, season, palette.sunDir, palette.accentWarm, palette.sun, uniforms])

  useFrame((state) => {
    uniforms.uWalker.value.copy(runtime.playerPos)
    uniforms.uTerrainTime.value = state.clock.elapsedTime
  })

  const material = useMemo(() => {
    const base = storybook({
      color: '#ffffff',
      roughness: 0.94,
      rim: 0.08,
      gradient: 0.1,
      gradientColor: palette.ambientGround,
      vertexColors: true,
    })
    const mat = base.clone()
    const baseCompile = base.onBeforeCompile
    mat.onBeforeCompile = (shader, renderer) => {
      baseCompile(shader, renderer)
      Object.assign(shader.uniforms, uniforms)

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aTrail;
           varying float vTrail;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vTrail = aTrail;`,
        )

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uHasHollowTex;
           uniform sampler2D uDirtMap;
           uniform sampler2D uDirtNormal;
           uniform sampler2D uMudMap;
           uniform sampler2D uMudNormal;
           uniform sampler2D uReliefMap;
           uniform sampler2D uCloudMap;
           uniform sampler2D uGroundAO;
           uniform float uGroundAOSpan;
           uniform vec3 uWalker;
           uniform float uAutumn;
           uniform float uTerrainTime;
           uniform vec3 uTerrainSunDir;
           uniform vec3 uTerrainGlint;
           varying float vTrail;

           vec3 hollowDetailNormal( vec3 n, vec3 b, vec3 viewPos, vec2 uv ) {
             vec3 dx = dFdx( viewPos );
             vec3 dy = dFdy( viewPos );
             vec2 u = dFdx( uv );
             vec2 v = dFdy( uv );
             vec3 c = cross( dy, n );
             vec3 d = cross( n, dx );
             vec3 t = c * u.x + d * v.x;
             vec3 q = c * u.y + d * v.y;
             float f = inversesqrt( max( max( dot( t, t ), dot( q, q ) ), 1e-9 ) );
             return normalize( n * b.z + ( t * b.x + q * b.y ) * f );
           }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           {
             float macro = texture2D( uCloudMap, vSbWorld.xz * 0.045 ).r;
             float patches = texture2D( uCloudMap, vSbWorld.xz * 0.19 ).r;
             float biomeDrift = texture2D( uCloudMap, vSbWorld.xz * 0.017 + vec2( 0.42, 0.19 ) ).r;
             float trail = clamp( vTrail + ( patches - 0.5 ) * 0.55 * smoothstep( 0.02, 0.85, vTrail * ( 1.0 - vTrail ) * 4.0 ), 0.0, 1.0 );

             if ( uHasHollowTex > 0.5 ) {
               vec3 dirtCol = texture2D( uDirtMap, vSbWorld.xz * 0.28 ).rgb;
               vec3 mudCol = texture2D( uMudMap, vSbWorld.xz * 0.33 ).rgb * 1.32;
               vec3 detail = mix( dirtCol, mudCol, trail );
               float detailLuma = dot( detail, vec3( 0.3, 0.55, 0.15 ) );
               // Imprint high-frequency soil, root and pebble relief without shifting the chapter's authored palette hue.
               diffuseColor.rgb *= clamp( 0.68 + detailLuma * 0.92, 0.52, 1.42 );
               diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ( detail / max( detailLuma, 0.08 ) ), 0.24 );
             }

             // Subtle macro warm/cool tonal richness across hillsides and wooded glades.
             vec3 tonalShift = mix( vec3( 0.93, 0.97, 1.04 ), vec3( 1.06, 1.01, 0.93 ), smoothstep( 0.24, 0.78, biomeDrift ) );
             diffuseColor.rgb *= ( 0.85 + macro * 0.32 ) * tonalShift;

             if ( uAutumn > 0.01 ) {
               float offTrail = 1.0 - smoothstep( 0.35, 0.88, trail );
               float leafDrift = texture2D( uCloudMap, vSbWorld.xz * 0.14 + vec2( 0.31, 0.17 ) ).r;
               float leafFlecks = texture2D( uCloudMap, vSbWorld.xz * 0.95 ).r;
               float leafFine = texture2D( uCloudMap, vSbWorld.xz * 1.85 + vec2( 0.13, 0.61 ) ).r;
               float carpet = smoothstep( 0.42, 0.76, leafDrift * 0.65 + leafFlecks * 0.52 ) * offTrail * uAutumn;
               vec3 russet = vec3( 0.74, 0.31, 0.13 );
               vec3 gold = vec3( 0.9, 0.62, 0.18 );
               vec3 crimson = vec3( 0.66, 0.17, 0.14 );
               vec3 copper = vec3( 0.82, 0.44, 0.16 );
               vec3 leafHue = mix( russet, gold, smoothstep( 0.32, 0.72, leafFlecks ) );
               leafHue = mix( leafHue, crimson, smoothstep( 0.64, 0.88, leafDrift ) );
               leafHue = mix( leafHue, copper, smoothstep( 0.58, 0.85, leafFine ) * 0.45 );
               diffuseColor.rgb = mix( diffuseColor.rgb, leafHue * ( 0.74 + 0.46 * macro ), carpet * 0.66 );
             }
           }`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
           if ( uHasHollowTex > 0.5 ) {
             float patchesN = texture2D( uCloudMap, vSbWorld.xz * 0.19 ).r;
             float trailN = clamp( vTrail + ( patchesN - 0.5 ) * 0.4, 0.0, 1.0 );
             vec2 uvGround = vSbWorld.xz * 0.3;
             vec3 bDirt = texture2D( uDirtNormal, vSbWorld.xz * 0.28 ).xyz * 2.0 - 1.0;
             vec3 bMud = texture2D( uMudNormal, vSbWorld.xz * 0.33 ).xyz * 2.0 - 1.0;
             vec3 bump = mix( bDirt, bMud, trailN );
             float relief = texture2D( uReliefMap, vSbWorld.xz * 0.33 ).r;
             float dampPatch = ( 1.0 - smoothstep( 0.48, 0.56, relief + ( patchesN - 0.5 ) * 0.25 ) ) * trailN;
             bump.xy *= mix( 0.82, 0.15, dampPatch );
             normal = hollowDetailNormal( normal, bump, -vViewPosition, uvGround );
           }`,
        )
        .replace(
          '#include <opaque_fragment>',
          `{
             vec2 aoUv = vSbWorld.xz / uGroundAOSpan + 0.5;
             float gAoVal = 1.0;
             if ( aoUv.x > 0.0 && aoUv.x < 1.0 && aoUv.y > 0.0 && aoUv.y < 1.0 ) {
               gAoVal = texture2D( uGroundAO, aoUv ).r;
               outgoingLight *= mix( 0.42, 1.0, gAoVal );
             }
             vec2 walkerOff = vSbWorld.xz - uWalker.xz;
             float footShade = 1.0 - 0.42 * exp( -dot( walkerOff, walkerOff ) * 5.8 ) * smoothstep( 1.2, 0.0, abs( vSbWorld.y - uWalker.y ) );
             outgoingLight *= footShade;

             // Subtle dew/frost/sun-glint specular sheen + jittered radial pinpoint glints (no grid squares).
             vec3 tN = normalize( transformNormalByInverseViewMatrix( normal, viewMatrix ) );
             vec3 tV = normalize( cameraPosition - vSbWorld );
             vec3 tL = normalize( uTerrainSunDir );
             vec3 tH = normalize( tL + tV );
             float tDist = length( cameraPosition - vSbWorld );
             float tSheenFade = 1.0 - smoothstep( 12.0, 52.0, tDist );
             float tPinFade = 1.0 - smoothstep( 5.0, 26.0, tDist );
             float tSpec = pow( max( dot( tN, tH ), 0.0 ), 28.0 );
             float tFres = pow( 1.0 - max( dot( tN, tV ), 0.0 ), 3.4 ) * max( tN.y, 0.0 );
             vec2 gPos = vSbWorld.xz * 14.5;
             vec2 gCell = floor( gPos );
             vec2 gFrac = fract( gPos ) - 0.5;
             vec2 gHash = fract( sin( vec2(
               dot( gCell, vec2( 127.1, 311.7 ) ),
               dot( gCell, vec2( 269.5, 183.3 ) )
             ) ) * 43758.5453 );
             float gPick = fract( sin( dot( gCell, vec2( 419.2, 371.9 ) ) ) * 43758.5453 );
             vec2 gJitter = ( gHash - 0.5 ) * 0.68;
             float gSpot = smoothstep( 0.13, 0.0, length( gFrac - gJitter ) );
             float gFlash = pow( 0.5 + 0.5 * sin( gPick * 52.0 + uTerrainTime * 0.9 ), 12.0 );
             float dewPinpoint = step( 0.86, gPick ) * gSpot * gFlash;
             float sheenScale = mix( 0.13, 0.22, uAutumn );
             float litMask = ( 0.35 + 0.65 * max( dot( tN, tL ), 0.0 ) ) * mix( 0.45, 1.0, gAoVal ) * footShade;
             outgoingLight += uTerrainGlint * ( ( tSpec * sheenScale + tFres * 0.05 ) * tSheenFade + dewPinpoint * 0.58 * tPinFade ) * litMask;
           }
           #include <opaque_fragment>`,
        )
    }
    mat.customProgramCacheKey = () => 'hollow-terrain-surface-v2'
    return mat
  }, [palette.ambientGround, uniforms])

  useLayoutEffect(() => () => material.dispose(), [material])

  return <mesh geometry={geometry} material={material} receiveShadow={receiveShadow} />
})
