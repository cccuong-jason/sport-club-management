import { expect, type Locator, type Page } from '@playwright/test'

/*
 * The rules every player page keeps (DESIGN.md sections 5 and 9), measured on the page.
 */

/**
 * No rules and no outlines: groups are filled surfaces apart by space, so nothing in main draws a
 * border, except form fields.
 */
export async function expectNoLines(page: Page) {
  const lines = await page.locator('main').evaluateAll((mains) => {
    const found: string[] = []
    for (const el of mains.flatMap((m) => [...m.querySelectorAll<HTMLElement>('*')])) {
      if (el.closest('input, textarea, select, svg')) continue
      const cs = getComputedStyle(el)
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        const w = parseFloat(cs.getPropertyValue(`border-${side}-width`))
        const style = cs.getPropertyValue(`border-${side}-style`)
        if (w > 0 && style !== 'none' && el.getBoundingClientRect().width > 0) {
          found.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`)
          break
        }
      }
    }
    return found
  })
  expect(lines).toEqual([])
}

/**
 * Soft corners, the top bar included (ADR 0059): a game card is 26px round, a button 14 to 18px,
 * and no text has a shadow. The words on map markers are the one exception: their
 * halo keeps them readable over streets.
 */
export async function expectSoft(page: Page) {
  const found = await page.evaluate(() => {
    const out: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (el.closest('svg, script, style, .sr-only, nextjs-portal')) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      const cs = getComputedStyle(el)
      const name = `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`
      const corner = parseFloat(cs.borderTopLeftRadius)
      if (el.matches('.game-card') && corner !== 26) out.push(`card ${corner}px: ${name}`)
      if (el.matches('.btn')) {
        const round = cs.borderTopLeftRadius.endsWith('%') ? 999 : corner
        if (round < 14 || round > 18) out.push(`button ${round}px: ${name}`)
      }
      if (cs.textShadow !== 'none' && !el.closest('.map-marker')) out.push(`text-shadow: ${name}`)
    }
    return out
  })
  expect(found).toEqual([])
}

/** Every button, link and field a finger can hit in main is at least 44px high. */
export async function expectTouchTargets(page: Page) {
  const small = await page.locator('main').evaluateAll((mains) =>
    mains
      .flatMap((m) => [...m.querySelectorAll<HTMLElement>('a[href], button, select')])
      .filter((el) => {
        const r = el.getBoundingClientRect()
        // Links inside a sentence are exempt (WCAG 2.5.8), and hidden ones have no size.
        return (
          r.width > 0 &&
          r.height > 1 &&
          getComputedStyle(el).display !== 'inline' &&
          r.height < 43.5
        )
      })
      .map((el) => `${el.tagName.toLowerCase()} "${el.textContent?.trim().slice(0, 40)}"`),
  )
  expect(small).toEqual([])
}

/**
 * Nothing of the stage's or the hero's player lies over the giant time, nor over the page tabs. Where they come to rest:
 * a player moves when first seen, and waits in the middle of it while out of view.
 */
export async function expectClearOfPlayer(page: Page) {
  const heroes = page.locator(':is([data-hero], .next-game, .stage[data-drawn]):has([data-kick])')
  const coveredNow = () =>
    heroes.evaluateAll((all) =>
      all.flatMap((hero, index) => {
        const words = [
          hero.querySelector('[data-kick]')!,
          ...document.querySelectorAll('.topbar a'),
        ]
        const parts = [
          ...hero.querySelectorAll(
            ':is(.hero-figures, .next-figure, .stage-figure) :is([data-p=body], [data-p=ball])',
          ),
        ]
        return words.flatMap((word) => {
          const range = document.createRange()
          range.selectNodeContents(word)
          const w = range.getBoundingClientRect()
          // Without the line's own air above and below the digits.
          const air = w.height * 0.14
          return parts
            .map((p) => p.getBoundingClientRect())
            .filter(
              (p) =>
                w.width > 0 &&
                p.left < w.right &&
                p.right > w.left &&
                p.top < w.bottom - air &&
                p.bottom > w.top + air,
            )
            .map((p) => ({
              index,
              what: `${word.textContent}: ${Math.round(p.left)},${Math.round(p.top)}`,
            }))
        })
      }),
    )
  await expect(async () => {
    const covered = await coveredNow()
    if (covered[0]) await heroes.nth(covered[0].index).scrollIntoViewIfNeeded()
    expect(covered.map((c) => c.what)).toEqual([])
  }).toPass({ timeout: 15_000 })
}

/** A team's name stands on its own line and what is said about it under the name, on every width. */
export async function expectTeamWords(page: Page, list: Locator) {
  const size = page.viewportSize()!
  for (const width of [320, 360, 390, 1440]) {
    await page.setViewportSize({ width, height: size.height })
    const rows = await list.locator('.team-words').evaluateAll((all) =>
      all.map((row) => {
        const name = row.querySelector('b')!.getBoundingClientRect()
        const line = row.querySelector('small')!.getBoundingClientRect()
        return {
          said: row.textContent,
          below: line.top - name.bottom,
          aside: line.left - name.left,
        }
      }),
    )
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.below, `${width}px: ${row.said}`).toBeGreaterThanOrEqual(-1)
      expect(Math.abs(row.aside), `${width}px: ${row.said}`).toBeLessThan(1)
    }
  }
  await page.setViewportSize(size)
}
