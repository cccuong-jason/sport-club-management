import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { expectNoLines, expectSoft, expectTouchTargets } from './calm'
import { msg, type Locale } from './messages'

/* The card and the information page (ADR 0070), for people who sign up in the test. */

const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const P = (key: string) => vi(`PlayerCard.positions.${key}`)
const I = (key: string, values?: Record<string, string | number>) =>
  vi(`Profile.info.${key}`, values)
let count = 0
async function arrive(page: Page, path: string, locale: Locale = 'vi') {
  const who = `prof_${test.info().project.name}_${++count}`.toLowerCase()
  await page.goto(`/api/test-auth?as=${who}&next=${encodeURIComponent(`/${locale}${path}`)}`)
}
async function expectGood(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0)
  await expectNoLines(page)
  await expectSoft(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
}
async function makeCard(page: Page) {
  await arrive(page, '/profile')
  await expectGood(page)
  await page.getByRole('button', { name: vi('Profile.create.accept') }).click()
  await expect(page.getByRole('heading', { name: vi('Profile.create.title') })).toHaveCount(0)
}

test('a sport is added, gets a position on its court, and has a card of its own', async ({
  page,
}) => {
  test.slow()
  await makeCard(page)
  await page.getByRole('link', { name: vi('Profile.card.add') }).click()
  await expect(page).toHaveURL(/add=1/)
  await expectGood(page)
  await page.getByRole('button', { name: vi('Sports.volleyball') }).click()
  await expect(page).toHaveURL(/sport=volleyball/)
  await expect(page.locator('[data-hero="volleyball"]')).toBeVisible()
  // Football's ratings are not volleyball's.
  await expect(page.locator('main')).toContainText(vi('Profile.card.closed'))
  await expect(page.locator('main')).not.toContainText(vi('Profile.levelNone'))
  await expectGood(page)

  await page.goto('/vi/profile/edit')
  await expectGood(page)
  const setter = page.getByRole('radio', { name: P('setter') })
  // Without a click: the arrows go through the group.
  await page.getByRole('radio', { name: I('noPosition') }).focus()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('radio', { name: P('libero') })).toBeChecked()
  await page.keyboard.press('ArrowUp')
  await expect(setter).toBeChecked()
  await page.getByRole('button', { name: I('save') }).click()
  await expect(page.getByText(vi('Actions.profileSaved')).first()).toBeVisible()
  await page.reload()
  await expect(setter).toBeChecked()
  await page.goto('/vi/profile?sport=volleyball')
  await expect(page.locator('.profile-place')).toContainText(P('setter'))
  // It is on the card for its position now; the button that takes an empty sport off is gone.
  await expect(
    page.getByRole('button', {
      name: vi('Profile.card.remove', { sport: vi('Sports.volleyball') }),
    }),
  ).toHaveCount(0)
})

test('an empty sport can be taken off again', async ({ page }) => {
  await makeCard(page)
  await page.goto('/vi/profile?add=1')
  await page.getByRole('button', { name: vi('Sports.tennis') }).click()
  await page
    .getByRole('button', { name: vi('Profile.card.remove', { sport: vi('Sports.tennis') }) })
    .click()
  await expect(page).toHaveURL(/\/profile$/)
  await expect(page.getByRole('link', { name: vi('Sports.tennis') })).toHaveCount(0)
})

test('information: a photo, a birthday that never was, and what was typed stays', async ({
  page,
}) => {
  await arrive(page, '/profile/edit')
  await page.getByLabel(I('phone')).fill('0900 000 002')
  await page.getByLabel(I('day'), { exact: true }).selectOption('30')
  await page.getByLabel(I('month'), { exact: true }).selectOption('2')
  await page.getByLabel(I('year'), { exact: true }).fill('1999')
  await page.getByRole('button', { name: I('save') }).click()
  await expect(page.getByText(vi('Actions.profileBirthdayInvalid'))).toBeVisible()
  await expect(page.getByLabel(I('phone'))).toHaveValue('0900 000 002')
  await page.getByLabel(I('day'), { exact: true }).selectOption('27')
  await page.locator('input[name=avatar]').setInputFiles('public/sport/all-card-400.v1.webp')
  await expect(page.getByText(I('photoReady'))).toBeVisible()
  await page.getByRole('button', { name: I('save') }).click()
  await expect(page.getByText(vi('Actions.profileSaved')).first()).toBeVisible()
  await page.reload()
  await expect(page.getByLabel(I('year'), { exact: true })).toHaveValue('1999')
  await expect(page.locator('.profile-portrait img')).toBeVisible()
})

test('the avatar is the last thing in the bar, and a card that is not there is not found', async ({
  page,
}) => {
  await arrive(page, '/profile')
  const right = await page.evaluate(
    () =>
      [...document.querySelectorAll('.topbar-inner :is(button, a)')]
        .map((e) => [e.getBoundingClientRect(), e] as const)
        .filter(([r]) => r.width > 0)
        .sort(([a], [b]) => b.right - a.right)[0]![1].textContent,
  )
  expect(right).toContain(vi('Shell.accountMenu'))
  const r = await page.goto('/vi/p/aaaaaaaaaaaaa')
  expect(r!.status()).toBe(404)
})

for (const width of [320, 360, 768]) {
  test(`five roles on the court at ${width}px: none touches another`, async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile-390', 'one run is enough')
    await page.setViewportSize({ width, height: 800 })
    await makeCard(page)
    await page.goto('/vi/profile?add=1')
    await page.getByRole('button', { name: vi('Sports.volleyball') }).click()
    await expect(page).toHaveURL(/sport=volleyball/)
    await page.goto('/vi/profile/edit')
    const boxes = await page.locator('.court-place:visible').evaluateAll((all) =>
      all.map((e) => {
        const words = e.querySelector('span')!.getBoundingClientRect()
        const { width: w, height: h } = e.getBoundingClientRect()
        return { left: words.left, right: words.right, top: words.top, bottom: words.bottom, w, h }
      }),
    )
    expect(boxes).toHaveLength(5)
    for (const [i, a] of boxes.entries()) {
      expect(Math.min(a.w, a.h)).toBeGreaterThanOrEqual(44)
      expect(a.left).toBeGreaterThanOrEqual(0)
      expect(a.right).toBeLessThanOrEqual(width)
      for (const b of boxes.slice(i + 1))
        expect(a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top).toBe(
          true,
        )
    }
    await expectGood(page)
  })
}
