import { expect, test, type Page } from '@playwright/test'
import { stubMapTiles } from './map-tiles'

/*
 * The type of facts (ADR 0075): labels, values and table cells are in the information face and
 * upright, and a page slants at most one text, its biggest number or its title. The logo is drawn,
 * not text. The gallery shows many cards and is left out. On the landing nothing leans and no
 * panel, button or photograph is cut askew (ADR 0087).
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

/** Every text that leans, by its face or by a transform around it. */
const slanted = (page: Page) =>
  page.evaluate(() => {
    const found = new Set<Element>()
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) {
      const el = texts.currentNode.parentElement!
      if (!texts.currentNode.textContent?.trim()) continue
      if (el.closest('script, style, noscript, .sr-only')) continue
      if (!el.checkVisibility({ visibilityProperty: true })) continue
      const { fontStyle } = getComputedStyle(el)
      let m = new DOMMatrix()
      for (let e: Element | null = el; e; e = e.parentElement) {
        const own = getComputedStyle(e).transform
        if (own !== 'none') m = new DOMMatrix(own).multiply(m)
      }
      const size = Math.abs(m.a * m.d - m.b * m.c) || 1
      const leans = Math.abs(m.a * m.c + m.b * m.d) > 0.02 * size
      if (leans || fontStyle !== 'normal') found.add(el)
    }
    return [...found].map((el) => el.textContent!.trim().slice(0, 40))
  })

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

/** Boxes cut by a shape with a slanted edge. The sign for "play" is a triangle. */
const askew = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.landing-page *')]
      .filter((el) => !el.matches('.lp-stop > i'))
      .flatMap((el) => [null, '::before', '::after'].map((part) => [el, part] as const))
      .filter(([el, part]) => {
        const shape = /^polygon\((.*)\)$/.exec(getComputedStyle(el, part).clipPath)?.[1]
        if (!shape) return false
        const points = shape.split(',').map((p) => p.trim().split(/ (?![^(]*\))/))
        return points.some((p, i) => {
          const q = points[(i + 1) % points.length]!
          return p[0] !== q[0] && p[1] !== q[1]
        })
      })
      .map(([el, part]) => `${el.className}${part ?? ''}`),
  )

test('on the landing nothing leans and nothing is cut askew', async ({ page }) => {
  // At rest: the headline leans while it slides in.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const query of LANDING) {
    await page.goto(`/vi${query}`)
    await expect(page.locator('h1')).toHaveCSS('font-weight', '800')
    expect(await slanted(page), query).toEqual([])
    expect(await askew(page), query).toEqual([])
    expect(await otherFaces(page), query).toEqual([])
  }
})

test('signed-in pages slant one text at most', async ({ page }) => {
  await page.goto('/api/test-auth?as=e2e_admin&next=/vi/home')
  await check(page, SIGNED_IN)
})
