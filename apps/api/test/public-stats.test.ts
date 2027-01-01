import { beforeEach, expect, test, vi } from 'vitest'
import { Problem, PublicStats } from '@scm/contract'
import type * as Core from '@scm/core'
import { getPublicStats, type Database } from '@scm/core'
import { createApp } from '../src/app'
import { STATS_CACHE } from '../src/public-stats'
import { fixedWindowLimiter } from '../src/rate-limit'

/* GET /v1/stats (ADR 0085): what is counted is tested in packages/core; here, who gets it and how long it is kept. */

vi.mock('@scm/core', async (real) => ({
  ...(await real<typeof Core>()),
  getPublicStats: vi.fn<typeof getPublicStats>(),
}))
const count = vi.mocked(getPublicStats)

let now = Date.parse('2027-06-01T03:00:00Z')
const limiter = (limit = 1000) => fixedWindowLimiter({ limit, windowMs: 60_000 })
const app = (limit?: number, db: Database | null = {} as Database) =>
  createApp({
    db,
    now: () => new Date(now),
    limiters: { anonymous: limiter(limit), user: limiter() },
  })
const some = { gamesFinished: 49, venues: 2768, provinces: 34 }

beforeEach(() => {
  count.mockReset().mockResolvedValue(some)
})

test('anybody reads three counts and nothing else', async () => {
  const res = await app().request('/v1/stats')
  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toBe(STATS_CACHE)
  const body: unknown = await res.json()
  expect(PublicStats.strict().parse(body)).toEqual(some)
  const again = await app().request('/v1/stats', {
    headers: { 'if-none-match': res.headers.get('etag')! },
  })
  expect(again.status).toBe(304)
})

test('counts once in ten minutes, also for those who ask at the same time', async () => {
  const a = app()
  await Promise.all([a.request('/v1/stats'), a.request('/v1/stats')])
  now += 599_000
  await a.request('/v1/stats')
  expect(count).toHaveBeenCalledTimes(1)
  now += 1_000
  await a.request('/v1/stats')
  expect(count).toHaveBeenCalledTimes(2)
})

test('a count that failed is a problem for that one only, and is not kept', async () => {
  const a = app()
  count.mockRejectedValueOnce(new Error('connection lost at 10.0.0.1'))
  const res = await a.request('/v1/stats')
  expect(res.status).toBe(500)
  const text = await res.text()
  expect(Problem.parse(JSON.parse(text)).code).toBe('internal')
  expect(text).not.toContain('10.0.0.1')
  expect((await a.request('/v1/stats')).status).toBe(200)
})

test('without a database it is an error, never three zeros; too many requests are refused', async () => {
  expect((await app(1000, null).request('/v1/stats')).status).toBe(500)
  const a = app(1)
  await a.request('/v1/stats')
  expect((await a.request('/v1/stats')).status).toBe(429)
})
