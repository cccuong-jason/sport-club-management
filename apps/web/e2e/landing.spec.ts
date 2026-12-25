import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { cardTextContrast } from './card-contrast'
import { msg, msgRe } from './messages'

test('landing renders in Vietnamese by default', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/vi\/?$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi')
  await expect(page.locator('h1').first()).toBeVisible()
})

test('landing has no horizontal scroll', async ({ page }) => {
  await page.goto('/vi')
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
})

test('landing passes axe (serious/critical)', async ({ page }) => {
  await page.goto('/vi')
  await expectNoSeriousA11yViolations(page)
})

async function signIn(page: Page, as: string, next: string) {
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)
}

const answer = (page: Page) => page.locator('[data-answer]')
const balls = (page: Page) => page.locator('.finder-balls')
/** Pick a sport, from behind "more" when it is not among the first. */
async function pickSport(page: Page, name: string) {
  const link = balls(page).getByRole('link', { name })
  if (!(await link.isVisible())) await balls(page).locator('summary').click()
  await link.click()
}

test('the first screen holds the headline, the sports, the map, an answer and the way in', async ({
  page,
}) => {
  await page.goto('/vi')
  const { height } = page.viewportSize()!
  for (const part of [
    page.locator('#landing-title'),
    balls(page),
    page.locator('.city-map'),
    page.locator('.map-pin').first(),
    answer(page).getByRole('link'),
  ]) {
    const box = (await part.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(height)
  }
  // Three zones: nothing of the choices lies on the map, and the answer belongs to it.
  const box = async (css: string) => (await page.locator(css).boundingBox())!
  const [title, sports, later, map, strip] = await Promise.all(
    [
      '#landing-title',
      '.finder-balls',
      '.finder-later nav >> nth=0',
      '.finder-place',
      '.finder-answer',
    ].map(box),
  )
  const apart = (a: typeof map, b: typeof map) =>
    a!.x + a!.width <= b!.x ||
    b!.x + b!.width <= a!.x ||
    a!.y + a!.height <= b!.y ||
    b!.y + b!.height <= a!.y
  for (const zone of [title, sports, later]) expect(apart(zone, map)).toBe(true)
  expect(Math.abs(map!.y + map!.height - strip!.y)).toBeLessThan(2)
  // The licence of the drawn city.
  await expect(page.getByRole('link', { name: /OpenStreetMap/ })).toBeVisible()
  expect(await cardTextContrast(page, '.finder')).toEqual([])
  expect(await cardTextContrast(page, '.open-own')).toEqual([])
})

test('landing shows open games and leads to sign-up; the language links work', async ({ page }) => {
  await page.goto('/vi')
  // Every open game leads a visitor to sign-up, never to a join action.
  const games = page.locator('main [data-open-games] [data-match-card]')
  await expect(games.first()).toBeVisible()
  await expect(games.locator('button')).toHaveCount(0)
  await expect(games.locator('a:not([href*="/sign-up?redirect_url="])')).toHaveCount(0)
  await pickSport(page, msg('vi', 'Sports.badminton'))
  await expect(page).toHaveURL(/\/vi\?sport=badminton$/)
  // The other language keeps what was chosen.
  await page.getByRole('link', { name: msgRe('vi', 'Shell.language.en') }).click()
  await expect(page).toHaveURL(/\/en\?sport=badminton$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(balls(page).locator('[aria-current]')).toContainText(msg('en', 'Sports.badminton'))
})

test('from a choice through sign-up to the game, and back to the same choices', async ({
  page,
}) => {
  await page.goto('/vi')
  await pickSport(page, msg('vi', 'Sports.badminton'))
  await page
    .locator('.finder-levels')
    .getByRole('link', { name: msg('vi', 'Landing.levels.2') })
    .click()
  await page.locator('.map-tools summary').click()
  await page
    .locator('.where')
    .getByRole('link', { name: msg('vi', 'Landing.areas.phu-nhuan') })
    .click()
  await expect(page).toHaveURL(/\?sport=badminton&area=phu-nhuan&level=2$/)
  const id = await answer(page).getAttribute('data-answer')
  const href = (await answer(page).getByRole('link').getAttribute('href'))!
  const back = new URL(href, page.url()).searchParams.get('redirect_url')!
  expect(back).toBe(`/vi/games/${id}?sport=badminton&area=phu-nhuan&level=2`)
  await page.goto(href)
  await expect(page).toHaveURL(/\/sign-up/)

  // Signed up (Clerk is not part of this run): the return path is where they land.
  await signIn(page, 'e2e_member', back)
  await expect(page.locator('#game-title')).toBeVisible()
  await page.locator('.hero-back').click()
  await expect(page).toHaveURL(/\/vi\/games\?sport=badminton&area=phu-nhuan&level=2$/)
  await expect(page.locator('.games-map')).toBeVisible()

  // The same choices start a game of their own.
  await page.goto('/vi/games/new?sport=badminton&area=phu-nhuan&level=2')
  await expect(page.locator('input[name=sport][value=badminton]')).toBeChecked()
  await expect(page.locator('#venueAddress')).toHaveValue(
    new RegExp(msg('vi', 'Landing.areas.phu-nhuan')),
  )
  await expect(page.locator('#levelMin')).toHaveValue('2')
})

test('a return path out of the app is dropped', async ({ page }) => {
  for (const mode of ['sign-up', 'sign-in']) {
    await page.goto(`/vi/${mode}?redirect_url=${encodeURIComponent('https://evil.example/vi')}`)
    await expect(page).toHaveURL(new RegExp(`/vi/${mode}$`))
  }
})

test('without JavaScript a choice is a link and the server answers it', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto('/vi')
  await expect(answer(page).getByRole('link')).toBeVisible()
  await pickSport(page, msg('vi', 'Sports.football'))
  await expect(page).toHaveURL(/\?sport=football$/)
  await expect(balls(page).locator('[aria-current]')).toContainText(msg('vi', 'Sports.football'))
  await expect(answer(page)).not.toHaveAttribute('data-answer', 'none')
  await expect(page.locator('[data-match-card]').first()).toBeVisible()
  // The answers behind "more" open too.
  await page.locator('.finder-days summary').click()
  await page.locator('.finder-days details a').last().click()
  await expect(page).toHaveURL(/\?sport=football&days=[\d-]{10}$/)
  await expect(page.locator('.finder-days summary[data-on]')).toBeVisible()
  await context.close()
})

test('nothing suits: the nearest one is offered with what differs, never a dead end', async ({
  page,
}) => {
  await page.goto('/vi?sport=table_tennis&area=thu-duc&level=4')
  await expect(answer(page).locator('small[data-off]')).toBeVisible()
  // The chosen area is tinted, and names stay readable on it.
  expect(await cardTextContrast(page, '.finder-place')).toEqual([])
  await expect(answer(page).getByRole('link')).toBeVisible()
  // No game is known in Hanoi: open the first one, with the area filled in.
  await page.goto('/vi?area=ba-dinh&sport=tennis')
  await expect(answer(page).getByRole('link')).toBeVisible()
  await expect(page.locator('.blank-card')).toContainText(msg('vi', 'Landing.areas.ba-dinh'))
  await expectNoSeriousA11yViolations(page)
  // Nowhere we have drawn: the choice, no map.
  await page.goto('/vi?city=elsewhere')
  await expect(page.locator('.city-map')).toHaveCount(0)
  await expect(page.locator('.where').getByRole('link').first()).toBeVisible()
})

test('text is the largest paint, no large picture is waited for; no spare fonts', async ({
  page,
}) => {
  const fonts: string[] = []
  page.on('request', (r) => r.resourceType() === 'font' && fonts.push(r.url()))
  await page.goto('/vi', { waitUntil: 'load' })
  // One kit that nobody wears stands on the map.
  await expect(page.locator('.map-kit [data-player][data-wear="0"]:visible')).toHaveCount(1)

  const largest = await page.evaluate(
    () =>
      new Promise<string | undefined>((done) =>
        new PerformanceObserver((list) =>
          done((list.getEntries().at(-1) as PerformanceEntry & { element?: Element })?.element?.id),
        ).observe({ type: 'largest-contentful-paint', buffered: true }),
      ),
  )
  // The headline or the line under it, whichever sentence is longer; never a picture.
  expect(['landing-title', 'landing-lead']).toContain(largest)

  // One file per weight; the extra Latin letters are not on this page.
  await page.evaluate(() => document.fonts.ready)
  expect(fonts.length).toBeLessThanOrEqual(5)
  expect(fonts.filter((f) => f.includes('-ext.'))).toEqual([])
})

test('the app has its icons, its manifest and the picture of a shared link', async ({
  page,
  request,
}) => {
  await page.goto('/vi')
  const manifest = await request.get(
    (await page.locator('link[rel=manifest]').getAttribute('href')) ?? '',
  )
  const { name, icons } = (await manifest.json()) as { name: string; icons: { src: string }[] }
  expect(name).toBe(msg('vi', 'Brand.name'))
  const hrefs = await page
    .locator('link[rel~=icon], link[rel=apple-touch-icon]')
    .evaluateAll((links) => links.map((l) => l.getAttribute('href')!))
  expect(hrefs.length).toBeGreaterThanOrEqual(3)
  const share = await page.locator('meta[property="og:image"]').getAttribute('content')
  for (const path of [...hrefs, ...icons.map((i) => i.src), new URL(share!).pathname]) {
    const file = await request.get(path)
    expect(file.status(), path).toBe(200)
    expect(file.headers()['content-type'], path).toContain('image/')
  }
})
