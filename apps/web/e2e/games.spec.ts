import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { msg, msgRe } from './messages'
import { expectNoLines, expectTouchTargets } from './calm'
import { expectCardTextContrast, cardTextContrast } from './card-contrast'
import { chooseGame, eachSport, listedCards, openSport } from './map-list'
import { openDayWith, openPageOf } from './schedule'

// Games individual players join (ADR 0053). Games and people come from the e2e seed; copy from
// the messages files. Each project signs in as its own joiner, so the two run side by side.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const viRe = (key: string, values?: Record<string, string | number>) => msgRe('vi', key, values)

async function signIn(page: Page, as: string, next: string) {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
}

/** Opens a game from the open games by its venue: the page's plain links, in its HTML. */
async function openFromFeed(page: Page, venue: string) {
  const html = await (await page.request.get('/vi/games')).text()
  const plain = html.match(/<noscript>.*?<\/noscript>/s)?.[0] ?? ''
  const row = plain.split('<li').find((li) => li.includes(venue))
  const href = row?.match(/href="([^"]+)"/)?.[1]
  expect(href, `${venue} is in the open games`).toBeTruthy()
  await page.goto(href!)
  await expect(page.locator('main')).toContainText(venue)
}

/** Opens one of the viewer's own games from their schedule: they are not in the feed of games to join. */
async function openFromMine(page: Page, venue: string) {
  await openPageOf(page, venue)
  await expect(page).toHaveURL(/\/vi\/games\/[0-9a-f-]{36}$/)
}

const myPlace = (page: Page) => page.getByRole('region', { name: vi('GameDetail.myPlace') })
/** The game page's dock: the one main action (a bar on a phone, a side panel beside it). */
const dock = (page: Page, name = vi('GameDetail.dock')) => page.getByRole('complementary', { name })
/** The dock holds the only main action, and nothing of the page ends under it. */
async function expectOneMainAction(page: Page, name: RegExp, dockName?: string) {
  const bar = dock(page, dockName)
  await expect(page.locator('main .btn-primary')).toHaveCount(1)
  await expect(bar.getByRole('button', { name }).or(bar.getByRole('link', { name }))).toBeVisible()
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  const [last, edge] = await Promise.all([
    page.locator('.panels > :last-child').first().boundingBox(),
    bar.boundingBox(),
  ])
  const phone = page.viewportSize()!.width < 1024
  if (phone) expect(last!.y + last!.height).toBeLessThanOrEqual(edge!.y)
  else expect(last!.x + last!.width).toBeLessThanOrEqual(edge!.x)
}

test('the open games list shows games to join and offers to open one', async ({ page }) => {
  await signIn(page, 'e2e_player', '/vi/games')
  let text = ''
  await eachSport(page, async () => {
    text += (await listedCards(page).allTextContents()).join()
  })
  // Games of individual players only: match posts between clubs show to captains (card v4).
  // The number keeps to its name by a space that never breaks.
  expect(text).toMatch(/Tao Dan pitch\s3/)
  // Match posts, and locked, cancelled and unlisted games, are not listed.
  for (const venue of [
    'District 3 sports hall',
    'Cau Giay indoor hall',
    'Ky Hoa volleyball court',
    'Ky Dong tennis courts',
    'Phu Lam beach volleyball',
  ])
    expect(text).not.toContain(venue)
  // In the list's line on a phone, in the top bar on a desktop.
  await expect(
    page.getByRole('link', { name: vi('GamesMap.create') }).filter({ visible: true }),
  ).toHaveAttribute('href', '/vi/games/new')
  await expectNoSeriousA11yViolations(page)
})

test('a player joins, pays by VietQR, leaves; then joins and leaves a waitlist', async ({
  page,
}, testInfo) => {
  await signIn(page, `e2e_join_${testInfo.project.name}`, '/vi/games')

  await openFromFeed(page, 'Tao Dan pitch 3')
  await expectOneMainAction(page, viRe('GameDetail.actions.join'))
  // One of the shirts turns into the viewer's.
  const own = page.locator('.game-court .court-shirt[data-mine]')
  await expect(own).toHaveCount(0)
  await dock(page)
    .getByRole('button', { name: viRe('GameDetail.actions.join') })
    .click()
  await expect(own).toHaveCount(1)
  await expect(page.getByText(vi('Actions.gamesJoined'))).toBeVisible()
  await expect(myPlace(page)).toContainText(vi('Match.status.joined'))
  // A priced game: the organiser's VietQR for this player's share, with its reference.
  await expect(myPlace(page).getByRole('img')).toBeVisible()
  await expect(myPlace(page)).toContainText(vi('GameDetail.pay.reference'))
  await expect(
    myPlace(page).getByRole('button', { name: vi('GameDetail.pay.copyLabel') }),
  ).toBeVisible()
  // The map's credit is one line in sight, clear of the ball.
  const credit = page.locator('.venue-map .map-credit')
  await credit.scrollIntoViewIfNeeded()
  await expect(credit).toBeVisible()
  const [line, ball] = await Promise.all([
    credit.boundingBox(),
    page.locator('.venue-map .map-ball').boundingBox(),
  ])
  expect(line!.height).toBeLessThan(24)
  expect(line!.y).toBeGreaterThanOrEqual(ball!.y + ball!.height)
  // The place in words, with the payment; the price is in the dock.
  await expect(myPlace(page)).toContainText(vi('GameDetail.state.unpaid'))
  await expect(dock(page)).toContainText(vi('GameDetail.priceLabel'))
  await expectOneMainAction(page, viRe('GameDetail.directions'))
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)
  // Calm (DESIGN.md 5.1): no lines on the page around the night cards.
  await expectNoLines(page)
  // Two days ahead, the 12-hour cut-off is far: leaving needs no second step.
  await page.getByRole('button', { name: vi('GameDetail.actions.leave') }).click()
  await expect(myPlace(page)).toContainText(vi('GameDetail.ended.left'))

  // A full game puts the player on the waitlist, with their place in line.
  await openFromFeed(page, 'Nguyen Du badminton hall')
  await dock(page)
    .getByRole('button', { name: viRe('GameDetail.actions.joinWaitlist') })
    .click()
  // Their number in the line, whichever it is: other tests queue for this game too.
  const inLine = vi('GameDetail.state.waitlistedAt', { position: 0 }).replace('0', '\\d+')
  await expect(myPlace(page)).toContainText(new RegExp(inLine))
  await myPlace(page)
    .getByRole('button', { name: vi('GameDetail.actions.leaveWaitlist') })
    .click()
  await expect(myPlace(page)).toContainText(vi('GameDetail.ended.left'))
})

test('leaving inside the cut-off asks first and warns about reliability', async ({
  page,
}, testInfo) => {
  await signIn(page, `e2e_join_${testInfo.project.name}`, '/vi/games')
  await openFromFeed(page, 'Phu Tho pitch 7')
  // A fill-in by position: the player picks one of the open positions.
  // Each project takes its own open position, so the two never race for one.
  await page
    .getByRole('main')
    .getByRole('radiogroup', { name: vi('GameDetail.position') })
    .getByRole('radio', {
      name: viRe(`Match.positions.${testInfo.project.name === 'mobile-390' ? 'mf' : 'fw'}`),
    })
    .check({ force: true })
  await dock(page)
    .getByRole('button', { name: viRe('GameDetail.actions.join') })
    .click()
  await expect(myPlace(page)).toContainText(vi('Match.status.joined'))
  await page.getByRole('button', { name: vi('GameDetail.actions.leave') }).click()
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    vi('GameDetail.lateWarning'),
  )
  await page.getByRole('button', { name: vi('GameDetail.actions.leaveAnyway') }).click()
  await expect(myPlace(page)).toContainText(vi('GameDetail.ended.left'))
})

test('the organiser of a request-mode game sees requests and paid marks', async ({ page }) => {
  await signIn(page, 'e2e_admin', '/vi/games/mine')
  await openFromMine(page, 'Le Van Tam pitch')
  const main = page.locator('main')
  await expect(main).toContainText(vi('GameDetail.organiserNotPlaying'))
  // How many wait is in the panel's sentence.
  await expect(page.getByRole('region', { name: vi('GameDetail.requests') })).toContainText(
    vi('Lead.game.organiser', { count: 2 }),
  )
  await expect(
    main.getByRole('button', { name: vi('GameDetail.aria.accept', { name: 'Ngo Phuc' }) }),
  ).toBeVisible()
  await expect(
    main.getByRole('button', { name: vi('GameDetail.aria.markPaid', { name: 'Ho Minh' }) }),
  ).toBeVisible()
  await expect(
    main.getByRole('button', { name: vi('GameDetail.aria.markUnpaid', { name: 'Dang Khoa' }) }),
  ).toBeVisible()
  await expect(main.getByRole('button', { name: vi('GameDetail.actions.lock') })).toBeVisible()
  // The organiser's counts: confirmed of capacity, waitlist, requests, unpaid.
  const board = main.getByLabel(vi('GameDetail.boardLabel'))
  await expect(board.getByRole('definition')).toHaveText(['3/10', '0', '2', '1'])
  await expectNoSeriousA11yViolations(page)
  await expectCardTextContrast(page)
  await expectNoLines(page)
  await expectOneMainAction(page, viRe('GameDetail.actions.share'))

  // In the open games their own card has nothing to join.
  await page.goto('/vi/games')
  await openSport(page, 'football')
  const own = listedCards(page).filter({ hasText: 'Le Van Tam pitch' })
  await expect(own).toHaveCount(1)
  const ownAction = await chooseGame(page, own)
  await expect(ownAction.getByRole('heading')).toBeVisible()
  await expect(ownAction.locator('.game-action')).toHaveCount(0)
})

test('the schedule with large text: nothing scrolls sideways and no hour or button is cut', async ({
  page,
}) => {
  // As the browser's own text size setting: 24px instead of 16.
  const browser = await page.context().newCDPSession(page)
  await browser.send('Page.setFontSizes', { fontSizes: { standard: 24, fixed: 20 } })
  await signIn(page, 'e2e_player', '/vi/games/mine')
  await page.locator('main .number-press').click()
  await expect(page.locator('.schedule-day')).toContainText('An Phu pickleball courts')
  const wrong = await page.evaluate(() => {
    const doc = document.documentElement
    const out = [
      ...document.querySelectorAll('.schedule :is(.game-cell strong, .number-tiles b, .btn)'),
    ]
      .filter((e) => {
        const r = e.getBoundingClientRect()
        const box = e.closest('.game-cell, .number-tiles > li, .panel')!.getBoundingClientRect()
        return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1)
      })
      .map((e) => e.textContent)
    return {
      out,
      sideways: doc.scrollWidth - doc.clientWidth,
      size: getComputedStyle(doc).fontSize,
    }
  })
  expect(wrong).toEqual({ out: [], sideways: 0, size: '24px' })
})

test('the schedule: the month holds its games, and a pressed day opens one of them', async ({
  page,
}, info) => {
  await signIn(page, 'e2e_player', '/vi/games/mine')
  const main = page.locator('main')
  const phone = info.project.name === 'mobile-390'
  const day = page.locator('.schedule-day')
  // A desktop keeps the grid at its full width until a day is pressed.
  if (!phone) await expect(day).not.toBeVisible()
  await expectNoLines(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)

  // What waits is counted, and the count leads to the first of it.
  await main.locator('.number-press').click()
  await expect(page).toHaveURL(/[?&]g=[0-9a-f-]{36}#day$/)
  await expect(day).toContainText('An Phu pickleball courts')
  await expect(day.getByRole('button', { name: viRe('GameParts.confirm') }).first()).toBeVisible()
  await expect(main.locator('.schedule-month [data-chosen][data-game="waiting"]')).toHaveCount(1)
  await expect(main.locator('.btn-primary')).toHaveCount(1)
  await expectNoLines(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)

  // A request, a match called off, and a free day.
  await openDayWith(page, 'Le Van Tam pitch', vi('Games.schedule.state.requested'))
  await openDayWith(page, 'Ky Dong tennis courts', vi('Games.schedule.state.cancelled'))
  await expectNoSeriousA11yViolations(page)
  const free = main.locator('.schedule-month a[data-day]:not(:has(.sport-ball))').last()
  const key = await free.getAttribute('data-day')
  // The arrow keys walk the days.
  await free.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(free).not.toBeFocused()
  await free.press('Enter')
  await expect(page).toHaveURL(new RegExp(`d=${key}$`))
  await expect(day).toContainText(vi('Games.schedule.freeDay'))
  await expectNoSeriousA11yViolations(page)
  // Pressed again, the day closes.
  await main.locator(`a[data-day="${key}"]`).click()
  await expect(page).toHaveURL(/\?m=\d{4}-\d{2}$/)

  await openFromMine(page, 'An Phu pickleball courts')
  await expect(myPlace(page)).toContainText(vi('GameDetail.mine.offered'))
  await expectOneMainAction(page, viRe('GameDetail.actions.confirm'))
})

test('a player opens a free game and lands on its organiser view', async ({ page }, testInfo) => {
  await signIn(page, `e2e_join_${testInfo.project.name}`, '/vi/games/new')
  const heading = (step: string) =>
    page.getByRole('heading', { level: 1, name: vi(`GameForm.title.${step}`) })
  const next = () => page.locator('.dock').getByRole('button').last().click()
  /** Every step holds what every page does. */
  const good = async (step: string, main: RegExp) => {
    await expect(heading(step)).toBeVisible()
    await expectNoSeriousA11yViolations(page)
    // Only form fields keep a border; the choices are filled.
    await expectNoLines(page)
    await expectTouchTargets(page)
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(wide).toBeLessThanOrEqual(0)
    await expectOneMainAction(page, main, vi('GameForm.dock'))
  }
  const to = (step: string) => viRe('GameForm.next', { step: vi(`GameForm.steps.${step}`) })

  await good('sport', to('when'))
  await page.getByRole('radio', { name: vi('Sports.pickleball') }).check({ force: true })
  await next()

  // The day by its button, the time typed as people write it.
  await good('when', to('where'))
  await page.getByLabel(vi('Calendar.dial.start'), { exact: true }).last().fill('17h30')
  await next()

  // Nothing written: said at the field, and the step stays.
  await good('where', to('who'))
  await next()
  await expect(page.getByText(vi('GameForm.errors.venue'))).toBeVisible()
  const venue = `E2E court ${testInfo.project.name}`
  await page.getByLabel(vi('GameForm.venueSearch'), { exact: true }).fill(venue)
  await next()

  // Unlisted, so the open feed other specs count stays as seeded; the organiser gets a link.
  await good('who', viRe('GameForm.toReview'))
  await page
    .getByRole('button', { name: vi('GameForm.more', { what: vi('GameForm.capacity') }) })
    .click()
  await page.getByText(vi('GameForm.rules'), { exact: true }).click()
  await page
    .getByRole('radio', { name: vi('GameForm.visibilities.unlisted') })
    .check({ force: true })
  await next()

  // The card other players will see.
  await good('review', viRe('GameForm.submit'))
  const preview = page.getByRole('region', { name: vi('GameForm.preview') })
  await expect(preview).toContainText(vi('Sports.pickleball'), { ignoreCase: true })
  await expect(preview).toContainText('17:30')
  await expect(preview).toContainText(venue)
  await expect(preview).toContainText(vi('Match.status.placesLeft', { count: 9 }))
  expect(await cardTextContrast(page, '.court-card')).toEqual([])
  // One shirt per place.
  await expect(preview.locator('.court-shirt')).toHaveCount(9)
  await page.getByLabel(vi('GameForm.note')).fill('Easy evening game')
  await expect(preview).toContainText('Easy evening game')

  // The browser's own back button keeps everything, and leaving asks first.
  await page.goBack()
  await expect(heading('who')).toBeVisible()
  await expect(page.locator('#capacity')).toHaveValue('9')
  await page.goForward()
  await expect(heading('review')).toBeFocused()
  await page.getByRole('button', { name: vi('GameForm.close') }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: vi('GameForm.leave.stay') })
    .click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(preview).toContainText('Easy evening game')
  await next()
  await expect(page).toHaveURL(/\/vi\/games\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('region', { name: vi('GameDetail.organiser') })).toBeVisible()
  await expect(page.getByText(vi('Actions.gamesCreated'))).toBeVisible()
  await expect(
    dock(page).getByRole('button', { name: vi('GameDetail.actions.share') }),
  ).toBeVisible()
})

/** A football game's card in the open feed, by its venue. */
const feedCard = (page: Page, venue: string) => listedCards(page).filter({ hasText: venue }).first()
/** Where that game's action is, once it is the chosen one. */
const feedAction = (page: Page, venue: string) => chooseGame(page, feedCard(page, venue))

test('quick join from the card: a free game joins at once, undo gives the place back', async ({
  page,
  context,
}, testInfo) => {
  // Two tabs, a join, an undo and a second join: more than one default timeout.
  test.slow()
  const venue = 'Thong Nhat futsal court'
  await signIn(page, `e2e_quick_${testInfo.project.name}`, '/vi/games')
  await openSport(page, 'football')
  // A second tab with the same feed, still showing the join button after the first one joins.
  const stale = await context.newPage()
  await stale.goto('/vi/games')
  await openSport(stale, 'football')

  const card = await feedAction(page, venue)
  await card.getByRole('button', { name: viRe('Match.cta.join') }).click()
  // The place shows at once; the toast says it and offers undo while leaving is still free.
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: vi('Actions.gamesJoined') })
  await expect(toast).toBeVisible()
  // It never lies on the button it answers. Both are measured together: the refreshed card takes the
  // pressed one's place meanwhile, and an element on its way out has no box.
  await expect
    .poll(async () => {
      const [box, place] = await Promise.all([
        toast.boundingBox(),
        card.locator('[data-joined]').boundingBox(),
      ])
      return box && place && (box.y + box.height <= place.y || box.y >= place.y + place.height)
    })
    .toBe(true)
  // The scan can outlast the toast; it stays while the mouse is on it.
  await toast.hover()
  await expectNoSeriousA11yViolations(page)
  await toast.getByRole('button', { name: vi('Match.quick.undo') }).click()
  const left = page.getByText(vi('Actions.gamesLeft'))
  await expect(left).toBeVisible()
  // Let the toast go before the next one. A pointer resting on it pauses it, so move it away.
  await page.mouse.move(0, 0)
  await expect(left).toBeHidden({ timeout: 10_000 })
  // The game is back in the feed with its button.
  await expect(card.getByRole('button', { name: viRe('Match.cta.join') })).toBeVisible()

  // Join for good: the card stays in its place, green "You're in", and its button is now the
  // way to the game's page, where leaving is.
  await card.getByRole('button', { name: viRe('Match.cta.join') }).click()
  await expect(
    page.locator('[data-sonner-toast]').filter({ hasText: vi('Actions.gamesJoined') }),
  ).toBeVisible()
  const joined = card.locator('[data-joined="confirmed"]')
  await expect(joined).toContainText(vi('Match.status.joined'))
  await expect(joined).toHaveAccessibleName(viRe('Match.viewGame'))
  await expect(card.locator('button.game-action')).toHaveCount(0)
  // After a reload too: the feed keeps the games the viewer holds a place in.
  await page.reload()
  await openSport(page, 'football')
  await expect((await feedAction(page, venue)).locator('[data-joined="confirmed"]')).toBeVisible()
  await expectNoSeriousA11yViolations(page)

  // The stale tab's join is refused in place, on the card, not only in a toast.
  const staleCard = await feedAction(stale, venue)
  await staleCard.getByRole('button', { name: viRe('Match.cta.join') }).click()
  await expect(staleCard.getByRole('alert')).toContainText(vi('Actions.gamesAlreadyIn'))
  await stale.close()

  // Home's seven days list the game the player just joined.
  await page.goto('/vi/home')
  await expect(page.locator('section[aria-labelledby="week"]')).toContainText(venue)

  // "View game" opens the game's page, with the place and the way to leave.
  await page.goto('/vi/games')
  await openSport(page, 'football')
  await (await feedAction(page, venue)).locator('[data-joined="confirmed"]').click()
  // Who organises it is said here, not on the card.
  await expect(page.locator('main [data-host-record]')).toBeVisible()
  await expect(myPlace(page)).toContainText(vi('Match.status.joined'))
  await expect(page.getByRole('button', { name: vi('GameDetail.actions.leave') })).toBeVisible()
})

test('quick join from the card: a priced game shows the price first', async ({
  page,
}, testInfo) => {
  const venue = 'Tao Dan pitch 3'
  const price = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(
    60_000,
  )
  await signIn(page, `e2e_quick_${testInfo.project.name}`, '/vi/games')
  await openSport(page, 'football')
  const card = await feedAction(page, venue)
  const join = () => card.getByRole('button', { name: viRe('Match.cta.join') })

  // Not now: nothing is joined.
  await join().click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText(vi('Match.confirm.price', { amount: price }))
  // The leave rule, without its time: "free to leave until".
  await expect(sheet).toContainText(
    vi('Match.confirm.leaveFree', { time: '|' }).split('|')[0].trim(),
  )
  await expectNoSeriousA11yViolations(page)
  await sheet.getByRole('button', { name: vi('Match.confirm.no') }).click()
  await expect(sheet).toHaveCount(0)
  await expect(join()).toBeVisible()

  // Confirm: the place is taken; undo leaves it again, so the feed stays as seeded.
  await join().click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: vi('Match.confirm.yes') })
    .click()
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: vi('Actions.gamesJoined') })
  await expect(toast).toBeVisible()
  await toast.getByRole('button', { name: vi('Match.quick.undo') }).click()
  await expect(page.getByText(vi('Actions.gamesLeft'))).toBeVisible()
  await expect(join()).toBeVisible()
})
