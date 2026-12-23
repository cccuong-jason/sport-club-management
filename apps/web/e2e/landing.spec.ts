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
