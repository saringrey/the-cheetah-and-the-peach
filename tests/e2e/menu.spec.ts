import { expect, test } from '@playwright/test'

/** Starts black and goes straight to the title menu. */
test('black, then the menu', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/?alwaysRun=1')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/?alwaysRun=1')
  // Black until the menu is ready: no loading screen, and no menu behind one.
  await expect(page.getByRole('progressbar')).toHaveCount(0)
  await page.getByRole('button', { name: 'New Game' }).waitFor({ timeout: 20_000 })
  await page.waitForTimeout(3_500)
  await page.screenshot({ path: 'shots/m-01-menu.png' })
})
