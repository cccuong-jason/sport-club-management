import { expect, test, type Page } from '@playwright/test'
import { vnDay } from './seed-times'
import { expectNoSeriousA11yViolations } from './a11y'
import { formatVnd } from '../src/lib/money'
import { msg, msgRe } from './messages'

// Copy comes from the messages files (vi is the default locale), never hardcoded here.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const viRe = (key: string) => msgRe('vi', key)

/** Test-only sign-in; see src/lib/server/test-auth.ts. */
async function signIn(page: Page, as: 'e2e_admin' | 'e2e_member', next = '/vi/dashboard') {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
}

/** On phones the sidebar is behind the menu button; navigate by URL to keep flows identical. */
async function open(page: Page, path: string, heading: RegExp) {
  await page.goto(`/vi${path}`)
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
}

test('admin dashboard shows real numbers in VND and passes axe', async ({ page }) => {
  await signIn(page, 'e2e_admin')
  await expect(page.getByRole('heading', { level: 1, name: viRe('Dashboard.title') })).toBeVisible()
  const main = page.locator('main')
  await expect(main).toContainText('\u20ab')
  await expect(main).not.toContainText('$')
  await expect(main).toContainText('7') // active members: admin + 6 players
  await expectNoSeriousA11yViolations(page)
})

test('team list shows members without contact details', async ({ page }) => {
  await signIn(page, 'e2e_admin')
  await page.goto('/vi/team')
  const members = page.getByRole('region', { name: vi('Team.list.title'), exact: true })
  await expect(members.getByRole('link', { name: /Nguyen Van An/ })).toBeVisible()
  await expect(page.locator('main')).not.toContainText('@e2e.test')
  await expectNoSeriousA11yViolations(page)
})

test('admin creates an event; a member RSVPs to it', async ({ page, browser }, info) => {
  const title = `Friendly ${info.project.name}`
  await signIn(page, 'e2e_admin')
  await open(page, '/events', viRe('Events.title'))
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('link', { name: vi('Events.form.title') }).click()
  const form = page.locator('main form')
  await form.getByLabel(vi('Events.form.eventTitle')).fill(title)
  await form.locator('label', { hasText: vi('Events.type.match') }).click()
  await expect(form.getByRole('radio', { name: vi('Events.type.match') })).toBeChecked()
  // The day can be typed as well as picked on the sheet.
  const day = vnDay(Date.now(), 36).split('-').reverse().join('/')
  await form.getByLabel(vi('Calendar.typeLabel'), { exact: true }).fill(day)
  await form.getByRole('textbox', { name: vi('Events.form.location') }).fill('Tao Dan pitch')
  await form.getByLabel(vi('Events.form.fee')).fill('120.000')
  await form.getByRole('button', { name: vi('Events.form.submit') }).click()
  await expect(page.getByText(vi('Actions.eventsCreated'))).toBeVisible()
  await expect(page.getByText(title)).toBeVisible()

  const member = await browser.newPage({ viewport: page.viewportSize() ?? undefined })
  await signIn(member, 'e2e_member', '/vi/events')
  await member.locator('main').getByRole('link', { name: title }).click()
  await expect(member.getByRole('heading', { level: 1, name: title })).toBeVisible()
  await expect(member.locator('.panel', { hasText: title })).toContainText(formatVnd(120_000))
  await member.getByRole('button', { name: vi('Events.rsvp.yes') }).click()
  const answers = member.getByRole('region', { name: vi('Events.responses') })
  await expect(answers.locator('dd')).toHaveText(['1', '0', '0'])
  await expect(answers.getByRole('listitem')).toContainText('Nguyen Van An')

  // The new-event notification is stored as a key + params and rendered in the reader's locale.
  await member.goto('/en/events')
  await member.getByRole('button', { name: msg('en', 'Notifications.title') }).click()
  const popover = member.getByRole('dialog')
  await expect(popover).toContainText(
    msg('en', 'Notifications.messages.eventsCreated', { type: 'match', title }),
  )
  await expect(popover).not.toContainText(msg('en', 'Notifications.messages.legacy'))
  await member.close()
})

test('funds: admin marks monthly dues paid; balance updates', async ({ page }) => {
  await signIn(page, 'e2e_admin')
  await open(page, '/funds', viRe('Funds.title'))
  await page.getByRole('button', { name: vi('Funds.tabs.monthly') }).click()
  const fund = page.getByRole('region', { name: 'December 2026 fund' })
  await expect(fund).toContainText(formatVnd(200_000))
  await fund
    .getByRole('button', { name: vi('Funds.requests.markPaid') })
    .first()
    .click()
  await expect(page.getByText(vi('Actions.fundsMarkedPaid'))).toBeVisible()
  await page.getByRole('button', { name: vi('Funds.tabs.overview') }).click()
  await expect(page.locator('main')).toContainText(formatVnd(200_000))
})

test('member opens a past match from voting and reports the match fee', async ({ page }) => {
  await signIn(page, 'e2e_member', '/vi/voting')
  await expect(page.getByRole('heading', { level: 1, name: viRe('Voting.title') })).toBeVisible()
  await page.getByText('Friendly vs FC Thao Dien').click()
  await expect(
    page.getByRole('heading', { level: 1, name: /friendly vs fc thao dien/i }),
  ).toBeVisible()

  const url = page.url()
  const matchId = url.split('/').pop()!
  await page.goto(`/vi/match-payments/${matchId}`)
  await expect(
    page.getByRole('heading', { level: 1, name: viRe('MatchPayments.title') }),
  ).toBeVisible()
  await page.getByLabel(viRe('MatchPayments.referenceLabel')).fill('MB 0001 An tien san')
  await page
    .getByRole('button', {
      name: new RegExp(`${vi('MatchPayments.iPaid')}|${vi('MatchPayments.resend')}`, 'i'),
    })
    .click()
  await expect(page.getByText(vi('Actions.matchPaymentsReported'))).toBeVisible()
  await expect(page.locator('main')).toContainText(formatVnd(100_000))
})

test('a member cannot open admin-only screens', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await signIn(page, 'e2e_member', '/vi/reports/attendance')
  await expect(page).toHaveURL(/\/dashboard$/)
  // Sent on before the page is drawn, not by a page that breaks first.
  expect(errors).toEqual([])
})

test('no horizontal scroll on the dashboard', async ({ page }) => {
  await signIn(page, 'e2e_admin')
  await expect(page.getByRole('heading', { level: 1, name: viRe('Dashboard.title') })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
})
