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

test('the headline is the largest paint, no picture is waited for; no spare fonts', async ({
  page,
}) => {
  const fonts: string[] = []
  page.on('request', (r) => r.resourceType() === 'font' && fonts.push(r.url()))
  await page.goto('/vi', { waitUntil: 'load' })
  await expect(page.locator('.hero img')).toHaveCount(0)
  // A line of players, and one kit that nobody wears.
  await expect(page.locator('.hero [data-player]')).toHaveCount(5)
  await expect(page.locator('.hero [data-player][data-wear="0"]')).toHaveCount(1)

  const largest = await page.evaluate(
    () =>
      new Promise<string | undefined>((done) =>
        new PerformanceObserver((list) =>
          done((list.getEntries().at(-1) as PerformanceEntry & { element?: Element })?.element?.id),
        ).observe({ type: 'largest-contentful-paint', buffered: true }),
      ),
  )
  expect(largest).toBe('landing-title')

  // One file per weight; the extra Latin letters are not on this page.
  await page.evaluate(() => document.fonts.ready)
  expect(fonts.length).toBeLessThanOrEqual(5)
  expect(fonts.filter((f) => f.includes('-ext.'))).toEqual([])
})

test('the app has its icons, its manifest and the picture of a shared link', async ({
  page,
  request,
}) => {
  await page.goto('/vi')
  const manifest = await request.get(
    (await page.locator('link[rel=manifest]').getAttribute('href')) ?? '',
  )
  const { name, icons } = (await manifest.json()) as { name: string; icons: { src: string }[] }
  expect(name).toBe(msg('vi', 'Brand.name'))
  const hrefs = await page
    .locator('link[rel~=icon], link[rel=apple-touch-icon]')
    .evaluateAll((links) => links.map((l) => l.getAttribute('href')!))
  expect(hrefs.length).toBeGreaterThanOrEqual(3)
  const share = await page.locator('meta[property="og:image"]').getAttribute('content')
  for (const path of [...hrefs, ...icons.map((i) => i.src), new URL(share!).pathname]) {
    const file = await request.get(path)
    expect(file.status(), path).toBe(200)
    expect(file.headers()['content-type'], path).toContain('image/')
  }
})
