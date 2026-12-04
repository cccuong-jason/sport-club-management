/**
 * The shared rate limiter on PGlite (ADR 0031): sliding-window budgets in Postgres,
 * shared by several limiter instances (= API instances), exact under concurrent
 * requests, keys stored hashed, and a cleanup that only removes expired buckets.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { rateLimitBuckets } from '../src/db/schema-ops'
import { cleanupRateLimitBuckets, pgRateLimiter, rateKeyHash, withOpsRole } from '../src/ops'
import { createTestDb, type TestDb } from './helpers/db'

let t: TestDb
const W = 60_000
const T0 = Date.parse('2027-01-10T05:00:00Z') // a window boundary

beforeAll(async () => {
  t = await createTestDb()
})

afterAll(async () => {
  await t?.close()
})

beforeEach(async () => {
  await t.raw.execute(sql`delete from rate_limit_buckets`)
})

const limiter = (limit = 5, scope = 'test:a') => pgRateLimiter(t.db, { scope, limit, windowMs: W })

describe('pgRateLimiter', () => {
  test('allows the limit, refuses the next, and the decision carries headers data', async () => {
    const l = limiter(3)
    const d = []
    for (let i = 0; i < 4; i++) d.push(await l.take('ip:203.0.113.7', T0 + 1000))
    expect(d.map((x) => x.allowed)).toEqual([true, true, true, false])
    expect(d.map((x) => x.remaining)).toEqual([2, 1, 0, 0])
    expect(d[0]).toMatchObject({ limit: 3, resetMs: W - 1000 })
  })

  test('the previous window still counts by its overlap, then fades out', async () => {
    const l = limiter(4)
    for (let i = 0; i < 4; i++) await l.take('k', T0 + 59_000)
    // Next window, 1/4 in: 4 x 0.75 + 1 = 4 -> allowed; one more is over.
    expect((await l.take('k', T0 + W + 15_000)).allowed).toBe(true)
    expect((await l.take('k', T0 + W + 15_000)).allowed).toBe(false)
    // Two windows later the old one no longer counts.
    expect((await l.take('k', T0 + 3 * W)).allowed).toBe(true)
  })

  test('keys and scopes are independent budgets', async () => {
    const a = limiter(1, 'test:a')
    const b = limiter(1, 'test:b')
    expect((await a.take('k1', T0)).allowed).toBe(true)
    expect((await a.take('k1', T0)).allowed).toBe(false)
    expect((await a.take('k2', T0)).allowed).toBe(true)
    expect((await b.take('k1', T0)).allowed).toBe(true)
  })

  test('two API instances share one budget', async () => {
    const one = limiter(4)
    const two = limiter(4)
    const out = []
    for (let i = 0; i < 6; i++) out.push(await (i % 2 ? two : one).take('user:u1', T0 + i))
    expect(out.filter((d) => d.allowed)).toHaveLength(4)
  })

  test('fifty concurrent requests against a limit of ten: exactly ten allowed', async () => {
    const instances = [limiter(10), limiter(10), limiter(10)]
    const out = await Promise.all(
      Array.from({ length: 50 }, (_, i) => instances[i % 3]!.take('ip:198.51.100.1', T0 + 10)),
    )
    expect(out.filter((d) => d.allowed)).toHaveLength(10)
    const [row] = await t.raw.select().from(rateLimitBuckets)
    expect(row!.count).toBe(50)
  })

  test('keys are stored hashed, never raw', async () => {
    await limiter().take('ip:203.0.113.7', T0)
    const rows = await t.raw.select().from(rateLimitBuckets)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.keyHash).toBe(rateKeyHash('ip:203.0.113.7'))
    expect(rows[0]!.keyHash).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(JSON.stringify(rows)).not.toContain('203.0.113.7')
    expect(rows[0]!.windowStart.getTime()).toBe(T0)
    expect(rows[0]!.expiresAt.getTime()).toBe(T0 + 2 * W)
  })

  test('bad policies and scopes are refused up front', () => {
    expect(() => pgRateLimiter(t.db, { scope: 'test', limit: 0, windowMs: W })).toThrow(RangeError)
    expect(() => pgRateLimiter(t.db, { scope: 'Bad Scope', limit: 1, windowMs: W })).toThrow(
      RangeError,
    )
  })
})

describe('cleanupRateLimitBuckets', () => {
  test('removes only expired buckets, in batches', async () => {
    const l = limiter(100)
    for (let i = 0; i < 7; i++) await l.take(`old${i}`, T0)
    await l.take('fresh', T0 + 2 * W)
    // At T0 + 2W the T0 buckets expire (expires_at <= now).
    expect(await cleanupRateLimitBuckets(t.db, { now: new Date(T0 + 2 * W - 1) })).toEqual({
      deleted: 0,
    })
    expect(
      await cleanupRateLimitBuckets(t.db, { now: new Date(T0 + 2 * W), batchSize: 3 }),
    ).toEqual({ deleted: 7 })
    const left = await t.raw.select().from(rateLimitBuckets)
    expect(left.map((r) => r.keyHash)).toEqual([rateKeyHash('fresh')])
  })

  test('without options it cleans up to the current time', async () => {
    // Buckets far in the past (1970) are expired now; nothing else in this test is.
    const l = limiter(100, 'test:defaults')
    await l.take('ancient', 60_000)
    expect(await cleanupRateLimitBuckets(t.db)).toEqual({ deleted: 1 })
  })

  test('maxBatches bounds one run', async () => {
    const l = limiter(100)
    for (let i = 0; i < 5; i++) await l.take(`k${i}`, T0)
    expect(
      await cleanupRateLimitBuckets(t.db, {
        now: new Date(T0 + 3 * W),
        batchSize: 2,
        maxBatches: 2,
      }),
    ).toEqual({ deleted: 4 })
  })
})

describe('grants and constraints', () => {
  test('only scm_app (and the owner) can touch buckets', async () => {
    for (const role of ['scm_ops_reader', 'scm_scheduler', 'scm_retention'] as const) {
      await expect(
        withOpsRole(t.db, role, (tx) => tx.execute(sql`select * from rate_limit_buckets`)),
      ).rejects.toThrow()
    }
  })

  test('constraints refuse raw keys, empty counts and bad expiries', async () => {
    const bad = [
      sql`insert into rate_limit_buckets values ('test', 'ip:203.0.113.7', now(), 1, now() + interval '1 minute')`,
      sql`insert into rate_limit_buckets values ('test', ${rateKeyHash('x')}, now(), 0, now() + interval '1 minute')`,
      sql`insert into rate_limit_buckets values ('test', ${rateKeyHash('x')}, now(), 1, now())`,
      sql`insert into rate_limit_buckets values ('Bad Scope', ${rateKeyHash('x')}, now(), 1, now() + interval '1 minute')`,
    ]
    for (const q of bad) await expect(t.raw.execute(q)).rejects.toThrow()
  })
})
