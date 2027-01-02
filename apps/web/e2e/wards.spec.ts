import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { MEET_SPORT, MEET_VENUES, PHU_NHUAN, QUIET } from './areas'
import { expectNoLines, expectTouchTargets } from './calm'
import { ARCHIPELAGOS } from '../src/lib/islands'
import { msg } from './messages'

// "My map" and a fair meeting point (ADR 0077), on the seed's squares. This server has no router, so
// the meeting point answers in straight distances.
const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const ward = (name: string) => vi('GamesMap.area.kind.ward', { name })

const open = (page: Page, as: string, next: string) =>
  page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
const sideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Hosts other than ours that the page asked. */
function others(page: Page) {
  const seen = new Set<string>()
  page.on('request', (r) => {
    const { hostname, protocol } = new URL(r.url())
    if (protocol.startsWith('http') && hostname !== 'localhost') seen.add(hostname)
  })
  return seen
}

test('my map: the wards really played in, their games, and nobody else can keep it', async ({
  page,
}) => {
  const seen = others(page)
  await open(page, 'e2e_walker', '/vi/games/mine')
  await page
    .getByRole('navigation', { name: vi('Shell.sectionsLabel') })
    .getByRole('link', { name: vi('Shell.sections.map') })
    .click()
  await expect(page.getByRole('heading', { level: 1, name: vi('MyMap.title') })).toBeVisible()
  // Seven played, one of them at a venue nobody can place.
  await expect(
    page.getByText(vi('Lead.map.lead', { games: 6, wards: 2, kind: 'ward' })),
  ).toBeVisible()
  await expect(page.locator('.flat-map canvas')).toBeVisible()
  await expect(page.getByRole('region', { name: vi('MyMap.without') })).toBeVisible()

  const phuNhuan = page.getByRole('button', { name: new RegExp(`^${ward(PHU_NHUAN.name)}`) })
  await expect(phuNhuan).toContainText(vi('MyMap.games', { count: 5 }))
  await expect(page.getByRole('button', { name: new RegExp(`^${ward(QUIET.name)}`) })).toBeVisible()
  await phuNhuan.press('Enter')
  await expect(page.locator('#ward-games').getByRole('link')).toHaveCount(5)
  // A ward says where somebody lives: it is in no address.
  expect(page.url()).toMatch(/\/games\/mine\/map$/)
  expect([...seen]).toEqual([])

  await expectNoLines(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
  expect(await sideScroll(page)).toBeLessThanOrEqual(0)

  const res = await page.request.get('/vi/games/mine/map')
  expect(res.headers()['cache-control']).toMatch(/private.*no-store|no-store.*private/)
})

test('the plain map names Hoang Sa and Truong Sa as Vietnam (ADR 0097)', async ({ page }) => {
  for (const locale of ['vi', 'en'] as const) {
    await page.goto(`/api/test-auth?as=e2e_member&next=/${locale}/games/mine/map`)
    await expect(page.locator('.flat-map-islands')).toHaveText(
      ARCHIPELAGOS.map((a) => a.name[locale]),
    )
  }
})

test('my map before the first game leads to one', async ({ page }) => {
  await open(page, 'e2e_stay_home', '/vi/games/mine/map')
  await expect(page.getByRole('heading', { level: 1, name: vi('MyMap.title') })).toBeVisible()
  await expect(page.getByText(vi('Lead.map.empty'))).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('link', { name: vi('MyMap.findGame') }).click()
  await expect(page).toHaveURL(/\/vi\/games(\?|$)/)
})

test('a meeting point by keyboard from the lists, then a game at that venue', async ({ page }) => {
  const seen = others(page)
  const asked: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/api/map/meeting-points')) asked.push(r.postData() ?? '')
  })
  await open(page, 'e2e_walker', '/vi/venues')
  await page.getByRole('link', { name: vi('Shell.tabs.mapMeet') }).click()
  await expect(page.getByRole('heading', { level: 1, name: vi('Meeting.title') })).toBeVisible()
  await expect(page.locator('.flat-map canvas')).toBeVisible()
  await page.getByRole('combobox', { name: vi('Meeting.sport') }).selectOption(MEET_SPORT)
  const choose = async (who: string, name: string, area: string) => {
    await page
      .locator('.meet-people')
      .getByRole('button', { name: new RegExp(`^${who}`) })
      .press('Enter')
    const dialog = page.getByRole('dialog', { name: vi('Meeting.picker.title') })
    await dialog.getByRole('textbox', { name: vi('Meeting.picker.name') }).fill(name)
    await dialog.getByRole('button', { name: ward(area) }).press('Enter')
    await expect(dialog).toHaveCount(0)
  }
  await choose(vi('Meeting.shirt.1'), 'Khoa', PHU_NHUAN.name)
  await expect(page.getByText(vi('Lead.meet.lead'))).toBeVisible()
  await choose(vi('Meeting.shirt.2'), 'Linh', QUIET.name)

  const card = page.locator('.meet-card')
  await expect(card.getByRole('heading', { name: MEET_VENUES[0] })).toBeVisible()
  await expect(card.locator('.lead')).toContainText(/\d km/)
  await expect(card.getByText(/\d ph\u00fat/)).toHaveCount(0)
  await expect(card).toContainText(MEET_VENUES[1]!)
  await expect(card).toContainText(MEET_VENUES[2]!)
  await expect(card).not.toContainText('Rumoured')
  expect(asked.join()).toContain(PHU_NHUAN.code)
  expect(asked.join()).not.toMatch(/Khoa|Linh/)
  expect([...seen]).toEqual([])
  await expect(page.locator('.shirt-mark')).toHaveCount(2)
  await expectNoLines(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
  expect(await sideScroll(page)).toBeLessThanOrEqual(0)

  await page
    .locator('.dock')
    .getByRole('link', { name: vi('Meeting.create') })
    .click()
  // The game's venue is its third step: the listed one, with its map and no address to write.
  const next = async (step: string) => {
    await page.locator('.dock').getByRole('button').last().click()
    await expect(
      page.getByRole('heading', { level: 1, name: vi(`GameForm.title.${step}`) }),
    ).toBeVisible()
  }
  // The first step is there, so that "Next" is the form's own and not a button of the page before.
  await expect(
    page.getByRole('heading', { level: 1, name: vi('GameForm.title.sport') }),
  ).toBeVisible()
  await next('when')
  await next('where')
  const venue = page.getByLabel(vi('GameForm.venueSearch'), { exact: true })
  const address = page.getByLabel(vi('GameForm.venueAddress'))
  const chosen = page.getByRole('region', { name: MEET_VENUES[0]! })
  await expect(venue).toHaveValue(MEET_VENUES[0]!)
  await expect(chosen).toBeVisible()
  await expect(address).toHaveCount(0)
  // Another name is another place.
  await venue.fill('My own court')
  await expect(chosen).toHaveCount(0)
  await expect(address).toBeVisible()
})

test('a shirt is dragged, and moved by arrow keys, about a kilometre at a time', async ({
  page,
}) => {
  const bodies: { from: { lat?: number; lng?: number }[] }[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/api/map/meeting-points')) bodies.push(r.postDataJSON())
  })
  await open(page, 'e2e_walker', '/vi/venues/meet')
  const canvas = page.locator('.flat-map canvas')
  await expect(canvas).toBeVisible()
  const box = (await canvas.boundingBox())!
  const shirts = page.locator('.shirt-mark')
  await expect(async () => {
    if ((await shirts.count()) === 0)
      await canvas.click({ position: { x: box.width * 0.35, y: box.height * 0.6 } })
    await expect(shirts).toHaveCount(1, { timeout: 1000 })
  }).toPass()
  await canvas.click({ position: { x: box.width * 0.7, y: box.height * 0.7 } })
  await expect(shirts).toHaveCount(2)
  await expect.poll(() => bodies.length).toBeGreaterThan(0)
  await page.waitForTimeout(900)
  const before = bodies.at(-1)!
  const at = (await shirts.first().boundingBox())!
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
  await page.mouse.down()
  await page.mouse.move(at.x + at.width / 2 + 60, at.y + at.height / 2 + 30, { steps: 6 })
  await page.mouse.up()
  // Letting go is not a press: the list of wards stays closed.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => JSON.stringify(bodies.at(-1))).not.toBe(JSON.stringify(before))
  const dragged = bodies.at(-1)!.from[0]!
  for (const v of [dragged.lat!, dragged.lng!]) expect(Number(v.toFixed(2))).toBe(v)
  await shirts.first().press('ArrowUp')
  await expect.poll(() => bodies.at(-1)!.from[0]!.lat!).toBeCloseTo(dragged.lat! + 0.01, 6)
})

test('both pages in the dark, without motion: axe clean, four people and the list open', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
  await open(page, 'e2e_walker', '/vi/games/mine/map')
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.locator('.flat-map canvas')).toBeVisible()
  await page.getByRole('button', { name: new RegExp(`^${ward(PHU_NHUAN.name)}`) }).click()
  await expect(page.locator('#ward-games').getByRole('link')).toHaveCount(5)
  await expectNoSeriousA11yViolations(page)

  await page.goto('/vi/venues/meet')
  await expect(page.locator('.flat-map canvas')).toBeVisible()
  const dialog = page.getByRole('dialog', { name: vi('Meeting.picker.title') })
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: vi('Meeting.add') }).click()
    await expect(dialog.getByRole('button', { name: ward(QUIET.name) })).toBeVisible()
    if (i === 1) await expectNoSeriousA11yViolations(page)
    await dialog.getByRole('button', { name: ward(i ? QUIET.name : PHU_NHUAN.name) }).click()
    await expect(dialog).toHaveCount(0)
  }
  await expect(page.locator('.meet-card')).toBeVisible()
  await expect(page.locator('.meet-people').getByRole('listitem')).toHaveCount(4)
  await expectNoSeriousA11yViolations(page)
  expect(await sideScroll(page)).toBeLessThanOrEqual(0)
})
