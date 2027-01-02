import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { stubMapTiles } from './map-tiles'
import { msg } from './messages'

// The rubber thumb of tabs and choices (ADR 0092): one part, moved by a tap, a drag, a flick or a key.
const vi = (key: string) => msg('vi', key)
const open = (page: Page, next: string, as = 'e2e_admin') =>
  page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(next)}`)

const GREEN = 'rgb(31, 106, 44)'
const copy = (page: Page) => page.locator('[data-rubber-copy]')
const bar = (page: Page) => page.getByRole('group', { name: vi('Funds.title') })
const tab = (page: Page, name: string) =>
  bar(page).getByRole('button', { name: vi(`Funds.tabs.${name}`) })

/** Every shape the thumb had while it moved, from now on. */
const record = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { shapes: string[] }
    w.shapes = []
    new MutationObserver((records) => {
      for (const { target } of records)
        if (target instanceof HTMLElement && 'rubberCopy' in target.dataset)
          w.shapes.push(target.style.clipPath)
    }).observe(document.body, { subtree: true, attributeFilter: ['style'] })
  })
const shapes = (page: Page) =>
  page.evaluate(() => (window as unknown as { shapes: string[] }).shapes)

/** The code that moves it comes after the page. */
const moving = (page: Page) => page.waitForLoadState('networkidle')

async function drag(page: Page, from: Locator, to: Locator, { steps = 10, rest = 150 } = {}) {
  const [a, b] = [(await from.boundingBox())!, (await to.boundingBox())!]
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps })
  // At rest before it is let go, so it is no flick.
  await page.waitForTimeout(rest)
  await page.mouse.up()
}

test.beforeEach(({ page }) => stubMapTiles(page))

test('a tap stretches the thumb over both slots, then it is the slot itself again', async ({
  page,
}) => {
  await open(page, '/vi/funds')
  await moving(page)
  await expect(tab(page, 'overview')).toHaveCSS('background-color', GREEN)
  await record(page)
  const before = (await tab(page, 'overview').boundingBox())!
  await tab(page, 'monthly').click()
  await expect(tab(page, 'monthly')).toHaveAttribute('aria-pressed', 'true')
  await expect(copy(page)).toHaveCount(0)
  await expect(tab(page, 'monthly')).toHaveCSS('background-color', GREEN)
  await expect(tab(page, 'overview')).not.toHaveCSS('background-color', GREEN)
  // Wider than one slot on the way.
  const width = (await bar(page).boundingBox())!.width
  const widest = (await shapes(page)).map((s) => {
    const [, right, , left] = s.match(/-?[\d.]+px/g)!.map(parseFloat)
    return width - right! - left!
  })
  expect(Math.max(...widest)).toBeGreaterThan(before.width * 1.25)
  // Nothing else moved.
  expect((await tab(page, 'overview').boundingBox())!).toEqual(before)
  await expectNoSeriousA11yViolations(page)
})

test('the thumb is dragged to a slot, and a flick takes the next one', async ({ page }) => {
  await open(page, '/vi/funds')
  await moving(page)
  await drag(page, tab(page, 'overview'), tab(page, 'penalties'))
  await expect(tab(page, 'penalties')).toHaveAttribute('aria-pressed', 'true')
  await expect(copy(page)).toHaveCount(0)
  // Short and quick, to the left.
  const box = (await tab(page, 'penalties').boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 4; i++) {
    await page.mouse.move(x - i * 7, y)
    await page.waitForTimeout(10)
  }
  await page.mouse.up()
  await expect(tab(page, 'penalties')).toHaveAttribute('aria-pressed', 'false')
  await expect(copy(page)).toHaveCount(0)
})

test('a choice the page does not take yet gives the thumb back', async ({ page }) => {
  await open(page, '/vi/profile')
  await moving(page)
  const sees = page.getByRole('group', { name: vi('Card.sees.label') })
  const [mine, all] = [
    sees.getByRole('button', { name: vi('Card.sees.private') }),
    sees.getByRole('button', { name: vi('Card.sees.public') }),
  ]
  await expect(mine).toHaveAttribute('aria-pressed', 'true')
  await mine.scrollIntoViewIfNeeded()
  await drag(page, mine, all)
  // It asks first.
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(copy(page)).toHaveCount(0)
  await expect(mine).toHaveCSS('background-color', GREEN)
})

test('radios stay radios: arrow keys choose, the form knows one answer', async ({ page }) => {
  await open(page, '/vi/events/new')
  await moving(page)
  const kind = page.getByRole('radiogroup', { name: vi('Events.form.type') })
  const radio = (id: string) => kind.getByRole('radio', { name: vi(`Events.type.${id}`) })
  await radio('training').focus()
  await record(page)
  await page.keyboard.press('ArrowRight')
  await expect(radio('match')).toBeChecked()
  await expect(radio('match')).toBeFocused()
  await expect(copy(page)).toHaveCount(0)
  expect((await shapes(page)).length).toBeGreaterThan(3)
  // The copy took no radio of the group with it.
  await expect(kind.getByRole('radio')).toHaveCount(2)
  await expect(kind.locator(':checked')).toHaveCount(1)
  await drag(
    page,
    kind.locator('label', { hasText: vi('Events.type.match') }),
    kind.locator('label', { hasText: vi('Events.type.training') }),
  )
  await expect(radio('training')).toBeChecked()
})

test('links stay links: a drag opens the page, a new tab moves nothing here', async ({
  page,
  context,
}) => {
  await open(page, '/vi/games/mine')
  await moving(page)
  const nav = page
    .getByRole('navigation', { name: vi('Shell.sectionsLabel') })
    .filter({ visible: true })
  const place = (id: string) => nav.getByRole('link', { name: vi(`Shell.sections.${id}`) })
  await expect(place('schedule')).toHaveAttribute('aria-current', 'page')
  const [tabOpened] = await Promise.all([
    context.waitForEvent('page'),
    place('teams').click({ button: 'middle' }),
  ])
  await tabOpened.waitForURL(/\/vi\/teams$/)
  await tabOpened.close()
  await expect(place('schedule')).toHaveCSS('background-color', GREEN)
  await expect(copy(page)).toHaveCount(0)
  await drag(page, place('schedule'), place('teams'))
  await expect(page).toHaveURL(/\/vi\/teams$/)
  await expect(place('teams')).toHaveAttribute('aria-current', 'page')
  await expect(copy(page)).toHaveCount(0)
  await expect(place('teams')).toHaveCSS('background-color', GREEN)
})

test('with less motion a choice changes at once, and nothing is dragged', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, '/vi/funds')
  await moving(page)
  await record(page)
  await tab(page, 'monthly').click()
  await expect(tab(page, 'monthly')).toHaveCSS('background-color', GREEN)
  await drag(page, tab(page, 'monthly'), tab(page, 'overview'))
  await expect(tab(page, 'monthly')).toHaveAttribute('aria-pressed', 'true')
  expect(await shapes(page)).toEqual([])
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })
  test('the thumb is in place and the links lead on', async ({ page }) => {
    await open(page, '/vi/seasons')
    const picker = page.locator('.panel .segmented')
    await expect(picker.locator('[aria-current]')).toHaveCSS('background-color', GREEN)
    await picker.getByRole('link').last().click()
    await expect(page).toHaveURL(/season=/)
    await expect(picker.getByRole('link').last()).toHaveCSS('background-color', GREEN)
  })
})

test('a finger drags the thumb of a short row and scrolls a long one', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-390', 'for a touch screen')
  await page.setViewportSize({ width: 360, height: 740 })
  const cdp = await page.context().newCDPSession(page)
  const swipe = async (from: Locator, by: number) => {
    const box = (await from.boundingBox())!
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: at === undefined ? [] : [{ x: at, y }],
      })
    await touch('touchStart', x)
    for (let i = 1; i <= 12; i++) {
      await touch('touchMove', x + (by * i) / 12)
      await page.waitForTimeout(16)
    }
    await page.waitForTimeout(150)
    await touch('touchEnd')
  }
  await open(page, '/vi/funds')
  await moving(page)
  const [a, b] = [
    (await tab(page, 'overview').boundingBox())!,
    (await tab(page, 'penalties').boundingBox())!,
  ]
  await swipe(tab(page, 'overview'), b.x - a.x)
  await expect(tab(page, 'penalties')).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)

  // The chosen section of a long row is in sight, and the row still scrolls from it.
  await open(page, '/vi/ops/accuracy')
  await moving(page)
  const nav = page.getByRole('navigation', { name: vi('Ops.nav.label') })
  const chosen = nav.locator('[aria-current]')
  await expect(chosen).toBeInViewport({ ratio: 1 })
  const at = await nav.evaluate((n) => n.scrollLeft)
  expect(at).toBeGreaterThan(0)
  await swipe(chosen, -120)
  expect(await nav.evaluate((n) => n.scrollLeft)).toBeGreaterThan(at)
  await expect(page).toHaveURL(/\/ops\/accuracy$/)
  await expect(copy(page)).toHaveCount(0)
})
