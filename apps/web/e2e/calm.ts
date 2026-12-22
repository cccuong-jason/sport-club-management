import { expect, type Page } from '@playwright/test'

/*
 * The flat rules every player page keeps (DESIGN.md sections 5 and 9), measured on the page.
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
 * Sharp and flat, the top bar included: no rounded corner and no text shadow on anything drawn.
 * An avatar photo may be round; screen-reader-only text is not drawn.
 */
export async function expectSharp(page: Page) {
  const found = await page.evaluate(() => {
    const out: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (el.closest('svg, script, style, .sr-only, [data-avatar], nextjs-portal')) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      const cs = getComputedStyle(el)
      const name = `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`
      const corners = [
        cs.borderTopLeftRadius,
        cs.borderTopRightRadius,
        cs.borderBottomRightRadius,
        cs.borderBottomLeftRadius,
      ]
      if (corners.some((c) => parseFloat(c) > 0)) out.push(`radius: ${name}`)
      if (cs.textShadow !== 'none') out.push(`text-shadow: ${name}`)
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
