import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { cardTextContrast } from './card-contrast'
import { msg } from './messages'

/* The landing after the city (ADR 0081): the team, the strengths, what the app does, questions, the last call, the foot. */

const DOORS = ['find', 'create', 'calendar', 'team'] as const
const QUESTIONS = ['cost', 'alone', 'leave', 'names', 'position', 'where'] as const
/** What a heading shows: its other words are not displayed. */
const shown = { useInnerText: true }
const SECTIONS = [
  '.lp-board',
  '.lp-team',
  '.lp-after',
  '.lp-features',
  '.lp-gallery',
  '.lp-showcase',
  '.lp-handoff',
  '.lp-questions',
  '.lp-last',
  '.lp-foot',
]

const still = (page: Page) => page.emulateMedia({ reducedMotion: 'reduce' })
const door = (page: Page, id: (typeof DOORS)[number]) => page.locator(`[data-door=${id}]`)
const button = (page: Page, id: (typeof DOORS)[number]) => door(page, id).locator('h3 a')
/** Scrolls to a part of a section's way, 0 to 1, as a jump. The next section covers the last screen of a held one. */
const scrollInto = (page: Page, css: string, part = 0) =>
  page.evaluate(
    ([css, part]) => {
      const el = document.querySelector<HTMLElement>(css)!
      const top = el.getBoundingClientRect().top + scrollY
      const hold = el.querySelector('.lp-hold')
      const covered = hold && getComputedStyle(hold).position === 'sticky' ? 2 : 1
      scrollTo({
        top: top + (el.offsetHeight - covered * innerHeight) * part,
        behavior: 'instant',
      })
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
})

test('no section ends in a straight line, and the two held ones stand still below the next', async ({
  page,
}) => {
  await page.goto('/vi')
  // Each section begins with paint of its own, or the one before it ends in the next one's.
  const straight = await page.evaluate(() => {
    const brush = (el: Element, part?: string) =>
      /brush-(edge|clean)/.test(getComputedStyle(el, part).maskImage)
    const parts = [
      ...document.querySelectorAll('.landing section, .lp-edge, .lp-foot'),
    ] as HTMLElement[]
    return parts.flatMap((el, i) => {
      const before = parts[i - 1]
      if (!i || el.matches('.lp-edge')) return []
      const painted =
        brush(el) ||
        brush(before!, '::before') ||
        brush(before!, '::after') ||
        el.querySelector(':scope > svg')
      return painted ? [] : [el.id || el.className]
    })
  })
  expect(straight).toEqual([])
  for (const [held, next] of [
    ['.lp-team .lp-hold', '#after'],
    ['.lp-features .lp-hold', '.lp-sports'],
  ] as const)
    for (const share of [0.8, 0.3, 0.6]) {
      await page.locator(next).evaluate(
        (el, share) =>
          scrollTo({
            top: el.getBoundingClientRect().top + scrollY - innerHeight * share,
            behavior: 'instant',
          }),
        share,
      )
      expect(
        await page.locator(held).evaluate((el) => Math.round(el.getBoundingClientRect().top)),
        `${held} at ${share}`,
      ).toBe(0)
    }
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
        const way = section.offsetHeight - 2 * innerHeight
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

/** Where the wall's columns and the gallery's bands stand now. */
const places = (page: Page, css: string) =>
  page.locator(css).evaluateAll((all) => all.map((el) => getComputedStyle(el).transform))

test('the wall of screens runs until the button stops it, and never touches the words', async ({
  page,
}) => {
  await page.goto('/vi')
  const stop = page.getByRole('button', { name: msg('vi', 'Landing.showcase.stop') })
  await scrollInto(page, '#showcase')
  await expect(stop).toBeVisible()
  await expect(stop).toHaveAttribute('aria-pressed', 'false')
  const box = (await stop.boundingBox())!
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
  const before = await places(page, '.lp-column')
  await expect.poll(() => places(page, '.lp-column')).not.toEqual(before)
  await stop.focus()
  await page.keyboard.press('Enter')
  await expect(stop).toHaveAttribute('aria-pressed', 'true')
  const at = await places(page, '.lp-column')
  await page.mouse.wheel(0, 60)
  await page.waitForTimeout(300)
  expect(await places(page, '.lp-column')).toEqual(at)
  await page.keyboard.press('Enter')
  await expect.poll(() => places(page, '.lp-column')).not.toEqual(at)
  // A tile lies askew: what is drawn at the words' corners tells, not its box.
  const covered = await page.evaluate(() => {
    const say = document.querySelector('.lp-showcase > .lp-say')!
    return [...say.children].flatMap((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return [...range.getClientRects()].flatMap((r) =>
        [r.left, r.right].flatMap((x) =>
          [r.top, r.bottom].flatMap((y) =>
            document.elementsFromPoint(x, y).filter((e) => e.closest('.lp-column')),
          ),
        ),
      )
    }).length
  })
  expect(covered).toBe(0)
})

test('no photograph is in both the gallery and the wall, or seen twice at a time', async ({
  page,
}) => {
  await still(page)
  await page.goto('/vi')
  const files = (css: string) =>
    page.locator(css).evaluateAll((all) => all.map((i) => i.getAttribute('src')))
  const photos = [...(await files('.lp-band img')), ...(await files('.lp-print'))]
  expect(photos).toHaveLength(12)
  expect(new Set(photos).size).toBe(12)

  // With motion, the wall repeats its columns without an end.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.reload()
  await scrollInto(page, '#showcase')
  await expect(page.locator('.lp-showcase .lp-stop')).toBeVisible()
  const twice = await page.evaluate(async () => {
    const found = new Set<string>()
    for (let step = 0; step < 40; step++) {
      scrollBy({ top: step % 2 ? 60 : -60, behavior: 'instant' })
      await new Promise((r) => setTimeout(r, 100))
      const seen = new Map<string, Element>()
      for (let y = 4; y < innerHeight; y += 16)
        for (let x = 4; x < innerWidth; x += 16) {
          const tile = document.elementsFromPoint(x, y).find((e) => e.matches('.lp-print'))
          if (!tile) continue
          const src = tile.getAttribute('src')!
          if (seen.has(src) && seen.get(src) !== tile) found.add(src)
          seen.set(src, tile)
        }
    }
    return [...found]
  })
  expect(twice).toEqual([])
})

test('the two bands of photographs pass each other with the scroll, and name no venue', async ({
  page,
}) => {
  await page.goto('/vi')
  const gallery = page.locator('#gallery')
  await expect(gallery).toHaveText(
    msg('vi', 'Landing.gallery.title') + msg('vi', 'Landing.gallery.body'),
  )
  for (const alt of await gallery
    .locator('img')
    .evaluateAll((all) => all.map((i) => i.getAttribute('alt'))))
    expect(alt).toBe('')
  const shift = () =>
    gallery
      .locator('.lp-band')
      .evaluateAll((all) => all.map((el) => new DOMMatrix(getComputedStyle(el).transform).e))
  await scrollInto(page, '#gallery', 0)
  const [a, b] = await shift()
  await page.evaluate(() => scrollBy({ top: 250, behavior: 'instant' }))
  await expect.poll(async () => (await shift())[0]).toBeLessThan(a! - 20)
  expect((await shift())[1]).toBeGreaterThan(b! + 20)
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
    // The wall is full and at rest, so there is nothing to stop.
    for (const stop of await p.locator('.lp-stop').all()) await expect(stop).toBeHidden()
    const rest = await places(p, '.lp-column, .lp-band')
    await p.waitForTimeout(200)
    expect(await places(p, '.lp-column, .lp-band')).toEqual(rest)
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
  // The last two are the privacy page and the terms (ADR 0096), open as a draft on this server.
  expect(hrefs).toHaveLength(12)
  for (const href of ['/vi/privacy', '/vi/terms']) {
    expect(hrefs).toContain(href)
    expect((await page.request.get(href)).status(), href).toBe(200)
  }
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

/* ---- five jobs, then eight sports (ADR 0084) ---- */

const handoff = (page: Page) => page.locator('.lp-handoff')
const JOBS = ['ask', 'count', 'venue', 'standIn', 'paid'] as const
/** Goes to the section with the browser's clock in our hands; `after` lets that many seconds of it go by. */
async function toHandoff(page: Page, path = '/vi') {
  await page.clock.install()
  await page.goto(path)
  await page.clock.runFor(500)
  await scrollInto(page, '#handoff')
  await expect(async () => {
    await page.clock.runFor(100)
    await expect(handoff(page)).toHaveAttribute('data-live', /./, { timeout: 200 })
  }).toPass()
  return async (seconds: number) => {
    for (let s = 0; s < seconds; s += 0.5) {
      await page.clock.runFor(500)
      await page.evaluate(() => undefined)
    }
  }
}
const ink = (page: Page) =>
  page.locator('.lp-handoff canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'))

/** Scrolls to where `part` of the boxes' way is done; the rest of the way belongs to the sports. */
const carry = (page: Page, part: number) =>
  page.evaluate((part) => {
    const el = document.querySelector<HTMLElement>('#handoff')!
    const way = el.offsetHeight - el.querySelector<HTMLElement>('.lp-reel')!.offsetHeight
    scrollTo({
      top: el.getBoundingClientRect().top + scrollY + way * 0.8 * part,
      behavior: 'instant',
    })
  }, part)

test('the scroll carries the five jobs over and back, then the sports are played, until the button stops them', async ({
  page,
}) => {
  const strips: string[] = []
  page.on('request', (r) => {
    const name = /\/landing\/play-(.+)\.v\d+\.avif/.exec(r.url())?.[1]
    if (name) strips.push(name)
  })
  const after = await toHandoff(page)
  await expect(handoff(page)).toHaveAttribute('data-scene', 'jobs')
  // The sports wait for the first box.
  expect([...strips].sort()).toEqual(['free', 'hug'])
  const title = page.locator('#handoff-title')
  const then = page.locator('.lp-then')
  await expect(title).toHaveCSS('opacity', '1')
  await expect(then).toHaveCSS('opacity', '0')
  // The title and the sentence stand on one ground: beside them the picture has one colour from edge to edge.
  const grounds = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.lp-handoff canvas')!
    const box = canvas.getBoundingClientRect()
    const reach = (el: Element) => {
      const words = document.createRange()
      words.selectNodeContents(el)
      return words.getBoundingClientRect()
    }
    return ['h2', '.lp-lead'].map((css) => {
      const words = reach(document.querySelector(`.lp-handoff ${css}`)!)
      const at = (x: number) =>
        [
          ...canvas
            .getContext('2d')!
            .getImageData(
              ((x - box.left) * canvas.width) / box.width,
              ((words.bottom - 2 - box.top) * canvas.height) / box.height,
              1,
              1,
            ).data,
        ].join()
      return at(words.left + 2) === at(words.right - 2)
    })
  })
  expect(grounds).toEqual([true, true])
  // No time moves a box.
  await after(1)
  const first = await ink(page)
  await after(3)
  expect(await ink(page)).toBe(first)
  const done = async (part: number) => {
    await carry(page, part)
    await after(1)
    await expect(page.locator('.lp-reel')).toBeInViewport({ ratio: 0.9 })
    return Number(await handoff(page).getAttribute('data-done'))
  }
  const there = []
  for (const part of [0, 0.3, 0.5, 0.7, 0.85, 0.99]) there.push(await done(part))
  expect(there[0]).toBe(0)
  expect(there.at(-1)).toBe(5)
  expect(there).toEqual([...there].sort())
  expect(new Set(there).size).toBeGreaterThanOrEqual(5)
  // The same way back.
  expect(await done(0.5)).toBe(there[2])
  expect(await done(0)).toBe(0)
  const stop = handoff(page).getByRole('button', { name: msg('vi', 'Landing.handoff.stop') })
  await expect(stop).toBeHidden()

  await carry(page, 1.1)
  await expect(async () => {
    await after(2)
    await expect(handoff(page)).toHaveAttribute('data-scene', 'play', { timeout: 200 })
  }).toPass()
  await expect(title).toHaveCSS('opacity', '0')
  await expect(then).toHaveCSS('opacity', '1')
  await expect.poll(() => new Set(strips).size).toBe(10)

  const box = (await stop.boundingBox())!
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
  await stop.focus()
  await page.keyboard.press('Enter')
  await expect(stop).toHaveAttribute('aria-pressed', 'true')
  const at = await ink(page)
  await after(1)
  expect(await ink(page)).toBe(at)
  await page.keyboard.press('Enter')
  await after(1)
  expect(await ink(page)).not.toBe(at)
  // Back up while a sport is played: the boxes are there again.
  expect(await done(0.5)).toBe(there[2])
  await expect(handoff(page)).toHaveAttribute('data-scene', 'jobs')
  // Out of view it stands still too.
  await scrollInto(page, '.lp-foot')
  await after(0.5)
  const away = await ink(page)
  await after(1)
  expect(await ink(page)).toBe(away)
})

test('the five jobs are text: for a screen reader, without motion and without code', async ({
  page,
  browser,
}) => {
  await still(page)
  await page.goto('/vi')
  await scrollInto(page, '#handoff')
  await expect(handoff(page)).toHaveAttribute('data-live', 'still')
  const bare = await browser.newContext({
    javaScriptEnabled: false,
    viewport: page.viewportSize()!,
  })
  for (const p of [page, await bare.newPage()]) {
    if (p !== page) await p.goto(new URL('/vi', page.url()).href)
    const section = p.locator('.lp-handoff')
    await expect(section.getByRole('heading', { level: 2 })).toHaveCount(1)
    for (const key of ['title', 'then'] as const)
      await expect(
        section.getByText(msg('vi', `Landing.handoff.${key}`).split('\n')[0]!),
      ).toHaveCSS('opacity', '1')
    for (const [i, id] of JOBS.entries())
      await expect(section.getByRole('listitem').nth(i)).toHaveText(
        `${msg('vi', `Landing.handoff.jobs.${id}`)}: ${msg('vi', `Landing.handoff.done.${id}`)}`,
      )
    await expect(section.locator('button')).toBeHidden()
  }
  await expect(page.locator('.lp-handoff canvas')).toHaveAttribute('aria-hidden', 'true')
  await bare.close()
})

test('each title of the night pitch has its sentence, and the button stays where it is', async ({
  page,
}) => {
  await page.goto('/vi')
  const team = page.locator('.lp-team')
  const at = async (part: number, now: 'short' | 'full', other: 'short' | 'full') => {
    await scrollInto(page, '#team', part)
    await expect(team.getByText(msg('vi', `Landing.team.${now}Body`))).toBeVisible()
    await expect(team.getByText(msg('vi', `Landing.team.${other}Body`))).toBeHidden()
    return (await team.locator('.lp-btn').boundingBox())!.y
  }
  await expect(async () => {
    await scrollInto(page, '#team', 0.5)
    await expect(team).toHaveAttribute('data-full', { timeout: 500 })
  }).toPass()
  const before = await at(0.1, 'short', 'full')
  expect(await at(0.9, 'full', 'short')).toBeCloseTo(before, 0)
})

test('the strengths and the sports have depth: each layer comes up at its own pace', async ({
  page,
}) => {
  await page.goto('/vi')
  for (const [section, layers] of [
    [
      '#after',
      [
        '#after > .lp-crowd',
        '#after > .lp-beams',
        "#after > [data-layer='pitch']",
        "#after > [data-layer='bench']",
        ...(page.viewportSize()!.width > 900 ? ['.lp-skills', '.lp-pc'] : []),
      ],
    ],
    [
      '.lp-sports',
      [
        '.lp-sports li:nth-child(1)',
        '.lp-sports li:nth-child(2)',
        '.lp-panel > img[data-first]',
        '.lp-panel > .lp-place > img',
      ],
    ],
  ] as const) {
    await page.locator(section).evaluate((el) => {
      scrollTo({ top: el.getBoundingClientRect().top + scrollY - 200, behavior: 'instant' })
    })
    /** How far each has moved on the screen. */
    const places = () =>
      page.evaluate(
        (all) =>
          new Promise<number[]>((done) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                done(all.map((css) => document.querySelector(css)!.getBoundingClientRect().top)),
              ),
            ),
          ),
        [...layers],
      )
    const before = await places()
    await page.evaluate(() => scrollBy({ top: 300, behavior: 'instant' }))
    const moved = (await places()).map((y, i) => Math.round(before[i]! - y))
    const sorted = [...moved].sort((a, b) => a - b)
    for (let i = 1; i < sorted.length; i++)
      expect(sorted[i]! - sorted[i - 1]!, `${section}: ${moved.join(', ')}`).toBeGreaterThan(5)
  }
})

test('an answer opens and closes smoothly, turns round on the way, and the browser finds its words', async ({
  page,
}) => {
  await page.goto('/vi')
  const all = page.locator('.lp-answers > details')
  const high = (i: number) => all.nth(i).evaluate((el) => el.getBoundingClientRect().height)
  await page.locator('#faq').scrollIntoViewIfNeeded()
  const closed = await high(1)
  const open = await high(0)
  await all.nth(1).locator('summary').click()
  // One closes while the other opens: for a moment both are between.
  await expect.poll(() => high(1), { intervals: [20] }).toBeGreaterThan(closed + 4)
  await expect(all.nth(0)).not.toHaveAttribute('open')
  await expect.poll(() => high(0)).toBeLessThan(open - 10)
  await expect.poll(() => high(0)).toBeCloseTo(closed, 0)
  await expect(all.nth(1).locator('summary')).toBeInViewport()
  const full = await high(1)
  // Pressed twice within the time of one: it ends where the last press says.
  const other = all.nth(2).locator('summary')
  await other.click()
  await other.click()
  await expect.poll(() => high(2)).toBeCloseTo(closed, 0)
  expect(full).toBeGreaterThan(closed + 20)
  // Hidden until found, as a native answer is: the browser's own search still opens it.
  expect(
    await all.nth(3).evaluate((el) => getComputedStyle(el, '::details-content').contentVisibility),
  ).toBe('hidden')
})

test('the name on the card stands clear of the strengths under it', async ({ page }) => {
  await page.goto('/vi')
  await scrollInto(page, '.lp-pc')
  const gap = await page.evaluate(() => {
    const at = (css: string) => document.querySelector(css)!.getBoundingClientRect()
    return at('.lp-pc ol').top - at('.lp-pc b').bottom
  })
  expect(gap).toBeGreaterThanOrEqual(0)
})

test('the way back to the top stays in its corner, and nothing that rests there is under it', async ({
  page,
}) => {
  await page.goto('/vi')
  const top = page.getByRole('link', { name: msg('vi', 'Landing.toTop') })
  await expect(top).toBeHidden()
  const places = new Set<string>()
  for (const css of ['#city', '#features', '#showcase', '#handoff', '#faq', '.lp-last', '.lp-foot'])
    for (const part of [0.5, 1]) {
      await scrollInto(page, css, part)
      await expect(top).toBeVisible()
      const box = (await top.boundingBox())!
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(52)
      places.add(`${Math.round(box.x)} ${Math.round(box.y)}`)
      const under = await page.evaluate(() => {
        const a = document.querySelector('.lp-top')!.getBoundingClientRect()
        // At the end of the page nothing can be scrolled free any more; a pause button stands still with its section.
        const all = document.querySelectorAll(
          scrollY + innerHeight > document.documentElement.scrollHeight - 2
            ? '.lp-foot :is(a, button), .lp-stop'
            : '.lp-stop',
        )
        return [...all]
          .filter((other) => {
            const b = other.getBoundingClientRect()
            return (
              b.width > 1 &&
              Math.min(a.right, b.right) > Math.max(a.left, b.left) &&
              Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)
            )
          })
          .map((other) => other.className || other.textContent)
      })
      expect(under, `${css} ${part}`).toEqual([])
    }
  expect([...places]).toHaveLength(1)
  // What is small never passes below it, wherever the page is scrolled to.
  const passes = await page.evaluate(() => {
    const a = document.querySelector('.lp-top')!.getBoundingClientRect()
    const small =
      '.lp-answers summary > i, .lp-last .lp-btn, .lp-credit, .lp-foot :is(nav a, button, .lp-lang a)'
    return [...document.querySelectorAll(small)]
      .filter((el) => el.getBoundingClientRect().right > a.left)
      .map((el) => el.textContent || el.tagName)
  })
  expect(passes).toEqual([])
  await top.click()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  await expect(page.locator('#landing-title')).toBeFocused()
  await expect(top).toBeHidden()
})

test('the ball that rolls to the questions never touches their title', async ({
  page,
  browser,
  baseURL,
}) => {
  for (const width of page.viewportSize()!.width > 900 ? [1024, 1280, 1440, 1920] : [360, 390])
    for (const locale of ['vi', 'en']) {
      const context = await browser.newContext({ baseURL, viewport: { width, height: 800 } })
      const p = await context.newPage()
      await p.goto(`/${locale}`)
      const gap = await p.evaluate(async () => {
        const title = document.querySelector('.lp-questions h2')!
        const ball = document.querySelector('.lp-seam[data-ball=basketball] > img')!
        const words = document.createRange()
        words.selectNodeContents(title)
        const frame = () =>
          new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const from = title.getBoundingClientRect().top + scrollY - innerHeight - 300
        let least = Infinity
        for (let y = 0; y < innerHeight + 700; y += 40) {
          scrollTo({ top: from + y, behavior: 'instant' })
          await frame()
          // The box of a turning picture is larger than the ball in it.
          const box = ball.getBoundingClientRect()
          const r = (ball as HTMLElement).offsetWidth / 2
          const [x, z] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2]
          for (const line of words.getClientRects()) {
            const near = Math.hypot(
              x - Math.min(line.right, Math.max(line.left, x)),
              z - Math.min(line.bottom, Math.max(line.top, z)),
            )
            least = Math.min(least, near - r)
          }
        }
        return least
      })
      expect(gap, `${locale} ${width}`).toBeGreaterThan(0)
      await context.close()
    }
})
