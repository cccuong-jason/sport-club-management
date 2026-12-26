import { expect, test } from '@playwright/test'
import { stubMapTiles } from './map-tiles'
import { msg } from './messages'

/* The landing's sentences may change: whatever they say, they keep their room (both languages). */
const SCREENS = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-390', 'sets its own sizes')
  await stubMapTiles(page)
})

for (const locale of ['vi', 'en'] as const) {
  test(`the best game is told whole and once, ${locale}`, async ({ page }) => {
    const strip = page.locator('.finder-answer')
    await page.goto(`/${locale}`)
    await page.locator('.pick-day').click()
    const days = await page
      .locator('.cal td a')
      .evaluateAll((all) =>
        all.slice(0, 7).map((a) => new URL((a as HTMLAnchorElement).href).search),
      )
    // Every day for a sport with few games: some of the answers are on another day.
    const asked = ['badminton', 'tennis', 'table_tennis'].flatMap((sport) =>
      days.map((d) => `${d}&sport=${sport}`),
    )
    let otherDay = 0
    for (const size of SCREENS) {
      await page.setViewportSize(size)
      for (const query of [...asked, '?area=thu-duc&level=4', '?area=quan-7&sport=tennis']) {
        await page.goto(`/${locale}${query}`)
        const told = await strip.evaluate((el) => {
          const box = el.getBoundingClientRect()
          const parts = [...el.querySelectorAll<HTMLElement>(':scope > b, :scope > div > *')]
          const seen = parts.map((p) => {
            const words = document.createRange()
            words.selectNodeContents(p)
            return { text: p.innerText, words: words.getBoundingClientRect(), p }
          })
          const button = el.querySelector('.btn')!.getBoundingClientRect()
          return {
            texts: seen.map((s) => s.text),
            // Clipped, out of the strip, or under the button.
            cut: seen
              .filter(
                ({ words: w, p }) =>
                  w.width === 0 ||
                  p.scrollWidth > p.clientWidth + 1 ||
                  getComputedStyle(p).textOverflow === 'ellipsis' ||
                  w.left < box.left ||
                  w.right > button.left ||
                  w.top < box.top ||
                  w.bottom > box.bottom,
              )
              .map((s) => s.text),
          }
        })
        const at = `${size.width}px ${query}`
        expect(told.cut, at).toEqual([])
        const [, when, venue, ...rest] = told.texts
        expect(venue, at).toBeTruthy()
        // The date or the word for the day stands in one place.
        const all = told.texts.join('\n').toLowerCase()
        expect(all.split(when!.toLowerCase()).length - 1, at).toBe(1)
        const date = /\d+\/\d+/.exec(when!)?.[0]
        if (date) expect(all.split(date).length - 1, at).toBe(1)
        if (rest.includes(msg(locale, 'Landing.copy.notDay'))) otherDay++
      }
    }
    expect(otherDay).toBeGreaterThan(0)
  })

  test(`the weekend can be picked on any day, ${locale}`, async ({ page }) => {
    for (const size of SCREENS) {
      await page.setViewportSize(size)
      await page.goto(`/${locale}`)
      await page.locator('.pick-day').click()
      const weekend = page
        .locator('.cal-quick')
        .getByRole('link', { name: new RegExp(`^${msg(locale, 'Landing.ui.weekend')}`) })
      await expect(weekend).toBeInViewport({ ratio: 1 })
      await weekend.click()
      await expect(page.locator('.pick-day')).toContainText(msg(locale, 'Landing.ui.weekend'))
      await expect(page).toHaveURL(/days=[\d-]{10},[\d-]{10}$/)
      await expect(page.locator('.pick-day b')).toHaveText(/^\d{1,2}(\/\d+)?\u2013\d{1,2}(\/\d+)?$/)
      await page.reload()
      await expect(page.locator('.pick-day')).toContainText(msg(locale, 'Landing.ui.weekend'))
    }
  })

  test(`the landing's words keep their room, ${locale}`, async ({ page }) => {
    for (const size of SCREENS) {
      await test.step(`${size.width}px`, async () => {
        await page.setViewportSize(size)
        await page.goto(`/${locale}`)
        await expect(page.locator('h1')).toHaveCount(1)
        // A word on the card stays on one line and inside it, clear of the ball.
        const broken = await page.evaluate(() => {
          const card = document.querySelector('.pick')!.getBoundingClientRect()
          return [
            ...document.querySelectorAll<HTMLElement>(
              '.pick > button > :is(span, b, small):not(.sr-only)',
            ),
          ]
            .filter((label) => {
              const words = document.createRange()
              words.selectNodeContents(label)
              const box = words.getBoundingClientRect()
              return words.getClientRects().length !== 1 || box.right > card.right - 8
            })
            .map((label) => label.textContent)
        })
        expect(broken).toEqual([])
        // In a sheet no answer is cut.
        for (const part of ['sport', 'level', 'day']) {
          await page.locator(`.pick-${part}`).click()
          const cut = await page.locator('dialog[open] a').evaluateAll((all) =>
            all
              .filter((a) => {
                // Cut off, or a number running into what is drawn beside it.
                const number = a.querySelector(':scope > b')
                const [n, next] = [number, number?.nextElementSibling].map((e) =>
                  e?.getBoundingClientRect(),
                )
                const over =
                  n &&
                  next &&
                  Math.min(n.right, next.right) - Math.max(n.left, next.left) > 1 &&
                  Math.min(n.bottom, next.bottom) - Math.max(n.top, next.top) > 1
                return (
                  a.scrollWidth > a.clientWidth + 1 ||
                  over ||
                  (number && number.scrollWidth > n!.width + 1)
                )
              })
              .map((a) => a.textContent),
          )
          expect(cut).toEqual([])
          await page.keyboard.press('Escape')
        }
        // The first screen shows the map, the game that suits, and its button.
        await expect(page.locator('.city-map')).toBeInViewport()
        await expect(page.locator('.finder-answer .btn')).toBeInViewport({ ratio: 1 })
      })
    }
  })
}
