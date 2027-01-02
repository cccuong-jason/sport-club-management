import { PHU_NHUAN, QUIET } from './areas'
import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { cardTextContrast } from './card-contrast'
import { msg, msgRe } from './messages'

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
  await page.goto('/vi')
  await expectNoSeriousA11yViolations(page)
})

async function signIn(page: Page, as: string, next: string) {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
}

/** A Vietnam date so many days from today. */
const dayKey = (days: number) =>
  new Date(Date.now() + 7 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10)

const city = (page: Page) => page.locator('#city')
/** The open card of the city. */
const card = (page: Page) => city(page).locator('.lp-card[data-show]')
const count = (page: Page) => city(page).locator('[data-count]')
/** Without a game there are words in the place of the number. */
const total = async (page: Page) =>
  (await count(page).count()) ? Number(await count(page).textContent()) : 0
const still = (page: Page) => page.emulateMedia({ reducedMotion: 'reduce' })
type Part = 'sport' | 'day' | 'area' | 'level'
const part = (page: Page, name: Part) => page.locator(`.lp-part[data-part=${name}]`)
/** Open a question of the bar, then press an answer. */
async function pick(page: Page, name: Part, answer: string | RegExp) {
  await part(page, name).locator('summary').click()
  await part(page, name).getByRole('link', { name: answer }).first().click()
}
/** Look an area up by a part of its name, and take the first answer. */
async function find(page: Page, text: string) {
  await part(page, 'area').locator('summary').click()
  const field = part(page, 'area').getByRole('combobox')
  await field.fill(text)
  await expect(part(page, 'area').getByRole('listbox').getByRole('option').first()).toBeVisible()
  await expect(part(page, 'area').getByRole('status').last()).toBeEmpty()
  await field.press('Enter')
}
/** Where the first game leads. */
async function answerOf(page: Page, path: string) {
  await page.goto(path)
  return card(page).getByRole('link').getAttribute('href')
}
/** The effects are running: the room has its balls. */
const moving = (page: Page) => expect(page.locator('.lp-ball').first()).toBeAttached()

test('the first screen holds the headline, the numbers, four questions and the search', async ({
  page,
}) => {
  await page.goto('/vi')
  const { height } = page.viewportSize()!
  for (const part of [
    page.locator('#landing-title'),
    page.locator('#landing-lead'),
    page.locator('.lp-part').first(),
    page.locator('.lp-board'),
    page.locator('.lp-part').nth(3),
    page.locator('.lp-go'),
  ]) {
    const box = (await part.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(height)
  }
  await expect(page.getByRole('link', { name: /OpenStreetMap/ })).toBeVisible()
})

test('the logo is whole in the built page: the jersey, its question mark, eight letters and the accents', async ({
  page,
}) => {
  await page.goto('/vi')
  const logo = page.locator('.lp-head .lp-logo > svg.logo').first()
  await expect(logo).toHaveAccessibleName(msg('vi', 'Brand.name'))
  await expect(logo.locator('.logo-shirt, .logo-ask, .logo-dot')).toHaveCount(3)
  await expect(logo.locator('.logo-letters > path')).toHaveCount(11)
})

test('the first screen on a phone: the lead, four quick days in one row, and no colour left by a finger', async ({
  browser,
  baseURL,
}) => {
  for (const [locale, width, height] of [
    ['vi', 390, 844],
    ['en', 390, 844],
    ['vi', 360, 740],
    ['en', 360, 740],
  ] as const) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height },
      hasTouch: true,
      isMobile: true,
      reducedMotion: 'reduce',
    })
    const page = await context.newPage()
    await page.goto(`/${locale}`)
    await moving(page)
    const lead = page.locator('#landing-lead')
    await expect(lead).toBeVisible({ visible: height > 800 })
    if (height > 800) expect(await cardTextContrast(page, '.lp-room .lp-say')).toEqual([])
    for (const label of await page.locator('.lp-board :is(p, li > span)').all())
      expect(
        await label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
      ).toBeGreaterThanOrEqual(12)
    await part(page, 'day').locator('summary').tap()
    const quick = page.locator('.lp-quick > a')
    await expect(quick).toHaveCount(4)
    const tops = await quick.evaluateAll((all) => all.map((a) => a.getBoundingClientRect().top))
    expect(new Set(tops).size, `${locale} ${width}`).toBe(1)
    const free = page.locator('.lp-month td button[aria-pressed=false]').first()
    await free.tap()
    await free.tap()
    await expect(free).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await context.close()
  }
})

test('the words are readable on the pictures behind them, in both themes', async ({ page }) => {
  test.slow()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const [theme, path] of [
    ['light', '/vi'],
    ['dark', '/en?sport=basketball'],
    ['light', '/vi?sport=badminton'],
    ['light', '/vi?sport=volleyball'],
  ] as const) {
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme })
    await page.goto(path)
    await page.evaluate(
      (t) => document.documentElement.classList.toggle('dark', t === 'dark'),
      theme,
    )
    await moving(page)
    for (const scope of [
      '.lp-room .lp-say',
      '.lp-bar',
      '.lp-city .lp-say',
      '.lp-card',
      '.lp-sports',
      '.lp-foot',
    ])
      expect(await cardTextContrast(page, scope), `${path} ${scope}`).toEqual([])
    await expectNoSeriousA11yViolations(page)
  }
  // The open questions and the card's words, on the widest list.
  for (const name of ['sport', 'day', 'area', 'level'] as const) {
    await part(page, name).locator('summary').click()
    expect(await cardTextContrast(page, `[data-part=${name}] .lp-pop`), name).toEqual([])
    await expectNoSeriousA11yViolations(page)
  }
})

test('landing shows open games and leads to sign-up; the language links work', async ({ page }) => {
  await page.goto('/vi')
  await expect(count(page)).toHaveText(/^[1-9]/)
  // Every open game leads a visitor to sign-up, never to a join action.
  const cards = city(page).locator('.lp-card a')
  expect(await cards.count()).toBeGreaterThan(0)
  await expect(city(page).locator('.lp-card a:not([href*="/sign-up?redirect_url="])')).toHaveCount(
    0,
  )
  await pick(page, 'sport', msg('vi', 'Sports.badminton'))
  await expect(page).toHaveURL(/\/vi\?sport=badminton$/)
  // The other language keeps what was chosen. A phone has it in the menu.
  const menu = page.getByRole('button', { name: msg('vi', 'Landing.nav.open') })
  if (await menu.isVisible()) await menu.click()
  await page
    .locator('.lp-head')
    .getByRole('link', { name: msgRe('vi', 'Shell.language.en') })
    .filter({ visible: true })
    .click()
  await expect(page).toHaveURL(/\/en\?sport=badminton$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(part(page, 'sport').locator('strong')).toHaveText(msg('en', 'Sports.badminton'))
})

test('the number is the number of games, and as many courts are lit as the rule says', async ({
  page,
}) => {
  await page.goto('/vi')
  const all = Number(await count(page).textContent())
  let sum = 0
  for (const sport of [
    'football',
    'futsal',
    'badminton',
    'table_tennis',
    'tennis',
    'pickleball',
    'basketball',
    'volleyball',
  ]) {
    await page.goto(`/vi?sport=${sport}`)
    const games = await total(page)
    sum += games
    const courts = ['football', 'futsal'].includes(sport) ? 2 : 1
    await expect(city(page).locator('.lp-court[data-lit]')).toHaveCount(Math.min(games, courts))
    await expect(card(page)).toHaveCount(games ? 1 : 0)
    // No game is a way to open one.
    if (!games)
      await expect(
        city(page).getByRole('link', { name: msg('vi', 'Landing.ui.create') }),
      ).toHaveAttribute(
        'href',
        `/vi/sign-in?redirect_url=${encodeURIComponent(`/vi/games/new?sport=${sport}`)}`,
      )
  }
  expect(sum).toBe(all)
})

test('a city without games says so in words, and offers to open one', async ({ page }) => {
  await page.goto('/vi?city=ha-noi')
  await expect(page.locator('#city-title')).toHaveText(msg('vi', 'Landing.ui.none'))
  await expect(count(page)).toHaveCount(0)
  await expect(
    city(page).getByRole('link', { name: msg('vi', 'Landing.ui.create') }),
  ).toHaveAttribute('href', /games%2Fnew/)
})

test('an area: a province, then a ward of it; one without a game leads to the nearest that has one', async ({
  page,
}) => {
  await page.goto('/vi')
  await part(page, 'area').locator('summary').click()
  const area = part(page, 'area')
  const field = area.getByRole('combobox', { name: msg('vi', 'Landing.ui.areaSearch') })
  await expect(field).toBeVisible()
  const provinces = area.getByRole('listbox', { name: msg('vi', 'Landing.ui.areaProvinces') })
  await expect(provinces.getByRole('option')).toHaveCount(34)
  await expectNoSeriousA11yViolations(page)
  // The one with games is the first of them, and says how many.
  const first = provinces.getByRole('option').first()
  await expect(first).toContainText(msg('vi', 'GamesMap.area.short.ho-chi-minh-city'))
  await expect(first).toContainText(/\d/)
  await first.click()
  const wards = area.getByRole('listbox', { name: new RegExp(msg('vi', 'Landing.ui.areaWards')) })
  await expect(wards.getByRole('option')).toHaveCount(4)
  await expectNoSeriousA11yViolations(page)
  // Side by side, each list is a stop for the Tab key and obeys the arrows.
  if (page.viewportSize()!.width > 900) {
    await provinces.focus()
    await page.keyboard.press('ArrowDown')
    await expect(provinces.locator('[data-active]')).toHaveCount(1)
    await expect(wards.locator('[data-active]')).toHaveCount(0)
  }
  await wards.getByRole('option', { name: QUIET.name }).click()
  await expect(page).toHaveURL(/\/vi\?area=27061$/)
  await expect(page.locator('#city-title')).toHaveText(msg('vi', 'Landing.ui.noneHere'))
  await expect(
    city(page).getByRole('link', { name: msg('vi', 'Landing.ui.create') }),
  ).toHaveAttribute('href', /games%2Fnew%3Farea%3D27061/)
  await city(page).getByRole('link', { name: PHU_NHUAN.name }).click()
  await expect(page).toHaveURL(/\/vi\?area=27058$/)
  expect(await total(page)).toBeGreaterThan(0)

  // The same answer from the address alone, by a district of before, and in the way of older links.
  const there = await total(page)
  await page.reload()
  expect(await total(page)).toBe(there)
  await expect(part(page, 'area').locator('strong')).toContainText(PHU_NHUAN.name)
  await find(page, 'quan phu nhuan')
  await expect(page).toHaveURL(/area=27058$/)
  await page.goto('/vi?area=quan-7')
  await expect(part(page, 'area').locator('strong')).toHaveText(msg('vi', 'Landing.areas.quan-7'))
  await page.goto('/vi?area=99999')
  await expect(page.locator('#city-title [data-count]')).toBeVisible()
})

test('from a choice through sign-up to the game, and back to the same choices', async ({
  page,
}) => {
  // The bar has no level; an address that says one keeps it.
  await page.goto('/vi?level=2')
  await pick(page, 'sport', msg('vi', 'Sports.badminton'))
  await find(page, 'phu nhuan')
  await expect(page).toHaveURL(/\?sport=badminton&area=27058&level=2$/)
  const href = (await card(page).getByRole('link').getAttribute('href'))!
  const back = new URL(href, page.url()).searchParams.get('redirect_url')!
  expect(back).toMatch(/^\/vi\/games\/[\w-]+\?sport=badminton&area=27058&level=2$/)
  await page.goto(href)
  await expect(page).toHaveURL(/\/sign-up/)

  // Signed up (Clerk is not part of this run): the return path is where they land.
  await signIn(page, 'e2e_member', back)
  await expect(page.locator('#game-title')).toBeVisible()
  await page.locator('.stage-bar a').click()
  await expect(page).toHaveURL(/\/vi\/games\?sport=badminton&area=27058&level=2$/)
  await expect(page.locator('.games-map')).toBeVisible()

  // The same choices start a game of their own.
  await page.goto('/vi/games/new?sport=badminton&area=27058&level=2')
  await expect(page.locator('input[name=sport][value=badminton]')).toBeChecked()
  const next = page.locator('.dock .btn-primary')
  await next.click()
  await expect(page.locator('.month-sheet')).toBeVisible()
  await next.click()
  await expect(page.getByLabel(msg('vi', 'GameForm.venueAddress'))).toHaveValue(
    new RegExp(PHU_NHUAN.name),
  )
  await page.getByLabel(msg('vi', 'GameForm.venueSearch'), { exact: true }).fill('E2E court')
  await next.click()
  await expect(page.locator('.level-pick [data-end="min"]')).toHaveAttribute(
    'aria-valuetext',
    msg('vi', 'Match.levels.2'),
  )
})

test('a day far away, given by an address, stays picked through sign-up to Games and back', async ({
  page,
}) => {
  const far = dayKey(30)
  await page.goto(`/vi?days=${far}`)
  // The one game of that day is the answer, also in the other language.
  await expect(count(page)).toHaveText('1')
  await expect(part(page, 'day').locator('strong')).toContainText(String(Number(far.slice(8))))
  await page.goto(`/en?days=${far}`)
  await expect(count(page)).toHaveText('1')

  const next = `/en/welcome?days=${far}&to=games`
  await signIn(page, 'e2e_member', next)
  await expect(page).toHaveURL(new RegExp(`/en/games\\?day=${far}$`))
  // The day stands in the strip over the list, and among the filters with every other day.
  const strip = page.locator('.day-strip a[aria-current]').filter({ visible: true })
  await expect(strip).toContainText(far.slice(8))
  await expect(strip).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: msgRe('en', 'GamesMap.filters.open') }).click()
  await expect(page.locator('#games-filters a[data-nav="day"][aria-current]')).toHaveAttribute(
    'href',
    new RegExp(far),
  )
  await page.keyboard.press('Escape')

  // Through a game, "back" comes to that day too.
  const join = (await answerOf(page, `/en?days=${far}`))!
  await page.goto(new URL(join, page.url()).searchParams.get('redirect_url')!)
  await expect(page.locator('#game-title')).toBeVisible()
  await page.locator('.stage-bar a').click()
  await expect(page).toHaveURL(new RegExp(`/en/games\\?day=${far}$`))
})

test('a day, and the week there is to pick, in Vietnam also for somebody abroad', async ({
  browser,
}) => {
  const context = await browser.newContext({
    timezoneId: 'America/Los_Angeles',
    viewport: { width: 320, height: 640 },
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  await page.goto('/vi')
  await part(page, 'day').locator('summary').click()
  const quick = part(page, 'day').getByRole('link')
  await expect(quick).toHaveCount(4)
  for (const i of [0, 1])
    await expect(quick.nth(i + 1)).toHaveAttribute('href', `/vi?days=${dayKey(i)}`)
  const day = (i: number) => part(page, 'day').locator(`[data-day='${dayKey(i)}']`)
  await expect(day(0)).toHaveAttribute('data-today')
  await expect(day(-1)).toHaveCount(0)
  // Two days from today may stand on the next sheet.
  if (!(await day(2).count()))
    await part(page, 'day')
      .getByRole('button', { name: msg('vi', 'Landing.ui.nextMonth') })
      .click()
  await day(2).click()
  await expect(page).toHaveURL(new RegExp(`days=${dayKey(2)}$`))
  await expect(part(page, 'day').locator('summary strong')).toContainText(
    String(Number(dayKey(2).slice(8))),
  )
  await context.close()
})

test('the calendar is a sheet at the lower edge of a phone, and its shade closes it', async ({
  page,
}) => {
  await still(page)
  await page.goto('/vi')
  await part(page, 'day').locator('summary').click()
  const sheet = part(page, 'day').locator('.lp-pop')
  await expect(page.locator('.lp-month')).toBeVisible()
  const { width, height } = page.viewportSize()!
  const box = (await sheet.boundingBox())!
  if (width < 600) {
    expect(box.width).toBe(width)
    expect(box.y + box.height).toBe(height)
  } else expect(box.y).toBeGreaterThan(64)
  // Several days stay chosen while it is open.
  const days = page.locator('.lp-month [data-day]')
  await days.nth(0).click()
  await days.nth(1).click()
  await expect(page.locator(".lp-month [aria-pressed='true']")).toHaveCount(2)
  await page.mouse.click(width / 2, 80)
  await expect(part(page, 'day')).not.toHaveAttribute('open')
})

test('a return path out of the app is dropped', async ({ page }) => {
  for (const mode of ['sign-up', 'sign-in']) {
    await page.goto(`/vi/${mode}?redirect_url=${encodeURIComponent('https://evil.example/vi')}`)
    await expect(page).toHaveURL(new RegExp(`/vi/${mode}$`))
  }
})

test('without JavaScript a choice is a link, and the games it asks for are a list', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto('/vi')
  await expect(page.locator('#landing-title')).toBeVisible()
  const list = city(page).locator('.lp-list a')
  await expect(list).toHaveCount(Math.min(20, Number(await count(page).textContent())))
  await pick(page, 'sport', msg('vi', 'Sports.football'))
  await expect(page).toHaveURL(/\?sport=football$/)
  await expect(part(page, 'sport').locator('strong')).toHaveText(msg('vi', 'Sports.football'))
  await expect(list).toHaveCount(Number(await count(page).textContent()))
  await expect(list.first()).toHaveAttribute('href', /\/vi\/sign-up\?redirect_url=/)
  await pick(page, 'day', /./)
  await expect(page).toHaveURL(/\?sport=football$/)
  await pick(page, 'level', msg('vi', 'Landing.levels.3'))
  await expect(page).toHaveURL(/\?sport=football&level=3$/)
  await expect(part(page, 'level').locator('strong')).toHaveText(msg('vi', 'Landing.levels.3'))
  // The week stands there as links: each its day, and three quick answers.
  await part(page, 'day').locator('summary').click()
  await expect(part(page, 'day').getByRole('link')).toHaveCount(11)
  await context.close()
})

test('the bar: one question at a time, by keyboard too, as large as a finger', async ({ page }) => {
  await page.goto('/vi')
  await moving(page)
  const summary = (name: Part) => part(page, name).locator('summary')
  await summary('sport').focus()
  await page.keyboard.press('Enter')
  await expect(part(page, 'sport')).toHaveAttribute('open')
  await page.keyboard.press('Tab')
  await expect(part(page, 'sport').getByRole('link').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(part(page, 'sport')).not.toHaveAttribute('open')
  await expect(summary('sport')).toBeFocused()
  await summary('day').click()
  await summary('area').click()
  await expect(part(page, 'day')).not.toHaveAttribute('open')
  await expect(part(page, 'area')).toHaveAttribute('open')
  // On a phone the areas are a sheet at the lower edge: beside it is the shade above.
  await page.mouse.click(4, page.viewportSize()!.width < 901 ? 80 : 300)
  await expect(part(page, 'area')).not.toHaveAttribute('open')
  for (const width of [page.viewportSize()!.width, 320]) {
    await page.setViewportSize({ width, height: 740 })
    for (const name of ['sport', 'day', 'area', 'level'] as const) {
      await summary(name).click()
      const small = await page
        .locator('.lp-bar :is(a, button, summary)')
        .filter({ visible: true })
        .evaluateAll((all) =>
          all
            .map((el) => ({ text: el.textContent, box: el.getBoundingClientRect() }))
            // Its entrance leaves a rounding error.
            .filter(({ box }) => Math.min(box.width, box.height) < 43.9)
            .map(({ text, box }) => `${text} ${box.width}x${box.height}`),
        )
      expect(small, `${name} at ${width}`).toEqual([])
      await page.keyboard.press('Escape')
    }
  }
})

test('the menu of a phone: everything in it, focus stays inside and comes back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/vi')
  const open = page.getByRole('button', { name: msg('vi', 'Landing.nav.open') })
  await open.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('dialog')
  await expect(menu).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  expect(await cardTextContrast(page, '#lp-menu')).toEqual([])
  for (const name of ['find', 'map', 'create', 'teams'])
    await expect(menu.getByRole('link', { name: msg('vi', `Landing.nav.${name}`) })).toBeVisible()
  await expect(menu.getByRole('link', { name: msgRe('vi', 'Shell.language.en') })).toBeVisible()
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab')
    // Between two rounds the browser's own bar has the focus.
    const outside = await page.evaluate(() => {
      const at = document.activeElement
      return at !== document.body && !at?.closest('#lp-menu')
    })
    expect(outside, `tab ${i}`).toBe(false)
  }
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(open).toBeFocused()
  await open.click()
  await menu.getByRole('link', { name: msg('vi', 'Landing.nav.find') }).click()
  await expect(menu).toHaveCount(0)
  await expect(city(page)).toBeInViewport({ ratio: 0.6 })
})

test('the menu leads somewhere true: to sign-in, and then to the page it names', async ({
  page,
}) => {
  for (const [name, path] of [
    ['map', /\/vi\/venues$/],
    ['create', /\/vi\/games\/new$/],
    ['teams', /\/vi\/teams$/],
  ] as const) {
    await page.goto('/vi')
    const href = await page
      .locator('.lp-head > nav')
      .getByRole('link', { name: msg('vi', `Landing.nav.${name}`), includeHidden: true })
      .getAttribute('href')
    await page.goto(href!)
    await expect(page).toHaveURL(/\/vi\/sign-in\?redirect_url=/)
    const next = new URL(page.url()).searchParams.get('redirect_url')!
    await signIn(page, 'e2e_member', next)
    await expect(page).toHaveURL(path)
    await page.context().clearCookies()
  }
})

test('the search scrolls to the city, the courts light up and a ball shows its game', async ({
  page,
}) => {
  await page.goto('/vi')
  await moving(page)
  await page.locator('.lp-go').click()
  // Its first strip lies under the painted edge and is cut off.
  await expect(city(page)).toBeInViewport({ ratio: 0.7 })
  await expect(city(page).locator('h2')).toBeFocused()
  await expect(city(page)).not.toHaveAttribute('data-lighting')
  const light = () =>
    city(page)
      .locator('.lp-court[data-lit]')
      .evaluateAll((all) =>
        Math.min(
          ...all
            .filter((el) => el.checkVisibility())
            .map((el) => Number(getComputedStyle(el).opacity)),
        ),
      )
  await expect.poll(light).toBeGreaterThan(0.95)
  const balls = city(page).locator('.lp-pin-hit').filter({ visible: true })
  for (let i = 0; i < (await balls.count()); i++) {
    await balls.nth(i).focus()
    const open = card(page)
    await expect(open).toHaveCount(1)
    await expect(open).toBeVisible()
    // Whole on the screen, and off the words.
    const box = (await open.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    const over = await page.evaluate(() => {
      const [a, b] = ['.lp-card[data-show]', '#city-title'].map((css) =>
        document.querySelector(css)!.getBoundingClientRect(),
      )
      return a!.left < b!.right && b!.left < a!.right && a!.top < b!.bottom && b!.top < a!.bottom
    })
    expect(over).toBe(false)
  }
})

/** Frames the page asks for in a while. */
const frames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((done) => {
        const real = window.requestAnimationFrame
        let n = 0
        window.requestAnimationFrame = (run) => {
          n += 1
          return real(run)
        }
        setTimeout(() => {
          window.requestAnimationFrame = real
          done(n)
        }, 600)
      }),
  )

test('frames are asked for only while a scene is in view, and never under reduced motion', async ({
  page,
}) => {
  await page.goto('/vi')
  await moving(page)
  expect(await frames(page)).toBeGreaterThan(5)
  await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }))
  await expect.poll(() => frames(page)).toBe(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/vi?sport=basketball')
  // Complete all the same: its balls lie on the bench, the courts are lit.
  await expect(page.locator('.lp-ball')).toHaveCount(page.viewportSize()!.width > 900 ? 3 : 2)
  expect(await frames(page)).toBe(0)
  const running = await page.evaluate(
    () => document.getAnimations().filter((a) => a.playState === 'running').length,
  )
  expect(running).toBe(0)
  await expect(page.locator('.lp-close')).toHaveCount(0)
})

test('a sport gives the wall its colour and the bench its balls; a finger still scrolls', async ({
  page,
}) => {
  await page.goto('/vi')
  await moving(page)
  const wall = () =>
    page
      .locator('.lp-paint')
      .last()
      .evaluate((el) => getComputedStyle(el).backgroundColor)
  const before = await wall()
  await pick(page, 'sport', msg('vi', 'Sports.tennis'))
  expect(await wall()).not.toBe(before)
  const wide = page.viewportSize()!.width > 900
  await expect(page.locator('.lp-ball')).toHaveCount(wide ? 3 : 2)
  await expect(page.locator('.lp-ball').first()).toHaveCSS('background-image', /turn-tennis/)
  await expect(page.locator('.lp-close')).toHaveCount(0)
  await expect(page.locator('.lp-room')).toHaveCSS('touch-action', 'pan-y')
  if (!wide) return
  // A ball thrown at the small text comes back from it.
  const ball = page.locator('.lp-ball').first()
  await page.waitForTimeout(1500)
  const at = (await ball.boundingBox())!
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
  await page.mouse.down()
  const text = (await page.locator('#landing-lead').boundingBox())!
  await page.mouse.move(text.x + 60, text.y + 20, { steps: 12 })
  await page.mouse.up()
  const over = await page.evaluate(async () => {
    const words = document.querySelector('#landing-lead')!.getBoundingClientRect()
    let worst = 0
    for (let i = 0; i < 60; i++) {
      await new Promise(requestAnimationFrame)
      for (const el of document.querySelectorAll('.lp-ball')) {
        const b = el.getBoundingClientRect()
        const [cx, cy, r] = [b.x + b.width / 2, b.y + b.height / 2, b.width / 2]
        const x = Math.max(words.left, Math.min(cx, words.right))
        const y = Math.max(words.top, Math.min(cy, words.bottom))
        worst = Math.max(worst, r - Math.hypot(cx - x, cy - y))
      }
    }
    return worst
  })
  // The turning box is a little wider than the ball in it.
  expect(over).toBeLessThan(at.width * 0.25)
})

test('only the pictures that are needed are loaded', async ({ page }) => {
  const pictureOf = (url: string) => /\/landing\/(.+)\.v1\.webp/.exec(url)?.[1]
  const asked = new Set<string>()
  // What came over the network. A picture out of the browser's own memory is a request too, of no bytes.
  const downloads: string[] = []
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  const names = new Map<string, string>()
  cdp.on('Network.requestWillBeSent', ({ requestId, request }) => {
    const name = pictureOf(request.url)
    if (!name) return
    asked.add(name)
    names.set(requestId, name)
  })
  cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
    const name = names.get(requestId)
    if (name && encodedDataLength > 0) downloads.push(name)
  })
  // Memory is cleaned up between "decoded" and "drawn", as happens on a slow machine: the browser then asks again.
  await page.exposeFunction('cleanUp', () => cdp.send('HeapProfiler.collectGarbage'))
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode
    const later = () =>
      new Promise<void>((done) => {
        const { cleanUp } = window as unknown as { cleanUp: () => Promise<void> }
        setTimeout(() => void cleanUp().then(() => setTimeout(done, 60)), 30)
      })
    HTMLImageElement.prototype.decode = function () {
      return decode.call(this).then(later)
    }
  })
  await page.goto('/vi?sport=badminton')
  await moving(page)
  const form = page.viewportSize()!.width > 900 ? 'wide' : 'tall'
  const other = form === 'wide' ? 'tall' : 'wide'
  const sheet = form === 'wide' ? 'turn-badminton' : 'turn-badminton-small'
  const files = [...asked]
  expect(files.filter((f) => f.includes(other))).toEqual([])
  expect(files).toContain(`room-${form}-lit`)
  // One sport's sheet and no picture of a ball before the eye that nobody asked for.
  expect(files.filter((f) => f.startsWith('turn-'))).toEqual([sheet])
  // The two that lie between sections come when they are near.
  const between = ['close-tennis', 'close-football']
  expect(files.filter((f) => f.startsWith('close-') && !between.includes(f))).toEqual([])
  // Nothing is downloaded twice, and the sheet really was.
  await page.waitForLoadState('networkidle')
  expect(downloads).toContain(sheet)
  expect(downloads.filter((f, i) => downloads.indexOf(f) !== i)).toEqual([])
})

test('text is the largest paint, no large picture is waited for; no spare fonts', async ({
  page,
}) => {
  const fonts: string[] = []
  page.on('request', (r) => r.resourceType() === 'font' && fonts.push(r.url()))
  await page.goto('/vi', { waitUntil: 'load' })
  const largest = await page.evaluate(
    () =>
      new Promise<{ name?: string; picture?: string }>((done) =>
        new PerformanceObserver((list) => {
          const last = list.getEntries().at(-1) as
            (PerformanceEntry & { element?: Element; url?: string }) | undefined
          done({ name: last?.element?.id || last?.element?.parentElement?.id, picture: last?.url })
        }).observe({ type: 'largest-contentful-paint', buffered: true }),
      ),
  )
  expect(largest.picture).toBe('')
  expect(['landing-title', 'landing-lead']).toContain(largest.name)
  // One file per weight; the extra Latin letters are not on this page.
  await page.evaluate(() => document.fonts.ready)
  expect(fonts.length).toBeLessThanOrEqual(7)
  expect(fonts.filter((f) => f.includes('-ext.'))).toEqual([])
})

test('the app has its icons, its manifest and the picture of a shared link', async ({
  page,
  request,
}) => {
  await page.goto('/vi')
  const manifest = await request.get(
    (await page.locator('link[rel=manifest]').getAttribute('href')) ?? '',
  )
  const { name, icons } = (await manifest.json()) as { name: string; icons: { src: string }[] }
  expect(name).toBe(msg('vi', 'Brand.name'))
  const hrefs = await page
    .locator('link[rel~=icon], link[rel=apple-touch-icon]')
    .evaluateAll((links) => links.map((l) => l.getAttribute('href')!))
  expect(hrefs.length).toBeGreaterThanOrEqual(3)
  const share = await page.locator('meta[property="og:image"]').getAttribute('content')
  for (const path of [...hrefs, ...icons.map((i) => i.src), new URL(share!).pathname]) {
    const file = await request.get(path)
    expect(file.status(), path).toBe(200)
    expect(file.headers()['content-type'], path).toContain('image/')
  }
})
