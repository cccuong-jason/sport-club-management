import { expect, test } from '@playwright/test'
import { stubMapTiles } from './map-tiles'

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
  test(`the landing's words keep their room, ${locale}`, async ({ page }) => {
    for (const size of SCREENS) {
      await test.step(`${size.width}px`, async () => {
        await page.setViewportSize(size)
        await page.goto(`/${locale}`)
        await expect(page.locator('h1')).toHaveCount(1)
        // A question never runs into the way to its other answers.
        const clashes = await page.evaluate(() =>
          [...document.querySelectorAll('.finder-tray nav')].flatMap((nav) => {
            const summary = nav.querySelector('summary')
            const h2 = nav.querySelector('h2')
            if (!summary || !h2) return []
            const words = document.createRange()
            words.selectNodeContents(h2)
            const room = summary.getBoundingClientRect().left
            return [...words.getClientRects()].some((r) => r.right > room - 4)
              ? [h2.textContent]
              : []
          }),
        )
        expect(clashes).toEqual([])
        // A label stays on one line and is never cut.
        const broken = await page.evaluate(() =>
          [
            ...document.querySelectorAll<HTMLElement>(
              '.finder-tray :is(a, summary) > span:not(.sr-only, .player)',
            ),
          ]
            .filter((label) => label.checkVisibility())
            .filter((label) => {
              const words = document.createRange()
              words.selectNodeContents(label)
              const lines = new Set([...words.getClientRects()].map((r) => Math.round(r.top)))
              const cut = label.scrollWidth > label.clientWidth + 1 && label.clientWidth > 0
              return lines.size > 1 || cut
            })
            .map((label) => label.textContent),
        )
        expect(broken).toEqual([])
        // The first screen shows the map, the game that suits, and its button.
        await expect(page.locator('.city-map')).toBeInViewport()
        await expect(page.locator('.finder-answer .btn')).toBeInViewport({ ratio: 1 })
      })
    }
  })
}
