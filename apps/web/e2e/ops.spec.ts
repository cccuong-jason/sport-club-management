import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { msg, msgRe } from './messages'

/*
 * The ops portal (ADR 0044): staff only, the main flows (sources, run requests, the snapshot
 * viewer, config edit with errors in place, publish and rollback) and axe on every screen, at
 * 390 and 1440 px. Screenshots go to .data/ops-screens for the PR.
 */

const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const viRe = (key: string, values?: Record<string, string | number>) => msgRe('vi', key, values)
const SCREENS = fileURLToPath(new URL('../../../.data/ops-screens/', import.meta.url))
mkdirSync(SCREENS, { recursive: true })

/** A message with a `{version}` we do not know in advance. */
const versioned = (key: string) =>
  new RegExp(
    vi(key, { version: 999 })
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace('999', '\\d+'),
  )

async function signIn(page: Page, as: 'e2e_admin' | 'e2e_member', next: string) {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
}

async function open(page: Page, path: string, titleKey: string) {
  await page.goto(`/vi${path}`)
  await expect(page.getByRole('heading', { level: 1, name: viRe(titleKey) })).toBeVisible()
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: `${SCREENS}${name}-${info.project.name}.png`, fullPage: true })
}

test('the portal is invisible to non-staff', async ({ page }) => {
  await signIn(page, 'e2e_member', '/vi/ops')
  await expect(
    page.getByRole('heading', { level: 1, name: viRe('Ops.overview.title') }),
  ).toHaveCount(0)
  const res = await page.goto('/vi/ops/config')
  expect(res?.status()).toBe(404)
})

test('overview shows runs, blocked sources and queue depth; light and dark pass axe', async ({
  page,
}, info) => {
  await signIn(page, 'e2e_admin', '/vi/ops')
  await expect(
    page.getByRole('heading', { level: 1, name: viRe('Ops.overview.title') }),
  ).toBeVisible()
  const main = page.locator('main')
  await expect(main).toContainText(vi('Ops.blockKinds.robots'))
  await expect(main).toContainText('robots_disallowed')
  await expect(main.getByText(vi('Ops.overview.queueItems.jobsPending'))).toBeVisible()
  // Coverage by sport and province, gaps included (ADR 0058).
  const badminton = main.getByRole('row').filter({ hasText: vi('Sports.badminton') })
  await expect(badminton.first()).toContainText('1')
  await expect(
    main.getByRole('heading', { level: 3, name: vi('Ops.overview.sportsByProvince') }),
  ).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await shot(page, info, 'overview-light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  await expect(
    page.getByRole('heading', { level: 1, name: viRe('Ops.overview.title') }),
  ).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await shot(page, info, 'overview-dark')
})

test('sources: switch a source off and on; licence shown', async ({ page }, info) => {
  await signIn(page, 'e2e_admin', '/vi/ops/sources')
  await open(page, '/ops/sources', 'Ops.sources.title')
  await expect(page.locator('main')).toContainText('ODbL-1.0')
  await page
    .getByRole('button', { name: vi('Ops.sources.disableNamed', { source: 'toplist' }) })
    .click()
  await expect(page.getByText(vi('Actions.opsSourceDisabled'))).toBeVisible()
  await page
    .getByRole('button', { name: vi('Ops.sources.enableNamed', { source: 'toplist' }) })
    .click()
  await expect(page.getByText(vi('Actions.opsSourceEnabled'))).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await shot(page, info, 'sources')
})

test('runs: request a dry run, cancel it, read a run and its masked document', async ({
  page,
}, info) => {
  await signIn(page, 'e2e_admin', '/vi/ops/runs')
  await open(page, '/ops/runs', 'Ops.runs.title')
  await page.getByLabel(vi('Ops.runs.form.area')).selectOption('ha-noi')
  await page.getByRole('checkbox', { name: 'web_page' }).check()
  await page.getByRole('button', { name: vi('Ops.runs.form.submit') }).click()
  await expect(page.getByText(vi('Actions.opsRunRequested'))).toBeVisible()
  await page
    .getByRole('button', { name: vi('Ops.runs.cancelRequest') })
    .first()
    .click()
  await expect(page.getByText(vi('Actions.opsRequestCancelled'))).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await shot(page, info, 'runs')
  // A toast fading out is semi-transparent: let it close before checking the next page.
  await expect(page.getByText(vi('Actions.opsRequestCancelled'))).toBeHidden({ timeout: 15_000 })

  await page
    .getByRole('row', { name: /toplist/ })
    .getByRole('link')
    .first()
    .click()
  await expect(page.getByRole('heading', { level: 1, name: /toplist/ })).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('link', { name: 'https://toplist.vn/pitches' }).click()
  await expect(
    page.getByRole('heading', { level: 1, name: viRe('Ops.snapshot.title') }),
  ).toBeVisible()
  const text = page.locator('pre')
  await expect(text).toContainText('[phone]')
  await expect(text).toContainText('[email]')
  await expect(text).not.toContainText('0912')
  // The venue's own listed number stays visible (owner decision 2026-12-11).
  await expect(text).toContainText('0987 111 222')
  await expect(page.getByText(viRe('Ops.snapshot.venuePhonesShown', { count: 1 }))).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await shot(page, info, 'snapshot')
})

test('config: errors in place, diff, publish, rollback to the defaults', async ({ page }, info) => {
  await signIn(page, 'e2e_admin', '/vi/ops/config')
  await open(page, '/ops/config', 'Ops.config.title')
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('link', { name: 'venue_closure' }).click()
  const field = page.getByLabel('windowDays', { exact: true })
  await field.fill('0')
  await page.getByRole('button', { name: vi('Ops.config.check') }).click()
  await expect(page.getByText(vi('Ops.config.issues.too_small', { minimum: 1 }))).toBeVisible()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await shot(page, info, 'config-error')

  await field.fill('45')
  await page.getByRole('button', { name: vi('Ops.config.check') }).click()
  await expect(page.getByText(vi('Ops.config.diffTitle', { count: 1 }))).toBeVisible()
  await expect(page.locator('section[aria-live]').getByText(/windowDays: 60/)).toBeVisible()
  await page.getByLabel(vi('Ops.config.note')).fill('e2e')
  await page.getByRole('button', { name: vi('Ops.config.publish') }).click()
  await expect(page.getByText(versioned('Actions.opsConfigPublished'))).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('windowDays', { exact: true })).toHaveValue('45')
  await expectNoSeriousA11yViolations(page)
  await shot(page, info, 'config')

  page.once('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: vi('Ops.config.restoreDefaults') }).click()
  await expect(page.getByText(versioned('Actions.opsConfigRolledBack'))).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('windowDays', { exact: true })).toHaveValue('60')
})

test('frontier, cells, reviews, secrets and audit render and pass axe', async ({ page }, info) => {
  await signIn(page, 'e2e_admin', '/vi/ops/frontier')
  for (const [path, key] of [
    ['/ops/frontier', 'Ops.frontier.title'],
    ['/ops/cells', 'Ops.cells.title'],
    ['/ops/reviews', 'Ops.reviews.title'],
    ['/ops/secrets', 'Ops.secrets.title'],
    ['/ops/audit', 'Ops.audit.title'],
  ] as const) {
    await open(page, path, key)
    await expectNoSeriousA11yViolations(page)
    await shot(page, info, path.split('/').pop()!)
  }
  await open(page, '/ops/secrets', 'Ops.secrets.title')
  await expect(page.locator('main')).toContainText('CLERK_SECRET_KEY')
  await expect(page.locator('main')).toContainText(vi('Ops.secrets.notSet'))
  await expect(page.locator('main')).not.toContainText('postgres://')
  await open(page, '/ops/audit', 'Ops.audit.title')
  await expect(page.locator('main')).toContainText('staff_granted')
})

test('verification and source accuracy: verdicts, a venue, approve a prior change', async ({
  page,
}, info) => {
  await signIn(page, 'e2e_admin', '/vi/ops/verification')
  await open(page, '/ops/verification', 'Ops.verification.title')
  await expectNoSeriousA11yViolations(page)
  await shot(page, info, 'verification')
  await page
    .getByRole('link', {
      name: viRe('Ops.verification.openCount', {
        field: 'phone',
        verdict: vi('Ops.verdicts.corroborated'),
      }),
    })
    .click()
  await page.getByRole('link', { name: 'Pitch Forty-Two' }).click()
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: vi('Ops.verification.venueTitle', { name: 'Pitch Forty-Two' }),
    }),
  ).toBeVisible()
  await expect(page.locator('main')).toContainText('+84987111222')
  await expectNoSeriousA11yViolations(page)
  await shot(page, info, 'verification-venue')

  await open(page, '/ops/accuracy', 'Ops.accuracy.title')
  await expectNoSeriousA11yViolations(page)
  await shot(page, info, 'accuracy')
  // The projects run one after the other on one database: the first approves, the second
  // finds the prior in force and nothing waiting.
  const approve = page.getByRole('button', { name: vi('Ops.accuracy.approve') })
  if (await approve.isVisible()) {
    page.once('dialog', (d) => d.accept())
    await approve.click()
    await expect(page.getByText(vi('Actions.opsProposalApproved'))).toBeVisible()
  }
  await expect(page.locator('main')).toContainText(vi('Ops.accuracy.noProposals'))
  await expect(page.getByRole('row', { name: /directory_site/ })).toBeVisible()
})
