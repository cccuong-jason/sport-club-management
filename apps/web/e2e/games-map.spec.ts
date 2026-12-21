import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { stubMapTiles } from './map-tiles'
import { msg, msgRe } from './messages'
import { nightTextContrast } from './night-contrast'

// The map-first Games page (ADR 0055). Copy comes from the messages files; places from the
// seed. The map's tiles are stubbed, so nothing here depends on OpenFreeMap being up.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const viRe = (key: string, values?: Record<string, string | number>) => msgRe('vi', key, values)

async function signIn(page: Page, next: string) {
  await page.goto(`/api/test-auth?as=e2e_admin&next=${encodeURIComponent(next)}`)
}

const box = (lat: number, lng: number, half = 0.006) =>
  [lat - half, lng - half, lat + half, lng + half].map((v) => v.toFixed(4)).join(',')
// Seed places (e2e/seed.ts, "Games map").
const THU_DUC = box(10.851, 106.77)
const DISTRICT_7 = box(10.731, 106.72)
const DA_NANG = box(16.06, 108.22, 0.02)
// A team match and a game paid per player at one pitch; a game-only place (ADR 0053).
const GO_VAP = box(10.841, 106.655)
const AN_PHU = box(10.801, 106.735)

const list = (page: Page) => page.getByRole('region', { name: vi('GamesMap.listLabel') })
/** Games in the map's view (games with no place are listed apart, after them). */
const inView = (page: Page) =>
  list(page).locator('li[data-pin-key]:not([hidden])').getByRole('article')
const pin = (page: Page, venue: string) =>
  page.getByRole('button', { name: new RegExp(`^${venue}`) })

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
  const url = `/vi/games?box=${THU_DUC}`
  await signIn(page, url)
  await expect(page.getByRole('heading', { level: 1, name: viRe('Games.title') })).toBeVisible()

  // Without the map: the games are in the HTML.
  const html = await (await page.request.get(url)).text()
  expect(html).toContain('Binh Thanh Hoops')
  expect(html).toContain('Phu Nhuan Shuttlers')

  const cards = inView(page)
  await expect(cards).toHaveCount(2)
  await expect(list(page)).toContainText(vi('GamesMap.inView', { count: 2 }))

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
  await expectNoSeriousA11yViolations(page)
  // Pins and the popup are Floodlight night objects in both themes: AA on what is drawn.
  expect(await nightTextContrast(page, '.scm-popup')).toEqual([])
  expect(await nightTextContrast(page, '.maplibregl-marker')).toEqual([])

  // "View games" moves focus to the place's first game in the list.
  await popup.getByRole('button', { name: vi('GamesMap.popup.view') }).click()
  await expect(page.locator('[data-pin-key] :focus')).toHaveCount(1)
  await popup.getByRole('button', { name: vi('GamesMap.popup.close') }).click()
  await expect(popup).toHaveCount(0)
  await noHorizontalScroll(page)
})

test('games paid per player share the pins: one pin per place, the popup opens the game', async ({
  page,
}) => {
  await signIn(page, `/vi/games?box=${GO_VAP}`)
  const cards = inView(page)
  await expect(cards).toHaveCount(2)
  // Soonest first: the game (its ticket card leads to its page), then the team match.
  await expect(cards.first().getByRole('link', { name: viRe('Match.viewGame') })).toBeAttached()
  await expect(cards.nth(1).getByRole('link', { name: viRe('Match.viewGame') })).toHaveCount(0)

  // One pin with both counts; its label and the legend name the per-player game.
  const place = pin(page, 'Go Vap community pitch')
  const label = vi('GamesMap.pin.label', { venue: 'Go Vap community pitch', count: 2, when: '@' })
  await expect(place).toHaveAccessibleName(new RegExp(`^${label.split('@')[0]}`))
  await expect(place).toHaveAccessibleName(viRe('GamesMap.pin.perPlayer', { count: 1 }))
  await expect(list(page).getByRole('list', { name: vi('GamesMap.legend.label') })).toContainText(
    vi('GamesMap.legend.perPlayer'),
  )

  await place.click()
  const popup = page.getByRole('dialog', { name: 'Go Vap community pitch' })
  await expect(popup).toContainText(vi('GamesMap.popup.here', { count: 2 }))
  await expect(popup).toContainText(vi('GamesMap.popup.placesLeft', { count: 10 }))
  await expect(popup).toContainText(vi('GamesMap.popup.ticket'))
  await expectNoSeriousA11yViolations(page)
  expect(await nightTextContrast(page, '.scm-popup')).toEqual([])
  expect(await nightTextContrast(page, '.maplibregl-marker')).toEqual([])

  await popup.getByRole('link', { name: vi('GamesMap.popup.openGame') }).click()
  await expect(page).toHaveURL(/\/vi\/games\/[0-9a-f-]{36}$/)
  await expect(page.locator('main')).toContainText('Go Vap community pitch')
})

test('a place with games paid per player only carries the ticket mark', async ({ page }) => {
  await signIn(page, `/vi/games?box=${AN_PHU}`)
  const perPlayer = viRe('GamesMap.pin.perPlayer', { count: 1 })
  await expect(pin(page, 'An Phu pickleball courts')).toHaveAccessibleName(perPlayer)
  // Its neighbour 300 m away has a team match only.
  await expect(pin(page, 'Thao Dien pickleball courts')).not.toHaveAccessibleName(perPlayer)
})

test('a place whose next game closes soon says so on its pin', async ({ page }) => {
  await signIn(page, `/vi/games?box=${DISTRICT_7}`)
  await expect(pin(page, 'District 7 tennis courts')).toHaveAccessibleName(
    new RegExp(vi('GamesMap.pin.closing')),
  )
})

test('sport chips and days filter the map and the list and keep the view', async ({
  page,
}, info) => {
  await signIn(page, `/vi/games?box=${THU_DUC}`)
  const cards = inView(page)
  await expect(cards).toHaveCount(2)

  await page
    .getByRole('navigation', { name: vi('GamesMap.sports.label') })
    .getByRole('link', { name: vi('Sports.basketball') })
    .click()
  await expect(page).toHaveURL(/sport=basketball/)
  await expect(page).toHaveURL(/box=/)
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('Binh Thanh Hoops')

  // Today has no game here: the empty state offers the way out.
  if (info.project.name === 'desktop-1440') {
    await page
      .getByRole('navigation', { name: vi('GamesMap.days.label') })
      .getByRole('link', { name: vi('GamesMap.days.today') })
      .click()
  } else {
    await list(page)
      .getByRole('combobox', { name: vi('GamesMap.days.label') })
      .selectOption({ index: 1 })
  }
  await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/)
  await expect(cards).toHaveCount(0)
  await list(page)
    .getByRole('link', { name: vi('GamesMap.empty.allDays') })
    .click()
  await expect(page).not.toHaveURL(/day=/)
  await expect(cards).toHaveCount(1)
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
  await signIn(page, `/vi/games?box=${THU_DUC}`)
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
  await list(page).getByRole('article').first().getByRole('link').first().focus()
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
  await expectNoSeriousA11yViolations(page)
})
