import {
  effectiveJobs,
  externalGamesSchema,
  listExternalGames,
  setExternalGamesEnabled,
  type Database,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { loadAreas } from '@scm/crawler'
import { beforeAll, beforeEach, expect, test } from 'vitest'
import { externalGamesHandler } from '../src/external-games'
import { createScheduler } from '../src/scheduler'

/*
 * external_games_refresh (ADR 0074) from a page to the public list. Pages, names and ids are made
 * up; every "secret" stands for what the real pages carry and we must not keep.
 */

const MIN = 60_000
const START = new Date('2030-03-01T00:00:00.000Z')
const LIST = 'https://vmito.com/vi/sessions'
const owner = { kind: 'cli', name: 'test', role: 'admin' } as const

let db: Database
let clock: Date
let calls: { url: string; agent: string }[]
let pages: Record<string, () => Response>

const session = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  slug: 'secret-slug',
  name: 'secret-title',
  description: 'secret-note',
  hostName: 'secret-host',
  hostPhone: '0900000000',
  customLocationName: 'secret-place',
  host: { name: 'secret-host', image: 'https://img.example.test/secret.jpg' },
  sportType: 'BADMINTON',
  status: 'PREPARING',
  startTime: '2030-03-02T11:00:00.000Z',
  endTime: '2030-03-02T13:00:00.000Z',
  numberOfCourts: 2,
  maxPlayersPerCourt: 8,
  _count: { players: 5 },
  feeConfig: { feeType: 'FIXED', maleFee: 70000, femaleFee: 50000, notes: 'secret-note' },
  venue: { name: 'Riverside', phone: '0900000000', district: 'Go Vap', city: 'Ho Chi Minh' },
  ...over,
})
const html = (key: string, value: unknown) =>
  new Response(
    `<script>self.__next_f.push(${JSON.stringify([1, `{"${key}":${JSON.stringify(value)}}`])})</script>`,
  )
const listing = (...items: unknown[]) => html('initialSessions', items)
const own = (id: string, over = {}) => html('initialSession', session(id, over))
const url = (id: string) => `${LIST}/${id}`

const handler = () =>
  externalGamesHandler({
    db,
    userAgent: 'example-crawler/1.0',
    areas: loadAreas(),
    sleep: async () => {},
    fetch: async (u, init) => {
      calls.push({ url: u, agent: new Headers(init?.headers).get('user-agent') ?? '' })
      if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /')
      return pages[u]?.() ?? new Response('', { status: 404 })
    },
  })
/** One run through the scheduler, as in production: its lease and its run log. */
async function run() {
  const scheduler = createScheduler({
    db,
    boss: null,
    jobs: effectiveJobs({ scheduler: true, disabled: [], crons: {} }),
    handlers: { external_games_refresh: handler() },
    now: () => clock,
  })
  await scheduler.start({ schedule: false })
  calls = []
  const out = await scheduler.execute('external_games_refresh')
  if (out.status !== 'succeeded' && out.status !== 'failed') throw new Error(out.status)
  return out
}
const later = (minutes: number) => (clock = new Date(clock.getTime() + minutes * MIN))
const shown = async () =>
  (await listExternalGames(db, {}, clock)).items.map((g) => g.sourceUrl.split('/').at(-1))
const stored = () => db.select().from(externalGamesSchema.externalGames)

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
}, 180_000)

let day = 0
beforeEach(async () => {
  await db.delete(externalGamesSchema.externalGames)
  // Every test in a week of its own, later than the one before: no old refusal pauses it.
  clock = new Date(START.getTime() - (50 - ++day) * 7 * 24 * 60 * MIN)
  pages = { [LIST]: () => listing(session('aaaaaaaaaa1'), session('bbbbbbbbbb2')) }
  await setExternalGamesEnabled(db, owner, true)
})

test('switched off, nothing is asked of the site; games that are over still go', async () => {
  await run()
  await setExternalGamesEnabled(db, owner, false)
  clock = new Date('2030-03-02T13:00:00.000Z')
  const out = await run()
  expect(out).toMatchObject({ status: 'succeeded', result: { ended: 2, requests: 0 } })
  expect(calls).toEqual([])
  expect(await stored()).toEqual([])
})

test('stores the facts of the open games, and nothing about a person', async () => {
  const out = await run()
  expect(out).toMatchObject({ status: 'succeeded', result: { saved: 2, gone: 0, requests: 2 } })
  expect(calls.map((c) => c.url)).toEqual(['https://vmito.com/robots.txt', LIST])
  expect(calls.every((c) => c.agent === 'example-crawler/1.0')).toBe(true)
  const rows = await stored()
  expect(rows).toHaveLength(2)
  expect(rows[0]).toMatchObject({ provinceId: 'ho-chi-minh-city', venueName: 'Riverside' })
  const everything = JSON.stringify([rows, await listExternalGames(db, {}, clock), out])
  expect(everything).not.toMatch(/secret/i)
  expect(everything).not.toContain('0900000000')
})

test.each([
  ['the site is down', () => new Response('', { status: 500 }), 'upstream_error'],
  ['the page changed', () => new Response('<html></html>'), 'page_changed'],
  ['the list moved', () => new Response('', { status: 302 }), 'redirected'],
  ['the list is missing', () => new Response('', { status: 404 }), 'not_found'],
])('%s: no row is lost, and after 90 minutes no game is shown', async (_n, answer, reason) => {
  await run()
  pages[LIST] = answer
  for (const _ of [1, 2]) {
    later(30)
    const { status, result } = await run()
    // Not a failed job: that would make our own health check red.
    expect(status).toBe('succeeded')
    expect(result).toMatchObject({ saved: 0, gone: 0, [`stopped.${reason}`]: 1 })
    expect(result.refused).toBeUndefined()
    expect(await shown()).toHaveLength(2)
  }
  later(30)
  await run()
  expect(await shown()).toEqual([])
  expect(await stored()).toHaveLength(2)
  // Back to normal: the same rows again.
  pages[LIST] = () => listing(session('aaaaaaaaaa1'), session('bbbbbbbbbb2'))
  later(30)
  await run()
  expect(await shown()).toHaveLength(2)
})

test.each([
  ['401', () => new Response('', { status: 401 })],
  ['403', () => new Response('', { status: 403 })],
  ['429', () => new Response('', { status: 429 })],
  [
    'a challenge',
    () => new Response('', { status: 503, headers: { 'cf-mitigated': 'challenge' } }),
  ],
])('%s: one request, then a day without any', async (_n, answer) => {
  await run()
  pages[LIST] = answer
  later(30)
  expect(await run()).toMatchObject({ status: 'succeeded', result: { refused: 1, gone: 0 } })
  expect(calls).toHaveLength(2) // robots.txt and the page that refused
  expect(await stored()).toHaveLength(2)
  for (const minutes of [30, 23 * 60]) {
    later(minutes)
    expect(await run()).toMatchObject({ status: 'succeeded', result: { paused: 1, requests: 0 } })
    expect(calls).toEqual([])
  }
  pages[LIST] = () => listing(session('aaaaaaaaaa1'))
  later(60)
  expect((await run()).result).toMatchObject({ saved: 1 })
})

test('a game that vanished or closed goes; one only pushed off the list stays', async () => {
  pages[LIST] = () =>
    listing(session('aaaaaaaaaa1'), session('bbbbbbbbbb2'), session('cccccccccc3'))
  await run()
  pages = {
    [LIST]: () => listing(session('dddddddddd4')),
    [url('bbbbbbbbbb2')]: () => own('bbbbbbbbbb2', { registrationOpen: false }),
    [url('cccccccccc3')]: () => own('cccccccccc3', { _count: { players: 15 } }),
  }
  later(30)
  expect(await run()).toMatchObject({ status: 'succeeded', result: { saved: 2, gone: 2 } })
  expect((await shown()).sort()).toEqual(['cccccccccc3', 'dddddddddd4'])
  expect(await stored()).toHaveLength(2)
})

test('a run that lost its lease asks for nothing and stores nothing', async () => {
  calls = []
  await expect(
    handler()({ now: () => clock, signal: AbortSignal.abort(), log: () => {} }),
  ).rejects.toMatchObject({ code: 'lease_lost' })
  expect(calls).toEqual([])
  expect(await stored()).toEqual([])
})
