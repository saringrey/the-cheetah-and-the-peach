import { useMemo, useRef, useLayoutEffect, memo } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import type { Palette } from './palettes'
import { useGame } from '../../store/gameStore'
import { clamp01, mulberry32 } from '../../utils/math'
import { runtime } from '../../store/runtime'
import { geo, storybook, fogUniforms } from '../../utils/assets'
import { audio } from '../audio/audio'
import { useQualityProfile } from '../performance/useQualityProfile'

/* ────────────────────────────────────────────────────────────────────────────
 * Sky dome
 * A single inverted sphere. Horizon→zenith gradient, a restrained atmospheric
 * lobe and moon disk in the key-light direction, and an optional star layer.
 * One draw call, no textures.
 * ──────────────────────────────────────────────────────────────────────────── */

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize( position );
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    gl_Position = projectionMatrix * mv;
  }
`

const SKY_FRAG = /* glsl */ `
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform vec3 uGlow;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uStars;
  uniform float uTime;
  varying vec3 vDir;

  // Hash for the star field and soft sky haze.
  float hash31( vec3 p ) {
    p = fract( p * 0.3183099 + vec3( 0.1, 0.2, 0.3 ) );
    p *= 17.0;
    return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
  }

  float hash21( vec2 p ) {
    p = fract( p * vec2( 123.34, 456.21 ) );
    p += dot( p, p + 45.32 );
    return fract( p.x * p.y );
  }

  float vnoise2( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix(
      mix( hash21( i ), hash21( i + vec2( 1.0, 0.0 ) ), f.x ),
      mix( hash21( i + vec2( 0.0, 1.0 ) ), hash21( i + vec2( 1.0, 1.0 ) ), f.x ),
      f.y
    );
  }

  float fbmSky( vec2 p ) {
    float v = vnoise2( p ) * 0.56;
    v += vnoise2( p * 2.17 + vec2( 7.3, -4.1 ) ) * 0.29;
    v += vnoise2( p * 4.43 + vec2( -11.7, 9.2 ) ) * 0.15;
    return v;
  }

  void main() {
    vec3 dir = normalize( vDir );
    vec3 sunN = normalize( uSunDir );

    // Warm autumn daylight / dusk sunset vs cool moonlit night, derived smoothly from the palette.
    float warmSky = clamp( ( uHorizon.r - uHorizon.b ) * 2.1, 0.0, 1.0 );
    float duskBand = warmSky * smoothstep( 0.56, 0.14, sunN.y );
    float sunAmount = max( dot( dir, sunN ), 0.0 );

    // Bias the gradient toward the horizon so the warm/misty band is generous,
    // with a deeper twilight transition into the zenith.
    float t = pow( clamp( dir.y, 0.0, 1.0 ), mix( 0.52, 0.43, duskBand ) );
    vec3 col = mix( uHorizon, uZenith, t );

    // Multi-band atmospheric dusk scattering:
    // 1) Molten coral-amber horizon scatter peaking toward the setting sun azimuth.
    float horizonBand = exp( -abs( dir.y - 0.014 ) * mix( 7.5, 9.2, duskBand ) );
    vec3 moltenHorizon = mix( uHorizon, uGlow, 0.38 + 0.56 * pow( sunAmount, 1.5 ) );
    col = mix( col, moltenHorizon * ( 1.06 + 0.22 * warmSky ), horizonBand * mix( 0.34, 0.64, duskBand ) );

    // 2) Dusty rose-violet mid-band bridging coral horizon into deep twilight zenith.
    float midBand = exp( -pow( ( dir.y - 0.165 ) / 0.135, 2.0 ) ) * duskBand;
    vec3 roseViolet = mix(
      uHorizon * vec3( 0.84, 0.46, 0.62 ) + vec3( 0.18, 0.06, 0.16 ),
      uZenith * 1.48 + vec3( 0.24, 0.11, 0.24 ),
      0.46
    );
    col = mix( col, roseViolet, midBand * 0.44 );

    // 3) Subtle anti-solar Belt of Venus blush opposite the setting sun.
    float antiSun = pow( max( -dot( dir.xz, sunN.xz ), 0.0 ), 1.6 );
    float antiBand = exp( -pow( ( dir.y - 0.075 ) / 0.075, 2.0 ) ) * duskBand;
    col += mix( uHorizon, vec3( 0.68, 0.38, 0.56 ), 0.58 ) * antiSun * antiBand * 0.16;

    // Below the horizon, settle to a slightly darker version of the horizon color.
    col = mix( uHorizon * 0.68, col, smoothstep( -0.12, 0.06, dir.y ) );

    // Drifting sunlit cloud wisps & high-altitude atmospheric haze veil.
    float veilMask = smoothstep( -0.01, 0.12, dir.y ) * ( 1.0 - smoothstep( 0.22, 0.68, dir.y ) );
    if ( veilMask > 0.001 ) {
      vec2 skyUv = dir.xz / ( max( dir.y, 0.05 ) + 0.25 );
      vec2 driftA = vec2( uTime * 0.012, -uTime * 0.007 );
      vec2 driftB = vec2( -uTime * 0.018, uTime * 0.010 );
      float warp = fbmSky( skyUv * 0.9 + driftA );
      float wisp = fbmSky( skyUv * 1.65 + vec2( warp * 0.55 ) + driftB );
      float cloudShape = smoothstep( 0.42, 0.78, wisp ) * veilMask;
      float sunEdge = smoothstep( 0.36, 0.64, wisp ) * ( 1.0 - smoothstep( 0.66, 0.88, wisp ) ) * veilMask;
      vec3 litRimCol = mix( uGlow, uSunColor, 0.35 + 0.55 * pow( sunAmount, 2.0 ) );
      vec3 shadowCloudCol = mix( uZenith * 1.32, uHorizon * 0.55, 0.42 );
      vec3 veilCol = mix( shadowCloudCol, litRimCol, 0.28 + 0.72 * pow( sunAmount, 1.45 ) );
      col = mix( col, veilCol, cloudShape * mix( 0.22, 0.46, warmSky ) );
      col += litRimCol * sunEdge * ( 0.12 + 0.32 * pow( sunAmount, 2.4 ) ) * mix( 0.25, 0.68, warmSky );
    }

    // Multi-stage atmospheric Mie lobe & radiant solar corona around sun/moon direction.
    col += uGlow * pow( sunAmount, 3.6 ) * mix( 0.48, 0.58, warmSky );
    col += mix( uGlow, uSunColor, 0.5 ) * pow( sunAmount, 15.0 ) * mix( 0.22, 0.46, warmSky );
    col += uSunColor * pow( sunAmount, 58.0 ) * mix( 0.35, 0.68, warmSky );

    // Subtle animated crepuscular sky shafts fanning softly from the key light.
    vec3 refAxis = abs( sunN.y ) < 0.92 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 );
    vec3 rayU = normalize( cross( refAxis, sunN ) );
    vec3 rayV = cross( sunN, rayU );
    vec2 sunPlane = vec2( dot( dir, rayU ), dot( dir, rayV ) );
    float rayAngle = atan( sunPlane.y, sunPlane.x );
    float rayWave = 0.5 + 0.5 * sin( rayAngle * 7.0 + uTime * 0.11 );
    float rayWave2 = 0.5 + 0.5 * sin( rayAngle * 13.0 - uTime * 0.08 + 1.7 );
    float skyRays = pow( rayWave * 0.6 + rayWave2 * 0.4, 2.1 )
      * pow( sunAmount, 2.6 ) * ( 1.0 - smoothstep( 0.985, 0.999, sunAmount ) )
      * smoothstep( -0.04, 0.20, dir.y );
    col += mix( uGlow, uSunColor, 0.45 ) * skyRays * mix( 0.085, 0.19, warmSky );

    // A visible source makes the directional key read as genuine sun or moonlight
    // rather than unexplained fill. Tight disk and soft corona are purely analytic.
    float moonHalo = pow( sunAmount, mix( 92.0, 48.0, warmSky ) );
    float moonDisk = smoothstep( 0.9991, 0.99978, sunAmount );
    vec3 moonColor = mix( vec3( 0.72, 0.84, 1.0 ), mix( uSunColor, vec3( 1.0, 0.93, 0.76 ), 0.55 ), warmSky );
    float moonStrength = mix( 0.46 + uStars * 0.54, 1.05, warmSky );
    col += moonColor * ( moonHalo * mix( 0.18, 0.42, warmSky ) + moonDisk * mix( 1.12, 1.45, warmSky ) ) * moonStrength;

    // A faint 22-degree ice halo in cool/moonlit air, fading away in warm sunlit skies.
    float haloRing = exp( -pow( ( sunAmount - 0.927 ) * 46.0, 2.0 ) );
    col += moonColor * haloRing * 0.055 * moonStrength * ( 1.0 - warmSky * 0.75 );

    // Stars: sparse, shimmering, only above the horizon, only when uStars > 0.
    if ( uStars > 0.001 ) {
      float starHorizon = smoothstep( 0.0, 0.22, dir.y );
      vec3 sp = dir * 140.0;
      vec3 cell = floor( sp );
      float r = hash31( cell );
      float star = step( 0.9952, r );
      if ( star > 0.0 ) {
        vec3 offs = fract( sp ) - 0.5;
        float d = length( offs );
        float tw = 0.6 + 0.4 * sin( uTime * ( 1.5 + fract( r * 41.0 ) * 1.4 ) + r * 63.0 );
        float core = smoothstep( 0.34, 0.0, d );
        // Subtle diffraction cross-glint on the brightest upper-sky stars.
        float crossGlint = r > 0.9986
          ? ( exp( -abs( offs.x ) * 22.0 ) * exp( -abs( offs.y ) * 6.5 )
            + exp( -abs( offs.y ) * 22.0 ) * exp( -abs( offs.x ) * 6.5 ) ) * 0.32 * tw
          : 0.0;
        float bright = ( core * tw + crossGlint );
        // Warm peach-tinted and sapphire starlight.
        vec3 starCol = mix( vec3( 1.0, 0.93, 0.87 ), vec3( 1.0, 0.79, 0.66 ), hash31( cell + 7.0 ) );
        col += starCol * bright * uStars * starHorizon;
      }

      // A second, finer layer of dim stars gives the sky depth without
      // brightening it: the thousands behind the hundreds.
      vec3 sp2 = dir * 262.0;
      vec3 cell2 = floor( sp2 );
      float r2 = hash31( cell2 );
      if ( r2 > 0.997 ) {
        vec3 offs2 = fract( sp2 ) - 0.5;
        float bright2 = smoothstep( 0.3, 0.0, length( offs2 ) )
          * ( 0.52 + 0.48 * sin( uTime * 1.15 + r2 * 91.0 ) );
        col += vec3( 0.84, 0.9, 1.0 ) * bright2 * 0.38 * uStars * starHorizon;
      }

      // A shooting star every so often: one analytic streak, no geometry, no
      // extra draw call. Most windows stay empty so it remains a small event
      // the player feels lucky to catch.
      float meteorEpoch = floor( uTime / 19.0 );
      float meteorPhase = fract( uTime / 19.0 );
      float meteorRand = hash31( vec3( meteorEpoch, 3.7, 9.1 ) );
      if ( meteorPhase < 0.09 && meteorRand > 0.36 ) {
        float az = meteorRand * 6.2831;
        float el = 0.62 + hash31( vec3( meteorEpoch, 1.3, 4.4 ) ) * 0.55;
        vec3 mStart = vec3( cos( el ) * cos( az ), sin( el ), cos( el ) * sin( az ) );
        vec3 mTravel = normalize( cross( mStart, vec3( 0.0, 1.0, 0.0 ) ) - vec3( 0.0, 0.62, 0.0 ) );
        float prog = meteorPhase / 0.09;
        vec3 mHead = normalize( mStart + mTravel * prog * 0.42 );
        vec3 mTail = normalize( mStart + mTravel * max( prog - 0.22, 0.0 ) * 0.42 );
        vec3 pa = dir - mTail;
        vec3 ba = mHead - mTail;
        float seg = clamp( dot( pa, ba ) / max( dot( ba, ba ), 1e-5 ), 0.0, 1.0 );
        float distToStreak = length( pa - ba * seg );
        float streak = exp( -distToStreak * 620.0 ) * sin( prog * 3.14159 );
        col += vec3( 0.94, 0.97, 1.0 ) * streak * mix( 0.2, 1.0, seg ) * uStars * 0.95;
      }
    }

    gl_FragColor = vec4( col, 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

interface SkyProps {
  palette: Palette
  stars?: number
}

const GOLDEN_SKY_HORIZON = new THREE.Color('#e88b45')
const GOLDEN_SKY_ZENITH = new THREE.Color('#2d4772')
const GOLDEN_SKY_GLOW = new THREE.Color('#ffd07a')
const GOLDEN_SUN_COLOR = new THREE.Color('#ffb868')
const GOLDEN_AMBIENT_SKY = new THREE.Color('#d48b5c')
const GOLDEN_AMBIENT_GROUND = new THREE.Color('#4a351e')
const GOLDEN_FOG_COLOR = new THREE.Color('#6a4530')
const GOLDEN_SUN_DIR = new THREE.Vector3(0.42, 0.34, -0.84).normalize()
const LOVE_WHITE_COLOR = new THREE.Color('#fffcf6')
const LOVE_AMBIENT_GROUND = new THREE.Color('#f7eee2')

const SkyDome = memo(function SkyDome({ palette, stars = 0 }: SkyProps) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uHorizon: { value: new THREE.Color(palette.skyHorizon) },
          uZenith: { value: new THREE.Color(palette.skyZenith) },
          uGlow: { value: new THREE.Color(palette.skyGlow) },
          uSunColor: { value: new THREE.Color(palette.sun) },
          uSunDir: { value: new THREE.Vector3(...palette.sunDir).normalize() },
          uStars: { value: stars },
          uTime: { value: 0 },
        },
      }),
    // Recreated only when the shader itself would change; colors update below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  useLayoutEffect(() => () => mat.dispose(), [mat])

  const geometry = useMemo(() => new THREE.SphereGeometry(1, 32, 20), [])
  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  const ref = useRef<THREE.Mesh>(null)
  const targetHorizon = useMemo(() => new THREE.Color(palette.skyHorizon), [palette.skyHorizon])
  const targetZenith = useMemo(() => new THREE.Color(palette.skyZenith), [palette.skyZenith])
  const targetGlow = useMemo(() => new THREE.Color(palette.skyGlow), [palette.skyGlow])
  const targetSunColor = useMemo(() => new THREE.Color(palette.sun), [palette.sun])
  const targetSunDirection = useMemo(
    () => new THREE.Vector3(...palette.sunDir).normalize(),
    [palette.sunDir],
  )
  const baseHorizonRef = useRef<THREE.Color | null>(null)
  const baseZenithRef = useRef<THREE.Color | null>(null)
  const baseGlowRef = useRef<THREE.Color | null>(null)
  const baseSunColorRef = useRef<THREE.Color | null>(null)
  const baseSunDirRef = useRef<THREE.Vector3 | null>(null)
  const flashMixRef = useRef(0)

  useFrame((state, dt) => {
    const u = mat.uniforms
    const k = Math.min(1, dt * 3)
    const baseHorizon = (baseHorizonRef.current ??= targetHorizon.clone())
    const baseZenith = (baseZenithRef.current ??= targetZenith.clone())
    const baseGlow = (baseGlowRef.current ??= targetGlow.clone())
    const baseSunColor = (baseSunColorRef.current ??= targetSunColor.clone())
    const baseSunDir = (baseSunDirRef.current ??= targetSunDirection.clone())

    // Smoothly chase the palette so transition scenes can morph the sky.
    baseHorizon.lerp(targetHorizon, k)
    baseZenith.lerp(targetZenith, k)
    baseGlow.lerp(targetGlow, k)
    baseSunColor.lerp(targetSunColor, k)
    baseSunDir.lerp(targetSunDirection, k)
    if (baseSunDir.lengthSq() > 1e-6) baseSunDir.normalize()
    else baseSunDir.copy(targetSunDirection)

    const flashGoal = THREE.MathUtils.clamp(runtime.memoryFlashback, 0, 1)
    const flashRate = flashGoal > flashMixRef.current ? 16 : 12
    flashMixRef.current += (flashGoal - flashMixRef.current) * Math.min(1, dt * flashRate)
    const fm = flashMixRef.current

    const uHorizon = u.uHorizon.value as THREE.Color
    const uZenith = u.uZenith.value as THREE.Color
    const uGlow = u.uGlow.value as THREE.Color
    const uSunColor = u.uSunColor.value as THREE.Color
    const uSunDir = u.uSunDir.value as THREE.Vector3

    uHorizon.copy(baseHorizon)
    uZenith.copy(baseZenith)
    uGlow.copy(baseGlow)
    uSunColor.copy(baseSunColor)
    uSunDir.copy(baseSunDir)

    if (fm > 0.001) {
      uHorizon.lerp(GOLDEN_SKY_HORIZON, fm)
      uZenith.lerp(GOLDEN_SKY_ZENITH, fm)
      uGlow.lerp(GOLDEN_SKY_GLOW, fm)
      uSunColor.lerp(GOLDEN_SUN_COLOR, fm)
      uSunDir.lerp(GOLDEN_SUN_DIR, fm * 0.65)
      if (uSunDir.lengthSq() > 1e-6) uSunDir.normalize()
      else uSunDir.copy(GOLDEN_SUN_DIR)
    }

    const love = clamp01(runtime.whiteLoveLight)
    if (love > 0.001) {
      const skyLove = Math.min(1, love * 1.12)
      uHorizon.lerp(LOVE_WHITE_COLOR, skyLove)
      uZenith.lerp(LOVE_WHITE_COLOR, love)
      uGlow.lerp(LOVE_WHITE_COLOR, skyLove)
      uSunColor.lerp(LOVE_WHITE_COLOR, skyLove)
    }

    u.uStars.value +=
      (stars * (1 - Math.max(fm * 0.9, love)) - (u.uStars.value as number)) * Math.min(1, dt * 2.5)
    u.uTime.value = state.clock.elapsedTime
    // Keep the dome centered on the camera so it never clips.
    if (ref.current) ref.current.position.copy(state.camera.position)
  })

  return <mesh ref={ref} geometry={geometry} material={mat} scale={600} renderOrder={-1000} frustumCulled={false} />
})

/* ────────────────────────────────────────────────────────────────────────────
 * Lighting rig
 * One shadow-casting key light, a hemisphere fill, and a dim cool back light
 * that does most of the work selling the clay-figure look.
 * ──────────────────────────────────────────────────────────────────────────── */

interface LightingProps {
  palette: Palette
  /** World point the shadow frustum should center on (usually the player). */
  target?: THREE.Vector3
  shadowRadius?: number
  /** Metres of air the ground-hugging fog layer fills. */
  fogLayer?: number
  /** How much extra fog collects at ground level, 0..1. */
  fogGround?: number
}

function Lighting({ palette, shadowRadius = 34, fogLayer = 11, fogGround = 0.6 }: LightingProps) {
  const { profile } = useQualityProfile()
  const sunRef = useRef<THREE.DirectionalLight>(null)
  const hemiRef = useRef<THREE.HemisphereLight>(null)
  const fillRef = useRef<THREE.DirectionalLight>(null)
  const targetRef = useRef<THREE.Object3D>(null)
  const { scene, gl } = useThree()

  const shadowsOn = profile.shadows !== 'off'
  const mapSize = profile.shadows === 'high' ? 2048 : 1024

  // Shadow map autoUpdate is off in GameCanvas for thermal savings; trigger an
  // immediate shadow pass whenever a chapter mounts a new directional key light
  // so frame 0 never samples an unallocated PCF shadow map.
  useLayoutEffect(() => {
    if (shadowsOn) gl.shadowMap.needsUpdate = true
  }, [gl, shadowsOn, mapSize])
  const targetFogColor = useMemo(() => new THREE.Color(palette.fog), [palette.fog])
  const targetSkyHorizon = useMemo(() => new THREE.Color(palette.skyHorizon), [palette.skyHorizon])
  const targetSunColor = useMemo(() => new THREE.Color(palette.sun), [palette.sun])
  const targetAmbientSky = useMemo(() => new THREE.Color(palette.ambientSky), [palette.ambientSky])
  const targetAmbientGround = useMemo(() => new THREE.Color(palette.ambientGround), [palette.ambientGround])
  const targetSunPosition = useMemo(
    () => new THREE.Vector3(...palette.sunDir).normalize().multiplyScalar(48),
    [palette.sunDir],
  )
  const goldenSunPos = useMemo(() => GOLDEN_SUN_DIR.clone().multiplyScalar(48), [])

  const baseFogColorRef = useRef<THREE.Color | null>(null)
  const baseSunColorRef = useRef<THREE.Color | null>(null)
  const baseSunPosRef = useRef<THREE.Vector3 | null>(null)
  const baseAmbientSkyRef = useRef<THREE.Color | null>(null)
  const baseAmbientGroundRef = useRef<THREE.Color | null>(null)
  const baseFogNearRef = useRef(palette.fogNear)
  const baseFogFarRef = useRef(palette.fogFar)
  const baseSunIntRef = useRef(palette.sunIntensity)
  const baseAmbIntRef = useRef(palette.ambientIntensity)
  const flashMixRef = useRef(0)
  const tmpKeyDir = useMemo(() => new THREE.Vector3(), [])

  // Sync frame-0 sun direction & shader scatter uniforms before the first render.
  useLayoutEffect(() => {
    tmpKeyDir.copy(targetSunPosition).normalize()
    runtime.keySunDir.copy(tmpKeyDir)
    runtime.keySunColor.copy(targetSunColor)
    const horizonWarmth = THREE.MathUtils.clamp((targetSkyHorizon.r - targetSkyHorizon.b) * 2.1, 0, 1)
    runtime.godRayStrength = THREE.MathUtils.clamp(
      0.02 + palette.sunIntensity * 0.21 + horizonWarmth * 0.12,
      0.02,
      0.46,
    )
    fogUniforms.uKeySunDir.value.copy(tmpKeyDir)
    fogUniforms.uKeySunColor.value.copy(targetSunColor)
    fogUniforms.uKeySunStrength.value = THREE.MathUtils.clamp(
      0.04 + palette.sunIntensity * 0.34 + horizonWarmth * 0.1,
      0.04,
      0.66,
    )
    fogUniforms.uSkySheenColor.value.copy(targetAmbientSky)
  }, [palette.sunIntensity, targetAmbientSky, targetSkyHorizon, targetSunColor, targetSunPosition, tmpKeyDir])

  // Fog is a scene-level property, so it is set imperatively.
  useFrame((_, dt) => {
    const k = Math.min(1, dt * 3)
    const baseFogColor = (baseFogColorRef.current ??= targetFogColor.clone())
    const baseSunColor = (baseSunColorRef.current ??= targetSunColor.clone())
    const baseSunPos = (baseSunPosRef.current ??= targetSunPosition.clone())
    const baseAmbientSky = (baseAmbientSkyRef.current ??= targetAmbientSky.clone())
    const baseAmbientGround = (baseAmbientGroundRef.current ??= targetAmbientGround.clone())

    baseFogColor.lerp(targetFogColor, k)
    baseFogNearRef.current += (palette.fogNear - baseFogNearRef.current) * k
    baseFogFarRef.current += (palette.fogFar - baseFogFarRef.current) * k
    baseSunColor.lerp(targetSunColor, k)
    baseSunIntRef.current += (palette.sunIntensity - baseSunIntRef.current) * k
    baseSunPos.lerp(targetSunPosition, k)
    baseAmbientSky.lerp(targetAmbientSky, k)
    baseAmbientGround.lerp(targetAmbientGround, k)
    baseAmbIntRef.current += (palette.ambientIntensity - baseAmbIntRef.current) * k

    const flashGoal = THREE.MathUtils.clamp(runtime.memoryFlashback, 0, 1)
    const flashRate = flashGoal > flashMixRef.current ? 16 : 12
    flashMixRef.current += (flashGoal - flashMixRef.current) * Math.min(1, dt * flashRate)
    const fm = flashMixRef.current
    const love = clamp01(runtime.whiteLoveLight)

    if (!scene.fog || !(scene.fog instanceof THREE.Fog)) {
      scene.fog = new THREE.Fog(baseFogColor.clone(), baseFogNearRef.current, baseFogFarRef.current)
    } else {
      scene.fog.color.copy(baseFogColor)
      scene.fog.near = baseFogNearRef.current
      scene.fog.far = baseFogFarRef.current
      if (fm > 0.001) {
        scene.fog.color.lerp(GOLDEN_FOG_COLOR, fm * 0.72)
        scene.fog.near = THREE.MathUtils.lerp(scene.fog.near, Math.max(scene.fog.near, 14), fm)
        scene.fog.far = THREE.MathUtils.lerp(scene.fog.far, Math.max(scene.fog.far, 68), fm)
      }
      if (love > 0.001) {
        scene.fog.color.lerp(LOVE_WHITE_COLOR, love)
        scene.fog.near = THREE.MathUtils.lerp(scene.fog.near, Math.max(scene.fog.near, 26), love)
        scene.fog.far = THREE.MathUtils.lerp(scene.fog.far, Math.max(scene.fog.far, 150), love)
      }
    }

    // The height-fog layer rides on the ground beneath her, so walking downhill
    // into a hollow puts her deeper into the mist and cresting a ridge lifts her
    // out of it. Damped, because a hard snap would make the fog pump.
    const ground = runtime.sampleHeight(runtime.playerPos.x, runtime.playerPos.z)
    const floor = Number.isFinite(ground) ? ground : 0
    fogUniforms.uFogFloor.value += (floor - fogUniforms.uFogFloor.value) * Math.min(1, dt * 1.6)
    fogUniforms.uFogLayer.value += (fogLayer - fogUniforms.uFogLayer.value) * k
    fogUniforms.uFogGround.value += (fogGround - fogUniforms.uFogGround.value) * k
    if (love > 0.001) {
      fogUniforms.uFogLayer.value = THREE.MathUtils.lerp(fogUniforms.uFogLayer.value, 28, love)
      fogUniforms.uFogGround.value = THREE.MathUtils.lerp(fogUniforms.uFogGround.value, 0.22, love)
    }

    const sun = sunRef.current
    if (sun) {
      sun.color.copy(baseSunColor)
      sun.intensity = baseSunIntRef.current
      sun.position.copy(baseSunPos)
      if (fm > 0.001) {
        sun.color.lerp(GOLDEN_SUN_COLOR, fm)
        sun.intensity = THREE.MathUtils.lerp(sun.intensity, 1.9, fm)
        sun.position.lerp(goldenSunPos, fm * 0.55)
      }
      if (love > 0.001) {
        const loveEase = love * love * (3 - 2 * love)
        sun.color.lerp(LOVE_WHITE_COLOR, love)
        sun.intensity = THREE.MathUtils.lerp(sun.intensity, 4.8, loveEase)
      }
      tmpKeyDir.copy(sun.position).normalize()
      runtime.keySunDir.copy(tmpKeyDir)
      runtime.keySunColor.copy(sun.color)
      fogUniforms.uKeySunDir.value.copy(tmpKeyDir)
      fogUniforms.uKeySunColor.value.copy(sun.color)
    }

    const hemi = hemiRef.current
    if (hemi) {
      hemi.color.copy(baseAmbientSky)
      hemi.groundColor.copy(baseAmbientGround)
      hemi.intensity = baseAmbIntRef.current
      if (fm > 0.001) {
        hemi.color.lerp(GOLDEN_AMBIENT_SKY, fm)
        hemi.groundColor.lerp(GOLDEN_AMBIENT_GROUND, fm)
        hemi.intensity = THREE.MathUtils.lerp(hemi.intensity, 0.56, fm)
      }
      if (love > 0.001) {
        hemi.color.lerp(LOVE_WHITE_COLOR, love)
        hemi.groundColor.lerp(LOVE_AMBIENT_GROUND, love)
        hemi.intensity = THREE.MathUtils.lerp(hemi.intensity, 2.2, love)
      }
    }

    const fill = fillRef.current
    if (fill) {
      fill.color.copy(baseAmbientSky)
      const baseFillInt = Math.min(0.16, baseAmbIntRef.current * 0.5)
      fill.intensity = THREE.MathUtils.lerp(baseFillInt, 0.22, fm)
      if (fm > 0.001) fill.color.lerp(GOLDEN_AMBIENT_SKY, fm)
      if (love > 0.001) {
        fill.color.lerp(LOVE_WHITE_COLOR, love)
        fill.intensity = THREE.MathUtils.lerp(fill.intensity, 0.95, love)
      }
    }

    const horizonWarmth = THREE.MathUtils.clamp((targetSkyHorizon.r - targetSkyHorizon.b) * 2.1, 0, 1)
    const baseGodRay = THREE.MathUtils.clamp(
      0.02 + palette.sunIntensity * 0.21 + horizonWarmth * 0.12,
      0.02,
      0.46,
    )
    runtime.godRayStrength = THREE.MathUtils.lerp(THREE.MathUtils.lerp(baseGodRay, 0.52, fm), 0.72, love)

    const baseKeyScatter = THREE.MathUtils.clamp(
      0.04 + palette.sunIntensity * 0.34 + horizonWarmth * 0.1,
      0.04,
      0.66,
    )
    fogUniforms.uKeySunStrength.value = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(baseKeyScatter, 0.78, fm),
      0.92,
      love,
    )
    fogUniforms.uSkySheenColor.value.copy(baseAmbientSky).lerp(GOLDEN_AMBIENT_SKY, fm).lerp(LOVE_WHITE_COLOR, love)
  })

  useLayoutEffect(() => {
    return () => {
      scene.fog = null
    }
  }, [scene])

  return (
    <>
      <object3D ref={targetRef} position={[0, 0, 0]} />
      <directionalLight
        ref={sunRef}
        castShadow={shadowsOn}
        color={palette.sun}
        intensity={palette.sunIntensity}
        position={[
          palette.sunDir[0] * 48,
          palette.sunDir[1] * 48,
          palette.sunDir[2] * 48,
        ]}
        shadow-mapSize-width={mapSize}
        shadow-mapSize-height={mapSize}
        shadow-camera-near={1}
        shadow-camera-far={140}
        shadow-camera-left={-shadowRadius}
        shadow-camera-right={shadowRadius}
        shadow-camera-top={shadowRadius}
        shadow-camera-bottom={-shadowRadius}
        shadow-bias={-0.0009}
        shadow-normalBias={0.035}
      />
      <hemisphereLight
        ref={hemiRef}
        color={palette.ambientSky}
        groundColor={palette.ambientGround}
        intensity={palette.ambientIntensity}
      />
      {/* Cool back-fill: separates silhouettes from the fog without flattening them. */}
      <directionalLight
        ref={fillRef}
        color={palette.ambientSky}
        intensity={Math.min(0.16, palette.ambientIntensity * 0.5)}
        position={[-palette.sunDir[0] * 30, 14, -palette.sunDir[2] * 30]}
      />
    </>
  )
}

/* ────────────────────────────────────────────────────────────────────────────
 * Clouds — slow instanced blobs, high up, no shadows.
 * ──────────────────────────────────────────────────────────────────────────── */

const Clouds = memo(function Clouds({
  count = 14,
  color = '#fff6ea',
  height = 60,
  spread = 340,
  opacity = 0.75,
  speed = 0.35,
}: {
  count?: number
  color?: string
  height?: number
  spread?: number
  opacity?: number
  speed?: number
}) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const puffs = useMemo(() => {
    const rand = mulberry32(9182)
    const out: { x: number; y: number; z: number; sx: number; sy: number; sz: number; drift: number }[] = []
    for (let i = 0; i < count; i++) {
      const cx = (rand() - 0.5) * spread
      const cz = (rand() - 0.5) * spread
      const cy = height + 14 + (rand() - 0.5) * 14
      const lobes = 4 + Math.floor(rand() * 3)
      for (let j = 0; j < lobes; j++) {
        const s = 14 + rand() * 16
        out.push({
          x: cx + (rand() - 0.5) * 20,
          y: cy + (rand() - 0.5) * 4.5,
          z: cz + (rand() - 0.5) * 16,
          sx: s,
          sy: s * (0.48 + rand() * 0.18),
          sz: s * (0.78 + rand() * 0.28),
          drift: rand(),
        })
      }
    }
    return out
  }, [count, spread, height])

  const mat = useMemo(() => {
    const base = new THREE.Color(color)
    const isWarm = base.r > base.b * 1.05
    const shadowTint = base
      .clone()
      .lerp(new THREE.Color(isWarm ? '#e2aa86' : '#7382a6'), 0.3)
    const luma = 0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b
    const rimTint = '#' + base.clone().lerp(new THREE.Color('#fff6e8'), 0.55).getHexString()
    return storybook({
      color,
      roughness: 1,
      emissive: color,
      emissiveIntensity: THREE.MathUtils.clamp(luma * 0.3, 0.02, 0.24),
      transparent: true,
      opacity: opacity * 0.62,
      rim: 0.42,
      rimColor: rimTint,
      gradient: 0.13,
      gradientColor: '#' + shadowTint.getHexString(),
      depthWrite: false,
    })
  }, [color, opacity])

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    puffs.forEach((p, i) => {
      m.compose(
        new THREE.Vector3(p.x, p.y, p.z),
        q,
        new THREE.Vector3(p.sx, p.sy, p.sz),
      )
      mesh.setMatrixAt(i, m)
    })
    mesh.instanceMatrix.needsUpdate = true
  }, [puffs])

  useFrame((state) => {
    const mesh = ref.current
    if (!mesh) return
    // Drift the whole layer rather than each puff: one uniform update, no per-instance cost.
    const t = state.clock.elapsedTime
    mesh.position.x = ((t * speed) % spread) - spread / 2
    mesh.position.y = Math.sin(t * 0.14) * 0.45
  })

  return (
    <instancedMesh
      ref={ref}
      args={[geo.blob(), mat, puffs.length]}
      frustumCulled={false}
      renderOrder={-900}
    />
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Distant supercell
 *
 * Three instanced cloud layers build one enormous silhouette: a low shelf, a
 * rotating middle deck, and a tall anvil. Internal heat lightning changes only
 * material/light uniforms. React never receives flash state.
 * ──────────────────────────────────────────────────────────────────────────── */

interface SupercellStormProps {
  position?: [number, number, number]
  scale?: number
  seed?: number
  /** Mountain storm speaks; transition-view storm stays visually distant. */
  thunder?: boolean
}

interface StormPuff {
  x: number
  y: number
  z: number
  sx: number
  sy: number
  sz: number
}

export const SupercellStorm = memo(function SupercellStorm({
  position = [0, 48, -185],
  scale = 1,
  seed = 2907,
  thunder = true,
}: SupercellStormProps) {
  const root = useRef<THREE.Group>(null)
  const shell = useRef<THREE.InstancedMesh>(null)
  const middle = useRef<THREE.InstancedMesh>(null)
  const core = useRef<THREE.InstancedMesh>(null)
  const flashLight = useRef<THREE.DirectionalLight>(null)
  const flashTarget = useRef<THREE.Object3D>(null)

  const layers = useMemo(() => {
    const rand = mulberry32(seed)
    const shelf: StormPuff[] = []
    const tower: StormPuff[] = []
    const heat: StormPuff[] = []

    // Broad low shelf: the horizon-spanning part of the supercell.
    for (let i = 0; i < 58; i++) {
      const x = (rand() - 0.5) * 150
      const edge = Math.abs(x) / 75
      shelf.push({
        x,
        y: (rand() - 0.5) * 10 - edge * 4,
        z: (rand() - 0.5) * 28,
        sx: 13 + rand() * 19,
        sy: 5 + rand() * 7,
        sz: 12 + rand() * 18,
      })
    }

    // Rising rotating tower and wide anvil crown.
    for (let i = 0; i < 38; i++) {
      const h = rand()
      const radius = 34 * (1 - h * 0.42)
      const angle = rand() * Math.PI * 2
      const crown = h > 0.72 ? 1.8 : 1
      tower.push({
        x: Math.cos(angle) * radius * rand() * crown + 10,
        y: 4 + h * 64,
        z: Math.sin(angle) * radius * rand(),
        sx: (11 + rand() * 17) * crown,
        sy: 7 + rand() * 12,
        sz: (10 + rand() * 15) * crown,
      })
    }
    // The spreading anvil is what makes this read as a supercell instead of a
    // vertical pile of ordinary clouds.
    for (let i = 0; i < 18; i++) {
      tower.push({
        x: (rand() - 0.5) * 116 + 8,
        y: 54 + (rand() - 0.5) * 13,
        z: (rand() - 0.5) * 30,
        sx: 20 + rand() * 31,
        sy: 5 + rand() * 7,
        sz: 14 + rand() * 18,
      })
    }

    // Smaller shapes buried inside. Only these bloom during heat lightning.
    for (let i = 0; i < 24; i++) {
      const h = rand()
      heat.push({
        x: (rand() - 0.5) * (72 - h * 28) + 9,
        y: 2 + h * 48,
        z: (rand() - 0.5) * 24,
        sx: 7 + rand() * 12,
        sy: 4 + rand() * 8,
        sz: 7 + rand() * 11,
      })
    }
    return { shelf, tower, heat }
  }, [seed])

  const mats = useMemo(
    () => ({
      shell: new THREE.MeshStandardMaterial({
        color: new THREE.Color('#1a233c'),
        emissive: new THREE.Color('#647aa5'),
        emissiveIntensity: 0.06,
        roughness: 1,
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
        // This is a horizon object beyond chapter fogFar. Ordinary fog would
        // clamp it to 100% fog and erase the entire storm.
        fog: false,
      }),
      middle: new THREE.MeshStandardMaterial({
        color: new THREE.Color('#293657'),
        emissive: new THREE.Color('#7185ae'),
        emissiveIntensity: 0.08,
        roughness: 1,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        fog: false,
      }),
      core: new THREE.MeshBasicMaterial({
        color: new THREE.Color('#93aad2'),
        transparent: true,
        opacity: 0.018,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: true,
        fog: false,
      }),
    }),
    [],
  )

  useLayoutEffect(
    () => () => {
      mats.shell.dispose()
      mats.middle.dispose()
      mats.core.dispose()
    },
    [mats],
  )

  useLayoutEffect(() => {
    const write = (mesh: THREE.InstancedMesh | null, puffs: StormPuff[]) => {
      if (!mesh) return
      const matrix = new THREE.Matrix4()
      const quaternion = new THREE.Quaternion()
      for (let i = 0; i < puffs.length; i++) {
        const puff = puffs[i]
        matrix.compose(
          new THREE.Vector3(puff.x, puff.y, puff.z),
          quaternion,
          new THREE.Vector3(puff.sx, puff.sy, puff.sz),
        )
        mesh.setMatrixAt(i, matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingBox()
      mesh.computeBoundingSphere()
    }
    write(shell.current, layers.shelf)
    write(middle.current, layers.tower)
    write(core.current, layers.heat)
  }, [layers])

  useLayoutEffect(() => {
    if (!flashLight.current || !flashTarget.current) return
    flashLight.current.target = flashTarget.current
    flashTarget.current.updateMatrixWorld()
  }, [])

  const storm = useRef({
    // The first pulse lands during the authored mountain reveal; later waits
    // stretch out so lightning remains weather, never a repeating effect.
    nextFlash: 1.15,
    flashAge: 99,
    thunderDelay: -1,
    sequence: 0,
  })

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const s = storm.current
    s.nextFlash -= dt
    s.flashAge += dt

    if (s.nextFlash <= 0) {
      s.sequence += 1
      s.flashAge = 0
      // Long, irregular waits. This remains a landscape, never an attack.
      s.nextFlash = 12 + ((s.sequence * 7.3) % 11) + Math.random() * 8
      // Roughly one in three flashes stays silent.
      s.thunderDelay =
        thunder && s.sequence % 3 !== 0
          ? 3.2 + ((s.sequence * 1.17) % 2.8)
          : -1
    }

    if (s.thunderDelay > 0) {
      s.thunderDelay -= dt
      if (s.thunderDelay <= 0) audio.distantThunder(0.72 + (s.sequence % 3) * 0.07)
    }

    // Two soft internal pulses; no bolt, no white strobe.
    const first = Math.max(0, 1 - Math.abs(s.flashAge - 0.1) / 0.1)
    const second = Math.max(0, 1 - Math.abs(s.flashAge - 0.31) / 0.14) * 0.68
    const flash = Math.max(first, second)
    mats.shell.emissiveIntensity = 0.06 + flash * 0.28
    mats.middle.emissiveIntensity = 0.08 + flash * 0.72
    mats.core.opacity = 0.018 + flash * 0.28
    if (flashLight.current) flashLight.current.intensity = flash * 1.65

    const group = root.current
    if (group) {
      const t = state.clock.elapsedTime
      group.position.x = position[0] + Math.sin(t * 0.012 + seed) * 2.8
      group.position.y = position[1] + Math.sin(t * 0.019 + seed * 0.1) * 0.8
    }
  })

  return (
    <group ref={root} position={position} scale={scale}>
      <instancedMesh
        ref={shell}
        args={[geo.blob(), mats.shell, layers.shelf.length]}
        renderOrder={-880}
      />
      <instancedMesh
        ref={middle}
        args={[geo.blob(), mats.middle, layers.tower.length]}
        renderOrder={-879}
      />
      <instancedMesh
        ref={core}
        args={[geo.blob(), mats.core, layers.heat.length]}
        renderOrder={-878}
      />
      <object3D ref={flashTarget} position={[0, 0, 40]} />
      <directionalLight
        ref={flashLight}
        color="#a9c4ff"
        intensity={0}
        position={[18, 42, -24]}
      />
    </group>
  )
})


/* ────────────────────────────────────────────────────────────────────────────
 * Ground mist — volumetric
 *
 * The old version was instanced flat PlaneGeometry with a MeshBasicMaterial.
 * That is what "the fog looks 2D and blocky" was: you could see the rectangles,
 * their hard edges cutting through tree trunks and the ground, all of them
 * lying at the same angle.
 *
 * This one is a small pool of camera-facing billboards whose ALPHA is
 * raymarched: each fragment steps a short ray through a world-space 3D noise
 * field and accumulates density. Because the noise is sampled in world
 * coordinates the structure stays put as the camera moves, which is what sells
 * it as volume rather than as a sprite. The billboard's own edges are erased by
 * a radial falloff and a height falloff, so there is no polygon boundary to see
 * anywhere — and where a puff meets the ground or a trunk, density tapers
 * instead of cutting.
 *
 * Still one instanced draw call, no shadows, no depth writes, no textures.
 * ──────────────────────────────────────────────────────────────────────────── */

const MIST_VERT = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vSeed;
  varying float vLocalFloor;

  void main() {
    vUv = uv;
    // Billboard: take the instance's ground anchor, lift softly above the floor,
    // and orient in camera space so it never shows an edge-on sliver.
    vec4 origin = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
    float sx = length( instanceMatrix[0].xyz );
    float sy = length( instanceMatrix[1].xyz );
    vSeed = fract( sx * 0.317 + origin.x * 0.019 + origin.z * 0.023 );
    vLocalFloor = origin.y;

    float lift = 0.28 + vSeed * 0.62;
    vec3 centerWorld = origin.xyz + vec3( 0.0, lift, 0.0 );
    vec3 camRight = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] );
    vec3 camUp = vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] );

    vec4 viewOrigin = viewMatrix * vec4( centerWorld, 1.0 );
    vec3 viewPos = viewOrigin.xyz + vec3( position.x * sx, position.y * sy, 0.0 );
    // Exact world position of this billboard fragment for noise & terrain fade.
    vWorld = centerWorld + camRight * ( position.x * sx ) + camUp * ( position.y * sy );

    vFogDepth = - viewPos.z;
    gl_Position = projectionMatrix * vec4( viewPos, 1.0 );
  }
`

const MIST_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uFloor;
  uniform float uThickness;
  uniform vec3 uMoonDir;
  uniform vec3 uMoonColor;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vSeed;
  varying float vLocalFloor;

  // Cheap 3D value noise. Hash → trilinear blend; two octaves is plenty at
  // this scale and keeps the shader affordable on integrated GPUs.
  float hash13( vec3 p ) {
    p = fract( p * 0.1031 );
    p += dot( p, p.yzx + 33.33 );
    return fract( ( p.x + p.y ) * p.z );
  }

  float noise3( vec3 p ) {
    vec3 i = floor( p );
    vec3 f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    float n000 = hash13( i );
    float n100 = hash13( i + vec3( 1.0, 0.0, 0.0 ) );
    float n010 = hash13( i + vec3( 0.0, 1.0, 0.0 ) );
    float n110 = hash13( i + vec3( 1.0, 1.0, 0.0 ) );
    float n001 = hash13( i + vec3( 0.0, 0.0, 1.0 ) );
    float n101 = hash13( i + vec3( 1.0, 0.0, 1.0 ) );
    float n011 = hash13( i + vec3( 0.0, 1.0, 1.0 ) );
    float n111 = hash13( i + vec3( 1.0, 1.0, 1.0 ) );
    return mix(
      mix( mix( n000, n100, f.x ), mix( n010, n110, f.x ), f.y ),
      mix( mix( n001, n101, f.x ), mix( n011, n111, f.x ), f.y ),
      f.z
    );
  }

  float fbm3( vec3 p ) {
    return noise3( p ) * 0.62 + noise3( p * 2.13 + 19.7 ) * 0.28;
  }

  void main() {
    // Radial falloff erases the quad. Nothing here has a straight edge.
    vec2 d = vUv * 2.0 - 1.0;
    float r = length( d );
    float shape = 1.0 - smoothstep( 0.22, 1.0, r );
    if ( shape <= 0.001 ) discard;

    // Fade smoothly near the local terrain floor so billboards never leave a
    // sharp horizontal clipping seam across flat or gently sloped ground.
    float floorY = mix( vLocalFloor, uFloor, 0.12 );
    float hAbove = vWorld.y - floorY;
    float groundFade = smoothstep( 0.05, 0.72, hAbove );
    if ( groundFade <= 0.001 ) discard;

    // Fade gently when the camera walks right into a mist puff.
    float camDist = length( vWorld - cameraPosition );
    float nearFade = smoothstep( 1.8, 5.4, camDist );

    // Three steps along +Y through the puff. Marching vertically rather than
    // along the view ray costs nothing and reads correctly for a ground layer:
    // looking down into it you see through more of it than looking across it.
    float drift = uTime * 0.038;
    vec3 p = vWorld * 0.072 + vec3( drift, vSeed * 10.0, drift * 0.55 );
    float density = 0.0;
    for ( int i = 0; i < 3; i++ ) {
      float k = float( i ) * 0.3333;
      density += fbm3( p + vec3( 0.0, k * 1.4, 0.0 ) ) * ( 1.0 - k * 0.45 );
    }
    // Compensates for the removed sample, preserving the authored opacity.
    density *= 0.44;

    // Height falloff: softens smoothly into the ground skirt below and thins aloft.
    float alt = clamp( hAbove / max( uThickness, 0.001 ), 0.0, 1.0 );
    float layer = exp( -alt * 1.95 ) * groundFade;

    float a = min( shape * layer * nearFade * smoothstep( 0.17, 0.62, density ) * uOpacity, 0.48 );
    if ( a <= 0.002 ) discard;

    // Forward scattering + soft upper-crest illumination: mist looked at toward
    // the sun or moon catches a luminous silver/golden veil.
    vec3 viewDir = normalize( vWorld - cameraPosition );
    float scatter = pow( max( dot( viewDir, normalize( uMoonDir ) ), 0.0 ), 3.0 );
    float crest = smoothstep( 0.18, 0.85, alt );
    vec3 lit = mix( uColor * 0.92, uColor * 1.08 + uMoonColor * 0.12, crest )
             + uMoonColor * scatter * ( 0.38 + 0.14 * density );

    gl_FragColor = vec4( lit, a );
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

const Mist = memo(function Mist({
  count = 26,
  color = '#9fb0d0',
  opacity = 0.075,
  height = 1.1,
  spread = 130,
  scale = 26,
  speed = 0.5,
  seed = 5150,
  moonDir,
  moonColor,
}: {
  count?: number
  color?: string
  opacity?: number
  /** How high above the ground the layer reaches. */
  height?: number
  spread?: number
  scale?: number
  speed?: number
  seed?: number
  /** Direction of the moon key light, for the fog's silver lining. */
  moonDir?: [number, number, number]
  /** Color the silver lining borrows from the key light. */
  moonColor?: string
}) {
  const { particles: density } = useQualityProfile().profile
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const n = Math.max(0, Math.round(count * density))
  const ref = useRef<THREE.InstancedMesh>(null)
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const lastMatrixUpdate = useRef(Number.NEGATIVE_INFINITY)

  const geometry = useMemo(() => new THREE.PlaneGeometry(1, 1), [])
  useLayoutEffect(() => () => geometry.dispose(), [geometry])

  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        // The billboard is built in the vertex shader, so no `fog_vertex` chunk —
        // but `vFogDepth` still has to be declared and written, or the fragment
        // chunk will not link. Custom ShaderMaterials get nothing for free.
        vertexShader: `varying float vFogDepth;\n${MIST_VERT}`,
        fragmentShader: `#include <fog_pars_fragment>\n${MIST_FRAG}`,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: true,
        uniforms: {
          uColor: { value: new THREE.Color(color) },
          // The raymarched alpha averages well below 1, so the authored opacity
          // is scaled up — but capped hard. Puffs overlap several deep, so a
          // per-billboard alpha near 1 accumulates into a flat opaque band that
          // out-glows the sky and reads as the 2D wall this was built to replace.
          uOpacity: { value: Math.min(0.42, opacity * 2.6) },
          uTime: { value: 0 },
          uFloor: { value: 0 },
          uThickness: { value: Math.max(1.4, height * 2.6) },
          uMoonDir: { value: new THREE.Vector3(0.5, 0.7, 0.4) },
          uMoonColor: { value: new THREE.Color('#9db6e4') },
          // Injected by three when `fog: true`, but declaring them keeps the
          // uniform object honest if the material is ever inspected.
          fogColor: { value: new THREE.Color('#000000') },
          fogNear: { value: 1 },
          fogFar: { value: 100 },
        },
      }),
    [color, opacity, height],
  )
  useLayoutEffect(() => () => mat.dispose(), [mat])

  // The scattering uniforms chase their palette targets imperatively, so a
  // chapter's palette swap never rebuilds the shader.
  useLayoutEffect(() => {
    if (moonDir) {
      ;(mat.uniforms.uMoonDir.value as THREE.Vector3).set(...moonDir).normalize()
    }
    if (moonColor) {
      ;(mat.uniforms.uMoonColor.value as THREE.Color).set(moonColor)
    }
  }, [mat, moonDir, moonColor])

  const banks = useMemo(() => {
    const rand = mulberry32(seed)
    return Array.from({ length: n }, () => ({
      x: (rand() - 0.5) * spread,
      z: (rand() - 0.5) * spread,
      // Billboards are square-ish; the shape comes from the noise, not the quad.
      s: scale * (0.5 + rand() * 0.8),
      sy: 0.5 + rand() * 0.55,
      phase: rand() * Math.PI * 2,
      drift: 0.4 + rand() * 0.9,
    }))
  }, [n, spread, scale, seed])

  useLayoutEffect(() => {
    lastMatrixUpdate.current = Number.NEGATIVE_INFINITY
  }, [banks])

  useFrame((state) => {
    const m = ref.current
    if (!m || n === 0) return
    const t = state.clock.elapsedTime * (reduceMotion ? 0.3 : 1)
    mat.uniforms.uTime.value = t
    // Follow the player so a small pool of puffs covers the whole region.
    const cx = runtime.playerPos.x
    const cz = runtime.playerPos.z
    const ground = runtime.sampleHeight(cx, cz)
    mat.uniforms.uFloor.value = Number.isFinite(ground) ? ground : 0
    // The volume drifts at a glacial pace. Rewriting every instance matrix 60
    // times a second spends CPU and uploads buffers without producing visible
    // motion; 20 Hz remains far above the mist's actual animation frequency.
    if (state.clock.elapsedTime - lastMatrixUpdate.current < 1 / 20) return
    lastMatrixUpdate.current = state.clock.elapsedTime
    const half = spread / 2

    banks.forEach((b, i) => {
      let x = b.x + Math.sin(t * 0.05 * b.drift + b.phase) * 8 + t * speed * b.drift
      let z = b.z + Math.cos(t * 0.04 * b.drift + b.phase) * 6
      // Wrap around the player.
      x = ((((x - cx + half) % spread) + spread) % spread) - half + cx
      z = ((((z - cz + half) % spread) + spread) % spread) - half + cz
      const g = runtime.sampleHeight(x, z)
      dummy.position.set(x, Number.isFinite(g) ? g : 0, z)
      // Rotation is irrelevant — the vertex shader re-orients each quad to the
      // camera — but scale is read out of the matrix, so it must be set.
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(b.s, b.s * b.sy, 1)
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
      renderOrder={6}
    />
  )
})

/* ────────────────────────────────────────────────────────────────────────────
 * Atmospheric light shafts
 *
 * A tiny, snapped pool of camera-facing volume slices follows the current
 * region. Five instances share one geometry/material/draw call. Soft edges,
 * additive blending, depth testing, and fog-colored grading make them read as
 * light caught in damp air rather than transparent polygons.
 * ──────────────────────────────────────────────────────────────────────────── */

const BEAM_WRAP_SPAN = 44
const BEAM_WRAP_HALF = BEAM_WRAP_SPAN * 0.5

const BEAM_VERT = /* glsl */ `
  uniform float uSlant;
  uniform vec3 uKeySunDir;
  uniform vec2 uWrapCenter;
  uniform float uWrapHalf;
  varying vec2 vUv;
  varying float vSeed;
  varying float vViewFade;
  varying vec3 vBeamWorld;

  void main() {
    vUv = uv;
    vec4 origin = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
    float sx = length( instanceMatrix[0].xyz );
    float sy = length( instanceMatrix[1].xyz );
    vSeed = fract( origin.x * 0.071 + origin.z * 0.053 + sx * 0.17 );

    vec3 toCam = cameraPosition - origin.xyz;
    float camDist = length( toCam );
    vec3 toCamDir = toCam / max( camDist, 0.001 );
    // Soft Fresnel-style fade when viewed near-vertically, edge-on, or walked straight through,
    // plus smooth radial fade to zero before reaching the per-beam wrap boundary.
    float distFade = smoothstep( 2.6, 8.2, camDist );
    float angleFade = 1.0 - smoothstep( 0.64, 0.94, abs( toCamDir.y ) );
    float horizonFresnel = smoothstep( 0.04, 0.34, length( toCamDir.xz ) );
    float wrapDist = length( origin.xz - uWrapCenter );
    float wrapFade = 1.0 - smoothstep( uWrapHalf * 0.55, uWrapHalf * 0.95, wrapDist );
    vViewFade = distFade * angleFade * horizonFresnel * wrapFade;

    // Combine palette lean with view-projected key-sun slant so beams track the sun.
    vec3 sunDirN = dot( uKeySunDir, uKeySunDir ) > 1e-6 ? normalize( uKeySunDir ) : vec3( 0.0, 1.0, 0.0 );
    vec3 sunView = mat3( viewMatrix ) * sunDirN;
    float keySlant = clamp( sunView.x / max( abs( sunView.y ) + 0.42, 0.55 ), -0.78, 0.78 );
    float beamLean = clamp( mix( uSlant, keySlant, 0.78 ), -0.85, 0.85 );

    float dx = position.x * sx + ( position.y + 0.5 ) * sy * beamLean;
    float dy = position.y * sy;
    vec4 viewOrigin = viewMatrix * origin;
    vec3 viewPos = viewOrigin.xyz + vec3( dx, dy, 0.0 );
    vec3 camRight = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] );
    vec3 camUp = vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] );
    vBeamWorld = origin.xyz + camRight * dx + camUp * dy;
    gl_Position = projectionMatrix * vec4( viewPos, 1.0 );
  }
`


const BEAM_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uKeySunColor;
  uniform float uOpacity;
  uniform float uTime;
  varying vec2 vUv;
  varying float vSeed;
  varying float vViewFade;
  varying vec3 vBeamWorld;

  float beamHash21( vec2 p ) {
    p = fract( p * vec2( 127.1, 311.7 ) );
    p += dot( p, p + 34.23 );
    return fract( p.x * p.y );
  }

  float beamNoise2( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix(
      mix( beamHash21( i ), beamHash21( i + vec2( 1.0, 0.0 ) ), f.x ),
      mix( beamHash21( i + vec2( 0.0, 1.0 ) ), beamHash21( i + vec2( 1.0, 1.0 ) ), f.x ),
      f.y
    );
  }

  float beamFbm( vec2 p ) {
    return beamNoise2( p ) * 0.64 + beamNoise2( p * 2.15 + vec2( 11.3, -7.7 ) ) * 0.36;
  }

  void main() {
    float x = abs( vUv.x - 0.5 ) * 2.0;
    // Soft cylindrical Fresnel edge taper so beams never show flat polygon sides.
    float side = pow( max( 1.0 - smoothstep( 0.0, 1.0, x ), 1e-4 ), 2.25 );
    float coreProfile = 1.0 - smoothstep( 0.0, 0.52, x );

    // Volumetric 2D noise dust striations & sunlit canopy filaments along the shaft.
    vec2 striationUv = vec2( vUv.x * 5.2 + vSeed * 19.0 + uTime * 0.028, vUv.y * 1.15 - uTime * 0.06 );
    float striation = 0.62 + 0.58 * beamFbm( striationUv );
    float filament = 0.8 + 0.2 * sin( ( vUv.x * 11.0 + vSeed * 23.0 ) + uTime * 0.16 );
    float core = ( 1.0 + 0.48 * coreProfile ) * striation * filament;

    // Gentle bottom fade avoids hard terrain cuts; long upper taper dissolves
    // smoothly before the skyline.
    float ends = smoothstep( 0.0, 0.22, vUv.y ) * ( 1.0 - smoothstep( 0.16, 0.88, vUv.y ) );

    // Drifting sunlit mist & airborne dust motes inside the shaft.
    vec2 dustUv = vec2( vUv.x * 11.5 - uTime * 0.09 + vSeed * 29.0, vUv.y * 6.5 - uTime * 0.24 + vBeamWorld.x * 0.08 );
    float dustNoise = beamFbm( dustUv );
    float dustMotes = 0.78 + 0.36 * smoothstep( 0.34, 0.82, dustNoise );

    float alpha = side * core * ends * dustMotes * vViewFade * uOpacity;
    if ( alpha <= 0.002 ) discard;
    vec3 beamBase = mix( uColor, uKeySunColor, 0.35 );
    vec3 col = mix( beamBase, vec3( 1.0, 0.96, 0.88 ), coreProfile * 0.26 );
    gl_FragColor = vec4( col, alpha );
  }
`

const AtmosphericBeams = memo(function AtmosphericBeams({
  color,
  opacity = 0.06,
  count = 5,
  seed = 90210,
  slant = 0,
}: {
  color: string
  opacity?: number
  count?: number
  seed?: number
  /** Screen-space lean inherited from the moon direction. */
  slant?: number
}) {
  const { particles: density } = useQualityProfile().profile
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const n = Math.max(0, Math.round(count * density))
  const ref = useRef<THREE.InstancedMesh>(null)
  const lastWrapCells = useRef<{ kx: number; kz: number }[]>([])
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const geometry = useMemo(() => new THREE.PlaneGeometry(1, 1), [])
  useLayoutEffect(() => () => geometry.dispose(), [geometry])
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: BEAM_VERT,
        fragmentShader: BEAM_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color('#ffffff') },
          uKeySunDir: fogUniforms.uKeySunDir,
          uKeySunColor: fogUniforms.uKeySunColor,
          uOpacity: { value: 0 },
          uTime: { value: 0 },
          uSlant: { value: 0 },
          uWrapCenter: { value: new THREE.Vector2(0, 0) },
          uWrapHalf: { value: BEAM_WRAP_HALF },
        },
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  )
  useLayoutEffect(() => () => material.dispose(), [material])
  useLayoutEffect(() => {
    material.uniforms.uColor.value.set(color)
    material.uniforms.uOpacity.value = opacity
    material.uniforms.uSlant.value = slant
  }, [material, color, opacity, slant])
  const placements = useMemo(() => {
    const rand = mulberry32(seed)
    return Array.from({ length: n }, () => ({
      x: (rand() - 0.5) * BEAM_WRAP_SPAN,
      z: (rand() - 0.5) * BEAM_WRAP_SPAN,
      width: 2.2 + rand() * 3.8,
      // Shorter than they were (11–22): a beam taller than the treeline has
      // nothing left to be caught in.
      height: 7 + rand() * 6,
    }))
  }, [n, seed])
  useLayoutEffect(() => {
    lastWrapCells.current = []
  }, [placements])

  useFrame((state) => {
    material.uniforms.uTime.value = reduceMotion ? 0 : state.clock.elapsedTime
    const mesh = ref.current
    if (!mesh || n === 0) return
    const cx = runtime.playerPos.x
    const cz = runtime.playerPos.z
    ;(material.uniforms.uWrapCenter.value as THREE.Vector2).set(cx, cz)

    let dirty = lastWrapCells.current.length !== placements.length
    placements.forEach((beam, i) => {
      const kx = Math.floor((cx - beam.x + BEAM_WRAP_HALF) / BEAM_WRAP_SPAN)
      const kz = Math.floor((cz - beam.z + BEAM_WRAP_HALF) / BEAM_WRAP_SPAN)
      const prev = lastWrapCells.current[i]
      if (!prev || prev.kx !== kx || prev.kz !== kz) {
        lastWrapCells.current[i] = { kx, kz }
        const x = beam.x + kx * BEAM_WRAP_SPAN
        const z = beam.z + kz * BEAM_WRAP_SPAN
        const sampled = runtime.sampleHeight(x, z)
        const ground = Number.isFinite(sampled) ? sampled : 0
        dummy.position.set(x, ground + beam.height * 0.5, z)
        dummy.rotation.set(0, 0, 0)
        dummy.scale.set(beam.width, beam.height, 1)
        dummy.updateMatrix()
        mesh.setMatrixAt(i, dummy.matrix)
        dirty = true
      }
    })
    if (dirty) {
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  })

  if (n === 0 || opacity <= 0) return null
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, n]}
      geometry={geometry}
      material={material}
      frustumCulled={false}
      renderOrder={7}
    />
  )
})

export { SkyDome, Lighting, Clouds, Mist, AtmosphericBeams }
