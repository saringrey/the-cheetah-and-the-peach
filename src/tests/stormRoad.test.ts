/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PALETTES } from '../systems/environment/palettes'
import {
  CHAPTER_TITLES,
  HARBOR_PARK_INTERSTITIAL,
  SWEET_LOADING_MESSAGES,
  nextSweetLoadingMessage,
} from '../content/gameContent'
import {
  STORM_ROAD_DIALOGUE,
  STORM_WHISPERS,
  STORM_ENDING_GROUPS,
  STORM_ENDING_FINAL_LINE,
} from '../content/stormRoad'
import { getDialogue } from '../content/dialogue'
import { STORM_BOUNDS, STORM_ROAD, stormHeight } from '../scenes/stormRoad/StormRoadScene'

const readSource = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

describe('Level 3 — The Storm Road (Elmsworth, in the rain)', () => {
  it('defines PALETTES.stormRoad within moonlit grade and narrative exposure bounds', () => {
    const p = PALETTES.stormRoad
    expect(p).toBeDefined()
    expect(p.exposure).toBeGreaterThanOrEqual(0.56)
    expect(p.exposure).toBeLessThanOrEqual(0.7)
    expect(p.brightness ?? 0).toBeLessThanOrEqual(-0.05)
    expect(p.contrast ?? 0).toBeGreaterThanOrEqual(0.2)
    expect(p.saturation).toBeLessThanOrEqual(-0.08)
    expect(p.ambientIntensity).toBeLessThanOrEqual(0.3)
    expect(p.fogFar).toBeLessThanOrEqual(64)
    expect(p.vignette).toBeGreaterThanOrEqual(0.35)
    expect(p.vignette).toBeLessThanOrEqual(0.9)
  })

  it('weaves all story anchors across STORM_ROAD_DIALOGUE and STORM_ENDING_GROUPS', () => {
    const requiredKeys = [
      'storm.start',
      'storm.elmsworthSign',
      'storm.footprints',
      'storm.lunchBench',
      'storm.bridge',
      'storm.blockedTurnoff',
      'storm.taillights',
      'storm.overlook',
    ] as const

    for (const key of requiredKeys) {
      expect(STORM_ROAD_DIALOGUE[key].length).toBeGreaterThan(0)
      expect(getDialogue(key).length).toBeGreaterThan(0)
    }

    expect(STORM_WHISPERS.length).toBeGreaterThanOrEqual(5)
    expect(STORM_ENDING_GROUPS.length).toBeGreaterThanOrEqual(3)
    expect(STORM_ENDING_FINAL_LINE.length).toBeGreaterThan(0)

    const allProse = [
      ...Object.values(STORM_ROAD_DIALOGUE).flatMap((lines) => lines.map((l) => l.text)),
      ...STORM_ENDING_GROUPS.flatMap((g) => g.lines),
      STORM_ENDING_FINAL_LINE,
    ]
      .join('\n')
      .toLowerCase()

    const anchors = [
      'exactly as you are',
      'only a few steps behind',
      'wren',
      'peach',
      'cheetah',
      'elmsworth',
      'walking around',
      'lunch by the pond',
      'fairmoor',
      'pearl',
      'alder',
      'harbor park',
      'fernley',
      'asking for a sign',
    ]
    for (const anchor of anchors) {
      expect(allProse).toContain(anchor)
    }
  })

  it('wires StormRoadScene with Rowan avatar, stormRoad ambience, thermal light budget, and all 6 beats', () => {
    const scene = readSource('../scenes/stormRoad/StormRoadScene.tsx')

    expect(scene).toContain('chapter="stormRoad"')
    expect(scene).toContain('avatar="rowan"')
    expect(scene).toContain('ambience="stormRoad"')
    expect(scene).toContain('music="stormRoad"')
    expect(scene).toContain('STORM_WHISPERS')
    expect(scene).toContain("setEndingActive(true)")
    expect(scene).toContain("runtime.holdControl('storm-overlook-end', true)")

    // Thermal & GPU discipline: <= 5 realLight occurrences & <= 5 pointLight tags,
    // and never passing material inside InstancedMesh args tuple.
    expect((scene.match(/realLight/g) ?? []).length).toBeLessThanOrEqual(5)
    expect((scene.match(/<pointLight\b/g) ?? []).length).toBeLessThanOrEqual(5)
    expect(scene).not.toMatch(/<instancedMesh[\s\S]*?args=\{\[(?!undefined,\s*undefined)/)

    for (const key of [
      'storm.start',
      'storm.elmsworthSign',
      'storm.footprints',
      'storm.lunchBench',
      'storm.bridge',
      'storm.blockedTurnoff',
      'storm.taillights',
      'storm.overlook',
    ]) {
      expect(scene).toContain(`'${key}'`)
    }
  })

  it('keeps road terrain, side-boardwalk detour, and overlook terrace finite and inside bounds', () => {
    expect(STORM_ROAD.length).toBeGreaterThanOrEqual(10)
    for (const [x, z] of STORM_ROAD) {
      expect(x).toBeGreaterThan(STORM_BOUNDS.minX)
      expect(x).toBeLessThan(STORM_BOUNDS.maxX)
      expect(z).toBeGreaterThan(STORM_BOUNDS.minZ)
      expect(z).toBeLessThan(STORM_BOUNDS.maxZ)
      expect(Number.isFinite(stormHeight(x, z))).toBe(true)
    }

    // Side-boardwalk detour stays cleanly above the storm creek water (-1.65) across the culvert.
    for (let z = -1; z >= -15; z -= 2) {
      expect(stormHeight(4.6, z)).toBeGreaterThan(-0.2)
    }
    // Rainy Overlook plateau sits elevated above the road.
    expect(stormHeight(0, -96)).toBeGreaterThan(2.0)
  })

  it('builds Rowan with the Nightloop back logo, beard, and live digital-decay shader', () => {
    const rowan = readSource('../game/character/Rowan.tsx')
    const characters = readSource('../content/characters.ts')
    const stormScene = readSource('../scenes/stormRoad/StormRoadScene.tsx')

    expect(rowan).toContain('/textures/nightloop-logo.png')
    expect(rowan).toContain('createNightloopDigitalDecayMaterial')
    expect(rowan).toContain('runtime.stormDecay')
    expect(rowan).toContain('uDecay')
    expect(rowan).toContain('buildRowanBeard')
    expect(rowan).toContain('vec3( 0.30, 0.32, 0.36 )')
    expect(characters).toMatch(/facialHair:\s*true/)
    expect(stormScene).toContain('<spotLight')
    expect(stormScene).toContain('count={4200}')
    expect(stormScene).toContain('DistantAlderHill')
  })

  it('transitions from Alder Park (TownScene) into stormRoad', () => {
    const town = readSource('../scenes/town/TownScene.tsx')

    expect(town).toContain("transitionToChapter('stormRoad'")
    expect(town.includes('<Bridge')).toBe(false)
  })

  it('sets Harbor Park title card, memoryFlashback wiring, and sweet loading cards from Wren & Rowan', () => {
    const stormScene = readSource('../scenes/stormRoad/StormRoadScene.tsx')
    const runtimeSrc = readSource('../store/runtime.ts')
    const gradeSrc = readSource('../systems/environment/MoonlitGrade.tsx')
    const hudSrc = readSource('../ui/Hud.tsx')
    const bootSrc = readSource('../ui/Boot.tsx')
    const dialogueSrc = readSource('../content/dialogue.ts')
    const gameStoreSrc = readSource('../store/gameStore.ts')
    const endingOverlaySrc = readSource('../ui/EndingOverlay.tsx')

    expect(CHAPTER_TITLES.stormRoad).toEqual({
      title: 'HARBOR PARK.',
      subtitle: 'TOTAL DARKNESS.',
    })
    expect(HARBOR_PARK_INTERSTITIAL).toBe('HARBOR PARK. TOTAL DARKNESS.')
    expect(stormScene).toContain('HARBOR PARK.')
    expect(stormScene).toContain('TOTAL DARKNESS')
    expect(stormScene).toContain('memoryFlashback')
    expect(runtimeSrc).toContain('memoryFlashback')
    expect(gradeSrc).toContain('memoryFlashback')
    expect(dialogueSrc).toContain('shimmer?: boolean')
    expect(hudSrc).toContain('dialogue__text--shimmer')
    expect(hudSrc).toContain('missionProgressText')
    expect(hudSrc).toContain('interstitial--darkness')
    expect(hudSrc).toContain('HARBOR PARK. TOTAL DARKNESS')
    expect(hudSrc).not.toContain('sweet-load__reply')
    expect(hudSrc).not.toContain('sweet-load__from')
    expect(bootSrc).toContain('sweet-load--shimmer')
    expect(bootSrc).not.toContain('sweet-load__reply')
    expect(bootSrc).not.toContain('sweet-load__from')
    expect(bootSrc).not.toContain('preparing the snow')
    expect(gameStoreSrc).toContain('HARBOR_PARK_INTERSTITIAL')
    expect(endingOverlaySrc).toContain('HARBOR PARK. TOTAL DARKNESS.')

    expect(SWEET_LOADING_MESSAGES.length).toBeGreaterThanOrEqual(14)
    for (const msg of SWEET_LOADING_MESSAGES) {
      expect('replyText' in msg).toBe(false)
      expect('replyFrom' in msg).toBe(false)
    }

    const serialized = JSON.stringify(SWEET_LOADING_MESSAGES)
    expect(serialized).toContain('tell me how it works again')
    expect(serialized).toContain('you make this place feel like magic.')
    expect(serialized).toContain('follow the porch light')
    expect(serialized).toContain('only a few steps behind, cheetah.')
    expect(serialized).toContain('lunch by the pond?')

    const cycle = SWEET_LOADING_MESSAGES.map(() => nextSweetLoadingMessage())
    expect(new Set(cycle).size).toBe(SWEET_LOADING_MESSAGES.length)
    expect(nextSweetLoadingMessage()).toBe(cycle[0])
  })
})
