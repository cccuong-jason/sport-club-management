import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { msg, msgRe } from './messages'
import { expectNightTextContrast } from './night-contrast'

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
    .locator('main article.fl-card')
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
  await expect(h1(page, viRe('Home.title', { name: 'Tran Manager' }))).toBeVisible()
  const main = page.locator('main')
  // Upcoming confirmed game against the seeded rival, and its open games.
  await expect(main).toContainText(vi('Games.versus', { opponent: 'FC Thao Dien' }))
  // Home lists the soonest open games: a futsal game in Hanoi a few hours away.
  await expect(main.getByText('Cau Giay indoor hall').first()).toBeVisible()
  // The card shows the confirmed match from the seed, never an invented number.
  const card = main.getByRole('article', { name: vi('Home.myCard') })
  await expect(card).toContainText(vi('Profile.card.matches'))
  await expect(card).toContainText('100%')
  // Unpaid monthly dues of the seeded club, and both teams.
  await expect(main).toContainText('December 2026 fund')
  await expect(main.getByRole('article', { name: 'FC Ben Nghe' })).toBeVisible()
  await expect(main.getByRole('article', { name: 'Saigon Smash' })).toBeVisible()
  await noHorizontalScroll(page)
  await expectCompactCards(page)
  await expectNoSeriousA11yViolations(page)
  // Home's card column is narrower than Games': the night text still clears AA there.
  await expectNightTextContrast(page)
})

test('a player without a team uses Home, Games and Profile; team pages send them to My teams', async ({
  page,
}) => {
  await signIn(page, 'e2e_player', '/vi/home')
  await expect(h1(page, viRe('Home.title', { name: 'Mai Free Agent' }))).toBeVisible()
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
  await expect(page.locator('main')).toContainText(vi('Games.countdown.days', { count: 5 }))
  await expect(page.locator('main')).toContainText(vi('Games.matchStatus.cancelled_by_host'))
  await expectNoSeriousA11yViolations(page)
  await tabs.getByRole('link', { name: vi('Shell.tabs.gamesOpen') }).click()
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  await expectNoSeriousA11yViolations(page)
})

test('My teams opens another team and makes it the active club', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/teams')
  await expect(h1(page, viRe('Teams.title'))).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('button', { name: vi('Teams.open', { team: 'Saigon Smash' }) }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('banner')).toContainText('Saigon Smash')
})

test('venues near a point show their trust status', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/venues?lat=21.03&lng=105.85')
  await expect(h1(page, viRe('Venues.title'))).toBeVisible()
  await expect(page.locator('main')).toContainText('Pitch Forty-Two')
  await expect(page.locator('main')).toContainText(vi('Venues.status.multi_source'))
  await expectNoSeriousA11yViolations(page)
})

test('open games are match cards: any sport, countdown, trust, price; sport filter counts', async ({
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

  // A free-text venue has no trust badge and no venue link.
  const freeText = cards.filter({ hasText: 'Thao Dien sports park' })
  await expect(freeText.getByRole('link')).toHaveCount(0)
  await expect(freeText).toContainText(vi('Match.badges.amenities.bibs'))

  // The crawled venue carries its trust status.
  const linked = cards.filter({ hasText: 'FC Thao Dien' }).filter({ hasText: 'Pitch Forty-Two' })
  await expect(linked).toContainText(vi('Venues.status.multi_source'))
  await expect(linked).toContainText(vi('Match.noDeposit'))

  // No fee, any level.
  const open = cards.filter({ hasText: 'Riverside field' })
  await expect(open).toContainText(vi('Match.price.none'))
  await expect(open).toContainText(vi('Match.anyLevel'))

  // The viewer's team has one rated match: its level is provisional, so no card claims a fit.
  await expect(main).not.toContainText(vi('Match.badges.fits'))
  await noHorizontalScroll(page)
  await expectCompactCards(page)
  await expectCardContentFits(page)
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
  // The host pays the pitch: nothing for the visitors to pay.
  const hostPays = cards.filter({ hasText: vi('Match.badges.split.host_pays') })
  await expect(hostPays).toContainText(vi('Match.price.none'))
  await expect(hostPays).toContainText(vi('Match.badges.gender.women'))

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
  const narrow = page
    .getByRole('heading', { name: vi('Gallery.sections.narrow'), exact: true })
    .first()
    .locator('xpath=..')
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
  // The ticket's title fits whole; the line-up's longer one ends in an ellipsis on a phone.
  expect(titles[0]?.cut).toBe(false)
  if (!test.info().project.name.includes('390')) expect(titles[1]?.cut).toBe(false)
  await expectNoSeriousA11yViolations(page)
  // The night surface is the same in both panels: every card's text clears AA on it.
  await expectNightTextContrast(page)

  // Badges past the first few fold into "+N": a native popover with all of them.
  const more = page.locator('main article.fl-card button[popovertarget]:visible').first()
  const popover = page.locator(`[id="${await more.getAttribute('popovertarget')}"]`)
  await expect(popover).toBeHidden()
  await more.click()
  await expect(popover).toBeVisible()
  await expect(popover).toContainText(vi('Match.allBadges'))
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()
})
