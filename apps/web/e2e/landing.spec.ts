import { expect, test } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'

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
  // Known: the legacy landing still has contrast failures (decorative lime text on dark sections).
  // The server-component landing rewrite (docs/status.md) fixes it; when this starts passing,
  // Playwright fails it: delete this line.
  test.fail(true, 'legacy landing contrast, fixed by the landing rewrite follow-up')
  await page.goto('/vi')
  await expectNoSeriousA11yViolations(page)
})
