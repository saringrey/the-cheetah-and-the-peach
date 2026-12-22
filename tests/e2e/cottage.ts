import type { Page } from '@playwright/test'

/** A new game opens in the cabin; jump on to the cottage, where these specs begin. */
export async function toCottage(page: Page) {
  await page.waitForTimeout(400)
  await page.keyboard.press('Shift+Backquote')
  await page.getByTestId('debug-jump-cottage').click()
  await page.keyboard.press('Shift+Backquote')
}
