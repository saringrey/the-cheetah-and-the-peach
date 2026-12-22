import { expect, test, type Page } from '@playwright/test'

async function bootParkingLot(page: Page) {
  await page.goto('/?alwaysRun=1')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/?alwaysRun=1')
  await page.getByRole('button', { name: 'New Game' }).click()
  await page.keyboard.press('Shift+Backquote')
  await page.getByTestId('debug-jump-parkingLot').click()
  await page.waitForTimeout(1_500)
  await page.keyboard.press('Shift+Backquote')
}

test('renderer does not boot through deprecated soft-shadow mode', async ({ page }) => {
  const warnings: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text())
  })

  await bootParkingLot(page)

  expect(
    warnings.filter((message) => message.includes('PCFSoftShadowMap')),
    'quality setup must use supported PCFShadowMap from first frame',
  ).toEqual([])
})

test('Get in target is on Cheetah driver side', async ({ page }) => {
  await bootParkingLot(page)

  const approach = await page.evaluate(() => {
    const runtime = (
      window as unknown as {
        __cpRuntime?: {
          interactables: Map<string, { position: [number, number, number] }>
          playerPos: { x: number; z: number }
          playerFacing: number
        }
      }
    ).__cpRuntime
    const target = runtime?.interactables.get('get-in')?.position
    if (!runtime || !target) return null
    const dx = target[0] - runtime.playerPos.x
    const dz = target[2] - runtime.playerPos.z
    const distance = Math.hypot(dx, dz)
    const forwardX = Math.sin(runtime.playerFacing)
    const forwardZ = Math.cos(runtime.playerFacing)
    return {
      target,
      playerX: runtime.playerPos.x,
      distance,
      facingDot: (forwardX * dx + forwardZ * dz) / Math.max(distance, 0.0001),
    }
  })

  expect(approach, 'parking-lot get-in target must register').not.toBeNull()
  expect(approach!.target[0], 'driver door must be local -X / left of car center').toBeLessThan(0)
  expect(approach!.playerX, 'Cheetah should arrive to the left of the driver door').toBeLessThan(
    approach!.target[0],
  )
  expect(approach!.distance, 'approach should begin at a deliberate walkable distance').toBeGreaterThanOrEqual(8)
  expect(approach!.distance).toBeLessThanOrEqual(16)
  expect(approach!.facingDot, 'spawn must face directly toward the driver door').toBeGreaterThan(0.95)
})

test('closing message waits until player closes conversation', async ({ page }) => {
  test.setTimeout(90_000)
  await bootParkingLot(page)

  const passBaseline = await page.evaluate(() => {
    const runtime = (
      window as unknown as {
        __cpRuntime?: {
          interactables: Map<string, { onInteract: () => void }>
          trafficPasses: number
        }
      }
    ).__cpRuntime
    runtime?.interactables.get('get-in')?.onInteract()
    return runtime?.trafficPasses ?? 0
  })

  await page.waitForTimeout(7_000)
  await expect(
    page.getByText('Wren… that was a long way around. I keep thinking about how it started in a place this ordinary.'),
    'Peach must leave room for the entry and opening silence',
  ).toBeHidden()

  await expect(page.getByText('Wren… that was a long way around. I keep thinking about how it started in a place this ordinary.')).toBeVisible({
    timeout: 45_000,
  })
  const opening = await page.evaluate(() => {
    const win = window as unknown as {
      __cpRuntime?: { trafficPasses: number }
      __cpStore?: { dialogue: { text: string }[] | null; dialogueIndex: number }
    }
    return {
      passes: win.__cpRuntime?.trafficPasses ?? 0,
      first: win.__cpStore?.dialogue?.[0]?.text ?? null,
      index: win.__cpStore?.dialogueIndex ?? -1,
    }
  })
  expect(opening.passes, 'at least one visible road crossing must precede the apology').toBeGreaterThan(
    passBaseline,
  )
  expect(opening.first).toBe('Wren… that was a long way around. I keep thinking about how it started in a place this ordinary.')
  expect(opening.index).toBe(0)
  await page.screenshot({ path: 'shots/polish-interior-conversation.png' })
  await page.waitForTimeout(24_000)

  await expect(
    page.getByText('I am glad you came back this way.'),
    'note must remain gated while conversation is still open',
  ).toBeHidden()
  const endingActive = await page.evaluate(
    () =>
      (
        window as unknown as {
          __cpStore?: { endingActive: boolean }
        }
      ).__cpStore?.endingActive,
  )
  expect(endingActive).toBe(false)
})
