import { expect, type Page } from '@playwright/test'
import { msg } from './messages'

/**
 * Turns the schedule's sheet to the day that holds a text: this month first, then the next. Days with
 * something on them say how many in their name, also when it was called off.
 */
export async function openDayWith(page: Page, ...texts: string[]) {
  const said = msg('vi', 'Games.count', { count: 1 }).replace(/^\d+\s*/, '')
  for (const step of ['this', 'next']) {
    if (step === 'this') await page.goto('/vi/games/mine')
    else {
      // Back to this month's sheet, and one leaf on.
      await page.goto('/vi/games/mine')
      await page.goto((await page.locator('[data-turn="right"]').getAttribute('href'))!)
    }
    const days = await page
      .locator('.month-sheet a[data-day]')
      .evaluateAll(
        (all, word) =>
          all
            .filter((a) => a.getAttribute('aria-label')!.endsWith(` ${word}`))
            .map((a) => a.getAttribute('href')!),
        said,
      )
    for (const href of days) {
      await page.goto(href)
      const day = await page.locator('.schedule-day').innerText()
      if (texts.every((t) => day.includes(t))) return
    }
  }
  expect(null, `a day of the schedule with ${texts.join(' and ')}`).toBeTruthy()
}
