import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { msg, msgRe } from './messages'

// The player-first shell (ADR 0051). Copy comes from the messages files; names from the seed.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const viRe = (key: string, values?: Record<string, string | number>) => msgRe('vi', key, values)

async function signIn(page: Page, as: string, next: string) {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
}

const h1 = (page: Page, name: RegExp) => page.getByRole('heading', { level: 1, name })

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
  await expect(main.getByText('Thao Dien sports park')).toBeVisible()
  // The card shows the confirmed match from the seed, never an invented number.
  const card = main.getByRole('article', { name: vi('Home.myCard') })
  await expect(card).toContainText(vi('Profile.card.matches'))
  await expect(card).toContainText('100%')
  // Unpaid monthly dues of the seeded club, and both teams.
  await expect(main).toContainText('December 2026 fund')
  await expect(main.getByRole('article', { name: 'FC Ben Nghe' })).toBeVisible()
  await expect(main.getByRole('article', { name: 'Saigon Smash' })).toBeVisible()
  await noHorizontalScroll(page)
  await expectNoSeriousA11yViolations(page)
})

test('a player without a team uses Home, Games and Profile; team pages send them to My teams', async ({
  page,
}) => {
  await signIn(page, 'e2e_player', '/vi/home')
  await expect(h1(page, viRe('Home.title', { name: 'Mai Free Agent' }))).toBeVisible()
  await expect(page.locator('main')).toContainText(vi('Home.teamsEmpty'))
  await expect(page.locator('main')).toContainText('FC Thao Dien')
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
  // My games: countdown and RSVP pills on the agenda rows.
  await expect(page.locator('main')).toContainText(vi('Games.countdown.days', { count: 5 }))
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

test('open games are fixture cards: countdown, trust, level fit, price; filters count', async ({
  page,
}) => {
  await signIn(page, 'e2e_admin', '/vi/games')
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  const cards = page.locator('main').getByRole('article')
  await expect(cards).toHaveCount(3)

  // Soonest first, from the seed: 7-a-side in 3 days with a deposit.
  const first = cards.first()
  await expect(first).toContainText(vi('Games.countdown.days', { count: 3 }))
  await expect(first).toContainText(vi('Games.pitchTypes.seven_a_side'))
  await expect(first).toContainText('FC Thao Dien')
  await expect(first).toContainText(vi('Games.card.challenger'))
  await expect(first).toContainText(vi('Games.fits'))
  // Partial states: the free-text venue has no badge and no venue link.
  await expect(first.getByRole('link')).toHaveCount(0)

  // The post at the crawled venue carries its trust status and opens the venue.
  const linked = cards.filter({ hasText: 'Pitch Forty-Two' })
  await expect(linked).toContainText(vi('Venues.status.multi_source'))
  await expect(linked).toContainText(vi('Games.card.noDeposit'))

  // No fee, any level.
  const open = cards.filter({ hasText: 'Riverside field' })
  await expect(open).toContainText(vi('Games.noFee'))
  await expect(open).toContainText(vi('Games.card.anyLevel'))
  await noHorizontalScroll(page)
  await expectNoSeriousA11yViolations(page)

  // Segmented filter with counts from the same page of results.
  const filters = page.getByRole('navigation', { name: vi('Games.filters.label') })
  await filters
    .getByRole('link', {
      name: `${vi('Games.pitchTypes.five_a_side')} (${vi('Games.filterCount', { count: 1 })})`,
    })
    .click()
  await expect(page).toHaveURL(/pitchType=five_a_side/)
  await expect(cards).toHaveCount(1)
  await expect(
    filters.getByRole('link', { name: new RegExp(vi('Games.pitchTypes.five_a_side')) }),
  ).toHaveAttribute('aria-current', 'page')

  await cards
    .first()
    .getByRole('link', { name: new RegExp(vi('Games.card.viewVenue')) })
    .click()
  await expect(h1(page, viRe('Venues.title'))).toBeVisible()
  await expect(page.locator('main')).toContainText('Pitch Forty-Two')
})
