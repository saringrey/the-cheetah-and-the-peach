import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeGirl, strideLength } from '../hollow/girl'
import { STORM, gusts } from '../hollow/storm'
import { gustCue, stormLoop } from '../hollow/storm-score'

/** Walks her forward at a steady speed and records one whole cycle. */
function cycle(speed: number, run = 0, wade = 0) {
  const girl = makeGirl(new THREE.MeshBasicMaterial())
  const stride = strideLength(speed)
  const frames = []
  for (let i = 0; i < 240; i++) {
    const phase = (i / 240) * Math.PI * 2 + Math.PI * 8
    girl.pose(1, phase, 1, run, undefined, { stride, wade })
    girl.root.updateMatrixWorld(true)
    const boot = (name: string) => girl.root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3())
    frames.push({
      travelled: (i / 240) * stride,
      feet: girl.feet.map((f) => f.clone()),
      boots: [boot('Boot -1'), boot('Boot 1')],
      hands: [girl.palm(0, new THREE.Vector3()), girl.palm(1, new THREE.Vector3())],
      hips: girl.root.getObjectByName('Pelvis')!.position.y,
    })
  }
  return { frames, stride }
}

describe('how she walks', () => {
  it('keeps a planted boot where she put it', () => {
    const { frames, stride } = cycle(1.1)
    for (const i of [0, 1]) {
      // Flat on the ground, between the heel landing and the heel lifting.
      const flat = frames.filter((f) => Math.abs(f.feet[i].y - 0.066) < 0.002)
      expect(flat.length).toBeGreaterThan(40)
      // Forward is -Z, so where the boot is in the world is its z less the way she has come.
      const places = flat.map((f) => (((f.feet[i].z - f.travelled) % stride) + stride) % stride)
      expect(Math.max(...places) - Math.min(...places)).toBeLessThan(0.07 * stride)
    }
  })

  it('reaches every spot she puts a boot, so her legs never stretch', () => {
    for (const [speed, run, wade] of [[1.1, 0, 0], [1.1, 0, 1], [1.75, 0.2, 1], [3.8, 1, 0]]) {
      for (const f of cycle(speed, run, wade).frames) {
        f.feet.forEach((foot, i) => expect(foot.distanceTo(f.boots[i])).toBeLessThan(0.035))
      }
    }
  })

  it('swings each arm with the opposite leg', () => {
    const { frames } = cycle(1.1)
    const along = (pick: (f: (typeof frames)[number]) => number, other: (f: (typeof frames)[number]) => number) =>
      frames.reduce((sum, f) => sum + pick(f) * other(f), 0)
    const mean = (pick: (f: (typeof frames)[number]) => number) => frames.reduce((s, f) => s + pick(f), 0) / frames.length
    const hand = [0, 1].map((i) => mean((f) => f.hands[i].z))
    const foot = [0, 1].map((i) => mean((f) => f.feet[i].z))
    for (const i of [0, 1]) {
      expect(along((f) => f.hands[i].z - hand[i], (f) => f.feet[i].z - foot[i])).toBeLessThan(0)
      expect(along((f) => f.hands[i].z - hand[i], (f) => f.feet[1 - i].z - foot[1 - i])).toBeGreaterThan(0)
    }
  })

  it('rises and falls gently, and lifts her boots higher in deep snow', () => {
    const lift = (wade: number) => Math.max(...cycle(1.1, 0, wade).frames.map((f) => f.feet[0].y))
    const hips = cycle(1.1).frames.map((f) => f.hips)
    expect(Math.max(...hips) - Math.min(...hips)).toBeGreaterThan(0.008)
    expect(Math.max(...hips) - Math.min(...hips)).toBeLessThan(0.05)
    expect(lift(1)).toBeGreaterThan(lift(0) + 0.06)
  })
})

describe('the winter storm', () => {
  it('rises and drops, and meets itself after one turn', () => {
    const all = Array.from({ length: 240 }, (_, i) => gusts((i / 240) * STORM))
    expect(Math.max(...all)).toBeGreaterThan(0.8)
    expect(Math.min(...all)).toBeLessThan(0.15)
    expect(gusts(STORM)).toBeCloseTo(gusts(0), 5)
  })

  it('whirls from side to side and loops without a click', () => {
    for (const indoors of [false, true]) {
      const [left, right] = stormLoop(indoors)
      const loudest = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
      expect(loudest(left)).toBeGreaterThan(0.3)
      expect(Math.max(loudest(left), loudest(right))).toBeLessThan(1)
      let largest = 0
      for (let i = 1; i < left.length; i++) largest = Math.max(largest, Math.abs(left[i] - left[i - 1]))
      expect(Math.abs(left[0] - left[left.length - 1])).toBeLessThanOrEqual(largest)
      const power = (a: Float32Array, at: number) => a.slice(at, at + 24000).reduce((s, v) => s + v * v, 0)
      const lean = Array.from({ length: 24 }, (_, s) => Math.log(power(left, s * 24000) / power(right, s * 24000)))
      expect(Math.max(...lean)).toBeGreaterThan(0.4)
      expect(Math.min(...lean)).toBeLessThan(-0.4)
    }
    const [l] = gustCue()
    expect(Math.abs(l[l.length - 1])).toBeLessThan(0.001)
  }, 20000)
})
