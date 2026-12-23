import { expect, type Page } from '@playwright/test'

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
      // The one line of the approved game card: between its host and its venue (ADR 0059).
      if (el.matches('.game-card-row + .game-card-row')) continue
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
      if (cs.textShadow !== 'none' && !el.closest('.around-pin, .map-marker'))
        out.push(`text-shadow: ${name}`)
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
