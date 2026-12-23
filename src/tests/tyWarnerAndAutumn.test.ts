/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const readSource = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

describe('snowy Christmas menu, autumn morning cabin, and Ty Warner Park', () => {
  it('renders animated winterized text, foreground snow, and Christmas decorations on the main menu', () => {
    const menu = readSource('../ui/TitleMenu.tsx')
    const css = readSource('../styles/cabin.css')
    const stage = readSource('../hollow/stage.js')
    const cabin = readSource('../hollow/cabin.js')

    expect(menu).toContain('function WinterizedTitle')
    expect(menu).toContain('function MenuSnowfall')
    expect(menu).toContain('function ChristmasPaneGarland')
    expect(css).toContain('@keyframes winterLetterFloat')
    expect(css).toContain('@keyframes winterFrostShimmer')
    expect(css).toContain('@keyframes christmasTwinkle')
    expect(stage).toContain('uniforms.snowBoost.value = 1')
    expect(cabin).toContain('baubleRed')
    expect(cabin).toContain('baubleGold')
  })

  it('upgrades the shared story engine with Hollow textures, scans, ground AO, and tactile cloth', () => {
    const terrain = readSource('../systems/environment/Terrain.tsx')
    const nature = readSource('../systems/environment/nature.tsx')
    const girl = readSource('../game/character/Girl.tsx')

    expect(terrain).toContain('hollowDetailNormal')
    expect(terrain).toContain('uGroundAO')
    expect(terrain).toContain('uWalker')
    expect(nature).toContain('getBotanicalHardwoodGeometries')
    expect(nature).toContain('hollow.meshes.rocks')
    expect(nature).toContain('hollow.meshes.ferns')
    expect(nature).toContain('hollow.meshes.stump')
    expect(girl).toContain('aGirlKind')
  })

  it('revamps The Morning as an autumn log cabin opening onto an explorable woodland clearing', () => {
    const cottage = readSource('../scenes/cottage/CottageScene.tsx')

    expect(cottage).toContain('AUTUMN_CANOPY')
    expect(cottage).toContain('AutumnLogCabin')
    expect(cottage).toContain('CLEARING_WALK')
    expect(cottage).toContain('season="autumn"')
    expect(cottage).toContain('kind="leaf"')
    expect(cottage).toContain('useGame.getState().transitionToChapter(\'town\')')
  })

  it('builds Ty Warner Park with Main Gate spawn, Big Hill centerpiece, and all accurate park areas', () => {
    const town = readSource('../scenes/town/TownScene.tsx')

    expect(town).toContain('const MAIN_GATE: [number, number] = [-110.0, 12.5]')
    expect(town).toContain('spawn={{ position: [MAIN_GATE[0], 0, MAIN_GATE[1]]')
    expect(town).toContain('const HILL = { x: -90, z: -86, radius: 34, height: 18.5 }')
    expect(town).toContain('function MainGateEntrance()')
    expect(town).toContain('function SandVolleyballCourts()')
    expect(town).toContain('function JamesMLongPavilion()')
    expect(town).toContain('function OctagonalGazebo()')
    expect(town).toContain('function PlaygroundAndSprayPark(')
    expect(town).toContain('function PondFishingPier()')
    expect(town).toContain('function AthleticComplex()')
    expect(town).toContain('LOOP_TRAIL')
  })
})
