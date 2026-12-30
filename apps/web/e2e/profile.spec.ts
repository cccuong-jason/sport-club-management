import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { expectNoLines, expectSoft, expectTouchTargets } from './calm'
import { msg, type Locale } from './messages'

/* The card and the information page (ADR 0070), for people who sign up in the test. */

const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const P = (key: string) => vi(`PlayerCard.positions.${key}`)
const I = (key: string, values?: Record<string, string | number>) =>
  vi(`Profile.info.${key}`, values)
let count = 0
// A worker that starts again after a failure must not meet the same people.
const run = Date.now().toString(36)
async function arrive(page: Page, path: string, locale: Locale = 'vi') {
  const who = `prof_${test.info().project.name}_${run}_${++count}`.toLowerCase()
  await page.request.get(`/api/test-auth?as=${who}`, { maxRedirects: 0 })
  await page.request.post(`/api/test-auth/account?email=${who}%40example.com`)
  await page.goto(`/${locale}${path}`)
}
async function expectGood(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0)
  await expectNoLines(page)
  await expectSoft(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
}
async function makeCard(page: Page, city?: string) {
  await arrive(page, '/profile')
  await expectGood(page)
  if (city) await page.getByLabel(vi('Profile.create.province')).selectOption(city)
  await page.getByRole('button', { name: vi('Profile.create.accept') }).click()
  await expect(page.getByRole('heading', { name: vi('Profile.create.title') })).toHaveCount(0)
  // Nothing is made up for somebody new: no matches, no score, no level.
  await expect(page.locator('[data-hero="football"]')).toBeVisible()
  await expect(page.locator('main')).toContainText(vi('Profile.card.attendanceNone'))
  await expect(page.locator('main')).toContainText(vi('Profile.card.noScores'))
  await expect(page.locator('main')).toContainText(vi('Profile.levelNone'))
}

test('a sport is added, gets a position on its court, and has a card of its own', async ({
  page,
}) => {
  test.slow()
  await makeCard(page)
  await page.getByRole('link', { name: vi('Profile.card.add') }).click()
  await expect(page).toHaveURL(/add=1/)
  await expectGood(page)
  await page.getByRole('button', { name: vi('Sports.volleyball') }).click()
  await expect(page).toHaveURL(/sport=volleyball/)
  await expect(page.locator('[data-hero="volleyball"]')).toBeVisible()
  // The card they had stays, with football's ratings, which are not volleyball's.
  await expect(page.getByRole('link', { name: vi('Sports.football') })).toBeVisible()
  await expect(page.locator('main')).toContainText(vi('Profile.card.closed'))
  await expect(page.locator('main')).not.toContainText(vi('Profile.levelNone'))
  await expectGood(page)

  await page.goto('/vi/profile/edit')
  await expectGood(page)
  await page
    .locator('.court-sports')
    .getByRole('button', { name: vi('Sports.volleyball') })
    .click()
  const setter = page.getByRole('radio', { name: P('setter') })
  // Without a click: the arrows go through the group.
  await page.getByRole('radio', { name: I('noPosition') }).focus()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('radio', { name: P('libero') })).toBeChecked()
  await page.keyboard.press('ArrowUp')
  await expect(setter).toBeChecked()
  await page.getByRole('button', { name: I('save') }).click()
  await expect(page.getByText(vi('Actions.profileSaved')).first()).toBeVisible()
  await page.reload()
  await page
    .locator('.court-sports')
    .getByRole('button', { name: vi('Sports.volleyball') })
    .click()
  await expect(setter).toBeChecked()
  await page.goto('/vi/profile?sport=volleyball')
  await expect(page.locator('.profile-place')).toContainText(P('setter'))
  // It is on the card for its position now; the button that takes an empty sport off is gone.
  await expect(
    page.getByRole('button', {
      name: vi('Profile.card.remove', { sport: vi('Sports.volleyball') }),
    }),
  ).toHaveCount(0)
})

test('an empty sport can be taken off again', async ({ page }) => {
  await makeCard(page)
  await page.goto('/vi/profile?add=1')
  await page.getByRole('button', { name: vi('Sports.tennis') }).click()
  await page
    .getByRole('button', { name: vi('Profile.card.remove', { sport: vi('Sports.tennis') }) })
    .click()
  await expect(page).toHaveURL(/\/profile$/)
  await expect(page.getByRole('link', { name: vi('Sports.tennis') })).toHaveCount(0)
})

test('information: a photo, a birthday that never was, and what was typed stays', async ({
  page,
}) => {
  await arrive(page, '/profile/edit')
  await page.getByLabel(I('phone')).fill('0900 000 002')
  await page.getByLabel(I('day'), { exact: true }).selectOption('30')
  await page.getByLabel(I('month'), { exact: true }).selectOption('2')
  await page.getByLabel(I('year'), { exact: true }).fill('1999')
  await page.getByRole('button', { name: I('save') }).click()
  await expect(page.getByText(vi('Actions.profileBirthdayInvalid'))).toBeVisible()
  await expect(page.getByLabel(I('phone'))).toHaveValue('0900 000 002')
  await page.getByLabel(I('day'), { exact: true }).selectOption('27')
  await page.locator('input[name=avatar]').setInputFiles('public/sport/all-card-400.v1.webp')
  await expect(page.getByText(I('photoReady'))).toBeVisible()
  await page.getByRole('button', { name: I('save') }).click()
  await expect(page.getByText(vi('Actions.profileSaved')).first()).toBeVisible()
  await page.reload()
  await expect(page.getByLabel(I('year'), { exact: true })).toHaveValue('1999')
  await expect(page.locator('.profile-portrait img')).toBeVisible()
})

test('the avatar is the last thing in the bar, and a card that is not there is not found', async ({
  page,
}) => {
  await arrive(page, '/profile')
  const right = await page.evaluate(
    () =>
      [...document.querySelectorAll('.topbar-inner :is(button, a)')]
        .map((e) => [e.getBoundingClientRect(), e] as const)
        .filter(([r]) => r.width > 0)
        .sort(([a], [b]) => b.right - a.right)[0]![1].textContent,
  )
  expect(right).toContain(vi('Shell.accountMenu'))
  const r = await page.goto('/vi/p/aaaaaaaaaaaaa')
  expect(r!.status()).toBe(404)
})

for (const width of [320, 360, 768]) {
  test(`five roles on the court at ${width}px: none touches another`, async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile-390', 'one run is enough')
    await page.setViewportSize({ width, height: 800 })
    await makeCard(page)
    await page.goto('/vi/profile?add=1')
    await page.getByRole('button', { name: vi('Sports.volleyball') }).click()
    await expect(page).toHaveURL(/sport=volleyball/)
    await page.goto('/vi/profile/edit')
    await page
      .locator('.court-sports')
      .getByRole('button', { name: vi('Sports.volleyball') })
      .click()
    const boxes = await page.locator('.court-place:visible').evaluateAll((all) =>
      all.map((e) => {
        const words = e.querySelector('span')!.getBoundingClientRect()
        const { width: w, height: h } = e.getBoundingClientRect()
        return { left: words.left, right: words.right, top: words.top, bottom: words.bottom, w, h }
      }),
    )
    expect(boxes).toHaveLength(5)
    for (const [i, a] of boxes.entries()) {
      expect(Math.min(a.w, a.h)).toBeGreaterThanOrEqual(44)
      expect(a.left).toBeGreaterThanOrEqual(0)
      expect(a.right).toBeLessThanOrEqual(width)
      for (const b of boxes.slice(i + 1))
        expect(a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top).toBe(
          true,
        )
    }
    await expectGood(page)
  })
}

test('from five sports on: equal cells in fours, which the chosen ball does not move', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile-390', 'one run is enough')
  test.slow()
  await makeCard(page, 'ho-chi-minh-city')
  const cells = page.locator('.sport-switch > li')
  const look = () =>
    cells.evaluateAll((all) => {
      const { top } = all[0]!.parentElement!.getBoundingClientRect()
      return all.map((e) => {
        const cell = e.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(e.querySelector('span')!)
        const name = range.getBoundingClientRect()
        const inside = name.left >= cell.left - 0.5 && name.right <= cell.right + 0.5
        return [cell.left, cell.top - top, cell.width, cell.height, inside ? 1 : 0].map(Math.round)
      })
    })
  for (const sport of ['volleyball', 'badminton', 'tennis', 'basketball', 'pickleball', 'futsal']) {
    await page.goto('/vi/profile?add=1')
    await page.getByRole('button', { name: vi(`Sports.${sport}`), exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`sport=${sport}`))
    const n = await cells.count()
    if (n < 5) continue
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`/vi/profile?sport=${sport}`)
      const seen = await look()
      expect(new Set(seen.map(([, , w, h, inside]) => `${w} ${h} ${inside}`)).size).toBe(1)
      expect(seen[0]![4]).toBe(1)
      expect(new Set(seen.map(([, top]) => top)).size).toBe(Math.ceil(n / 4))
      await page.goto('/vi/profile?sport=football')
      expect(await look(), `${n} at ${width}px`).toEqual(seen)
      // The city: its short name, on one line, beside the player.
      const city = page.locator('.profile-place p > span')
      await expect(city).toHaveText(vi('GamesMap.area.short.ho-chi-minh-city'))
      const [lines, room] = await city.evaluate((e) => {
        const range = document.createRange()
        range.selectNodeContents(e)
        const own = range.getBoundingClientRect()
        const near = [...document.querySelectorAll('.profile-figure svg path')]
          .map((p) => p.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.top < own.bottom && r.bottom > own.top)
        return [range.getClientRects().length, Math.min(...near.map((r) => r.left)) - own.right]
      })
      expect(lines).toBe(1)
      expect(room).toBeGreaterThanOrEqual(12)
    }
    await expectGood(page)
  }
})

for (const locale of ['vi', 'en'] as const) {
  test(`no line of a court runs through a name, in all eight sports (${locale})`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'mobile-390', 'one run is enough')
    test.slow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await makeCard(page)
    for (const sport of [
      'futsal',
      'basketball',
      'volleyball',
      'badminton',
      'tennis',
      'pickleball',
      'table_tennis',
    ]) {
      await page.goto('/vi/profile?add=1')
      await page.getByRole('button', { name: vi(`Sports.${sport}`), exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`sport=${sport}`))
      // Nor does the page's edge cut the player, the racket or the ball.
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 800 })
        const [left, right] = await page.locator('.profile-figure').evaluate((figure) => {
          const parts = [...figure.querySelectorAll('svg path, svg circle, svg ellipse')]
            .map((e) => e.getBoundingClientRect())
            .filter((r) => r.width > 0)
          return [Math.min(...parts.map((r) => r.left)), Math.max(...parts.map((r) => r.right))]
        })
        expect(left, `${sport} at ${width}px`).toBeGreaterThan(0)
        expect(right, `${sport} at ${width}px`).toBeLessThanOrEqual(width)
      }
    }
    await page.goto(`/${locale}/profile/edit`)
    const sports = page.locator('.court-sports button')
    await expect(sports).toHaveCount(8)
    for (const width of [320, 360, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      for (let i = 0; i < 8; i++) {
        await sports.nth(i).click()
        const touched = await page.evaluate(() => {
          const seen = (e: Element) => e.getBoundingClientRect().width > 0
          const path = [...document.querySelectorAll<SVGPathElement>('.court-lines')].find(seen)!
          const matrix = path.getScreenCTM()!
          const points: DOMPoint[] = []
          for (let d = 0; d <= path.getTotalLength(); d += 0.25)
            points.push(path.getPointAtLength(d).matrixTransform(matrix))
          return [...document.querySelectorAll('.court-place span')]
            .filter(seen)
            .flatMap((name) => {
              const range = document.createRange()
              range.selectNodeContents(name)
              return [...range.getClientRects()].some((r) =>
                points.some(
                  (p) => p.x > r.left - 1 && p.x < r.right + 1 && p.y > r.top && p.y < r.bottom,
                ),
              )
                ? [name.textContent]
                : []
            })
        })
        expect(touched, `${width}px, sport ${i}`).toEqual([])
      }
    }
  })
}
