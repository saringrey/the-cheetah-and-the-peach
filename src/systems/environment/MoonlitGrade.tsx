import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { BlendFunction, Effect } from 'postprocessing'
import { runtime } from '../../store/runtime'
import { useGame } from '../../store/gameStore'
import { clamp, damp } from '../../utils/math'

const fragmentShader = /* glsl */ `
  uniform float uBrightness;
  uniform float uContrast;
  uniform vec2 uMotionVec;
  uniform float uMotionRadial;
  uniform float uNumbness;
  uniform vec2 uSunScreen;
  uniform float uGodRayWeight;
  uniform vec3 uGodRayColor;
  uniform float uMemoryGlitch;
  uniform float uMemoryFlashback;
  uniform float uWhiteLoveLight;

  void mainImage(
    const in vec4 inputColor,
    const in vec2 uv,
    out vec4 outputColor
  ) {
    float memGlitch = clamp(uMemoryGlitch, 0.0, 1.0);
    float flash = clamp(uMemoryFlashback, 0.0, 1.0);
    float love = clamp(uWhiteLoveLight, 0.0, 1.0);
    float loveBloom = smoothstep(0.0, 0.65, love);
    float lovePure = smoothstep(0.42, 0.98, love);

    // Horizontal RGB chromatic glitch tear during memory flashback transitions.
    vec2 sampleUv = uv;
    float tearBand = 0.0;
    if (memGlitch > 0.005) {
      float band = floor(uv.y * 44.0 + floor(time * 28.0) * 3.17);
      float bandRand = fract(sin(band * 91.345) * 43758.5453);
      tearBand = step(0.56, bandRand);
      float tearOffset = (bandRand - 0.5) * 0.062 * memGlitch * tearBand;
      sampleUv.x = clamp(sampleUv.x + tearOffset, 0.001, 0.999);
    }

    // Subtle Unreal-style 180-shutter directional + radial velocity motion blur.
    vec2 dirBlur = uMotionVec + (sampleUv - 0.5) * uMotionRadial;
    float blurLen = length(dirBlur);
    vec3 source = memGlitch > 0.005
      ? max(texture2D(inputBuffer, sampleUv).rgb, vec3(0.0))
      : max(inputColor.rgb, vec3(0.0));
    if (blurLen > 0.00018) {
      vec3 accum = source * 0.36;
      accum += max(texture2D(inputBuffer, clamp(sampleUv - dirBlur * 0.45, vec2(0.001), vec2(0.999))).rgb, vec3(0.0)) * 0.24;
      accum += max(texture2D(inputBuffer, clamp(sampleUv + dirBlur * 0.45, vec2(0.001), vec2(0.999))).rgb, vec3(0.0)) * 0.24;
      accum += max(texture2D(inputBuffer, clamp(sampleUv - dirBlur * 0.95, vec2(0.001), vec2(0.999))).rgb, vec3(0.0)) * 0.08;
      accum += max(texture2D(inputBuffer, clamp(sampleUv + dirBlur * 0.95, vec2(0.001), vec2(0.999))).rgb, vec3(0.0)) * 0.08;
      source = accum;
    }

    if (memGlitch > 0.005) {
      float rgbShift = (0.0045 + 0.0115 * abs(uv.y - 0.5) + 0.008 * tearBand) * memGlitch;
      float rCh = max(texture2D(inputBuffer, clamp(sampleUv + vec2(rgbShift, 0.0), vec2(0.001), vec2(0.999))).r, 0.0);
      float bCh = max(texture2D(inputBuffer, clamp(sampleUv - vec2(rgbShift, 0.0), vec2(0.001), vec2(0.999))).b, 0.0);
      float scan = 0.92 + 0.08 * sin(uv.y * 420.0 + time * 64.0);
      source = mix(source, vec3(rCh, source.g, bCh) * scan, clamp(memGlitch * 0.92, 0.0, 1.0));
      source += vec3(0.16, 0.14, 0.12) * tearBand * memGlitch * 0.24;
    }

    // Subtle tear-blur / chemical dissociation ghosting along peripheral edges when numb.
    float numb = clamp(uNumbness, 0.0, 1.0);
    if (numb > 0.01) {
      float edgeDist = smoothstep(0.18, 0.78, length(uv - 0.5));
      float ghostShift = numb * (0.0022 + 0.0042 * edgeDist) * (0.65 + 0.35 * sin(time * 1.4));
      vec2 radialDir = normalize(uv - 0.5 + vec2(0.0001));
      vec3 ghostA = max(texture2D(inputBuffer, clamp(sampleUv + radialDir * ghostShift, vec2(0.001), vec2(0.999))).rgb, vec3(0.0));
      vec3 ghostB = max(texture2D(inputBuffer, clamp(sampleUv - radialDir * ghostShift * 0.8, vec2(0.001), vec2(0.999))).rgb, vec3(0.0));
      source = mix(source, (source + ghostA + ghostB) / 3.0, numb * (0.28 + 0.36 * edgeDist));
    }

    // Distinguish sunlit golden-hour chapters and memory flashbacks from deep moonlit chapters.
    float dayWarmth = max(smoothstep(-0.045, -0.015, uBrightness), max(flash * 0.95, loveBloom * 0.9));

    // A restrained film S-curve. Keeps a tiny shadow toe while giving darks
    // and highlights rich painterly separation without clipping either end.
    float gamma = 0.97;
    float gain = clamp(0.935 + uBrightness + flash * 0.08 + loveBloom * 0.12, 0.79, 1.12);
    vec3 base = clamp(pow(source, vec3(gamma)) * gain, 0.0, 1.0);
    vec3 sCurve = base * base * (3.0 - 2.0 * base);
    float contrastMix = clamp(uContrast * 0.82, 0.0, 0.34);
    vec3 graded = mix(base, sCurve, contrastMix);

    // A soft shoulder + ACES-inspired highlight roll-off contains sunset peaks and fog highlights.
    graded /= 1.0 + graded * (0.04 + uContrast * 0.075);
    float prePeak = max(graded.r, max(graded.g, graded.b));
    vec3 acesRoll = (graded * (2.51 * graded + 0.03)) / (graded * (2.43 * graded + 0.59) + 0.14);
    graded = mix(graded, clamp(acesRoll, 0.0, 1.0), smoothstep(0.56, 1.05, prePeak) * 0.36 * (1.0 - loveBloom * 0.55));

    // Adaptive split-tone: velvety sapphire-indigo shadows against warm golden
    // practicals at night; cool slate shadows against sunlit honey-amber in autumn;
    // warm golden nostalgia split-tone during memory flashbacks.
    float luminance = dot(graded, vec3(0.2126, 0.7152, 0.0722));
    float shadowMask = 1.0 - smoothstep(0.07, 0.5, luminance);
    vec3 hiTone = mix(vec3(1.04, 1.002, 0.962), vec3(1.055, 1.012, 0.945), dayWarmth);
    vec3 shTone = mix(vec3(0.925, 0.985, 1.075), vec3(0.955, 0.972, 1.042), dayWarmth);
    if (flash > 0.005) {
      hiTone = mix(hiTone, vec3(1.16, 1.03, 0.80), flash * 0.72);
      shTone = mix(shTone, vec3(1.07, 0.93, 0.76), flash * 0.65);
    }
    if (loveBloom > 0.001) {
      hiTone = mix(hiTone, vec3(1.08, 1.045, 0.985), loveBloom * 0.75);
      shTone = mix(shTone, vec3(1.06, 1.015, 0.955), loveBloom * 0.72);
    }
    vec3 splitTone = mix(hiTone, shTone, shadowMask);
    graded = max(graded * splitTone, vec3(0.0));
    if (flash > 0.005) {
      float edgeWarm = smoothstep(0.18, 0.85, length(uv - 0.5));
      graded += vec3(0.055, 0.034, 0.011) * flash * shadowMask;
      graded += vec3(0.075, 0.045, 0.014) * flash * (1.0 - edgeWarm * 0.45);
    }
    if (loveBloom > 0.001) {
      graded += vec3(0.085, 0.076, 0.064) * loveBloom * (0.45 + 0.55 * shadowMask);
      graded *= 1.0 + loveBloom * 0.24;
    }

    // 8-tap radial screen-space crepuscular god-ray scattering toward uSunScreen.
    float rayWeight = clamp(uGodRayWeight, 0.0, 1.0);
    if (rayWeight > 0.004) {
      vec2 toSun = uSunScreen - sampleUv;
      float sunDist = length(toSun);
      vec2 rayStep = (toSun / max(sunDist, 0.001)) * min(sunDist, 0.58) / 8.0;
      vec2 rayUv = sampleUv;
      float decay = 1.0;
      vec3 rayAccum = vec3(0.0);
      for (int i = 0; i < 8; i++) {
        rayUv += rayStep;
        vec3 tap = max(texture2D(inputBuffer, clamp(rayUv, vec2(0.001), vec2(0.999))).rgb, vec3(0.0));
        float tapLuma = dot(tap, vec3(0.2126, 0.7152, 0.0722));
        float skyMask = smoothstep(0.24, 0.74, tapLuma);
        rayAccum += tap * skyMask * decay;
        decay *= 0.84;
      }
      float angularFalloff = exp(-sunDist * 1.38);
      vec3 crepuscular = (rayAccum / 8.0) * uGodRayColor * rayWeight * (0.42 + 0.92 * angularFalloff);
      graded += crepuscular * 0.78;
    }

    // Dual-radius optical halation + specular glint bloom on spotlights, rain droplets,
    // lantern cores, and sunlit flower petals.
    vec2 haloStep = texelSize * 2.6;
    vec2 wideStep = texelSize * 6.4;
    vec3 h0 = max(texture2D(inputBuffer, clamp(sampleUv + vec2( haloStep.x,  haloStep.y), vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
    vec3 h1 = max(texture2D(inputBuffer, clamp(sampleUv + vec2(-haloStep.x,  haloStep.y), vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
    vec3 h2 = max(texture2D(inputBuffer, clamp(sampleUv + vec2( haloStep.x, -haloStep.y), vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
    vec3 h3 = max(texture2D(inputBuffer, clamp(sampleUv + vec2(-haloStep.x, -haloStep.y), vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
    vec3 w0 = max(texture2D(inputBuffer, clamp(sampleUv + vec2( wideStep.x,  0.0), vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
    vec3 w1 = max(texture2D(inputBuffer, clamp(sampleUv + vec2(-wideStep.x,  0.0), vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
    vec3 w2 = max(texture2D(inputBuffer, clamp(sampleUv + vec2( 0.0,  wideStep.y), vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
    vec3 w3 = max(texture2D(inputBuffer, clamp(sampleUv + vec2( 0.0, -wideStep.y), vec2(0.0), vec2(1.0))).rgb, vec3(0.0));
    vec3 haloAvg = (h0 + h1 + h2 + h3) * 0.25;
    vec3 wideAvg = (w0 + w1 + w2 + w3) * 0.25;
    float haloPeak = max(haloAvg.r, max(haloAvg.g, haloAvg.b));
    float widePeak = max(wideAvg.r, max(wideAvg.g, wideAvg.b));
    float haloThresh = max(0.18, 0.60 - flash * 0.14 - loveBloom * 0.40);
    float wideThresh = max(0.22, 0.66 - flash * 0.16 - loveBloom * 0.42);
    float haloMask = smoothstep(haloThresh, 1.05 - loveBloom * 0.22, haloPeak);
    float wideMask = smoothstep(wideThresh, 1.10 - loveBloom * 0.22, widePeak);
    vec3 glintTint = mix(vec3(1.05, 0.97, 0.89), vec3(1.09, 1.00, 0.84), dayWarmth);
    vec3 loveHaloTint = mix(glintTint, vec3(1.05, 1.01, 0.93), loveBloom);
    float haloBoost = 1.0 + flash * 0.55 + loveBloom * 1.95;
    graded += (haloAvg * loveHaloTint * haloMask * 0.115 + wideAvg * loveHaloTint * wideMask * 0.075) * haloBoost;
    if (loveBloom > 0.001) {
      vec3 midBloom = (haloAvg + wideAvg) * 0.5;
      graded += midBloom * vec3(1.04, 1.005, 0.935) * loveBloom * 0.34;
    }

    float pixelPeak = max(graded.r, max(graded.g, graded.b));
    graded += graded * loveHaloTint * (smoothstep(0.68 - loveBloom * 0.28, 0.98, pixelPeak) * (0.055 + loveBloom * 0.12));
    // Gentle post-bloom shoulder to keep god-rays and sunset coronas silky.
    graded = graded / (1.0 + max(graded - vec3(0.84), vec3(0.0)) * (0.42 * (1.0 - lovePure)));

    // Preserve a sliver of luminous atmospheric depth in the deepest shadows so
    // silhouettes remain sculptural rather than crushing to flat black.
    float deepToe = 1.0 - smoothstep(0.0, 0.075, luminance);
    graded += mix(vec3(0.004, 0.006, 0.011), vec3(0.008, 0.005, 0.004), dayWarmth) * deepToe;

    // Vibrance, not saturation: only muted values are nudged toward their own
    // hue, keeping foliage, sapphire skies, and lantern pools rich without clipping.
    float postLuma = dot(graded, vec3(0.2126, 0.7152, 0.0722));
    float chroma = max(graded.r, max(graded.g, graded.b)) - min(graded.r, min(graded.g, graded.b));
    float vib = mix(0.18, 0.25, dayWarmth) * (1.0 - smoothstep(0.0, 0.46, chroma)) * (1.0 - lovePure * 0.7);
    graded = clamp(mix(vec3(postLuma), graded, 1.0 + vib), 0.0, 1.0);

    // Apply subtle sickly cold numbness desaturation at the vignette ring when active.
    if (numb > 0.01 && flash < 0.25 && love < 0.15) {
      float lumN = dot(graded, vec3(0.2126, 0.7152, 0.0722));
      float outerMask = smoothstep(0.28, 0.82, length(uv - 0.5));
      graded = mix(graded, vec3(lumN * 0.86, lumN * 0.92, lumN * 1.04), numb * outerMask * 0.45 * (1.0 - flash * 4.0));
    }

    // Fine, luma-weighted film grain. Night fog is a field of near-flat dark
    // gradients, which 8-bit panels band visibly; a whisper of animated grain
    // dissolves the banding and gives the air a film texture.
    float grain = fract(sin(dot(uv, vec2(12.9898, 78.233)) * 4375.85 + time * 57.0) * 43758.5453);
    graded += (grain - 0.5) * 0.014 * (1.0 - smoothstep(0.0, 0.6, postLuma)) * (1.0 - lovePure);

    if (love > 0.001) {
      float radialLove = 1.0 - smoothstep(0.14, 0.96, length(uv - 0.5)) * 0.24;
      float pureMix = clamp(lovePure * (0.86 + 0.14 * radialLove) + smoothstep(0.88, 0.985, love) * 0.14, 0.0, 1.0);
      graded = mix(graded, vec3(1.0, 0.994, 0.985), pureMix);
    }

    outputColor = vec4(max(graded, vec3(0.0)), inputColor.a);
  }
`

class MoonlitGradeEffect extends Effect {
  constructor() {
    super('MoonlitGradeEffect', fragmentShader, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ['uBrightness', new THREE.Uniform(-0.05)],
        ['uContrast', new THREE.Uniform(0.2)],
        ['uMotionVec', new THREE.Uniform(new THREE.Vector2(0, 0))],
        ['uMotionRadial', new THREE.Uniform(0)],
        ['uNumbness', new THREE.Uniform(0)],
        ['uSunScreen', new THREE.Uniform(new THREE.Vector2(0.5, 0.5))],
        ['uGodRayWeight', new THREE.Uniform(0)],
        ['uGodRayColor', new THREE.Uniform(new THREE.Color('#ffd39b'))],
        ['uMemoryGlitch', new THREE.Uniform(0)],
        ['uMemoryFlashback', new THREE.Uniform(0)],
        ['uWhiteLoveLight', new THREE.Uniform(0)],
      ]),
    })
  }

  setGrade(brightness: number, contrast: number) {
    this.uniforms.get('uBrightness')!.value = brightness
    this.uniforms.get('uContrast')!.value = contrast
  }

  setOptics(vx: number, vy: number, radial: number, numbness: number) {
    ;(this.uniforms.get('uMotionVec')!.value as THREE.Vector2).set(vx, vy)
    this.uniforms.get('uMotionRadial')!.value = radial
    this.uniforms.get('uNumbness')!.value = numbness
  }

  setAtmosphere(
    sunU: number,
    sunV: number,
    godRayWeight: number,
    godRayColor: THREE.Color,
    memoryGlitch: number,
    memoryFlashback: number,
    whiteLoveLight: number,
  ) {
    ;(this.uniforms.get('uSunScreen')!.value as THREE.Vector2).set(sunU, sunV)
    this.uniforms.get('uGodRayWeight')!.value = godRayWeight
    ;(this.uniforms.get('uGodRayColor')!.value as THREE.Color).copy(godRayColor)
    this.uniforms.get('uMemoryGlitch')!.value = memoryGlitch
    this.uniforms.get('uMemoryFlashback')!.value = memoryFlashback
    this.uniforms.get('uWhiteLoveLight')!.value = whiteLoveLight
  }
}

function smoothstep01(x: number): number {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}

interface MoonlitGradeProps {
  brightness: number
  contrast: number
}

/**
 * One fused Unreal-tier postprocessing effect: S-curve contrast, split-tone grade,
 * screen-space crepuscular god-rays, filmic ACES highlight roll-off, camera-velocity
 * motion blur, dual-radius halation glints, memory glitch/flashback split-tone,
 * chemical dissociation edge blur, and film grain dithering with zero extra render passes.
 */
export function MoonlitGrade({ brightness, contrast }: MoonlitGradeProps) {
  const effect = useMemo(() => new MoonlitGradeEffect(), [])
  const camera = useThree((s) => s.camera)

  const prevPos = useRef(new THREE.Vector3())
  const prevFwd = useRef(new THREE.Vector3(0, 0, -1))
  const curFwd = useRef(new THREE.Vector3(0, 0, -1))
  const curRight = useRef(new THREE.Vector3(1, 0, 0))
  const curUp = useRef(new THREE.Vector3(0, 1, 0))
  const camDelta = useRef(new THREE.Vector3())
  const sunDirN = useRef(new THREE.Vector3(0.4, 0.35, -0.6).normalize())
  const sunProjected = useRef(new THREE.Vector3())
  const smoothVec = useRef(new THREE.Vector2())
  const smoothRadial = useRef(0)
  const seeded = useRef(false)

  useLayoutEffect(() => {
    effect.setGrade(brightness, contrast)
  }, [brightness, contrast, effect])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const st = useGame.getState()
    const reduce = st.settings.reduceMotion

    camera.getWorldDirection(curFwd.current)

    // Project camera.position + runtime.keySunDir * 120 into normalized screen UV [0..1].
    if (runtime.keySunDir.lengthSq() > 1e-6) {
      sunDirN.current.copy(runtime.keySunDir).normalize()
    } else {
      sunDirN.current.set(0, 1, 0)
    }
    const facingDot = curFwd.current.dot(sunDirN.current)
    const facingWeight = smoothstep01((facingDot - 0.02) / 0.62)
    let sunU = 0.5
    let sunV = 0.5
    let godRayWeight = 0
    if (facingWeight > 0.001) {
      sunProjected.current
        .copy(camera.position)
        .addScaledVector(sunDirN.current, 120)
        .project(camera)
      sunU = sunProjected.current.x * 0.5 + 0.5
      sunV = sunProjected.current.y * 0.5 + 0.5
      const radialDist = Math.hypot(sunU - 0.5, sunV - 0.5)
      const offscreenFade = 1 - smoothstep01((radialDist - 0.65) / 0.85)
      sunU = clamp(sunU, -0.45, 1.45)
      sunV = clamp(sunV, -0.45, 1.45)
      godRayWeight = facingWeight * offscreenFade * clamp(runtime.godRayStrength, 0, 1)
    }
    effect.setAtmosphere(
      sunU,
      sunV,
      godRayWeight,
      runtime.keySunColor,
      reduce ? runtime.memoryGlitch * 0.35 : runtime.memoryGlitch,
      runtime.memoryFlashback,
      clamp(runtime.whiteLoveLight, 0, 1),
    )

    if (!seeded.current || rawDt > 0.12 || prevPos.current.distanceToSquared(camera.position) > 16) {
      prevPos.current.copy(camera.position)
      prevFwd.current.copy(curFwd.current)
      smoothVec.current.set(0, 0)
      smoothRadial.current = 0
      seeded.current = true
      effect.setOptics(0, 0, 0, reduce ? 0 : runtime.numbness)
      return
    }

    if (reduce || st.phase !== 'playing') {
      smoothVec.current.set(0, 0)
      smoothRadial.current = 0
      prevPos.current.copy(camera.position)
      prevFwd.current.copy(curFwd.current)
      effect.setOptics(0, 0, 0, reduce ? 0 : runtime.numbness)
      return
    }

    // Build camera basis so linear & angular motion project onto screen UV velocity.
    curRight.current.crossVectors(curFwd.current, camera.up).normalize()
    curUp.current.crossVectors(curRight.current, curFwd.current).normalize()

    camDelta.current.subVectors(camera.position, prevPos.current)
    const invDt = 1 / Math.max(dt, 0.008)
    const moveRight = camDelta.current.dot(curRight.current) * invDt
    const moveFwd = camDelta.current.dot(curFwd.current) * invDt

    // Angular whip velocity from camera forward direction change.
    const dFwdX = curFwd.current.dot(curRight.current) - prevFwd.current.dot(curRight.current)
    const dFwdY = curFwd.current.dot(curUp.current) - prevFwd.current.dot(curUp.current)

    const targetVx = clamp(dFwdX * invDt * 0.0011 + moveRight * 0.00032, -0.0042, 0.0042)
    const targetVy = clamp(-dFwdY * invDt * 0.0011, -0.0032, 0.0032)
    const targetRadial = clamp(moveFwd * 0.00038, -0.0028, 0.0028)

    smoothVec.current.x = damp(smoothVec.current.x, targetVx, 14, dt)
    smoothVec.current.y = damp(smoothVec.current.y, targetVy, 14, dt)
    smoothRadial.current = damp(smoothRadial.current, targetRadial, 14, dt)

    prevPos.current.copy(camera.position)
    prevFwd.current.copy(curFwd.current)
    effect.setOptics(smoothVec.current.x, smoothVec.current.y, smoothRadial.current, runtime.numbness)
  })

  useEffect(() => () => effect.dispose(), [effect])

  return <primitive object={effect} dispose={null} />
}
