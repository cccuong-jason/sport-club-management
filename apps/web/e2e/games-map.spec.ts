import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { expectNoLines } from './calm'
import { stubMapTiles } from './map-tiles'
import { msg, msgRe } from './messages'
import { cardTextContrast } from './card-contrast'
import {
  chooseGame,
  closeList,
  listedCards,
  openedGame,
  openList,
  openSport,
  sportDock,
} from './map-list'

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
/** The list's heading says how many games the map shows. */
const expectInView = (page: Page, count: number) =>
  expect(list(page).getByRole('heading', { level: 2 }).first()).toHaveText(
    vi('GamesMap.header.here', { count, plus: '' }),
  )
/** The one open game, at this place. */
const openAt = (page: Page, venue: string) => openedGame(page).filter({ hasText: venue })
const pin = (page: Page, venue: string) =>
  page.getByRole('button', { name: new RegExp(`^${venue}`) })
const filtersButton = (page: Page) =>
  list(page).getByRole('button', { name: new RegExp(`^${vi('GamesMap.filters.open')}`) })
const filtersSheet = (page: Page) =>
  page.getByRole('dialog', { name: vi('GamesMap.filters.title') })
/** The finger is on the last pixel: nothing of `el` is cut off or under something else. */
const uncovered = (el: Locator) =>
  el.evaluate((node) => {
    const r = node.getBoundingClientRect()
    return [
      [r.left + r.width / 2, r.top + 3],
      [r.left + r.width / 2, r.bottom - 3],
    ].every(([x, y]) => {
      const hit = document.elementFromPoint(x!, y!)
      return hit !== null && (node.contains(hit) || hit.contains(node))
    })
  })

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
  // Its soonest game is open in the list, and only that one.
  await expect(openAt(page, 'Thu Duc sports hall')).toBeFocused()
  await expect(openedGame(page)).toHaveCount(1)
  // The open place stays on the map, clear of the sheet on a phone.
  await page.waitForTimeout(600)
  const at = (await hall.boundingBox())!
  if (page.viewportSize()!.width < 1024) {
    expect(at.y + at.height).toBeLessThanOrEqual((await list(page).boundingBox())!.y)
  }
  await expectNoLines(page)
  await expectNoSeriousA11yViolations(page)
  expect(await cardTextContrast(page, '.map-marker')).toEqual([])

  await expectInView(page, 2)
  await noHorizontalScroll(page)
})

test('a captain has three views of the same places: all, per person, team', async ({ page }) => {
  const who = page.getByRole('navigation', { name: vi('Games.filters.who') })
  const view = async (name: 'forAll' | 'forMe' | 'forTeam') => {
    await filtersButton(page).click()
    await who.getByRole('link', { name: vi(`Games.filters.${name}`) }).click()
    await expect(filtersSheet(page)).toBeHidden()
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
  await filtersButton(page).click()
  const who = page.getByRole('navigation', { name: vi('Games.filters.who') })
  await expect(who.getByRole('link')).toHaveText([
    vi('Games.filters.forAll'),
    vi('Games.filters.forMe'),
    vi('Games.filters.forTeam'),
  ])
  await expect(who.getByRole('link', { name: vi('Games.filters.forAll') })).toHaveAttribute(
    'aria-current',
    'true',
  )
  await expectInView(page, 2)
  await expect(pin(page, 'Thu Duc sports hall')).toBeVisible()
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
  await expect(openAt(page, 'Saigon Riverside court 2')).toBeVisible()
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

test('the dock and the days filter the map and the list and keep the view', async ({ page }) => {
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

  // Today has no game here: the empty state lets go of everything chosen.
  await list(page)
    .getByRole('navigation', { name: vi('GamesMap.days.label') })
    .getByRole('link', { name: vi('GamesMap.days.today') })
    .click()
  await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/)
  await expectInView(page, 0)
  await list(page)
    .getByRole('link', { name: vi('States.empty.seeAll') })
    .click()
  await expect(page).not.toHaveURL(/day=|sport=|level=/)
  await expect(list(page).locator('.state')).toHaveCount(0)
})

test('the list header is one line; the filters open before any script has loaded', async ({
  page,
}) => {
  // The page's scripts never arrive: the browser opens and closes the sheet itself.
  let scripts = false
  await page.route('**/_next/static/**/*.js', (route) =>
    scripts ? route.fallback() : route.abort(),
  )
  await signIn(page, `/vi/games?box=${GO_VAP}${ME}`)
  const header = list(page).getByRole('heading', { level: 2 }).first()
  await expectInView(page, 1)
  expect((await header.boundingBox())!.height).toBeLessThan(40)

  const button = filtersButton(page)
  const sheet = filtersSheet(page)
  await button.click()
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: vi('GamesMap.filters.close') }).click()
  await expect(sheet).toBeHidden()

  scripts = true
  await page.reload()
  await button.click()
  // Every day of the two weeks, and whose games.
  await expect(
    sheet.getByRole('navigation', { name: vi('GamesMap.days.label') }).getByRole('link'),
  ).toHaveCount(15)
  await expectNoSeriousA11yViolations(page)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(button).toBeFocused()
  // A filter that only the sheet shows is said on its button.
  await expect(button).toHaveAccessibleName(new RegExp(vi('GamesMap.filters.active', { count: 1 })))
})

test('phone: the sheet stands half open with a whole game; its button brings the rest', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile-390', 'the sheet is a phone layout')
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  const handle = page.getByRole('button', { name: vi('GamesMap.sheet.handle') })
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
  const row = listedCards(page).first()
  await expect(openedGame(page)).toHaveCount(0)
  // Wholly on screen, above the bar of places.
  await expect(async () => expect(await uncovered(row)).toBe(true)).toPass({ timeout: 5000 })
  await expectNoLines(page)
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
  await page.keyboard.press('ArrowDown')
  await credited()
  // Low, then by the button alone: half, and full with the first game open.
  await handle.click()
  await handle.click()
  await expect(openAt(page, 'Thu Duc sports hall')).toBeVisible()
  await expect(page.locator('.sport-dock')).toHaveAttribute('inert', '')
  // The search stays in reach.
  await expect(async () => {
    const field = (await page
      .getByRole('combobox', { name: vi('GamesMap.search.label') })
      .boundingBox())!
    expect(field.y + field.height).toBeLessThanOrEqual((await list(page).boundingBox())!.y)
  }).toPass({ timeout: 5000 })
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

test('only games without a place on the map: the list begins with them, and nothing says none', async ({
  page,
}) => {
  await signIn(page, `/vi/games?box=${DA_NANG}`)
  const apart = list(page).getByRole('region', { name: vi('GamesMap.elsewhere') })
  const games = apart.locator('.game-item')
  await expect(games.first()).toBeInViewport()
  const heading = list(page).getByRole('heading', { level: 2 })
  await expect(heading).toHaveText(vi('GamesMap.header.apart', { count: await games.count() }))
  await expect(heading).toBeInViewport()
  await expect(list(page).locator('.state')).toHaveCount(0)
  for (const none of [vi('States.empty.games'), vi('GamesMap.header.here', { count: 0, plus: '' })])
    await expect(list(page)).not.toContainText(none)
  await expectNoSeriousA11yViolations(page)
})

test('no games at all: one line and one way on, above the lower bar', async ({ page }) => {
  // Runs no team, so the matches without a place are not in their list either.
  await signIn(page, `/vi/games?box=${DA_NANG}`, 'e2e_player')
  // The picture says it; the small title is only read aloud.
  const heading = list(page).getByRole('heading', { level: 2 })
  await expect(heading).toHaveText(vi('GamesMap.header.here', { count: 0, plus: '' }))
  expect((await heading.boundingBox())!.width).toBeLessThanOrEqual(1)
  await expect(list(page).getByRole('region', { name: vi('GamesMap.elsewhere') })).toHaveCount(0)
  const empty = list(page).locator('.state[data-state="games"]')
  await expect(empty.getByRole('heading')).toHaveText(vi('States.empty.games'))
  const create = empty.getByRole('link')
  await expect(create).toHaveAttribute('href', '/vi/games/new')
  // The header's own (phones) steps back: one main button on a screen.
  await expect(list(page).locator('.list-header .btn:visible')).toHaveCount(0)
  await expect(async () => expect(await uncovered(create)).toBe(true)).toPass()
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
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
  await handle.focus()
  // Half, full, and round to low.
  await page.keyboard.press('Enter')
  await expect(openedGame(page)).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(handle).toHaveAttribute('aria-expanded', 'false')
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
    list(page),
    sportDock(page),
  ]
  for (const el of over) {
    await expect(el).toBeVisible()
    expect(overlaps(at, (await el.boundingBox())!)).toBe(false)
  }
})

test('desktop: moving the map past what was loaded offers to search there', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-1440', 'phones show it over the map')
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  const map = page.getByRole('region', { name: vi('GamesMap.mapLabel') })
  await expect(pin(page, 'Thu Duc sports hall')).toBeVisible()
  // At rest the count is only announced (the list header says it); nothing sits over the pins.
  await expect(map.getByText(viRe('GamesMap.inView', { count: 2 }))).toHaveClass('sr-only')
  const box = (await page.locator('.maplibregl-canvas').boundingBox())!
  // From empty map beside the dock, far to the right.
  await page.mouse.move(box.x + 180, box.y + box.height * 0.8)
  await page.mouse.down()
  await page.mouse.move(box.x + 880, box.y + box.height * 0.8 - 300, { steps: 12 })
  await page.mouse.up()
  const again = page.getByRole('button', { name: vi('GamesMap.searchArea') })
  await expect(again).toBeVisible()
  expect(overlaps((await again.boundingBox())!, (await list(page).boundingBox())!)).toBe(false)
})

test('a row and a pin open their game and close the other; the way back is on the map', async ({
  page,
}) => {
  await signIn(page, `/vi/games?box=${THU_DUC}${TEAM}`)
  await expect(pin(page, 'Thu Duc sports hall')).toBeVisible()
  await openList(page)
  // Under it stand the games without a place on the map, in a list of their own.
  const inView = list(page).locator('.game-list').first().locator(':scope > li')
  await expect(inView).toHaveCount(2)
  const first = await openedGame(page).getAttribute('data-card')
  // From the keyboard: the row becomes the open game, and the keyboard is on it.
  const row = inView.locator('[data-game]')
  await expect(row).toHaveCount(1)
  await row.focus()
  await page.keyboard.press('Enter')
  await expect(openedGame(page)).toBeFocused()
  expect(await openedGame(page).getAttribute('data-card')).not.toBe(first)
  await expect(openedGame(page)).toHaveCount(1)
  await expect(inView).toHaveCount(2)
  // The map went to its place, which wears its name.
  const name = page.locator('.map-marker [data-named]')
  await expect(name).toHaveText('Thu Duc sports hall')
  await expect(page.getByRole('button', { name: vi('GamesMap.searchArea') })).toHaveCount(0)
  // "Create a game" stands once on the page: in the list's line on a phone, else in the top bar.
  await expect(
    page.getByRole('link', { name: vi('GamesMap.create'), exact: true }).filter({ visible: true }),
  ).toHaveCount(1)
  await expectNoSeriousA11yViolations(page)

  // The map as it was, by its own button.
  await closeList(page)
  await page.getByRole('button', { name: vi('GamesMap.whole') }).click()
  await expect(name).toHaveCount(0)
  await expectInView(page, 2)
  // The pin opens the soonest again.
  await pin(page, 'Thu Duc sports hall').click()
  await expect(openedGame(page)).toHaveAttribute('data-card', first!)
})

test('the list the server drew stays on screen while the page starts', async ({ page }) => {
  // Watches every frame from the first paint; a gap would be a flash of empty list.
  await page.addInitScript(() => {
    const seen = { shown: false, gaps: 0 }
    Object.assign(window, { seen })
    const frame = () => {
      const n = document.querySelectorAll('main .game-list > li').length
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

test('a phone shows a whole open game: time, places, venue, levels and its buttons', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile-390', 'a phone')
  test.slow()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page, '/vi/games')
  for (const sport of ['football', 'badminton']) {
    await openSport(page, sport)
    for (const li of await listedCards(page).all()) {
      const opened = await chooseGame(page, li)
      await expect(async () => expect(await uncovered(opened)).toBe(true)).toPass({ timeout: 8000 })
    }
    await expectNoSeriousA11yViolations(page)
  }
})

for (const [name, project, width, height] of [
  ['a low window', 'desktop-1440', 1280, 640],
  ['a laptop', 'desktop-1440', 1440, 700],
  ['a phone', 'mobile-390', 390, 844],
  ['a small phone', 'mobile-390', 360, 640],
] as const)
  test(`${name}, ${width}x${height}: the last game and the last sport can be reached`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== project, 'its own size')
    await page.setViewportSize({ width, height })
    await signIn(page, '/vi/games')
    const dock = sportDock(page)
    await expect(page.locator('.map-marker').first()).toBeVisible()
    if (width < 1024) await dock.getByRole('button', { name: viRe('GamesMap.sports.more') }).click()
    const last = dock.locator('li a').last()
    await last.scrollIntoViewIfNeeded()
    await expect(async () => expect(await uncovered(last)).toBe(true)).toPass({ timeout: 5000 })
    // The dock stays on the map: over the credits, and beside the list.
    const box = (await page.locator('.sport-dock').boundingBox())!
    expect(overlaps(box, (await page.locator('.map-credit').boundingBox())!)).toBe(false)
    expect(overlaps(box, (await list(page).boundingBox())!)).toBe(false)
    await noHorizontalScroll(page)

    await openList(page)
    const more = list(page).getByRole('button', { name: vi('GamesMap.loadMore'), exact: true })
    await expect(async () => {
      if (await more.isVisible()) await more.click({ timeout: 1000 })
      await expect(more).toHaveCount(0, { timeout: 1000 })
    }).toPass()
    const game = listedCards(page).last()
    await game.scrollIntoViewIfNeeded()
    await expect(async () => expect(await uncovered(game)).toBe(true)).toPass({ timeout: 5000 })
    const opened = await chooseGame(page, game)
    const action = opened.locator('.game-action')
    await action.scrollIntoViewIfNeeded()
    await expect(async () => expect(await uncovered(action)).toBe(true)).toPass({ timeout: 5000 })
  })

test('the game open at the start is the first with a place left; the order stays', async ({
  page,
}) => {
  await signIn(page, '/vi/games')
  await openList(page)
  await expect(openedGame(page)).toHaveCount(1)
  const items = list(page).locator('.game-list').first().locator(':scope > li:visible')
  const said = await items.allTextContents()
  const at = await items.evaluateAll((all) => all.findIndex((li) => li.matches('.game-opened')))
  const full = (text: string) =>
    text.includes(vi('Match.status.full')) || text.includes(vi('Match.status.locked'))
  expect(said.slice(0, at).filter((text) => !full(text))).toEqual([])
  if (said.some((text) => !full(text))) expect(full(said[at]!)).toBe(false)
})

test('a row stands around the middle of its ball', async ({ page }) => {
  await signIn(page, '/vi/games')
  await openList(page)
  await expect(openedGame(page)).toHaveCount(1)
  const off = await list(page)
    .locator('.game-item:visible')
    .evaluateAll((rows) =>
      rows.flatMap((row) => {
        const middle = (css: string) => {
          const boxes = [...row.querySelectorAll(css)]
            .map((e) => e.getBoundingClientRect())
            .filter((r) => r.height > 0)
          return (
            (Math.min(...boxes.map((r) => r.top)) + Math.max(...boxes.map((r) => r.bottom))) / 2
          )
        }
        const ball = middle('.game-item-ball')
        return [middle('.game-item-when, .game-item-place'), middle('.game-item-left')].filter(
          (y) => !(Math.abs(y - ball) <= 1),
        )
      }),
    )
  expect(off).toEqual([])
})

test('large text: the page keeps its width, and the sheet still shows a game', async ({ page }) => {
  await page.addInitScript(() =>
    addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = '20px')),
  )
  await signIn(page, '/vi/games')
  await expect(page.locator('.map-marker').first()).toBeVisible()
  await noHorizontalScroll(page)
  await expect(listedCards(page).first()).toBeInViewport({ ratio: 0.6 })
  await openList(page)
  const action = openedGame(page).locator('.game-action')
  await action.scrollIntoViewIfNeeded()
  await expect(async () => expect(await uncovered(action)).toBe(true)).toPass({ timeout: 5000 })
})
