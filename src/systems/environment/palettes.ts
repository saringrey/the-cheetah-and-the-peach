import * as THREE from 'three'
import type { ChapterId } from '../../types'

/**
 * One palette per region. Every scene pulls its sky, fog, light colors and
 * ground tones from here, which is what keeps the regions distinct but related.
 */
export interface Palette {
  /** Sky dome: horizon → zenith. */
  skyHorizon: string
  skyZenith: string
  /** A warm band just above the horizon, in the sun's direction. */
  skyGlow: string
  fog: string
  fogNear: number
  fogFar: number
  sun: string
  sunIntensity: number
  /** Direction the key light comes from. Normalized on use. */
  sunDir: [number, number, number]
  /** Hemisphere sky/ground bounce. */
  ambientSky: string
  ambientGround: string
  ambientIntensity: number
  /** Base terrain tones. */
  groundA: string
  groundB: string
  /** Path / trail color. */
  path: string
  foliageA: string
  foliageB: string
  /** Emissive accents: lanterns, fireflies, windows. */
  accentWarm: string
  accentCool: string
  /** Post-processing. */
  bloomIntensity: number
  saturation: number
  /** ACES exposure for this chapter. Night scenes need different lift than interiors. */
  exposure: number
  /** Edge falloff. Kept per chapter so darkness frames detail instead of erasing it. */
  vignette: number
  /** Subtle final grade; restrained so emissive story beats keep their color. */
  brightness?: number
  contrast?: number
}

export const PALETTES: Record<ChapterId, Palette> = {
  // Moonlit night: a cool key light so the land still reads, with all the warmth
  // coming from the cottage windows and the lanterns.
  // The menu is the darkest thing in the game on purpose: the constellations
  // over the title have to be the brightest points on screen, and they only
  // read that way if the world behind them is nearly out. Ground and foliage
  // are pulled down much harder than the sky, so the horizon still separates.
  title: {
    // The horizon stays lifted even though everything under it is crushed: a
    // visible skyline is what keeps "dark" from becoming "off". The hills read as
    // silhouette against it, which is more atmospheric than any amount of fill
    // light on the meadow would be.
    skyHorizon: '#18203c',
    skyZenith: '#030614',
    skyGlow: '#2c3d62',
    fog: '#0a0f1d',
    fogNear: 4,
    fogFar: 48,
    sun: '#a8c6f2',
    sunIntensity: 0.36,
    sunDir: [-0.42, 0.62, 0.5],
    ambientSky: '#213054',
    ambientGround: '#0a0b12',
    ambientIntensity: 0.2,
    groundA: '#1a231c',
    groundB: '#101813',
    path: '#36302b',
    foliageA: '#16261a',
    foliageB: '#0d1911',
    accentWarm: '#ffbe78',
    accentCool: '#94b8ea',
    bloomIntensity: 1.24,
    saturation: -0.1,
    exposure: 0.6,
    vignette: 0.84,
    brightness: -0.075,
    contrast: 0.24,
  },

  // Firelight with a blizzard at the window. The key comes from the hearth side
  // and the only cold thing in the room is the glass.
  cabin: {
    skyHorizon: '#090e1c',
    skyZenith: '#02040b',
    skyGlow: '#0f182a',
    fog: '#060912',
    fogNear: 9,
    fogFar: 30,
    sun: '#ffb974',
    sunIntensity: 0.18,
    sunDir: [-0.5, 0.8, 0.46],
    ambientSky: '#282235',
    ambientGround: '#1e120c',
    ambientIntensity: 0.105,
    groundA: '#181a24',
    groundB: '#11141c',
    path: '#524033',
    foliageA: '#1d2d24',
    foliageB: '#13201a',
    accentWarm: '#ffb464',
    accentCool: '#a4d0f8',
    bloomIntensity: 1.28,
    saturation: -0.08,
    exposure: 0.56,
    vignette: 0.76,
    brightness: -0.08,
    contrast: 0.24,
  },

  // Crisp golden autumn morning outside the log cabin: burnt-amber & crimson
  // canopies, cobalt morning zenith, low honey sunbeams, warm mist in the hollows.
  cottage: {
    skyHorizon: '#e59452',
    skyZenith: '#214472',
    skyGlow: '#ffd086',
    fog: '#966d4e',
    fogNear: 14,
    fogFar: 74,
    sun: '#ffd898',
    sunIntensity: 1.24,
    sunDir: [0.58, 0.42, 0.69],
    ambientSky: '#879cb8',
    ambientGround: '#543520',
    ambientIntensity: 0.5,
    groundA: '#644d2a',
    groundB: '#44321c',
    path: '#94714c',
    foliageA: '#c94520',
    foliageB: '#e8a22c',
    accentWarm: '#ffc274',
    accentCool: '#a4cee6',
    bloomIntensity: 1.08,
    saturation: 0.14,
    exposure: 0.84,
    vignette: 0.46,
    brightness: -0.01,
    contrast: 0.18,
  },

  // Ty Warner Park in dim golden-hour autumn: burnished gold skies, low SE sunset
  // rays, warm park lanterns, golden-olive lawns, and the big hill in evening glow.
  town: {
    skyHorizon: '#e89c36',
    skyZenith: '#54391f',
    skyGlow: '#ffd468',
    fog: '#8c6234',
    fogNear: 56,
    fogFar: 305,
    sun: '#ffcf6e',
    sunIntensity: 0.68,
    sunDir: [0.74, 0.21, 0.64],
    ambientSky: '#a67c44',
    ambientGround: '#322011',
    ambientIntensity: 0.35,
    groundA: '#6b7736',
    groundB: '#4c5928',
    path: '#94836e',
    foliageA: '#c64622',
    foliageB: '#e89d2c',
    accentWarm: '#ffb358',
    accentCool: '#6ec4be',
    bloomIntensity: 1.24,
    saturation: 0.12,
    exposure: 0.7,
    vignette: 0.56,
    brightness: -0.038,
    contrast: 0.2,
  },

  // Level 3: Lombard / Glen Ellyn in the dark storm — pitch-black oppressive night,
  // swallowing fog, wet black asphalt, cold spotlight pools, and numb isolation.
  stormRoad: {
    skyHorizon: '#080c14',
    skyZenith: '#010206',
    skyGlow: '#0e1522',
    fog: '#04070c',
    fogNear: 3.2,
    fogFar: 25,
    sun: '#6b85a8',
    sunIntensity: 0.06,
    sunDir: [-0.46, 0.54, 0.7],
    ambientSky: '#111926',
    ambientGround: '#040609',
    ambientIntensity: 0.068,
    groundA: '#13181d',
    groundB: '#0c1015',
    path: '#141920',
    foliageA: '#0f1617',
    foliageB: '#090f10',
    accentWarm: '#d98d62',
    accentCool: '#7b9ab8',
    bloomIntensity: 1.32,
    saturation: -0.24,
    exposure: 0.56,
    vignette: 0.86,
    brightness: -0.095,
    contrast: 0.28,
  },

  // Deep velvety emerald-sapphire woodland, silver canopy gaps, firefly gold.
  forest: {
    skyHorizon: '#122236',
    skyZenith: '#030a14',
    skyGlow: '#214254',
    fog: '#0a181e',
    fogNear: 4,
    fogFar: 26,
    sun: '#98bce8',
    sunIntensity: 0.4,
    sunDir: [-0.42, 0.62, 0.66],
    ambientSky: '#214554',
    ambientGround: '#0d1610',
    ambientIntensity: 0.25,
    groundA: '#1d321c',
    groundB: '#112114',
    path: '#574c37',
    foliageA: '#1a3a1e',
    foliageB: '#0f2717',
    accentWarm: '#ffc868',
    accentCool: '#68dad0',
    bloomIntensity: 1.3,
    saturation: -0.08,
    exposure: 0.69,
    vignette: 0.58,
    brightness: -0.05,
    contrast: 0.21,
  },

  // 4:12 a.m. after the storm: silver-indigo, everything wet, a thread of rose
  // along the horizon where the night has not quite let go.
  afterRain: {
    skyHorizon: '#2a3050',
    skyZenith: '#050818',
    skyGlow: '#5a4a6a',
    fog: '#10162a',
    fogNear: 7,
    fogFar: 52,
    sun: '#a9bfe6',
    sunIntensity: 0.3,
    sunDir: [-0.6, 0.2, -0.7],
    ambientSky: '#2b3a6a',
    ambientGround: '#111d28',
    ambientIntensity: 0.24,
    groundA: '#1f3a38',
    groundB: '#142a2c',
    path: '#4e4a4c',
    foliageA: '#244a42',
    foliageB: '#183630',
    accentWarm: '#ffc27a',
    accentCool: '#9fc0e8',
    bloomIntensity: 1.2,
    saturation: -0.1,
    exposure: 0.66,
    vignette: 0.64,
    brightness: -0.055,
    contrast: 0.22,
  },

  // Inside a fracturing memory buffer: phosphor-cyan and crimson glitch over a
  // dark indigo void, with warm champagne-peach where the memory still holds.
  signalDecay: {
    skyHorizon: '#1b1a4a',
    skyZenith: '#04051a',
    skyGlow: '#6a3a6e',
    fog: '#0c0e2c',
    fogNear: 6,
    fogFar: 54,
    sun: '#7fe8ee',
    sunIntensity: 0.34,
    sunDir: [0.5, 0.55, -0.45],
    ambientSky: '#27397a',
    ambientGround: '#1a0f2e',
    ambientIntensity: 0.2,
    groundA: '#152a4a',
    groundB: '#0e1a36',
    path: '#3a3a64',
    foliageA: '#2a4a8a',
    foliageB: '#5a1f4a',
    accentWarm: '#ffb877',
    accentCool: '#5ce1e6',
    bloomIntensity: 1.3,
    saturation: -0.14,
    exposure: 0.64,
    vignette: 0.74,
    brightness: -0.065,
    contrast: 0.25,
  },

  // Velvety sapphire river moonlight with silver mist and warm amber lanterns.
  crossing: {
    skyHorizon: '#1a2342',
    skyZenith: '#040819',
    skyGlow: '#2e466a',
    fog: '#131d36',
    fogNear: 6,
    fogFar: 38,
    sun: '#a2c4f2',
    sunIntensity: 0.4,
    sunDir: [0.72, 0.24, -0.55],
    ambientSky: '#2d3f72',
    ambientGround: '#122029',
    ambientIntensity: 0.26,
    groundA: '#223b32',
    groundB: '#152a23',
    path: '#605445',
    foliageA: '#295440',
    foliageB: '#183b2e',
    accentWarm: '#ffb474',
    accentCool: '#8ee0e8',
    bloomIntensity: 1.28,
    saturation: -0.08,
    exposure: 0.68,
    vignette: 0.6,
    brightness: -0.055,
    contrast: 0.21,
  },

  // Deep royal indigo-violet high country with a crisp silver moon key.
  mountain: {
    skyHorizon: '#1c1d3e',
    skyZenith: '#040618',
    skyGlow: '#393660',
    fog: '#131630',
    // Pushed out from 52. The massif is one huge unlit mass and a near fog plane
    // swallowed the whole silhouette, so the mountain read as a black hole rather
    // than as rock.
    fogNear: 10,
    fogFar: 64,
    sun: '#aec6f6',
    sunIntensity: 0.46,
    sunDir: [0.78, 0.14, -0.6],
    // Moonlight has to do all the modelling up here: there are no practicals on a
    // mountainside and nothing warm to fall back on, so the ambient carries the
    // rock. Raised from 0.32 — below about 0.45 the cliffs stop being shapes.
    ambientSky: '#304075',
    ambientGround: '#181724',
    ambientIntensity: 0.3,
    groundA: '#333935',
    groundB: '#232826',
    path: '#736c62',
    foliageA: '#2f4a36',
    foliageB: '#203729',
    accentWarm: '#ffb678',
    accentCool: '#a8beee',
    bloomIntensity: 1.26,
    saturation: -0.08,
    exposure: 0.7,
    vignette: 0.62,
    brightness: -0.05,
    contrast: 0.21,
  },

  // Desaturating fantasy → roadside green, asphalt, streetlight amber, dusk blue.
  transition: {
    skyHorizon: '#161b34',
    skyZenith: '#040714',
    skyGlow: '#2c3656',
    fog: '#10182b',
    fogNear: 6,
    fogFar: 38,
    sun: '#9cb6e2',
    sunIntensity: 0.34,
    sunDir: [0.6, 0.5, -0.62],
    ambientSky: '#29365e',
    ambientGround: '#14171e',
    ambientIntensity: 0.23,
    groundA: '#313c2f',
    groundB: '#232d24',
    path: '#4e5052',
    foliageA: '#2a3f2c',
    foliageB: '#1c2f1f',
    accentWarm: '#ffb45c',
    accentCool: '#95a6cc',
    bloomIntensity: 1.22,
    saturation: -0.1,
    exposure: 0.68,
    vignette: 0.6,
    brightness: -0.055,
    contrast: 0.21,
  },

  // Eerie, luminous dusk sunset: molten coral-amber horizon, rose-violet twilight
  // zenith, mossy green takeover, and low sunset rays across the white Corolla.
  parkingLot: {
    skyHorizon: '#df6838',
    skyZenith: '#181e36',
    skyGlow: '#ff9d56',
    fog: '#322431',
    fogNear: 18,
    fogFar: 84,
    sun: '#ff9e54',
    sunIntensity: 1.48,
    sunDir: [-0.62, 0.2, -0.76],
    ambientSky: '#7e5a78',
    ambientGround: '#1e271b',
    ambientIntensity: 0.36,
    groundA: '#283c20',
    groundB: '#1c2b17',
    path: '#344026',
    foliageA: '#2d4d24',
    foliageB: '#1d3619',
    accentWarm: '#ffad58',
    accentCool: '#9cb4d8',
    bloomIntensity: 1.18,
    saturation: 0.08,
    exposure: 0.82,
    vignette: 0.48,
    brightness: -0.028,
    contrast: 0.24,
  },

  ending: {
    skyHorizon: '#101526',
    skyZenith: '#02040d',
    skyGlow: '#242a42',
    fog: '#0c1222',
    fogNear: 6,
    fogFar: 38,
    sun: '#98b2dc',
    sunIntensity: 0.23,
    sunDir: [0.55, 0.5, -0.66],
    ambientSky: '#243054',
    ambientGround: '#0f1218',
    ambientIntensity: 0.2,
    groundA: '#282c33',
    groundB: '#1e2228',
    path: '#32353c',
    foliageA: '#263425',
    foliageB: '#19251a',
    accentWarm: '#ffbe7a',
    accentCool: '#93a9cc',
    bloomIntensity: 1.25,
    saturation: -0.12,
    exposure: 0.65,
    vignette: 0.7,
    brightness: -0.065,
    contrast: 0.22,
  },
}

const cache = new Map<string, THREE.Color>()
/** Colors are looked up constantly; cache the parse. */
export function color(hex: string): THREE.Color {
  let c = cache.get(hex)
  if (!c) {
    c = new THREE.Color(hex)
    cache.set(hex, c)
  }
  return c
}

/** Blend two palettes — used by the fantasy→reality transition. */
export function mixPalette(a: Palette, b: Palette, t: number): Palette {
  const ca = new THREE.Color()
  const cb = new THREE.Color()
  const mixHex = (x: string, y: string) => {
    ca.set(x)
    cb.set(y)
    return '#' + ca.lerp(cb, t).getHexString()
  }
  const mixNum = (x: number, y: number) => x + (y - x) * t
  return {
    skyHorizon: mixHex(a.skyHorizon, b.skyHorizon),
    skyZenith: mixHex(a.skyZenith, b.skyZenith),
    skyGlow: mixHex(a.skyGlow, b.skyGlow),
    fog: mixHex(a.fog, b.fog),
    fogNear: mixNum(a.fogNear, b.fogNear),
    fogFar: mixNum(a.fogFar, b.fogFar),
    sun: mixHex(a.sun, b.sun),
    sunIntensity: mixNum(a.sunIntensity, b.sunIntensity),
    sunDir: [
      mixNum(a.sunDir[0], b.sunDir[0]),
      mixNum(a.sunDir[1], b.sunDir[1]),
      mixNum(a.sunDir[2], b.sunDir[2]),
    ],
    ambientSky: mixHex(a.ambientSky, b.ambientSky),
    ambientGround: mixHex(a.ambientGround, b.ambientGround),
    ambientIntensity: mixNum(a.ambientIntensity, b.ambientIntensity),
    groundA: mixHex(a.groundA, b.groundA),
    groundB: mixHex(a.groundB, b.groundB),
    path: mixHex(a.path, b.path),
    foliageA: mixHex(a.foliageA, b.foliageA),
    foliageB: mixHex(a.foliageB, b.foliageB),
    accentWarm: mixHex(a.accentWarm, b.accentWarm),
    accentCool: mixHex(a.accentCool, b.accentCool),
    bloomIntensity: mixNum(a.bloomIntensity, b.bloomIntensity),
    saturation: mixNum(a.saturation, b.saturation),
    exposure: mixNum(a.exposure, b.exposure),
    vignette: mixNum(a.vignette, b.vignette),
    brightness: mixNum(a.brightness ?? -0.035, b.brightness ?? -0.035),
    contrast: mixNum(a.contrast ?? 0.14, b.contrast ?? 0.14),
  }
}
