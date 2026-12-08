import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { memoryCellStore } from '../src/cells'
import { memoryFrontier } from '../src/frontier'
import {
  adaptRecrawl,
  ADAPTIVE_RECRAWL,
  currentHours,
  dueAfter,
  INITIAL_ADAPT_STATE,
  recrawlBounds,
  type AdaptState,
  type RecrawlBounds,
} from '../src/schedule'

const T0 = new Date('2026-12-08T00:00:00.000Z')
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000)
const B30: RecrawlBounds = recrawlBounds(30)

describe('recrawlBounds', () => {
  test.each([
    [7, {}, { baseHours: 168, minHours: 24, maxHours: 672 }],
    [30, {}, { baseHours: 720, minHours: 24, maxHours: 2880 }],
    [60, {}, { baseHours: 1440, minHours: 24, maxHours: 5760 }],
    // A base shorter than a day is its own lower bound.
    [0.25, {}, { baseHours: 6, minHours: 6, maxHours: 24 }],
    // Settings win, kept around the base.
    [
      30,
      { recrawlMinHours: 12, recrawlMaxHours: 1000 },
      { baseHours: 720, minHours: 12, maxHours: 1000 },
    ],
    [30, { recrawlMinHours: 5000 }, { baseHours: 720, minHours: 720, maxHours: 2880 }],
    [30, { recrawlMaxHours: 10 }, { baseHours: 720, minHours: 24, maxHours: 720 }],
    // Nonsense settings are ignored.
    [
      30,
      { recrawlMinHours: -1, recrawlMaxHours: 'x' },
      { baseHours: 720, minHours: 24, maxHours: 2880 },
    ],
    [30, { recrawlMinHours: 1.5 }, { baseHours: 720, minHours: 24, maxHours: 2880 }],
    // Out-of-range days: hard limits and the 30-day default.
    [3650, {}, { baseHours: 87_600, minHours: 24, maxHours: 87_600 }],
    [0, {}, { baseHours: 720, minHours: 24, maxHours: 2880 }],
    [Number.NaN, {}, { baseHours: 720, minHours: 24, maxHours: 2880 }],
    [0.01, {}, { baseHours: 1, minHours: 1, maxHours: 4 }],
  ])('%s days %j', (days, settings, expected) => {
    expect(recrawlBounds(days, settings)).toEqual(expected)
  })
})

describe('adaptRecrawl', () => {
  const adapt = (s: AdaptState, runId: string, changed: boolean, b = B30, now = T0) =>
    adaptRecrawl(s, { runId, changed, bounds: b, now })

  test('unchanged backs off by 1.5x, changed halves and raises the priority', () => {
    const u = adapt({ ...INITIAL_ADAPT_STATE, priority: 50 }, 'r1', false).state
    expect(u).toMatchObject({
      recrawlHours: 1080,
      unchangedStreak: 1,
      changeCount: 0,
      lastChangedAt: null,
      adaptedRunId: 'r1',
      adaptBaseHours: 720,
      adaptChanged: false,
      priority: 50,
    })
    const c = adapt(u, 'r2', true, B30, at(1)).state
    expect(c).toMatchObject({
      recrawlHours: 540,
      unchangedStreak: 0,
      changeCount: 1,
      lastChangedAt: at(1).toISOString(),
      adaptedRunId: 'r2',
      adaptBaseHours: 1080,
      adaptChanged: true,
      priority: 60,
    })
  })

  test('one outcome per run: repeats and weaker outcomes are no-ops', () => {
    const c = adapt(INITIAL_ADAPT_STATE, 'r1', true).state
    expect(adapt(c, 'r1', true)).toEqual({ state: c, write: false })
    expect(adapt(c, 'r1', false)).toEqual({ state: c, write: false })
    const u = adapt(INITIAL_ADAPT_STATE, 'r1', false).state
    expect(adapt(u, 'r1', false)).toEqual({ state: u, write: false })
  })

  test('a change after "unchanged" in the same run upgrades from the remembered interval', () => {
    const u = adapt({ ...INITIAL_ADAPT_STATE, priority: 90, unchangedStreak: 3 }, 'r1', false)
    const up = adapt(u.state, 'r1', true)
    expect(up.write).toBe(true)
    expect(up.state).toMatchObject({
      recrawlHours: 360,
      unchangedStreak: 0,
      changeCount: 1,
      adaptChanged: true,
      adaptBaseHours: 720,
      priority: 100,
    })
  })

  test('bounded: never below min or above max; priority capped at 100', () => {
    let s: AdaptState = { ...INITIAL_ADAPT_STATE, priority: 95 }
    for (let i = 0; i < 20; i++) s = adapt(s, `c${i}`, true).state
    expect(s.recrawlHours).toBe(B30.minHours)
    expect(s.priority).toBe(ADAPTIVE_RECRAWL.maxPriority)
    for (let i = 0; i < 20; i++) s = adapt(s, `u${i}`, false).state
    expect(s.recrawlHours).toBe(B30.maxHours)
    expect(s.unchangedStreak).toBe(20)
  })

  test('cells have no priority and get none', () => {
    expect(adapt(INITIAL_ADAPT_STATE, 'r', true).state.priority).toBeUndefined()
  })

  test('an interval stored under older bounds is clamped first', () => {
    expect(currentHours({ recrawlHours: 10_000 }, B30)).toBe(B30.maxHours)
    expect(currentHours({ recrawlHours: 2 }, B30)).toBe(B30.minHours)
    expect(currentHours({ recrawlHours: null }, B30)).toBe(B30.baseHours)
  })
})

describe('dueAfter', () => {
  test('from the anchor, else from now; a bad anchor falls back to now', () => {
    expect(dueAfter(at(5).toISOString(), 10, T0)).toBe(at(15).toISOString())
    expect(dueAfter(null, 10, T0)).toBe(at(10).toISOString())
    expect(dueAfter('not a date', 10, T0)).toBe(at(10).toISOString())
  })
})

// ---- properties -------------------------------------------------------------------------

const bounds = fc
  .record({
    days: fc.integer({ min: 1, max: 365 }),
    min: fc.option(fc.integer({ min: 1, max: 2000 }), { nil: undefined }),
    max: fc.option(fc.integer({ min: 1, max: 20_000 }), { nil: undefined }),
  })
  .map(({ days, min, max }) => recrawlBounds(days, { recrawlMinHours: min, recrawlMaxHours: max }))

const state = fc.record({
  recrawlHours: fc.option(fc.integer({ min: 1, max: 87_600 }), { nil: null }),
  unchangedStreak: fc.nat(1000),
  changeCount: fc.nat(1000),
  lastChangedAt: fc.constant(null),
  adaptedRunId: fc.option(fc.constantFrom('r0', 'r1', 'r2'), { nil: null }),
  adaptBaseHours: fc.option(fc.integer({ min: 1, max: 87_600 }), { nil: null }),
  adaptChanged: fc.boolean(),
  priority: fc.integer({ min: 0, max: 100 }),
})

const outcomes = fc.array(fc.tuple(fc.constantFrom('r1', 'r2', 'r3', 'r4'), fc.boolean()), {
  maxLength: 30,
})

describe('properties', () => {
  test('bounds are ordered and within the hard limits', () => {
    fc.assert(
      fc.property(bounds, (b) => {
        expect(b.minHours).toBeGreaterThanOrEqual(ADAPTIVE_RECRAWL.floorHours)
        expect(b.minHours).toBeLessThanOrEqual(b.baseHours)
        expect(b.baseHours).toBeLessThanOrEqual(b.maxHours)
        expect(b.maxHours).toBeLessThanOrEqual(ADAPTIVE_RECRAWL.ceilingHours)
      }),
    )
  })

  test('the interval stays within bounds; changed never lengthens it, unchanged never shortens it', () => {
    fc.assert(
      fc.property(bounds, state, outcomes, (b, s0, steps) => {
        let s: AdaptState = s0
        for (const [run, changed] of steps) {
          const before = currentHours(s, b)
          const r = adaptRecrawl(s, { runId: run, changed, bounds: b, now: T0 })
          s = r.state
          const after = currentHours(s, b)
          expect(after).toBeGreaterThanOrEqual(b.minHours)
          expect(after).toBeLessThanOrEqual(b.maxHours)
          if (r.write && s.adaptBaseHours !== null && run !== s0.adaptedRunId) {
            if (changed)
              expect(after).toBeLessThanOrEqual(currentHours({ recrawlHours: s.adaptBaseHours }, b))
            else expect(after).toBeGreaterThanOrEqual(before)
          }
          expect(s.priority!).toBeLessThanOrEqual(100)
          expect(s.priority!).toBeGreaterThanOrEqual(s0.priority!)
        }
      }),
    )
  })

  test('within one run, the order and number of outcomes do not matter', () => {
    fc.assert(
      fc.property(
        bounds,
        state,
        fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }),
        (b, s0, flags) => {
          const apply = (list: boolean[]) =>
            list.reduce(
              (s, changed) => adaptRecrawl(s, { runId: 'rx', changed, bounds: b, now: T0 }).state,
              s0 as AdaptState,
            )
          const any = flags.some(Boolean)
          const once = apply([any])
          expect(apply(flags)).toEqual({ ...once, lastChangedAt: apply(flags).lastChangedAt })
          expect(apply([...flags].reverse()).recrawlHours).toBe(once.recrawlHours)
          expect(apply(flags).changeCount).toBe(s0.changeCount + (any ? 1 : 0))
        },
      ),
    )
  })

  test('a page that keeps changing converges to min, one that never changes to max', () => {
    fc.assert(
      fc.property(bounds, fc.boolean(), (b, changed) => {
        let s: AdaptState = INITIAL_ADAPT_STATE
        for (let i = 0; i < 40; i++)
          s = adaptRecrawl(s, { runId: `r${i}`, changed, bounds: b, now: T0 }).state
        expect(s.recrawlHours).toBe(changed ? b.minHours : b.maxHours)
      }),
    )
  })
})

// ---- the in-memory stores ----------------------------------------------------------------

describe('memoryFrontier.adapt', () => {
  const opts = { leaseMinutes: 60, perHost: 20 }
  const offer = {
    url: 'https://a.vn/x',
    sourceId: 'web_page',
    originSourceId: 'web_page',
    areaId: 'a',
    priority: 50,
  }

  test('unknown, never fetched or held by another run: refused', async () => {
    const f = memoryFrontier()
    expect(await f.adapt('nope', 'r1', true, B30, T0)).toBe(false)
    const [e] = await f.offer('r1', [offer], T0, opts)
    expect(await f.adapt(e!.id, 'r1', true, B30, T0)).toBe(false) // not fetched yet
    await f.complete(
      e!.id,
      'r1',
      { notModified: false, etag: null, lastModified: null, contentSha256: 'a', recrawlDays: 30 },
      T0,
    )
    const [again] = await f.offer('r2', [offer], at(800), opts) // due again, r2 holds it
    expect(again!.leaseRunId).toBe('r2')
    expect(await f.adapt(e!.id, 'r1', true, B30, at(800))).toBe(false)
    expect(await f.adapt(e!.id, 'r2', true, B30, at(800))).toBe(true)
  })

  test('moves the due time of a fetched page and raises its priority; complete uses the interval', async () => {
    const f = memoryFrontier()
    const [e] = await f.offer('r1', [offer], T0, opts)
    await f.complete(
      e!.id,
      'r1',
      { notModified: false, etag: null, lastModified: null, contentSha256: 'a', recrawlDays: 30 },
      T0,
    )
    expect((await f.get(e!.id))!.dueAt).toBe(at(720).toISOString())
    expect(await f.adapt(e!.id, 'r1', true, B30, at(1))).toBe(true)
    expect(await f.get(e!.id)).toMatchObject({
      recrawlHours: 360,
      priority: 60,
      changeCount: 1,
      dueAt: at(360).toISOString(),
    })
    // A repeat is a no-op but still "accepted".
    expect(await f.adapt(e!.id, 'r1', false, B30, at(2))).toBe(true)
    expect((await f.get(e!.id))!.recrawlHours).toBe(360)
    // The next fetch is due after the adapted interval.
    const [next] = await f.offer('r2', [offer], at(360), opts)
    await f.complete(
      next!.id,
      'r2',
      { notModified: true, etag: null, lastModified: null, contentSha256: null, recrawlDays: 30 },
      at(360),
    )
    expect((await f.get(e!.id))!.dueAt).toBe(at(720).toISOString())
  })

  test('a failed entry keeps its backoff due time', async () => {
    const f = memoryFrontier()
    const [e] = await f.offer('r1', [offer], T0, opts)
    await f.complete(
      e!.id,
      'r1',
      { notModified: false, etag: null, lastModified: null, contentSha256: 'a', recrawlDays: 30 },
      T0,
    )
    const [again] = await f.offer('r2', [offer], at(720), opts)
    await f.fail(again!.id, 'r2', 'http_500', true, at(720))
    const failedDue = (await f.get(e!.id))!.dueAt
    expect(await f.adapt(e!.id, 'r2', false, B30, at(721))).toBe(true)
    expect((await f.get(e!.id))!.dueAt).toBe(failedDue)
  })
})

describe('memoryCellStore.adapt', () => {
  const claim = { leaseMinutes: 60, force: false }

  test('adapting while running keeps the interval for finish; after finish it moves the due time', async () => {
    const c = memoryCellStore()
    await c.claim('r1', 'a', 's', ['area'], T0, claim)
    expect(await c.adapt('a', 's', 'area', 'r1', false, B30, T0)).toBe(true)
    await c.finish('a', 's', 'area', 'r1', at(1), 30)
    expect((await c.get('a', 's', 'area'))!.dueAt).toBe(at(1 + 1080).toISOString())
    expect(await c.adapt('a', 's', 'area', 'r1', true, B30, at(2))).toBe(true)
    expect(await c.get('a', 's', 'area')).toMatchObject({
      recrawlHours: 360,
      changeCount: 1,
      dueAt: at(1 + 360).toISOString(),
    })
  })

  test('another run or an unknown unit is refused', async () => {
    const c = memoryCellStore()
    expect(await c.adapt('a', 's', 'area', 'r1', true, B30, T0)).toBe(false)
    await c.claim('r1', 'a', 's', ['area'], T0, claim)
    expect(await c.adapt('a', 's', 'area', 'r2', true, B30, T0)).toBe(false)
  })
})
