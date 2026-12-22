import { expect, type Page } from '@playwright/test'
import { msg } from './messages'

/**
 * The Games page is a map (ADR 0055): below 1024px its list is a bottom sheet, opened here to
 * full (the handle loads with the sheet's own chunk, so this waits for it). Wider, it is a
 * column beside the map and there is nothing to open.
 */
export async function openList(page: Page) {
  await expect(page.getByRole('region', { name: msg('vi', 'GamesMap.listLabel') })).toBeAttached()
  if ((page.viewportSize()?.width ?? 0) >= 1024) return
  const handle = page.getByRole('button', { name: msg('vi', 'GamesMap.sheet.handle') })
  // Up a stop twice: ArrowUp never wraps, so this ends on full from any stop.
  await handle.focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
}

/** The list's cards that are in the map's view (or have no place), as a locator. */
export const listedCards = (page: Page) => page.locator('main li:not([hidden]) [data-match-card]')

/** Phones: back to the peeking sheet, so the map is in reach (a full sheet's tap wraps to peek). */
export async function closeList(page: Page) {
  if ((page.viewportSize()?.width ?? 0) >= 1024) return
  const handle = page.getByRole('button', { name: msg('vi', 'GamesMap.sheet.handle') })
  for (let i = 0; i < 3 && (await handle.getAttribute('aria-expanded')) === 'true'; i++)
    await handle.click()
  await expect(handle).toHaveAttribute('aria-expanded', 'false')
}
