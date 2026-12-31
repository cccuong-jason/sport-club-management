import { expect, test, type Page } from '@playwright/test'
import { hasVietnamese } from '../../../tooling/vietnamese.mjs'
import { msg, msgRe, type Locale } from './messages'

/** Test-only sign-in; see src/lib/server/test-auth.ts. */
async function signIn(page: Page, next: string) {
  await page.goto(`/api/test-auth?as=e2e_admin&next=${encodeURIComponent(next)}`)
}

// Signed-in pages and the message key of their h1; Home's names the next opponent.
const PAGES: Array<[path: string, heading: string | RegExp]> = [
  ['/home', /Tan Dinh United/],
  // The club's name.
  ['/team', /FC Ben Nghe/],
  ['/games', 'Games.title'],
  ['/games/mine', 'Games.mineTitle'],
  ['/games/new', 'GameForm.title.sport'],
  ['/profile/edit', 'Profile.title'],
  ['/teams', 'Teams.title'],
  ['/onboarding', 'Onboarding.title'],
  ['/venues', 'Venues.title'],
  ['/dashboard', 'Dashboard.title'],
  ['/events', 'Events.title'],
  ['/funds', 'Funds.title'],
  ['/voting', 'Voting.title'],
  ['/seasons', 'Seasons.title'],
  ['/calendar', 'Calendar.title'],
  ['/reports/attendance', 'Reports.attendance.title'],
]

for (const locale of ['vi', 'en'] as Locale[]) {
  test(`signed-in pages render ${locale} copy from the messages files`, async ({ page }) => {
    await signIn(page, `/${locale}/dashboard`)
    for (const [path, heading] of PAGES) {
      await page.goto(`/${locale}${path}`)
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: typeof heading === 'string' ? msgRe(locale, heading) : heading,
        }),
      ).toBeVisible()
      if (locale === 'en') {
        // Seed data is ASCII, so any Vietnamese on an English page is untranslated copy; only the
        // product's own name is the same in both.
        const text = (await page.locator('main').innerText()).replaceAll(
          msg('en', 'Brand.name'),
          '',
        )
        const offending = text.split('\n').filter((line) => hasVietnamese(line))
        expect(offending, `${path} shows Vietnamese in English`).toEqual([])
      }
    }
  })
}
