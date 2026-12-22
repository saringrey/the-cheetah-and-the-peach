import { describe, expect, it } from 'vitest'
import { CABIN, clearing, inClearing } from '../hollow/clearing'
import { ARRIVAL } from '../hollow/stage'
import { arrivalLoop, cabinCue, lanternCue } from '../hollow/arrival-score'

describe('the cabin at the start of the trail', () => {
  it('wakes in order as she comes up the trail', () => {
    expect(ARRIVAL.cabin).toBeGreaterThan(ARRIVAL.door)
    expect(ARRIVAL.lantern).toBeGreaterThan(ARRIVAL.door)
    // A slow walk: no faster than strolling in Hollow.
    expect(ARRIVAL.pace).toBeLessThan(1.42)
  })

  it('has music that loops without a click, and cues that end in silence', () => {
    const loop = arrivalLoop()
    const loudest = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    const steps = loop.map((v, i) => Math.abs(v - loop[(i || loop.length) - 1]))
    expect(steps[0]).toBeLessThanOrEqual(loudest(steps.slice(1)))
    for (const sound of [loop, lanternCue(), cabinCue()]) {
      expect(loudest(sound)).toBeGreaterThan(0.1)
      expect(loudest(sound)).toBeLessThan(1)
    }
    for (const cue of [lanternCue(), cabinCue()]) {
      expect(Math.abs(cue[0])).toBeLessThan(0.001)
      expect(Math.abs(cue[cue.length - 1])).toBeLessThan(0.001)
    }
  })

  it('stands on level, open ground and leaves the walk alone', () => {
    expect(clearing(CABIN.x, CABIN.z)).toBe(1)
    expect(inClearing(CABIN.x, CABIN.z, 'tree')).toBe(true)
    // Where the Hollow walk begins, the land is exactly as it was.
    expect(clearing(-0.58, -1.95)).toBe(0)
    expect(inClearing(-0.58, -1.95, 'rock')).toBe(false)
  })
})
