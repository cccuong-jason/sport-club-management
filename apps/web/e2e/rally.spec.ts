import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { msg } from './messages'

/* The banner of sign-in and sign-up (ADR 0068): it plays, stops when asked, and is still where it should be. */

const pause = (page: Page) => page.getByRole('button', { name: msg('vi', 'Auth.pauseBanner') })
const play = (page: Page) => page.getByRole('button', { name: msg('vi', 'Auth.playBanner') })
/** Everything that moves, as it is now. */
const now = (page: Page) =>
  page.evaluate(() => document.querySelector('.rally')!.innerHTML.replace(/\s+/g, ' '))
const moves = async (page: Page) => {
  const before = await now(page)
  await page.waitForTimeout(400)
  return (await now(page)) !== before
}

for (const path of ['/vi/sign-in', '/vi/sign-up'])
  test(`${path}: the button stops the banner and starts it again`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(path)
    await expect(pause(page)).toBeVisible()
    const box = (await pause(page).boundingBox())!
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
    await expect.poll(() => moves(page)).toBe(true)
    await pause(page).click()
    await expect(play(page)).toBeVisible()
    await expect.poll(() => moves(page), { timeout: 8000 }).toBe(false)
    await expectNoSeriousA11yViolations(page)
    await play(page).click()
    await expect.poll(() => moves(page)).toBe(true)
    expect(errors).toEqual([])
  })

test('typing in the form brings the banner to rest', async ({ page }) => {
  await page.goto('/vi/sign-in')
  await expect(pause(page)).toBeVisible()
  // Clerk is off in this suite: a field of our own stands in for its form.
  await page.evaluate(() => {
    const field = document.createElement('input')
    field.setAttribute('aria-label', 'field')
    document.querySelector('main')!.append(field)
  })
  await page.getByLabel('field').pressSequentially('player')
  await expect.poll(() => moves(page), { timeout: 5000 }).toBe(false)
  await page.getByLabel('field').blur()
  await expect.poll(() => moves(page)).toBe(true)
})

test('reduced motion: one still picture, no button, nothing loaded', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/vi/sign-in')
  // A desktop's picture and a phone's are in the page; one of them is shown.
  const shown = page.locator('.rally-slot').filter({ visible: true })
  await expect(shown.locator('svg.rally-ball')).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(pause(page)).toHaveCount(0)
  expect(await moves(page)).toBe(false)
  await expect(shown).toHaveCount(1)
})

/* What Clerk's own sign-up takes from the top of its title to under its last line (seen on the live
   page at 390 px); the notice that stands in for it here has its title at the same height. */
const FORM = 544
const PHONES = [
  [320, 568],
  [360, 640],
  [375, 667],
  [390, 664],
  [390, 844],
  [430, 932],
  [768, 1024],
  [844, 390],
] as const

/* On a short phone the form has its own gaps (SHORT_PHONE in components/auth/look.ts): this much from its top to
   under the button of Clerk's sign-up, or of its sign-in with a password, whichever is more. Measured with Clerk's own
   script; the notice stands in for it here. */
const SHORT_FORM = 481

for (const path of ['/vi/sign-up', '/en/sign-in'])
  test(`${path}: on a short phone the button of the form is seen without scrolling`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'mobile-390', 'the sizes are its own')
    const top = async (width: number, height: number) => {
      await page.setViewportSize({ width, height })
      return (await page.locator('.auth-form').boundingBox())!.y
    }
    await page.goto(path)
    for (const [width, height] of [
      [360, 640],
      [375, 667],
      [390, 664],
    ] as const)
      expect((await top(width, height)) + SHORT_FORM, `${width} by ${height}`).toBeLessThanOrEqual(
        height - 8,
      )
    // A taller one keeps the picture it had.
    await top(390, 844)
    expect((await page.locator('.auth-court').boundingBox())!.height).toBe(260)
  })

test('at every size everybody in the strip is whole, and the form is not lower than it was', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'mobile-390', 'the sizes are its own')
  test.setTimeout(90_000)
  // All sizes side by side: each takes a whole round.
  const look = async ([width, height]: (typeof PHONES)[number]) => {
    const size = `${width} by ${height}`
    const page = await browser.newPage({ viewport: { width, height } })
    await page.goto('/vi/sign-up')
    await expect(pause(page)).toBeVisible()
    const title = (await page.locator('main h1').boundingBox())!
    if (width < 640) expect(title.y, size).toBeLessThanOrEqual(300)
    if (height >= 844) expect(title.y + FORM, size).toBeLessThanOrEqual(height)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), size).toBe(width)
    // The page's own boxes, many times a second, not our sums (tests/rally.test.tsx).
    const seen = await page.evaluate(async () => {
      const court = document.querySelector('.auth-court')!.getBoundingClientRect()
      const rect = (s: string) => document.querySelector(s)!.getBoundingClientRect()
      const [logo, button] = [rect('.auth-court a svg'), rect('.rally-stop button')]
      // What is seen of the button is 4 px smaller than what is touched.
      const taken = [
        logo,
        new DOMRect(button.x + 4, button.y + 4, button.width - 8, button.height - 8),
      ]
      type Area = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
      const meet = (p: Area, q: Area) =>
        p.left < q.right && p.right > q.left && p.top < q.bottom && p.bottom > q.top
      /** The box of a turned shape is larger than the shape: then its outline decides. */
      const touches = (part: Element, area: Area) =>
        [part, ...part.querySelectorAll('path')].some((shape) => {
          if (!(shape instanceof SVGPathElement)) return false
          const [m, long] = [shape.getScreenCTM()!, shape.getTotalLength()]
          return Array.from({ length: 60 }, (_, i) =>
            shape.getPointAtLength((long * i) / 60).matrixTransform(m),
          ).some(({ x, y }) => meet({ left: x, right: x, top: y, bottom: y }, area))
        })
      const wrong = new Set<string>()
      const plays = new Set<Element>()
      const until = performance.now() + 60_000
      let first: Element | undefined
      let round = false
      while (!round && performance.now() < until) {
        await new Promise((r) => setTimeout(r, 40))
        for (const slot of document.querySelectorAll<HTMLElement>('.rally-slot')) {
          if (slot.style.visibility === 'hidden') continue
          first ??= slot
          plays.add(slot)
          round ||= plays.size === 8 && slot === first
          for (const part of slot.querySelectorAll('.who > :not(.a-shadow)')) {
            const b = part.getBoundingClientRect()
            const name = `${part.parentElement!.getAttribute('class')} ${part.getAttribute('class')}`
            if (b.left < -1 || b.right > court.width + 1 || b.top < -1 || b.bottom > court.bottom)
              wrong.add(`cut: ${name}`)
            for (const area of taken)
              if (meet(b, area) && touches(part, area)) wrong.add(`over a corner: ${name}`)
          }
        }
      }
      return { round, wrong: [...wrong] }
    })
    expect(seen, size).toEqual({ round: true, wrong: [] })
    await page.close()
  }
  await Promise.all(PHONES.map(look))
})

test('a window drawn wider gets the other shape, and plays on', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/vi/sign-in')
  await expect(pause(page)).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator('.rally-slot.panel').first()).toBeVisible()
  await expect(page.locator('.rally-slot.strip')).toHaveCount(0)
  await expect.poll(() => moves(page)).toBe(true)
})
