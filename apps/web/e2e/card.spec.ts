import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { expectNoLines, expectTouchTargets } from './calm'
import { msg } from './messages'

/* The player card, its editor and the picture to share (ADR 0076), for people who sign up here. */

const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const E = (key: string) => vi(`Card.edits.${key}`)
let count = 0
const run = Date.now().toString(36)
async function newCard(page: Page) {
  const who = `card_${test.info().project.name}_${run}_${++count}`.toLowerCase()
  await page.request.get(`/api/test-auth?as=${who}`, { maxRedirects: 0 })
  await page.request.post(`/api/test-auth/account?email=${who}%40example.com`)
  await page.goto('/vi/profile?create=1')
  await page.getByRole('button', { name: vi('Profile.create.accept') }).click()
  await expect(page.locator('.pcard')).toBeVisible()
}
async function good(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(over).toBeLessThanOrEqual(0)
  await expectNoLines(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
}
/** Stripes: a picture without anybody in it. */
const stripes = (page: Page, width: number, height: number) =>
  page.evaluate(
    async ([w, h]) => {
      const canvas = document.createElement('canvas')
      canvas.width = w!
      canvas.height = h!
      const ctx = canvas.getContext('2d')!
      for (let x = 0; x < w!; x += 40) {
        ctx.fillStyle = x % 80 ? 'teal' : 'orange'
        ctx.fillRect(x, 0, 40, h!)
      }
      return canvas.toDataURL('image/png').split(',')[1]!
    },
    [width, height],
  )

test('a picture is placed on the device; only the finished crop is sent, to us alone', async ({
  page,
}) => {
  test.slow()
  await newCard(page)
  const origin = new URL(page.url()).origin
  const asked: string[] = []
  const sent: number[] = []
  page.on('request', (r) => {
    asked.push(r.url())
    if (r.method() === 'POST') sent.push(r.postDataBuffer()?.length ?? 0)
  })
  await page.getByRole('link', { name: vi('Card.edit') }).click()
  await expect(page.getByRole('button', { name: E('photo'), exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await good(page)
  // Nothing heavy before somebody starts a picture.
  expect(asked.filter((u) => u.includes('/vision/'))).toEqual([])

  const original = Buffer.from(await stripes(page, 2400, 1500), 'base64')
  await page
    .getByLabel(E('choose'))
    .and(page.locator('input'))
    .setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: original })
  await expect(page.getByText(E('noFace'))).toBeVisible({ timeout: 40_000 })
  expect(asked.some((u) => u.endsWith('/vision/vision.wasm'))).toBe(true)
  await good(page)

  // The keyboard moves it, and the frame stays filled.
  const place = page.getByRole('application')
  const at = () => page.locator('.card-editor-view [data-photo]').getAttribute('transform')
  const before = await at()
  await place.focus()
  await page.keyboard.press('ArrowLeft')
  expect(await at()).not.toBe(before)
  for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowLeft')
  const [, x, , scale] = /translate\((\S+) (\S+)\) scale\((\S+)\)/.exec((await at())!)!
  const width = Number(
    await page.locator('.card-editor-view [data-photo] image').getAttribute('width'),
  )
  expect(Number(x) + width * Number(scale)).toBeGreaterThanOrEqual(299.9)

  await page.getByRole('button', { name: E('save') }).click()
  await expect(page).toHaveURL(/\/vi\/profile$/)
  const image = page.locator('.pcard-front image')
  await expect(image).toHaveAttribute('href', /^\/api\/card-photo/)
  const saved = await page.request.get((await image.getAttribute('href'))!)
  expect(saved.headers()['content-type']).toBe('image/webp')
  expect(saved.headers()['cache-control']).toContain('no-store')
  expect(asked.filter((u) => /^https?:/.test(u) && new URL(u).origin !== origin)).toEqual([])
  expect(Math.max(...sent)).toBeLessThan(2 * 1024 * 1024)

  // With the picture on it the card can be shared as well.
  await page.getByRole('button', { name: vi('Card.share.open') }).click()
  await expect(page.getByRole('img', { name: vi('Card.share.alt') })).toBeVisible({
    timeout: 20_000,
  })

  // Taken off the card, it is gone.
  await page.goto('/vi/profile/card')
  await page.getByRole('button', { name: E('remove') }).click()
  await expect(page.getByText(vi('Actions.cardPhotoRemoved'))).toBeVisible()
  expect((await page.request.get('/api/card-photo')).status()).toBe(404)
})

test('a colour is picked, kept, and given back; a design has to be earned', async ({ page }) => {
  await newCard(page)
  await page.goto('/vi/profile/card')
  const base = () =>
    page.locator('.card-editor-view .pcard-front > g > rect').first().getAttribute('fill')
  const own = await base()
  const part = (id: string) => page.getByRole('button', { name: E(id), exact: true }).click()
  await part('colour')
  // The card is in sight while its colour is changed.
  await expect(page.locator('.card-editor-view .pcard')).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('slider', { name: E('yourColour') })).toBeInViewport()
  await page.getByRole('radio', { name: vi('Card.edits.ready_colour', { number: 6 }) }).check({
    force: true,
  })
  expect(await base()).not.toBe(own)
  // Taken back, the card is as it was saved.
  await page.getByRole('button', { name: E('undo') }).click()
  expect(await base()).toBe(own)
  await expect(page.getByRole('button', { name: E('undo') })).toBeDisabled()
  await page.getByRole('slider', { name: E('yourColour') }).fill('300')
  const picked = await base()
  expect(picked).not.toBe(own)
  await part('design')
  await expect(
    page.getByRole('radio', { name: new RegExp(vi('Card.design.hundred')) }),
  ).toBeDisabled()
  await expectNoSeriousA11yViolations(page)
  await page.getByRole('button', { name: E('save') }).click()
  await expect(page).toHaveURL(/\/vi\/profile$/)
  await expect(page.locator('.pcard-front > g > rect').first()).toHaveAttribute('fill', picked!)
  await page.goto('/vi/profile/card')
  await part('colour')
  await page.getByRole('button', { name: E('ownColour') }).click()
  expect(await base()).toBe(own)
})

test('without a camera a picture can still be chosen', async ({ page }) => {
  await newCard(page)
  await page.goto('/vi/profile/card')
  await page.getByRole('button', { name: E('take') }).click()
  const dialog = page.getByRole('dialog', { name: vi('Card.camera.title') })
  await expect(dialog.getByRole('alert')).toHaveText(vi('Card.camera.refused'))
  await expect(dialog.getByRole('button', { name: E('choose') })).toBeVisible()
  await expectNoSeriousA11yViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('the whole card and what to do with it are seen on a phone without scrolling', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'mobile-390')
  await page.setViewportSize({ width: 390, height: 844 })
  await newCard(page)
  await page.goto('/vi/profile')
  await expect(page.locator('.pcard-turn')).toBeInViewport({ ratio: 1 })
  const share = page.getByRole('button', { name: vi('Card.share.open') })
  await expect(share).toBeInViewport({ ratio: 1 })
  // Clear of the five places at the lower edge, and the only main button.
  const [b, nav] = await Promise.all([
    share.boundingBox(),
    page.locator('.bottom-nav').boundingBox(),
  ])
  expect(b!.y + b!.height).toBeLessThan(nav!.y)
  await expect(page.locator('main .btn-primary')).toHaveCount(1)
})

test('the card turns with the keyboard, and becomes a picture in two shapes', async ({ page }) => {
  await newCard(page)
  await expectNoSeriousA11yViolations(page)
  const flip = page.getByRole('switch', { name: vi('Card.flip') })
  await flip.focus()
  await page.keyboard.press('Space')
  await expect(flip).toBeChecked()

  await page.getByRole('button', { name: vi('Card.share.open') }).click()
  const dialog = page.getByRole('dialog', { name: vi('Card.share.title') })
  const image = dialog.getByRole('img', { name: vi('Card.share.alt') })
  const size = () => image.evaluate((e: HTMLImageElement) => [e.naturalWidth, e.naturalHeight])
  await expect(image).toBeVisible({ timeout: 20_000 })
  expect(await size()).toEqual([1080, 1920])
  await expectNoSeriousA11yViolations(page)
  const named = await image.getAttribute('src')
  await dialog.getByRole('switch', { name: vi('Card.share.name') }).uncheck()
  await expect(image).not.toHaveAttribute('src', named!)
  await dialog.getByRole('button', { name: vi('Card.share.square') }).click()
  await expect.poll(size).toEqual([1080, 1080])
})
