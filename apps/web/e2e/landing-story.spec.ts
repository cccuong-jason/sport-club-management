import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { cardTextContrast } from './card-contrast'
import { msg } from './messages'

/* The landing after the city (ADR 0081): the team, the strengths, what the app does, questions, the last call, the foot. */

const DOORS = ['find', 'create', 'calendar', 'team'] as const
const QUESTIONS = ['cost', 'alone', 'leave', 'names', 'position', 'where'] as const
/** What a heading shows: its other words are not displayed. */
const shown = { useInnerText: true }
const SECTIONS = ['.lp-team', '.lp-after', '.lp-features', '.lp-questions', '.lp-last', '.lp-foot']

const still = (page: Page) => page.emulateMedia({ reducedMotion: 'reduce' })
const door = (page: Page, id: (typeof DOORS)[number]) => page.locator(`[data-door=${id}]`)
const button = (page: Page, id: (typeof DOORS)[number]) => door(page, id).locator('h3 a')
/** Scrolls to a part of a section's way, 0 to 1, as a jump. */
const scrollInto = (page: Page, css: string, part = 0) =>
  page.evaluate(
    ([css, part]) => {
      const el = document.querySelector<HTMLElement>(css)!
      const top = el.getBoundingClientRect().top + scrollY
      scrollTo({ top: top + (el.offsetHeight - innerHeight) * part, behavior: 'instant' })
    },
    [css, part] as const,
  )

test('the words are readable on their pictures, in both themes and languages', async ({ page }) => {
  test.slow()
  for (const [theme, path] of [
    ['light', '/vi'],
    ['dark', '/en'],
  ] as const) {
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme })
    await page.goto(path)
    await page.evaluate(async (t) => {
      document.documentElement.classList.toggle('dark', t === 'dark')
      document.querySelectorAll('details').forEach((d) => {
        d.removeAttribute('name')
        if (!d.classList.contains('lp-part')) d.open = true
      })
      // Every picture, so that nothing is measured on an empty ground.
      const all = [...document.querySelectorAll<HTMLImageElement>('.landing-page img')]
      all.forEach((i) => (i.loading = 'eager'))
      await Promise.all(all.map((i) => i.decode().catch(() => undefined)))
    }, theme)
    for (const scope of SECTIONS)
      expect(await cardTextContrast(page, scope), `${path} ${scope}`).toEqual([])
    await expectNoSeriousA11yViolations(page)
  }
})

test('the shirt leaves its hook, waits by the game and makes the team complete', async ({
  page,
}) => {
  await page.goto('/vi')
  const shirt = page.locator('.lp-waiting')
  await expect(shirt).toBeAttached()
  await expect(shirt).toHaveCSS('opacity', '0')
  const clock = page.locator('.lp-clock')
  await expect(clock).toHaveText('18:00')
  await scrollInto(page, '#city')
  await expect(shirt).toHaveCSS('opacity', '1')
  await expect(page.locator('.lp-room')).toHaveAttribute('data-away')
  const team = page.locator('#team')
  await scrollInto(page, '#team', 0.1)
  await expect(team.getByRole('heading')).toHaveText(
    msg('vi', 'Landing.team.short').replace('\n', ' '),
    shown,
  )
  // Time and place only of a game that lacks just one player, the shown one first.
  const card = page.locator('.lp-card[data-show]')
  const where = team.locator('.lp-where')
  if ((await card.innerText()).includes(msg('vi', 'Landing.ui.leftOne')))
    await expect(where).toHaveText(new RegExp(`^${await card.locator('> b').textContent()}, `))
  else expect(await where.count()).toBeLessThanOrEqual(1)
  await scrollInto(page, '#team', 0.6)
  await expect(team.getByRole('heading')).toHaveText(
    msg('vi', 'Landing.team.full').replace('\n', ' '),
    shown,
  )
  await expect(shirt).toHaveCSS('opacity', '0')
  await expect(team.locator('.lp-squad [data-who=m]')).toHaveCSS('opacity', '1')
  await expect(clock).not.toHaveText('18:00')
})

test('strengths fly onto the card, and a press changes them', async ({ page }) => {
  await page.goto('/vi')
  await page.locator('.lp-pc').scrollIntoViewIfNeeded()
  const pressed = page.locator('.lp-skills [aria-pressed=true]')
  await expect(pressed).toHaveCount(3)
  await expect(page.locator('.lp-fly')).toHaveCount(0)
  const sent: string[] = []
  page.on('request', (r) => r.method() !== 'GET' && sent.push(r.url()))
  await page.locator('[data-skill=finishing]').click()
  await expect(page.locator('.lp-pc li').first()).toHaveText(msg('vi', 'Card.skill.finishing'))
  await expect(pressed).toHaveCount(3)
  expect(sent).toEqual([])
})

test('the scroll opens one door after another, a press goes to one, and no words change their lines', async ({
  page,
}) => {
  await page.goto('/vi')
  await scrollInto(page, '#features', 0.05)
  await expect(button(page, 'find')).toHaveAttribute('aria-expanded', 'true')
  const lines = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-door]')].map((d) => [
        d.querySelector<HTMLElement>('h3 a')!.offsetHeight,
        d.querySelector<HTMLElement>('.lp-more')!.offsetWidth,
      ]),
    )
  const before = await lines()
  for (const part of [0.18, 0.24, 0.5, 0.52, 0.8]) {
    await scrollInto(page, '#features', part)
    await page.waitForTimeout(60)
    expect(await lines()).toEqual(before)
  }
  for (const id of DOORS) {
    await button(page, id).focus()
    await page.keyboard.press('Enter')
    await expect(button(page, id)).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('[data-door] [aria-expanded=true]')).toHaveCount(1)
    const more = door(page, id).getByRole('link', {
      name: msg('vi', `Landing.features.${id}.cta`),
      exact: true,
    })
    await expect(more).toBeInViewport({ ratio: 1 })
    // The next thing the keyboard reaches is what the door holds, and it is on the screen.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const y = scrollY
          return new Promise((done) => setTimeout(() => done(scrollY === y), 120))
        }),
      )
      .toBe(true)
    await page.keyboard.press('Tab')
    await expect(more).toBeFocused()
    await expect(more).toBeInViewport({ ratio: 1 })
  }
})

test('no words of a door lie over each other or over its phone, in any step of the scroll', async ({
  page,
}, { project }) => {
  test.skip(project.name !== 'desktop-1440', 'sets its own sizes')
  test.slow()
  for (const width of [920, 1100, 1280, 1440])
    for (const locale of ['vi', 'en']) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`/${locale}`)
      await scrollInto(page, '#features')
      await expect(page.locator('[data-door] [aria-expanded=true]')).toHaveCount(1)
      const met = await page.evaluate(async () => {
        const section = document.querySelector<HTMLElement>('#features')!
        const top = section.getBoundingClientRect().top + scrollY
        const way = section.offsetHeight - innerHeight
        const frame = () =>
          new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const words = (el: Element) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          return [...range.getClientRects()]
        }
        const meet = (a: DOMRect[], b: DOMRect[]) =>
          a.some((x) =>
            b.some(
              (y) =>
                Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 &&
                Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1,
            ),
          )
        const found = new Set<string>()
        const down = Array.from({ length: 41 }, (_, i) => i / 40)
        for (const part of [...down, ...down.reverse()]) {
          scrollTo({ top: top + way * part, behavior: 'instant' })
          await frame()
          for (const door of document.querySelectorAll<HTMLElement>('[data-door]')) {
            const more = door.querySelector('.lp-more')!
            const seen = !more.hasAttribute('hidden') && Number(getComputedStyle(more).opacity) > 0
            const text = seen ? words(more.querySelector('p')!) : []
            const title = words(door.querySelector('h3 a')!)
            const phone = door.querySelector('.lp-phone')!
            const screen =
              getComputedStyle(phone).visibility === 'visible'
                ? [phone.getBoundingClientRect()]
                : []
            // The edge of a door is where it is cut: nothing else tells how wide it looks.
            const place = door.querySelector('.lp-place')!
            const cut = parseFloat(getComputedStyle(place).clipPath.split(' ')[1]!)
            const edge = place.getBoundingClientRect().right - (cut || 0)
            if (title.some((r) => r.right > edge)) found.add(`${door.dataset.door}: cut at ${part}`)
            for (const [name, a, b] of [
              ['title and text', title, text],
              ['title and phone', title, screen],
              ['text and phone', text, screen],
            ] as const)
              if (meet(a, b)) found.add(`${door.dataset.door}: ${name} at ${part}`)
          }
        }
        return [...found]
      })
      expect(met, `${locale} ${width}`).toEqual([])
    }
})

test('nothing shifts in the layout while the page scrolls by', async ({ page }) => {
  await page.goto('/vi')
  await expect(page.locator('.lp-waiting')).toBeAttached()
  const shift = await page.evaluate(async () => {
    let sum = 0
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & {
        value: number
        hadRecentInput: boolean
      })[])
        if (!e.hadRecentInput) sum += e.value
    }).observe({ type: 'layout-shift', buffered: true })
    for (let y = 0; y < document.body.scrollHeight; y += 120) {
      scrollTo({ top: y, behavior: 'instant' })
      await new Promise((r) => setTimeout(r, 25))
    }
    return sum
  })
  expect(shift).toBeLessThan(0.02)
})

test('without motion, and without code, everything stands open and can be read', async ({
  page,
  browser,
}) => {
  await still(page)
  await page.goto('/vi')
  const bare = await browser.newContext({
    javaScriptEnabled: false,
    viewport: page.viewportSize()!,
  })
  for (const p of [page, await bare.newPage()]) {
    if (p !== page) await p.goto(new URL('/vi', page.url()).href)
    await expect(p.locator('#team').getByRole('heading')).toHaveText(
      msg('vi', 'Landing.team.full').replace('\n', ' '),
      shown,
    )
    for (const id of DOORS) {
      await expect(p.getByText(msg('vi', `Landing.features.${id}.body`))).toBeVisible()
      await expect(door(p, id).locator('.lp-phone')).toBeVisible()
    }
    await expect(p.locator('.lp-pc li').first()).not.toBeEmpty()
    // No shirt flies: none is there, or it is not drawn.
    expect(
      await p
        .locator('.lp-waiting')
        .evaluateAll((all) => all.filter((el) => getComputedStyle(el).opacity !== '0').length),
    ).toBe(0)
    await expect(p.locator('.lp-clock')).toBeHidden()
  }
  await bare.close()
})

test('questions open one at a time, by keyboard and by their address', async ({ page }) => {
  await page.goto('/vi#faq')
  const all = page.locator('.lp-answers details')
  await expect(all).toHaveCount(QUESTIONS.length)
  await expect(page.locator('#faq-title')).toBeInViewport()
  await expect(page.locator('.lp-answers details[open]')).toHaveCount(1)
  await all.nth(4).locator('summary').focus()
  await page.keyboard.press('Enter')
  await expect(all.nth(4).locator('p')).toBeVisible()
  await expect(page.locator('.lp-answers details[open]')).toHaveCount(1)
})

test('the foot leads only to pages that are there', async ({ page }) => {
  test.slow()
  await page.goto('/vi')
  const hrefs = await page
    .locator('.lp-foot nav a')
    .evaluateAll((all) => all.map((a) => a.getAttribute('href')!))
  expect(hrefs).toHaveLength(10)
  for (const href of hrefs.filter((h) => h.includes('/sign-in'))) {
    const next = new URL(href, page.url()).searchParams.get('redirect_url')!
    const answer = await page.request.get(
      `/api/test-auth?as=e2e_admin&next=${encodeURIComponent(next)}`,
    )
    expect(answer.status(), next).toBe(200)
    expect(new URL(answer.url()).pathname, next).toMatch(new RegExp(`^${next.split('?')[0]}`))
    await page.context().clearCookies()
  }
})
