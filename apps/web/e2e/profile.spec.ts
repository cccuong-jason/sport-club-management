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
  await arrive(page, '/profile?create=1')
  await expectGood(page)
  if (city) await page.getByLabel(vi('Profile.create.province')).selectOption(city)
  await page.getByRole('button', { name: vi('Profile.create.accept') }).click()
  await expect(page.getByRole('heading', { name: vi('Profile.create.title') })).toHaveCount(0)
  // Nothing is made up for somebody new: no matches, no score, no level.
  await expect(page.locator('.card-stage[data-sport="football"]')).toBeVisible()
  await expect(page.locator('main')).toContainText(vi('Lead.card.noMatches'))
  await expect(page.locator('main')).toContainText(vi('Lead.card.new'))
  await expect(page.locator('main')).toContainText(vi('Lead.card.levelNone'))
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
  await expect(page.locator('.card-stage[data-sport="volleyball"]')).toBeVisible()
  // The card they had stays; volleyball's has no number yet.
  await expect(page.getByRole('link', { name: vi('Sports.football') })).toBeVisible()
  await expect(page.locator('.pcard-front .card-num')).toHaveText('?')
  await expect(page.locator('main')).not.toContainText(vi('Lead.card.levelNone'))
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
  await expect(page.locator('.pcard-front')).toContainText(P('setter'))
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
  const born = page.getByLabel(I('birthday'), { exact: true })
  // Digits alone: the slashes come by themselves.
  await born.pressSequentially('30021999')
  await expect(born).toHaveValue('30/02/1999')
  await page.getByRole('button', { name: I('save') }).click()
  await expect(page.getByText(I('birthdayWrong'))).toBeVisible()
  await expect(born).toBeFocused()
  await expectGood(page)
  await expect(page.getByLabel(I('phone'))).toHaveValue('0900 000 002')
  await born.fill('27/02/1999')
  await page.locator('input[name=avatar]').setInputFiles('public/sport/all-card-400.v1.webp')
  await expect(page.getByText(I('photoReady'))).toBeVisible()
  await page.getByRole('button', { name: I('save') }).click()
  await expect(page.getByText(vi('Actions.profileSaved')).first()).toBeVisible()
  await page.reload()
  await expect(born).toHaveValue('27/02/1999')
  await expect(page.locator('.profile-portrait img')).toBeVisible()
})

test('the avatar is the last thing in the bar, and a card that is not there is not found', async ({
  page,
}) => {
  await arrive(page, '/home')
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

test('public asks once and says what others see; private closes the link at once', async ({
  page,
  browser,
}) => {
  const S = (key: string) => vi(`Card.sees.${key}`)
  await makeCard(page)
  const who = page.getByRole('region', { name: vi('Profile.card.whoSees') })
  const pick = (key: string) => who.getByRole('button', { name: S(key) })
  await expect(pick('private')).toHaveAttribute('aria-pressed', 'true')
  await pick('public').click()
  const dialog = page.getByRole('dialog', { name: S('ask') })
  await expect(dialog).toContainText(S('never'))
  await expectNoSeriousA11yViolations(page)
  await expectTouchTargets(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(pick('private')).toHaveAttribute('aria-pressed', 'true')
  await pick('public').click()
  await dialog.getByRole('button', { name: S('yes') }).click()
  await expect(pick('public')).toHaveAttribute('aria-pressed', 'true')
  await expect(who).toContainText(vi('Lead.card.public'))
  await expectGood(page)
  const link = await who
    .getByRole('link', { name: vi('Profile.card.openPublic') })
    .getAttribute('href')
  // Somebody who is not signed in.
  const other = await browser.newContext()
  const guest = await other.newPage()
  const seen = await guest.goto(link!)
  expect(seen!.status()).toBe(200)
  expect(seen!.headers()['cache-control']).toContain('no-store')
  await pick('private').click()
  await expect(pick('private')).toHaveAttribute('aria-pressed', 'true')
  await expect(who).toContainText(vi('Lead.card.private'))
  expect((await guest.reload())!.status()).toBe(404)
  await other.close()
})

test('the notice before a card: three lines, and the whole text one press away', async ({
  page,
}) => {
  await arrive(page, '/profile?create=1')
  const C = (key: string) => vi(`PlayerCard.consent.${key}`)
  const notice = page.getByRole('region', { name: C('title') })
  await expect(notice.getByRole('listitem')).toHaveCount(3)
  await expect(notice.getByText(C('legalBasis'))).toBeHidden()
  await notice.getByText(C('whole')).click()
  for (const key of ['intro', 'dataCollected', 'ratings', 'visibility', 'rights', 'legalBasis'])
    await expect(notice.getByText(C(key), { exact: true })).toBeVisible()
  await expectGood(page)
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
  const cells = page.locator('.sport-switch .segmented:not([data-rubber-copy]) > a')
  const look = () =>
    cells.evaluateAll((all) => {
      const { top } = all[0]!.parentElement!.getBoundingClientRect()
      return all.map((e) => {
        const cell = e.getBoundingClientRect()
        const span = e.querySelector('span')!
        const range = document.createRange()
        range.selectNodeContents(span)
        const name = range.getBoundingClientRect()
        // The last cell adds a sport: a sign, and a name for a screen reader only.
        const inside =
          span.matches('.sr-only') ||
          (name.left >= cell.left - 0.5 && name.right <= cell.right + 0.5)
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
      // The city: its short name, on the back of the card and inside it (300 units wide).
      const city = page
        .locator('.pcard-back text')
        .filter({ hasText: vi('GamesMap.area.short.ho-chi-minh-city') })
      await expect(city).toHaveCount(1)
      const right = await city.evaluate((e: SVGTextElement) => e.getBBox().x + e.getBBox().width)
      expect(right).toBeLessThanOrEqual(284)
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
      // On the card every word stays inside the shirt, and the card inside the page.
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 800 })
        const seen = await page.locator('.pcard').evaluate((card) => {
          const own = card.getBoundingClientRect()
          const words = [...card.querySelectorAll('.pcard-front text')].map((e) =>
            e.getBoundingClientRect(),
          )
          return {
            card: own.left >= 0 && own.right <= innerWidth,
            words: words.length > 1,
            inside: words.every((r) => r.left >= own.left + 4 && r.right <= own.right - 4),
            page: document.documentElement.scrollWidth <= innerWidth,
          }
        })
        expect(seen, `${sport} at ${width}px`).toEqual({
          card: true,
          words: true,
          inside: true,
          page: true,
        })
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
