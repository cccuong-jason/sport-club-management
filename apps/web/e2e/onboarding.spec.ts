import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { expectNoLines, expectSoft, expectTeamWords, expectTouchTargets } from './calm'
import { stubMapTiles } from './map-tiles'
import { msg } from './messages'

// The first questions of a new player (ADR 0064). Every test has its own fresh user per project.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)

const signIn = (page: Page, as: string, next: string) =>
  page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
const question = (page: Page, step: string) =>
  page.getByRole('heading', { level: 1, name: vi(`Welcome.${step}.title`) })
const press = (page: Page, key: string) =>
  page.getByRole('button', { name: vi(`Welcome.${key}`), exact: true }).click()
const area = (page: Page) => page.getByRole('combobox', { name: vi('Welcome.where.area') })
const noHorizontalScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0)

async function expectGood(page: Page) {
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSoft(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
}

// Without the storage of the other specs: the location sheet would open if it were not replaced.
test.use({ storageState: { cookies: [], origins: [] } })
test.beforeEach(async ({ page }) => {
  await stubMapTiles(page)
  await page.addInitScript(() => {
    navigator.permissions.query = async () => ({ state: 'prompt' }) as PermissionStatus
  })
})

test('four questions dress the figure, then real games; nothing says where they are', async ({
  page,
  browser,
}, info) => {
  test.slow()
  const user = `e2e_new_flow_${info.project.name}`
  const sent: string[] = []
  page.on('request', (r) => sent.push(`${r.method()} ${r.url()} ${r.postData() ?? ''}`))
  await signIn(page, user, '/vi/welcome')
  await expect(question(page, 'sports')).toBeVisible()
  const figure = page.locator('.welcome-figure')
  await expect(figure).not.toHaveAttribute('data-shorts')
  await page.getByRole('button', { name: vi('Sports.football'), exact: true }).click()
  await expect(figure).toHaveAttribute('data-shorts')
  await expectGood(page)
  await press(page, 'next')

  await expect(question(page, 'where')).toBeFocused()
  await area(page).selectOption('phu-nhuan')
  await expect(figure).toHaveAttribute('data-boots')
  await expectGood(page)
  await press(page, 'next')

  await expect(question(page, 'play')).toBeFocused()
  // Nobody stands for a level: each answer is what the ball does, large at once and small on its button.
  const force = page.locator('.welcome-force .level-picture')
  // Before an answer the ball rests.
  await expect(force).toHaveAttribute('data-band', '1')
  await expect(page.locator('.welcome [data-p="body"]')).toHaveCount(0)
  for (const level of ['1', '3', '4', '2']) {
    const choice = page.getByRole('button', { name: vi(`Landing.levels.${level}`), exact: true })
    await expect(choice.locator(`.level-picture[data-band="${level}"]`)).toBeVisible()
    await choice.click()
    await expect(force).toHaveAttribute('data-band', level)
  }
  await expectGood(page)
  // Back is one question; a reload keeps every answer.
  await page.goBack()
  await expect(question(page, 'where')).toBeFocused()
  await page.goForward()
  await expect(question(page, 'play')).toBeFocused()
  await page.reload()
  await expect(
    page.getByRole('button', { name: vi('Landing.levels.2'), exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await press(page, 'next')

  await expect(question(page, 'name')).toBeFocused()
  const name = page.getByLabel(vi('Welcome.name.label'))
  await expect(name).toHaveValue('Pham Minh Anh')
  await expect(figure.locator('.p-name')).toHaveText('ANH')
  await name.fill('A')
  await press(page, 'name.finish')
  await expect(page.locator('main').getByRole('alert')).toContainText(vi('Welcome.name.short'))
  await name.fill('Pham Khoa')
  await expect(figure.locator('.p-name')).toHaveText('KHOA')
  await expect(figure.locator('svg')).toHaveAttribute('data-wear', '1')
  await expectGood(page)
  const saves = () =>
    sent.filter((r) => r.startsWith('POST') && r.includes('/welcome') && r.includes('Pham Khoa'))
  await page.getByRole('button', { name: vi('Welcome.name.finish') }).dblclick()

  await expect(page).toHaveURL(/\/vi\/welcome\/games$/)
  expect(saves()).toHaveLength(1)
  await expect(
    page.getByRole('heading', { level: 1, name: vi('Welcome.games.fit', { name: 'Khoa' }) }),
  ).toBeVisible()
  const cards = page.locator('main [data-match-card]')
  expect(await cards.count()).toBeGreaterThan(0)
  expect(await cards.count()).toBeLessThanOrEqual(3)
  await expect(cards.locator('.game-action').first()).toBeVisible()
  await expect(page.locator('main .btn-primary')).toHaveCount(1)
  // Past the leave cut-off, that is on the button, in full, before anybody joins.
  const late = cards.locator('button.game-action [data-late]').first()
  await expect(late).toHaveText(vi('Match.card.leaveLate'))
  await expectGood(page)
  // The area went to no server, by name or as a point.
  expect(sent.filter((r) => /phu-nhuan|10\.79|106\.6[78]/.test(r))).toEqual([])

  // Home knows them now, asks nothing, and the location sheet stays away.
  await page.getByRole('link', { name: vi('Welcome.games.home') }).click()
  await expect(page.locator('main [data-hello]')).toContainText('Khoa')
  await expect(page.locator('main [data-hello] .stage-figure .p-name')).toHaveText('KHOA')
  await expect(page.locator('main [data-hello] .stage-figure .p-ask')).toHaveCount(0)
  await expect(page.locator('main [data-welcome="change"]')).toBeVisible()
  await expect(page.getByRole('group', { name: vi('Home.suggested.sport') })).toHaveCount(0)
  await page.waitForTimeout(500)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Another device does not ask again; Games and a new game open on what they said.
  const other = await browser.newContext()
  const second = await other.newPage()
  await stubMapTiles(second)
  await signIn(second, user, '/vi/welcome')
  await expect(second).toHaveURL(/\/vi\/home$/)
  await second.goto('/vi/games/new')
  await expect(
    second.getByRole('radio', { name: vi('Sports.football'), exact: true }),
  ).toBeChecked()
  await other.close()
})

test('"Later" leaves at once, keeps what was said and never asks again', async ({ page }, info) => {
  await signIn(page, `e2e_new_later_${info.project.name}`, '/vi/welcome')
  await page.getByRole('button', { name: vi('Sports.badminton'), exact: true }).click()
  await press(page, 'later')
  await expect(page).toHaveURL(/\/vi\/home$/)
  await expect(page.locator('main [data-suggested] [data-match-card]').first()).toContainText(
    vi('Sports.badminton'),
    { ignoreCase: true },
  )
  await page.goto('/vi/welcome')
  await expect(page).toHaveURL(/\/vi\/home$/)
})

test('by keyboard, without motion, skipping every question: still games at the end', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.setViewportSize({ width: 320, height: 568 })
  await signIn(page, `e2e_new_keys_${info.project.name}`, '/vi/welcome')
  const skip = page.getByRole('button', { name: vi('Welcome.skip'), exact: true })
  for (const next of ['where', 'play', 'name']) {
    // The way on needs no scrolling, on the smallest phone too.
    await expect(skip).toBeInViewport({ ratio: 1 })
    await skip.focus()
    await page.keyboard.press('Enter')
    await expect(question(page, next)).toBeFocused()
    await noHorizontalScroll(page)
  }
  // Tab goes on from the question to its first field.
  await page.keyboard.press('Tab')
  const name = page.getByLabel(vi('Welcome.name.label'))
  await expect(name).toBeFocused()
  await expect(
    page.getByRole('button', { name: vi('Welcome.name.finish'), exact: true }),
  ).toBeInViewport({ ratio: 1 })
  await name.fill('x'.repeat(60))
  await expect(name).toHaveValue('x'.repeat(40))
  await noHorizontalScroll(page)
  await name.fill(`L${String.fromCodePoint(0x1ec7)}`)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/welcome\/games$/)
  await expect(page.locator('main [data-match-card]').first()).toBeVisible()
  await expectGood(page)
})

test('what the landing asked is not asked again, only the name; it can be changed', async ({
  page,
}, info) => {
  await signIn(
    page,
    `e2e_new_carried_${info.project.name}`,
    '/vi/welcome?sport=badminton&area=phu-nhuan&level=2',
  )
  await expect(question(page, 'name')).toBeVisible()
  const chosen = page.locator('.welcome-chosen')
  await expect(chosen).toContainText(vi('Sports.badminton'))
  await expect(chosen).toContainText(vi('Landing.areas.phu-nhuan'))
  await chosen.getByRole('button').first().click()
  await expect(question(page, 'sports')).toBeFocused()
  await page.goBack()
  await press(page, 'name.finish')
  await expect(page.locator('main [data-fits] [data-match-card]').first()).toContainText(
    vi('Sports.badminton'),
    { ignoreCase: true },
  )
})

test('who came for one thing goes straight there; Home invites once, quietly', async ({
  page,
}, info) => {
  await signIn(page, `e2e_new_game_${info.project.name}`, '/vi/games/new?sport=tennis')
  await expect(page).toHaveURL(/\/games\/new\?sport=tennis$/)
  await page.evaluate(() => localStorage.setItem('scm-location-asked', '1'))
  await page.goto('/vi/home')
  await expect(page).toHaveURL(/\/vi\/home$/)
  const invite = page.locator('main [data-welcome="invite"]')
  await invite.getByRole('link').click()
  await expect(question(page, 'sports')).toBeVisible()
  await page.getByRole('link', { name: vi('Welcome.team') }).click()
  await expect(page.getByRole('heading', { level: 1, name: vi('Onboarding.title') })).toBeVisible()
  await expectGood(page)
  const find = page.getByRole('button', { name: vi('Onboarding.options.player') })
  await find.click()
  await expect(
    page.getByRole('heading', { level: 2, name: vi('Onboarding.options.player') }),
  ).toBeFocused()
  await expect(page.locator('main .join-rows > li').first()).toBeVisible()
  await expectTeamWords(page, page.locator('main .join-rows'))
  await expectGood(page)
  await page.getByRole('button', { name: vi('Onboarding.search.back') }).click()
  await expect(find).toBeFocused()
})

test('location refused: an area by hand; a sport without games: the nearest ones and why', async ({
  page,
}, info) => {
  // Refused, as the browser says it.
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_ok, no) =>
      no?.({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError)
  })
  await signIn(page, `e2e_new_refused_${info.project.name}`, '/vi/welcome?sport=table_tennis')
  await expect(question(page, 'where')).toBeVisible()
  await press(page, 'where.near')
  await expect(page.getByRole('status')).toContainText(vi('Welcome.where.denied'))
  await area(page).selectOption('da-nang')
  await press(page, 'next')
  await press(page, 'skip')
  await press(page, 'name.finish')
  await expect(page.locator('main [data-match-card]').first()).toBeVisible()
  if (!(await page.locator('main [data-fits]').count()))
    await expect(page.locator('.welcome-off').first()).toBeVisible()
  await expect(page.getByRole('link', { name: vi('Welcome.games.open') })).toHaveAttribute(
    'href',
    /\/games\/new\?sport=table_tennis$/,
  )
})

test('near me: the browser asks only after the press, and the point is sent nowhere', async ({
  page,
  context,
}, info) => {
  await context.setGeolocation({ latitude: 10.77123, longitude: 106.69877 })
  await context.grantPermissions(['geolocation'])
  await page.addInitScript(() => {
    const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation)
    navigator.geolocation.getCurrentPosition = (...a) => {
      document.documentElement.dataset.askedPosition = '1'
      real(...a)
    }
  })
  const sent: string[] = []
  page.on('request', (r) => sent.push(`${r.url()} ${r.postData() ?? ''}`))
  await signIn(page, `e2e_new_device_${info.project.name}`, '/vi/welcome?step=where')
  await expect(question(page, 'where')).toBeVisible()
  await expect(page.locator('html[data-asked-position]')).toHaveCount(0)
  await press(page, 'where.near')
  await expect(page.getByRole('status')).toContainText(vi('Welcome.where.here'))
  await press(page, 'next')
  await press(page, 'skip')
  await press(page, 'name.finish')
  await expect(page.locator('main [data-match-card] [data-distance]').first()).toBeAttached()
  expect(sent.filter((r) => /10\.77|106\.69|106\.7(?!\d)/.test(r))).toEqual([])
})

test('an old pick kept in the browser moves to the account, then is gone', async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    localStorage.setItem('scm-location-asked', '1')
    localStorage.setItem('scm-sport', 'badminton')
  })
  await signIn(page, `e2e_new_home_${info.project.name}`, '/vi/home')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('scm-sport'))).toBeNull()
  await page.reload()
  await expect(page.locator('main [data-me]')).toBeVisible()
  await expect(page.getByRole('group', { name: vi('Home.suggested.sport') })).toHaveCount(0)
})

test('somebody with a team is never asked', async ({ page }) => {
  await signIn(page, 'e2e_member', '/vi/welcome')
  await expect(page).toHaveURL(/\/vi\/home$/)
  await expect(page.locator('main [data-welcome]')).toHaveCount(0)
})
