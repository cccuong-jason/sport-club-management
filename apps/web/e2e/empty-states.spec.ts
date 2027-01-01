import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { msg } from './messages'

/* The empty states (ADR 0082), for a club where nothing has happened and for who may not act in it. */

const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const E = (key: string) => vi(`States.empty.${key}`)

async function signIn(page: Page, as: string, path: string) {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(`/vi${path}`)}`)
}
const state = (page: Page, id: string, size = 'page') =>
  page.locator(`.state[data-state="${id}"][data-size="${size}"]`)

/** The line says it, the picture is there and says nothing, and nothing sticks out of its field. */
async function expectState(el: Locator, line: string) {
  await expect(el.locator('.state-words')).toContainText(line)
  const img = el.locator('img')
  await expect(img).toHaveAttribute('alt', '')
  await img.scrollIntoViewIfNeeded()
  await expect
    .poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
    .toBe(true)
  expect(
    await el.evaluate((root) => {
      const box = root.getBoundingClientRect()
      return [...root.querySelectorAll('.state-words > *')].filter((w) => {
        const r = w.getBoundingClientRect()
        return r.left < box.left || r.right > box.right + 0.5 || w.scrollWidth > w.clientWidth + 1
      }).length
    }),
  ).toBe(0)
}

test('whole pages without content: one line and one way on', async ({ page }) => {
  test.slow()
  const pages = [
    ['/games/mine', 'day', 'day', '/vi/games'],
    ['/events', 'day', 'day', '/vi/events/new'],
    ['/profile', 'card', 'card', '/vi/profile?create=1'],
    ['/voting', 'votes', 'votes', null],
  ] as const
  await signIn(page, 'e2e_quiet', '/home')
  for (const [path, id, line, href] of pages) {
    await page.goto(`/vi${path}`)
    const el = state(page, id)
    await expectState(el, E(line))
    // No match was played, so there is nothing to vote on and no button.
    if (href) await expect(el.locator('.state-btn')).toHaveAttribute('href', href)
    else await expect(el.locator('a, button')).toHaveCount(0)
    const way = el.locator('.state-btn')
    if (href) await expect(way).toBeInViewport({ ratio: 1 })
    await expectNoSeriousA11yViolations(page)
  }
})

test('a player without a team creates one, or looks for theirs', async ({ page }) => {
  await signIn(page, 'e2e_player', '/teams')
  await expectState(state(page, 'teams'), E('teams'))
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('link', { name: E('joinTeam') }).click()
  await expect(page).toHaveURL(/way=join$/)
  await expect(page.getByLabel(vi('Onboarding.search.nameLabel'))).toBeVisible()
  await page.goBack()
  await page.getByRole('link', { name: E('createTeam') }).click()
  await expect(page).toHaveURL(/way=create$/)
  await expect(page.locator('main form')).toBeVisible()
})

test('an empty fund: who runs it adds an entry, a member reads the line alone', async ({
  page,
}) => {
  await signIn(page, 'e2e_quiet', '/funds')
  await expectState(state(page, 'fund'), E('fund'))
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('button', { name: E('addFirst') }).click()
  await expect(page.getByRole('dialog', { name: vi('Funds.recordTitle') })).toBeVisible()

  await signIn(page, 'e2e_quiet_member', '/funds')
  await expectState(state(page, 'fund'), E('fund'))
  await expect(state(page, 'fund').locator('a, button')).toHaveCount(0)
  await page.goto('/vi/events')
  await expectState(state(page, 'day'), E('day'))
  await expect(state(page, 'day').locator('a, button')).toHaveCount(0)
})

test('the small size: one part of a page', async ({ page }) => {
  await signIn(page, 'e2e_quiet', '/calendar')
  const day = state(page, 'day', 'small')
  await expectState(day, E('day'))
  await expect(day.getByRole('link', { name: E('findGame') })).toHaveAttribute('href', '/vi/games')
  await expectNoSeriousA11yViolations(page)

  await page.getByRole('button', { name: vi('Notifications.title') }).click()
  const news = state(page, 'news', 'small')
  await expectState(news, E('news'))
  await expect(news.locator('a, button')).toHaveCount(0)
})

test('without a network a page says so, with its picture, and comes back', async ({
  page,
  context,
}) => {
  await signIn(page, 'e2e_quiet', '/home')
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    for (let i = 0; i < 100 && !(await caches.match('/vi/offline')); i++)
      await new Promise((r) => setTimeout(r, 100))
  })
  await context.setOffline(true)
  await page.goto('/vi/teams')
  await expectState(state(page, 'offline'), E('offline'))
  await expect(page).toHaveURL(/\/vi\/teams$/)
  await context.setOffline(false)
  await page.getByRole('link', { name: E('retry') }).click()
  await expect(page.getByRole('heading', { level: 1, name: vi('Teams.title') })).toBeVisible()
})
