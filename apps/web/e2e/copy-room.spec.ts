import { expect, test, type Page } from '@playwright/test'
import { stubMapTiles } from './map-tiles'

/* The landing's sentences may change: whatever they say, they keep their room (both languages). */
const SCREENS = [
  { width: 320, height: 640 },
  { width: 360, height: 740 },
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
]

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-390', 'sets its own sizes')
  await stubMapTiles(page)
})

/** Words cut off, out of the window, or over other words; what is meant to be cut is a picture. */
const broken = (page: Page) =>
  page.evaluate(() => {
    const wide = document.documentElement.clientWidth
    const all = [
      ...document.querySelectorAll<HTMLElement>(
        '.lp-head :is(a, button), .lp-say :is(h1, h2, p, a), .lp-part summary > :not([aria-hidden]), .lp-go, .lp-part[open] .lp-pop :is(a, button), .lp-card[data-show] > *, .lp-sports h2, .lp-lead, .lp-board :is(p, b, span), .lp-panel > b, .lp-foot p',
      ),
    ].filter(
      (el) =>
        el.checkVisibility({ visibilityProperty: true }) &&
        !el.closest('dialog') &&
        // For a screen reader alone.
        !(el.offsetWidth === 1 && el.offsetHeight === 1),
    )
    const boxes = all.map((el) => {
      // Only what is seen: a button may say more to a screen reader.
      const words = document.createRange()
      words.selectNodeContents(el)
      const hidden = el.querySelector('.sr-only')
      if (hidden) words.setEndBefore(hidden)
      const [w, own] = [words.getBoundingClientRect(), el.getBoundingClientRect()]
      // The display face's own box is much taller than its line.
      const inline = getComputedStyle(el).display === 'inline'
      const [top, bottom] = inline ? [w.top, w.bottom] : [own.top, own.bottom]
      return { el, box: { left: w.left, right: w.right, width: w.width, top, bottom } }
    })
    const name = (el: HTMLElement) => `${el.className || el.tagName}: ${el.textContent}`
    const cut = boxes
      .filter(
        ({ el, box }) =>
          box.left < -1 ||
          box.right > wide + 1 ||
          (!el.querySelector('.sr-only') && el.scrollWidth > el.clientWidth + 2),
      )
      .filter(({ el }) => getComputedStyle(el).display !== 'inline')
      .map(({ el }) => `cut ${name(el)}`)
    const group = ['.lp-head', '.lp-room .lp-say, .lp-board, .lp-bar', '.lp-city .lp-say, .lp-card']
    const over = group.flatMap((css) => {
      const here = boxes.filter(({ el, box }) => el.closest(css) && box.width > 1)
      return here.flatMap((a, i) =>
        here
          .slice(i + 1)
          .filter(({ el }) => !a.el.contains(el) && !el.contains(a.el))
          .filter(
            (b) =>
              Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 1 &&
              Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 1,
          )
          // An open question lies over the headline on purpose.
          .filter((b) => !a.el.closest('.lp-pop') && !b.el.closest('.lp-pop'))
          .map((b) => `${name(a.el)} over ${name(b.el)}`),
      )
    })
    const sideways = document.documentElement.scrollWidth - wide
    return [...cut, ...over, ...(sideways > 0 ? [`sideways ${sideways}px`] : [])]
  })

for (const locale of ['vi', 'en'] as const) {
  for (const text of [1, 2]) {
    test(`the landing's words keep their room at ${text * 100}% text, ${locale}`, async ({
      page,
    }) => {
      test.slow()
      await page.emulateMedia({ reducedMotion: 'reduce' })
      // The visitor's own text size, which also moves the breakpoints.
      if (text > 1) {
        const session = await page.context().newCDPSession(page)
        await session.send('Page.setFontSizes', { fontSizes: { standard: 16 * text } })
      }
      for (const size of SCREENS) {
        await test.step(`${size.width}px`, async () => {
          await page.setViewportSize(size)
          for (const query of [
            '',
            '?sport=volleyball&area=binh-thanh&level=3',
            '?sport=table_tennis&city=ha-noi',
            '?sport=basketball',
            '?sport=pickleball',
          ]) {
            await page.goto(`/${locale}${query}`)
            await page.evaluate(() => document.fonts.ready)
            await expect(page.locator('h1')).toHaveCount(1)
            expect.soft(await broken(page), `${size.width} ${query}`).toEqual([])
          }
          for (const part of ['sport', 'day', 'area', 'level']) {
            await page.locator(`[data-part=${part}] > summary`).click()
            if (part === 'day') await expect(page.locator('.lp-month')).toBeVisible()
            expect.soft(await broken(page), `${size.width} ${part}`).toEqual([])
            // The answers fit between the top bar and the questions, or stand under theirs.
            const room = await page.evaluate((part) => {
              const height = (css: string) =>
                document.querySelector(css)!.getBoundingClientRect().height
              const pop = document.querySelector(`[data-part=${part}] .lp-pop`)!
              if (getComputedStyle(pop).position === 'static') return 0
              // A sheet at the lower edge has the whole window.
              if (getComputedStyle(pop).position === 'fixed') return pop.getBoundingClientRect().top
              const bars = height('.lp-head') + height('.lp-bar')
              return innerHeight - bars - height(`[data-part=${part}] .lp-pop`)
            }, part)
            expect.soft(room, `${size.width} ${part}`).toBeGreaterThanOrEqual(0)
            await page.keyboard.press('Escape')
          }
        })
      }
    })
  }
}
