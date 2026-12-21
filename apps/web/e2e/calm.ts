import { expect, type Page } from '@playwright/test'

/**
 * Calm (DESIGN.md section 5): no rules and no outlines on a player page. Groups are filled
 * surfaces apart by space, so nothing in main draws a border, except form fields (inputs keep
 * theirs) and the inside of the night cards and the player card (art, not chrome).
 */
export async function expectNoLines(page: Page) {
  const lines = await page.locator('main').evaluate((main) => {
    const found: string[] = []
    for (const el of main.querySelectorAll<HTMLElement>('*')) {
      if (el.closest('.fl-wrap, [data-card-art], input, textarea, select, svg')) continue
      const cs = getComputedStyle(el)
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
        const w = parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`))
        const style = cs.getPropertyValue(`border-${side.toLowerCase()}-style`)
        if (w > 0 && style !== 'none' && el.getBoundingClientRect().width > 0) {
          found.push(`${el.tagName.toLowerCase()}.${el.className.toString().slice(0, 60)}`)
          break
        }
      }
    }
    return found
  })
  expect(lines).toEqual([])
}
