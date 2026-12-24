import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { stubMapTiles } from './map-tiles'
import { msg, msgRe, msgCountRe } from './messages'
import { expectCardTextContrast, cardTextContrast } from './card-contrast'
import { expectNoLines, expectSoft, expectTouchTargets, expectClearOfPlayer } from './calm'
import { chooseGame, closeList, eachSport, listedCards, openList, openSport } from './map-list'

// The player-first shell (ADR 0051). Copy comes from the messages files; names from the seed.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const viRe = (key: string, values?: Record<string, string | number>) => msgRe('vi', key, values)

async function signIn(page: Page, as: string, next: string) {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
}

const h1 = (page: Page, name: RegExp) => page.getByRole('heading', { level: 1, name })

// The Games page is a map (ADR 0055): its tiles are stubbed, so nothing here needs OpenFreeMap.
test.beforeEach(async ({ page }) => {
  await stubMapTiles(page)
})

/**
 * Nothing in a card spills past its edges: the card clips, so it would be lost silently. The
 * picture behind the content is cropped by the card on purpose.
 */
async function expectCardContentFits(page: Page, scope = page.locator('main')) {
  // Text measured in the fallback font is a different size.
  await page.evaluate(() => document.fonts.ready)
  const spill = await scope.locator('.game-card, .match-pick').evaluateAll((cards) =>
    cards.map((card) => {
      const box = card.getBoundingClientRect()
      let worst = 0
      for (const el of card.querySelectorAll('*')) {
        if (
          el.closest('.sr-only, dialog, .game-card-art, [data-shirts]') ||
          // Cut short with an ellipsis on purpose: only the box that cuts counts.
          (el.parentElement && getComputedStyle(el.parentElement).textOverflow === 'ellipsis') ||
          getComputedStyle(el).position === 'absolute'
        )
          continue
        const r = el.getBoundingClientRect()
        if (r.width && r.height)
          worst = Math.max(worst, r.bottom - box.bottom, r.right - box.right, box.left - r.left)
      }
      return worst
    }),
  )
  expect(spill.length).toBeGreaterThan(0)
  for (const s of spill) expect(s).toBeLessThanOrEqual(0.5)
}

/** One action or state at the bottom, no other button, and no money in any form. */
async function expectPlainCards(page: Page) {
  const cards = page.locator('main :is(.game-card, .match-pick)')
  const counts = await cards.evaluateAll((els) =>
    els.map((e) => [e.querySelectorAll('.game-action').length, e.querySelectorAll('.btn').length]),
  )
  expect(counts.length).toBeGreaterThan(0)
  for (const [actions, buttons] of counts) {
    expect(actions).toBe(1)
    expect(buttons).toBe(0)
  }
  const unit = (key: string) => vi(key, { amount: '9' }).replace('9', '')
  const units = [unit('Money.thousands'), unit('Money.millions')].join('|')
  const money = new RegExp(`₫|\\d(${units})(?![\\p{L}])`, 'u')
  for (const text of await cards.allTextContents()) expect(text).not.toMatch(money)
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

test('signing in lands on Home: the next match, seven days, and the games of a day', async ({
  page,
}) => {
  // The sign-in route's default target is Home.
  await page.goto('/api/test-auth?as=e2e_admin')
  await expect(page).toHaveURL(/\/vi\/home$/)
  await expect(h1(page, /Tan Dinh United/)).toBeVisible()
  const main = page.locator('main')
  // One focal point: the next agreed match, with what the admin still has to do for it.
  const next = main.getByRole('region', { name: vi('Home.nextMatch') })
  await expect(next.locator('[data-focal]')).toHaveCount(1)
  await expect(next.locator('[data-focal]')).toContainText('Tan Dinh United')
  await expect(next.locator('[data-answer=pending]')).toContainText(vi('Home.next.pending'))
  await expect(next.locator('[data-organiser-note]')).toContainText('Wear white')
  await expect(next.locator('[data-going]')).toHaveText(
    vi('Home.hero.goingOf', { count: 6, size: 7 }),
  )

  await expectClearOfPlayer(page)
  // Seven days on a line; the match FC Thao Dien called off is struck through.
  const week = main.getByRole('region', { name: vi('Home.week.title') })
  const days = week.locator('[data-week] button')
  await expect(days).toHaveCount(7)
  await expect(week.locator('[aria-pressed=true]')).toHaveCount(1)
  await expect(week.getByText(vi('Match.status.cancelled')).first()).toBeAttached()
  // The match on its own day says what is missing: the admin's answer.
  await expect(week.getByText(vi('Home.week.unanswered')).first()).toBeAttached()

  // Every day has its own list of games.
  const joinable = main.locator('section[aria-labelledby=joinable]')
  let seen = 0
  for (let i = 0; i < 7; i++) {
    await days.nth(i).click()
    await expect(days.nth(i)).toHaveAttribute('aria-pressed', 'true')
    const own = await joinable.locator('li:not([data-other-day]) [data-match-card]').count()
    const others = joinable.locator('li[data-other-day]')
    seen += own
    // A short day is filled up with other days' games; then every card has its date over it, and
    // the heading speaks of the week instead of the day.
    const filled = await others.count()
    const heading = joinable.getByRole('heading', { level: 2 })
    if (own > 0 && own < 4) expect(filled).toBeGreaterThan(0)
    if (filled > 0) {
      expect(own + filled).toBeLessThanOrEqual(4)
      await expect(joinable.locator('li .card-date')).toHaveCount(own + filled)
      await expect(heading).toHaveText(vi('Home.games.week'))
    } else await expect(heading).not.toHaveText(vi('Home.games.week'))
    // A place for the player, never a queue: the seed's full game is not here on any day.
    await expect(joinable.getByRole('button', { name: vi('Match.cta.waitlist') })).toHaveCount(0)
    await expect(joinable).not.toContainText('Nguyen Du badminton hall')
  }
  // The admin sees the seed's public open games except those they run or asked to join.
  expect(seen).toBeGreaterThan(0)

  // A captain also gets the way to matches between teams.
  await expect(
    main.locator('[data-captain]').getByRole('link', { name: vi('Home.captain.link') }),
  ).toHaveAttribute('href', /\/games\?for=team$/)
  // The card, funds and teams have their own pages.
  await expect(main).not.toContainText('December 2026 fund')
  // The last confirmed match, 3-1 ten days ago: its score, no rating any more, and the streak.
  const band = main.locator('[data-band=last]')
  await expect(band).toContainText(vi('Home.band.won'))
  await expect(band.locator('[data-score]')).toHaveText('3:1')
  await expect(band.getByRole('link')).toHaveCount(0)
  await expect(band.locator('[data-next-ball]')).toHaveCount(1)
  await expect(
    main.locator('[data-band=close]').getByRole('link', { name: vi('Home.closing.post') }),
  ).toHaveAttribute('href', /\/games\/new$/)
  await expect(main.getByRole('article', { name: vi('PlayerCard.title') })).toHaveCount(0)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSoft(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)
})

test('Home opens on the nearest day with a place, and the last match leads to rating a teammate', async ({
  page,
}, info) => {
  // Lost 1-2 yesterday, nothing planned: every game listed is one they can join.
  await signIn(page, `e2e_rater_${info.project.name}`, '/vi/home')
  const main = page.locator('main')
  const days = main.locator('[data-week] button')
  const cards = main.locator(
    'section[aria-labelledby=joinable] li:not([data-other-day]) [data-match-card]',
  )
  await expect(cards.first()).toBeVisible()
  const pressed = await days.evaluateAll((els) =>
    els.findIndex((e) => e.getAttribute('aria-pressed') === 'true'),
  )
  await expect(days.nth(pressed)).toBeInViewport()
  // Which day it is depends on the hour of the run; no earlier day may have a place.
  for (let i = 0; i < pressed; i++) {
    await days.nth(i).click()
    await expect(days.nth(i)).toHaveAttribute('aria-pressed', 'true')
    await expect(cards).toHaveCount(0)
  }

  const band = main.locator('[data-band=last]')
  await expect(band).toContainText(vi('Home.band.lost'))
  await expect(band.locator('[data-score]')).toHaveText('1:2')
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await noHorizontalScroll(page)
  }
  await expectNoLines(page)
  await expectNoSeriousA11yViolations(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousA11yViolations(page)

  await band.getByRole('link', { name: vi('Home.band.rate') }).click()
  await expect(h1(page, viRe('PlayerCard.ratings.teammates'))).toBeVisible()
  const form = page.locator('[data-rate]').filter({ hasText: 'Lions Captain' })
  await form.getByLabel(vi('PlayerCard.attributes.passing')).selectOption('4')
  await form.getByRole('button').click()
  await expect(page.getByText(vi('Actions.playerRated')).first()).toBeVisible()
  await page.reload()
  await expect(form.getByLabel(vi('PlayerCard.attributes.passing'))).toHaveValue('4')
  await expectNoSeriousA11yViolations(page)
  await expectTouchTargets(page)
})

test('answering for the next match shows at once, and undo takes it back', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/home')
  const card = page.locator('main [data-focal]')
  await card.getByRole('button', { name: vi('Home.next.confirm') }).click()
  await expect(card.getByRole('button', { name: vi('Home.next.going') })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(card.locator('[data-going]')).toHaveText(
    vi('Home.hero.goingOf', { count: 7, size: 7 }),
  )
  await expect(card.locator('[data-answer=going]')).toHaveText(vi('Home.next.youGo'))
  // The organiser's note stays after the to-do is done.
  await expect(card.locator('[data-organiser-note]')).toBeVisible()
  const saved = page.getByText(vi('Actions.matchAttendanceSaved')).first()
  await expect(saved).toBeVisible()
  // The scan can outlast the message with "Undo"; it stays while the mouse is on it.
  await saved.hover()
  await expectNoSeriousA11yViolations(page)
  await page
    .getByRole('button', { name: vi('Home.next.undo') })
    .first()
    .click()
  await expect(card.locator('[data-answer=pending]')).toContainText(vi('Home.next.pending'))
  await expect(card.locator('[data-going]')).toHaveText(
    vi('Home.hero.goingOf', { count: 6, size: 7 }),
  )
  // Saved, not only shown. The answer is back to pending, as the seed left it.
  await expect(card.getByRole('button', { name: vi('Home.next.confirm') })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await page.reload()
  await expect(card.locator('[data-going]')).toHaveText(
    vi('Home.hero.goingOf', { count: 6, size: 7 }),
  )
  await expect(card.locator('[data-answer=pending]')).toContainText(vi('Home.next.pending'))
})

test("the hero's player moves, and stands still under reduced motion", async ({ page }) => {
  const shirt = page.locator('main .hero-figures [data-p=shirt]')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page, 'e2e_admin', '/vi/home')
  await page.waitForLoadState('networkidle')
  const still = await shirt.getAttribute('d')
  await page.waitForTimeout(1000)
  expect(await shirt.getAttribute('d')).toBe(still)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.reload()
  await expect.poll(() => shirt.getAttribute('d')).not.toBe(still)
  // Nobody is in the kit until the viewer says they are coming.
  await expect(page.locator('main .hero-figures [data-player]')).toHaveAttribute('data-wear', '0')
})

test('an address that leads nowhere is a 404 in the same language, with a way home', async ({
  page,
}) => {
  const response = await page.goto('/vi/no-such-page/at-all')
  expect(response!.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(vi('States.notFound.title'))
  await expect(page.locator('[data-player=look]')).toBeVisible()
  await expect(page.getByRole('link', { name: vi('States.notFound.home') })).toHaveAttribute(
    'href',
    '/vi',
  )
  await expectNoSeriousA11yViolations(page)
})

test("Home's map shows the chosen day's games; a pin or a ball changes the card on it", async ({
  page,
}) => {
  await signIn(page, 'e2e_player', '/vi/home')
  const main = page.locator('main')
  const cards = main.locator('section[aria-labelledby=joinable] [data-match-card]')
  const days = main.locator('[data-week] button')
  // The map comes with the page, not before: nothing of it loads at the top of Home.
  await expect(main.locator('.around-map')).toHaveCount(0)
  await main.locator('.around').scrollIntoViewIfNeeded()
  const map = main.locator('.around-map')
  const pins = map.locator('.around-pin')
  const picked = map.getByRole('region', { name: vi('Home.map.picked') })
  await expect(map).toBeVisible()

  // The day with the most places on the map.
  let best = 0
  let most = 0
  for (let i = 0; i < 7; i++) {
    await days.nth(i).click()
    await expect(days.nth(i)).toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(150)
    const n = await pins.count()
    if (n > most) [best, most] = [i, n]
  }
  expect(most).toBeGreaterThan(1)
  await days.nth(best).click()
  await expect(pins).toHaveCount(most)
  await expect(cards.first()).toBeVisible()
  await expectPlainCards(page)
  await expectCardContentFits(page)
  // The map's own card has the game's shirts too.
  await expect(picked.locator('[data-shirts] [data-shirt]').first()).toBeVisible()

  // The soonest game is chosen; another pin brings its own card.
  await expect(pins.and(map.locator('[aria-pressed=true]'))).toHaveCount(1)
  const before = await picked.getByRole('article').getAttribute('aria-label')
  await pins.and(map.locator('[aria-pressed=false]')).first().focus()
  await page.keyboard.press('Enter')
  await expect(picked.getByRole('article')).not.toHaveAttribute('aria-label', before!)

  // The map flies to that pitch and names it; Back restores the view and the times.
  const chosen = pins.and(map.locator('[aria-pressed=true]'))
  const back = map.getByRole('button', { name: vi('Home.map.back') })
  const name = await picked.locator('li').first().locator('.truncate').innerText()
  await expect(chosen).toHaveText(name)
  await back.click()
  await expect(back).toHaveCount(0)
  await expect(chosen).toHaveText(/^\d\d:\d\d$/)
  await expect(chosen).toBeFocused()

  // A sport with no game that day says so and offers to post one.
  const sports = main.getByRole('group', { name: vi('Home.map.sports') }).getByRole('button')
  for (let i = 1; i < (await sports.count()); i++) {
    await sports.nth(i).click()
    await expect(sports.nth(i)).toHaveAttribute('aria-pressed', 'true')
    if ((await pins.count()) > 0) continue
    await expect(picked).toContainText(vi('Home.map.noneTitle'))
    await expect(picked.getByRole('link', { name: vi('Home.map.post') })).toHaveAttribute(
      'href',
      /\/games\/new\?date=/,
    )
    break
  }
  await sports.first().click()
  await expect(pins).toHaveCount(most)
  await noHorizontalScroll(page)
  await expectSoft(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)
})

test('with a position, Home frames the near games and counts them, and sends it nowhere', async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 10.77123, longitude: 106.69877 })
  const sent: string[] = []
  page.on('request', (r) => sent.push(`${r.url()} ${r.postData() ?? ''}`))
  // Somebody with nothing of their own that week: a day of one's own shows that instead of a count,
  // and at some hours the seed's other player has one on every day with games.
  await signIn(page, `e2e_rater_${info.project.name}`, '/vi/home')
  const main = page.locator('main')
  await expect(main.locator('[data-match-card] [data-distance]').first()).toBeAttached()
  const near = new RegExp(vi('Home.week.near', { count: 7 }).replace('7', '\\d+'))
  await expect(main.locator('[data-week]')).toContainText(near)
  const days = main.locator('[data-week] button')
  await days.filter({ hasText: near }).first().click()
  await main.locator('.around').scrollIntoViewIfNeeded()
  await expect(main.locator('.around-me')).toBeVisible()
  await page.waitForTimeout(800)
  // At least one ball is in the frame, clear of the map's edges.
  const frame = (await main.locator('.around-map').boundingBox())!
  const balls = await main
    .locator('.around-pin')
    .evaluateAll((els) =>
      els
        .map((e) => e.getBoundingClientRect())
        .map(({ left, right, top }) => ({ left, right, top })),
    )
  expect(
    balls.some((b) => b.left >= frame.x && b.right <= frame.x + frame.width && b.top >= frame.y),
  ).toBe(true)
  expect(sent.filter((r) => /10\.77|106\.69|106\.7(?!\d)/.test(r))).toEqual([])
})

test('a player without a team: games to join, no team matches; team pages send them to Teams', async ({
  page,
}) => {
  await signIn(page, 'e2e_player', '/vi/home')
  await expect(page.locator('main [data-hero]')).toBeVisible()
  await expect(page.locator('main [data-captain]')).toHaveCount(0)
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)

  // Match posts between teams are not in a player's feed, even when the address asks for them.
  await page.goto('/vi/games?for=team')
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Cau Giay Futsal')
  await expect(page.getByRole('navigation', { name: vi('Games.filters.who') })).toHaveCount(0)
  await page.goto('/vi/profile')
  await expect(h1(page, viRe('Profile.cardTitle'))).toBeVisible()
  await expectSoft(page)

  await page.goto('/vi/funds')
  await expect(page).toHaveURL(/\/teams$/)
  await expect(h1(page, viRe('Teams.title'))).toBeVisible()
  await expect(page.locator('main')).toContainText(vi('Teams.emptyTitle'))
})

test('a player joins a game; the price is said before, not on the card', async ({ page }, info) => {
  await signIn(page, `e2e_join_${info.project.name}`, '/vi/games?sport=football')
  await openSport(page, 'football')
  // By its name: "the first card" is another one once the map has settled.
  const card = listedCards(page).filter({ hasText: 'Tao Dan pitch 3' })
  const label = await card.getAttribute('aria-label')
  const action = await chooseGame(page, card)
  await action.getByRole('button', { name: viRe('Match.cta.join') }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('₫')
  await expect(page.locator('li dialog')).toHaveCount(0)
  // "Not now" changes nothing; Escape closes a native dialog too.
  await dialog.getByRole('button', { name: vi('Match.confirm.no') }).click()
  await expect(dialog).toHaveCount(0)
  await action.getByRole('button', { name: viRe('Match.cta.join') }).click()
  await expectNoSeriousA11yViolations(page)
  await dialog.getByRole('button', { name: vi('Match.confirm.yes') }).click()
  await expect(page.getByText(vi('Actions.gamesJoined')).first()).toBeVisible()
  // It stays in the feed in its place, now "You're in" with the way to its page (#55), and
  // shows on the player's own schedule.
  await expect(
    page.getByRole('article', { name: label!, exact: true }).locator('[data-joined="confirmed"]'),
  ).toContainText(vi('Match.status.joined'))
  await page.goto('/vi/home')
  // In the week, not the hero: another test opens an earlier game for the same player.
  await expect(page.locator('main [data-week]')).toContainText('Tao Dan pitch 3')
})

test('a player creates a player card from the consent screen', async ({ page }, info) => {
  await signIn(page, `e2e_card_${info.project.name}`, '/vi/profile')
  await expect(page.locator('main')).toContainText(vi('PlayerCard.consent.legalBasis'))
  await page.getByLabel(vi('Profile.create.displayName')).fill('Kim New Card')
  await page.getByRole('checkbox', { name: vi('PlayerCard.positions.DEF') }).check()
  await page.getByRole('button', { name: vi('Profile.create.accept') }).click()
  await expect(page.getByText(vi('Actions.playerCardCreated'))).toBeVisible()
  await expect(h1(page, /Kim New Card/)).toBeVisible()
  await expect(page.getByRole('region', { name: vi('Profile.level') })).toContainText(
    vi('Profile.levelNone'),
  )
})

test('profile shows the player and every number about them', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/profile')
  await expect(h1(page, /Tran Manager/)).toBeVisible()
  const reliability = page.getByRole('definition').filter({ hasText: /^100%$/ })
  await expect(reliability.first()).toBeVisible()
  // Three opponents rated passing: the owner sees the average, nothing is public yet.
  const attributes = page.getByRole('region', { name: vi('Profile.attributes') })
  await expect(attributes).toContainText(vi('PlayerCard.attributes.passing'))
  await expect(attributes).not.toContainText(vi('Profile.publicStrength'))
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)
  await expectTouchTargets(page)
  expect(await cardTextContrast(page, '.hero')).toEqual([])
  expect(await cardTextContrast(page, '.topbar')).toEqual([])
})

test('a team page says who is going and never who is not', async ({ page }) => {
  // The viewer (a member) said yes; the captain has not answered.
  await signIn(page, 'e2e_member', '/vi/team')
  await expect(h1(page, /FC Ben Nghe/)).toBeVisible()
  await expect(page.locator('main [data-next-match]')).toBeVisible()
  // Who the team is and how many: no money here (it is on the fund page), and one full row.
  const numbers = page
    .locator('main dl')
    .filter({ has: page.locator('dd') })
    .first()
  await expect(numbers).toHaveAccessibleName(vi('Team.stats.label'))
  await expect(numbers).not.toContainText('\u20ab')
  const boxes = await numbers.locator(':scope > div').evaluateAll((all) =>
    all.map((e) => {
      const { top, right } = e.getBoundingClientRect()
      return { top: Math.round(top), right, clipped: e.scrollWidth > e.clientWidth + 1 }
    }),
  )
  expect(new Set(boxes.map((b) => b.top)).size).toBe(1)
  expect(boxes.filter((b) => b.clipped)).toEqual([])
  const members = page.getByRole('region', { name: vi('Team.list.title'), exact: true })
  await expect(members.locator('[data-attendance="going"]').first()).toBeVisible()
  await expect(
    members.locator('[data-attendance="pending"], [data-attendance="absent"]'),
  ).toHaveCount(0)
  await noHorizontalScroll(page)
  await expectTouchTargets(page)
  expect(await cardTextContrast(page, '.hero')).toEqual([])
  expect(await cardTextContrast(page, '.topbar')).toEqual([])
  await expectNoSeriousA11yViolations(page)
})

test('an admin edits a member in a dialog; Escape closes it', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/team')
  await page
    .getByRole('button', { name: vi('Team.card.editLabel', { name: 'Bui Hai' }), exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: vi('Team.card.editTitle') })
  await expect(dialog.getByLabel(vi('Team.card.name'))).toHaveValue('Bui Hai')
  await expect(dialog.getByRole('button', { name: vi('Team.card.grantAdmin') })).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('top bar: sections and sub-tabs navigate (sheet on phones)', async ({ page }, info) => {
  await signIn(page, 'e2e_admin', '/vi/home')
  if (info.project.name === 'mobile-390') {
    await page.getByRole('button', { name: vi('Shell.openMenu') }).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('link', { name: vi('Shell.tabs.gamesMine') }).click()
  } else {
    await page
      .getByRole('navigation', { name: vi('Shell.sectionsLabel') })
      .getByRole('button', { name: vi('Shell.sections.games') })
      .click()
    await page.getByRole('menuitem', { name: vi('Shell.tabs.gamesMine') }).click()
  }
  await expect(page).toHaveURL(/\/games\/mine$/)
  await expect(h1(page, msgCountRe('vi', 'Games.mineHeadline', { days: 7 }))).toBeVisible()
  const tabs = page.getByRole('navigation', {
    name: vi('Shell.tabsLabel', { section: vi('Shell.sections.games') }),
  })
  await expect(tabs.getByRole('link', { name: vi('Shell.tabs.gamesMine') })).toHaveAttribute(
    'aria-current',
    'page',
  )
  // My games: what still needs an answer, and the match FC Thao Dien called off.
  await expect(page.locator('main')).toContainText(vi('Games.rsvp.none'))
  await expect(page.locator('main')).toContainText(vi('Games.matchStatus.cancelled_by_host'))
  await expectNoLines(page)
  await noHorizontalScroll(page)
  await expectTouchTargets(page)
  expect(await cardTextContrast(page, '.agenda-row')).toEqual([])
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)
  await tabs.getByRole('link', { name: vi('Shell.tabs.gamesOpen') }).click()
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  await expectNoSeriousA11yViolations(page)
})

test('My teams opens another team and makes it the active club', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/teams')
  await expect(h1(page, viRe('Teams.title'))).toBeVisible()
  await expectNoLines(page)
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('button', { name: vi('Teams.open', { team: 'Saigon Smash' }) }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  // The top bar has no team block: the avatar menu switches teams and shows the active one.
  await page.getByRole('button', { name: vi('Shell.accountMenu') }).click()
  await expect(page.getByRole('menuitemradio', { name: 'Saigon Smash' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
})

test('venues near a point show their trust status', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/venues?lat=21.03&lng=105.85')
  await expect(h1(page, viRe('Venues.title'))).toBeVisible()
  await expect(page.locator('main')).toContainText('Pitch Forty-Two')
  await expect(page.locator('main')).toContainText(vi('Venues.status.multi_source'))
  await expect(
    page.locator('main').getByRole('img', { name: vi('Match.venueTrust.multiSource') }),
  ).toBeVisible()
  await expectNoLines(page)
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)
})

/** Every button, link and field a finger can hit in the map's list is at least 44px high. */
async function expectListTouchTargets(page: Page) {
  const small = await page
    .getByRole('region', { name: vi('GamesMap.listLabel') })
    .evaluate((list) =>
      [...list.querySelectorAll<HTMLElement>('a[href], button, select')]
        .filter((el) => {
          const r = el.getBoundingClientRect()
          // The sheet's handle is a full-width bar (24px, WCAG 2.5.8); sentence links are exempt.
          return (
            !el.hasAttribute('data-sheet-handle') &&
            r.width > 0 &&
            r.height > 1 &&
            getComputedStyle(el).display !== 'inline' &&
            r.height < 43.5
          )
        })
        .map((el) => `${el.tagName.toLowerCase()} "${el.textContent?.trim().slice(0, 40)}"`),
    )
  expect(small).toEqual([])
}

test('games to join are match cards on the map: places, clock, host, level; sport filter', async ({
  page,
}) => {
  await signIn(page, 'e2e_player', '/vi/games')
  await expect(h1(page, viRe('Games.title'))).toBeAttached()
  const main = page.locator('main')
  const cards = listedCards(page)
  /** What each organiser's cards say about them. */
  const trust = new Map<string, string>()
  await eachSport(page, async (sport) => {
    const total = await cards.count()
    // Each card has its time, and a shirt per place.
    await expect(cards.locator('[data-kickoff]')).toHaveCount(total)
    await expect(cards.locator('[data-shirts]')).toHaveCount(total)
    // One plain answer about each organiser, from the games they really hosted (ADR 0057).
    await expect(cards.locator('[data-trust]')).toHaveCount(total)
    for (const card of await cards.all()) {
      const text = (await card.textContent())!
      expect(text).toContain(vi(`Sports.${sport}`))
      for (const name of ['Lan Organiser', 'Minh Organiser', 'Hoa Newcomer'])
        if (text.includes(name))
          trust.set(name, (await card.locator('[data-trust]').textContent())!.trim())
      // The district label from core, not the whole address.
      expect(text).not.toContain('Hoang Minh Giam')
    }
    // No settled level: no card claims a fit.
    await expect(main.locator('[data-fits]')).toHaveCount(0)
    await noHorizontalScroll(page)
  })
  expect(Object.fromEntries(trust)).toEqual({
    'Lan Organiser': vi('Match.card.host.neverCancelled'),
    'Minh Organiser': `75% ${vi('Match.card.host.onTime')}`,
    'Hoa Newcomer': vi('Match.card.host.new'),
  })

  await openSport(page, 'football')
  await expectNoLines(page)
  await expectSoft(page)
  await expectListTouchTargets(page)
  await expectPlainCards(page)
  await expectCardContentFits(page)
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)

  // The map's sport chips filter the pins and the list, and keep the view.
  await closeList(page)
  const filters = page.getByRole('navigation', { name: vi('GamesMap.sports.label') })
  await filters.getByRole('link', { name: viRe('Sports.football') }).click()
  await expect(page).toHaveURL(/sport=football/)
  await expect(page).toHaveURL(/box=/)
  await expect(filters.getByRole('link', { name: viRe('Sports.football') })).toHaveAttribute(
    'aria-current',
    'page',
  )
  // One sport left in the list; its games are still open one by one, or behind its band.
  if ((await cards.count()) === 0) await expect(main.locator('.deck-band')).toHaveCount(1)
  for (const text of await cards.allTextContents()) expect(text).toContain(vi('Sports.football'))
})

test('a captain sees matches between teams on the map, on their own switch, and confirms before taking one', async ({
  page,
}) => {
  await signIn(page, 'e2e_admin', '/vi/games')
  await openList(page)
  await page
    .getByRole('navigation', { name: vi('Games.filters.who') })
    .getByRole('link', { name: vi('Games.filters.forTeam') })
    .click()
  await expect(page).toHaveURL(/for=team/)
  await openSport(page, 'football')
  const main = page.locator('main')
  const cards = listedCards(page)
  // The open team matches in the map's view (the club's home area).
  await expect(cards.first()).toBeVisible()
  // The team's level is provisional, so no card claims a fit.
  await expect(main.locator('[data-fits]')).toHaveCount(0)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSoft(page)
  await expectPlainCards(page)
  await expectCardContentFits(page)
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)
  // Taking a match always asks first; this run backs out.
  await page
    .locator('main :is(.carousel, .join-dock)')
    .getByRole('button', { name: viRe('Match.cta.accept', { team: 'FC Ben Nghe' }) })
    .first()
    .click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('FC Ben Nghe')
  await dialog.getByRole('button', { name: vi('Match.confirm.no') }).click()
  await expect(dialog).toHaveCount(0)
})

test('the match-card gallery shows every card and state', async ({ page }) => {
  // Two panels of cards: axe, the pixel contrast check and the layout checks take a while.
  test.setTimeout(120_000)
  await page.goto('/vi/gallery/match-cards')
  await expect(h1(page, viRe('Gallery.title'))).toBeVisible()
  const main = page.locator('main')
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSoft(page)
  await expectTouchTargets(page)
  await expectPlainCards(page)
  await expectCardContentFits(page)
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)

  // Closing soon says how long is left, with a dot that stands still on request.
  const soon = main.locator('.game-card [data-closing] [data-dot]').first()
  await expect(soon).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await soon.evaluate((e) => getComputedStyle(e).animationName)).toBe('none')
  // A fit is said in words, for the player or for their team.
  await expect(main.locator('[data-fits]').first()).toHaveText(vi('Match.card.level.fits'))
  // Every card has one size and its own sport's court and ball.
  const sizes = await main
    .locator('.game-card')
    .evaluateAll((els) => [...new Set(els.map((e) => e.getBoundingClientRect().height))])
  expect(sizes).toEqual([516])
  const pictures = await main
    .locator('.game-card img')
    .evaluateAll((els) => els.map((e) => e.getAttribute('src')!))
  for (const sport of [
    'football',
    'futsal',
    'volleyball',
    'basketball',
    'badminton',
    'pickleball',
    'tennis',
    'table-tennis',
  ])
    for (const part of ['ball', 'plate'])
      expect(pictures.some((src) => src.startsWith(`/sport/${sport}-${part}-`))).toBe(true)
  await expectClearOfPlayer(page)
  // The hero that waits for an answer: its answer, the count, three buttons.
  const hero = main.locator('[data-focal]').first()
  await expect(hero.locator('[data-answer=pending]')).toContainText(vi('Home.next.pending'))
  await expect(hero.locator('[data-going]')).toHaveText(
    vi('Home.hero.goingOf', { count: 6, size: 7 }),
  )
  await expect(hero.getByRole('button', { name: vi('Home.next.confirm') })).toBeVisible()
  await expect(hero.getByRole('link', { name: vi('Home.next.directions') })).toHaveAttribute(
    'href',
    /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=[\d.]+,[\d.]+$/,
  )
})

test('the calendar shows the club month with the viewer own games, and moves by month', async ({
  page,
}) => {
  // A fixed month: the seeded training of 9 January 2027.
  await signIn(page, 'e2e_admin', '/vi/calendar?m=2027-01')
  await expect(h1(page, viRe('Calendar.title'))).toBeVisible()
  const training = page.getByRole('link', { name: /Fitness training/ })
  await expect(training).toHaveAttribute('href', /\/vi\/events\/[0-9a-f-]{36}$/)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
  expect(await cardTextContrast(page, '.month-item')).toEqual([])
  await page.getByRole('link', { name: vi('Calendar.previousMonth') }).click()
  await expect(page).toHaveURL(/m=2026-12$/)
  await expect(page.getByRole('link', { name: /Fitness training/ })).toHaveCount(0)
})
