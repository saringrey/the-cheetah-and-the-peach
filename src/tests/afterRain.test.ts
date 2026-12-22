/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PALETTES } from '../systems/environment/palettes'
import { THEMES } from '../systems/audio/audio'
import { CHAPTER_TITLES } from '../content/gameContent'
import { getDialogue } from '../content/dialogue'
import {
  AFTER_RAIN_DIALOGUE,
  AFTER_RAIN_WHISPERS,
  FROST_GLASS_CONFIG,
  RADIO_MEMORIES,
  UNSENT_DRAFTS,
} from '../content/afterRain'
import { CHAPTER_ORDER, migrate } from '../game/save/save'
import { AFTER_RAIN_BOUNDS, afterRainHeight } from '../scenes/afterRain/AfterRainScene'

const readSource = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

const SAVE_KEY = 'cheetah-peach.save.v1'

function countMatches(source: string, pattern: RegExp) {
  return (source.match(pattern) ?? []).length
}

describe('Level 3.5 — The Quiet Hours (afterRain)', () => {
  it('defines PALETTES.afterRain within the moonlit grade bounds', () => {
    const p = PALETTES.afterRain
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

  it('gives the chapter its own music theme that carries the storm road', () => {
    const theme = THEMES.afterRain
    expect(theme).toBeDefined()
    expect(theme.carry).toBe('stormRoad')
    expect(theme.carryGain).toBeGreaterThan(0)
    expect(THEMES[theme.carry!]).toBeDefined()

    const others = Object.entries(THEMES).filter(([id]) => id !== 'afterRain')
    expect(others.map(([, t]) => t.cutoff)).not.toContain(theme.cutoff)
    expect(others.map(([, t]) => t.texture)).not.toContain(theme.texture)
    expect(others.map(([, t]) => JSON.stringify(t.motif))).not.toContain(JSON.stringify(theme.motif))
  })

  it('has exactly three unsent drafts with finite positions and real text', () => {
    expect(UNSENT_DRAFTS.map((d) => d.id)).toEqual(['draft-19', 'draft-58', 'draft-99'])
    for (const d of UNSENT_DRAFTS) {
      expect(d.numberLabel.trim().length).toBeGreaterThan(0)
      expect(d.crossedOut.trim().length).toBeGreaterThan(0)
      expect(d.herThought.trim().length).toBeGreaterThan(0)
      expect(d.lines.length).toBeGreaterThanOrEqual(2)
      expect(d.lines.length).toBeLessThanOrEqual(5)
      for (const line of d.lines) expect(line.trim().length).toBeGreaterThan(0)
      expect(d.shorePosition).toHaveLength(2)
      expect(d.boatTarget).toHaveLength(2)
      for (const n of [...d.shorePosition, ...d.boatTarget]) expect(Number.isFinite(n)).toBe(true)
    }
  })

  it('keeps every draft shore and boat position on playable ground or water inside the bounds', () => {
    for (const d of UNSENT_DRAFTS) {
      for (const [x, z] of [d.shorePosition, d.boatTarget]) {
        expect(x).toBeGreaterThan(AFTER_RAIN_BOUNDS.minX)
        expect(x).toBeLessThan(AFTER_RAIN_BOUNDS.maxX)
        expect(z).toBeGreaterThan(AFTER_RAIN_BOUNDS.minZ)
        expect(z).toBeLessThan(AFTER_RAIN_BOUNDS.maxZ)
        expect(Number.isFinite(afterRainHeight(x, z))).toBe(true)
      }
    }
  })

  it('has three radio stations, frost glass copy and all required dialogue keys', () => {
    expect(RADIO_MEMORIES).toHaveLength(3)
    expect(RADIO_MEMORIES.map((s) => s.frequency)).toEqual(['88.7 FM', '93.1 FM', '101.9 FM'])
    for (const s of RADIO_MEMORIES) {
      expect(s.title.trim().length).toBeGreaterThan(0)
      expect(s.lines.length).toBeGreaterThanOrEqual(2)
      for (const l of s.lines) expect(l.text.trim().length).toBeGreaterThan(0)
    }

    expect(FROST_GLASS_CONFIG.promptHint.trim().length).toBeGreaterThan(0)
    expect(FROST_GLASS_CONFIG.revealedSketchTitle.trim().length).toBeGreaterThan(0)
    expect(FROST_GLASS_CONFIG.revealedWhisper.trim().length).toBeGreaterThan(0)
    expect(FROST_GLASS_CONFIG.afterDialogue.length).toBeGreaterThan(0)

    const requiredKeys = [
      'afterRain.start',
      'afterRain.coffeeCups',
      'afterRain.swings',
      'afterRain.conservatoryToast',
      'afterRain.pierNotYet',
      'afterRain.reunion',
    ] as const
    for (const key of requiredKeys) {
      expect(AFTER_RAIN_DIALOGUE[key].length, key).toBeGreaterThan(0)
      for (const line of AFTER_RAIN_DIALOGUE[key]) expect(line.text.trim().length, key).toBeGreaterThan(0)
      expect(getDialogue(key).length, `${key} via getDialogue`).toBeGreaterThan(0)
    }
    expect(AFTER_RAIN_DIALOGUE['afterRain.reunion'].length).toBeGreaterThanOrEqual(8)
    expect(AFTER_RAIN_WHISPERS.length).toBeGreaterThanOrEqual(4)
    expect(AFTER_RAIN_WHISPERS.length).toBeLessThanOrEqual(6)
  })

  it('weaves the lore anchors into the prose', () => {
    const prose = [
      ...UNSENT_DRAFTS.flatMap((d) => [d.numberLabel, d.crossedOut, ...d.lines, d.herThought]),
      ...RADIO_MEMORIES.flatMap((s) => [s.title, ...s.lines.map((l) => l.text)]),
      FROST_GLASS_CONFIG.promptHint,
      FROST_GLASS_CONFIG.revealedSketchTitle,
      FROST_GLASS_CONFIG.revealedWhisper,
      ...FROST_GLASS_CONFIG.afterDialogue.map((l) => l.text),
      ...Object.values(AFTER_RAIN_DIALOGUE).flatMap((lines) => lines.map((l) => l.text)),
      ...AFTER_RAIN_WHISPERS,
    ]
      .join('\n')
      .toLowerCase()

    for (const anchor of ['follow the porch light', 'lunch by the pond', 'we were here', 'coffee']) {
      expect(prose, `missing anchor "${anchor}"`).toContain(anchor)
    }
  })

  it('titles the chapter and leaves the save chapter order alone', () => {
    expect(CHAPTER_TITLES.afterRain).toEqual({
      title: 'The Quiet Hours',
      subtitle: '4:12 a.m., after the storm',
    })
    expect(migrate({ chapter: 'afterRain' }).chapter).toBe('afterRain')
    expect(CHAPTER_ORDER).toEqual([
      'cabin',
      'cottage',
      'town',
      'forest',
      'crossing',
      'mountain',
      'transition',
      'parkingLot',
      'ending',
    ])
    expect(CHAPTER_ORDER).not.toContain('afterRain')
  })

  it('keeps afterRainHeight finite across the whole bounded grid', () => {
    const { minX, maxX, minZ, maxZ } = AFTER_RAIN_BOUNDS
    for (let x = minX; x <= maxX; x += 2) {
      for (let z = minZ; z <= maxZ; z += 2) {
        expect(Number.isFinite(afterRainHeight(x, z)), `height at ${x},${z}`).toBe(true)
      }
    }
  })
})

describe('AfterRainScene source budget and wiring', () => {
  const scene = readSource('../scenes/afterRain/AfterRainScene.tsx')

  it('stays inside the real-light budget', () => {
    expect(countMatches(scene, /<pointLight/g)).toBeLessThanOrEqual(4)
    expect(countMatches(scene, /realLight/g)).toBeLessThanOrEqual(4)
  })

  it('never puts geometry or material inside instancedMesh args', () => {
    const tags = scene.match(/<instancedMesh[\s\S]*?>/g) ?? []
    expect(tags.length).toBeGreaterThan(0)
    for (const tag of tags) {
      expect(tag).toMatch(/args=\{\[undefined, undefined, [^\]]+\]\}/)
    }
  })

  it('registers every interactable and hands off to the parking lot', () => {
    for (const id of [
      'after-rain-coffee',
      'after-rain-draft-19',
      'after-rain-radio',
      'after-rain-swings',
      'after-rain-draft-58',
      'after-rain-toast',
      'after-rain-frost-glass',
      'after-rain-draft-99',
      'after-rain-rowan',
    ]) {
      const dynamicDraft = id.startsWith('after-rain-draft-') && scene.includes('`after-rain-${draft.id}`')
      expect(scene.includes(id) || dynamicDraft, `scene is missing ${id}`).toBe(true)
    }
    expect(scene).toContain("transitionToChapter('parkingLot'")
    expect(scene).toContain('openDraftOverlay')
    expect(scene).toContain('openFrostGlassOverlay')
  })
})

describe('chapter wiring in the UI and store sources', () => {
  it('routes afterRain in GameCanvas', () => {
    const canvas = readSource('../app/GameCanvas.tsx')
    expect(canvas).toContain("case 'afterRain'")
    expect(canvas).toContain('AfterRainScene')
  })

  it('offers The Quiet Hours from the title menu', () => {
    expect(readSource('../ui/TitleMenu.tsx')).toContain('The Quiet Hours')
  })

  it('offers Walk into the Quiet Hours from the storm ending', () => {
    const ending = readSource('../ui/EndingOverlay.tsx')
    expect(ending).toContain('Walk into the Quiet Hours')
    expect(ending).toContain("transitionToChapter('afterRain')")
  })

  it('exposes the debug dock pill and jump for afterRain', () => {
    const panel = readSource('../ui/DebugPanel.tsx')
    expect(panel).toContain('debug-dock-after-rain')
    expect(panel).toContain("'afterRain'")
  })

  it('mounts the after-rain overlays with the expected test ids', () => {
    expect(readSource('../app/App.tsx')).toContain('AfterRainOverlays')
    const overlays = readSource('../ui/AfterRainOverlays.tsx')
    for (const id of [
      'after-rain-draft-modal',
      'fold-draft-btn',
      'after-rain-frost-modal',
      'trace-frost-btn',
      'finish-frost-btn',
    ]) {
      expect(overlays).toContain(id)
    }
  })
})

describe('openAfterRainMemory', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.unstubAllGlobals()
  })

  function stubStorage(initial: unknown) {
    const values = new Map<string, string>()
    values.set(SAVE_KEY, JSON.stringify(initial))
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
      clear: () => values.clear(),
    })
    return values
  }

  const completed = {
    version: 3,
    chapter: 'ending',
    checkpoint: { chapter: 'ending', position: [3, 0, -7], facing: 1.25 },
    memories: ['pressed-flower', 'ticket'],
    townTasks: ['recipe'],
    journalPages: ['pressed-flower'],
    constellations: ['cheetah'],
    reachedParkingLot: true,
    endingComplete: true,
    playedSeconds: 987,
    updatedAt: 123456,
  }

  it('visits the level without erasing or overwriting the stored save', async () => {
    const storage = stubStorage(completed)
    const { useGame } = await import('../store/gameStore')

    useGame.getState().boot()
    const stored = storage.get(SAVE_KEY)
    const epoch = useGame.getState().sceneEpoch
    useGame.setState({ phase: 'title', dialogue: [{ speaker: 'Peach', text: 'Old.' }], dialogueIndex: 1 })

    useGame.getState().openAfterRainMemory()
    // Give any debounced persistence a chance to run.
    useGame.getState().addPlayTime(30)

    const state = useGame.getState()
    expect(state.save.chapter).toBe('afterRain')
    expect(state.phase).toBe('playing')
    expect(state.save.checkpoint).toBeNull()
    expect(state.sceneEpoch).toBe(epoch + 1)
    expect(state.dialogue).toBeNull()
    expect(state.endingActive).toBe(false)
    expect(state.save.endingComplete).toBe(true)
    expect(state.save.memories).toEqual(completed.memories)
    expect(storage.get(SAVE_KEY)).toBe(stored)
    expect(JSON.parse(storage.get(SAVE_KEY) ?? 'null').chapter).toBe('ending')
  })
})
