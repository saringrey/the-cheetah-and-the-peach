/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  CarSuspensionSpring,
  Pendulum2D,
  RigidPropWorld,
  VerletCable,
  foliagePhysicsUniforms,
  resetFoliagePhysics,
  stepFoliagePhysics,
} from '../systems/physics/worldPhysics'

const readSource = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

describe('2030 world physics and always-visible dev dock', () => {
  it('simulates RigidPropWorld wind gusts, player impulses, cone tipping, and obstacle/bound constraints', () => {
    const world = new RigidPropWorld(
      [
        { id: 'cart-1', kind: 'cart', x: 0, z: 0 },
        { id: 'cone-1', kind: 'cone', x: 4, z: 0 },
        { id: 'can-1', kind: 'can', x: -3, z: 0 },
      ],
      { minX: -8, maxX: 8, minZ: -8, maxZ: 8 },
      [{ kind: 'box', x: 6.2, z: 0, hw: 1.2, hd: 2.0, rot: 0 }],
    )

    // 1. Storm gust pushes loose cart and can downwind while staying inside world bounds.
    const farPlayer = new THREE.Vector3(-20, 0, -20)
    for (let i = 0; i < 40; i++) {
      world.step(1 / 60, farPlayer, 3.8, 0.5)
    }
    expect(world.bodies[0].x).toBeGreaterThan(0.05)
    expect(world.bodies[2].x).toBeGreaterThan(-3)
    expect(world.bodies[0].x).toBeLessThanOrEqual(8)

    // 2. Player colliding with the cone tips it sideways and imparts momentum.
    const cone = world.bodies[1]
    const playerHittingCone = new THREE.Vector3(cone.x - 0.35, 0, cone.z)
    const hit = world.step(1 / 60, playerHittingCone, 0, 0, { x: 4.5, z: 0.4 })
    expect(hit.maxImpact).toBeGreaterThan(0.5)
    expect(cone.tipped).toBe(1)
    expect(cone.vx).toBeGreaterThan(0.5)

    // 3. Static box obstacle pushes colliding prop outside its half-extents.
    cone.x = 6.2
    cone.z = 0
    world.step(1 / 60, farPlayer, 0, 0)
    expect(Math.abs(cone.x - 6.2) >= 1.2 || Math.abs(cone.z) >= 2.0).toBe(true)
  })

  it('keeps VerletCable endpoints pinned while sagging under gravity and blowing sideways in gusts', () => {
    const cable = new VerletCable([-10, 7, 0], [10, 7, 0], 10, 1.03, 0.985)
    for (let i = 0; i < 45; i++) {
      cable.step(1 / 60, 0, 2.8, 0)
    }
    expect(cable.nodes[0].x).toBeCloseTo(-10, 5)
    expect(cable.nodes[0].y).toBeCloseTo(7, 5)
    expect(cable.nodes[0].z).toBeCloseTo(0, 5)
    const last = cable.nodes[cable.nodes.length - 1]
    expect(last.x).toBeCloseTo(10, 5)
    expect(last.y).toBeCloseTo(7, 5)
    expect(last.z).toBeCloseTo(0, 5)

    const mid = cable.nodes[Math.floor(cable.nodes.length / 2)]
    expect(mid.y).toBeLessThan(6.85)
    expect(mid.z).toBeGreaterThan(0.02)
  })

  it('damps CarSuspensionSpring and Pendulum2D cleanly after door impulses', () => {
    const sus = new CarSuspensionSpring()
    sus.setStaticLoad(-0.022, -0.008)
    sus.impulse(-0.14, -0.025, 0.16)
    const first = sus.step(1 / 60)
    expect(first.heaveY).toBeLessThan(0)
    for (let i = 0; i < 180; i++) {
      sus.step(1 / 60)
    }
    expect(Math.abs(sus.heaveY - -0.022)).toBeLessThan(0.004)
    expect(Math.abs(sus.rollZ - -0.008)).toBeLessThan(0.004)

    const pend = new Pendulum2D()
    pend.impulse(2.4, -1.5)
    const p0 = pend.step(1 / 60, 0, 0)
    expect(Math.abs(p0.thetaX)).toBeGreaterThan(0)
    for (let i = 0; i < 240; i++) pend.step(1 / 60, 0, 0)
    expect(Math.abs(pend.thetaX)).toBeLessThan(0.02)
  })

  it('tracks foliage parting wake and snaps cleanly across chapter teleports', () => {
    resetFoliagePhysics()
    stepFoliagePhysics(1 / 60, new THREE.Vector3(1, 0, 2), 2.0, -1.0)
    expect(foliagePhysicsUniforms.uPhysPlayerPos.value.x).toBeCloseTo(1)
    expect(foliagePhysicsUniforms.uPhysPlayerTrail.value.x).toBeCloseTo(1)

    // Small step creates a lagged recovery trail.
    stepFoliagePhysics(1 / 60, new THREE.Vector3(1.5, 0, 2), 2.0, -1.0)
    expect(foliagePhysicsUniforms.uPhysPlayerPos.value.x).toBeCloseTo(1.5)
    expect(foliagePhysicsUniforms.uPhysPlayerTrail.value.x).toBeLessThan(1.5)

    // Large teleport (>5m) snaps trail cleanly without stretching.
    stepFoliagePhysics(1 / 60, new THREE.Vector3(40, 0, 40), 0, 0)
    expect(foliagePhysicsUniforms.uPhysPlayerTrail.value.x).toBeCloseTo(40)
  })

  it('keeps the top-left dev dock visible in all builds with direct Nick & JEWEL jumps and Liberty Park landmarks', () => {
    const debugPanel = readSource('../ui/DebugPanel.tsx')

    expect(debugPanel).toContain('data-testid="debug-dock"')
    expect(debugPanel).toContain('data-testid="debug-dock-storm-road"')
    expect(debugPanel).toContain('data-testid="debug-dock-jewel"')
    expect(debugPanel).toContain("'stormRoad'")
    expect(debugPanel).toContain("jump('stormRoad')")
    expect(debugPanel).toContain("jump('parkingLot')")
    expect(debugPanel).toContain('SW Pond Shore')
    expect(debugPanel).not.toContain('SW Pond Bridge')
    expect(debugPanel).toContain('Liberty Park Spawn')
    expect(debugPanel).toContain('West Cul-de-Sac')
    expect(debugPanel).toContain('Bus Shelter Phone')
    expect(debugPanel).not.toMatch(/if \(!ENABLED\) return null/)
  })

  it('wires motion blur, numbness grade, 100-year JEWEL ruin shrine, no bridge, Super White Corolla, and brokenMusicBox', () => {
    const grade = readSource('../systems/environment/MoonlitGrade.tsx')
    const parking = readSource('../scenes/parkingLot/ParkingLotScene.tsx')
    const town = readSource('../scenes/town/TownScene.tsx')
    const characters = readSource('../content/characters.ts')
    const audio = readSource('../systems/audio/audio.ts')

    expect(grade).toContain('uMotionVec')
    expect(grade).toContain('uNumbness')
    expect(parking).toContain('AbandonedJewelRuin100Yr')
    expect(parking).toContain('WitheredJewelSign')
    expect(parking).toContain('SacredCarFlowerShrine')
    expect(parking).toContain('CAR_SINK_Y')
    expect(parking).toContain('brokenMusicBox')
    expect(audio).toContain('brokenMusicBox')
    expect(audio).toContain('createWaveShaper')
    expect(audio).toMatch(/BASE_RATE\s*=\s*0\.8|playbackRate\.value\s*=\s*0\.8\b/)
    expect(characters).toContain('#eff2f6')
    expect(town).toContain('distToSegmentSq(x, z, -51.0, 53.25, HILL.x, HILL.z)')
    expect(!town.includes('<Bridge')).toBe(true)

    const endingOverlay = readSource('../ui/EndingOverlay.tsx')
    const finalMessage = readSource('../content/finalMessage.ts')
    const props = readSource('../systems/environment/props.tsx')
    const css = readSource('../styles/global.css')

    expect(endingOverlay).toContain('ending--together')
    expect(endingOverlay).not.toContain('ending--white-love')
    expect(finalMessage).toContain('togetherPhotograph')
    expect(parking).not.toContain('<LoveLightTransfiguration')
    expect(props).toMatch(/rearDoor|quarterWindowDivider|fuelDoor/)
    expect(css).toContain('.ending--together')
    expect(css).toMatch(/\.ending--storm\s*\{[^}]*rgba\(3, 5, 9, 0\.96\)/s)
  })
})
