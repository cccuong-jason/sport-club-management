import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'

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
  await expect(page.getByRole('heading', { level: 1, name: /tổng quan/i })).toBeVisible()
  const main = page.locator('main')
  await expect(main).toContainText('₫')
  await expect(main).not.toContainText('$')
  await expect(main).toContainText('5') // active members: admin + 4 players
  await expectNoSeriousA11yViolations(page)
})

test('team list shows members without contact details', async ({ page }) => {
  await signIn(page, 'e2e_admin')
  await open(page, '/team', /thành viên/i)
  await expect(page.getByText('Nguyễn Văn An')).toBeVisible()
  await expect(page.locator('main')).not.toContainText('@e2e.test')
})

test('admin creates an event; a member RSVPs to it', async ({ page, browser }, info) => {
  const title = `Đá giao lưu ${info.project.name}`
  await signIn(page, 'e2e_admin')
  await open(page, '/events', /sự kiện/i)
  await page.getByLabel('Tiêu đề').fill(title)
  await page.getByLabel('Loại').selectOption('match')
  await page.getByLabel('Ngày').fill('2027-02-06')
  await page.getByLabel('Địa điểm').fill('Sân Tao Đàn')
  await page.getByLabel(/phí trận/i).fill('120.000')
  await page.getByRole('button', { name: 'Tạo sự kiện' }).click()
  await expect(page.getByText('Đã tạo sự kiện')).toBeVisible()
  await expect(page.getByText(title)).toBeVisible()

  const member = await browser.newPage({ viewport: page.viewportSize() ?? undefined })
  await signIn(member, 'e2e_member', '/vi/events')
  await member
    .locator('.flex-col', { hasText: title })
    .filter({ has: member.getByRole('link', { name: 'Chi tiết' }) })
    .last()
    .getByRole('link', { name: 'Chi tiết' })
    .click()
  await expect(member.getByText(title).first()).toBeVisible()
  await expect(member.getByText('120.000 ₫ / người', { exact: false })).toBeVisible()
  await member.getByRole('button', { name: 'Tham gia' }).click()
  await expect(member.getByText(/1 tham gia/)).toBeVisible()
  await member.close()
})

test('funds: admin marks monthly dues paid; balance updates', async ({ page }) => {
  await signIn(page, 'e2e_admin')
  await open(page, '/funds', /quỹ đội/i)
  await page.getByRole('tab', { name: 'Quỹ hàng tháng' }).click()
  const fund = page.getByRole('region', { name: 'Quỹ tháng 12/2026' })
  await expect(fund).toContainText('200.000 ₫')
  await fund.getByRole('button', { name: 'Đã nộp' }).first().click()
  await expect(page.getByText('Đã ghi nhận đã nộp')).toBeVisible()
  await page.getByRole('tab', { name: 'Tổng quan' }).click()
  await expect(page.locator('main')).toContainText('200.000 ₫')
})

test('member opens a past match from voting and reports the match fee', async ({ page }) => {
  await signIn(page, 'e2e_member', '/vi/voting')
  await expect(page.getByRole('heading', { level: 1, name: /bình chọn mvp/i })).toBeVisible()
  await page.getByText('Giao hữu với FC Thảo Điền').click()
  await expect(page.getByRole('heading', { level: 1, name: /giao hữu/i })).toBeVisible()

  const url = page.url()
  const matchId = url.split('/').pop()!
  await page.goto(`/vi/match-payments/${matchId}`)
  await expect(page.getByRole('heading', { level: 1, name: /phí trận/i })).toBeVisible()
  await page.getByLabel(/mã\/nội dung/i).fill('MB 0001 An tien san')
  await page.getByRole('button', { name: /tôi đã chuyển tiền|gửi lại/i }).click()
  await expect(page.getByText(/chờ quản trị viên xác nhận/)).toBeVisible()
  await expect(page.locator('main')).toContainText('100.000 ₫')
})

test('a member cannot open admin-only screens', async ({ page }) => {
  await signIn(page, 'e2e_member', '/vi/reports/attendance')
  await expect(page).toHaveURL(/\/dashboard$/)
})

test('no horizontal scroll on the dashboard', async ({ page }) => {
  await signIn(page, 'e2e_admin')
  await expect(page.getByRole('heading', { level: 1, name: /tổng quan/i })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
})
