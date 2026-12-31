import { expect, type Locator, type Page } from '@playwright/test'

/** The words on screen; a pitch's number is tied to its name by a space that never breaks. */
const words = async (at: Locator) => (await at.innerText()).replaceAll('\u00a0', ' ')

/** Opens the day of the schedule that holds a text: this month first, then the next. */
export async function openDayWith(page: Page, ...texts: string[]) {
  for (const step of ['this', 'next']) {
    if (step === 'this') await page.goto('/vi/games/mine')
    else {
      // Back to this month's grid, and one month on.
      await page.goto('/vi/games/mine')
      await page.goto((await page.locator('[data-turn="right"]').getAttribute('href'))!)
    }
    const days = await page
      .locator('.schedule-month a[data-day]:has(.sport-ball)')
      .evaluateAll((all) => all.map((a) => a.getAttribute('href')!))
    for (const href of days) {
      await page.goto(href)
      const day = await words(page.locator('.schedule-day'))
      if (texts.every((t) => day.includes(t))) return
    }
  }
  expect(null, `a day of the schedule with ${texts.join(' and ')}`).toBeTruthy()
}

/** From the schedule to the page of a game: its day, the game itself where the day has several, its title. */
export async function openPageOf(page: Page, venue: string) {
  await openDayWith(page, venue)
  const open = page.locator('.schedule-day .open-game')
  if (!(await words(open)).includes(venue))
    await page
      .locator('.schedule-day .game-item', { hasText: venue })
      .locator('.game-press')
      .click()
  await expect(open).toContainText(venue)
  await open.locator('.schedule-page').click()
}
