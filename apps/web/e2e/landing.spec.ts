import { expect, test } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { cardTextContrast } from './card-contrast'
import { msg, msgRe } from './messages'

test('landing renders in Vietnamese by default', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/vi\/?$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi')
  await expect(page.locator('h1').first()).toBeVisible()
})

test('landing has no horizontal scroll', async ({ page }) => {
  await page.goto('/vi')
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
})

test('landing passes axe (serious/critical)', async ({ page }) => {
  await page.goto('/vi')
  await expectNoSeriousA11yViolations(page)
})

test('landing shows open games and leads to sign-up; the language links work', async ({ page }) => {
  await page.goto('/vi')
  await expect(page.getByRole('link', { name: msg('vi', 'Landing.hero.find') })).toHaveAttribute(
    'href',
    '/vi/sign-up?redirect_url=%2Fvi%2Fgames',
  )
  // Every open game leads a visitor to sign-up, never to a join action.
  const games = page.locator('main [data-open-games] [data-match-card]')
  await expect(games.first()).toBeVisible()
  await expect(games.locator('button')).toHaveCount(0)
  await expect(games.locator('a:not([href*="/sign-up?redirect_url="])')).toHaveCount(0)
  expect(await cardTextContrast(page, '.hero')).toEqual([])
  expect(await cardTextContrast(page, '.topbar')).toEqual([])
  await page.getByRole('link', { name: msgRe('vi', 'Shell.language.en') }).click()
  await expect(page).toHaveURL(/\/en$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})

test('the hero picture is the largest paint, right-sized and early; no spare fonts', async ({
  page,
}, info) => {
  const fonts: string[] = []
  page.on('request', (r) => r.resourceType() === 'font' && fonts.push(r.url()))
  const response = await page.goto('/vi', { waitUntil: 'load' })
  const phone = info.project.name === 'mobile-390'
  expect(response!.headers()['link']).toContain('/sport/all-hero-phone.v1.avif')

  // It really loaded (a redirected or missing file is 0 wide) and has a pixel for each on screen.
  const image = page.locator('.hero-scene img')
  await expect(image).toHaveJSProperty('complete', true)
  const seen = await image.evaluate((el: HTMLImageElement) => ({
    file: el.currentSrc.replace(/.*\//, ''),
    natural: el.naturalWidth,
    width: el.getBoundingClientRect().width,
    lazy: el.loading === 'lazy',
    moving: [el, el.closest('.hero-scene')!].flatMap((e) => e.getAnimations()).length,
  }))
  if (phone) expect(seen.file).toBe('all-hero-phone.v1.avif')
  else expect(seen.file).toMatch(/^all-hero-(1440|1984)\.v1\.avif$/)
  // `naturalWidth` is divided by the density a srcset chose, so compare with the box.
  expect(seen.natural).toBeGreaterThanOrEqual(Math.floor(seen.width * 0.98))
  expect(seen).toMatchObject({ lazy: false, moving: 0 })

  const largest = await page.evaluate(
    () =>
      new Promise<string | undefined>((done) =>
        new PerformanceObserver((list) =>
          done(
            (list.getEntries().at(-1) as PerformanceEntry & { element?: Element })?.element
              ?.tagName,
          ),
        ).observe({ type: 'largest-contentful-paint', buffered: true }),
      ),
  )
  expect(largest).toBe('IMG')

  // One file per weight; the extra Latin letters are not on this page.
  await page.evaluate(() => document.fonts.ready)
  expect(fonts.length).toBeLessThanOrEqual(5)
  expect(fonts.filter((f) => f.includes('-ext.'))).toEqual([])
})
