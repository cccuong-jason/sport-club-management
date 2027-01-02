import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { stubMapTiles } from './map-tiles'
import { msg, msgRe } from './messages'
import { expectCardTextContrast, cardTextContrast } from './card-contrast'
import { expectNoLines, expectSoft, expectTouchTargets, expectClearOfPlayer } from './calm'
import { chooseGame, closeList, eachSport, listedCards, openSport } from './map-list'
import { TRAINING_IN_DAYS, vnDay } from './seed-times'
import { openDayWith, openPageOf } from './schedule'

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
  const spill = await scope
    .locator('.game-card, .court-card, .open-game, .game-item')
    .evaluateAll((cards) =>
      cards.map((card) => {
        const box = card.getBoundingClientRect()
        let worst = 0
        for (const el of card.querySelectorAll('*')) {
          if (
            el.closest('.sr-only, dialog, .game-card-art, .photo-art, [data-shirts]') ||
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

/** The large game and the list beside it end together on a wide screen, as do the next game and what waits. */
async function expectFullColumns(page: Page) {
  if ((page.viewportSize()?.width ?? 0) < 1200) return
  const uneven = await page
    .locator(
      'main :is(.suggested:not([data-alone]), .home-top:is([data-waits="1"], [data-waits="2"]))',
    )
    .evaluateAll((all) =>
      all.map((el) => {
        const ends = [...el.children].map((c) => c.getBoundingClientRect().bottom)
        return Math.max(...ends) - Math.min(...ends)
      }),
    )
  expect(uneven.length).toBeGreaterThan(0)
  for (const gap of uneven) expect(gap).toBeLessThan(1)
}

/** One action or state at the bottom, no other button, and no money in any form. */
async function expectPlainCards(page: Page) {
  const cards = page.locator('main :is(.game-card, .court-card)')
  const counts = await cards.evaluateAll((els) =>
    els.map((e) => [e.querySelectorAll('.game-action').length, e.querySelectorAll('.btn').length]),
  )
  expect(counts.length).toBeGreaterThan(0)
  for (const [actions, buttons] of counts) {
    expect(actions).toBe(1)
    expect(buttons).toBe(0)
  }
  await expectNoMoney(cards)
}

/** A price is said before joining and on the game's page, never on a card. */
async function expectNoMoney(cards: Locator) {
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

test("signing in lands on the player's own page: next match, what waits, week, games", async ({
  page,
}) => {
  // The sign-in route's default target is Home.
  await page.goto('/api/test-auth?as=e2e_admin')
  await expect(page).toHaveURL(/\/vi\/home$/)
  await expect(h1(page, /Tan Dinh United/)).toBeVisible()
  const main = page.locator('main')
  // One focal point: the next agreed match, with what the admin still has to do for it.
  const next = main.getByRole('region', { name: vi('Home.nextMatch') })
  await expect(main.locator('[data-focal]')).toHaveCount(1)
  await expect(next).toContainText('Tan Dinh United')
  await expect(next.locator('[data-answer=pending]')).toContainText(vi('Home.next.pending'))
  await expect(next.locator('[data-organiser-note]')).toContainText('Wear white')
  await expect(next.locator('[data-going]')).toHaveText(vi('Home.hero.going', { count: 6 }))
  await expect(
    next.getByRole('img', { name: vi('Home.hero.goingOf', { count: 6, size: 7 }) }),
  ).toBeVisible()

  // One calendar page says when: the day and its date, the hour, how long it still is.
  await expect(next.locator('[data-page] > *')).toHaveCount(3)
  await expect(next.locator('[data-page] .next-day > *')).toHaveCount(2)
  await expectClearOfPlayer(page)
  // The answer is the one main action of its section.
  await expect(next.locator('.btn-primary')).toHaveCount(1)
  await expect(next.locator('.btn-primary')).toHaveText(vi('Home.next.confirm'))
  // What waits for the admin, one action each: another match, a training, requests to their game.
  const needs = main.getByRole('region', { name: vi('Home.needs.title') })
  await expect(needs.locator('[data-need=match]')).toContainText('FC Thao Dien')
  await expect(
    needs.locator('[data-need=match]').getByRole('button', { name: viRe('Home.needs.going') }),
  ).toBeVisible()
  await expect(needs.locator('[data-need=event]')).toContainText('Fitness training')
  await expect(needs.locator('[data-need=requests]').getByRole('link')).toHaveAttribute(
    'href',
    /\/games\/[\w-]+$/,
  )
  // The hero's own match is answered in the hero only.
  await expect(needs).not.toContainText('Tan Dinh United')
  // The yellow is said too, on every row, and each row has its ball.
  const rows = needs.getByRole('listitem')
  await expect(rows.getByText(viRe('GameParts.waiting'))).toHaveCount(await rows.count())
  await expect(rows.locator('.sport-ball')).toHaveCount(await rows.count())

  // Seven days of three parts with the admin's own things; a free part leads to that day's games.
  const week = main.getByRole('region', { name: vi('Home.week.title') })
  await expect(week.locator('[data-week] > li')).toHaveCount(7)
  await expect(week.locator('.game-cell')).toHaveCount(21)
  await expect(week.getByText(viRe('Match.status.cancelled')).first()).toBeAttached()
  await expect(week.getByText(viRe('Home.week.unanswered')).first()).toBeAttached()
  await expect(week.locator('.game-cell .sport-ball').first()).toBeVisible()
  const last = week.locator('[data-week] > li').last()
  await expect(last.getByRole('link', { name: viRe('Home.week.evening') })).toHaveAttribute(
    'href',
    new RegExp(`/games\\?day=${await last.getAttribute('data-day')}$`),
  )

  // One large game and three rows, each with a place for the player; the rest is in Games.
  const suggested = main.getByRole('region', { name: vi('Home.suggested.title') })
  await expect(suggested.locator('[data-match-card]')).toHaveCount(1)
  await expect(suggested.locator('[data-match-row]')).toHaveCount(3)
  await expect(suggested.getByRole('button', { name: vi('Match.cta.waitlist') })).toHaveCount(0)
  await expect(suggested.locator('.panel > .home-link')).toHaveAttribute('href', /\/games$/)
  await expectFullColumns(page)
  // Finding games is the Games page: no map here. Funds have their own page.
  await expect(main.locator('.maplibregl-map')).toHaveCount(0)
  await expect(main).not.toContainText('December 2026 fund')
  await expect(main.getByRole('article', { name: vi('PlayerCard.title') })).toHaveCount(0)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSoft(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
  expect(await cardTextContrast(page, '.next-game, .feature')).toEqual([])
})

test('nothing coming up: one way to find a game, and a played match leads to rating a teammate', async ({
  page,
}, info) => {
  // Lost 1-2 yesterday, nothing planned.
  await signIn(page, `e2e_rater_${info.project.name}`, '/vi/home')
  const main = page.locator('main')
  await expect(main.locator('[data-hello]').getByRole('link')).toHaveAttribute('href', /\/games$/)
  await expect(main.locator('[data-focal]')).toHaveCount(0)
  await expect(main.locator('[data-week] .sport-ball')).toHaveCount(0)
  await expectFullColumns(page)
  for (const width of [320, 360, 390, 768, 1024, 1200, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await noHorizontalScroll(page)
  }
  await expectNoLines(page)
  await expectNoSeriousA11yViolations(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousA11yViolations(page)

  await main.locator('[data-need=rate]').getByRole('link').click()
  await expect(page).toHaveURL(/\/games\/strengths\/match\//)
  await expectNoSeriousA11yViolations(page)
  await expectTouchTargets(page)
  const first = await page.getByRole('heading', { level: 1 }).textContent()
  await expect(page.locator('main')).toContainText(vi('Lead.strengths.lead', { name: first ?? '' }))
  const skill = page.getByRole('button', { name: vi('Card.skill.passing'), exact: true })
  await skill.click()
  await expect(skill).toHaveAttribute('aria-pressed', 'true')
  await page.locator('.dock .btn-primary').click()
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(first!)
  // Everybody else can be skipped, and what was chosen is still there afterwards.
  const skip = page.getByRole('button', { name: vi('Card.strengths.skip') })
  while (await skip.isVisible()) await skip.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(vi('Card.strengths.sent'))
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(first!)
  await expect(skill).toHaveAttribute('aria-pressed', 'true')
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
  await expect(card.locator('[data-going]')).toHaveText(vi('Home.hero.youAnd', { count: 6 }))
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
  await expect(card.locator('[data-going]')).toHaveText(vi('Home.hero.going', { count: 6 }))
  // Saved, not only shown. The answer is back to pending, as the seed left it.
  await expect(card.getByRole('button', { name: vi('Home.next.confirm') })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await page.reload()
  await expect(card.locator('[data-going]')).toHaveText(vi('Home.hero.going', { count: 6 }))
  await expect(card.locator('[data-answer=pending]')).toContainText(vi('Home.next.pending'))
})

test('Home with large text: nothing scrolls sideways and no button or hour is cut', async ({
  page,
}) => {
  // As the browser's own text size setting: 24px instead of 16.
  const browser = await page.context().newCDPSession(page)
  await browser.send('Page.setFontSizes', { fontSizes: { standard: 24, fixed: 20 } })
  await signIn(page, 'e2e_admin', '/vi/home')
  await expect(page.locator('main [data-focal]')).toBeVisible()
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(
    '24px',
  )
  await noHorizontalScroll(page)
  const cut = await page
    .locator('main :is(.btn, .game-action-words, .next-hour, .game-cell strong, .game-item-left)')
    .evaluateAll((all) =>
      all
        .filter(
          (e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline',
        )
        .map((e) => e.textContent),
    )
  expect(cut).toEqual([])
})

test('Home on a phone: the time left is one line, and nothing empty stands above the bar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 })
  const strip = async (css: string) => {
    const last = page.locator(css).last()
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    const bar = (await page.locator('.bottom-nav').boundingBox())!
    const bottom = await last.evaluate((e) => {
      const words = document.createRange()
      words.selectNodeContents(e)
      return words.getBoundingClientRect().bottom
    })
    return bar.y - bottom
  }
  await signIn(page, 'e2e_player', '/vi/home')
  const until = page.locator('main .next-until')
  await expect(until).toBeVisible()
  // Every wording, with a count of two figures, in the narrowest sheet as well.
  const wordings = (['vi', 'en'] as const).flatMap((locale) => [
    msg(locale, 'Home.until.tomorrow'),
    ...(['days', 'hours', 'minutes'] as const).map((key) =>
      msg(locale, `Home.until.${key}`, { count: 35 }),
    ),
  ])
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 640 })
    const broken = await until.evaluate((e, all) => {
      const own = e.textContent
      const wrong = [own!, ...all].filter((text) => {
        e.textContent = text
        const words = document.createRange()
        words.selectNodeContents(e)
        const lines =
          words.getBoundingClientRect().height / parseFloat(getComputedStyle(e).fontSize)
        return lines >= 2
      })
      e.textContent = own
      return wrong
    }, wordings)
    expect(broken, `${width}px`).toEqual([])
  }
  await page.setViewportSize({ width: 360, height: 640 })
  // The page's own 24px, and the leading of one line.
  expect(await strip('main .home-foot a')).toBeLessThanOrEqual(30)
})

test("the next game's player moves, and stands still under reduced motion", async ({ page }) => {
  const shirt = page.locator('main .next-figure [data-p=shirt]')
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
  await expect(page.locator('main .next-figure [data-player]')).toHaveAttribute('data-wear', '0')
})

test('an address that leads nowhere is a 404 in the same language, with a way home', async ({
  page,
}) => {
  const response = await page.goto('/vi/no-such-page/at-all')
  expect(response!.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(vi('States.empty.lost'))
  await expect(page.locator('main .state img')).toBeVisible()
  await expect(page.getByRole('link', { name: vi('States.empty.home') })).toHaveAttribute(
    'href',
    '/vi',
  )
  await expectNoSeriousA11yViolations(page)
})

test('someone new: no parts without data, their sport to pick, games', async ({ page }, info) => {
  // Untouched by the tests before this one: another new player has joined games by now.
  await signIn(page, `e2e_card_${info.project.name}`, '/vi/home')
  const main = page.locator('main')
  await expect(main.locator('[data-none]')).toBeVisible()
  await expect(main.locator('[data-need]')).toHaveCount(0)
  const suggested = main.locator('[data-suggested]')
  const sport = suggested.getByRole('button', { name: vi('Sports.badminton'), exact: true })
  await sport.click()
  await expect(sport).toHaveAttribute('aria-pressed', 'true')
  await expect(suggested.locator('[data-match-card]').first()).toContainText(
    vi('Sports.badminton'),
    { ignoreCase: true },
  )
  // The account keeps it (ADR 0064): the question is gone, on every device.
  await expect(async () => {
    await page.reload()
    await expect(main.locator('[data-none]')).toBeVisible()
    await expect(sport).toHaveCount(0, { timeout: 500 })
  }).toPass()
  await expect(suggested.locator('[data-match-card]').first()).toContainText(
    vi('Sports.badminton'),
    { ignoreCase: true },
  )
  await expectFullColumns(page)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSoft(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
})

test.describe('the first visit asks for the location in our own words (ADR 0062)', () => {
  test.use({ storageState: { cookies: [], origins: [] } })
  const sheet = (page: Page) => page.getByRole('dialog', { name: vi('Location.title') })

  test('allowed: distances on Home, and the position is sent nowhere', async ({
    page,
    context,
  }) => {
    await context.setGeolocation({ latitude: 10.77123, longitude: 106.69877 })
    // As in a browser that has not asked yet: it grants on the press.
    await page.addInitScript(() => {
      navigator.permissions.query = async () => ({ state: 'prompt' }) as PermissionStatus
    })
    await context.grantPermissions(['geolocation'])
    const sent: string[] = []
    page.on('request', (r) => sent.push(`${r.url()} ${r.postData() ?? ''}`))
    await signIn(page, 'e2e_player', '/vi/home')
    await expect(sheet(page)).toBeVisible()
    await expect(page.locator('main [data-distance]')).toHaveCount(0)
    await expectNoSeriousA11yViolations(page)
    await sheet(page)
      .getByRole('button', { name: vi('Location.allow') })
      .click()
    await expect(page.locator('main [data-match-card] [data-distance]').first()).toBeAttached()
    await expect(sheet(page)).toHaveCount(0)
    await expect(page.locator('[data-location-line]')).toHaveCount(0)
    expect(sent.filter((r) => /10\.77|106\.69|106\.7(?!\d)/.test(r))).toEqual([])
  })

  test('later, by Escape: not asked again; the quiet way leads to an area by hand', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      navigator.permissions.query = async () => ({ state: 'prompt' }) as PermissionStatus
    })
    await signIn(page, 'e2e_player', '/vi/games')
    await expect(sheet(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await page.goto('/vi/home')
    const line = page.locator('main [data-location-line]')
    await line.getByRole('button').click()
    await expect(sheet(page)).toBeVisible()
    await sheet(page)
      .getByRole('button', { name: vi('Location.byHand') })
      .click()
    const areas = page.getByRole('dialog', { name: vi('Location.area.title') })
    await expect(areas.getByLabel(vi('Location.area.city'))).toBeFocused()
    await expectNoSeriousA11yViolations(page)
    await areas.getByRole('button', { name: vi('Location.area.use') }).click()
    const city = vi('SeoPages.provinces.ho-chi-minh-city')
    await expect(line).toContainText(vi('Location.from', { area: city }))
    await expect(page.locator('main [data-match-card] [data-distance]').first()).toContainText(city)
    await expectSoft(page)
  })
})

test('a player without a team: games to join, no team matches; team pages send them to Teams', async ({
  page,
}) => {
  await signIn(page, 'e2e_player', '/vi/home')
  await expect(page.locator('main [data-focal]')).toBeVisible()
  await expectFullColumns(page)
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)

  // Match posts between teams are not in a player's feed, even when the address asks for them.
  await page.goto('/vi/games?for=team')
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Cau Giay Futsal')
  await expect(page.getByRole('navigation', { name: vi('Games.filters.who') })).toHaveCount(0)
  await page.goto('/vi/profile')
  await expect(page.getByRole('heading', { name: vi('States.empty.card') })).toBeVisible()
  await expectSoft(page)

  await page.goto('/vi/funds')
  await expect(page).toHaveURL(/\/teams$/)
  await expect(h1(page, viRe('Teams.title'))).toBeVisible()
  await expect(page.locator('main')).toContainText(vi('States.empty.teams'))
})

test('a player joins a game; the price is said before, not on the card', async ({ page }, info) => {
  await signIn(page, `e2e_join_${info.project.name}`, '/vi/games?sport=football')
  await openSport(page, 'football')
  // By its name: "the first card" is another one once the map has settled.
  const card = listedCards(page).filter({ hasText: 'Tao Dan pitch 3' })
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
  await expect(page.locator('main .game-opened [data-joined="confirmed"]')).toContainText(
    vi('Match.status.joined'),
  )
  await page.goto('/vi/home')
  // In the week, not the hero: another test opens an earlier game for the same player.
  await expect(page.locator('main [data-week]')).toContainText('Tao Dan pitch 3')
})

test('a player creates a player card from the consent screen', async ({ page }, info) => {
  await signIn(page, `e2e_card_${info.project.name}`, '/vi/profile')
  // What they agree to is on the next step, before anything is made.
  await page.getByRole('link', { name: vi('States.empty.createCard') }).click()
  await expect(page.locator('main')).toContainText(vi('PlayerCard.consent.legalBasis'))
  await page.getByLabel(vi('Profile.create.displayName')).fill('Kim New Card')
  await page.getByRole('button', { name: vi('Profile.create.accept') }).click()
  await expect(page.getByText(vi('Actions.playerCardCreated'))).toBeVisible()
  await expect(page.locator('.pcard')).toContainText('Kim New Card')
  // Their sport is badminton (see "someone new"): no matches, and nothing of football's.
  await expect(page.locator('.card-stage[data-sport="badminton"]')).toBeVisible()
  await expect(page.locator('main')).toContainText(vi('Lead.card.noMatches'))
  await expect(page.locator('.pcard-front .card-num')).toHaveText('?')
  await expect(page.locator('main')).not.toContainText(vi('Lead.card.levelNone'))
})

test('profile shows the player and every number about them', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/profile')
  await expect(page.locator('.pcard')).toContainText('Tran Manager')
  await expect(page.locator('main .told')).toContainText(['100%'])
  // Three opponents chose passing: the card has a number, and a screen reader hears it once.
  await expect(page.locator('.pcard-front .card-num')).toHaveText(/^[5-9]\d$/)
  await expect(page.locator('.pcard > .sr-only')).toContainText(vi('Card.skill.passing'))
  await expect(page.locator('.pcard-turn')).toHaveAttribute('aria-hidden', 'true')
  await expect(page.locator('main')).toContainText(vi('Lead.card.private'))
  await expect(page.locator('main')).toContainText(vi('Lead.card.level'))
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
  await expect(page.locator('main .btn-primary')).toHaveCount(1)
  await expectNoLines(page)
  await noHorizontalScroll(page)
  await expectTouchTargets(page)
  expect(await cardTextContrast(page, '.stage')).toEqual([])
  expect(await cardTextContrast(page, '.topbar')).toEqual([])
  await expectNoSeriousA11yViolations(page)
})

test('an admin edits a member on their page, in a dialog; Escape closes it', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/team')
  await page.getByRole('link', { name: /Bui Hai/ }).click()
  await expect(h1(page, /Bui Hai/)).toBeVisible()
  await expect(page.getByRole('button', { name: vi('Team.card.grantAdmin') })).toBeVisible()
  await expectNoLines(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('button', { name: new RegExp(`^${vi('Team.card.edit')}.*Bui Hai$`) }).click()
  const dialog = page.getByRole('dialog', { name: vi('Team.card.editTitle') })
  await expect(dialog.getByLabel(vi('Team.card.name'))).toHaveValue('Bui Hai')
  await expectNoSeriousA11yViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('the five places navigate: a bar at the lower edge on phones, the header beside it', async ({
  page,
}) => {
  await signIn(page, 'e2e_admin', '/vi/home')
  // One of the two is drawn; the other is out of reach for everybody.
  const places = page.getByRole('navigation', { name: vi('Shell.sectionsLabel') })
  await expect(places.getByRole('link')).toHaveText(
    ['games', 'schedule', 'map', 'teams', 'card'].map((id) => vi(`Shell.sections.${id}`)),
  )
  await expect(places.locator('[aria-current]')).toHaveCount(0)
  await places.getByRole('link', { name: vi('Shell.sections.schedule') }).click()
  await expect(page).toHaveURL(/\/games\/mine$/)
  await expect(h1(page, viRe('Games.mineTitle'))).toBeVisible()
  await expect(places.locator('[aria-current]')).toHaveText(vi('Shell.sections.schedule'))
  // The schedule counts what still needs an answer; the month is the page, so it is near the top.
  const waiting = page.locator('main .number-press')
  await expect(waiting).toContainText(vi('Games.schedule.tiles.waiting'))
  const month = await page.locator('.schedule-month').boundingBox()
  expect(month!.y).toBeLessThan(page.viewportSize()!.height * 0.35)
  await waiting.click()
  await expect(
    page.locator('.schedule-day').getByRole('button', { name: viRe('Games.answer.yes') }),
  ).toBeVisible()
  await expect(page.locator('main .btn-primary')).toHaveCount(1)
  await expectNoLines(page)
  await noHorizontalScroll(page)
  await expectTouchTargets(page)
  expect(await cardTextContrast(page, '.schedule .panel')).toEqual([])
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)
  // The match FC Thao Dien called off stands on its own day.
  await openDayWith(page, 'Ky Hoa pitch', vi('Games.schedule.state.cancelled'))
  await places.getByRole('link', { name: vi('Shell.sections.games') }).click()
  await expect(h1(page, viRe('Games.title'))).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  // What was in the menus is one step further: a team's other pages, on the team's own page.
  await places.getByRole('link', { name: vi('Shell.sections.teams') }).click()
  await page.getByRole('link', { name: vi('Teams.open', { team: 'FC Ben Nghe' }) }).click()
  await expect(page).toHaveURL(/\/team$/)
  const others = page.getByRole('navigation', { name: vi('Shell.morePages') })
  await expect(others.getByRole('link')).toHaveCount(7)
  await others.getByRole('link', { name: vi('Shell.tabs.teamsFunds') }).click()
  await expect(page).toHaveURL(/\/funds$/)
  await expect(places.locator('[aria-current]')).toHaveText(vi('Shell.sections.teams'))
  // The others only lead back to it.
  await expect(others).toHaveCount(0)
  await page.getByRole('link', { name: vi('Lead.team.back') }).click()
  await expect(page).toHaveURL(/\/team$/)
})

test('My teams opens another team and makes it the active club', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/teams')
  await expect(h1(page, viRe('Teams.title'))).toBeVisible()
  await expectNoLines(page)
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('button', { name: vi('Teams.open', { team: 'Saigon Smash' }) }).click()
  await expect(page).toHaveURL(/\/team$/)
  // Without the top bar on a phone's team page, the menu is one page further.
  await page.goto('/vi/dashboard')
  // The top bar has no team block: the avatar menu switches teams and shows the active one.
  await page.getByRole('button', { name: vi('Shell.accountMenu') }).click()
  await expect(page.getByRole('menuitemradio', { name: 'Saigon Smash' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
})

test.describe('venues near the player (ADR 0062)', () => {
  const here = { latitude: 21.03417, longitude: 105.84683 }
  const locate = (page: Page) => page.getByRole('button', { name: vi('Venues.useLocation') })
  const rows = (page: Page) => page.locator('main [data-venue]')

  test('found around the position, which leaves the browser in no form', async ({
    page,
    context,
  }) => {
    await context.setGeolocation(here)
    // As in a browser that has not asked yet: nothing is measured before the press.
    await page.addInitScript(() => {
      navigator.permissions.query = async () => ({ state: 'prompt' }) as PermissionStatus
    })
    await context.grantPermissions(['geolocation'])
    const sent: string[] = []
    context.on('request', (r) =>
      sent.push(
        decodeURIComponent(r.url()),
        JSON.stringify(r.headers()),
        r.postDataBuffer()?.toString('utf8') ?? '',
      ),
    )
    await signIn(page, 'e2e_admin', '/vi/venues')
    await expect(h1(page, viRe('Venues.title'))).toBeVisible()
    await expect(page.locator('main')).toContainText(vi('Venues.needLocationTitle'))
    await expect(rows(page)).toHaveCount(0)

    await locate(page).click()
    const row = rows(page).filter({ hasText: 'Pitch Forty-Two' })
    await expect(row).toContainText(vi('Venues.status.multi_source'))
    await expect(row).toContainText('0,5 km')
    await expect(page).toHaveURL(/\/vi\/venues$/)
    await expectNoLines(page)
    await expectSoft(page)
    await expectNoSeriousA11yViolations(page)

    // By name: only the name goes in the address, and it still works after a reload.
    await page.getByLabel(vi('Venues.query')).fill('no such venue')
    await page.getByRole('button', { name: vi('Venues.search'), exact: true }).click()
    await expect(page.locator('main')).toContainText(vi('States.empty.venues'))
    await expect(page).toHaveURL(/\/vi\/venues\?q=no\+such\+venue$/)
    await page.getByLabel(vi('Venues.query')).fill('forty')
    await page.keyboard.press('Enter')
    await expect(row).toBeVisible()
    await page.reload()
    await locate(page).click()
    await expect(row).toBeVisible()

    // The search did ask the server, with the box of a cell; neither the exact nor the rounded
    // position, nor any other number that close to it, was in a request.
    expect(sent.some((r) => r.includes('"minLat":20.974'))).toBe(true)
    const near = (n: number) =>
      Math.abs(n - here.latitude) < 0.004 || Math.abs(n - here.longitude) < 0.004
    const numbers = sent.flatMap((r) => (r.match(/\d+\.\d+/g) ?? []).map(Number))
    expect(numbers.filter(near)).toEqual([])
    expect(sent.filter((r) => /21[.,]034|105[.,]847|21[.,]0341|105[.,]8468/.test(r))).toEqual([])
    const kept = await page.evaluate(() =>
      JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state, document.cookie]),
    )
    expect(kept).not.toMatch(/21\.034|105\.84[67]/)
  })

  test('a position in an old link is dropped, the name stays', async ({ page }) => {
    await signIn(page, 'e2e_admin', '/vi/venues?lat=21.03417&lng=105.84683&q=forty')
    await expect(page).toHaveURL(/\/vi\/venues\?q=forty$/)
    await expect(page.getByLabel(vi('Venues.query'))).toHaveValue('forty')
    await expect(page.locator('main')).toContainText(vi('Venues.needLocationTitle'))
    await expect(rows(page)).toHaveCount(0)
  })

  test('refused: said once, and an area picked by hand stands in', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = (_ok, no) =>
        no?.({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError)
    })
    await signIn(page, 'e2e_admin', '/vi/venues')
    await locate(page).click()
    await expect(page.locator('main').getByRole('alert')).toHaveText(vi('Venues.locationDenied'))
    await expect(rows(page)).toHaveCount(0)
    await page.evaluate(() =>
      localStorage.setItem(
        'scm-area',
        JSON.stringify({ name: 'Ba Dinh', lat: 21.03, lng: 105.85 }),
      ),
    )
    await page.reload()
    await expect(rows(page).filter({ hasText: 'Pitch Forty-Two' })).toBeVisible()
    await expect(page.locator('[data-location-line]')).toContainText('Ba Dinh')
    await expectNoSeriousA11yViolations(page)
  })
})

/** Every button, link and field a finger can hit in the map's list is at least 44px high. */
async function expectListTouchTargets(page: Page) {
  const small = await page
    .getByRole('region', { name: vi('GamesMap.listLabel') })
    .evaluate((list) =>
      [...list.querySelectorAll<HTMLElement>('a[href], button, select')]
        .filter((el) => {
          // A row's button is as large as its row.
          const r = (
            el.classList.contains('game-press') ? el.closest('.game-item')! : el
          ).getBoundingClientRect()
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
  const said: string[] = []
  await eachSport(page, async (sport) => {
    const total = await cards.count()
    expect(total).toBeGreaterThan(0)
    // The first is open, with its places as shirts and its levels by name; the others are rows.
    await expect(cards.locator('.open-game')).toHaveCount(1)
    await expect(cards.locator('[data-game]')).toHaveCount(total - 1)
    const levels = cards.locator('.open-game-note')
    if ((await levels.count()) > 0) said.push((await levels.textContent())!)
    // No settled level here, so none claims a fit.
    await expect(main.getByText(vi('Match.card.levelFits'))).toHaveCount(0)
    for (const card of await cards.all()) {
      const text = (await card.textContent())!
      if (!(await card.getAttribute('data-card')))
        expect(text.toLowerCase()).toContain(vi(`Sports.${sport}`).toLowerCase())
      expect(text).toMatch(/\d{2}:\d{2}/)
      // The organiser is on the game's own page.
      expect(text).not.toMatch(/Organiser|Newcomer/)
      said.push(text)
      // The district label from core, not the whole address.
      expect(text).not.toContain('Hoang Minh Giam')
    }
    await noHorizontalScroll(page)
  })
  // Levels are words, never "x of 5" (ADR 0079).
  expect(said.join()).toContain(vi('Match.levels.2'))
  expect(said.join()).not.toMatch(/\d\s*\/\s*5/)

  await openSport(page, 'football')
  await expectNoLines(page)
  await expectSoft(page)
  await expectListTouchTargets(page)
  await expectCardContentFits(page)
  await expectNoMoney(page.locator('main .game-list'))
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)

  // The dock's sports filter the pins and the list, and keep the view.
  await closeList(page)
  const filters = page.getByRole('navigation', { name: vi('GamesMap.sports.label') })
  await filters.getByRole('link', { name: viRe('Sports.football') }).click()
  await expect(page).toHaveURL(/sport=football/)
  await expect(page).toHaveURL(/box=/)
  await expect(filters.getByRole('link', { name: viRe('Sports.football') })).toHaveAttribute(
    'aria-current',
    'page',
  )
  for (const text of await main.locator('.game-item').allTextContents())
    expect(text.toLowerCase()).toContain(vi('Sports.football').toLowerCase())
})

test('a captain sees matches between teams on the map, on their own switch, and confirms before taking one', async ({
  page,
}) => {
  await signIn(page, 'e2e_admin', '/vi/games')
  await page.getByRole('button', { name: viRe('GamesMap.filters.open') }).click()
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
  await expect(main.getByText(vi('Match.card.levelFits'))).toHaveCount(0)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectSoft(page)
  await expectCardContentFits(page)
  await expectNoMoney(page.locator('main .game-list'))
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)
  // Taking a match always asks first; this run backs out.
  const action = await chooseGame(page, cards.first())
  await action
    .getByRole('button', { name: viRe('Match.cta.accept', { team: 'FC Ben Nghe' }) })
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

  // Closing soon says how long is left, under the action.
  await expect(main.locator('.game-action [data-closing]').first()).toBeVisible()
  // The level is a mark with a word, and its whole sentence for screen readers.
  for (const kind of ['fits', 'stronger', 'easier', 'any', 'range'])
    await expect(main.locator(`[data-level=${kind}]`).first()).toBeAttached()
  await expect(main.locator('[data-level=fits] .sr-only').first()).not.toBeEmpty()
  // Every card has one size and its own sport's court and ball.
  const sizes = await main
    .locator('.game-card')
    .evaluateAll((els) => [...new Set(els.map((e) => e.getBoundingClientRect().height))])
  expect(sizes).toEqual([468])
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
  await expect(hero.locator('[data-going]')).toHaveText(vi('Home.hero.going', { count: 6 }))
  await expect(hero.getByRole('button', { name: vi('Home.next.confirm') })).toBeVisible()
  await expect(hero.getByRole('link', { name: vi('Home.next.directions') })).toHaveAttribute(
    'href',
    /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=[\d.]+,[\d.]+$/,
  )
})

test('the calendar shows the club month with the viewer own games, and moves by month', async ({
  page,
}) => {
  // The month of the seeded training.
  const day = vnDay(Date.now(), TRAINING_IN_DAYS)
  const before = new Date(Date.parse(`${day.slice(0, 7)}-01`) - 1).toISOString().slice(0, 7)
  await signIn(page, 'e2e_admin', `/vi/calendar?d=${day}`)
  await expect(h1(page, viRe('Calendar.title'))).toBeVisible()
  const training = page.getByRole('link', { name: /Fitness training/ })
  await expect(training).toHaveAttribute('href', /\/vi\/events\/[0-9a-f-]{36}$/)
  await noHorizontalScroll(page)
  await expectNoLines(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
  expect(await cardTextContrast(page, '.month-sheet, .game-row')).toEqual([])
  await page.getByRole('link', { name: vi('Calendar.previous') }).click()
  await expect(page).toHaveURL(new RegExp(`m=${before}$`))
  await expect(page.getByRole('link', { name: /Fitness training/ })).toHaveCount(0)
  // The way back is to the team's page, where the team's other pages are listed.
  await expect(page.getByRole('navigation', { name: vi('Shell.morePages') })).toHaveCount(0)
  await page.getByRole('link', { name: vi('Lead.team.back') }).click()
  await expect(page).toHaveURL(/\/team$/)
})

/** A seeded game's page, by its venue. */
async function openGame(page: Page, venue: string) {
  await openPageOf(page, venue)
  await expect(page).toHaveURL(/\/games\/[0-9a-f-]{36}/)
  return page.locator('main .stage')
}

test('nobody drawn stands on a game, and one called off has no colour left (ADR 0065, 0078)', async ({
  page,
}) => {
  await signIn(page, 'e2e_player', '/vi/games/mine')
  for (const venue of ['Phu Tho pitch 7', 'Ky Dong tennis courts']) {
    const stage = await openGame(page, venue)
    await expect(page.locator('main :is([data-player], .who)')).toHaveCount(0)
    if (venue === 'Phu Tho pitch 7') await expect(stage.locator('.date-block')).toBeVisible()
  }
  await expect(page.locator('main .stage[data-off]')).toHaveCount(1)
  // Called off: the low stage has no day, so the panel under the picture says which one it was.
  await expect(page.locator('main .state[data-state="rain"]')).toBeVisible()
  await expect(page.locator('main .panel').first()).toContainText(/\d{1,2}:\d{2}.*\d{1,2}\/\d{1,2}/)
  await expect(page.locator('main')).toContainText(vi('States.empty.cancelled'))
  await expect(page.locator('main .btn-primary')).toHaveCount(0)
  await expect(page.locator('main .state-btn')).toHaveText(vi('States.empty.another'))
})

test('three of the team do three things with one ball at most, clear of the words and the dock', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page, 'e2e_admin', '/vi/team')
  const stage = page.locator('.stage')
  await expect(stage.locator('.who')).toHaveCount(3)
  expect(await stage.locator('.stage-figures svg > [data-l]:not(.who)').count()).toBeLessThan(2)
  for (const width of info.project.name === 'mobile-390' ? [390, 320] : [1440, 1024]) {
    await page.setViewportSize({ width, height: 844 })
    const bad = await stage.evaluate((el) => {
      const box = (e: Element) => e.getBoundingClientRect()
      const h = box(el)
      const others = [...document.querySelectorAll('.stage-title, .stage-line, .dock, .panel')]
      return [...el.querySelectorAll('.stage-figures [data-l]')].flatMap((e) => {
        const r = box(e)
        const out = r.left < h.left + 3 || r.right > h.right - 3 || r.bottom > h.bottom - 3
        const over = others.filter((o) => {
          const b = box(o)
          return (
            r.left < b.right && b.left < r.right && r.top < b.bottom - 4 && b.top + 4 < r.bottom
          )
        })
        return [...(out ? ['out of the stage'] : []), ...over.map((o) => o.className)]
      })
    })
    expect(bad, `${width}`).toEqual([])
  }
})

test('the same person is never drawn twice on a screen', async ({ page }) => {
  test.slow()
  const twice = () =>
    page.locator('svg.art .who').evaluateAll((all) => {
      const seen = all
        .filter((e) => e.getBoundingClientRect().width > 0)
        .map((e) => e.getAttribute('class'))
      return seen.filter((c, i) => seen.indexOf(c) !== i)
    })
  await page.goto('/vi')
  // The landing's people are pictures: one per sport, each another one.
  const players = page.locator('.lp-panel img[src*="/player-"]')
  await expect(players).toHaveCount(8)
  const pictures = await players.evaluateAll((all) => all.map((e) => e.getAttribute('src')))
  expect(new Set(pictures).size).toBe(pictures.length)
  expect(await twice()).toEqual([])
  for (const [as, path] of [
    ['e2e_admin', '/vi/team'],
    ['e2e_player', '/vi/onboarding'],
    ['e2e_player', '/vi/venues'],
    ['e2e_player', '/vi/profile/figure'],
  ] as const) {
    await signIn(page, as, path)
    await expect(page.locator('main svg.art .who').first()).toBeVisible()
    expect(await twice(), path).toEqual([])
  }
  // Without a team, one picture of one person and nobody drawn beside it.
  await signIn(page, 'e2e_player', '/vi/teams')
  await expect(page.locator('main .state img')).toHaveCount(1)
  await expect(page.locator('main svg.art .who')).toHaveCount(0)
})

test('a player picks their figure with the name, sees it on their own pages, takes it back', async ({
  page,
  browser,
}, info) => {
  test.slow()
  const user = `e2e_new_figure_${info.project.name}`
  const label = (key: string, values?: Record<string, string | number>) =>
    vi(`Profile.figure.${key}`, values)
  const figure = (number: number, kit: string, thing: string) =>
    page.getByRole('radio', { name: label('label', { number, kit, thing }), exact: true })
  await page.addInitScript(() => localStorage.setItem('scm-location-asked', '1'))
  await signIn(page, user, '/vi/welcome?sport=football&area=quan-1&level=2')
  // Nothing is chosen for them.
  const neutral = page.getByRole('radio', { name: label('neutral') })
  await expect(neutral).toBeChecked()
  await figure(5, 'cream', 'none').check({ force: true })
  await expect(page.locator('.welcome-figure .kit-cream')).toBeVisible()
  await noHorizontalScroll(page)
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('button', { name: vi('Welcome.name.finish') }).click()
  await expect(page).toHaveURL(/\/vi\/welcome\/games$/)
  await expect(page.locator('.welcome-own .kit-cream')).toBeVisible()
  await page.goto('/vi/home')
  await expect(page.locator('[data-hello] .kit-cream')).toBeVisible()

  // Another account, another device: nothing of it, wherever this player may show up.
  const other = await browser.newContext()
  const elsewhere = await other.newPage()
  await stubMapTiles(elsewhere)
  await signIn(elsewhere, 'e2e_admin', '/vi/profile/figure')
  await expect(elsewhere.getByRole('radio', { name: label('neutral') })).toBeChecked()
  await other.close()

  // Any time, also back to the neutral one; a reload keeps it.
  await page.goto('/vi/profile/figure')
  await expect(figure(5, 'cream', 'none')).toBeChecked()
  await expectNoSeriousA11yViolations(page)
  await noHorizontalScroll(page)
  await neutral.check({ force: true })
  await expect(page.getByText(vi('Actions.figureSaved'))).toBeVisible()
  await page.reload()
  await expect(neutral).toBeChecked()
  await page.goto('/vi/home')
  await expect(page.locator('[data-hello] [data-player]')).toHaveAttribute('data-wear', '1')
})
