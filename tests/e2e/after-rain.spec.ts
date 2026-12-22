import { test, expect, type Page } from '@playwright/test'
import { UNSENT_DRAFTS, RADIO_MEMORIES, AFTER_RAIN_DIALOGUE } from '../../src/content/afterRain'

/**
 * Level 3.5 — The Quiet Hours (chapter 'afterRain').
 *
 * Covers both ways into the level (title-menu keepsake and the debug jump),
 * the interaction audit for the new scene, and a full playthrough: three
 * unsent drafts, three radio tunings, the frosted glass, and the dawn pier
 * reunion that hands off to the parking lot. Fatal console errors fail every
 * test. Screenshots use the same window size every time, no crops.
 */

const SHOTS = 'shots'

const REQUIRED_IDS = [
  'after-rain-coffee',
  'after-rain-draft-19',
  'after-rain-radio',
  'after-rain-swings',
  'after-rain-draft-58',
  'after-rain-toast',
  'after-rain-frost-glass',
  'after-rain-draft-99',
  'after-rain-rowan',
] as const

const fatalErrors: string[] = []

function watchConsole(page: Page) {
  fatalErrors.length = 0
  page.on('console', (msg) => {
    if (msg.type() === 'error') fatalErrors.push(msg.text())
  })
  page.on('pageerror', (err) => fatalErrors.push(String(err)))
}

function realErrors() {
  return fatalErrors.filter((e) => !e.includes('DevTools'))
}

async function freshGame(page: Page) {
  watchConsole(page)
  await page.goto('/?alwaysRun=1')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/?alwaysRun=1')
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

/** Jump with the Shift+Backquote debug panel, then close the panel again. */
async function jumpWithDebugPanel(page: Page) {
  await page.getByRole('button', { name: 'New Game' }).click({ timeout: 20_000 })
  await page.waitForTimeout(2_000)
  await page.keyboard.press('Shift+Backquote')
  await expect(page.getByTestId('debug-panel')).toBeVisible({ timeout: 5_000 })
  await page.getByTestId('debug-jump-afterRain').click()
  await page.keyboard.press('Shift+Backquote')
  await expect(page.getByTestId('debug-panel')).toBeHidden({ timeout: 5_000 })
}

async function waitForScene(page: Page) {
  await page.waitForFunction(
    () => {
      const w = window as unknown as {
        __cpRuntime?: { interactables: Map<string, unknown> }
        __cpStore?: { save: { chapter: string }; phase: string }
      }
      return (
        !!w.__cpRuntime?.interactables.has('after-rain-rowan') &&
        w.__cpStore?.save.chapter === 'afterRain' &&
        w.__cpStore?.phase === 'playing'
      )
    },
    undefined,
    { timeout: 30_000 },
  )
}

const chapterNow = (page: Page) =>
  page.evaluate(() => (window as unknown as { __cpStore: { save: { chapter: string } } }).__cpStore.save.chapter)

const dialogueNow = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __cpStore: { dialogue: { speaker: string | null; text: string }[] | null } }).__cpStore
        .dialogue,
  )

/** Read dialogue with E, the way a player would, until it is gone. */
async function clearDialogue(page: Page, maxPresses = 40) {
  for (let i = 0; i < maxPresses; i++) {
    if (!(await dialogueNow(page))) return
    await page.keyboard.press('KeyE')
    await page.waitForTimeout(260)
  }
  expect(await dialogueNow(page), 'dialogue never finished').toBeNull()
}

/** Put her beside an interactable (a little to its east, on its own ground). */
async function warpTo(page: Page, id: string) {
  await page.evaluate((target) => {
    const rt = (window as unknown as { __cpRuntime: any }).__cpRuntime
    const it = rt.interactables.get(target)
    const [x, y, z] = it.position as [number, number, number]
    rt.playerPos.set(x + 0.6, y, z)
  }, id)
  await page.waitForTimeout(350)
}

async function interact(page: Page, id: string) {
  await page.evaluate((target) => {
    const rt = (window as unknown as { __cpRuntime: any }).__cpRuntime
    rt.interactables.get(target).onInteract()
  }, id)
}

async function missionText(page: Page) {
  return page.evaluate(() => (window as unknown as { __cpRuntime: any }).__cpRuntime.missionProgressText as string | null)
}

async function auditScene(page: Page) {
  return page.evaluate(() => {
    const rt = (window as unknown as { __cpRuntime: any }).__cpRuntime
    const b = rt.bounds
    const rows: {
      id: string
      x: number
      z: number
      radius: number
      ground: number | null
      inBounds: boolean
      buriedBy: number
    }[] = []
    for (const [id, it] of rt.interactables) {
      const [x, , z] = it.position as [number, number, number]
      const ground = rt.sampleHeight(x, z)
      let buried = 0
      for (const c of rt.colliders) {
        if (c.kind === 'circle') {
          const d = Math.hypot(x - c.x, z - c.z)
          if (d < c.r) buried = Math.max(buried, c.r - d)
        } else {
          const cos = Math.cos(-c.rot)
          const sin = Math.sin(-c.rot)
          const rx = (x - c.x) * cos - (z - c.z) * sin
          const rz = (x - c.x) * sin + (z - c.z) * cos
          if (Math.abs(rx) < c.hw && Math.abs(rz) < c.hd) {
            buried = Math.max(buried, Math.min(c.hw - Math.abs(rx), c.hd - Math.abs(rz)))
          }
        }
      }
      rows.push({
        id: id as string,
        x: +x.toFixed(1),
        z: +z.toFixed(1),
        radius: it.radius as number,
        ground: Number.isFinite(ground) ? +ground.toFixed(1) : null,
        inBounds: x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ,
        buriedBy: +buried.toFixed(2),
      })
    }
    return { rows, colliders: rt.colliders.length as number }
  })
}

test('title menu offers The Quiet Hours on a fresh game', async ({ page }) => {
  await freshGame(page)
  await expect(page.getByRole('button', { name: /The Quiet Hours/ })).toBeVisible({ timeout: 20_000 })
  expect(realErrors()).toEqual([])
})

test('the title-menu keepsake opens the level without touching the save', async ({ page }) => {
  test.setTimeout(120_000)
  await freshGame(page)
  const before = await page.evaluate(() => localStorage.getItem('cheetah-peach.save.v1'))

  await page.getByRole('button', { name: /The Quiet Hours/ }).click({ timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'New Game' })).toBeHidden({ timeout: 10_000 })
  await expect(page.locator('canvas:visible').first()).toBeVisible()
  await waitForScene(page)
  await page.waitForTimeout(2_500)

  expect(await chapterNow(page)).toBe('afterRain')
  await shot(page, '00-menu-path-spawn')

  // A visit is a memory: whatever was on disk before is still what is on disk.
  await page.waitForTimeout(2_000)
  const after = await page.evaluate(() => localStorage.getItem('cheetah-peach.save.v1'))
  expect(after).toBe(before)
  expect(realErrors()).toEqual([])
})

test('the debug jump lands in the level and every interaction is sane', async ({ page }) => {
  test.setTimeout(120_000)
  await freshGame(page)
  await jumpWithDebugPanel(page)
  await waitForScene(page)
  await page.waitForTimeout(3_000)

  const { rows, colliders } = await auditScene(page)
  // eslint-disable-next-line no-console
  console.log(
    `\n── afterRain (${rows.length} interactions, ${colliders} colliders)\n` +
      rows
        .map(
          (r) =>
            `   ${r.id.padEnd(24)} (${String(r.x).padStart(6)},${String(r.z).padStart(7)}) r=${r.radius} ` +
            `ground=${r.ground} buried=${r.buriedBy}${r.inBounds ? '' : '  OUT-OF-BOUNDS'}`,
        )
        .join('\n'),
  )
  expect(colliders).toBeGreaterThan(0)

  const ids = rows.map((r) => r.id)
  for (const required of REQUIRED_IDS) expect(ids, `missing ${required}`).toContain(required)
  expect(new Set(ids).size, 'duplicate interaction ids').toBe(ids.length)

  const problems: string[] = []
  const BODY = 0.34
  for (const r of rows) {
    if (!r.inBounds) problems.push(`${r.id}: outside the play bounds at (${r.x}, ${r.z})`)
    if (r.ground === null) problems.push(`${r.id}: sits on non-finite ground`)
    if (r.radius < 1.2) problems.push(`${r.id}: radius ${r.radius} is too small to walk into`)
    if (r.radius <= r.buriedBy + BODY) problems.push(`${r.id}: unreachable (buried ${r.buriedBy}, radius ${r.radius})`)
    if (r.buriedBy > 0.5 && REQUIRED_IDS.includes(r.id as (typeof REQUIRED_IDS)[number])) {
      problems.push(`${r.id}: buried ${r.buriedBy} deep in a collider`)
    }
  }
  expect(problems, problems.join('\n')).toEqual([])
  expect(realErrors()).toEqual([])
})

test('a full night: drafts, radio, frosted glass, swing, then the dawn pier', async ({ page }) => {
  test.setTimeout(240_000)
  await freshGame(page)
  await jumpWithDebugPanel(page)
  await waitForScene(page)

  // Spawn: the chapter card and the opening beat.
  await page.waitForTimeout(3_500)
  await shot(page, '01-spawn')
  await clearDialogue(page)
  await page.waitForTimeout(1_500)

  // Not ready yet: Rowan is waiting, the notes are still ashore.
  await warpTo(page, 'after-rain-rowan')
  await interact(page, 'after-rain-rowan')
  await expect.poll(() => dialogueNow(page), { timeout: 5_000 }).not.toBeNull()
  expect((await dialogueNow(page))![0].text).toBe(AFTER_RAIN_DIALOGUE['afterRain.pierNotYet'][0].text)
  await clearDialogue(page)
  expect(await chapterNow(page)).toBe('afterRain')

  // The two coffee cups.
  await warpTo(page, 'after-rain-coffee')
  await interact(page, 'after-rain-coffee')
  await expect.poll(() => dialogueNow(page), { timeout: 5_000 }).not.toBeNull()
  await clearDialogue(page)

  // The radio, three stations.
  await warpTo(page, 'after-rain-radio')
  for (let i = 0; i < 3; i++) {
    const flash = await page.evaluate((target) => {
      const rt = (window as unknown as { __cpRuntime: any }).__cpRuntime
      rt.interactables.get(target).onInteract()
      return rt.memoryFlashback as number
    }, 'after-rain-radio')
    expect(flash, `tuning ${i + 1} should flash a memory`).toBeGreaterThan(0.2)
    await expect.poll(() => dialogueNow(page), { timeout: 5_000 }).not.toBeNull()
    expect((await dialogueNow(page))![0].text).toBe(RADIO_MEMORIES[i].lines[0].text)
    await clearDialogue(page)
  }

  // Draft 19: the real way, standing beside it and pressing E.
  const [first, ...rest] = UNSENT_DRAFTS
  await warpTo(page, `after-rain-${first.id}`)
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __cpStore: any }).__cpStore.prompt?.verb ?? null), {
      timeout: 5_000,
    })
    .toBe('open')
  await page.keyboard.press('KeyE')
  const modal = page.getByTestId('after-rain-draft-modal')
  await expect(modal).toBeVisible({ timeout: 5_000 })
  await expect(modal).toContainText(first.numberLabel)
  await page.waitForTimeout(800)
  await shot(page, '02-draft-modal')
  await page.getByTestId('fold-draft-btn').click()
  await expect(modal).toBeHidden({ timeout: 5_000 })
  await expect.poll(() => missionText(page), { timeout: 5_000 }).toContain('1/3')

  // The frosted conservatory glass: trace the heart, step back.
  await warpTo(page, 'after-rain-toast')
  await interact(page, 'after-rain-toast')
  await expect.poll(() => dialogueNow(page), { timeout: 5_000 }).not.toBeNull()
  await clearDialogue(page)

  await warpTo(page, 'after-rain-frost-glass')
  await interact(page, 'after-rain-frost-glass')
  const frost = page.getByTestId('after-rain-frost-modal')
  await expect(frost).toBeVisible({ timeout: 5_000 })
  await page.waitForTimeout(1_000)
  await shot(page, '03-frost-glass-fogged')
  await page.getByTestId('trace-frost-btn').click()
  await expect(page.getByTestId('finish-frost-btn')).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(1_200)
  await shot(page, '04-frost-glass-heart-revealed')
  await page.getByTestId('finish-frost-btn').click()
  await expect(frost).toBeHidden({ timeout: 5_000 })
  await expect.poll(() => dialogueNow(page), { timeout: 5_000 }).not.toBeNull()
  await clearDialogue(page)
  await page.waitForTimeout(1_000)
  await shot(page, '05-conservatory-glowing-heart')

  // The willow swing, then back on her feet.
  await warpTo(page, 'after-rain-swings')
  await interact(page, 'after-rain-swings')
  await expect.poll(() => dialogueNow(page), { timeout: 8_000 }).not.toBeNull()
  await page.waitForTimeout(1_500)
  await shot(page, '06-willow-swing')
  await clearDialogue(page)
  // Any key steps her off the swing, a beat after the last line.
  await page.waitForTimeout(1_100)
  await page.keyboard.press('KeyS')
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const rt = (window as unknown as { __cpRuntime: any }).__cpRuntime
          return rt.puppet === null && rt.playerControlEnabled === true
        }),
      { timeout: 10_000 },
    )
    .toBe(true)

  // Drafts 58 and 99, through the same modal (direct onInteract this time).
  for (const draft of rest) {
    await warpTo(page, `after-rain-${draft.id}`)
    await interact(page, `after-rain-${draft.id}`)
    await expect(modal).toBeVisible({ timeout: 5_000 })
    await expect(modal).toContainText(draft.numberLabel)
    await page.getByTestId('fold-draft-btn').click()
    await expect(modal).toBeHidden({ timeout: 5_000 })
  }
  await expect.poll(() => missionText(page), { timeout: 5_000 }).toContain('lantern bridge')
  // A released draft is no longer offered.
  expect(
    await page.evaluate(() => {
      const rt = (window as unknown as { __cpRuntime: any }).__cpRuntime
      return rt.interactables.get('after-rain-draft-19').enabled()
    }),
  ).toBe(false)
  await page.waitForTimeout(4_000) // the little boats drift out
  await shot(page, '07-paper-boats-adrift')

  // The dawn pier.
  await warpTo(page, 'after-rain-rowan')
  await page.waitForTimeout(800)
  await shot(page, '08-pier-before-reunion')
  await interact(page, 'after-rain-rowan')
  await expect.poll(() => dialogueNow(page), { timeout: 10_000 }).not.toBeNull()
  expect((await dialogueNow(page))![0].text).toBe(AFTER_RAIN_DIALOGUE['afterRain.reunion'][0].text)
  await page.waitForTimeout(5_000)
  await shot(page, '09-dawn-pier-reunion')

  // Read it all with E; the chapter should hand off to the PEARL lot.
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline && (await chapterNow(page)) === 'afterRain') {
    if (await dialogueNow(page)) await page.keyboard.press('KeyE')
    await page.waitForTimeout(400)
  }
  expect(await chapterNow(page)).toBe('parkingLot')
  await page.waitForTimeout(3_000)
  await shot(page, '10-handoff-parking-lot')

  expect(realErrors()).toEqual([])
})
