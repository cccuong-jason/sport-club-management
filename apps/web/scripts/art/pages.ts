/**
 * Photographs every page that shows a drawing, for a before and after.
 * `tsx scripts/art/pages.ts <out dir> <suffix> [page,page] [vi|en] [light,dark] [390,1440]`
 * against a running e2e server (E2E_BASE_URL). E2E_GAMES is a JSON file with the seeded games'
 * `{ id, venue_name }`.
 */
import { chromium, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { stubMapTiles } from '../../e2e/map-tiles'

const [
  out = 'shots',
  suffix = 'now',
  only,
  lang = 'vi',
  themes = 'light,dark',
  widths = '390,1440',
] = process.argv.slice(2)
const base = process.env.E2E_BASE_URL ?? 'http://localhost:3187'
const games: { id: string; venue_name: string }[] = process.env.E2E_GAMES
  ? JSON.parse(readFileSync(process.env.E2E_GAMES, 'utf8'))
  : []
const game = (venue: string) => `/games/${games.find((g) => g.venue_name === venue)?.id}`
mkdirSync(out, { recursive: true })

type Shot = {
  as?: string
  path: string
  /** Shows the state to photograph. */
  then?: (page: Page) => Promise<unknown>
  /** The location sheet opens by itself. */
  asks?: boolean
  /** What is on the screen only. */
  screen?: boolean
}
const NEW = 'e2e_new_later_mobile-390'
const PAGES: Record<string, Shot> = {
  landing: { path: '' },
  'sign-in': { path: '/sign-in' },
  welcome: {
    as: NEW,
    path: '/welcome',
    then: async (page) => {
      await page
        .locator('.welcome-page button[aria-pressed], main button[aria-pressed]')
        .first()
        .click()
      for (let i = 0; i < 2; i++) {
        await page.locator('main .btn-primary, main button[type=submit]').last().click()
        await page.waitForTimeout(400)
      }
    },
  },
  home: { as: 'e2e_admin', path: '/home' },
  'home-nothing-on': { as: 'e2e_quick_mobile-390', path: '/home' },
  'location-sheet': { as: 'e2e_quick_mobile-390', path: '/home', asks: true, screen: true },
  bell: {
    as: 'e2e_quick_mobile-390',
    path: '/home',
    screen: true,
    then: (page) =>
      page.locator('header button[aria-haspopup=dialog]').filter({ visible: true }).first().click(),
  },
  games: { as: 'e2e_player', path: '/games?for=me' },
  'games-empty': { as: 'e2e_player', path: '/games?box=16.0400,108.2000,16.0800,108.2400&for=me' },
  'my-games': { as: 'e2e_admin', path: '/games/mine' },
  'my-games-empty': { as: 'e2e_quick_mobile-390', path: '/games/mine' },
  'new-game': { as: 'e2e_player', path: '/games/new' },
  'game-free-place': { as: 'e2e_quick_mobile-390', path: game('Tao Dan pitch 3') },
  'game-badminton': { as: 'e2e_quick_mobile-390', path: game('Phu Nhuan Hall') },
  'game-in': { as: 'e2e_player', path: game('Phu Tho pitch 7') },
  'game-full': { as: 'e2e_quick_mobile-390', path: game('Nguyen Du badminton hall') },
  'game-cancelled': { as: 'e2e_player', path: game('Ky Dong tennis courts') },
  teams: { as: 'e2e_admin', path: '/teams' },
  'teams-empty': { as: 'e2e_player', path: '/teams' },
  'team-choice': { as: 'e2e_player', path: '/onboarding' },
  team: { as: 'e2e_admin', path: '/team' },
  venues: { as: 'e2e_player', path: '/venues?box=10.7,106.6,10.85,106.8' },
  'venues-empty': { as: 'e2e_player', path: '/venues' },
  profile: { as: 'e2e_admin', path: '/profile' },
  'profile-new': { as: 'e2e_player', path: '/profile' },
  funds: { as: 'e2e_admin', path: '/funds' },
  'not-found': { path: '/no-such-page/at-all' },
}

const browser = await chromium.launch()
async function shoot(name: string, shot: Shot, width: number, theme: 'light' | 'dark') {
  const context = await browser.newContext({
    viewport: { width, height: width < 761 ? 844 : 900 },
    locale: lang === 'vi' ? 'vi-VN' : 'en-GB',
    colorScheme: theme,
    reducedMotion: 'reduce',
    baseURL: base,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: base,
          localStorage: [
            ...(shot.asks ? [] : [{ name: 'scm-location-asked', value: '1' }]),
            { name: 'theme', value: theme },
          ],
        },
      ],
    },
  })
  const page = await context.newPage()
  page.on('console', (m) => {
    if (m.type() === 'error' && !/404|Failed to load|Source layer/.test(m.text()))
      console.error(name, width, theme, m.text().slice(0, 200))
  })
  page.on('pageerror', (e) => console.error(name, width, theme, e.message.slice(0, 200)))
  await stubMapTiles(page)
  const path = `/${lang}${shot.path}`
  if (shot.as) await page.goto(`/api/test-auth?as=${shot.as}&next=/${lang}/profile/edit`)
  await page.goto(path)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await shot.then?.(page)
  await page.waitForTimeout(700)
  await page.screenshot({
    path: `${out}/${name}-${width}-${theme}${lang === 'vi' ? '' : `-${lang}`}-${suffix}.png`,
    fullPage: !shot.screen,
  })
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  if (wide > 0) console.error(name, width, `scrolls sideways by ${wide}`)
  await context.close()
}

const jobs = Object.entries(PAGES)
  .filter(([name]) => !only || only === 'all' || only.split(',').includes(name))
  .flatMap(([name, shot]) =>
    widths
      .split(',')
      .flatMap((w) =>
        themes
          .split(',')
          .map(
            (t) => () =>
              shoot(name, shot, Number(w), t as 'light' | 'dark').catch((e: Error) =>
                console.error(name, w, t, e.message.slice(0, 300)),
              ),
          ),
      ),
  )
// Four at a time: one small server answers them all.
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await job()
  }),
)
await browser.close()
