import { expect, test, type Page } from '@playwright/test'
import type { RouteInput, RouteView } from '@scm/contract'
import { expectNoSeriousA11yViolations } from './a11y'
import { CITY, PHU_NHUAN, QUIET } from './areas'
import { expectNoLines } from './calm'
import { openedGame, openList } from './map-list'
import { stubMapTiles } from './map-tiles'
import { msg, msgRe } from './messages'

// Areas by their real outline and the way to a pitch (ADR 0067). The outlines are the seed's squares
// (e2e/areas.ts); this server has no router, so a way that is found is stubbed here.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const viRe = (key: string, values?: Record<string, string | number>) => msgRe('vi', key, values)
const HALL = 'Phu Nhuan Hall'

const open = (page: Page, next: string) =>
  page.goto(`/api/test-auth?as=e2e_member&next=${encodeURIComponent(next)}`)
const heading = (page: Page, name: string) =>
  page
    .getByRole('region', { name: vi('GamesMap.listLabel') })
    .getByRole('heading', { level: 2, name, exact: true })
const picker = (page: Page) =>
  page.getByRole('dialog', { name: vi('GamesMap.area.picker.title'), exact: true })
const rows = (page: Page) => page.locator('main .game-list > li').filter({ visible: true })

/** The way from the ward's first game, pressed once the page listens. */
async function askWay(page: Page) {
  const directions = page.getByRole('button', { name: vi('GamesMap.trip.open') })
  const trip = page.getByRole('region', { name: vi('GamesMap.trip.to', { place: HALL }) })
  await openList(page)
  // The list is on screen before its script has loaded: a press that early does nothing.
  await expect(async () => {
    if ((await trip.count()) === 0) await directions.click({ timeout: 2000 })
    await expect(trip).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 20_000 })
  return trip
}

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0)

test.beforeEach(({ page }) => stubMapTiles(page))

test('a ward: only the games inside its border, its shape, its neighbours', async ({ page }) => {
  await open(page, `/vi/games?area=${PHU_NHUAN.code}`)
  await expect(heading(page, PHU_NHUAN.name)).toBeVisible()
  await expect(rows(page)).toHaveCount(3)
  for (const row of await rows(page).all()) await expect(row).toContainText(HALL)
  // The border in words too, for somebody who does not see the map.
  await expect(
    page.getByText(
      vi('GamesMap.area.drawn', {
        name: vi('GamesMap.area.kind.ward', { name: PHU_NHUAN.name }),
        beside: vi('GamesMap.area.kind.ward', { name: QUIET.name }),
      }),
    ),
  ).toBeAttached()
  await expect(page.getByRole('link', { name: '\u00a9 OpenStreetMap' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: vi('GamesMap.search.label') })).toHaveValue(
    vi('GamesMap.area.kind.ward', { name: PHU_NHUAN.name }),
  )
  await expectNoLines(page)
  await expectNoSeriousA11yViolations(page)
  await noSideScroll(page)
})

test('an area without games says so and leads on', async ({ page }) => {
  await open(page, `/vi/games?area=${QUIET.code}`)
  const empty = page.locator('.state[data-state="place"]')
  await expect(empty.getByRole('heading')).toHaveText(
    vi('States.empty.place', { area: QUIET.name }),
  )
  const create = empty.getByRole('link', { name: vi('States.empty.createHere') })
  await expect(create).toBeInViewport()
  if (page.viewportSize()!.width < 1024)
    await expect(async () => {
      const main = (await create.boundingBox())!
      const bar = (await page.locator('.bottom-nav').boundingBox())!
      expect(main.y + main.height).toBeLessThanOrEqual(bar.y)
    }).toPass({ timeout: 5000 })
  await expectNoSeriousA11yViolations(page)
  // "Here" is kept: the new game starts in this ward.
  await create.click()
  await expect(page).toHaveURL(new RegExp(`/games/new\\?area=${QUIET.code}$`))
  const form = await page.request.get(page.url())
  // The address the venue step opens with.
  expect(await form.text()).toMatch(new RegExp(`defaultAddress[^}]{0,8}${QUIET.name}, `))
})

test('a city, then a ward of it from the picker, by keyboard; Back undoes it', async ({ page }) => {
  await open(page, `/vi/games?area=${CITY}`)
  await expect(heading(page, vi('GamesMap.area.short.ho-chi-minh-city'))).toBeVisible()
  const choose = page.getByRole('button', { name: vi('GamesMap.area.choose'), exact: true })
  await expect(async () => {
    await choose.press('Enter')
    await expect(picker(page)).toBeVisible({ timeout: 1000 })
  }).toPass()
  const busy = picker(page).getByRole('region', { name: vi('GamesMap.area.picker.withGames') })
  await expect(busy.getByRole('link', { name: new RegExp(PHU_NHUAN.name) })).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await noSideScroll(page)
  // Typed without accents; the ward without games is found as well.
  await picker(page).getByRole('searchbox').fill('quiet')
  const found = picker(page).getByRole('link', { name: new RegExp(QUIET.name) })
  await expect(found).toBeVisible()
  await picker(page).getByRole('searchbox').fill('')
  await busy.getByRole('link', { name: new RegExp(PHU_NHUAN.name) }).press('Enter')
  await expect(page).toHaveURL(new RegExp(`area=${PHU_NHUAN.code}`))
  await expect(picker(page)).toHaveCount(0)
  // The keyboard is where the new area starts.
  await expect(heading(page, PHU_NHUAN.name)).toBeFocused()
  await page.goBack()
  await expect(heading(page, vi('GamesMap.area.short.ho-chi-minh-city'))).toBeVisible()
})

test('the search field clears the area; the address then holds a box again', async ({ page }) => {
  await open(page, `/vi/games?area=${PHU_NHUAN.code}`)
  const clear = page.getByRole('button', { name: vi('GamesMap.search.clearArea') })
  // On screen before its script has loaded, too.
  await expect(async () => {
    if ((await clear.count()) > 0) await clear.click({ timeout: 1000 })
    await expect(page).not.toHaveURL(/area=/, { timeout: 2000 })
  }).toPass({ timeout: 15_000 })
  await expect(heading(page, PHU_NHUAN.name)).toHaveCount(0)
})

test('an unknown area and an old box link still open the map', async ({ page }) => {
  await open(page, '/vi/games?area=99999')
  await expect(page.getByRole('region', { name: vi('GamesMap.listLabel') })).toBeVisible()
  await open(page, '/vi/games?box=10.7950,106.6700,10.8080,106.6900')
  await expect(page.locator('.map-marker').first()).toBeVisible()
})

test('the way to a pitch: how far, the roads, and back to the map as it was', async ({ page }) => {
  let asked: RouteInput | null = null
  await page.route('**/api/map/routes', (route) => {
    asked = route.request().postDataJSON() as RouteInput
    const view: RouteView = {
      metres: 5200,
      line: [
        [106.68, 10.803],
        [106.6787, 10.8011],
      ],
      roads: [
        { name: 'First Road', metres: 3000, turn: 'straight' },
        { name: 'Second Road', metres: 2200, turn: 'right' },
      ],
      to: { lat: 10.8011, lng: 106.6787 },
      attribution: { text: 'OSM', license: 'ODbL', url: 'https://www.openstreetmap.org/copyright' },
    }
    return route.fulfill({ json: view })
  })
  await open(page, `/vi/games?area=${PHU_NHUAN.code}`)
  const trip = await askWay(page)
  await expect(trip).toContainText('5,2 km')
  await expect(
    trip.getByRole('list', { name: vi('GamesMap.trip.roads') }).getByRole('listitem'),
  ).toHaveCount(2)
  // No position was shared: from the middle of the ward, and the panel says so.
  await expect(trip).toContainText(
    vi('GamesMap.trip.fromArea', {
      area: vi('GamesMap.area.kind.ward', { name: PHU_NHUAN.name }),
    }),
  )
  expect(asked!.from).toEqual({ lat: 10.803, lng: 106.68 })
  // What the organiser picked, and only that.
  await expect(trip.getByText(vi('GamesMap.trip.there.parking'))).toBeAttached()
  await expect(trip.getByText(vi('GamesMap.trip.there.water'))).toBeAttached()
  await expect(trip.getByText(vi('GamesMap.trip.there.shower'))).toHaveCount(0)
  const google = trip.getByRole('link', { name: vi('GamesMap.trip.google') })
  await expect(google).toHaveAttribute('href', /10\.8011/)
  await expect(google).not.toHaveAttribute('href', /origin|106\.68\b/)
  await expectNoSeriousA11yViolations(page)
  await noSideScroll(page)
  // Nothing about where the player is goes into the address.
  expect(new URL(page.url()).search).toBe(`?area=${PHU_NHUAN.code}`)
  await page.getByRole('button', { name: vi('GamesMap.trip.back') }).click()
  await expect(trip).toHaveCount(0)
  await expect(openedGame(page)).toContainText(HALL)
  // The phone's own Back closes it as well, and stays on the map.
  await askWay(page)
  await expect(trip).toBeVisible()
  await page.goBack()
  await expect(trip).toHaveCount(0)
  await expect(openedGame(page)).toBeVisible()
})

test('without a router there is no line, and Google Maps still leads there', async ({ page }) => {
  await open(page, `/vi/games?area=${PHU_NHUAN.code}`)
  const trip = await askWay(page)
  await expect(trip).toContainText(vi('GamesMap.trip.noRouter'))
  await expect(trip.getByRole('link', { name: vi('GamesMap.trip.google') })).toBeVisible()
  await expect(trip.getByRole('button', { name: viRe('Match.cta.join') }).first()).toBeVisible()
})

test('320 px, dark, reduced motion: the ward, the picker and the way fit', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile-390', 'a narrow phone')
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
  await open(page, `/en/games?area=${PHU_NHUAN.code}`)
  await expect(page.getByRole('heading', { name: PHU_NHUAN.name })).toBeVisible()
  await noSideScroll(page)
  await expectNoSeriousA11yViolations(page)
  await expect(async () => {
    await page.locator('main [data-game]').first().click({ timeout: 1000 })
    await expect(openedGame(page)).toBeVisible({ timeout: 1000 })
  }).toPass()
  await page.getByRole('button', { name: msg('en', 'GamesMap.trip.open') }).click()
  await expect(page.getByText(msg('en', 'GamesMap.trip.noRouter'))).toBeVisible()
  await noSideScroll(page)
  await expectNoSeriousA11yViolations(page)
})
