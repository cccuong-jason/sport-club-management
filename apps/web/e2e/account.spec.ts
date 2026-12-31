import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { expectNoLines, expectSoft, expectTouchTargets } from './calm'
import { formatVnd } from '../src/lib/money'
import { msg, type Locale } from './messages'

/*
 * The account page and the end of an account (ADR 0069). Clerk is not configured in e2e: a stand-in in the browser
 * (`components/account/fake`) and signed cookies on the server answer for it. The database is real. Everybody here
 * signs up in the test, so the seeded people stay as they are.
 */

const CODE = '424242'
const PASSWORD = 'old password 1'
const say = (locale: Locale) => (key: string, values?: Record<string, string | number>) =>
  msg(locale, `Account.${key}`, values)
const vi = say('vi')

/** Signs somebody new in, with this address at the identity provider. */
async function arrive(page: Page, who: string, email = `${who}@example.com`) {
  await page.request.get(`/api/test-auth?as=${who}`, { maxRedirects: 0 })
  await page.request.post(`/api/test-auth/account?email=${encodeURIComponent(email)}`)
  return email
}
let count = 0
const someone = (name: string) => `acc_${name}_${test.info().project.name}_${++count}`.toLowerCase()
const part = (page: Page, name: string, t = vi) =>
  page.getByRole('region', { name: t(`page.${name}.title`), exact: true })
async function prove(page: Page, t = vi) {
  const dialog = page.getByRole('dialog', { name: t('proof.title') })
  await expect(dialog.getByLabel(t('fields.currentPassword'))).toBeFocused()
  await dialog.getByLabel(t('fields.currentPassword')).fill(PASSWORD)
  await dialog.getByRole('button', { name: t('proof.go') }).click()
  await expect(dialog).toBeHidden()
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

test('from the avatar menu; a new email is proved, saved here, and there after a reload', async ({
  page,
}) => {
  await arrive(page, someone('mail'))
  await page.goto('/vi/profile')
  await page.getByRole('button', { name: msg('vi', 'Shell.accountMenu') }).click()
  await page.getByRole('menuitem', { name: msg('vi', 'Shell.tabs.profileAccount') }).click()
  await expect(page).toHaveURL('/vi/profile/account')
  const email = part(page, 'email')
  await expect(part(page, 'devices').getByRole('listitem')).toHaveCount(2)
  await expect(page.getByRole('region', { name: vi('page.devices.this') })).toBeVisible()
  await expectGood(page)

  const next = `${someone('new')}@example.com`
  await email.getByRole('button', { name: vi('page.email.change') }).click()
  await expect(email.getByLabel(vi('fields.newEmail'))).toBeFocused()
  await email.getByLabel(vi('fields.newEmail')).fill(next)
  await email.getByRole('button', { name: vi('page.email.send') }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await prove(page)
  await expect(email.getByLabel(vi('fields.code'))).toBeFocused()
  await email.getByLabel(vi('fields.code')).fill('123 456')
  await expect(email.getByLabel(vi('fields.code'))).toHaveValue('123456')
  await email.getByRole('button', { name: vi('page.email.confirm') }).click()
  await expect(email.getByRole('alert')).toHaveText(vi('errors.codeWrong'))
  await expectNoSeriousA11yViolations(page)
  await email.getByLabel(vi('fields.code')).fill(CODE)
  await email.getByRole('button', { name: vi('page.email.confirm') }).click()
  await expect(email.getByRole('status')).toHaveText(vi('page.email.changed'))
  await page.reload()
  await expect(email).toContainText(next)
  // Our own record followed.
  await page.goto('/vi/profile/edit')
  await expect(
    page
      .getByText(next)
      .or(page.locator(`input[value="${next}"]`))
      .first(),
  ).toBeVisible()
})

test('an email of another account here is refused, and changes nothing', async ({ page }) => {
  const other = await arrive(page, someone('holder'))
  await page.goto('/vi/profile/account')
  await page.evaluate(() => sessionStorage.clear())
  const own = await arrive(page, someone('taker'))
  await page.goto('/vi/profile/account')
  const email = part(page, 'email')
  await email.getByRole('button', { name: vi('page.email.change') }).click()
  await email.getByLabel(vi('fields.newEmail')).fill(other)
  await email.getByRole('button', { name: vi('page.email.send') }).click()
  await prove(page)
  await email.getByLabel(vi('fields.code')).fill(CODE)
  await email.getByRole('button', { name: vi('page.email.confirm') }).click()
  await expect(email.getByRole('alert')).toHaveText(vi('errors.emailTaken'))
  await page.goto('/vi/profile/edit')
  await expect(
    page
      .getByText(own)
      .or(page.locator(`input[value="${own}"]`))
      .first(),
  ).toBeVisible()
})

for (const locale of ['vi', 'en'] as const) {
  test(`deleted: said before, proved, and the same email starts anew (${locale})`, async ({
    page,
  }) => {
    const t = say(locale)
    const who = someone('leaver')
    const email = await arrive(page, who)
    await page.goto(`/${locale}/profile/account`)
    await part(page, 'delete', t)
      .getByRole('link', { name: t('page.delete.open') })
      .click()
    await expect(page.getByRole('heading', { name: t('delete.goesTitle') })).toBeVisible()
    await expectGood(page)
    await page.getByRole('button', { name: t('delete.go'), exact: true }).click()
    await expect(page.getByText(t('delete.sureFirst'))).toBeVisible()
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: t('delete.go'), exact: true }).click()
    await prove(page, t)
    await expect(page).toHaveURL(new RegExp(`/${locale}/?$`))
    // The old identity is over, the address is free.
    await arrive(page, who, email)
    await page.goto(`/${locale}/profile/account`)
    await expect(page.getByRole('heading', { name: t('problem.deleted.title') })).toBeVisible()
    await arrive(page, `${who}_again`, email)
    await page.goto(`/${locale}/profile/account`)
    await expect(part(page, 'email', t)).toBeVisible()
  })
}

test('what a deleted member paid stays in the team fund, without them', async ({
  page,
  browser,
}) => {
  const who = someone('payer')
  const [name, email] = [`Payer ${who}`, `${who}@example.com`]
  const reason = `${name} came late`
  const context = await browser.newContext({ viewport: page.viewportSize() ?? undefined })
  const admin = await context.newPage()
  await admin.goto('/api/test-auth?as=e2e_admin&next=/vi/team')
  await admin.getByRole('button', { name: msg('vi', 'Team.hero.addMember') }).click()
  await admin.getByLabel(msg('vi', 'Team.add.name')).fill(name)
  await admin.getByLabel(msg('vi', 'Team.add.email')).fill(email)
  await admin.getByRole('button', { name: msg('vi', 'Team.add.submit'), exact: true }).click()
  await expect(admin.getByRole('link', { name })).toBeVisible()
  const fines = async () => {
    await admin.goto('/vi/funds')
    const balance = await admin
      .getByRole('region', { name: msg('vi', 'Funds.balance') })
      .innerText()
    await admin.getByRole('button', { name: msg('vi', 'Funds.tabs.penalties') }).click()
    return balance
  }
  await fines()
  await admin.getByRole('button', { name: msg('vi', 'Funds.penaltyForm.submit') }).click()
  await admin.getByLabel(msg('vi', 'Funds.penaltyForm.member')).selectOption({ label: name })
  await admin.getByLabel(msg('vi', 'Funds.penaltyForm.reason')).fill(reason)
  await admin.getByLabel(msg('vi', 'Funds.money.amount')).fill('43000')
  await admin
    .getByRole('dialog')
    .getByRole('button', { name: msg('vi', 'Funds.penaltyForm.submit') })
    .click()
  const fine = admin.getByRole('region', { name: reason })
  await fine.getByRole('button', { name: msg('vi', 'Funds.requests.markPaid') }).click()
  await expect(fine.getByRole('button')).toHaveCount(0)
  const before = await fines()

  await arrive(page, who, email)
  await page.goto('/vi/profile/account/delete')
  await expect(page.getByText(vi('delete.stays.payments'))).toBeVisible()
  await expectGood(page)
  await page.request.post('/api/test-auth/account?verified=yes')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: vi('delete.go'), exact: true }).click()
  await expect(page).toHaveURL(/\/vi\/?$/)

  expect(await fines()).toBe(before)
  const kept = admin
    .getByRole('region', { name: msg('vi', 'Funds.categories.penalty'), exact: true })
    .filter({ hasText: formatVnd(43_000) })
    .first()
  await expect(kept).toContainText(msg('vi', 'Funds.formerMember'))
  await expect(admin.locator('main')).not.toContainText(name)
  await expectNoSeriousA11yViolations(admin)
  await admin.getByRole('button', { name: msg('vi', 'Funds.tabs.overview') }).click()
  await expect(admin.locator('main')).toContainText(formatVnd(43_000))
  await expect(admin.locator('main')).not.toContainText(name)
  await context.close()
})

test('the provider fails half-way: the next page finishes it', async ({ page }) => {
  await arrive(page, someone('half'))
  await page.goto('/vi/profile/account/delete')
  await page.request.post('/api/test-auth/account?verified=yes&remove=fails')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: vi('delete.go'), exact: true }).click()
  await expect(page).toHaveURL('/vi/account-problem')
  await expect(
    page.getByRole('heading', { name: vi('problem.deletionUnfinished.title') }),
  ).toBeVisible()
  await expectGood(page)
  await page.getByRole('button', { name: vi('problem.finish') }).click()
  await expect(page.locator('main').getByRole('alert')).toHaveText(
    msg('vi', 'Actions.accountDeletionUnfinished'),
  )
  await page.request.post('/api/test-auth/account?remove=')
  await page.getByRole('button', { name: vi('problem.finish') }).click()
  await expect(page).toHaveURL(/\/vi\/?$/)
})

test('signing in with an address of another account: a screen, not an error', async ({ page }) => {
  const email = await arrive(page, someone('first'))
  await page.goto('/vi/profile/account')
  await arrive(page, someone('second'), email)
  await page.goto('/vi/home')
  await expect(page).toHaveURL('/vi/account-problem')
  await expect(page.getByRole('heading', { name: vi('problem.emailTaken.title') })).toBeVisible()
  await expectGood(page)
})

test('the only admin of a team is told first what to do, and has no button', async ({ page }) => {
  await page.request.get('/api/test-auth?as=e2e_admin', { maxRedirects: 0 })
  await page.goto('/vi/profile/account/delete')
  await expect(page.getByRole('heading', { name: vi('delete.firstTitle') })).toBeVisible()
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await expectGood(page)
})
