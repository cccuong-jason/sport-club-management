import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { msg, msgRe } from './messages'
import { expectCardTextContrast } from './card-contrast'
import { expectNoLines, expectSharp, expectTouchTargets } from './calm'

// The player-first shell (ADR 0051). Copy comes from the messages files; names from the seed.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const viRe = (key: string, values?: Record<string, string | number>) => msgRe('vi', key, values)

async function signIn(page: Page, as: string, next: string) {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
}

const h1 = (page: Page, name: RegExp) => page.getByRole('heading', { level: 1, name })

/** Nothing in a card spills past its edges: the cut corner clips, so it would be lost silently. */
async function expectCardContentFits(page: Page, scope = page.locator('main')) {
  // Text measured in the fallback font is a different size.
  await page.evaluate(() => document.fonts.ready)
  const spill = await scope.locator('.mc-card').evaluateAll((cards) =>
    cards.map((card) => {
      const box = card.getBoundingClientRect()
      let worst = 0
      for (const el of card.querySelectorAll('*')) {
        if (el.closest('.sr-only, dialog') || getComputedStyle(el).position === 'absolute') continue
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

/** Card v5: at most one status and one action, and no money in any form. */
async function expectPlainCards(page: Page) {
  const cards = page.locator('main .mc-card:not([data-focal])')
  const counts = await cards.evaluateAll((els) =>
    els.map((e) => [
      e.querySelectorAll('[data-card-status]').length,
      e.querySelectorAll('.btn').length,
    ]),
  )
  expect(counts.length).toBeGreaterThan(0)
  for (const [statuses, actions] of counts) {
    expect(statuses).toBeLessThanOrEqual(1)
    expect(actions).toBeLessThanOrEqual(1)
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
}, info) => {
  // The sign-in route's default target is Home.
  await page.goto('/api/test-auth?as=e2e_admin')
  await expect(page).toHaveURL(/\/vi\/home$/)
  // The greeting uses the first name only.
  await expect(h1(page, viRe('Home.title', { name: 'Tran' }))).toBeVisible()
  const main = page.locator('main')
  // One focal point: the soonest thing on the admin's schedule, a game they organise.
  const next = main.getByRole('region', { name: vi('Home.nextMatch') })
  await expect(next.locator('[data-focal]')).toHaveCount(1)
  await expect(next.locator('[data-focal]')).toContainText(vi('Home.week.organising'))
  // Core has no attendance yet: no to-do bar, no head count, no answer buttons.
  await expect(next.locator('[data-todo], [data-confirmed]')).toHaveCount(0)
  await expect(next.getByRole('button')).toHaveCount(0)

  // Seven days, today selected; the match FC Thao Dien called off is struck through.
  const week = main.getByRole('region', { name: vi('Home.week.title') })
  const phone = info.project.name === 'mobile-390'
  const days = week.locator(`[data-week="${phone ? 'strip' : 'list'}"] button`)
  await expect(days).toHaveCount(7)
  await expect(days.first()).toHaveAttribute('aria-pressed', 'true')
  await expect(week.getByText(vi('Match.status.cancelled')).first()).toBeAttached()
  // The agreed match with the same rival is on its own day.
  await expect(week.getByText(vi('Games.matchStatus.confirmed')).first()).toBeAttached()

  // Every day's list holds that day's games and no more than its count says.
  const joinable = main.getByRole('region', { name: viRe('Home.games.title', { day: '' }) })
  let seen = 0
  for (let i = 0; i < 7; i++) {
    await days.nth(i).click()
    await expect(days.nth(i)).toHaveAttribute('aria-pressed', 'true')
    seen += await joinable.locator('[data-match-card]').count()
  }
  // The admin sees the seed's public open games except those they run or asked to join.
  expect(seen).toBeGreaterThan(0)

  // A captain also gets the way to matches between teams.
  await expect(
    main.locator('[data-captain]').getByRole('link', { name: vi('Home.captain.link') }),
  ).toHaveAttribute('href', /\/games\?for=team$/)
  // The card, funds and teams have their own pages.
  await expect(main).not.toContainText('December 2026 fund')
  await expect(main.getByRole('article', { name: vi('PlayerCard.title') })).toHaveCount(0)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSharp(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)
})

test('Home filters the day by sport without a request', async ({ page }) => {
  await signIn(page, 'e2e_player', '/vi/home')
  const main = page.locator('main')
  const joinable = main.getByRole('region', { name: viRe('Home.games.title', { day: '' }) })
  const cards = joinable.locator('[data-match-card]')
  const days = main.locator('[data-week] button:visible')
  for (let i = 0; i < 7 && (await cards.count()) === 0; i++) await days.nth(i).click()
  const before = await cards.count()
  expect(before).toBeGreaterThan(0)
  await expectPlainCards(page)
  await expectCardContentFits(page)
  // No roof filter, and no level filter for a player without a settled level.
  await expect(joinable.getByRole('button', { name: vi('Home.games.fits') })).toHaveCount(0)
  // Each chip toggles; one that matches nothing says so instead of leaving a blank.
  const chips = joinable.getByRole('group', { name: vi('Home.games.filters') }).getByRole('button')
  for (let i = 0; i < (await chips.count()); i++) {
    await chips.nth(i).click()
    await expect(chips.nth(i)).toHaveAttribute('aria-pressed', 'true')
    if ((await cards.count()) === 0) await expect(joinable).toContainText(vi('Home.games.noMatch'))
    await chips.nth(i).click()
    await expect(cards).toHaveCount(before)
  }
})

test('a player without a team: games to join, no team matches; team pages send them to Teams', async ({
  page,
}) => {
  await signIn(page, 'e2e_player', '/vi/home')
  await expect(h1(page, viRe('Home.title', { name: 'Mai' }))).toBeVisible()
  await expect(page.locator('main [data-captain]')).toHaveCount(0)
  await expectSharp(page)
  await expectNoSeriousA11yViolations(page)

  // Match posts between teams are not in a player's feed, even when the address asks for them.
  await page.goto('/vi/games?for=team')
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Cau Giay Futsal')
  await expect(page.getByRole('navigation', { name: vi('Games.filters.who') })).toHaveCount(0)
  await page.goto('/vi/profile')
  await expect(h1(page, viRe('Profile.cardTitle'))).toBeVisible()
  await expectSharp(page)

  await page.goto('/vi/funds')
  await expect(page).toHaveURL(/\/teams$/)
  await expect(h1(page, viRe('Teams.title'))).toBeVisible()
  await expect(page.locator('main')).toContainText(vi('Teams.emptyTitle'))
})

test('a player joins a game; the price is said before, not on the card', async ({ page }, info) => {
  await signIn(page, `e2e_join_${info.project.name}`, '/vi/games?sport=football')
  const card = page
    .locator('main [data-match-card]')
    .filter({ has: page.getByRole('button', { name: viRe('Match.cta.join') }) })
    .filter({ has: page.locator('[data-seat]') })
    .first()
  const label = await card.getAttribute('aria-label')
  await card.getByRole('button', { name: viRe('Match.cta.join') }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('₫')
  // "Not now" changes nothing; Escape closes a native dialog too.
  await dialog.getByRole('button', { name: vi('Match.confirm.no') }).click()
  await expect(dialog).toHaveCount(0)
  await card.getByRole('button', { name: viRe('Match.cta.join') }).click()
  await expectNoSeriousA11yViolations(page)
  await dialog.getByRole('button', { name: vi('Match.confirm.yes') }).click()
  await expect(page.getByText(vi('Actions.gamesJoined')).first()).toBeVisible()
  // It leaves the list of games to join and shows on the player's own schedule.
  await expect(page.getByRole('article', { name: label!, exact: true })).toHaveCount(0)
  await page.goto('/vi/home')
  await expect(page.locator('main [data-focal]')).toContainText(vi('Match.status.joined'))
})

test('a player creates a player card from the consent screen', async ({ page }, info) => {
  await signIn(page, `e2e_card_${info.project.name}`, '/vi/profile')
  await expect(page.locator('main')).toContainText(vi('PlayerCard.consent.legalBasis'))
  await page.getByLabel(vi('Profile.create.displayName')).fill('Kim New Card')
  await page.getByRole('checkbox', { name: vi('PlayerCard.positions.DEF') }).check()
  await page.getByRole('button', { name: vi('Profile.create.accept') }).click()
  await expect(page.getByText(vi('Actions.playerCardCreated'))).toBeVisible()
  await expect(h1(page, /Kim New Card/)).toBeVisible()
  await expect(page.getByRole('article', { name: vi('PlayerCard.title') })).toContainText(
    vi('Profile.card.unrated'),
  )
})

test('profile shows the card and every number beside it', async ({ page }) => {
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
  await expectSharp(page)
  await expectNoSeriousA11yViolations(page)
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
  await expect(h1(page, viRe('Games.mineTitle'))).toBeVisible()
  const tabs = page.getByRole('navigation', {
    name: vi('Shell.tabsLabel', { section: vi('Shell.sections.games') }),
  })
  await expect(tabs.getByRole('link', { name: vi('Shell.tabs.gamesMine') })).toHaveAttribute(
    'aria-current',
    'page',
  )
  // My games: countdown and RSVP pills on the agenda rows, and the match FC Thao Dien called off.
  // The seeded match is a few days ahead; the count depends on today.
  await expect(page.locator('main')).toContainText(
    new RegExp(vi('Games.countdown.days', { count: 7 }).replace('7', '\\d+')),
  )
  await expect(page.locator('main')).toContainText(vi('Games.matchStatus.cancelled_by_host'))
  await expectNoLines(page)
  await expectSharp(page)
  await expectNoSeriousA11yViolations(page)
  await tabs.getByRole('link', { name: vi('Shell.tabs.gamesOpen') }).click()
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  await expectNoSeriousA11yViolations(page)
})

test('My teams opens another team and makes it the active club', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/teams')
  await expect(h1(page, viRe('Teams.title'))).toBeVisible()
  await expectNoLines(page)
  await expectSharp(page)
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
  await expectSharp(page)
  await expectNoSeriousA11yViolations(page)
})

test('games to join are match cards: seats, clock, host, level; sport filter counts', async ({
  page,
}) => {
  await signIn(page, 'e2e_player', '/vi/games')
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  const main = page.locator('main')
  const cards = main.locator('[data-match-card]')
  const total = await cards.count()
  expect(total).toBeGreaterThan(0)
  // Each card has a kick-off block, places as words and a level for screen readers.
  await expect(cards.locator('[data-kickoff]')).toHaveCount(total)
  await expect(cards.first().getByRole('img', { name: /\d+\/\d+/ })).toBeVisible()
  // Core keeps no record of an organiser yet, so no card says how reliable they are.
  await expect(main).not.toContainText(vi('Match.trust.new'))
  await expect(main).not.toContainText(vi('Match.trust.neverCancelled'))
  // No settled level: no card claims a fit.
  await expect(main.locator('[data-fits]')).toHaveCount(0)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSharp(page)
  await expectTouchTargets(page)
  await expectPlainCards(page)
  await expectCardContentFits(page)
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)

  const filters = page.getByRole('navigation', { name: vi('Games.filters.sport') })
  await filters.getByRole('link', { name: new RegExp(`^${vi('Sports.football')}`) }).click()
  await expect(page).toHaveURL(/sport=football/)
  await expect(
    filters.getByRole('link', { name: new RegExp(`^${vi('Sports.football')}`) }),
  ).toHaveAttribute('aria-current', 'page')
  const football = await cards.count()
  expect(football).toBeLessThanOrEqual(total)
  await expect(
    filters.getByRole('link', {
      name: `${vi('Sports.football')} (${vi('Games.filterCount', { count: football })})`,
    }),
  ).toBeVisible()
})

test('a captain sees matches between teams on their own tab and confirms before taking one', async ({
  page,
}) => {
  await signIn(page, 'e2e_admin', '/vi/games')
  await page
    .getByRole('navigation', { name: vi('Games.filters.who') })
    .getByRole('link', { name: vi('Games.filters.forTeam') })
    .click()
  await expect(page).toHaveURL(/for=team/)
  const main = page.locator('main')
  const cards = main.locator('[data-match-card]')
  // Every open team match the seed posted in the next 14 days, eight sports, both cities.
  await expect(cards).toHaveCount(25)
  const first = cards.first()
  await expect(first).toContainText('Cau Giay Futsal')
  await expect(first).toContainText(vi('Match.yourTeam'))
  // A futsal game on a futsal pitch says it once.
  await expect(first).not.toContainText(`${vi('Sports.futsal')} · ${vi('Games.pitchTypes.futsal')}`)
  // The crawled venue carries its trust status as one labelled mark after its name.
  const linked = cards.filter({ hasText: 'FC Thao Dien' }).filter({ hasText: 'Pitch Forty-Two' })
  await expect(linked.getByRole('img', { name: vi('Match.venueTrust.multiSource') })).toBeVisible()
  // Any level: one spoken label. The team's level is provisional, so no card claims a fit.
  await expect(
    cards
      .filter({ hasText: 'Riverside field' })
      .getByRole('img', { name: vi('Match.levelRange', { min: 1, max: 5 }) }),
  ).toBeVisible()
  await expect(main.locator('[data-fits]')).toHaveCount(0)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSharp(page)
  await expectPlainCards(page)
  await expectCardContentFits(page)
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)
  // Taking a match always asks first; this run backs out.
  await cards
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
  await expectSharp(page)
  await expectTouchTargets(page)
  await expectPlainCards(page)
  await expectCardContentFits(page)
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)

  // Closing soon says how long is left, with a square dot that stands still on request.
  const soon = main.locator('[data-card-status] [data-dot]').first()
  await expect(soon).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await soon.evaluate((e) => getComputedStyle(e).animationName)).toBe('none')
  // A fit is said by the level meter, also to screen readers.
  await expect(main.locator('[data-fits][aria-label]').first()).toHaveAttribute(
    'aria-label',
    new RegExp(`(${vi('Match.fitsYou')}|${vi('Match.fitsTeam')})$`),
  )
  // Head to head: each crest is centred over its name.
  const offsets = await main.locator('.mc-card .crest').evaluateAll((els) =>
    els.map((e) => {
      const crest = e.getBoundingClientRect()
      const name = e.nextElementSibling?.getBoundingClientRect()
      return name ? Math.abs(crest.left + crest.width / 2 - (name.left + name.width / 2)) : 0
    }),
  )
  expect(offsets.length).toBeGreaterThan(0)
  for (const o of offsets) expect(o).toBeLessThanOrEqual(1)
  // The hero with attendance (gallery data until core has it): to-do bar, count, three buttons.
  const hero = main.locator('[data-focal]').first()
  await expect(hero.locator('[data-todo]')).toContainText(vi('Home.next.pending'))
  await expect(hero.locator('[data-confirmed]')).toContainText('6/7')
  await expect(hero.getByRole('button', { name: vi('Home.next.confirm') })).toBeVisible()
  await expect(hero.getByRole('link', { name: vi('Home.next.directions') })).toHaveAttribute(
    'href',
    /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=[\d.]+,[\d.]+$/,
  )
})
