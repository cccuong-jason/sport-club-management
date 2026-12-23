import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { expectNoLines, expectSoft } from './calm'
import { stubMapTiles } from './map-tiles'
import { msg, msgRe } from './messages'
import { cardTextContrast } from './card-contrast'
import { closeList, openList } from './map-list'

// The map-first Games page (ADR 0055). Copy comes from the messages files; places from the
// seed. The map's tiles are stubbed, so nothing here depends on OpenFreeMap being up.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const viRe = (key: string, values?: Record<string, string | number>) => msgRe('vi', key, values)

async function signIn(page: Page, next: string, as = 'e2e_admin') {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
}

// Match posts between teams show only to a viewer who runs a team (owner rule, card v4);
// e2e_admin runs FC Ben Nghe, so sees both kinds by default and narrows with `for=me` (games
// individual players join, ADR 0053) or `for=team`. Anyone else sees the games to join only.
const TEAM = '&for=team'
const ME = '&for=me'

const box = (lat: number, lng: number, half = 0.006) =>
  [lat - half, lng - half, lat + half, lng + half].map((v) => v.toFixed(4)).join(',')
// Seed places (e2e/seed.ts, "Games map").
const THU_DUC = box(10.851, 106.77)
const DISTRICT_7 = box(10.731, 106.72)
const DA_NANG = box(16.06, 108.22, 0.02)
// A team match and a game paid per player at one pitch (one per view); a game-only place.
const GO_VAP = box(10.841, 106.655)
// Tight enough that its neighbour 300 m away is its own pin on a phone too.
const AN_PHU = box(10.801, 106.735, 0.003)
// Places on one block (about 11 m apart): two team matches, one cluster that fans out.
const RIVERSIDE = box(10.75605, 106.73005, 0.002)
// A volleyball game e2e_map_holder joined, then the organiser locked (seed, "Games map").
const PHU_NHUAN = box(10.821, 106.7)

const list = (page: Page) => page.getByRole('region', { name: vi('GamesMap.listLabel') })
/** Games in the map's view (games with no place are listed apart, after them). */
const inView = (page: Page) =>
  list(page).locator('li[data-pin-key]:not([hidden])').getByRole('article')
const pin = (page: Page, venue: string) =>
  page.getByRole('button', { name: new RegExp(`^${venue}`) })
const filtersButton = (page: Page) =>
  list(page).getByRole('button', { name: new RegExp(`^${vi('GamesMap.filters.open')}`) })
const filtersSheet = (page: Page) =>
  page.getByRole('dialog', { name: vi('GamesMap.filters.title') })

/** Whether two page boxes share any pixel. */
const overlaps = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

test.beforeEach(async ({ page }) => {
  await stubMapTiles(page)
})

test('the list is server-rendered; pins are labelled buttons with a popup', async ({
  page,
}, info) => {
  const url = `/vi/games?box=${THU_DUC}${TEAM}`
  await signIn(page, url)
  await expect(page.getByRole('heading', { level: 1, name: viRe('Games.title') })).toBeVisible()

  // Without the map: the games are in the HTML.
  const html = await (await page.request.get(url)).text()
  expect(html).toContain('Binh Thanh Hoops')
  expect(html).toContain('Phu Nhuan Shuttlers')

  const cards = inView(page)
  await expect(cards).toHaveCount(2)
  // One header line: what is in view and when.
  await expect(list(page).getByRole('heading', { level: 2 }).first()).toHaveText(
    vi('GamesMap.header.count', { count: 2, day: vi('GamesMap.days.all') }),
  )

  // One pin for the hall, with both games.
  const hall = pin(page, 'Thu Duc sports hall')
  await expect(hall).toBeVisible()
  // "<venue>: 2 games, next <when>": everything up to the time.
  const label = vi('GamesMap.pin.label', { venue: 'Thu Duc sports hall', count: 2, when: '@' })
  await expect(hall).toHaveAccessibleName(new RegExp(`^${label.split('@')[0]}`))

  if (info.project.name === 'desktop-1440') {
    // Hovering a card lights its pin.
    await cards.first().hover()
    await expect(hall).toHaveAttribute('aria-pressed', 'true')
    await page.mouse.move(5, 300)
    await expect(hall).toHaveAttribute('aria-pressed', 'false')
  }

  await hall.click()
  const popup = page.getByRole('dialog', { name: 'Thu Duc sports hall' })
  await expect(popup).toBeVisible()
  await expect(popup).toContainText(vi('GamesMap.popup.here', { count: 2 }))
  // Calm (DESIGN.md 5.1): no outlines, no text shadow on the
  // map's chrome, pins or popup (MapLibre's own controls included).
  await expectNoLines(page)
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)
  // AA on what is drawn: the popup card and the pins, in both themes.
  expect(await cardTextContrast(page, '.scm-popup')).toEqual([])
  expect(await cardTextContrast(page, '.maplibregl-marker')).toEqual([])

  // "View games" moves focus to the place's first game in the list.
  await popup.getByRole('button', { name: vi('GamesMap.popup.view') }).click()
  await expect(page.locator('[data-pin-key] :focus')).toHaveCount(1)
  await popup.getByRole('button', { name: vi('GamesMap.popup.close') }).click()
  await expect(popup).toHaveCount(0)
  await noHorizontalScroll(page)
})

test('a captain has three views of the same pins: all, per person, team; the popup opens the game', async ({
  page,
}) => {
  const who = page.getByRole('navigation', { name: vi('Games.filters.who') })
  const view = async (name: 'forAll' | 'forMe' | 'forTeam') => {
    await openList(page)
    await who.getByRole('link', { name: vi(`Games.filters.${name}`) }).click()
    await expect(who.getByRole('link', { name: vi(`Games.filters.${name}`) })).toHaveAttribute(
      'aria-current',
      'page',
    )
  }
  await signIn(page, `/vi/games?box=${GO_VAP}${ME}`)
  const cards = inView(page)
  // Per person: the game paid per player only (its ticket card leads to its page).
  await expect(cards).toHaveCount(1)
  await expect(cards.first().getByRole('link', { name: viRe('Match.viewGame') })).toBeAttached()

  const place = pin(page, 'Go Vap community pitch')
  const label = (count: number) =>
    new RegExp(
      `^${vi('GamesMap.pin.label', { venue: 'Go Vap community pitch', count, when: '@' }).split('@')[0]}`,
    )
  await expect(place).toHaveAccessibleName(label(1))
  await expect(place).toHaveAccessibleName(viRe('GamesMap.pin.perPlayer', { count: 1 }))
  // The legend is in the filters sheet.
  await filtersButton(page).click()
  await expect(filtersSheet(page)).toContainText(vi('GamesMap.legend.perPlayer'))
  await page.keyboard.press('Escape')
  await expect(filtersSheet(page)).toBeHidden()

  await place.click()
  const popup = page.getByRole('dialog', { name: 'Go Vap community pitch' })
  await expect(popup).toContainText(vi('GamesMap.popup.placesLeft', { count: 10 }))
  await expect(popup).toContainText(vi('GamesMap.popup.ticket'))
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)
  expect(await cardTextContrast(page, '.scm-popup')).toEqual([])
  expect(await cardTextContrast(page, '.maplibregl-marker')).toEqual([])

  // The team's view of the same place: the match post, no ticket.
  await view('forTeam')
  await expect(page).toHaveURL(/for=team/)
  await expect(page).toHaveURL(/box=/)
  await expect(cards).toHaveCount(1)
  await expect(cards.first().getByRole('link', { name: viRe('Match.viewGame') })).toHaveCount(0)
  await expect(place).not.toHaveAccessibleName(viRe('GamesMap.pin.perPlayer', { count: 1 }))

  // All: both on one pin, and both cards.
  await view('forAll')
  await expect(page).not.toHaveURL(/for=/)
  await expect(cards).toHaveCount(2)
  await closeList(page)
  await expect(place).toHaveAccessibleName(label(2))
  await expect(place).toHaveAccessibleName(viRe('GamesMap.pin.perPlayer', { count: 1 }))
  // The game is sooner, so the popup shows it and opens its page.
  await place.click()
  await popup.getByRole('link', { name: vi('GamesMap.popup.openGame') }).click()
  await expect(page).toHaveURL(/\/vi\/games\/[0-9a-f-]{36}$/)
  await expect(page.locator('main')).toContainText('Go Vap community pitch')
})

test('team posts are only for captains, whatever the address says', async ({ page }) => {
  // e2e_player runs no team: no switch, and `for=team` still shows the games to join.
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`, 'e2e_player')
  await expect(page.getByRole('navigation', { name: vi('Games.filters.who') })).toHaveCount(0)
  await expect(list(page)).not.toContainText('Binh Thanh Hoops')
  await expect(pin(page, 'Thu Duc sports hall')).toHaveCount(0)

  // The captain sees both kinds by default; per person leaves the team posts out.
  await signIn(page, `/vi/games?box=${THU_DUC}`)
  const who = page.getByRole('navigation', { name: vi('Games.filters.who') })
  await expect(who.getByRole('link')).toHaveText([
    vi('Games.filters.forAll'),
    vi('Games.filters.forMe'),
    vi('Games.filters.forTeam'),
  ])
  await expect(who.getByRole('link', { name: vi('Games.filters.forAll') })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(inView(page)).toHaveCount(2)
  await expect(pin(page, 'Thu Duc sports hall')).toBeVisible()
  await openList(page)
  await who.getByRole('link', { name: vi('Games.filters.forMe') }).click()
  await expect(page).toHaveURL(/for=me/)
  await expect(inView(page)).toHaveCount(0)
  await expect(pin(page, 'Thu Duc sports hall')).toHaveCount(0)
})

test('a game the player joined stays on their map until kick-off, even once it is locked', async ({
  page,
}) => {
  await signIn(page, `/vi/games?box=${PHU_NHUAN}`, 'e2e_map_holder')
  await openList(page)
  const cards = inView(page)
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('Phu Nhuan volleyball court')
  const joined = cards.first().locator('[data-joined="confirmed"]')
  await expect(joined).toContainText(vi('Match.status.joined'))
  await expect(joined).toContainText(vi('Match.viewGame'))
  await closeList(page)
  await expect(pin(page, 'Phu Nhuan volleyball court')).toBeVisible()

  // Locked, it is no longer open to anyone else.
  await signIn(page, `/vi/games?box=${PHU_NHUAN}`, 'e2e_player')
  await expect(pin(page, 'Phu Nhuan volleyball court')).toHaveCount(0)
  await expect(list(page)).not.toContainText('Phu Nhuan volleyball court')
})

test('a place with games paid per player only carries the ticket mark', async ({ page }) => {
  await signIn(page, `/vi/games?box=${AN_PHU}${ME}`)
  const perPlayer = viRe('GamesMap.pin.perPlayer', { count: 1 })
  await expect(pin(page, 'An Phu pickleball courts')).toHaveAccessibleName(perPlayer)
  // Its neighbour 300 m away has a team match only: in the team's view, without the mark.
  await expect(pin(page, 'Thao Dien pickleball courts')).toHaveCount(0)
  await signIn(page, `/vi/games?box=${AN_PHU}${TEAM}`)
  await expect(pin(page, 'Thao Dien pickleball courts')).not.toHaveAccessibleName(perPlayer)
  await expect(pin(page, 'An Phu pickleball courts')).toHaveCount(0)
})

/** Every marker's drawn box (pins with their tail, cluster pills), in page pixels. */
const markerBoxes = (page: Page) =>
  page.locator('.maplibregl-marker > :first-child').evaluateAll((els) =>
    els
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })),
  )

test('markers never overlap: close places merge into a cluster at the first zoom', async ({
  page,
}) => {
  await signIn(page, `/vi/games?for=team`)
  const clusters = page.locator('.maplibregl-marker button[aria-expanded]')
  await expect(clusters.first()).toBeVisible()
  const boxes = await markerBoxes(page)
  expect(boxes.length).toBeGreaterThan(1)
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!
      const b = boxes[j]!
      const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
      expect(apart, `markers ${i} and ${j} overlap`).toBe(true)
    }
})

test('one block of places fans out; keys move through it; Esc folds it; a disc opens the place', async ({
  page,
}) => {
  await signIn(page, `/vi/games?box=${RIVERSIDE}${TEAM}`)
  const cluster = page.getByRole('button', {
    name: vi('GamesMap.cluster.label', { count: 2, places: 2 }),
  })
  await expect(cluster).toHaveAttribute('aria-expanded', 'false')
  await cluster.click()
  await expect(cluster).toHaveAttribute('aria-expanded', 'true')
  const fan = page.getByRole('group', { name: vi('GamesMap.cluster.fan') })
  const discs = fan.getByRole('button')
  await expect(discs).toHaveCount(2)
  await expect(discs.first()).toBeFocused()
  await expect(discs.first()).toHaveAccessibleName(/^Saigon Riverside court 1/)
  // The focused place's details chip.
  await expect(page.locator('.scm-popup', { hasText: 'Saigon Riverside court 1' })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(discs.nth(1)).toBeFocused()
  await page.keyboard.press('Home')
  await expect(discs.first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(discs.nth(1)).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(discs.first()).toBeFocused()
  await expectNoLines(page)
  await expectSoft(page)
  await expectNoSeriousA11yViolations(page)
  expect(await cardTextContrast(page, '.maplibregl-marker')).toEqual([])

  await page.keyboard.press('Escape')
  await expect(cluster).toHaveAttribute('aria-expanded', 'false')
  await expect(cluster).toBeFocused()
  await expect(fan).toBeHidden()

  await cluster.click()
  await fan.getByRole('button', { name: /^Saigon Riverside court 2/ }).click()
  await expect(page.getByRole('dialog', { name: 'Saigon Riverside court 2' })).toBeVisible()
  await expect(fan).toBeHidden()
})

test('reduced motion: the fan is in place at once, with no spring', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page, `/vi/games?box=${RIVERSIDE}${TEAM}`)
  const cluster = page.getByRole('button', {
    name: vi('GamesMap.cluster.label', { count: 2, places: 2 }),
  })
  await cluster.click()
  const top = page.getByRole('group', { name: vi('GamesMap.cluster.fan') }).getByRole('button')
  const first = top.first()
  await expect(first).toBeVisible()
  expect(await first.evaluate((el) => getComputedStyle(el).transitionProperty)).toBe('none')
  // The first place sits straight above the cluster, one radius away (74 px; 84 on phones).
  const c = (await cluster.boundingBox())!
  const d = (await first.boundingBox())!
  const radius = info.project.name === 'mobile-390' ? 84 : 74
  expect(Math.round(c.x + c.width / 2 - (d.x + d.width / 2))).toBe(0)
  expect(Math.round(c.y + c.height / 2 - (d.y + d.height / 2))).toBe(radius)
  await info.attach('fan-reduced-motion', {
    body: await page.locator('main').screenshot(),
    contentType: 'image/png',
  })
})

test('a place whose next game closes soon says so on its pin', async ({ page }) => {
  await signIn(page, `/vi/games?box=${DISTRICT_7}${TEAM}`)
  await expect(pin(page, 'District 7 tennis courts')).toHaveAccessibleName(
    new RegExp(vi('GamesMap.pin.closing')),
  )
})

test('sport chips and days filter the map and the list and keep the view', async ({
  page,
}, info) => {
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  const cards = inView(page)
  await expect(cards).toHaveCount(2)

  await page
    .getByRole('navigation', { name: vi('GamesMap.sports.label') })
    .getByRole('link', { name: vi('Sports.basketball') })
    .click()
  await expect(page).toHaveURL(/sport=basketball/)
  await expect(page).toHaveURL(/box=/)
  await expect(page).toHaveURL(/for=team/)
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('Binh Thanh Hoops')

  // Today has no game here: the empty state offers the way out.
  if (info.project.name === 'desktop-1440') {
    await page
      .getByRole('navigation', { name: vi('GamesMap.days.label') })
      .getByRole('link', { name: vi('GamesMap.days.today') })
      .click()
  } else {
    // Phones pick the day in the filters sheet; picking closes it.
    await filtersButton(page).click()
    await filtersSheet(page)
      .getByRole('combobox', { name: vi('GamesMap.days.label') })
      .selectOption({ index: 1 })
    await expect(filtersSheet(page)).toBeHidden()
  }
  await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/)
  await expect(cards).toHaveCount(0)
  await list(page)
    .getByRole('link', { name: vi('GamesMap.empty.allDays') })
    .click()
  await expect(page).not.toHaveURL(/day=/)
  await expect(cards).toHaveCount(1)
})

test('the list header is one line; the filters sheet holds the day, the notes and the legend', async ({
  page,
}) => {
  await signIn(page, `/vi/games?box=${GO_VAP}${ME}`)
  const header = list(page).getByRole('heading', { level: 2 }).first()
  await expect(header).toHaveText(
    vi('GamesMap.header.count', { count: 1, day: vi('GamesMap.days.all') }),
  )
  // One line high, and the notes are no longer in the list.
  expect((await header.boundingBox())!.height).toBeLessThan(32)
  await expect(list(page)).not.toContainText(vi('GamesMap.legend.label'))

  const button = filtersButton(page)
  await button.click()
  const sheet = filtersSheet(page)
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('combobox', { name: vi('GamesMap.days.label') })).toBeVisible()
  await expect(sheet.getByRole('list')).toContainText(vi('GamesMap.legend.perPlayer'))
  await expectNoSeriousA11yViolations(page)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(button).toBeFocused()

  // A filter on shows on the button.
  await page
    .getByRole('navigation', { name: vi('GamesMap.sports.label') })
    .getByRole('link', { name: vi('Sports.football') })
    .click()
  await expect(page).toHaveURL(/sport=football/)
  await expect(button).toHaveAccessibleName(new RegExp(vi('GamesMap.filters.active', { count: 1 })))
})

test('a card in the side list has at most two lines of title and stays inside the column', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-1440', 'the side column is the desktop layout')
  await signIn(page, `/vi/games?box=${GO_VAP}${ME}`)
  const cards = inView(page)
  await expect(cards).toHaveCount(1)
  const column = (await list(page).boundingBox())!
  const card = (await cards.first().boundingBox())!
  expect(card.x + card.width).toBeLessThanOrEqual(column.x + column.width)
  const lines = await cards
    .first()
    .getByRole('heading')
    .evaluate(
      (el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
    )
  expect(lines).toBeLessThanOrEqual(2.1)
})

test('phone: the peeking sheet shows the soonest place; tapping it opens the list there', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile-390', 'the sheet is a phone layout')
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  const handle = page.getByRole('button', { name: vi('GamesMap.sheet.handle') })
  await expect(handle).toHaveAttribute('aria-expanded', 'false')
  const peek = list(page).getByRole('button', {
    name: new RegExp(`^${vi('GamesMap.peek.soonest')} · .*Thu Duc sports hall`),
  })
  await expect(peek).toBeVisible()
  // Wholly on screen, under the map.
  const box = (await peek.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  await expectNoLines(page)
  expect(await cardTextContrast(page, '[data-peek-card]')).toEqual([])
  await expectNoSeriousA11yViolations(page)

  await peek.click()
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('[data-pin-key] :focus')).toHaveCount(1)
  await expect(peek).toHaveCount(0)
})

test('phone: the fan chip sits above the map attribution and the sheet', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-390', 'the chip moves above the sheet on phones')
  await signIn(page, `/vi/games?box=${RIVERSIDE}${TEAM}`)
  await page
    .getByRole('button', { name: vi('GamesMap.cluster.label', { count: 2, places: 2 }) })
    .click()
  const chip = page.locator('[data-fan-chip] .scm-popup')
  await expect(chip).toBeVisible()
  const c = (await chip.boundingBox())!
  const attrib = (await page.locator('.maplibregl-ctrl-attrib').boundingBox())!
  const sheet = (await list(page).boundingBox())!
  const controls = (await page
    .getByRole('group', { name: vi('GamesMap.controls.label') })
    .boundingBox())!
  expect(overlaps(c, attrib), 'chip over the attribution').toBe(false)
  expect(overlaps(c, controls), 'chip over the zoom buttons').toBe(false)
  expect(c.y + c.height).toBeLessThanOrEqual(sheet.y)
})

test('an empty area offers to zoom out, other filters or creating a game', async ({ page }) => {
  await signIn(page, `/vi/games?box=${DA_NANG}`)
  const empty = list(page)
  await expect(empty).toContainText(vi('GamesMap.empty.title'))
  await expect(empty.getByRole('link', { name: vi('GamesMap.empty.zoomOut') })).toBeVisible()
  // The list header (phones) has the same link; the empty state's is the last one.
  await expect(empty.getByRole('link', { name: vi('GamesMap.create') }).last()).toHaveAttribute(
    'href',
    '/vi/games/new',
  )
  await expectNoSeriousA11yViolations(page)
})

test('the search field finds a city and moves the map there', async ({ page }) => {
  await signIn(page, `/vi/games?box=${DA_NANG}`)
  const search = page.getByRole('combobox', { name: vi('GamesMap.search.label') })
  await search.click()
  await page
    .getByRole('option', { name: new RegExp(vi('SeoPages.provinces.ho-chi-minh-city')) })
    .click()
  // The map flies to the city and searches there by itself.
  await expect(page).toHaveURL(/box=10\./)
  await expect(inView(page).first()).toBeAttached()
})

test('phone: the list sheet opens and closes from the keyboard', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-390', 'the sheet is a phone layout')
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  const handle = page.getByRole('button', { name: vi('GamesMap.sheet.handle') })
  await expect(handle).toHaveAttribute('aria-expanded', 'false')
  await handle.focus()
  await page.keyboard.press('Enter')
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(handle).toHaveAttribute('aria-expanded', 'false')
  // Tabbing into a game opens the sheet so it is visible.
  await list(page).getByRole('article').first().locator('a, button').first().focus()
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
  await expectNoSeriousA11yViolations(page)
})

test('pins start clear of the search field and the chips, even at the edge of the view', async ({
  page,
}) => {
  // The Thu Duc hall sits on the box's northern edge: the camera frames it below the overlays.
  const edge = [10.8405, 106.764, 10.8512, 106.776].map((v) => v.toFixed(4)).join(',')
  await signIn(page, `/vi/games?box=${edge}${TEAM}`)
  const hall = pin(page, 'Thu Duc sports hall')
  await expect(hall).toBeVisible()
  const bar = page.getByRole('combobox', { name: vi('GamesMap.search.label') })
  const chips = page.getByRole('navigation', { name: vi('GamesMap.sports.label') })
  await expect(bar).toBeVisible()
  const pinBox = (await hall.boundingBox())!
  const chipsBox = (await chips.boundingBox())!
  // Below the chips (the search field is above them).
  expect(pinBox.y).toBeGreaterThanOrEqual(chipsBox.y + chipsBox.height)
})

test('desktop: the search bar is one flat row (field, near me, create); the status sits in the list', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-1440', 'the create button is in the sheet on phones')
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  const field = page.getByRole('combobox', { name: vi('GamesMap.search.label') })
  // Exact: the map's own locate button has a longer name with these words in it.
  const near = page.getByRole('button', { name: vi('GamesMap.search.nearMe'), exact: true })
  const create = page.getByRole('region', { name: vi('GamesMap.mapLabel') }).getByRole('link', {
    name: vi('GamesMap.create'),
  })
  await expect(create).toBeVisible()
  const [f, n, c] = await Promise.all(
    [field, near, create].map(async (l) => (await l.boundingBox())!),
  )
  // One row, in that order, and the create button ends the bar: nothing is left to its right.
  expect(f!.x + f!.width).toBeLessThanOrEqual(n!.x)
  expect(n!.x + n!.width).toBeLessThanOrEqual(c!.x)
  const bar = (await field.locator('xpath=..').boundingBox())!
  expect(Math.abs(bar.x + bar.width - (c!.x + c!.width))).toBeLessThanOrEqual(8)
  expect(c!.y).toBeGreaterThanOrEqual(bar.y)
  expect(c!.y + c!.height).toBeLessThanOrEqual(bar.y + bar.height)

  // At rest the count is only announced (the list header says it); nothing sits over the pins.
  const map = page.getByRole('region', { name: vi('GamesMap.mapLabel') })
  await expect(map.getByText(viRe('GamesMap.inView', { count: 2 }))).toBeHidden()
  // Moving the map past what was loaded: "search this area" is in the list's header.
  const canvas = page.locator('.maplibregl-canvas')
  const box = (await canvas.boundingBox())!
  // From empty map on the left (the pin is in the middle), far to the right.
  await page.mouse.move(box.x + 120, box.y + box.height * 0.6)
  await page.mouse.down()
  await page.mouse.move(box.x + 720, box.y + box.height * 0.6 - 200, { steps: 12 })
  await page.mouse.up()
  const searchArea = list(page).getByRole('button', { name: vi('GamesMap.searchArea') })
  await expect(searchArea).toBeVisible()
  await expect(map.getByRole('button', { name: vi('GamesMap.searchArea') })).toHaveCount(0)
})
