import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { expectNoLines, expectSoft, expectTouchTargets } from './calm'
import { msg, type Locale } from './messages'

/*
 * A forgotten password (ADR 0069). Clerk is not configured in e2e, so a stand-in answers for it
 * (`components/account/fake`): this holds our screens and the way through them, not Clerk itself.
 */

const CODE = '424242'
const say = (locale: Locale) => (key: string, values?: Record<string, string | number>) =>
  msg(locale, `Account.${key}`, values)
const vi = say('vi')
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })

async function expectGood(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0)
  await expectNoLines(page)
  await expectSoft(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
}
async function ask(page: Page, email: string, t = vi) {
  await page.getByLabel(t('fields.email')).fill(email)
  await page.getByRole('button', { name: t('reset.email.send') }).click()
  await expect(heading(page, t('reset.code.title'))).toBeFocused()
}
async function enter(page: Page, code: string, t = vi) {
  await page.getByLabel(t('fields.code')).fill(code)
  await page.getByRole('button', { name: t('reset.code.check') }).click()
}

for (const locale of ['vi', 'en'] as const) {
  test(`the sign-in page leads to a forgotten password at once, and keeps the way back (${locale})`, async ({
    page,
  }) => {
    const t = say(locale)
    await page.goto(`/${locale}/sign-in?redirect_url=%2F${locale}%2Fgames%2Fmine`)
    await page.getByRole('link', { name: t('reset.link') }).click()
    await expect(page).toHaveURL(
      `/${locale}/forgot-password?redirect_url=%2F${locale}%2Fgames%2Fmine`,
    )
    await expect(heading(page, t('reset.email.title'))).toBeVisible()
    await expect(page.getByRole('link', { name: t('reset.toSignIn') })).toHaveAttribute(
      'href',
      `/${locale}/sign-in?redirect_url=%2F${locale}%2Fgames%2Fmine`,
    )
  })
}

test('email, code, new password, then signed in on the page they came for', async ({ page }) => {
  test.slow()
  await page.goto('/vi/forgot-password?redirect_url=%2Fvi%2Fgames%2Fmine')
  await expect(heading(page, vi('reset.email.title'))).toBeVisible()
  await expectGood(page)
  await ask(page, 'player@e2e.test')
  await expectGood(page)
  await enter(page, '000000')
  await expect(page.locator('main').getByRole('alert')).toHaveText(vi('errors.codeWrong'))
  await expectGood(page)
  // A reload stays here. A code pasted with a space fits.
  await page.reload()
  await expect(heading(page, vi('reset.code.title'))).toBeVisible()
  await page.getByLabel(vi('fields.code')).evaluate((el: HTMLInputElement) => {
    el.focus()
    document.execCommand('insertText', false, ' 424 242')
  })
  await expect(page.getByLabel(vi('fields.code'))).toHaveValue(CODE)
  await page.keyboard.press('Enter')

  await expect(heading(page, vi('reset.password.title'))).toBeFocused()
  await expectGood(page)
  const field = page.getByLabel(vi('fields.newPassword'))
  await field.fill('password1')
  await page.getByRole('button', { name: vi('reset.password.save') }).click()
  await expect(page.locator('main').getByRole('alert')).toHaveText(vi('errors.passwordLeaked'))
  await expect(field).toBeFocused()
  await page.getByRole('button', { name: vi('fields.showPassword') }).click()
  await expect(field).toHaveAttribute('type', 'text')
  await field.fill('a calm long password')
  await page.getByRole('button', { name: vi('reset.password.save') }).click()
  await expect(page).toHaveURL('/vi/games/mine')
  // Signed in for real: a page of one's own opens.
  await page.goto('/vi/profile/edit')
  await expect(page).toHaveURL('/vi/profile/edit')
})

test('an address without an account is not told apart', async ({ page }) => {
  await page.goto('/vi/forgot-password')
  const texts: string[] = []
  for (const email of ['player@e2e.test', 'nobody@e2e.test']) {
    await ask(page, email)
    await enter(page, '000000')
    await expect(page.locator('main').getByRole('alert')).toHaveText(vi('errors.codeWrong'))
    texts.push((await page.locator('main').innerText()).replace(email, '').replace(/\d+/g, ''))
    await page.getByRole('button', { name: vi('reset.code.another') }).click()
    await expect(heading(page, vi('reset.email.title'))).toBeFocused()
  }
  expect(texts[1]).toBe(texts[0])
})

test('a second check has its own step', async ({ page }) => {
  await page.goto('/vi/forgot-password')
  await ask(page, 'two-steps@e2e.test')
  await enter(page, CODE)
  await page.getByLabel(vi('fields.newPassword')).fill('a calm long password')
  await page.getByRole('button', { name: vi('reset.password.save') }).click()
  await expect(heading(page, vi('reset.second.title'))).toBeFocused()
  await expectGood(page)
  await enter(page, CODE)
  await expect(page).toHaveURL('/vi/home')
})

test('no way to another site', async ({ page }) => {
  for (const away of ['https://evil.example/x', '//evil.example', '/\\evil.example']) {
    await page.goto(`/vi/forgot-password?redirect_url=${encodeURIComponent(away)}`)
    await expect(page).toHaveURL('/vi/forgot-password')
  }
})
