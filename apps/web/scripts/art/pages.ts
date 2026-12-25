/**
 * Before and after on the real pages, without changing one: a running e2e server (E2E_BASE_URL) is
 * photographed, then the proposed drawings are put into the open page and it is photographed again.
 * `tsx scripts/art/pages.ts <out dir>`
 */
import { chromium, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { stubMapTiles } from '../../e2e/map-tiles'
import { svg, type Picture } from '../../src/components/art/draw'
import { perform, portrait, sportAct } from '../../src/components/art/acts'
import { PEOPLE, type PersonId } from '../../src/components/art/people'
import { castFor } from '../../src/components/art/pick'
import { figureMarkup, shadowMarkup } from '../../src/components/brand/figure-markup'
import { SCENES } from '../../src/components/art/scenes'

const out = process.argv[2] ?? 'shots'
const base = process.env.E2E_BASE_URL ?? 'http://localhost:3187'
mkdirSync(out, { recursive: true })
const css = readFileSync(new URL('../../src/styles/art.css', import.meta.url), 'utf8')

/** Somebody of the cast on the drawn player's own box. */
const standing = (id: PersonId): Picture => ({ ...portrait(id), view: [-95, -232, 190, 240] })
/** Which drawn player (by its place in the page) becomes what. */
type Swap = { at: string; nth?: number; html: string; css?: string; beside?: boolean }

const swap = (page: Page, swaps: Swap[]) =>
  page.evaluate((list) => {
    const found = list.map(
      (s) => [s, document.querySelectorAll<HTMLElement>(s.at)[s.nth ?? 0]] as const,
    )
    for (const [s, el] of found) {
      if (!el) throw new Error(`nothing at ${s.at} ${s.nth ?? 0}`)
      const box = document.createElement('div')
      box.innerHTML = s.html
      const drawn = box.firstElementChild as SVGElement
      drawn.style.cssText = s.css ?? 'height:100%;width:auto'
      if (s.beside) el.parentElement!.insertBefore(drawn, el)
      else {
        el.replaceChildren(drawn)
        if (s.css?.includes('--own')) el.style.height = 'auto'
      }
    }
  }, swaps)

const LEVELS = [perform('laces'), perform('wave'), perform('dink', ['veteran']), perform('spike')]
const PAGES: {
  name: string
  as?: string
  path: string
  swaps: (page: Page) => Promise<Swap[]> | Swap[]
}[] = [
  {
    name: 'landing',
    path: '/vi',
    swaps: () => [
      ...LEVELS.map((p, nth): Swap => ({ at: 'main a > .player, a > .player', nth, html: svg(p) })),
      ...castFor('landing', 2, ['winger', 'friend', 'veteran', 'setter']).map((id, nth): Swap => ({
        at: '.know-line .player',
        nth,
        html: svg(standing(id)),
      })),
      { at: '.blank-card .player', html: svg(perform('phone')) },
    ],
  },
  {
    name: 'games-empty',
    as: 'e2e_player',
    path: '/vi/games?box=EMPTY&for=me',
    swaps: () => [
      {
        at: '.player-small',
        html: svg(SCENES.noGames()),
        css: '--own:1;width:min(100%,340px);height:auto',
      },
    ],
  },
  {
    // The free place keeps the "?" kit; a player of the game's own cast plays to it.
    name: 'game',
    as: 'e2e_quick_mobile-390',
    path: 'GAME',
    swaps: (page) => {
      const id = page.url().split('/').pop()!.split('?')[0]!
      const [who] = castFor(id)
      const free = `<svg viewBox="-95 -232 190 240" data-player="stand" data-kit="tomato" data-skin="0" data-wear="0">${shadowMarkup('stand', null)}${figureMarkup({ move: 'stand', sport: null, number: 7 })}</svg>`
      return [
        {
          at: '.hero-figures .player',
          beside: true,
          html: svg({ ...sportAct('football', PEOPLE[who!])!, view: [-95, -232, 190, 240] }),
          css: 'height:100%;width:auto;margin-right:calc(var(--figure) * -.16)',
        },
        { at: '.hero-figures .player', html: free, css: 'height:100%;width:auto' },
      ]
    },
  },
  {
    name: 'home',
    as: 'e2e_quick_mobile-390',
    path: '/vi/home',
    swaps: (page) =>
      page.viewportSize()!.width < 761
        ? [
            {
              at: '.home-hello .player',
              html: svg(perform('laces')),
              css: 'height:100%;width:auto',
            },
          ]
        : [
            {
              at: '.home-hello .player',
              html: svg(SCENES.teamIdle()),
              css: '--own:1;height:12.5rem;width:auto',
            },
          ],
  },
]

const browser = await chromium.launch()
const only = process.argv[3]
const SIZES = [
  ['390', 390, 844],
  ['1440', 1440, 900],
] as const

/** A real game's address, from the feed. */
async function gamePath(page: Page) {
  await page.goto('/vi/games?for=me')
  const link = page.locator('a[href*="/games/"]')
  const hrefs = await link.evaluateAll((as) => as.map((a) => a.getAttribute('href')!))
  const found = hrefs.find((h) => /games\/[0-9a-f-]{36}/.test(h))
  if (found) return found
  const html = await page.content()
  const id =
    /games\/([0-9a-f]{8}-[0-9a-f-]{27})/.exec(html)?.[1] ??
    /"id\\?":\\?"([0-9a-f]{8}-[0-9a-f-]{27})/.exec(html)?.[1]
  if (!id) throw new Error('no game in the feed')
  return `/vi/games/${id}`
}

async function shoot(
  p: (typeof PAGES)[number],
  [size, width, height]: (typeof SIZES)[number],
  theme: 'light' | 'dark',
) {
  const context = await browser.newContext({
    viewport: { width, height },
    locale: 'vi-VN',
    colorScheme: theme,
    reducedMotion: 'reduce',
    baseURL: base,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: base,
          localStorage: [
            { name: 'scm-location-asked', value: '1' },
            { name: 'theme', value: theme },
          ],
        },
      ],
    },
  })
  const page = await context.newPage()
  await stubMapTiles(page)
  if (p.as) await page.goto(`/api/test-auth?as=${p.as}&next=/vi/home`)
  await page.goto(
    p.path === 'GAME'
      ? await gamePath(page)
      : p.path.replace('EMPTY', '16.0400,108.2000,16.0800,108.2400'),
  )
  await page.waitForTimeout(1000)
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const file = (when: string) => `${out}/${p.name}-${size}-${theme}-${when}.png`
  await page.screenshot({ path: file('before'), fullPage: true })
  await page.addStyleTag({ content: css })
  await swap(page, await p.swaps(page))
  await page.screenshot({ path: file('after'), fullPage: true })
  await context.close()
}

const jobs = PAGES.filter((p) => !only || p.name === only).flatMap((p) =>
  SIZES.flatMap((s) =>
    (['light', 'dark'] as const).map(
      (t) => () =>
        shoot(p, s, t).catch((e: Error) => console.error(p.name, s[0], t, e.message.slice(0, 300))),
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
