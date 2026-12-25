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
        // A word on the card stays on one line and inside it, clear of the ball.
        const broken = await page.evaluate(() => {
          const card = document.querySelector('.pick')!.getBoundingClientRect()
          return [
            ...document.querySelectorAll<HTMLElement>(
              '.pick > button > :is(span, b):not(.sr-only)',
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
          const cut = await page
            .locator('dialog[open] a')
            .evaluateAll((all) =>
              all.filter((a) => a.scrollWidth > a.clientWidth + 1).map((a) => a.textContent),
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
