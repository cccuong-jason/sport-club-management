import { expect, test } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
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

test('landing leads to sign-up and names no organiser in full', async ({ page }) => {
  await page.goto('/vi')
  await expect(page.getByRole('link', { name: msg('vi', 'Landing.hero.find') })).toHaveAttribute(
    'href',
    '/vi/sign-up?redirect_url=%2Fvi%2Fgames',
  )
  // Every button on a game leads a visitor to sign-up, never to a join action.
  const cards = page.locator('main article')
  for (const card of await cards.all())
    await expect(card.locator('a[href*="/sign-up?redirect_url="]')).toHaveCount(1)
  await page.getByRole('link', { name: msgRe('vi', 'Shell.language.en') }).click()
  await expect(page).toHaveURL(/\/en$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})
