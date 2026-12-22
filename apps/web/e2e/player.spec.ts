import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { msg, msgRe } from './messages'
import { expectNightTextContrast } from './night-contrast'
import { expectNoLines } from './calm'

// The player-first shell (ADR 0051). Copy comes from the messages files; names from the seed.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const viRe = (key: string, values?: Record<string, string | number>) => msgRe('vi', key, values)

async function signIn(page: Page, as: string, next: string) {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
}

const h1 = (page: Page, name: RegExp) => page.getByRole('heading', { level: 1, name })

/** Match cards are compact: about 264 px from sm up, 216 px on a phone (two per screen). */
async function expectCompactCards(page: Page) {
  const max = (page.viewportSize()?.width ?? 1440) < 640 ? 220 : 270
  const heights = await page
    .locator('main article.fl-card:not([data-focal])')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
  expect(heights.length).toBeGreaterThan(0)
  for (const h of heights) expect(h).toBeLessThanOrEqual(max)
}

/**
 * Nothing inside a card spills past its edges: the card has a fixed height and clips, so a stage
 * that does not fit would lose its bottom row silently. Decorative layers and the popover are
 * positioned and do not count.
 */
async function expectCardContentFits(page: Page, scope = page.locator('main')) {
  const spill = await scope.locator('article.fl-card').evaluateAll((cards) =>
    cards.map((card) => {
      const box = card.getBoundingClientRect()
      let worst = 0
      for (const el of card.querySelectorAll('*')) {
        if (el.closest('.fl-layer, [popover]') || getComputedStyle(el).position === 'absolute')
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

/**
 * Card v3: the top row is the sport and at most one status, straight (nothing on it tilts); no
 * "+N", and no money at all (no price, no deposit, no per-team or per-person caption).
 */
async function expectDeclutteredCards(page: Page) {
  const cards = page.locator('main article.fl-card')
  const counts = await cards.evaluateAll((els) =>
    els.map((e) => ({
      statuses: e.querySelectorAll('[data-card-status]').length,
      more: e.querySelectorAll('button[popovertarget]').length,
      tilted: [...e.querySelectorAll('[data-card-status], [data-card-status] *')].filter(
        (x) => getComputedStyle(x).transform !== 'none',
      ).length,
      money: e.querySelectorAll('.fl-stub, .fl-metal-text').length,
    })),
  )
  expect(counts.length).toBeGreaterThan(0)
  for (const c of counts)
    expect(c).toEqual({ statuses: expect.any(Number), more: 0, tilted: 0, money: 0 })
  for (const c of counts) expect(c.statuses).toBeLessThanOrEqual(1)
  // No amount in any form: full ("150.000 ₫") or compact ("150K", "1,8tr").
  const unit = (key: string) => vi(key, { amount: '9' }).replace('9', '')
  const units = [unit('Money.thousands'), unit('Money.millions')].join('|')
  const money = new RegExp(`₫|\\d(${units})(?![\\p{L}])`, 'u')
  for (const text of await cards.allTextContents()) {
    expect(text).not.toMatch(money)
    expect(text).not.toContain(vi('Match.badges.depositPaid'))
  }
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

test('signing in lands on Home: next game, open games, card, to-dos and teams', async ({
  page,
}) => {
  // The sign-in route's default target is Home.
  await page.goto('/api/test-auth?as=e2e_admin')
  await expect(page).toHaveURL(/\/vi\/home$/)
  // The greeting uses the first name only.
  await expect(h1(page, viRe('Home.title', { name: 'Tran' }))).toBeVisible()
  const main = page.locator('main')
  // One focal point: the next agreed match, the seeded rival, as the one large night card.
  const next = main.getByRole('region', { name: vi('Home.nextMatch') })
  await expect(next.locator('article.fl-card')).toHaveCount(1)
  await expect(next).toContainText('FC Thao Dien')
  await expect(next).toContainText(vi('Games.matchStatus.confirmed'))
  // The 14 days below leave it out: only the match FC Thao Dien called off is there, muted.
  const upcoming = main.getByRole('region', { name: vi('Home.nextUp') })
  await expect(upcoming).toContainText(vi('Games.matchStatus.cancelled_by_host'))
  await expect(upcoming).not.toContainText(vi('Games.matchStatus.confirmed'))
  // Open games as compact cards in a rail (at most three); the full card stays on /games.
  const rail = main.getByRole('list', { name: vi('Home.openGames') })
  const compact = rail.locator('article[data-compact]')
  expect(await compact.count()).toBeGreaterThan(0)
  expect(await compact.count()).toBeLessThanOrEqual(3)
  // Home lists the soonest open games: a futsal game in Hanoi a few hours away.
  await expect(rail.getByText('Cau Giay indoor hall').first()).toBeVisible()
  await expect(
    main.getByRole('region', { name: vi('Home.openGames') }).getByRole('link', {
      name: vi('Home.seeOnMap'),
    }),
  ).toHaveAttribute('href', /\/games$/)
  // The card shows the confirmed match from the seed, never an invented number.
  const card = main.getByRole('article', { name: vi('Home.myCard') })
  await expect(card).toContainText(vi('Profile.card.matches'))
  await expect(card).toContainText('100%')
  // Unpaid monthly dues of the seeded club, and both teams.
  await expect(main).toContainText('December 2026 fund')
  const teams = main.getByRole('region', { name: vi('Home.myTeams') })
  // The active team is a link; another team is a button that switches to it first.
  await expect(teams.getByRole('link', { name: /FC Ben Nghe/ })).toContainText(
    vi('Home.activeTeam'),
  )
  await expect(teams.getByRole('button', { name: /Saigon Smash/ })).toBeVisible()
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectCompactCards(page)
  await expectDeclutteredCards(page)
  // With deposits hidden, a match waiting for its deposit reads as accepted.
  await expect(main).not.toContainText(vi('Games.matchStatus.pending_deposit'))
  await expectNoSeriousA11yViolations(page)
  // Home's card column is narrower than Games': the night text still clears AA there.
  await expectNightTextContrast(page)
})

test('a player without a team uses Home, Games and Profile; team pages send them to My teams', async ({
  page,
}) => {
  await signIn(page, 'e2e_player', '/vi/home')
  await expect(h1(page, viRe('Home.title', { name: 'Mai' }))).toBeVisible()
  await expect(page.locator('main')).toContainText(vi('Home.teamsEmpty'))
  // Open games still show without a team (the soonest is a futsal game in Hanoi).
  await expect(page.locator('main')).toContainText('Cau Giay Futsal')
  await expectNoSeriousA11yViolations(page)

  await page.goto('/vi/games')
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  await page.goto('/vi/profile')
  await expect(h1(page, viRe('Profile.cardTitle'))).toBeVisible()

  await page.goto('/vi/funds')
  await expect(page).toHaveURL(/\/teams$/)
  await expect(h1(page, viRe('Teams.title'))).toBeVisible()
  await expect(page.locator('main')).toContainText(vi('Teams.emptyTitle'))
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
  await expectNoSeriousA11yViolations(page)
  await tabs.getByRole('link', { name: vi('Shell.tabs.gamesOpen') }).click()
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  await expectNoSeriousA11yViolations(page)
})

test('My teams opens another team and makes it the active club', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/teams')
  await expect(h1(page, viRe('Teams.title'))).toBeVisible()
  await expectNoLines(page)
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
  await expectNoSeriousA11yViolations(page)
})

test('open games are match cards: any sport, clock, trust, level meter; sport filter counts', async ({
  page,
}) => {
  await signIn(page, 'e2e_admin', '/vi/games')
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  const main = page.locator('main')
  const cards = main.getByRole('article')
  // Every open team match the seed posted in the next 14 days, eight sports, both cities.
  await expect(cards).toHaveCount(25)

  // Soonest first: a futsal game a few hours away, waiting for an opponent.
  const first = cards.first()
  await expect(first).toContainText('Cau Giay Futsal')
  await expect(first).toContainText(vi('Games.pitchTypes.futsal'))
  await expect(first).toContainText(vi('Match.challenger'))
  // A futsal game on a futsal pitch says it once.
  await expect(first).not.toContainText(`${vi('Sports.futsal')} · ${vi('Games.pitchTypes.futsal')}`)
  // The day is in the clock's caption (no relative-day chip): five hours away is today or,
  // late in the evening, tomorrow.
  await expect(first.locator('.fl-led')).toContainText(
    new RegExp(`${vi('Match.ledDay.today')}|${vi('Match.ledDay.tomorrow')}`),
  )

  // A free-text venue has no trust mark and no venue link; amenities stay off the card.
  const freeText = cards.filter({ hasText: 'Thao Dien sports park' })
  await expect(freeText.getByRole('link')).toHaveCount(0)
  // Its only labelled image is the level meter.
  await expect(freeText.first().getByRole('img')).toHaveCount(1)
  await expect(freeText).not.toContainText(vi('Match.badges.amenities.bibs'))

  // The crawled venue carries its trust status as one labelled mark after its name.
  const linked = cards.filter({ hasText: 'FC Thao Dien' }).filter({ hasText: 'Pitch Forty-Two' })
  await expect(linked.getByRole('img', { name: vi('Match.venueTrust.multiSource') })).toBeVisible()
  await expect(linked).not.toContainText(vi('Venues.status.multi_source'))

  // Any level: the meter's five bars lit, "1–5", one spoken label.
  const open = cards.filter({ hasText: 'Riverside field' })
  await expect(
    open.getByRole('img', { name: vi('Match.levelRange', { min: 1, max: 5 }) }),
  ).toBeVisible()
  await expect(open).toContainText(vi('Match.levelShort', { min: 1, max: 5 }))

  // The viewer's team has one rated match: its level is provisional, so no card claims a fit.
  await expect(main).not.toContainText(vi('Match.fitsYou'))
  await expect(main.locator('[data-fits]')).toHaveCount(0)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectCompactCards(page)
  await expectCardContentFits(page)
  await expectDeclutteredCards(page)
  await expectNoSeriousA11yViolations(page)
  await expectNightTextContrast(page)

  // Sport filter with counts from the same page of results.
  const filters = page.getByRole('navigation', { name: vi('Games.filters.sport') })
  await filters
    .getByRole('link', {
      name: `${vi('Sports.volleyball')} (${vi('Games.filterCount', { count: 2 })})`,
    })
    .click()
  await expect(page).toHaveURL(/sport=volleyball/)
  await expect(cards).toHaveCount(2)
  await expect(
    filters.getByRole('link', { name: new RegExp(vi('Sports.volleyball')) }),
  ).toHaveAttribute('aria-current', 'page')
  // The fee split and the gender mix are detail: they stay on the game's page.
  const hostPays = cards
    .filter({ hasText: 'District 3 sports hall' })
    .filter({ has: page.getByRole('img', { name: vi('Match.levelRange', { min: 1, max: 2 }) }) })
  await expect(hostPays).toHaveCount(1)
  await expect(hostPays).not.toContainText(vi('Match.badges.split.host_pays'))
  await expect(hostPays).not.toContainText(vi('Match.badges.gender.women'))

  await filters.getByRole('link', { name: new RegExp(vi('Sports.football')) }).click()
  await expect(page).toHaveURL(/sport=football/)
  await cards
    .filter({ hasText: 'Pitch Forty-Two' })
    .first()
    .getByRole('link', { name: new RegExp(vi('Match.viewVenue')) })
    .click()
  await expect(h1(page, viRe('Venues.title'))).toBeVisible()
  await expect(page.locator('main')).toContainText('Pitch Forty-Two')
})

test('the match-card gallery shows every variant and the badge set', async ({ page }) => {
  // Two panels of cards: axe, the pixel contrast check and the layout checks take a while.
  test.setTimeout(120_000)
  await page.goto('/vi/gallery/match-cards')
  await expect(h1(page, viRe('Gallery.title'))).toBeVisible()
  for (const section of ['scoreboard', 'sides', 'ticket', 'lineup', 'badges', 'courts'])
    await expect(
      page.getByRole('heading', { name: vi(`Gallery.sections.${section}`) }).first(),
    ).toBeVisible()
  await noHorizontalScroll(page)
  await expectCompactCards(page)
  await expectCardContentFits(page)
  // In a narrow column (a game page's side column), the card sizes itself by its own width:
  // compact even on a desktop, and a long title takes two lines instead of being cut.
  const narrow = page.locator('[data-gallery="narrow"]').first()
  const narrowHeights = await narrow
    .locator('article.fl-card')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
  expect(narrowHeights).toHaveLength(3)
  for (const h of narrowHeights) expect(h).toBeLessThanOrEqual(220)
  const titles = await narrow.locator('.fl-title').evaluateAll((els) =>
    els.map((e) => ({
      cut: e.scrollHeight > e.clientHeight + 1,
      lines: Math.round(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)),
    })),
  )
  expect(titles).toHaveLength(2)
  for (const x of titles) expect(x.lines).toBe(2)
  // In the 26rem column on a desktop both titles fit whole; on a phone (narrower still, beside
  // the stub) a long one may end in an ellipsis after its two lines.
  if (!test.info().project.name.includes('390')) for (const x of titles) expect(x.cut).toBe(false)
  // At exactly 28rem (the first wide width) the head to head is tightest: nothing spills.
  const edge = page.locator('[data-gallery="edge"]').first()
  if (!test.info().project.name.includes('390')) {
    const widths = await edge
      .locator('article.fl-card')
      .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)))
    expect(widths).toEqual([448, 448])
  }
  await expectCardContentFits(page, edge)
  await expectNoSeriousA11yViolations(page)
  // The night surface is the same in both panels: every card's text clears AA on it.
  await expectNightTextContrast(page)

  await expectDeclutteredCards(page)

  // One status, by priority: a game that closes within two hours says how long is left, with a
  // pulsing dot, before its missing players.
  const pickle = page
    .getByRole('article')
    .filter({ hasText: vi('Match.titles.open_session', { host: 'Thao Dien Pickle' }) })
    .first()
  await expect(pickle.locator('[data-card-status]')).toHaveText(
    new RegExp(vi('Match.badges.closingIn', { time: 'X' }).replace('X', '.+')),
  )
  await expect(pickle.locator('[data-card-status] .fl-dot')).toHaveCount(1)
  // Fit is not a badge: the meter turns lime and says so, also to screen readers.
  const fits = page.locator('main article.fl-card [data-fits]').first()
  await expect(fits).toContainText(vi('Match.fitsYou'))
  await expect(fits).toHaveAttribute('aria-label', new RegExp(`${vi('Match.fitsYou')}$`))
  await expect(
    page.locator('main [data-card-status]', { hasText: vi('Match.fitsYou') }),
  ).toHaveCount(0)
  // Head to head: each crest is centred over its name.
  const offsets = await page
    .locator('main article.fl-card:not([data-focal]) .fl-shield')
    .evaluateAll((els) =>
      els.map((e) => {
        const crest = e.getBoundingClientRect()
        const name = e.nextElementSibling?.getBoundingClientRect()
        return name ? Math.abs(crest.left + crest.width / 2 - (name.left + name.width / 2)) : 0
      }),
    )
  expect(offsets.length).toBeGreaterThan(0)
  for (const o of offsets) expect(o).toBeLessThanOrEqual(1)
  // A verified venue is a labelled mark after its name, not a badge.
  await expect(
    page
      .locator('main article.fl-card:not([data-focal])')
      .getByRole('img', { name: vi('Match.venueTrust.verified') })
      .first(),
  ).toBeVisible()
})
