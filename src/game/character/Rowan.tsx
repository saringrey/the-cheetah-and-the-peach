import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { useFrame } from '@react-three/fiber'
import { strideLength, type Figure, type Gait } from '../../hollow/girl'
import { PERSON } from '../../content/characters'
import { runtime } from '../../store/runtime'
import { fogUniforms, storybook } from '../../utils/assets'
import { clamp, clamp01, damp, lerp } from '../../utils/math'
import { strideRate, type PoseState } from './Girl'

export interface RowanProps {
  /** Horizontal speed in m/s — drives the walk/run blend automatically. */
  speedRef: React.MutableRefObject<number>
  /** Explicit pose override. 'idle' lets speed decide. */
  poseRef: React.MutableRefObject<PoseState>
  castShadow?: boolean
}

export const NIGHTLOOP_LOGO_URL = '/textures/nightloop-logo.png'

/** Slightly taller than Girl (0.93) with broader, grounded skater proportions. */
const ROWAN_SCALE = 0.98
const GIRL_SCALE = 0.93

// Proportions in Rowan's local unscaled space (metres; front is -Z, back is +Z).
const THIGH = 0.395
const SHIN = 0.365
const SOLE = 0.056
const HIP = 0.064
const LEG = THIGH + SHIN
const STAND = SOLE + LEG - 0.004
const HEEL = 0.046
const BALL = 0.098
const UPPER = 0.224
const FORE = Math.hypot(0.215, 0.02)
const PALM_TILT = Math.atan2(0.02, 0.215)

// Material surface kinds packed into `aRowanKind` vertex attribute.
const KIND_FLEECE = 0
const KIND_RIB = 1
const KIND_DENIM = 2
const KIND_SHOE = 3
const KIND_HAIR = 4
const KIND_SKIN = 5
const KIND_METAL = 6

// Palette — understated rain-drenched skater silhouette.
const COL_HOODIE = '#15161a'
const COL_HOODIE_DARK = '#101115'
const COL_HOODIE_SHADOW = '#0c0d10'
const COL_DRAWSTRING = '#202229'
const COL_AGLET = '#50555f'
const COL_JEANS = '#18191e'
const COL_JEANS_CUFF = '#14151a'
const COL_SOCK = '#22242c'
const COL_SHOE_UPPER = '#141518'
const COL_SHOE_FOXING = '#6d7178'
const COL_SHOE_TRIM = '#26282e'
const COL_SHOE_OUTSOLE = '#101114'
const COL_SHOE_LACE = '#60646c'
const COL_HAIR_MAIN = '#221814'
const COL_HAIR_DARK = '#150f0d'
const COL_HAIR_LIGHT = '#2f231d'
const COL_BEARD_DARK = '#16100d'
const COL_BEARD_MAIN = '#211713'
const COL_SKIN = PERSON.skin

// Torso cross-sections: [y, halfWidthX, halfDepthZ, zOffset, foldAmplitude].
// Shared by both the hoodie loft and the curved Nightloop back graphic so the
// graphic hugs the exact cloth folds with zero gap or clipping.
const HOODIE_ROWS: readonly [number, number, number, number, number][] = [
  [-0.062, 0.114, 0.086, 0.002, 0.005],
  [-0.05, 0.12, 0.091, 0.002, 0.007],
  [-0.024, 0.123, 0.094, 0.002, 0.009],
  [0.015, 0.135, 0.104, 0.003, 0.014],
  [0.085, 0.136, 0.102, 0.004, 0.013],
  [0.165, 0.139, 0.101, 0.005, 0.011],
  [0.245, 0.145, 0.101, 0.005, 0.01],
  [0.325, 0.152, 0.098, 0.004, 0.01],
  [0.392, 0.157, 0.09, 0.002, 0.011],
  [0.432, 0.125, 0.076, 0, 0.008],
  [0.456, 0.066, 0.062, -0.002, 0.004],
]

const X_AXIS = new THREE.Vector3(1, 0, 0)
const Z_AXIS = new THREE.Vector3(0, 0, 1)

function evalHoodieSurface(y: number, angle: number, out: THREE.Vector3): THREE.Vector3 {
  let lo = HOODIE_ROWS[0]
  let hi = HOODIE_ROWS[HOODIE_ROWS.length - 1]
  if (y <= lo[0]) {
    hi = lo
  } else if (y >= hi[0]) {
    lo = hi
  } else {
    for (let i = 0; i < HOODIE_ROWS.length - 1; i++) {
      if (y >= HOODIE_ROWS[i][0] && y <= HOODIE_ROWS[i + 1][0]) {
        lo = HOODIE_ROWS[i]
        hi = HOODIE_ROWS[i + 1]
        break
      }
    }
  }
  const span = hi[0] - lo[0]
  const t = span > 1e-6 ? clamp01((y - lo[0]) / span) : 0
  const w = lerp(lo[1], hi[1], t)
  const d = lerp(lo[2], hi[2], t)
  const zOff = lerp(lo[3], hi[3], t)
  const fold = lerp(lo[4], hi[4], t)
  const ripple =
    1 +
    fold *
      (Math.sin(7 * angle + y * 2.5) +
        0.42 * Math.sin(13 * angle + y * 5.2) +
        0.38 * Math.cos(5 * angle - y * 4.8))
  return out.set(w * ripple * Math.sin(angle), y, zOff + d * ripple * Math.cos(angle))
}

interface JointGroup extends THREE.Group {
  userData: {
    parts?: THREE.BufferGeometry[]
  }
}

function joint(parent: THREE.Object3D | null, name: string, x = 0, y = 0, z = 0): JointGroup {
  const group = new THREE.Group() as JointGroup
  group.name = name
  group.position.set(x, y, z)
  group.userData.parts = []
  if (parent) parent.add(group)
  return group
}

function addPart(
  group: JointGroup,
  geometry: THREE.BufferGeometry,
  color: THREE.ColorRepresentation,
  kind: number,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
) {
  if (rx) geometry.rotateX(rx)
  if (ry) geometry.rotateY(ry)
  if (rz) geometry.rotateZ(rz)
  if (x || y || z) geometry.translate(x, y, z)

  const g = geometry.index ? geometry.toNonIndexed() : geometry
  if (g !== geometry) geometry.dispose()

  const count = g.attributes.position.count
  const c = new THREE.Color(color)
  const colors = new Float32Array(count * 3)
  const kinds = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
    kinds[i] = kind
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  g.setAttribute('aRowanKind', new THREE.BufferAttribute(kinds, 1))
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2))
  }
  group.userData.parts?.push(g)
}

function oval(
  group: JointGroup,
  color: THREE.ColorRepresentation,
  kind: number,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  rx = 0,
  ry = 0,
  rz = 0,
) {
  const seg = w > 0.05 ? 24 : 12
  addPart(
    group,
    new THREE.SphereGeometry(1, seg, Math.max(8, Math.floor(seg * 0.7))).scale(w, h, d),
    color,
    kind,
    x,
    y,
    z,
    rx,
    ry,
    rz,
  )
}

function rbox(
  group: JointGroup,
  color: THREE.ColorRepresentation,
  kind: number,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  radius: number,
  rx = 0,
  ry = 0,
  rz = 0,
) {
  addPart(group, new RoundedBoxGeometry(w, h, d, 2, radius), color, kind, x, y, z, rx, ry, rz)
}

function cord(
  group: JointGroup,
  color: THREE.ColorRepresentation,
  kind: number,
  points: readonly [number, number, number][],
  radius: number,
  segments = 14,
  taper = 0,
) {
  const curve = new THREE.CatmullRomCurve3(points.map(([px, py, pz]) => new THREE.Vector3(px, py, pz)))
  const g = new THREE.TubeGeometry(curve, segments, radius, 7, false)
  if (taper > 0) {
    const pos = g.attributes.position
    const tmp = new THREE.Vector3()
    for (let i = 0; i <= segments; i++) {
      const t = i / segments
      const center = curve.getPointAt(t)
      const shrink = taper * t * t
      for (let j = 0; j <= 7; j++) {
        const idx = i * 8 + j
        tmp.fromBufferAttribute(pos, idx).lerp(center, shrink)
        pos.setXYZ(idx, tmp.x, tmp.y, tmp.z)
      }
    }
    g.computeVertexNormals()
  }
  addPart(group, g, color, kind)
}

function loft(
  group: JointGroup,
  color: THREE.ColorRepresentation,
  kind: number,
  rows: readonly (readonly [number, number, number, number?, number?])[],
  fold = 0,
  sides = 36,
) {
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  for (let j = 0; j < rows.length; j++) {
    const [y, w, d, zOff = 0, f = 1] = rows[j]
    for (let i = 0; i < sides; i++) {
      const a = (i * 2 * Math.PI) / sides
      const k =
        1 +
        fold *
          f *
          (Math.sin(7 * a + y * 2.5) +
            0.42 * Math.sin(13 * a + y * 5.2) +
            0.38 * Math.cos(5 * a - y * 4.8))
      pos.push(w * k * Math.sin(a), y, zOff + d * k * Math.cos(a))
      uv.push(i / sides, j / Math.max(1, rows.length - 1))
      const u = sides * j + i
      const b = sides * j + ((i + 1) % sides)
      if (j > 0) idx.push(u - sides, b - sides, b, b, u, u - sides)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  addPart(group, g, color, kind)
}

/**
 * Curved back-of-hoodie mesh matching `HOODIE_ROWS` so the Nightloop logo wraps
 * directly over the natural cloth curvature without flat-quad overhang or clipping.
 */
function buildNightloopBackGeometry(): THREE.BufferGeometry {
  const segX = 28
  const segY = 26
  const minA = -0.88
  const maxA = 0.88
  const minY = 0.035
  const maxY = 0.34
  const lift = 0.0034

  const pos: number[] = []
  const norm: number[] = []
  const uv: number[] = []
  const idx: number[] = []

  const p = new THREE.Vector3()
  const pA = new THREE.Vector3()
  const pY = new THREE.Vector3()
  const tA = new THREE.Vector3()
  const tY = new THREE.Vector3()
  const n = new THREE.Vector3()

  for (let j = 0; j <= segY; j++) {
    const v = j / segY
    const y = lerp(minY, maxY, v)
    for (let i = 0; i <= segX; i++) {
      const u = i / segX
      const a = lerp(minA, maxA, u)
      evalHoodieSurface(y, a, p)
      evalHoodieSurface(y, a + 0.015, pA)
      evalHoodieSurface(y + 0.006, a, pY)
      tA.subVectors(pA, p)
      tY.subVectors(pY, p)
      // tA points +X, tY points +Y -> tA x tY points +Z (out from Rowan's back).
      n.crossVectors(tA, tY).normalize()
      p.addScaledVector(n, lift)
      pos.push(p.x, p.y, p.z)
      norm.push(n.x, n.y, n.z)
      uv.push(u, v)
    }
  }

  const stride = segX + 1
  for (let j = 0; j < segY; j++) {
    for (let i = 0; i < segX; i++) {
      const v00 = j * stride + i
      const v10 = v00 + 1
      const v01 = (j + 1) * stride + i
      const v11 = v01 + 1
      idx.push(v00, v10, v11, v00, v11, v01)
    }
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  return g
}

interface RowanShaderUniforms {
  uTime: { value: number }
  uDecay: { value: number }
  uWind: { value: number }
}

/**
 * Wet-rain matte fleece, denim, vulcanized skate shoe, hair & skin material
 * built on the shared `storybook` lighting + height-fog surface.
 */
function createRowanClothMaterial(uniforms: RowanShaderUniforms): THREE.MeshStandardMaterial {
  const baseMat = storybook({
    color: '#ffffff',
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.82,
    rim: 0.08,
    rimColor: '#a8c3dd',
    gradient: 0.14,
  })
  const baseCompile = baseMat.onBeforeCompile
  const mat = baseMat.clone()
  mat.onBeforeCompile = (shader, renderer) => {
    baseCompile(shader, renderer)
    shader.uniforms.uRowanTime = uniforms.uTime
    shader.uniforms.uRowanDecay = uniforms.uDecay
    shader.uniforms.uRowanWind = uniforms.uWind

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uRowanTime;
         uniform float uRowanWind;
         attribute float aRowanKind;
         varying float vRowanKind;
         varying vec3 vRowanLocal;
         varying vec2 vRowanUv;
         varying vec3 vRowanWorldN;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         if ( aRowanKind > 3.5 && aRowanKind < 4.5 ) {
           float hairHang = smoothstep( -0.02, 0.03, position.z ) * smoothstep( 0.175, -0.03, position.y );
           float topTousle = smoothstep( 0.135, 0.225, position.y );
           float hairSwayMask = clamp( hairHang + topTousle * 0.65, 0.0, 1.0 );
           float waveA = sin( uRowanTime * 3.1 + position.x * 28.0 + position.y * 19.0 + position.z * 16.0 );
           float waveB = cos( uRowanTime * 4.7 + position.z * 23.0 - position.y * 14.0 );
           float swayAmp = ( 0.0024 + 0.0078 * uRowanWind ) * hairSwayMask;
           transformed.x += waveA * swayAmp;
           transformed.z += ( waveB * 0.65 + 0.45 * uRowanWind ) * swayAmp;
           transformed.y += abs( waveA ) * swayAmp * 0.25;
         }
         vRowanKind = aRowanKind;
         vRowanLocal = transformed;
         vRowanUv = uv;
         vRowanWorldN = normalize( mat3( modelMatrix ) * normal );`,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uRowanTime;
         uniform float uRowanDecay;
         uniform float uRowanWind;
         varying float vRowanKind;
         varying vec3 vRowanLocal;
         varying vec2 vRowanUv;
         varying vec3 vRowanWorldN;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         {
           float fuzz = fract( 52.982 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
           diffuseColor.rgb *= 0.965 + 0.07 * fuzz;
           if ( vRowanKind < 0.5 ) {
             // Matte wet-rain cotton fleece micro-grain
             float fleece = sin( vRowanLocal.y * 860.0 ) * cos( ( vRowanLocal.x + vRowanLocal.z ) * 740.0 );
             float dampPatch = 0.5 + 0.5 * sin( vRowanLocal.x * 24.0 + vRowanLocal.y * 19.0 );
             diffuseColor.rgb *= ( 0.98 + 0.032 * fleece ) * mix( 1.0, 0.88, dampPatch * ( 0.35 + 0.35 * uRowanDecay ) );
           } else if ( vRowanKind < 1.5 ) {
             // Ribbed hoodie hem & wrist cuffs
             float rib = sin( ( vRowanLocal.x * 320.0 + vRowanLocal.z * 320.0 ) );
             diffuseColor.rgb *= 0.94 + 0.09 * rib;
           } else if ( vRowanKind < 2.5 ) {
             // Black straight-leg denim diagonal twill
             float twill = sin( vRowanLocal.y * 540.0 + ( vRowanLocal.x + vRowanLocal.z ) * 440.0 );
             diffuseColor.rgb *= 0.97 + 0.045 * twill;
           } else if ( vRowanKind < 3.5 ) {
             // Low-top suede/canvas & foxing grain
             diffuseColor.rgb *= 0.96 + 0.06 * ( fuzz - 0.5 );
           } else if ( vRowanKind < 4.5 ) {
             // Wet tousled dark hair strands
             float strand = sin( 760.0 * vRowanUv.y + 10.0 * sin( vRowanUv.x * 6.0 ) );
             diffuseColor.rgb *= 0.93 + 0.14 * strand;
           } else if ( vRowanKind < 5.5 ) {
             // Subtle cold-air warmth on cheeks/ears
             float blush = length( ( vec2( abs( vRowanLocal.x ), vRowanLocal.y ) - vec2( 0.042, 0.065 ) ) * vec2( 44.0, 56.0 ) );
             diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.86, 0.42, 0.36 ), 0.16 * exp( -blush * blush ) * step( 0.04, -vRowanLocal.z ) );
           }
         }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         {
           vec3 rowanWorldN = normalize( vRowanWorldN );
           float rainCatch = smoothstep( 0.18, 0.88, rowanWorldN.y );
           if ( vRowanKind < 0.5 ) {
             // Wet-rain cotton fleece: matte in folds, damp sheen over shoulders & hood
             roughnessFactor = mix( 0.86, 0.52, rainCatch * ( 0.55 + 0.3 * uRowanDecay ) );
           } else if ( vRowanKind < 1.5 ) {
             roughnessFactor = 0.88;
           } else if ( vRowanKind < 2.5 ) {
             roughnessFactor = mix( 0.82, 0.62, rainCatch * 0.5 );
           } else if ( vRowanKind < 3.5 ) {
             // Foxing rubber & wet suede glints
             roughnessFactor = mix( 0.68, 0.38, rainCatch * 0.65 );
           } else if ( vRowanKind < 4.5 ) {
             roughnessFactor = 0.44;
           } else if ( vRowanKind < 5.5 ) {
             roughnessFactor = 0.72;
           } else {
             roughnessFactor = 0.24;
           }
         }`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
         {
           vec3 wetWorldN = normalize( vRowanWorldN );
           float rainRimTop = smoothstep( 0.22, 0.9, wetWorldN.y );
           float edge = pow( 1.0 - abs( dot( normalize( normal ), normalize( vViewPosition ) ) ), 2.2 );
           float rimLift = vRowanKind < 0.5 ? 0.058 : ( vRowanKind < 3.5 ? 0.044 : ( vRowanKind < 4.5 ? 0.052 : 0.028 ) );
           float stormGlint = vRowanKind < 3.5 ? rainRimTop * ( 0.04 + 0.05 * uRowanWind ) : 0.0;
           totalEmissiveRadiance += diffuseColor.rgb * 0.22 + vec3( 0.52, 0.68, 0.86 ) * ( edge * rimLift + stormGlint );
         }`,
      )
  }
  mat.customProgramCacheKey = () => 'hollow-rowan-hoodie-v1'
  return mat
}

/**
 * Live animated GLSL Digital Decay shader for the Nightloop back-of-hoodie print.
 * Seamlessly luma-blends the white geometric Nightloop diamond-and-star logo
 * onto the matte black hoodie with zero square edge, reacting live to `runtime.stormDecay`.
 */
function createNightloopDigitalDecayMaterial(
  texture: THREE.Texture,
  uniforms: RowanShaderUniforms,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uMap: { value: texture },
      uTime: uniforms.uTime,
      uDecay: uniforms.uDecay,
      uWind: uniforms.uWind,
      uFogFloor: fogUniforms.uFogFloor,
      uFogLayer: fogUniforms.uFogLayer,
      uFogGround: fogUniforms.uFogGround,
    },
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4( position, 1.0 );
        vWorldPos = worldPos.xyz;
        vNormalW = normalize( mat3( modelMatrix ) * normal );
        vViewDir = normalize( cameraPosition - worldPos.xyz );
        vec4 mvPosition = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform sampler2D uMap;
      uniform float uTime;
      uniform float uDecay;
      uniform float uWind;
      uniform float uFogFloor;
      uniform float uFogLayer;
      uniform float uFogGround;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      float hash11( float p ) {
        p = fract( p * 0.1031 );
        p *= p + 33.33;
        p *= p + p;
        return fract( p );
      }

      float hash21( vec2 p ) {
        vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
        p3 += dot( p3, p3.yzx + 33.33 );
        return fract( ( p3.x + p3.y ) * p3.z );
      }

      // Map patch UV (0..1) into the 1024x1024 Nightloop logo preserving exact 1:1
      // aspect ratio while leaving margin for horizontal glitch tears and flaking pixels.
      vec2 toLogoUv( vec2 uv ) {
        return vec2( ( uv.x - 0.5 ) * 0.48 + 0.5, ( uv.y - 0.55 ) * 0.575 + 0.5 );
      }

      float sampleLogoMask( vec2 uv ) {
        vec2 luv = toLogoUv( uv );
        if ( luv.x < 0.02 || luv.x > 0.98 || luv.y < 0.02 || luv.y > 0.98 ) return 0.0;
        vec3 tex = texture2D( uMap, luv ).rgb;
        float luma = dot( tex, vec3( 0.299, 0.587, 0.114 ) );
        return smoothstep( 0.24, 0.64, luma );
      }

      void main() {
        float d = clamp( uDecay, 0.0, 1.0 );
        // Soft edge feather so glitch displacements never clip against a visible quad box.
        float edgeFade = smoothstep( 0.0, 0.07, vUv.x )
          * smoothstep( 1.0, 0.93, vUv.x )
          * smoothstep( 0.0, 0.05, vUv.y )
          * smoothstep( 1.0, 0.95, vUv.y );

        // Sporadic cold glitch pulse — gentle even at 0.0 decay, sharper as decay rises.
        float waveA = sin( uTime * 1.85 + sin( uTime * 3.7 ) * 0.9 ) * 0.5 + 0.5;
        float waveB = sin( uTime * 5.2 + 1.4 ) * 0.5 + 0.5;
        float burst = smoothstep( 0.78 - 0.30 * d, 0.97, waveA * 0.72 + waveB * 0.28 );

        // Horizontal scanline glitch tears (fine bands + wider fracture slabs).
        float tStep = floor( uTime * ( 5.5 + 4.5 * d ) );
        float fineBand = floor( vUv.y * 44.0 );
        float slabBand = floor( vUv.y * 13.0 );
        float fineRand = hash21( vec2( fineBand, tStep ) );
        float slabRand = hash21( vec2( slabBand, floor( uTime * 2.6 ) ) );

        float fineTearGate = step( 0.89 - 0.25 * d - 0.14 * burst, fineRand );
        float slabTearGate = step( 0.94 - 0.18 * d - 0.10 * burst, slabRand );
        float tearShift = fineTearGate * ( hash11( fineBand + tStep * 0.37 ) - 0.5 ) * ( 0.022 + 0.068 * d + 0.045 * burst )
          + slabTearGate * ( hash11( slabBand * 3.1 + floor( uTime * 2.6 ) ) - 0.5 ) * ( 0.018 + 0.048 * d );

        vec2 glitchUv = vec2( vUv.x + tearShift, vUv.y );

        // Pixel-block quantization grid for digital-decay edge breakup & bottom erosion.
        vec2 coarseGrid = vec2( 28.0, 32.0 );
        vec2 fineGrid = vec2( 56.0, 64.0 );
        vec2 coarseCell = floor( glitchUv * coarseGrid );
        vec2 fineCell = floor( glitchUv * fineGrid );
        float driftStep = floor( uTime * 1.35 );
        float nCoarse = hash21( coarseCell + vec2( 17.3, driftStep * 0.09 ) );
        float nFine = hash21( fineCell + vec2( 41.7, driftStep * 0.13 ) );

        // Subtle pixelation along the decaying lower frontier, rising with stormDecay.
        float decayFrontier = 1.0 - smoothstep( 0.14, 0.44 + 0.38 * d, vUv.y );
        vec2 blockUv = mix( glitchUv, ( fineCell + 0.5 ) / fineGrid, smoothstep( 0.18, 0.78, decayFrontier + 0.32 * d ) );

        // Cold RGB / cyan-slate chromatic fray along glitch bands & decay edges.
        float tearMag = min( 1.0, fineTearGate + slabTearGate );
        float chroma = ( 0.0045 + 0.0135 * d + 0.014 * burst ) * ( 0.6 + 0.9 * tearMag );
        float maskR = sampleLogoMask( blockUv + vec2( chroma, 0.0 ) );
        float maskG = sampleLogoMask( blockUv );
        float maskB = sampleLogoMask( blockUv - vec2( chroma, 0.0 ) );

        // Progressive bottom-up pixel-block erosion + sparse internal micro-dropouts.
        // Always retains core readability of the Nightloop mark even at decay = 1.0.
        float bottomErode = smoothstep( 0.0, 1.0, decayFrontier * ( 0.52 + 0.72 * d ) );
        float cellKill = step( 1.0 - bottomErode * 0.78, nCoarse * 0.65 + nFine * 0.35 );
        float innerDropout = step( 0.985 - 0.16 * d - 0.05 * burst, hash21( fineCell + vec2( floor( uTime * 3.0 ) * 0.17, 9.1 ) ) );
        float survive = ( 1.0 - cellKill * 0.92 ) * ( 1.0 - innerDropout * 0.78 );

        maskR *= survive;
        maskG *= survive;
        maskB *= survive;

        // Detached flaking pixels drifting downward off the bottom tip of the hexagon.
        float flakeTick = floor( uTime * ( 2.2 + 1.8 * d ) );
        float flakeSeed = hash21( fineCell + vec2( 73.1, flakeTick * 0.21 ) );
        float flakeDrop = 0.025 + 0.085 * hash21( fineCell + vec2( 12.7, 5.4 ) ) * ( 0.55 + 0.75 * d );
        float flakeDriftX = ( hash21( fineCell + vec2( 29.4, flakeTick * 0.05 ) ) - 0.5 ) * ( 0.02 + 0.035 * uWind );
        float srcBelow = sampleLogoMask( ( fineCell + 0.5 ) / fineGrid + vec2( flakeDriftX, flakeDrop ) );
        float flakeRegion = ( 1.0 - smoothstep( 0.10, 0.42 + 0.24 * d, vUv.y ) ) * ( 1.0 - maskG );
        float flakeKeep = step( 0.78 - 0.28 * d, flakeSeed );
        float flakeAlpha = srcBelow * flakeRegion * flakeKeep * ( 0.58 + 0.35 * hash11( flakeSeed * 19.0 + uTime * 1.7 ) );

        // Gentle scanline modulation & organic screenprint ink flicker.
        float scanline = 0.91 + 0.09 * sin( vUv.y * 210.0 + uTime * 2.4 );
        float flicker = 1.0 - ( 0.05 + 0.14 * d ) * burst * hash11( floor( uTime * 15.0 ) );
        float clothWeave = 0.94 + 0.06 * sin( vUv.y * 280.0 ) * cos( vUv.x * 240.0 );

        // Weathered matte plastisol screenprint ink — subtle, rain-dampened, never glowy.
        vec3 baseWhite = vec3( 0.30, 0.32, 0.36 );
        vec3 cyanFray = vec3( 0.18, 0.29, 0.36 );
        vec3 slateFray = vec3( 0.20, 0.22, 0.30 );
        vec3 flakeTint = mix( vec3( 0.24, 0.30, 0.35 ), vec3( 0.18, 0.28, 0.35 ), d );

        float coreAlpha = maskG;
        float blueFringe = max( 0.0, maskB - maskG );
        float redFringe = max( 0.0, maskR - maskG );
        float totalAlpha = clamp( max( coreAlpha, max( max( blueFringe, redFringe ) * 0.9, flakeAlpha ) ), 0.0, 1.0 );
        totalAlpha *= edgeFade * flicker;

        if ( totalAlpha < 0.025 ) discard;

        float weightSum = max( coreAlpha + blueFringe + redFringe + flakeAlpha, 0.001 );
        vec3 inkColor = (
          baseWhite * coreAlpha
          + cyanFray * blueFringe * ( 1.02 + 0.18 * d )
          + slateFray * redFringe * ( 0.95 + 0.15 * d )
          + flakeTint * flakeAlpha
        ) / weightSum;

        // Wet screenprint sheen & moonlight rim integration without self-emission bloom.
        float ndotv = clamp( dot( normalize( vNormalW ), normalize( vViewDir ) ), 0.0, 1.0 );
        float wetRim = pow( 1.0 - ndotv, 2.6 ) * 0.045;
        vec3 finalRgb = inkColor * scanline * clothWeave * ( 0.76 + 0.24 * ndotv ) + vec3( 0.38, 0.50, 0.62 ) * wetRim;

        #ifdef USE_FOG
          #ifdef FOG_EXP2
            float sbFog = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
          #else
            float sbFog = smoothstep( fogNear, fogFar, vFogDepth );
          #endif
          float sbAlt = clamp( ( vWorldPos.y - uFogFloor ) / max( uFogLayer, 0.001 ), 0.0, 1.0 );
          float sbLayer = exp( -sbAlt * 2.6 );
          sbFog = clamp(
            sbFog * mix( 1.0 - uFogGround * 0.5, 1.0, sbLayer )
              + ( 1.0 - sbFog ) * sbFog * sbLayer * uFogGround * 2.0,
            0.0, 1.0
          );
          finalRgb = mix( finalRgb, fogColor, sbFog );
        #endif

        gl_FragColor = vec4( finalRgb, totalAlpha );
      }
    `,
  })
}

function buildHoodieTorso(torso: JointGroup) {
  // Main relaxed slightly boxy pullover hoodie torso.
  loft(torso, COL_HOODIE, KIND_FLEECE, HOODIE_ROWS, 1, 44)

  // Ribbed hem waistband cuff hugging gently at the hipbone.
  loft(
    torso,
    COL_HOODIE_DARK,
    KIND_RIB,
    [
      [-0.064, 0.116, 0.088, 0.002, 0.4],
      [-0.048, 0.122, 0.093, 0.002, 0.5],
      [-0.023, 0.125, 0.095, 0.002, 0.4],
    ],
    0.006,
    36,
  )

  // Subtle drop-shoulder top seam ridges.
  for (const s of [-1, 1]) {
    cord(
      torso,
      COL_HOODIE_DARK,
      KIND_FLEECE,
      [
        [s * 0.068, 0.452, -0.002],
        [s * 0.118, 0.432, 0.002],
        [s * 0.156, 0.396, 0.005],
      ],
      0.0045,
      10,
    )
  }

  // Front kangaroo pocket (-Z) with recessed angled side hand openings.
  rbox(torso, COL_HOODIE, KIND_FLEECE, 0, 0.06, -0.104, 0.175, 0.125, 0.022, 0.01)
  rbox(torso, COL_HOODIE_DARK, KIND_FLEECE, 0, 0.118, -0.108, 0.155, 0.012, 0.014, 0.004)
  for (const s of [-1, 1]) {
    // Pocket side entry shadow crease + stitched edge lip.
    cord(
      torso,
      COL_HOODIE_SHADOW,
      KIND_RIB,
      [
        [s * 0.072, 0.116, -0.106],
        [s * 0.094, 0.066, -0.103],
        [s * 0.102, 0.014, -0.098],
      ],
      0.0058,
      10,
    )
    cord(
      torso,
      COL_HOODIE_DARK,
      KIND_FLEECE,
      [
        [s * 0.068, 0.118, -0.111],
        [s * 0.09, 0.068, -0.109],
        [s * 0.097, 0.014, -0.103],
      ],
      0.0045,
      10,
    )
  }

  // Subtle dark front drawstrings hanging from collar grommets with matte metal aglets.
  for (const s of [-1, 1]) {
    oval(torso, COL_AGLET, KIND_METAL, s * 0.028, 0.415, -0.075, 0.0045, 0.0045, 0.0025)
    cord(
      torso,
      COL_DRAWSTRING,
      KIND_RIB,
      [
        [s * 0.028, 0.414, -0.077],
        [s * 0.032, 0.355, -0.098],
        [s * 0.035, 0.292, -0.105],
        [s * 0.031, 0.235, -0.106],
      ],
      0.0032,
      14,
    )
    oval(torso, COL_AGLET, KIND_METAL, s * 0.031, 0.231, -0.106, 0.0036, 0.01, 0.0036)
  }

  // Bunched pullover hood resting naturally at the back collar & upper shoulders.
  // Stays strictly above y = 0.34 so the Nightloop back print below is unobstructed.
  loft(
    torso,
    COL_HOODIE_DARK,
    KIND_FLEECE,
    [
      [0.428, 0.088, 0.084, 0.004, 0.4],
      [0.452, 0.078, 0.078, 0.004, 0.5],
      [0.468, 0.064, 0.066, 0.002, 0.3],
    ],
    0.012,
    28,
  )
  // Front overlapping crossover collar flaps.
  for (const s of [-1, 1]) {
    oval(torso, COL_HOODIE, KIND_FLEECE, s * 0.034, 0.432, -0.066, 0.048, 0.026, 0.026, 0.35, s * 0.25, -s * 0.22)
  }
  // Layered bunched hood fabric folded over the back collar & shoulders (+Z).
  oval(torso, COL_HOODIE, KIND_FLEECE, 0, 0.398, 0.088, 0.122, 0.052, 0.052, -0.22)
  oval(torso, COL_HOODIE_SHADOW, KIND_FLEECE, 0, 0.418, 0.076, 0.086, 0.032, 0.042, -0.15)
  cord(
    torso,
    COL_HOODIE,
    KIND_FLEECE,
    [
      [-0.108, 0.438, 0.012],
      [-0.118, 0.405, 0.072],
      [-0.076, 0.368, 0.118],
      [0, 0.356, 0.132],
      [0.076, 0.368, 0.118],
      [0.118, 0.405, 0.072],
      [0.108, 0.438, 0.012],
    ],
    0.023,
    28,
  )
  cord(
    torso,
    COL_HOODIE_DARK,
    KIND_FLEECE,
    [
      [-0.095, 0.448, 0.025],
      [-0.092, 0.422, 0.082],
      [-0.052, 0.398, 0.118],
      [0, 0.39, 0.126],
      [0.052, 0.398, 0.118],
      [0.092, 0.422, 0.082],
      [0.095, 0.448, 0.025],
    ],
    0.016,
    24,
  )

  // Neck rising cleanly into the head.
  loft(
    torso,
    COL_SKIN,
    KIND_SKIN,
    [
      [0.44, 0.044, 0.044, -0.002],
      [0.478, 0.04, 0.041, -0.002],
      [0.522, 0.039, 0.041, -0.003],
    ],
    0,
    20,
  )
}

function buildHeadAndHair(head: JointGroup): JointGroup[] {
  // Sculpted masculine oval head with defined jaw.
  loft(
    head,
    COL_SKIN,
    KIND_SKIN,
    [
      [0.0, 0.014, 0.02, -0.042],
      [0.01, 0.036, 0.048, -0.034],
      [0.026, 0.054, 0.068, -0.022],
      [0.048, 0.068, 0.082, -0.012],
      [0.074, 0.075, 0.089, -0.006],
      [0.104, 0.078, 0.093, -0.002],
      [0.136, 0.078, 0.093, 0.0],
      [0.168, 0.066, 0.078, 0.002],
      [0.19, 0.02, 0.024, 0.002],
    ],
    0,
    28,
  )

  // Nose, quiet closed mouth, ears, eyes & eyebrows.
  cord(
    head,
    COL_SKIN,
    KIND_SKIN,
    [
      [0, 0.094, -0.091],
      [0, 0.076, -0.098],
      [0, 0.062, -0.102],
    ],
    0.0052,
    8,
  )
  oval(head, COL_SKIN, KIND_SKIN, 0, 0.06, -0.101, 0.008, 0.0058, 0.0072)
  cord(
    head,
    '#7c4c42',
    KIND_SKIN,
    [
      [-0.018, 0.038, -0.088],
      [-0.007, 0.037, -0.092],
      [0.007, 0.037, -0.092],
      [0.018, 0.038, -0.088],
    ],
    0.0018,
    10,
  )

  const eyes: JointGroup[] = []
  for (const s of [-1, 1]) {
    oval(head, COL_SKIN, KIND_SKIN, s * 0.077, 0.078, 0.004, 0.011, 0.02, 0.012)
    const eye = joint(head, `Eye ${s}`, s * 0.03, 0.088, -0.084)
    eye.rotation.y = -s * 0.28
    oval(eye, '#f6ebe0', KIND_SKIN, 0, 0, 0, 0.013, 0.0068, 0.004)
    oval(eye, '#2e2018', KIND_METAL, 0, 0, -0.0032, 0.0068, 0.0066, 0.002)
    oval(eye, '#0d0b0a', KIND_METAL, 0, 0, -0.0044, 0.0036, 0.0036, 0.001)
    oval(eye, '#ffffff', KIND_METAL, -0.002, 0.0022, -0.0052, 0.0015, 0.0013, 0.0006)
    eyes.push(eye)
    // Natural brow.
    cord(
      head,
      COL_HAIR_MAIN,
      KIND_HAIR,
      [
        [s * 0.015, 0.104, -0.09],
        [s * 0.03, 0.107, -0.086],
        [s * 0.048, 0.104, -0.076],
      ],
      0.003,
      10,
      0.65,
    )
  }

  // Big, messy, wavy collar-length hair — ~28% enlarged crown/side under-volume
  // layered under multi-tiered sinusoidal S-wave locks draping to collar level.
  oval(head, COL_HAIR_DARK, KIND_HAIR, 0, 0.132, 0.020, 0.108, 0.098, 0.120)
  oval(head, COL_HAIR_MAIN, KIND_HAIR, 0, 0.166, 0.010, 0.110, 0.074, 0.122)
  // Asymmetric billowy wavy side & crown puffs.
  oval(head, COL_HAIR_MAIN, KIND_HAIR, -0.058, 0.156, 0.014, 0.072, 0.064, 0.092, 0.08, -0.14, 0.16)
  oval(head, COL_HAIR_LIGHT, KIND_HAIR, 0.060, 0.152, 0.018, 0.070, 0.062, 0.090, 0.06, 0.12, -0.16)
  oval(head, COL_HAIR_DARK, KIND_HAIR, -0.082, 0.102, 0.018, 0.048, 0.060, 0.072, 0.12, 0.08, 0.14)
  oval(head, COL_HAIR_DARK, KIND_HAIR, 0.082, 0.100, 0.020, 0.048, 0.060, 0.072, 0.12, -0.08, -0.14)
  // Fuller shaggy back-of-head & collar-length nape base draping toward hoodie hood.
  oval(head, COL_HAIR_DARK, KIND_HAIR, 0, 0.072, 0.074, 0.092, 0.074, 0.064, 0.24)
  oval(head, COL_HAIR_MAIN, KIND_HAIR, 0, 0.022, 0.078, 0.078, 0.052, 0.054, 0.30)

  const hairTones = [COL_HAIR_MAIN, COL_HAIR_DARK, COL_HAIR_LIGHT, COL_HAIR_MAIN]

  // Helper to build a 3D sinusoidal S-wave lock cascading from crown to collar/temple.
  const addWavyLock = (
    angle: number,
    rBase: number,
    crownY: number,
    tipY: number,
    waveFreq: number,
    waveAmp: number,
    radAmp: number,
    phase: number,
    radius: number,
    taper: number,
    toneIdx: number,
    curlOut = 0.018,
  ) => {
    const steps = 7
    const pts: [number, number, number][] = []
    for (let k = 0; k <= steps; k++) {
      const t = k / steps
      // Arch outward over the big messy crown before draping down to collar level.
      const envelope = Math.sin(Math.pow(t, 0.66) * Math.PI * 0.86)
      const flare = t > 0.62 ? ((t - 0.62) / 0.38) * curlOut : 0
      const radial = rBase * (0.28 + 0.86 * envelope) + flare + Math.sin(t * waveFreq + phase) * radAmp * t
      const tangentialAngle = angle + Math.sin(t * waveFreq * 1.18 + phase) * waveAmp * (0.32 + 0.68 * t)
      const y = lerp(crownY, tipY, Math.pow(t, 0.9)) + Math.cos(t * Math.PI * 1.6 + phase) * 0.006 * t
      pts.push([
        Math.sin(tangentialAngle) * radial,
        y,
        Math.cos(tangentialAngle) * (radial * 1.07) + 0.010,
      ])
    }
    cord(head, hairTones[toneIdx % hairTones.length], KIND_HAIR, pts, radius, 16, taper)
  }

  // Layer 1 (28 locks): Outer big messy S-wave locks draping past temples, ears & down to collar level (tipY ~ -0.025..0.008).
  for (let i = 0; i < 28; i++) {
    const f = i / 27
    const a = -2.44 + f * 4.88
    const mess = Math.sin(i * 3.7 + 0.4) * 0.11
    const rBase = 0.110 + 0.013 * Math.cos(i * 2.1)
    const tipY = -0.025 + 0.022 * Math.abs(Math.sin(a * 0.62)) + (Math.sin(i * 2.9) * 0.5 + 0.5) * 0.013
    addWavyLock(
      a + mess,
      rBase,
      0.216 + Math.sin(i * 1.9) * 0.008,
      tipY,
      Math.PI * (2.35 + 0.55 * Math.sin(i * 1.7)),
      0.18 + 0.06 * Math.cos(i * 2.4),
      0.014,
      i * 1.37,
      0.016 + 0.0024 * Math.sin(i * 2.6),
      0.64,
      i,
      0.021,
    )
  }

  // Layer 2 (18 locks): Fuller mid-tier & shaggy nape S-waves breaking up the back silhouette.
  for (let i = 0; i < 18; i++) {
    const f = i / 17
    const a = -2.26 + f * 4.52
    const rBase = 0.102 + 0.014 * Math.sin(i * 2.7)
    const tipY = -0.022 + 0.026 * (0.5 + 0.5 * Math.cos(i * 2.3))
    addWavyLock(
      a + Math.cos(i * 3.1) * 0.13,
      rBase,
      0.210 + Math.cos(i * 2.3) * 0.008,
      tipY,
      Math.PI * (2.75 + 0.45 * Math.cos(i * 1.5)),
      0.22,
      0.015,
      i * 2.15 + 0.8,
      0.0145,
      0.58,
      i + 1,
      0.024,
    )
  }

  // Layer 3 (12 locks): Asymmetric messy wavy bangs/fringe tumbling across the brow & temples.
  for (let i = 0; i < 12; i++) {
    const f = (i - 5.5) / 5.5
    const x0 = f * 0.068 + 0.006
    const sway = Math.sin(i * 2.15 + 0.5) * 0.015
    const droop = Math.abs(f) > 0.60 ? 0.038 : 0.014 * (0.5 + 0.5 * Math.cos(i * 1.8))
    const tipY = 0.112 - droop + Math.sin(i * 2.9) * 0.007
    cord(
      head,
      hairTones[(i + 2) % hairTones.length],
      KIND_HAIR,
      [
        [x0 * 0.42, 0.214, -0.012],
        [x0 * 0.86 + 0.014 + sway * 0.5, 0.194 + Math.cos(i) * 0.006, -0.072],
        [x0 * 1.08 + 0.022 - sway * 0.7, 0.164 + Math.sin(i * 1.7) * 0.005, -0.106],
        [x0 * 1.16 + 0.012 + sway * 0.8, 0.136, -0.110],
        [x0 * 1.24 + 0.024 - sway * 0.4, tipY, -0.102],
      ],
      0.0135,
      12,
      0.74,
    )
  }

  // Wavy side locks framing past the ears down to collar level.
  for (const s of [-1, 1]) {
    cord(
      head,
      COL_HAIR_DARK,
      KIND_HAIR,
      [
        [s * 0.088, 0.148, -0.024],
        [s * 0.104, 0.108, -0.010],
        [s * 0.094, 0.068, -0.022],
        [s * 0.096, 0.028, -0.004],
        [s * 0.090, -0.008, 0.008],
      ],
      0.012,
      12,
      0.68,
    )
  }

  buildRowanBeard(head)

  return eyes
}

function buildRowanBeard(head: JointGroup) {
  // Contoured lower-jaw & chin cradle wrapping up to both cheekbones.
  loft(
    head,
    COL_BEARD_DARK,
    KIND_HAIR,
    [
      [-0.008, 0.018, 0.026, -0.044],
      [0.004, 0.042, 0.054, -0.036],
      [0.020, 0.058, 0.072, -0.024],
      [0.036, 0.066, 0.078, -0.016],
    ],
    0,
    24,
  )

  // Cheek-to-chin jawline beard strands on both sides so it reads in 3/4 and profile.
  for (const s of [-1, 1]) {
    cord(
      head,
      COL_BEARD_MAIN,
      KIND_HAIR,
      [
        [s * 0.073, 0.072, -0.018],
        [s * 0.068, 0.036, -0.038],
        [s * 0.048, 0.015, -0.070],
        [s * 0.018, 0.004, -0.091],
      ],
      0.012,
      12,
      0.22,
    )
    cord(
      head,
      COL_BEARD_DARK,
      KIND_HAIR,
      [
        [s * 0.062, 0.054, -0.046],
        [s * 0.052, 0.032, -0.068],
        [s * 0.030, 0.014, -0.088],
        [0, 0.002, -0.096],
      ],
      0.0105,
      10,
      0.25,
    )
    oval(head, COL_BEARD_MAIN, KIND_HAIR, s * 0.052, 0.032, -0.062, 0.016, 0.02, 0.024, 0.25, s * 0.35, 0)
  }

  // Sculpted full chin beard mass & under-lip soul-patch.
  oval(head, COL_BEARD_DARK, KIND_HAIR, 0, 0.004, -0.076, 0.042, 0.022, 0.026, 0.22)
  oval(head, COL_BEARD_MAIN, KIND_HAIR, 0, 0.012, -0.084, 0.035, 0.02, 0.02, 0.16)
  oval(head, COL_BEARD_DARK, KIND_HAIR, 0, 0.024, -0.092, 0.016, 0.012, 0.01)

  // Arching mustache framing the upper lip into the beard corners.
  cord(
    head,
    COL_BEARD_MAIN,
    KIND_HAIR,
    [
      [-0.032, 0.036, -0.080],
      [-0.022, 0.045, -0.090],
      [-0.009, 0.049, -0.096],
      [0.009, 0.049, -0.096],
      [0.022, 0.045, -0.090],
      [0.032, 0.036, -0.080],
    ],
    0.0056,
    14,
    0.3,
  )
}

function buildArm(torso: JointGroup, s: -1 | 1) {
  const shoulder = joint(torso, `Shoulder ${s}`, s * 0.162, 0.388, 0.004)
  // Upper hoodie sleeve with natural drop-shoulder volume.
  loft(
    shoulder,
    COL_HOODIE,
    KIND_FLEECE,
    [
      [-UPPER, 0.044, 0.046],
      [-0.16, 0.048, 0.05],
      [-0.08, 0.052, 0.054],
      [-0.012, 0.056, 0.058],
      [0.018, 0.048, 0.05],
      [0.036, 0.022, 0.022],
    ],
    0.022,
    24,
  )

  const elbow = joint(shoulder, `Elbow ${s}`, 0, -UPPER, 0)
  oval(elbow, COL_HOODIE, KIND_FLEECE, 0, 0, 0, 0.045, 0.036, 0.046)
  // Forearm sleeve tapering cleanly to ribbed wrist cuff.
  loft(
    elbow,
    COL_HOODIE,
    KIND_FLEECE,
    [
      [-0.175, 0.038, 0.04],
      [-0.13, 0.041, 0.043],
      [-0.065, 0.043, 0.045],
      [-0.01, 0.045, 0.046],
      [0.02, 0.03, 0.032],
    ],
    0.024,
    24,
  )
  loft(
    elbow,
    COL_HOODIE_DARK,
    KIND_RIB,
    [
      [-0.208, 0.031, 0.033],
      [-0.192, 0.033, 0.035],
      [-0.174, 0.035, 0.037],
    ],
    0.008,
    20,
  )

  // Bare hand emerging from the hoodie cuff.
  const hand = joint(elbow, `Hand ${s}`, 0, -0.205, 0)
  oval(hand, COL_SKIN, KIND_SKIN, 0, -0.032, -0.004, 0.018, 0.034, 0.026, -0.08)
  // Curled fingers cluster & thumb.
  oval(hand, COL_SKIN, KIND_SKIN, 0, -0.062, -0.008, 0.015, 0.024, 0.021, 0.14)
  oval(hand, COL_SKIN, KIND_SKIN, -s * 0.014, -0.03, -0.024, 0.0095, 0.021, 0.011, 0.42)
  return { shoulder, elbow, hand }
}

function buildLeg(hips: JointGroup, s: -1 | 1) {
  const hip = joint(hips, `Hip ${s}`, HIP * s, 0, 0)
  // Slightly relaxed straight-leg black jeans (thigh).
  loft(
    hip,
    COL_JEANS,
    KIND_DENIM,
    [
      [-THIGH - 0.016, 0.055, 0.057],
      [-0.29, 0.058, 0.06],
      [-0.17, 0.062, 0.065],
      [-0.04, 0.067, 0.071],
      [0.03, 0.068, 0.072],
    ],
    0.018,
    26,
  )

  const knee = joint(hip, `Knee ${s}`, 0, -THIGH, 0)
  oval(knee, COL_JEANS, KIND_DENIM, 0, 0, 0, 0.054, 0.044, 0.056)
  // Straight-leg lower denim ending in a subtle natural cuff just above the low-top shoe.
  loft(
    knee,
    COL_JEANS,
    KIND_DENIM,
    [
      [-SHIN + 0.056, 0.049, 0.051],
      [-0.24, 0.051, 0.053],
      [-0.14, 0.053, 0.055],
      [-0.04, 0.054, 0.056],
      [0.018, 0.053, 0.055],
    ],
    0.02,
    26,
  )
  // Clean slight jean cuff hem above the sneaker collar.
  loft(
    knee,
    COL_JEANS_CUFF,
    KIND_DENIM,
    [
      [-SHIN + 0.028, 0.047, 0.049],
      [-SHIN + 0.036, 0.053, 0.055],
      [-SHIN + 0.056, 0.052, 0.054],
    ],
    0.01,
    24,
  )
  // Dark ankle sock bridging cuff to low-top collar.
  loft(
    knee,
    COL_SOCK,
    KIND_RIB,
    [
      [-SHIN - 0.004, 0.034, 0.036],
      [-SHIN + 0.032, 0.036, 0.038],
    ],
    0,
    16,
  )

  // Classic low-top black skate sneaker with readable vulcanized foxing sole stripe.
  const ankle = joint(knee, `Boot ${s}`, 0, -SHIN, 0)
  // Matte black suede/canvas low-cut upper & rounded skate toe box.
  oval(ankle, COL_SHOE_UPPER, KIND_SHOE, 0, -0.018, -0.036, 0.044, 0.025, 0.088)
  oval(ankle, COL_SHOE_UPPER, KIND_SHOE, 0, -0.022, -0.094, 0.038, 0.018, 0.038)
  // Crisp low padded collar opening (sits cleanly below ankle bone).
  loft(
    ankle,
    COL_SHOE_UPPER,
    KIND_SHOE,
    [
      [-0.014, 0.041, 0.045, 0.006],
      [0.004, 0.041, 0.045, 0.006],
      [0.012, 0.038, 0.042, 0.005],
    ],
    0.006,
    20,
  )
  // Subtle padded skate tongue & crisscrossed laces.
  rbox(ankle, COL_SHOE_TRIM, KIND_SHOE, 0, 0.005, -0.04, 0.036, 0.024, 0.016, 0.005, -0.52)
  for (let i = 0; i < 4; i++) {
    const z = -0.046 - i * 0.0135
    const y = 0.004 - i * 0.0042
    cord(
      ankle,
      COL_SHOE_LACE,
      KIND_RIB,
      [
        [-0.019, y - 0.001, z + 0.003],
        [0, y + 0.004, z - 0.002],
        [0.019, y - 0.001, z + 0.003],
      ],
      0.0022,
      6,
    )
  }
  // Vulcanized foxing sole stripe (#6d7178) — crisp low-top silhouette against wet dark asphalt.
  rbox(ankle, COL_SHOE_FOXING, KIND_SHOE, 0, -0.041, -0.038, 0.091, 0.021, 0.178, 0.009)
  // Thin dark foxing tape line & bottom dark rubber outsole tread (touches y = -SOLE = -0.056).
  rbox(ankle, COL_SHOE_TRIM, KIND_SHOE, 0, -0.031, -0.038, 0.093, 0.005, 0.18, 0.002)
  rbox(ankle, COL_SHOE_OUTSOLE, KIND_SHOE, 0, -0.053, -0.038, 0.089, 0.006, 0.176, 0.003)
  // Subtle vulcanized heel bumper tab visible from behind (+Z).
  rbox(ankle, COL_SHOE_TRIM, KIND_SHOE, 0, -0.041, 0.051, 0.034, 0.012, 0.005, 0.002)

  return { hip, knee, ankle }
}

function createBreathPuffTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30)
  grad.addColorStop(0, 'rgba(218, 232, 245, 0.55)')
  grad.addColorStop(0.55, 'rgba(182, 204, 224, 0.22)')
  grad.addColorStop(1, 'rgba(160, 184, 206, 0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 64, 64)
  const tex = new THREE.CanvasTexture(canvas)
  tex.needsUpdate = true
  return tex
}

/** Smoothstep matching THREE.MathUtils.smoothstep(x, min, max). */
const smooth = THREE.MathUtils.smoothstep
const plantedShare = (run: number) => lerp(0.62, 0.38, run)

interface FootSample {
  x: number
  y: number
  z: number
  pitch: number
  air: number
}

function sampleStep(u: number, stride: number, run: number, wade: number, out: FootSample): FootSample {
  const S = plantedShare(run)
  const travel = S * stride
  const strike = lerp(0.32, 0.12, Math.max(run, 0.6 * wade))
  const off = lerp(0.7, 0.92, run)

  const rolled = (q: number, foot: { y: number; z: number; pitch: number }) => {
    const z = travel * (q - 0.45)
    const b = strike * (1 - smooth(q, 0, 0.17))
    const a = off * smooth(q, 0.5, 1.06) ** 1.25
    foot.z = z + HEEL * (1 - Math.cos(b)) + SOLE * Math.sin(b) - BALL * (1 - Math.cos(a)) - SOLE * Math.sin(a)
    foot.y = SOLE * Math.cos(a + b) + HEEL * Math.sin(b) + BALL * Math.sin(a)
    foot.pitch = b - a
    return foot
  }

  if (u < S) {
    out.air = 0
    rolled(u / S, out)
    return out
  }
  const v = (u - S) / (1 - S)
  const from = rolled(1, { y: 0, z: 0, pitch: 0 })
  const to = rolled(0, { y: 0, z: 0, pitch: 0 })
  const v2 = v * v
  const v3 = v2 * v
  const drift = stride * (1 - S)
  out.z =
    (2 * v3 - 3 * v2 + 1) * from.z +
    (v3 - 2 * v2 + v) * drift * 0.5 +
    (3 * v2 - 2 * v3) * to.z +
    (v3 - v2) * drift * 0.55
  out.y = lerp(from.y, to.y, smooth(v, 0, 1)) + (0.032 + 0.14 * wade + 0.18 * run) * Math.sin(Math.PI * v ** 0.74)
  out.pitch = from.pitch * (1 - smooth(v, 0.04, 0.62)) + to.pitch * smooth(v, 0.5, 0.96)
  out.air = smooth(v, 0, 0.16) * (1 - smooth(v, 0.86, 1))
  return out
}

const ikSwing = new THREE.Quaternion()
const ikSpin = new THREE.Quaternion()
function bendLimb(d: THREE.Vector3, upper: number, lower: number, fold: number, out: THREE.Quaternion): number {
  const len = d.length()
  const clamped = clamp(len, 0.1, (upper + lower) * 0.9995)
  const flex = Math.acos(clamp((clamped * clamped - upper * upper - lower * lower) / (2 * upper * lower), -1, 1))
  const alpha = Math.atan2(lower * Math.sin(flex), upper + lower * Math.cos(flex))
  out
    .setFromAxisAngle(X_AXIS, Math.atan2(-d.z, -d.y))
    .multiply(ikSwing.setFromAxisAngle(Z_AXIS, Math.asin(clamp(d.x / Math.max(len, 1e-4), -1, 1))))
    .multiply(ikSpin.setFromAxisAngle(X_AXIS, -fold * alpha))
  return fold * flex
}

interface RowanGait extends Gait {
  /** 0..1 Storm Road emotional decay (slump, head drop, heavier stride). */
  decay?: number
}

interface RowanFigure extends Figure {
  pose(
    time: number,
    phase: number,
    walking: number,
    run: number,
    ground?: (x: number, z: number) => number,
    gait?: RowanGait,
  ): void
  setDecayVisual(time: number, decay: number, wind: number, walking: number): void
  dispose(): void
}

function makeRowan(castShadow = true): RowanFigure {
  const uniforms: RowanShaderUniforms = {
    uTime: { value: 0 },
    uDecay: { value: 0 },
    uWind: { value: 0 },
  }

  const clothMat = createRowanClothMaterial(uniforms)
  const nightloopTex = new THREE.TextureLoader().load(
    NIGHTLOOP_LOGO_URL,
    (tex) => {
      tex.anisotropy = 4
      tex.needsUpdate = true
    },
    undefined,
    () => {},
  )
  nightloopTex.colorSpace = THREE.NoColorSpace
  nightloopTex.wrapS = THREE.ClampToEdgeWrapping
  nightloopTex.wrapT = THREE.ClampToEdgeWrapping
  nightloopTex.minFilter = THREE.LinearMipmapLinearFilter
  nightloopTex.magFilter = THREE.LinearFilter

  const nightloopMat = createNightloopDigitalDecayMaterial(nightloopTex, uniforms)
  const nightloopGeo = buildNightloopBackGeometry()

  const root = joint(null, 'Rowan')
  const hips = joint(root, 'Pelvis', 0, STAND, 0)
  // Pelvis denim seat block bridging hip joints cleanly beneath the hoodie hem.
  oval(hips, COL_JEANS, KIND_DENIM, 0, -0.015, 0.002, 0.122, 0.072, 0.082)

  const torso = joint(hips, 'Torso', 0, 0, 0)
  buildHoodieTorso(torso)

  const nightloopMesh = new THREE.Mesh(nightloopGeo, nightloopMat)
  nightloopMesh.name = 'NightloopBackGraphic'
  nightloopMesh.castShadow = false
  nightloopMesh.receiveShadow = false
  torso.add(nightloopMesh)

  const head = joint(torso, 'Head', 0, 0.514, -0.004)
  const eyes = buildHeadAndHair(head)

  // Subtle cold-air breath sprite near Rowan's mouth (guarded for headless tests).
  const breathTex = createBreathPuffTexture()
  const breathMat = breathTex
    ? new THREE.SpriteMaterial({
        map: breathTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    : null
  const breathSprite = breathMat ? new THREE.Sprite(breathMat) : null
  if (breathSprite) {
    breathSprite.name = 'ColdBreath'
    breathSprite.position.set(0, 0.032, -0.135)
    breathSprite.scale.set(0.06, 0.045, 1)
    head.add(breathSprite)
  }

  const limbs = ([-1, 1] as const).map((s) => ({
    ...buildArm(torso, s),
    ...buildLeg(hips, s),
    s,
  }))

  const ownedGeos: THREE.BufferGeometry[] = [nightloopGeo]
  root.traverse((node) => {
    const parts = (node as JointGroup).userData?.parts
    if (!parts) return
    if (parts.length) {
      const merged = mergeGeometries(parts, false)
      for (const p of parts) p.dispose()
      if (merged) {
        ownedGeos.push(merged)
        const mesh = new THREE.Mesh(merged, clothMat)
        mesh.name = `${node.name} detail`
        mesh.castShadow = castShadow
        mesh.receiveShadow = true
        node.add(mesh)
      }
    }
    delete (node as JointGroup).userData.parts
  })

  const feet = [new THREE.Vector3(), new THREE.Vector3()]
  const ankles: [FootSample, FootSample] = [
    { x: 0, y: SOLE, z: 0, pitch: 0, air: 0 },
    { x: 0, y: SOLE, z: 0, pitch: 0, air: 0 },
  ]
  const pitch = [0, 0]
  const tmpD = new THREE.Vector3()
  const invHips = new THREE.Quaternion()
  const chain = new THREE.Quaternion()
  const flatEuler = new THREE.Euler()
  const turnOut = new THREE.Quaternion()
  const aimQuat = new THREE.Quaternion()

  function plantLeg(i: number, x: number, y: number, z: number, tilt: number) {
    const { s, hip, knee, ankle } = limbs[i]
    invHips.copy(hips.quaternion).invert()
    tmpD.set(x, y, z).sub(hips.position).applyQuaternion(invHips)
    tmpD.x -= HIP * s
    knee.rotation.set(bendLimb(tmpD, THIGH, SHIN, -1, hip.quaternion), 0, 0)
    chain.copy(hips.quaternion).multiply(hip.quaternion).multiply(knee.quaternion).invert()
    ankle.quaternion.copy(chain.multiply(turnOut.setFromEuler(flatEuler.set(tilt, -s * 0.085, 0))))
    feet[i].set(x, y, z)
    pitch[i] = tilt
  }

  function pose(
    time: number,
    phase: number,
    walking: number,
    run: number,
    ground: (x: number, z: number) => number = () => 0,
    gait: RowanGait = {},
  ) {
    const stride = gait.stride ?? lerp(1.12, 1.95, run)
    const wade = gait.wade ?? 0
    const wind = clamp01(gait.wind ?? 0)
    const turn = clamp(gait.turn ?? 0, -1, 1)
    const decay = clamp01(gait.decay ?? 0)

    const breath = Math.sin(time * (1.9 - 0.25 * decay))
    const weight = Math.sin(time * 0.43)
    const uneven = 1 + walking * 0.045 * Math.sin(phase * 0.31 + 1.1)
    const mid = Math.PI * plantedShare(run)
    const over = Math.cos(phase - mid)
    const wave = Math.cos(phase)

    // Progressive emotional weight: forward slump + headwind brace + heavier stride settle.
    const slump = 0.025 + 0.115 * decay
    const lean = walking * (0.04 + 0.14 * run + 0.08 * wade) + 0.18 * wind + slump * 0.72
    const heavyBounce = 1 - 0.35 * decay

    hips.rotation.set(
      -0.28 * lean - 0.015 * walking,
      -walking * (0.085 + 0.04 * run) * wave,
      -walking * 0.048 * over * (1 - 0.5 * run) + 0.018 * weight * (1 - walking),
    )
    torso.rotation.set(
      -0.02 - 0.72 * lean - 0.055 * decay + 0.008 * breath + walking * 0.016 * heavyBounce * Math.cos(2 * (phase - mid)),
      walking * (0.16 + 0.08 * run) * (1 - 0.25 * decay) * Math.cos(phase - 0.12),
      walking * 0.042 * over - 0.018 * weight * (1 - walking) - 0.065 * turn * walking,
    )
    hips.position.x = -walking * 0.018 * over * (1 - 0.55 * run) + 0.013 * weight * (1 - walking)
    hips.position.z = 0
    torso.position.y = 0.003 * breath - 0.006 * decay

    let ease = Math.exp(-70 * (STAND - walking * (0.014 + 0.038 * run + 0.014 * wade) - 0.016 * decay))
    for (let i = 0; i < 2; i++) {
      const { s } = limbs[i]
      const a = ankles[i]
      sampleStep((((phase / (2 * Math.PI) + i / 2) % 1) + 1) % 1, stride * uneven, run, wade, a)
      const z = lerp(s * 0.032 + 0.01, a.z, walking)
      const x = HIP * s * lerp(1.18, 0.78, walking)
      const floor = clamp(ground(x, z), -0.14, 0.14)
      const y = lerp(SOLE, a.y, walking) + floor
      const limit = y + Math.sqrt(Math.max(0.02, (0.99 * LEG) ** 2 - z * z)) + 0.3 * a.air * walking * smooth(z, -0.3, 0)
      ease += Math.exp(-70 * limit)
      a.x = x
      a.y = y
      a.z = z
      a.pitch *= walking
    }
    hips.position.y = -Math.log(ease) / 70 + walking * run * (0.018 - 0.03 * Math.cos(2 * (phase - mid))) * heavyBounce
    for (let i = 0; i < 2; i++) {
      const a = ankles[i]
      plantLeg(i, a.x, a.y, a.z, a.pitch)
    }

    const yaw = torso.rotation.y + hips.rotation.y
    const roll = torso.rotation.z + hips.rotation.z
    // Head stays level normally, then drops softly downward as stormDecay & headwind mount.
    head.rotation.set(
      0.015 -
        0.65 * (torso.rotation.x + hips.rotation.x) -
        0.165 * decay -
        0.1 * wind +
        0.011 * Math.sin(time * 1.18),
      -0.88 * yaw - 0.1 * Math.sin(time * 0.47 + 0.8) * (1 - 0.45 * walking) + 0.24 * turn * walking,
      -0.72 * roll + 0.025 * Math.sin(time * 0.65 + 0.5),
    )

    for (const eye of eyes) {
      eye.scale.y = (1 - 0.32 * wind) * (1 - 0.94 * Math.exp(-(((time % 4.4) - 3.9) ** 2) / 0.0026))
    }

    const strideScale = stride / 1.15
    // Hands hover comfortably near the front hoodie pocket when idle/slow, and swing
    // naturally when walking/running (with damped, heavier shoulder slump at higher decay).
    const pocketHover = clamp01((1 - walking * 0.88) * (1 - run) + decay * 0.24 * (1 - run))
    const swingEnergy = lerp(1, 0.58, decay)
    for (let i = 0; i < 2; i++) {
      const { s, shoulder, elbow } = limbs[i]
      const own = phase + Math.PI * i
      const swingAmt = walking * lerp(0.3, 0.56, run) * Math.min(1.22, strideScale) * swingEnergy
      const fro = -Math.cos(own - 0.18)
      const late = -Math.cos(own - 0.62)

      // Subtle shoulder droop forward/down with emotional decay.
      shoulder.position.y = 0.388 - 0.014 * decay
      shoulder.position.z = 0.004 - 0.012 * decay

      const walkShoulderX = -0.02 + 0.02 * walking + swingAmt * fro + 0.12 * wind
      const walkShoulderY = s * 0.08 * walking
      const walkShoulderZ = s * (0.095 + 0.016 * breath + 0.015 * walking - 0.025 * decay) - 0.45 * roll
      const walkElbowX = 0.24 + walking * (0.14 + 0.88 * run + (0.14 + 0.1 * run) * late) + 0.42 * wind

      // Pocket-hover resting arm pose: hands tucked right beside kangaroo pocket entries.
      const pocketShoulderX = -0.045 + 0.015 * breath
      const pocketShoulderY = s * 0.27
      const pocketShoulderZ = s * (0.068 - 0.012 * decay) - 0.3 * roll
      const pocketElbowX = 0.66 + 0.06 * decay

      shoulder.rotation.set(
        lerp(walkShoulderX, pocketShoulderX, pocketHover),
        lerp(walkShoulderY, pocketShoulderY, pocketHover),
        lerp(walkShoulderZ, pocketShoulderZ, pocketHover),
      )
      elbow.rotation.set(lerp(walkElbowX, pocketElbowX, pocketHover), 0, 0)
    }
  }

  function sit(amount: number, seat: number) {
    if (amount <= 0) return
    hips.position.y = lerp(hips.position.y, seat + 0.085, amount)
    hips.rotation.x = lerp(hips.rotation.x, 0.1, amount)
    torso.rotation.x = lerp(torso.rotation.x, -0.02, amount)
    for (let i = 0; i < 2; i++) {
      const { s } = limbs[i]
      const f = feet[i]
      plantLeg(i, lerp(f.x, s * 0.08, amount), lerp(f.y, SOLE, amount), lerp(f.z, -0.4 - 0.03 * s, amount), lerp(pitch[i], 0, amount))
    }
  }

  function reach(i: 0 | 1, point: THREE.Vector3, amount: number) {
    if (amount <= 0) return
    const { shoulder, elbow } = limbs[i]
    root.updateWorldMatrix(true, true)
    tmpD.copy(point)
    torso.worldToLocal(root.localToWorld(tmpD)).sub(shoulder.position)
    const flex = bendLimb(tmpD, UPPER, FORE, 1, aimQuat)
    shoulder.quaternion.slerp(aimQuat, amount)
    elbow.rotation.set(lerp(elbow.rotation.x, flex - PALM_TILT, amount), 0, 0)
  }

  const palm = (i: 0 | 1, out: THREE.Vector3) => limbs[i].hand.localToWorld(out.set(0, -0.045, -0.015))
  const handQuat = (i: 0 | 1, out: THREE.Quaternion) => limbs[i].hand.getWorldQuaternion(out)

  function setDecayVisual(time: number, decay: number, wind: number, walking: number) {
    uniforms.uTime.value = time
    uniforms.uDecay.value = decay
    uniforms.uWind.value = wind

    if (breathSprite && breathMat) {
      // Gentle cold-air exhale wisp every ~3.4s, softly fading as it rises.
      const cycle = ((time * (1.9 - 0.25 * decay)) / (2 * Math.PI)) % 1
      const exhale = cycle > 0.42 && cycle < 0.88 ? (cycle - 0.42) / 0.46 : 0
      const env = exhale > 0 ? Math.sin(exhale * Math.PI) * (1 - exhale * 0.4) : 0
      const quietness = 1 - clamp01(walking * 0.55)
      breathMat.opacity = env * quietness * (0.18 + 0.1 * decay)
      breathSprite.position.set(wind * exhale * 0.04, 0.032 + exhale * 0.048, -0.132 - exhale * 0.065)
      const sc = 0.042 + exhale * 0.075
      breathSprite.scale.set(sc, sc * 0.82, 1)
    }
  }

  function dispose() {
    for (const g of ownedGeos) g.dispose()
    clothMat.dispose()
    nightloopMat.dispose()
    nightloopTex.dispose()
    breathMat?.dispose()
    breathTex?.dispose()
  }

  pose(0, 0, 0, 0)
  return { root, head, feet, pose, sit, reach, palm, handQuat, setDecayVisual, dispose }
}

/** Playable Rowan (Peach) avatar — rain-drenched black Nightloop hoodie, jeans & low-top sneakers. */
export function Rowan({ speedRef, poseRef, castShadow = true }: RowanProps) {
  const figure = useMemo(() => makeRowan(castShadow), [castShadow])
  const phase = useRef(0)
  const walking = useRef(0)
  const running = useRef(0)
  const up = useRef(0)
  const heading = useRef(runtime.playerFacing)
  const turning = useRef(0)
  const decay = useRef(clamp01(runtime.stormDecay))
  const wind = useRef(clamp01(runtime.headwind))

  useEffect(() => () => figure.dispose(), [figure])

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const speed = speedRef.current
    const moving = speed > 0.08
    phase.current += strideRate(speed) * dt
    if (!moving && walking.current < 0.01) phase.current = 0
    walking.current = damp(walking.current, moving ? clamp01(speed / 0.45) : 0, moving ? 9 : 6, dt)
    running.current = damp(running.current, clamp((speed - 2.2) / 1.5, 0, 1), 6, dt)

    const facing = runtime.playerFacing
    const swerve = Math.atan2(Math.sin(facing - heading.current), Math.cos(facing - heading.current))
    heading.current = facing
    turning.current = damp(turning.current, clamp(swerve / Math.max(dt, 0.001) / 5, -1, 1), 6, dt)
    up.current = damp(up.current, poseRef.current === 'lookUp' ? 1 : 0, 5, dt)
    decay.current = damp(decay.current, clamp01(runtime.stormDecay), 3.5, dt)
    wind.current = damp(wind.current, clamp01(runtime.headwind), 4, dt)

    // Keep Rowan's planted sneakers locked to world travel at ROWAN_SCALE while
    // sharing the exact `strideRate` footstep phase with CharacterController.
    const rowanStride = strideLength(Math.max(0.55, speed / GIRL_SCALE)) * (GIRL_SCALE / ROWAN_SCALE)

    figure.pose(state.clock.elapsedTime, phase.current, walking.current, running.current, undefined, {
      stride: rowanStride,
      wind: wind.current,
      turn: turning.current,
      decay: decay.current,
    })
    figure.head.rotation.x += up.current * 0.5
    figure.setDecayVisual(state.clock.elapsedTime, decay.current, wind.current, walking.current)
    runtime.posing?.(figure, dt, state.clock.elapsedTime)
  })

  // Modelled facing -Z (front) with Nightloop back graphic on +Z; story faces +Z.
  return (
    <group name="rowan" rotation={[0, Math.PI, 0]} scale={ROWAN_SCALE}>
      <primitive object={figure.root} />
    </group>
  )
}
