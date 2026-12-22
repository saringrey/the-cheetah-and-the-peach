/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const readSource = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

const CREATURES = readSource('../systems/environment/creatures.tsx')
const BIOME_SCENES = [
  '../scenes/cottage/CottageScene.tsx',
  '../scenes/town/TownScene.tsx',
  '../scenes/forest/ForestScene.tsx',
  '../scenes/crossing/CrossingScene.tsx',
  '../scenes/mountain/MountainScene.tsx',
  '../scenes/transition/TransitionScene.tsx',
  '../scenes/parkingLot/ParkingLotScene.tsx',
]

describe('Biscuit environmental storytelling', () => {
  it('defines a quiet named dog with sleeping and firefly-chasing behaviors', () => {
    expect(CREATURES).toContain("export const BISCUIT_NAME = 'Biscuit'")
    expect(CREATURES).toContain("export type BiscuitBehavior = 'sleep' | 'fireflies'")
    expect(CREATURES).toContain('export const Biscuit')
  })

  it('places Biscuit once in every environmental biome', () => {
    // Scenes place Biscuit through the PettableDog wrapper (id="biscuit-<scene>"),
    // which renders <Biscuit> and adds the pet interaction. Comet, his white-coat
    // companion, uses id="comet-<scene>" and is matched separately.
    for (const path of BIOME_SCENES) {
      const source = readSource(path)
      expect(source.match(/id="biscuit-/g), path).toHaveLength(1)
    }
  })

  it('never registers Biscuit as an interactable or HUD prompt', () => {
    for (const path of BIOME_SCENES) {
      const source = readSource(path)
      expect(source).not.toMatch(/Interactable[^>]+(?:Biscuit|biscuit)/)
    }
  })
})
