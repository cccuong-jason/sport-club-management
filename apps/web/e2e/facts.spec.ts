import { expect, test, type Page } from '@playwright/test'
import { stubMapTiles } from './map-tiles'

/*
 * The type of facts (ADR 0075): labels, values and table cells are in the information face and
 * upright, and a page slants at most one text, its biggest number or its title. The logo is drawn,
 * not text. The gallery shows many cards and is left out. The landing has the common flat style
 * (ADR 0081): its display face leans as a whole, and nothing else on it does.
 */

const LANDING = ['', '?sport=badminton&level=2']
const PUBLIC = ['/sign-in', '/forgot-password']
const SIGNED_IN = [
  '/home',
  '/games',
  '/games/mine',
  '/games/new',
  '/teams',
  '/team',
  '/dashboard',
  '/events',
  '/calendar',
  '/voting',
  '/seasons',
  '/funds',
  '/reports/attendance',
  '/venues',
  '/profile',
  '/profile/edit',
  '/profile/figure',
  '/profile/account',
]

/** Every text that leans, by its face or by a transform around it; `except` is a face that may. */
const slanted = (page: Page, except?: string) =>
  page.evaluate((except) => {
    const found = new Set<Element>()
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) {
      const el = texts.currentNode.parentElement!
      if (!texts.currentNode.textContent?.trim()) continue
      if (el.closest('script, style, noscript, .sr-only')) continue
      if (!el.checkVisibility({ visibilityProperty: true })) continue
      const { fontFamily, fontStyle } = getComputedStyle(el)
      const may = except !== undefined && fontFamily.split(',')[0]?.includes(except)
      let m = new DOMMatrix()
      for (let e: Element | null = el; e; e = e.parentElement) {
        const own = getComputedStyle(e).transform
        if (own !== 'none') m = new DOMMatrix(own).multiply(m)
      }
      const size = Math.abs(m.a * m.d - m.b * m.c) || 1
      const leans = Math.abs(m.a * m.c + m.b * m.d) > 0.02 * size
      if (leans || (fontStyle !== 'normal' && !may)) found.add(el)
    }
    return [...found].map((el) => el.textContent!.trim().slice(0, 40))
  }, except)

/** Facts by what they are in the markup, and whether they use the information face. */
const otherFaces = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main :is(td, th, .game-card-facts dd, .facts dd)')]
      // The days of a calendar are buttons and links, not facts.
      .filter((el) => !el.closest('[aria-labelledby^="cal-"], .month-sheet'))
      .filter((el) => !getComputedStyle(el).fontFamily.includes('Info Condensed'))
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 30)}`),
  )

async function check(page: Page, paths: readonly string[]) {
  const wrong: Record<string, unknown> = {}
  for (const path of paths) {
    await page.goto(`/vi${path}`)
    const [lean, faces] = [await slanted(page), await otherFaces(page)]
    if (lean.length > 1) wrong[path] = lean
    if (faces.length > 0) wrong[`${path} faces`] = faces
  }
  expect(wrong).toEqual({})
}

test.beforeEach(({ page }) => stubMapTiles(page))

test('public pages slant one text at most', ({ page }) => check(page, PUBLIC))

test('on the landing only the display face leans', async ({ page }) => {
  // At rest: the headline leans more while it slides in.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const query of LANDING) {
    await page.goto(`/vi${query}`)
    await expect(page.locator('h1')).toHaveCSS('font-style', 'italic')
    expect(await slanted(page, 'Saira'), query).toEqual([])
    expect(await otherFaces(page), query).toEqual([])
  }
})

test('signed-in pages slant one text at most', async ({ page }) => {
  await page.goto('/api/test-auth?as=e2e_admin&next=/vi/home')
  await check(page, SIGNED_IN)
})
