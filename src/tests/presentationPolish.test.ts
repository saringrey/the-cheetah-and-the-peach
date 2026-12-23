/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const readSource = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

describe('final presentation polish', () => {
  it('starts black, with no loading screen and nothing painted before the menu is ready', () => {
    const boot = readSource('../ui/Boot.tsx')
    const cabin = readSource('../styles/cabin.css')

    expect(readSource('../../index.html')).toContain('background: #000')
    expect(readSource('../../native-electron/main.cjs')).toContain("backgroundColor: '#000000'")
    expect(cabin).toMatch(/\.boot\s*\{[^}]*background:\s*#000/s)
    expect(boot).not.toContain('progressbar')
    expect(readSource('../hollow/stage.js')).toContain("canvas.style.display = 'none'")
  })

  it('makes the compass more legible without turning it into a full-width HUD', () => {
    const css = readSource('../styles/global.css')

    expect(css).toMatch(/\.compass-strip__band\s*\{[^}]*width:\s*min\(38rem, 64vw\)/s)
    expect(css).toMatch(/\.compass-strip__label\s*\{[^}]*font-size:\s*calc\(0\.86rem/s)
    expect(css).toMatch(/@media \(max-width: 768px\)[\s\S]*?\.compass-strip__band\s*\{[^}]*width:\s*82vw/s)
  })

  it('keeps the town ducks leisurely and lights only the named park sign', () => {
    const creatures = readSource('../systems/environment/creatures.tsx')
    const props = readSource('../systems/environment/props.tsx')
    const town = readSource('../scenes/town/TownScene.tsx')

    expect(creatures).toContain('speed = 0.018')
    expect(props).toContain('lit = false')
    expect(props).toContain('emissiveIntensity: lit ? 0.38 : 0')
    expect(props).not.toMatch(/export const ParkSign[\s\S]*?distance=\{5\.5\}/)
    expect(town).toMatch(/text="Ty Warner Park"\s+lit/)
    expect(town).not.toMatch(/text="Lantern Town"\s+lit/)
  })
})
