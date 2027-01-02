import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { stubMapTiles } from './map-tiles'

/*
 * The narrowest phones: no page scrolls sideways, in either language. What sticks out also leaves
 * its own ground, so its contrast goes with it.
 */

const WIDTHS = [320, 360]
const PUBLIC = [
  '',
  '/sign-in',
  '/sign-up',
  '/forgot-password',
  '/no-such-page/at-all',
  '/offline',
  '/privacy',
  '/terms',
]
const SIGNED_IN = [
  '/home',
  '/games',
  '/games/mine',
  '/games/new',
  '/teams',
  '/team',
  '/onboarding',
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
  '/profile/account/delete',
]
const EMPTY = ['/teams', '/games/mine', '/events', '/calendar', '/voting', '/funds', '/profile']

/** How far the page can be moved sideways at each width, by address. */
async function sideways(page: Page, paths: readonly string[]) {
  const wide: string[] = []
  for (const path of paths) {
    await page.goto(path)
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 640 })
      const by = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      if (by > 0) wide.push(`${path} at ${width}: ${by}px`)
    }
  }
  return wide
}

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-390', 'sets its own widths')
  await stubMapTiles(page)
})

for (const locale of ['vi', 'en'] as const) {
  test(`no page scrolls sideways on a narrow phone, ${locale}`, async ({ page }) => {
    test.slow()
    const at = (paths: string[]) => paths.map((p) => `/${locale}${p}`)
    const wide = await sideways(page, at(PUBLIC))
    await page.goto(`/api/test-auth?as=e2e_admin&next=/${locale}/home`)
    wide.push(...(await sideways(page, at(SIGNED_IN))))
    // The same pages with nothing on them (ADR 0083).
    await page.goto(`/api/test-auth?as=e2e_quiet&next=/${locale}/home`)
    wide.push(...(await sideways(page, at(EMPTY))))
    expect(wide).toEqual([])
  })

  test(`the landing's top bar is whole and readable on a narrow phone, ${locale}`, async ({
    page,
  }) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 640 })
      await page.goto(`/${locale}`)
      const ends = await page
        .locator('.lp-head:not(dialog *) > :is(a, button)')
        .evaluateAll((links) => links.map((a) => a.getBoundingClientRect().right))
      expect(Math.max(...ends)).toBeLessThanOrEqual(width)
      await expect(page.locator('.lp-head > .lp-btn').first()).toBeVisible()
      // The other language is in the menu.
      await page.locator('.lp-head > .lp-burger').first().click()
      await expect(page.locator(`dialog a[lang=${locale === 'vi' ? 'en' : 'vi'}]`)).toBeVisible()
      await expectNoSeriousA11yViolations(page)
    }
  })
}
