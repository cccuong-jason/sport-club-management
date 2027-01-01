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

const answer = (page: Page) => page.locator('[data-answer]')
type Part = 'sport' | 'level' | 'day'
/** Where the answer to these choices leads. */
async function answerOf(page: Page, path: string) {
  await page.goto(path)
  return answer(page).getByRole('link').getAttribute('href')
}
const part = (page: Page, name: Part) => page.locator(`.pick-${name}`)
const sheet = (page: Page) => page.locator('dialog[open]')
/** Press a part of the picker card, then an answer in the sheet it opens. */
async function pick(page: Page, name: Part, answer: string | RegExp) {
  await part(page, name).click()
  await sheet(page).getByRole('link', { name: answer }).click()
}
const pickSport = (page: Page, name: string) => pick(page, 'sport', name)

test('the first screen holds the headline, the picker card, the map, an answer and the way in', async ({
  page,
}) => {
  await page.goto('/vi')
  const { height } = page.viewportSize()!
  for (const part of [
    page.locator('#landing-title'),
    page.locator('.pick'),
    page.locator('.city-map'),
    page.locator('.map-pin').first(),
    answer(page).getByRole('link'),
  ]) {
    const box = (await part.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(height)
  }
  // Three blocks: nothing of the choices lies on the map, and the answer belongs to it.
  const box = async (css: string) => (await page.locator(css).boundingBox())!
  const [title, lead, card, map, strip] = await Promise.all(
    ['#landing-title', '#landing-lead', '.pick', '.finder-place', '.finder-answer'].map(box),
  )
  const apart = (a: typeof map, b: typeof map) =>
    a!.x + a!.width <= b!.x ||
    b!.x + b!.width <= a!.x ||
    a!.y + a!.height <= b!.y ||
    b!.y + b!.height <= a!.y
  for (const zone of [title, lead, card]) expect(apart(zone, map)).toBe(true)
  expect(apart(lead, card)).toBe(true)
  expect(Math.abs(map!.y + map!.height - strip!.y)).toBeLessThan(2)
  // The licence of the drawn city.
  await expect(page.getByRole('link', { name: /OpenStreetMap/ })).toBeVisible()
  expect(await cardTextContrast(page, '.finder')).toEqual([])
  expect(await cardTextContrast(page, '.open-own')).toEqual([])
})

test('landing shows open games and leads to sign-up; the language links work', async ({ page }) => {
  await page.goto('/vi')
  // Every open game leads a visitor to sign-up, never to a join action.
  const games = page.locator('main [data-open-games] [data-match-card]')
  await expect(games.first()).toBeVisible()
  await expect(games.locator('button')).toHaveCount(0)
  await expect(games.locator('a:not([href*="/sign-up?redirect_url="])')).toHaveCount(0)
  await pickSport(page, msg('vi', 'Sports.badminton'))
  await expect(page).toHaveURL(/\/vi\?sport=badminton$/)
  // The other language keeps what was chosen.
  await page.getByRole('link', { name: msgRe('vi', 'Shell.language.en') }).click()
  await expect(page).toHaveURL(/\/en\?sport=badminton$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(part(page, 'sport')).toContainText(msg('en', 'Sports.badminton'))
})

test('from a choice through sign-up to the game, and back to the same choices', async ({
  page,
}) => {
  await page.goto('/vi')
  await pickSport(page, msg('vi', 'Sports.badminton'))
  await pick(page, 'level', new RegExp(`^${msg('vi', 'Landing.levels.2')}`))
  await page.getByRole('button', { name: msg('vi', 'Landing.ui.where') }).click()
  await sheet(page)
    .getByRole('link', { name: msg('vi', 'Landing.areas.phu-nhuan') })
    .click()
  await expect(page).toHaveURL(/\?sport=badminton&area=phu-nhuan&level=2$/)
  const id = await answer(page).getAttribute('data-answer')
  const href = (await answer(page).getByRole('link').getAttribute('href'))!
  const back = new URL(href, page.url()).searchParams.get('redirect_url')!
  expect(back).toBe(`/vi/games/${id}?sport=badminton&area=phu-nhuan&level=2`)
  await page.goto(href)
  await expect(page).toHaveURL(/\/sign-up/)

  // Signed up (Clerk is not part of this run): the return path is where they land.
  await signIn(page, 'e2e_member', back)
  await expect(page.locator('#game-title')).toBeVisible()
  await page.locator('.stage-bar a').click()
  await expect(page).toHaveURL(/\/vi\/games\?sport=badminton&area=phu-nhuan&level=2$/)
  await expect(page.locator('.games-map')).toBeVisible()

  // The same choices start a game of their own.
  await page.goto('/vi/games/new?sport=badminton&area=phu-nhuan&level=2')
  await expect(page.locator('input[name=sport][value=badminton]')).toBeChecked()
  const next = page.locator('.dock .btn-primary')
  await next.click()
  await expect(page.locator('.month-sheet')).toBeVisible()
  await next.click()
  await expect(page.getByLabel(msg('vi', 'GameForm.venueAddress'))).toHaveValue(
    new RegExp(msg('vi', 'Landing.areas.phu-nhuan')),
  )
  await page.getByLabel(msg('vi', 'GameForm.venueSearch'), { exact: true }).fill('E2E court')
  await next.click()
  await expect(page.locator('.level-pick [data-end="min"]')).toHaveAttribute(
    'aria-valuetext',
    msg('vi', 'Match.levels.2'),
  )
})

test('several days, one of them far away, stay picked through sign-up to Games and back', async ({
  page,
}) => {
  const far = dayKey(30)
  await page.goto('/vi')
  await part(page, 'day').click()
  const days = sheet(page).locator('.cal')
  const day = (key: string) => days.locator(`a[href*="${key}"]`)
  // The calendar's code comes with the press; from then on a day answers in place.
  await expect(days).toHaveAttribute('data-live')
  await expect(days.locator('td a')).toHaveCount(31)
  await day(dayKey(3)).click()
  await expect(page).toHaveURL(new RegExp(`days=${dayKey(3)}$`))
  // One arrow per month there is; the end of January reaches into March.
  for (const arrow of await days.locator('.cal-right').all()) await arrow.click()
  await days.locator('td a').last().click()
  await expect(page).toHaveURL(new RegExp(`days=${dayKey(3)},${far}$`))
  await expect(sheet(page)).toHaveCount(1)
  // Taken off again by a second press.
  await sheet(page)
    .getByRole('link', { name: msgRe('vi', 'Landing.ui.chosen') })
    .first()
    .press('Enter')
  await expect(page).toHaveURL(new RegExp(`days=${far}$`))
  await sheet(page)
    .getByRole('button', { name: msg('vi', 'Landing.ui.done') })
    .click()
  await expect(part(page, 'day').locator('b')).toHaveText(String(Number(far.slice(8))))

  // The one game of that day is the answer, also after a reload and in the other language.
  await expect(answer(page)).toContainText('Far Day Court')
  await page.reload()
  await expect(answer(page)).toContainText('Far Day Court')
  await page.getByRole('link', { name: msgRe('vi', 'Shell.language.en') }).click()
  await expect(page).toHaveURL(new RegExp(`/en\\?days=${far}$`))
  await expect(answer(page)).toContainText('Far Day Court')

  // A new player is asked the first questions, and goes on with the day.
  const see = (await page
    .getByRole('link', { name: msg('en', 'Landing.copy.seeAll') })
    .getAttribute('href'))!
  const next = new URL(see, page.url()).searchParams.get('redirect_url')!
  expect(next).toBe(`/en/welcome?days=${far}&to=games`)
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

/** On the first of a month of 31 days all days to pick are in that month, and no arrow leads on. */
const oneMonth = () => dayKey(0).slice(0, 7) === dayKey(30).slice(0, 7)

test('the calendar: Monday first, fingers fit, months of one height, days in Vietnam', async ({
  browser,
}) => {
  // Somebody abroad still picks Vietnam's days.
  const context = await browser.newContext({
    timezoneId: 'America/Los_Angeles',
    viewport: { width: 320, height: 640 },
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  await page.goto('/vi')
  await part(page, 'day').click()
  const cal = sheet(page).locator('.cal')
  await expect(cal).toHaveAttribute('data-live')
  const link = cal.locator('[data-today]')
  await expect(link).toHaveAttribute('href', `/vi?days=${dayKey(0)}`)
  await expect(cal.locator('td a').last()).toHaveAttribute('href', `/vi?days=${dayKey(30)}`)
  await expect(cal.locator('th').first()).toContainText(msg('vi', 'Calendar.weekdays.mon'))
  const sizes = await cal.evaluate((el) => ({
    links: [...el.querySelectorAll('a')].map((a) => {
      const box = a.getBoundingClientRect()
      return Math.min(box.width, box.height)
    }),
    // Every day stands under its own weekday.
    wrong: [...el.querySelectorAll<HTMLAnchorElement>('td a')].filter((a) => {
      const day = new Date(`${new URL(a.href).searchParams.get('days')}T00:00:00Z`)
      return (a.parentElement as HTMLTableCellElement).cellIndex !== (day.getUTCDay() + 6) % 7
    }).length,
  }))
  expect(Math.min(...sizes.links)).toBeGreaterThanOrEqual(44)
  expect(sizes.wrong).toBe(0)
  // A day looks as if it can be picked exactly when it can, with or without a game.
  for (const theme of ['light', 'dark']) {
    await page.evaluate(
      (t) => document.documentElement.classList.toggle('dark', t === 'dark'),
      theme,
    )
    const inks = (css: string) =>
      cal.locator(css).evaluateAll((all) => [...new Set(all.map((e) => getComputedStyle(e).color))])
    const [free, game, off] = [
      await inks('td a:not([data-today]):not(:has(img)) b'),
      await inks('td a:not([data-today]):has(img) b'),
      await inks('td > span'),
    ]
    expect(free, theme).toHaveLength(1)
    expect(game, theme).toEqual(free)
    expect(off, theme).not.toEqual(free)
    expect(await cardTextContrast(page, 'dialog[open]'), theme).toEqual([])
    await expectNoSeriousA11yViolations(page)
  }
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  const before = (await sheet(page).boundingBox())!.height
  const single = oneMonth()
  await expect(cal.locator('section')).toHaveCount(single ? 1 : 2)
  const second = cal.locator('section').last()
  if (single) await expect(cal.locator('.cal-right')).toHaveCount(0)
  else {
    await cal.locator('.cal-right').first().click()
    await expect(second.locator('h3')).toBeFocused()
  }
  await expect(second).toBeInViewport({ ratio: 0.99 })
  expect((await sheet(page).boundingBox())!.height).toBe(before)
  await expectNoSeriousA11yViolations(page)
  expect(await cardTextContrast(page, 'dialog[open]')).toEqual([])
  // It opens again where the picked day is.
  await second.locator('td a').first().press('Enter')
  await page.keyboard.press('Escape')
  await part(page, 'day').click()
  await expect(second).toBeInViewport({ ratio: 0.99 })
  // Also when the code of the calendar arrives in a sheet that is open already.
  await page.goto(`/vi?days=${dayKey(30)}`, { waitUntil: 'commit' })
  await part(page, 'day').click()
  await expect(cal).toHaveAttribute('data-live')
  await expect(cal.locator('td a').last()).toBeInViewport({ ratio: 0.99 })
  await context.close()
})

test('a return path out of the app is dropped', async ({ page }) => {
  for (const mode of ['sign-up', 'sign-in']) {
    await page.goto(`/vi/${mode}?redirect_url=${encodeURIComponent('https://evil.example/vi')}`)
    await expect(page).toHaveURL(new RegExp(`/vi/${mode}$`))
  }
})

test('without JavaScript a choice is a link and the server answers it', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto('/vi')
  await expect(answer(page).getByRole('link')).toBeVisible()
  await pickSport(page, msg('vi', 'Sports.football'))
  await expect(page).toHaveURL(/\?sport=football$/)
  await expect(part(page, 'sport')).toContainText(msg('vi', 'Sports.football'))
  await expect(answer(page)).not.toHaveAttribute('data-answer', 'none')
  await expect(page.locator('[data-match-card]').first()).toBeVisible()
  // The calendar opens, its arrow leads to the next month, and a day there is a link as well.
  await part(page, 'day').click()
  if (!oneMonth()) await sheet(page).locator('.cal-right').first().click()
  const last = sheet(page).locator('.cal td a').last()
  await expect(last).toBeInViewport({ ratio: 1 })
  await last.click()
  await expect(page).toHaveURL(new RegExp(`\\?sport=football&days=${dayKey(30)}$`))
  await expect(part(page, 'day').locator('b')).toHaveText(String(Number(dayKey(30).slice(8))))
  await context.close()
})

test('nothing suits: the nearest one is offered with what differs, never a dead end', async ({
  page,
}) => {
  await page.goto('/vi?sport=table_tennis&area=thu-duc&level=4')
  await expect(answer(page).locator('small[data-off]')).toBeVisible()
  // The chosen area is tinted, and names stay readable on it.
  expect(await cardTextContrast(page, '.finder-place')).toEqual([])
  await expect(answer(page).getByRole('link')).toBeVisible()
  // No game is known in Hanoi: open the first one, with the area filled in.
  await page.goto('/vi?area=ba-dinh&sport=tennis')
  await expect(answer(page).getByRole('link')).toBeVisible()
  await expect(page.locator('.blank-card')).toContainText(msg('vi', 'Landing.areas.ba-dinh'))
  await expectNoSeriousA11yViolations(page)
  // Nowhere we have drawn: the choice, no map.
  await page.goto('/vi?city=elsewhere')
  await expect(page.locator('.city-map')).toHaveCount(0)
  await expect(page.locator('.where').getByRole('link').first()).toBeVisible()
})

const SPORTS = [
  'football',
  'futsal',
  'badminton',
  'pickleball',
  'basketball',
  'volleyball',
  'table_tennis',
  'tennis',
] as const

test('every sport and level: the words are whole, off the ball, and readable', async ({ page }) => {
  test.slow()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const phone = page.viewportSize()!.width < 900
  if (phone) await page.setViewportSize({ width: 320, height: 640 })
  for (const [i, sport] of [null, ...SPORTS].entries()) {
    const locale = i % 2 ? 'vi' : 'en'
    await page.goto(`/${locale}?level=3${sport ? `&sport=${sport}` : ''}`)
    const force = page.locator('.pick .force')
    await expect(force).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    for (const level of ['0', '1', '2', '3', '4']) {
      // The scene follows this attribute alone, so one load shows every level.
      await force.evaluate((el, value) => el.setAttribute('data-level', value), level)
      const where = `${sport} ${level} ${locale}`
      const hit = await page.evaluate(() => {
        const box = (css: string) => document.querySelector(css)!.getBoundingClientRect()
        const ball = box('.pick .force-ball .force-pic')
        const name = box('.pick-sport > span:not(.sr-only)')
        const word = box('.pick-level > span:not(.sr-only)')
        const card = box('.pick')
        // A round ball fills an ellipse of its box; the words' lower right corner is the near one.
        const over = (r: DOMRect) => {
          const x = Math.max(r.left, Math.min(ball.x + ball.width / 2, r.right))
          const y = Math.max(r.top, Math.min(ball.y + ball.height / 2, r.bottom))
          const dx = (x - ball.x - ball.width / 2) / (ball.width / 2)
          const dy = (y - ball.y - ball.height / 2) / (ball.height / 2)
          return dx * dx + dy * dy < 0.94
        }
        return { ball: over(name) || over(word), cut: name.right > card.right }
      })
      expect(hit, where).toEqual({ ball: false, cut: false })
      expect(await cardTextContrast(page, '.pick'), where).toEqual([])
    }
  }
})

test('a sheet is a dialog: named, closed by its button or Escape, and it gives the focus back', async ({
  page,
}) => {
  await page.goto('/vi?sport=football&level=2')
  const level = page.getByRole('button', {
    name: `${msg('vi', 'Landing.ui.partLevel')}: ${msg('vi', 'Landing.levels.2')}`,
  })
  for (const name of ['sport', 'level', 'day'] as const) {
    await part(page, name).click()
    // The calendar stays open for several days, so its way out is the word for being done.
    const out = msg('vi', name === 'day' ? 'Landing.ui.done' : 'Landing.ui.close')
    const { width, height } = (await sheet(page).getByRole('button', { name: out }).boundingBox())!
    // The sheet may still be on its way up, which leaves a rounding error.
    expect(Math.min(width, height)).toBeGreaterThan(43.99)
    await expect(sheet(page).locator('[aria-current]')).toHaveCount(1)
    await expectNoSeriousA11yViolations(page)
    await sheet(page).getByRole('button', { name: out }).click()
    await expect(sheet(page)).toHaveCount(0)
  }
  await level.press('Enter')
  await expect(sheet(page)).toHaveAccessibleName(msg('vi', 'Landing.ui.levels'))
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await expect(level).toBeFocused()
  // The parts are as large as a finger, on the narrowest phone too.
  await page.setViewportSize({ width: 320, height: 640 })
  for (const name of ['sport', 'level', 'day'] as const)
    expect((await part(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(44)
})

test('the ball bounces only on screen, and never under reduced motion', async ({ page }) => {
  const running = () =>
    page
      .locator('.pick .force-hop')
      .evaluate((el) => el.getAnimations().some((a) => a.playState === 'running'))
  await page.goto('/vi?level=2')
  await expect.poll(running).toBe(true)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect.poll(running).toBe(false)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/vi?level=2')
  await expect(page.locator('.pick .force[data-live]')).toBeVisible()
  expect(await running()).toBe(false)
})

test('only the pictures of the chosen sport are loaded', async ({ page }) => {
  const courts: string[] = []
  page.on('request', (r) => /-court-/.test(r.url()) && courts.push(r.url()))
  await page.goto('/vi?sport=badminton', { waitUntil: 'networkidle' })
  expect(courts.map((u) => u.split('/').at(-1)!.split('-court')[0])).toEqual(['badminton'])
})

test('on a phone the large ball shows clearly less than the lead text takes', async ({ page }) => {
  // Equal areas make the largest paint a matter of luck, and a picture is seconds later on 4G.
  for (const locale of ['vi', 'en'])
    for (const width of [320, 360, 390, 412]) {
      await page.setViewportSize({ width, height: 823 })
      await page.goto(`/${locale}`)
      await page.evaluate(() => document.fonts.ready)
      const share = await page.evaluate(() => {
        const ball = document.querySelector('.pick .force-ball img')!
        const [b, s] = [ball, ball.closest('.force-stage')!].map((e) => e.getBoundingClientRect())
        const seen =
          (Math.min(b!.right, s!.right) - Math.max(b!.left, s!.left)) *
          (Math.min(b!.bottom, s!.bottom) - Math.max(b!.top, s!.top))
        const words = document.createRange()
        words.selectNodeContents(document.getElementById('landing-lead')!)
        const w = words.getBoundingClientRect()
        return seen / (w.width * w.height)
      })
      expect(share, `${locale} at ${width}`).toBeGreaterThan(0)
      expect(share, `${locale} at ${width}`).toBeLessThan(0.85)
    }
})

test('text is the largest paint, no large picture is waited for; no spare fonts', async ({
  page,
}) => {
  const fonts: string[] = []
  page.on('request', (r) => r.resourceType() === 'font' && fonts.push(r.url()))
  await page.goto('/vi', { waitUntil: 'load' })
  // One kit that nobody wears stands on the map.
  await expect(page.locator('.map-kit [data-player][data-wear="0"]:visible')).toHaveCount(1)

  const largest = await page.evaluate(
    () =>
      new Promise<{ name?: string; picture?: string }>((done) =>
        new PerformanceObserver((list) => {
          const last = list.getEntries().at(-1) as
            (PerformanceEntry & { element?: Element; url?: string }) | undefined
          done({ name: last?.element?.id || last?.element?.className, picture: last?.url })
        }).observe({ type: 'largest-contentful-paint', buffered: true }),
      ),
  )
  // The headline, the line under it, or "any day" on the card when its type is there at once: which
  // of them is a matter of milliseconds. Never a picture.
  expect(largest.picture).toBe('')
  expect(['landing-title', 'landing-lead', 'pick-any']).toContain(largest.name)

  // One file per weight, two of them the facts' face (ADR 0075); the extra Latin letters are not on
  // this page.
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
