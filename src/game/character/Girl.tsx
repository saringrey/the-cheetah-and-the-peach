import { memo, useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { makeGirl, strideLength } from '../../hollow/girl'
import { runtime } from '../../store/runtime'
import { storybook } from '../../utils/assets'
import { clamp, clamp01, damp } from '../../utils/math'

export type PoseState = 'idle' | 'walk' | 'run' | 'lookUp'

interface GirlProps {
  /** Horizontal speed in m/s — drives the walk/run blend automatically. */
  speedRef: React.MutableRefObject<number>
  /** Explicit pose override. 'idle' lets speed decide. */
  poseRef: React.MutableRefObject<PoseState>
  castShadow?: boolean
}

/** Brings her to the height of the other grown-ups in the story. */
const SCALE = 0.93

/** Metres per full cycle at the size she is drawn here. */
const stride = (speed: number) => strideLength(Math.max(0.55, speed / SCALE))
/**
 * How fast her gait turns over, in radians per second: exactly fast enough that
 * a planted foot stays where it was put. Exported because footsteps must be
 * struck on the same phase the legs swing on.
 */
export const strideRate = (speed: number) => (2 * Math.PI * speed) / (stride(speed) * SCALE)

let cloth: THREE.MeshStandardMaterial | null = null
/**
 * Tactile Hollow-grade cloth, hair, fur, leather & skin shader adapted for the
 * story's dynamic lighting and height-graded fog.
 */
function storyCloth() {
  if (cloth) return cloth
  const clay = storybook({
    color: '#ffffff',
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.78,
    rim: 0.06,
    gradient: 0.1,
  })
  const base = clay.onBeforeCompile
  cloth = clay.clone()
  cloth.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aGirlKind;
         varying float vGirlKind;
         varying vec3 vGirlLocal;
         varying vec2 vGirlUv;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vGirlKind = aGirlKind;
         vGirlLocal = position;
         vGirlUv = uv;`,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vGirlKind;
         varying vec3 vGirlLocal;
         varying vec2 vGirlUv;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         {
           float fuzz = fract( 52.982 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
           diffuseColor.rgb *= 0.96 + 0.08 * fuzz;
           if ( vGirlKind < 0.5 ) {
             // Brushed wool coat weave
             float weave = sin( vGirlLocal.y * 1050.0 ) * sin( ( vGirlLocal.x + vGirlLocal.z ) * 880.0 );
             diffuseColor.rgb *= 1.0 + 0.035 * weave;
           } else if ( vGirlKind < 1.5 ) {
             // Individual hair strand sheen
             float fiber = sin( 820.0 * vGirlUv.y + 11.0 * sin( vGirlUv.x * 5.0 ) );
             diffuseColor.rgb *= 0.93 + 0.15 * fiber;
           } else if ( vGirlKind > 4.5 ) {
             // Fluffy hood fur trim
             diffuseColor.rgb *= 0.96 + 0.24 * ( fuzz - 0.5 );
           } else if ( vGirlKind > 3.5 ) {
             // Warm cheek blush
             float blush = length( ( vec2( abs( vGirlLocal.x ), vGirlLocal.y ) - vec2( 0.04, 0.06 ) ) * vec2( 48.0, 62.0 ) );
             diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.88, 0.36, 0.31 ), 0.28 * exp( -blush * blush ) * step( 0.045, -vGirlLocal.z ) );
           }
         }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         if ( vGirlKind > 2.5 && vGirlKind < 3.5 ) roughnessFactor = 0.28;
         else if ( vGirlKind > 1.5 && vGirlKind < 2.5 ) roughnessFactor = 0.48;
         else if ( vGirlKind > 0.5 && vGirlKind < 1.5 ) roughnessFactor = 0.58;
         else if ( vGirlKind > 4.5 ) roughnessFactor = 0.96;`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
         {
           float edge = pow( 1.0 - abs( dot( normalize( normal ), normalize( vViewPosition ) ) ), 2.0 );
           float hairRim = vGirlKind < 1.5 ? 0.048 : ( vGirlKind > 4.5 ? 0.055 : 0.022 );
           totalEmissiveRadiance += diffuseColor.rgb * 0.21 + vec3( 0.55, 0.68, 0.82 ) * edge * hairRim;
         }`,
      )
  }
  cloth.customProgramCacheKey = () => 'hollow-girl-story-v2'
  return cloth
}

/** The same figure as the cabin and the snowy walk, with full Hollow surface attributes. */
function storyFigure(castShadow: boolean) {
  const figure = makeGirl(storyCloth())
  const colour = new THREE.Color()
  figure.root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return
    node.castShadow = castShadow
    node.receiveShadow = true
    const dye = node.geometry.getAttribute('pigment')
    const linear = new Float32Array(dye.count * 3)
    const kinds = new Float32Array(dye.count)
    for (let i = 0; i < dye.count; i++) {
      colour.setRGB(dye.getX(i), dye.getY(i), dye.getZ(i), THREE.SRGBColorSpace).toArray(linear, i * 3)
      kinds[i] = dye.getW(i)
    }
    node.geometry.setAttribute('color', new THREE.BufferAttribute(linear, 3))
    node.geometry.setAttribute('aGirlKind', new THREE.BufferAttribute(kinds, 1))
    node.geometry.deleteAttribute('pigment')
  })
  return figure
}

/** The player character. */
export const Girl = memo(function Girl({ speedRef, poseRef, castShadow = true }: GirlProps) {
  const figure = useMemo(() => storyFigure(castShadow), [castShadow])
  const phase = useRef(0)
  const walking = useRef(0)
  const running = useRef(0)
  const up = useRef(0)
  const heading = useRef(runtime.playerFacing)
  const turning = useRef(0)

  useEffect(
    () => () => {
      figure.root.traverse((node) => {
        if (node instanceof THREE.Mesh) node.geometry.dispose()
      })
    },
    [figure],
  )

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
    figure.pose(state.clock.elapsedTime, phase.current, walking.current, running.current, undefined, {
      stride: stride(speed),
      turn: turning.current,
    })
    figure.head.rotation.x += up.current * 0.5
    runtime.posing?.(figure, dt, state.clock.elapsedTime)
  })

  // The figure is modelled facing -Z; the story faces +Z.
  return (
    <group name="girl" rotation={[0, Math.PI, 0]} scale={SCALE}>
      <primitive object={figure.root} />
    </group>
  )
})
