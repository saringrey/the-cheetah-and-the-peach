import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { makeGirl } from '../hollow/girl'
import { createToast } from '../scenes/cabin/toast'
import { STAND_Z } from '../scenes/cabin/layout'

function mockCanvas2D() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        createRadialGradient: () => ({ addColorStop: () => {} }),
        fillRect: () => {},
        fillStyle: '',
      }) as unknown as CanvasRenderingContext2D,
  )
}

describe('cinnamon toast item holding and arm IK', () => {
  it('reaches target points accurately with her mitten palm', () => {
    const figure = makeGirl(new THREE.MeshBasicMaterial())
    const world = new THREE.Group()
    const wrapper = new THREE.Group()
    wrapper.rotation.y = Math.PI
    wrapper.scale.setScalar(0.93)
    wrapper.add(figure.root)
    world.position.set(0.1, 0.04, STAND_Z)
    world.add(wrapper)

    figure.pose(0, 0, 0, 0)
    world.updateMatrixWorld(true)

    const targetWorld = new THREE.Vector3(0.08, 1.02, -0.88)
    const targetLocal = figure.root.worldToLocal(targetWorld.clone())
    figure.reach(1, targetLocal, 1)
    world.updateMatrixWorld(true)

    const palmWorld = figure.palm(1, new THREE.Vector3())
    expect(palmWorld.distanceTo(targetWorld)).toBeLessThan(0.015)
  })

  it('keeps knives, slices, shaker jar, and plate held in her hands across every toast step', () => {
    if (typeof HTMLCanvasElement !== 'undefined') mockCanvas2D()
    else {
      vi.stubGlobal('document', {
        createElement: () => ({
          width: 0,
          height: 0,
          getContext: () => ({
            createRadialGradient: () => ({ addColorStop: () => {} }),
            fillRect: () => {},
            fillStyle: '',
          }),
        }),
      })
    }

    const scene = new THREE.Scene()
    const playerGroup = new THREE.Group()
    const girlGroup = new THREE.Group()
    girlGroup.rotation.y = Math.PI
    girlGroup.scale.setScalar(0.93)
    const figure = makeGirl(new THREE.MeshBasicMaterial())
    girlGroup.add(figure.root)
    playerGroup.add(girlGroup)
    scene.add(playerGroup)

    const toast = createToast({
      onStep: () => {},
      onCue: () => {},
      onHold: () => {},
    })
    scene.add(toast.root)

    let time = 0
    const stepFrame = (press = false, held = false, dt = 1 / 60) => {
      time += dt
      const stand = toast.update(dt, time, press, held)
      if (toast.step !== 'carry' && toast.step !== 'eat' && toast.step !== 'done') {
        playerGroup.position.set(stand, 0.04, STAND_Z)
      }
      figure.pose(time, 0, 0, 0)
      toast.pose(figure, dt, time)
      scene.updateMatrixWorld(true)
    }

    // Settle into slice step; press to slice first piece.
    for (let i = 0; i < 20; i++) stepFrame(i === 5)
    expect(toast.step).toBe('slice')
    const rightPalm = figure.palm(1, new THREE.Vector3())
    const saw = scene.getObjectByName('bread-knife')!
    expect(saw.getWorldPosition(new THREE.Vector3()).distanceTo(rightPalm)).toBeLessThan(0.01)

    // Finish both slices -> load step.
    for (let i = 0; i < 120; i++) stepFrame()
    stepFrame(true)
    for (let i = 0; i < 120; i++) stepFrame()
    expect(toast.step).toBe('load')

    // Load slices into toaster: right palm stays attached to the carried slice crust.
    stepFrame(true)
    for (let i = 0; i < 30; i++) stepFrame()
    expect(toast.step).toBe('load')
    const slice1 = scene.getObjectByName('toast-slice-1')!
    expect(
      slice1.getWorldPosition(new THREE.Vector3()).distanceTo(figure.palm(1, new THREE.Vector3())),
    ).toBeLessThan(0.11)

    // Advance past load + toasting -> take -> butter -> sugar -> lift -> carry.
    for (let i = 0; i < 520; i++) stepFrame()
    expect(toast.step).toBe('take')
    for (let i = 0; i < 50; i++) stepFrame()
    stepFrame(true)
    for (let i = 0; i < 40; i++) stepFrame()
    // Mid-transfer from toaster to plate: each hand holds its own slice!
    const slice0 = scene.getObjectByName('toast-slice-0')!
    expect(
      slice0.getWorldPosition(new THREE.Vector3()).distanceTo(figure.palm(1, new THREE.Vector3())),
    ).toBeLessThan(0.11)
    expect(
      slice1.getWorldPosition(new THREE.Vector3()).distanceTo(figure.palm(0, new THREE.Vector3())),
    ).toBeLessThan(0.11)

    for (let i = 0; i < 70; i++) stepFrame()
    expect(toast.step).toBe('butter')

    // Spread butter while holding button: spreader handle is in right palm.
    for (let i = 0; i < 30; i++) stepFrame(false, true)
    const spreader = scene.getObjectByName('butter-knife')!
    expect(
      spreader.getWorldPosition(new THREE.Vector3()).distanceTo(figure.palm(1, new THREE.Vector3())),
    ).toBeLessThan(0.01)
    for (let i = 0; i < 150; i++) stepFrame(false, true)
    expect(toast.step).toBe('sugar')

    // Shake cinnamon sugar while holding button: shaker jar is held in right palm.
    for (let i = 0; i < 30; i++) stepFrame(false, true)
    const jar = scene.getObjectByName('sugar-jar')!
    expect(
      jar.getWorldPosition(new THREE.Vector3()).distanceTo(figure.palm(1, new THREE.Vector3())),
    ).toBeLessThan(0.01)
    for (let i = 0; i < 160; i++) stepFrame(false, true)
    expect(toast.step).toBe('lift')

    // Lift plate -> carry with both hands on plate rims.
    for (let i = 0; i < 40; i++) stepFrame()
    stepFrame(true)
    stepFrame()
    expect(toast.step).toBe('carry')
    const plate = scene.getObjectByName('toast-plate')!
    const plateCenter = plate.getWorldPosition(new THREE.Vector3())
    const leftCarry = figure.palm(0, new THREE.Vector3())
    const rightCarry = figure.palm(1, new THREE.Vector3())
    expect(leftCarry.distanceTo(plateCenter)).toBeLessThan(0.2)
    expect(rightCarry.distanceTo(plateCenter)).toBeLessThan(0.2)
    expect(leftCarry.distanceTo(rightCarry)).toBeGreaterThan(0.26)
    expect(leftCarry.distanceTo(rightCarry)).toBeLessThan(0.38)

    // Sit and take a bite: slice is held in her right hand and brought right to her lips.
    toast.sitting = 1
    toast.eat()
    stepFrame(true)
    for (let i = 0; i < 38; i++) stepFrame()
    const mouthWorld = figure.head.localToWorld(new THREE.Vector3(0, 0.036, -0.098))
    const eatPalm = figure.palm(1, new THREE.Vector3())
    const heldSliceWorld = slice0.getWorldPosition(new THREE.Vector3())
    expect(heldSliceWorld.distanceTo(eatPalm)).toBeLessThan(0.1)
    expect(heldSliceWorld.distanceTo(mouthWorld)).toBeLessThan(0.12)

    toast.dispose()
    vi.restoreAllMocks()
  })
})
