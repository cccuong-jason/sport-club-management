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

/** The games in the list: one open, the others as rows. */
export const listedCards = (page: Page) =>
  page.locator('main .game-list > li').filter({ visible: true })
/** The one open game, with its actions. */
export const openedGame = (page: Page) =>
  page.locator('main .game-opened').filter({ visible: true })

/** The dock of sports on the map. */
export const sportDock = (page: Page) =>
  page.getByRole('navigation', { name: msg('vi', 'GamesMap.sports.label') })

/** The list open on one sport, chosen in the dock. */
export async function openSport(page: Page, sport: string) {
  await closeList(page)
  await sportDock(page).locator(`a[href*="sport=${sport}"]`).click()
  await expect(page).toHaveURL(new RegExp(`sport=${sport}`))
  await openList(page)
  await expect(listedCards(page).first()).toBeVisible()
}

/** Opens a listed game in its place and gives it back, with its actions. */
export async function chooseGame(page: Page, card: Locator) {
  const id = await card.evaluate(
    (li: HTMLElement) =>
      li.dataset.card ?? li.querySelector<HTMLElement>('[data-game]')!.dataset.game!,
  )
  const opened = page.locator(`main [data-card="${id}"]`)
  // The list is on screen before its script has loaded: a press that early does nothing.
  await expect(async () => {
    if ((await opened.count()) === 0)
      await page.locator(`main [data-game="${id}"]`).click({ timeout: 1000 })
    await expect(opened).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 10_000 })
  return opened
}

/** Calls `check` with the list on each sport that has games, one after the other. */
export async function eachSport(page: Page, check: (sport: string) => Promise<void>) {
  const links = sportDock(page).locator('li:not([data-none]) a[href*="sport="]')
  await expect(links.first()).toBeAttached()
  const sports = await links.evaluateAll((all) =>
    all.map((a) => new URL((a as HTMLAnchorElement).href).searchParams.get('sport')!),
  )
  for (const sport of sports) {
    await openSport(page, sport)
    await check(sport)
  }
}

/** Phones: down to the header, so the map is in reach (a full sheet's tap wraps to low). */
export async function closeList(page: Page) {
  if ((page.viewportSize()?.width ?? 0) >= 1024) return
  const handle = page.getByRole('button', { name: msg('vi', 'GamesMap.sheet.handle') })
  // Down a stop twice: ArrowDown never wraps.
  await handle.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(handle).toHaveAttribute('aria-expanded', 'false')
}
