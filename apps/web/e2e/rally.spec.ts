import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { msg } from './messages'

/* The banner of sign-in and sign-up (ADR 0067): it plays, stops when asked, and is still where it should be. */

const pause = (page: Page) => page.getByRole('button', { name: msg('vi', 'Auth.pauseBanner') })
const play = (page: Page) => page.getByRole('button', { name: msg('vi', 'Auth.playBanner') })
/** Everything that moves, as it is now. */
const now = (page: Page) =>
  page.evaluate(() => document.querySelector('.rally')!.innerHTML.replace(/\s+/g, ' '))
const moves = async (page: Page) => {
  const before = await now(page)
  await page.waitForTimeout(400)
  return (await now(page)) !== before
}

for (const path of ['/vi/sign-in', '/vi/sign-up'])
  test(`${path}: the button stops the banner and starts it again`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(path)
    await expect(pause(page)).toBeVisible()
    const box = (await pause(page).boundingBox())!
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
    await expect.poll(() => moves(page)).toBe(true)
    await pause(page).click()
    await expect(play(page)).toBeVisible()
    await expect.poll(() => moves(page), { timeout: 8000 }).toBe(false)
    await expectNoSeriousA11yViolations(page)
    await play(page).click()
    await expect.poll(() => moves(page)).toBe(true)
    expect(errors).toEqual([])
  })

test('typing in the form brings the banner to rest', async ({ page }) => {
  await page.goto('/vi/sign-in')
  await expect(pause(page)).toBeVisible()
  // Clerk is off in this suite: a field of our own stands in for its form.
  await page.evaluate(() => {
    const field = document.createElement('input')
    field.setAttribute('aria-label', 'field')
    document.querySelector('main')!.append(field)
  })
  await page.getByLabel('field').pressSequentially('player')
  await expect.poll(() => moves(page), { timeout: 5000 }).toBe(false)
  await page.getByLabel('field').blur()
  await expect.poll(() => moves(page)).toBe(true)
})

test('reduced motion: one still picture, no button, nothing loaded', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/vi/sign-in')
  await expect(page.locator('.rally svg.rally-ball')).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(pause(page)).toHaveCount(0)
  expect(await moves(page)).toBe(false)
  await expect(page.locator('.rally-slot')).toHaveCount(1)
})
