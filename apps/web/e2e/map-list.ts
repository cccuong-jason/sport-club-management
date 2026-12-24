import { expect, type Locator, type Page } from '@playwright/test'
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

/** The cards of the games being browsed, one sport or one place at a time (ADR 0060). */
export const listedCards = (page: Page) => page.locator('main .carousel [data-match-card]')

/**
 * Presses a band until its games are there: the list is on screen before its script has loaded,
 * and a press that early does nothing.
 */
const openBand = (page: Page, band: Locator) =>
  expect(async () => {
    if ((await listedCards(page).count()) === 0) await band.click({ timeout: 1000 })
    await expect(listedCards(page).first()).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 10_000 })

/** The list open on one sport: its band, then a card per game. */
export async function openSport(page: Page, sport: string) {
  await openList(page)
  await openBand(page, page.locator(`main .deck-band[data-sport="${sport}"]`).first())
}

/**
 * Chooses a listed game on the rail and gives back where its action is: on its card, or docked at
 * the lower edge of a phone's sheet.
 */
export async function chooseGame(page: Page, card: Locator) {
  const id = await card.locator('xpath=ancestor::li[@data-card]').getAttribute('data-card')
  const item = page.locator(`main .carousel > [data-card="${id}"]`)
  // Cards still moving from an earlier scroll (the contrast camera's) choose the one they stop at.
  await expect(async () => {
    await page.locator(`main .rail [data-game="${id}"]`).click({ timeout: 1000 })
    await expect(item).toHaveAttribute('aria-current', 'true', { timeout: 1000 })
  }).toPass({ timeout: 10_000 })
  return (page.viewportSize()?.width ?? 0) >= 1024 ? item : page.locator('main .join-dock')
}

/** Calls `check` with the cards of each sport in the list, one sport after the other. */
export async function eachSport(page: Page, check: (sport: string) => Promise<void>) {
  await openList(page)
  const bands = page.locator('main .deck-band')
  await expect(bands.first()).toBeVisible()
  for (let i = 0; i < (await bands.count()); i++) {
    const sport = (await bands.nth(i).getAttribute('data-sport'))!
    await openBand(page, bands.nth(i))
    await check(sport)
    await page.getByRole('button', { name: msg('vi', 'GamesMap.place.back') }).click()
    await expect(bands.first()).toBeVisible()
  }
}

/** Phones: back to the peeking sheet, so the map is in reach (a full sheet's tap wraps to peek). */
export async function closeList(page: Page) {
  if ((page.viewportSize()?.width ?? 0) >= 1024) return
  const handle = page.getByRole('button', { name: msg('vi', 'GamesMap.sheet.handle') })
  for (let i = 0; i < 3 && (await handle.getAttribute('aria-expanded')) === 'true'; i++)
    await handle.click()
  await expect(handle).toHaveAttribute('aria-expanded', 'false')
}
