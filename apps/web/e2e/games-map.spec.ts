import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { expectNoLines } from './calm'
import { stubMapTiles } from './map-tiles'
import { msg, msgRe } from './messages'
import { cardTextContrast } from './card-contrast'
import { closeList, openList, openSport } from './map-list'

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
/** The list's lead sentence says how many games the map shows; its heading, that there are none. */
const expectInView = (page: Page, count: number) =>
  expect(list(page)).toContainText(
    count === 0
      ? vi('GamesMap.header.title', { count })
      : vi('Lead.games.lead', { count, plus: '', area: vi('Lead.games.here') }),
  )
/** The list opened at one place: its name in the header. */
const placeHeader = (page: Page, venue: string) =>
  list(page).getByRole('heading', { level: 2, name: venue })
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

test('the page is whole without the map; a pin opens its place in the list', async ({ page }) => {
  const url = `/vi/games?box=${THU_DUC}${TEAM}`
  await signIn(page, url)
  await expect(page.getByRole('heading', { level: 1, name: viRe('Games.title') })).toBeAttached()

  // Without JavaScript: the games are plain links in the HTML.
  const html = await (await page.request.get(url)).text()
  expect(html.match(/<noscript>.*?<\/noscript>/s)?.[0]).toContain('Thu Duc sports hall')
  await expectInView(page, 2)

  // One marker for the hall, with both games.
  const hall = pin(page, 'Thu Duc sports hall')
  await expect(hall).toBeVisible()
  // "<venue>: 2 games, next <when>": everything up to the time.
  const label = vi('GamesMap.pin.label', { venue: 'Thu Duc sports hall', count: 2, when: '@' })
  await expect(hall).toHaveAccessibleName(new RegExp(`^${label.split('@')[0]}`))
  await expect(hall).toContainText(vi('GamesMap.cluster.games', { count: 2 }))

  await hall.click()
  await expect(hall).toHaveAttribute('aria-pressed', 'true')
  const name = placeHeader(page, 'Thu Duc sports hall')
  await expect(name).toBeVisible()
  await expect(name).toBeFocused()
  await expect(list(page)).toContainText(vi('GamesMap.place.summary', { count: 2, plus: '' }))
  // The open place stays on the map, clear of the sheet on a phone.
  await page.waitForTimeout(600)
  const at = (await hall.boundingBox())!
  if (page.viewportSize()!.width < 1024) {
    expect(at.y + at.height).toBeLessThanOrEqual((await list(page).boundingBox())!.y)
  }
  await expectNoLines(page)
  await expectNoSeriousA11yViolations(page)
  expect(await cardTextContrast(page, '.map-marker')).toEqual([])

  await list(page)
    .getByRole('button', { name: vi('GamesMap.place.back') })
    .click()
  await expect(name).toHaveCount(0)
  await expectInView(page, 2)
  await noHorizontalScroll(page)
})

test('a captain has three views of the same places: all, per person, team', async ({ page }) => {
  const who = page.getByRole('navigation', { name: vi('Games.filters.who') })
  const view = async (name: 'forAll' | 'forMe' | 'forTeam') => {
    await openList(page)
    await who.getByRole('link', { name: vi(`Games.filters.${name}`) }).click()
    await expect(who.getByRole('link', { name: vi(`Games.filters.${name}`) })).toHaveAttribute(
      'aria-current',
      'page',
    )
  }
  const place = pin(page, 'Go Vap community pitch')
  const label = (count: number) =>
    new RegExp(
      `^${vi('GamesMap.pin.label', { venue: 'Go Vap community pitch', count, when: '@' }).split('@')[0]}`,
    )
  const perPlayer = viRe('GamesMap.pin.perPlayer', { count: 1 })
  // Per person: the game paid per player only.
  await signIn(page, `/vi/games?box=${GO_VAP}${ME}`)
  await expectInView(page, 1)
  await expect(place).toHaveAccessibleName(label(1))
  await expect(place).toHaveAccessibleName(perPlayer)
  // A single game shows its kick-off time, not a count.
  await expect(place).toHaveText(/^\d{2}:\d{2}$/)

  // The team's view of the same place: the match post.
  await view('forTeam')
  await expect(page).toHaveURL(/for=team/)
  await expect(page).toHaveURL(/box=/)
  await expectInView(page, 1)
  await expect(place).not.toHaveAccessibleName(perPlayer)

  // All: both on one marker.
  await view('forAll')
  await expect(page).not.toHaveURL(/for=/)
  await expectInView(page, 2)
  await closeList(page)
  await expect(place).toHaveAccessibleName(label(2))
  await expect(place).toHaveAccessibleName(perPlayer)
})

test('team posts are only for captains, whatever the address says', async ({ page }) => {
  // e2e_player runs no team: no switch, and `for=team` still shows the games to join.
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`, 'e2e_player')
  await expect(page.getByRole('navigation', { name: vi('Games.filters.who') })).toHaveCount(0)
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
  await expectInView(page, 2)
  await expect(pin(page, 'Thu Duc sports hall')).toBeVisible()
  await openList(page)
  await who.getByRole('link', { name: vi('Games.filters.forMe') }).click()
  await expect(page).toHaveURL(/for=me/)
  await expectInView(page, 0)
  await expect(pin(page, 'Thu Duc sports hall')).toHaveCount(0)
})

test('a game the player joined stays on their map until kick-off, even once it is locked', async ({
  page,
}) => {
  await signIn(page, `/vi/games?box=${PHU_NHUAN}`, 'e2e_map_holder')
  await expectInView(page, 1)
  await expect(pin(page, 'Phu Nhuan volleyball court')).toBeVisible()

  // Locked, it is no longer open to anyone else.
  await signIn(page, `/vi/games?box=${PHU_NHUAN}`, 'e2e_player')
  await expect(pin(page, 'Phu Nhuan volleyball court')).toHaveCount(0)
  await expectInView(page, 0)
})

test('a place with games paid per player says so in its name', async ({ page }) => {
  await signIn(page, `/vi/games?box=${AN_PHU}${ME}`)
  const perPlayer = viRe('GamesMap.pin.perPlayer', { count: 1 })
  await expect(pin(page, 'An Phu pickleball courts')).toHaveAccessibleName(perPlayer)
  // Its neighbour 300 m away has a team match only: in the team's view, without the mark.
  await expect(pin(page, 'Thao Dien pickleball courts')).toHaveCount(0)
  await signIn(page, `/vi/games?box=${AN_PHU}${TEAM}`)
  await expect(pin(page, 'Thao Dien pickleball courts')).not.toHaveAccessibleName(perPlayer)
  await expect(pin(page, 'An Phu pickleball courts')).toHaveCount(0)
})

/** Every marker's drawn box (the balls and their label), in page pixels. */
const markerBoxes = (page: Page) =>
  page.locator('.map-pile').evaluateAll((els) =>
    els
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })),
  )

test('markers never overlap: close places merge into a cluster at the first zoom', async ({
  page,
}) => {
  await signIn(page, '/vi/games')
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

test('one block of places fans out; keys move through it; Esc folds it; a ball opens the place', async ({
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
  await page.keyboard.press('ArrowRight')
  await expect(discs.nth(1)).toBeFocused()
  await page.keyboard.press('Home')
  await expect(discs.first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(discs.nth(1)).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(discs.first()).toBeFocused()
  await expectNoLines(page)
  await expectNoSeriousA11yViolations(page)
  expect(await cardTextContrast(page, '.map-marker')).toEqual([])

  await page.keyboard.press('Escape')
  await expect(cluster).toHaveAttribute('aria-expanded', 'false')
  await expect(cluster).toBeFocused()
  await expect(fan).toBeHidden()

  await cluster.click()
  await fan.getByRole('button', { name: /^Saigon Riverside court 2/ }).click()
  await expect(placeHeader(page, 'Saigon Riverside court 2')).toBeVisible()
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
  // The first place sits straight above the cluster, one radius away (FAN_RADIUS).
  const c = (await cluster.boundingBox())!
  const d = (await first.boundingBox())!
  expect(Math.round(c.x + c.width / 2 - (d.x + d.width / 2))).toBe(0)
  expect(Math.round(c.y + c.height / 2 - (d.y + d.height / 2))).toBe(92)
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

test('the ball row and the days filter the map and the list and keep the view', async ({
  page,
}, info) => {
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  await expectInView(page, 2)

  await page
    .getByRole('navigation', { name: vi('GamesMap.sports.label') })
    .getByRole('link', { name: viRe('Sports.basketball') })
    .click()
  await expect(page).toHaveURL(/sport=basketball/)
  await expect(page).toHaveURL(/box=/)
  await expect(page).toHaveURL(/for=team/)
  await expectInView(page, 1)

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
  await expectInView(page, 0)
  await list(page)
    .getByRole('link', { name: vi('GamesMap.empty.allDays') })
    .click()
  await expect(page).not.toHaveURL(/day=/)
  await expectInView(page, 1)
})

test('the list header is one line; the filters sheet holds the day and the notes', async ({
  page,
}) => {
  await signIn(page, `/vi/games?box=${GO_VAP}${ME}`)
  const header = list(page).getByRole('heading', { level: 2 }).first()
  await expectInView(page, 1)
  await openList(page)
  // One line high.
  expect((await header.boundingBox())!.height).toBeLessThan(40)

  const button = filtersButton(page)
  await button.click()
  const sheet = filtersSheet(page)
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('combobox', { name: vi('GamesMap.days.label') })).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(button).toBeFocused()

  // A filter on shows on the button.
  await page
    .getByRole('navigation', { name: vi('GamesMap.sports.label') })
    .getByRole('link', { name: viRe('Sports.football') })
    .click()
  await expect(page).toHaveURL(/sport=football/)
  await expect(button).toHaveAccessibleName(new RegExp(vi('GamesMap.filters.active', { count: 1 })))
})

test('phone: the peeking sheet shows the soonest place; tapping it opens the place', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile-390', 'the sheet is a phone layout')
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  const handle = page.getByRole('button', { name: vi('GamesMap.sheet.handle') })
  await expect(handle).toHaveAttribute('aria-expanded', 'false')
  const peek = list(page).getByRole('button', {
    name: /Thu Duc sports hall/,
  })
  await expect(peek).toBeVisible()
  // Wholly on screen, under the map.
  const box = (await peek.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  await expectNoLines(page)
  expect(await cardTextContrast(page, '[data-peek-card]')).toEqual([])
  await expectNoSeriousA11yViolations(page)

  // One line of credits, with everybody the map comes from, over the sheet at every height.
  const credits = page.locator('.map-credit')
  const credited = async () => {
    await expect(credits.getByRole('link')).toHaveText([
      'OpenFreeMap',
      '\u00a9 OpenMapTiles',
      '\u00a9 OpenStreetMap',
    ])
    await expect(async () => {
      const line = (await credits.boundingBox())!
      expect(line.y + line.height).toBeLessThanOrEqual((await list(page).boundingBox())!.y)
    }).toPass({ timeout: 5000 })
  }
  await credited()
  await handle.focus()
  await page.keyboard.press('ArrowUp')
  await credited()
  await page.keyboard.press('ArrowDown')
  await expect(handle).toHaveAttribute('aria-expanded', 'false')

  await peek.click()
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
  await expect(placeHeader(page, 'Thu Duc sports hall')).toBeFocused()
  await expect(peek).toHaveCount(0)
})

test('phone: the fan chip sits above the map attribution and the sheet', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-390', 'the chip moves above the sheet on phones')
  await signIn(page, `/vi/games?box=${RIVERSIDE}${TEAM}`)
  await page
    .getByRole('button', { name: vi('GamesMap.cluster.label', { count: 2, places: 2 }) })
    .click()
  const chip = page.locator('[data-fan-chip]').locator(':scope > *')
  await expect(chip).toBeVisible()
  const c = (await chip.boundingBox())!
  const attrib = (await page.locator('.map-credit').boundingBox())!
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
  await expect(empty).toContainText(vi('Lead.games.empty'))
  await expect(empty.getByRole('link', { name: vi('GamesMap.empty.zoomOut') })).toBeVisible()
  // The header's own (phones) steps back: one main button on a screen.
  await expect(list(page).locator('.btn-primary:visible')).toHaveCount(1)
  await expect(list(page).locator('.btn-primary:visible')).toBeInViewport({ ratio: 1 })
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
  // The city is the chosen area (ADR 0067): its code is in the address, and the map frames it.
  await expect(page).toHaveURL(/area=79/)
  await expect(page.locator('.map-marker').first()).toBeVisible()
})

test('a city chosen before the list of areas has arrived is still chosen', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/map/areas', async (route) => {
    await held
    await route.fallback()
  })
  await signIn(page, `/vi/games?box=${DA_NANG}`)
  await page.getByRole('combobox', { name: vi('GamesMap.search.label') }).click()
  await page
    .getByRole('option', { name: new RegExp(vi('SeoPages.provinces.ho-chi-minh-city')) })
    .click()
  release()
  await expect(page).toHaveURL(/area=79/)
})

test('a city chosen while the map still loads stays chosen', async ({ page }) => {
  // The map's first look around is late: it must not search over what the player chose.
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await signIn(page, `/vi/games?box=${DA_NANG}`)
  await page.route('https://tiles.openfreemap.org/**', async (route) => {
    await held
    await route.fallback()
  })
  await page.reload()
  await page.getByRole('combobox', { name: vi('GamesMap.search.label') }).click()
  await page
    .getByRole('option', { name: new RegExp(vi('SeoPages.provinces.ho-chi-minh-city')) })
    .click()
  release()
  await expect(page.locator('.map-marker').first()).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(page).toHaveURL(/area=79/)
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
  await page.locator('#games-list-list').locator('a, button').first().focus()
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
  await expectNoSeriousA11yViolations(page)
})

test('a place at the edge of the view opens clear of everything drawn over the map', async ({
  page,
}) => {
  // The Thu Duc hall sits on the box's northern edge: the camera frames it below the search.
  const edge = [10.8405, 106.764, 10.8512, 106.776].map((v) => v.toFixed(4)).join(',')
  await signIn(page, `/vi/games?box=${edge}${TEAM}`)
  const hall = pin(page, 'Thu Duc sports hall')
  await expect(hall).toBeVisible()
  const at = (await hall.boundingBox())!
  const over = [
    page.getByRole('combobox', { name: vi('GamesMap.search.label') }).locator('xpath=..'),
    page.getByRole('group', { name: vi('GamesMap.controls.label') }),
    ...(page.viewportSize()!.width < 1024
      ? [list(page)]
      : [page.getByRole('navigation', { name: vi('GamesMap.days.label') })]),
  ]
  for (const el of over) {
    await expect(el).toBeVisible()
    expect(overlaps(at, (await el.boundingBox())!)).toBe(false)
  }
})

test('desktop: moving the map past what was loaded offers to search there, in the list header', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-1440', 'phones show it over the map')
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  const map = page.getByRole('region', { name: vi('GamesMap.mapLabel') })
  await expect(pin(page, 'Thu Duc sports hall')).toBeVisible()
  // At rest the count is only announced (the list header says it); nothing sits over the pins.
  await expect(map.getByText(viRe('GamesMap.inView', { count: 2 }))).toBeHidden()
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  // From empty map on the left (the pin is in the middle), far to the right.
  await page.mouse.move(box.x + 120, box.y + box.height * 0.6)
  await page.mouse.down()
  await page.mouse.move(box.x + 720, box.y + box.height * 0.6 - 200, { steps: 12 })
  await page.mouse.up()
  await expect(list(page).getByRole('button', { name: vi('GamesMap.searchArea') })).toBeVisible()
  await expect(map.getByRole('button', { name: vi('GamesMap.searchArea') })).toHaveCount(0)
})

test('games one by one: the rail, the cards and the map stay on the same game; Back undoes it', async ({
  page,
}) => {
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  await pin(page, 'Thu Duc sports hall').click()
  const rail = page.getByRole('group', { name: vi('GamesMap.deck.times') })
  const games = rail.locator('[data-game]')
  await expect(games).toHaveCount(2)
  const pressed = rail.locator('[aria-pressed="true"]')
  const card = page.locator('.carousel > [aria-current]')
  const inStep = async () => {
    const id = await pressed.getAttribute('data-game')
    await expect(card).toHaveAttribute('data-card', id!)
    return id
  }
  await expect(pressed).toHaveCount(1)
  const first = await inStep()
  // The chosen place wears its name.
  const name = page.locator('.map-marker [data-named]')
  await expect(name).toHaveText('Thu Duc sports hall')

  // The arrow keys go from game to game.
  // Opening the place moves focus to its name first.
  await expect(placeHeader(page, 'Thu Duc sports hall')).toBeFocused()
  await pressed.focus()
  await page.keyboard.press('ArrowRight')
  await expect(games.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(games.nth(1)).toBeFocused()
  const second = await inStep()
  expect(second).not.toBe(first)

  // A swipe chooses the card it stops on.
  await page.waitForTimeout(600)
  await page.locator('.carousel').evaluate((el) => el.scrollTo({ left: 0, behavior: 'instant' }))
  await expect(games.first()).toHaveAttribute('aria-pressed', 'true')
  expect(await inStep()).toBe(first)
  await expectNoSeriousA11yViolations(page)

  await list(page)
    .getByRole('button', { name: vi('GamesMap.place.back') })
    .click()
  await expect(rail).toHaveCount(0)
  await expect(name).toHaveCount(0)
  await expectInView(page, 2)
})

test('a sport of the area opens its games; choosing one flies to its place, Back flies home', async ({
  page,
}) => {
  await signIn(page, `/vi/games?box=${GO_VAP}`)
  await expect(pin(page, 'Go Vap community pitch')).toBeVisible()
  await openList(page)
  const zoomed = page.getByRole('button', { name: vi('GamesMap.whole') })
  const band = list(page).locator('.deck-band').first()
  const sport = await band.getAttribute('data-sport')
  await band.click()
  await expect(list(page).getByRole('heading', { level: 2 }).first()).toHaveText(
    vi(`Sports.${sport}`),
  )
  await page.locator('.rail [data-game]').first().click()
  await expect(page.locator('.map-marker [data-named]')).toHaveText('Go Vap community pitch')
  await list(page)
    .getByRole('button', { name: vi('GamesMap.place.back') })
    .click()
  await expect(band).toBeFocused()
  await expect(page.locator('.map-marker [data-named]')).toHaveCount(0)
  await expect(zoomed).toHaveCount(0)
})

test('the list the server drew stays on screen while the page starts', async ({ page }) => {
  // Watches every frame from the first paint; a gap would be a flash of empty list.
  await page.addInitScript(() => {
    const seen = { shown: false, gaps: 0 }
    Object.assign(window, { seen })
    const frame = () => {
      const n = document.querySelectorAll('main .deck-band').length
      if (n > 0) seen.shown = true
      else if (seen.shown) seen.gaps++
      requestAnimationFrame(frame)
    }
    frame()
  })
  await signIn(page, `/vi/games?box=${GO_VAP}${ME}`)
  await expect(pin(page, 'Go Vap community pitch')).toBeVisible()
  const seen = await page.evaluate(
    () => (window as unknown as { seen: { shown: boolean; gaps: number } }).seen,
  )
  expect(seen).toEqual({ shown: true, gaps: 0 })
})

test('a phone shows a whole game at once: time, free places, venue and levels over the bar', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile-390', 'a phone')
  // Every game of two sports, one press each: more than the usual time, and no scroll to wait for.
  test.slow()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page, '/vi/games')
  for (const sport of ['football', 'badminton']) {
    await openSport(page, sport)
    // The sports and the search lie under the sheet, out of reach for everybody.
    await expect(page.locator('.games-map-top')).toHaveAttribute('inert', '')
    const games = page.locator('.rail [data-game]')
    for (let i = 0; i < (await games.count()); i++) {
      const id = await games.nth(i).getAttribute('data-game')
      await games.nth(i).click()
      const card = page.locator(`.carousel > [data-card="${id}"][aria-current]`)
      const bar = page.locator('.join-dock')
      await expect(async () => {
        const over = (await bar.boundingBox())!.y
        const top = (await page.locator('#games-list-list').boundingBox())!.y
        for (const part of ['.court-kick', '.court-title', '.court-venue', '.levels']) {
          const b = (await card.locator(part).boundingBox())!
          expect(b.y, part).toBeGreaterThanOrEqual(top)
          expect(b.y + b.height, `${part} of ${id}`).toBeLessThanOrEqual(over + 1)
        }
      }).toPass({ timeout: 8000 })
    }
    await expectNoSeriousA11yViolations(page)
    await page.getByRole('button', { name: vi('GamesMap.place.back') }).click()
  }
})

test("the chosen game's action is on screen without scrolling, and its card scrolls whole above it", async ({
  page,
}, info) => {
  await signIn(page, '/vi/games')
  await openSport(page, 'badminton')
  // The last game is on a later day: the rail then names the day, its tallest state.
  await page.locator('.rail [data-game]').last().click()
  const item = page.locator('.carousel > [aria-current]')
  if (info.project.name !== 'desktop-1440') {
    // The sheet as it opens, not pulled up.
    await page.getByRole('button', { name: vi('GamesMap.sheet.handle') }).focus()
    await page.keyboard.press('ArrowDown')
  }
  // One action for the chosen game, in the bar at the list's lower edge; none on the cards.
  await expect(page.locator('.carousel .game-action').filter({ visible: true })).toHaveCount(0)
  const dock = page.locator('.join-dock .game-action')
  await expect(dock).toBeInViewport({ ratio: 1 })
  // The bar lies over nothing for good: at the end of the scroll the whole card is above it.
  await page
    .locator('#games-list-list')
    .evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }))
  const bar = page.locator('.join-dock')
  await expect(async () => {
    const [a, b] = [(await bar.boundingBox())!, (await item.locator('.court-card').boundingBox())!]
    expect(b.y + b.height).toBeLessThanOrEqual(a.y + 1)
  }).toPass()
})
