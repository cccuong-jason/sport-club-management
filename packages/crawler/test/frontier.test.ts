import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  CELL_POLICY,
  cellBackoffMinutes,
  cellClaimable,
  memoryCellStore,
  type CellState,
} from '../src/cells'
import {
  backoffMinutes,
  FRONTIER_POLICY,
  isDue,
  memoryFrontier,
  pickFair,
  type FrontierOffer,
} from '../src/frontier'
import { INITIAL_ADAPT_STATE } from '../src/schedule'

const T0 = new Date('2026-12-05T01:00:00.000Z')
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)
const opts = { leaseMinutes: 60, perHost: 20 }
const offer = (url: string, priority = 50, sourceId = 'web_page'): FrontierOffer => ({
  url,
  sourceId,
  originSourceId: 'duckduckgo',
  areaId: 'hcmc-district-7',
  priority,
})

describe('frontier policy', () => {
  test('backoff doubles from 30 minutes and caps at 7 days', () => {
    expect([1, 2, 3, 4].map(backoffMinutes)).toEqual([30, 60, 120, 240])
    expect(backoffMinutes(0)).toBe(30)
    expect(backoffMinutes(20)).toBe(7 * 24 * 60)
  })

  test('property: backoff is monotone and bounded', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 60 }), (n) => {
        expect(backoffMinutes(n + 1)).toBeGreaterThanOrEqual(backoffMinutes(n))
        expect(backoffMinutes(n)).toBeLessThanOrEqual(FRONTIER_POLICY.backoffMaxMinutes)
      }),
    )
  })

  test('isDue: queued by due time, claimed by lease expiry', () => {
    const iso = (m: number) => at(m).toISOString()
    expect(isDue({ status: 'queued', dueAt: iso(0), leaseUntil: null }, T0)).toBe(true)
    expect(isDue({ status: 'queued', dueAt: iso(1), leaseUntil: null }, T0)).toBe(false)
    expect(isDue({ status: 'done', dueAt: null, leaseUntil: null }, T0)).toBe(false)
    expect(isDue({ status: 'claimed', dueAt: iso(-5), leaseUntil: iso(10) }, T0)).toBe(false)
    expect(isDue({ status: 'claimed', dueAt: null, leaseUntil: iso(0) }, T0)).toBe(true)
    expect(isDue({ status: 'claimed', dueAt: null, leaseUntil: null }, T0)).toBe(false)
  })

  test('pickFair: priority first, then oldest, at most perHost per host', () => {
    const e = (id: string, host: string, priority: number, dueAt: string | null) => ({
      id,
      host,
      priority,
      dueAt,
    })
    const picked = pickFair(
      [
        e('a', 'x.vn', 50, '2026-12-01'),
        e('b', 'x.vn', 90, '2026-12-03'),
        e('c', 'x.vn', 50, '2026-11-30'),
        e('d', 'y.vn', 10, null),
        e('e', 'x.vn', 50, '2026-11-30'),
      ],
      2,
    )
    expect(picked.map((p) => p.id)).toEqual(['b', 'c', 'd'])
    expect(pickFair([e('a', 'x', 1, null), e('b', 'y', 1, null)], 5, 1)).toHaveLength(1)
  })

  test('property: pickFair never exceeds perHost or the limit, and keeps priority order', () => {
    const entry = fc.record({
      id: fc.uuid(),
      host: fc.constantFrom('a.vn', 'b.vn', 'c.vn'),
      priority: fc.integer({ min: 0, max: 100 }),
      dueAt: fc.option(fc.constantFrom('2026-12-01', '2026-12-02'), { nil: null }),
    })
    fc.assert(
      fc.property(
        fc.array(entry, { maxLength: 40 }),
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 50 }),
        (list, perHost, limit) => {
          const picked = pickFair(list, perHost, limit)
          expect(picked.length).toBeLessThanOrEqual(limit)
          const counts = new Map<string, number>()
          for (const p of picked) counts.set(p.host, (counts.get(p.host) ?? 0) + 1)
          for (const n of counts.values()) expect(n).toBeLessThanOrEqual(perHost)
          for (let i = 1; i < picked.length; i++) {
            expect(picked[i - 1]!.priority).toBeGreaterThanOrEqual(picked[i]!.priority)
          }
        },
      ),
    )
  })
})

describe('memory frontier', () => {
  test('offers dedupe by canonical URL; a later offer only raises the priority', async () => {
    const f = memoryFrontier()
    const first = await f.offer(
      'run-1',
      [offer('https://www.a.vn/x/?utm_source=z', 40), offer('https://a.vn/x', 30)],
      T0,
      opts,
    )
    expect(first).toHaveLength(1)
    expect(first[0]).toMatchObject({
      canonicalUrl: 'https://a.vn/x',
      host: 'a.vn',
      status: 'claimed',
      priority: 40,
      leaseRunId: 'run-1',
    })
    expect(f.entries.size).toBe(1)
    // Claimed by run-1: another run sees it but cannot claim it while the lease lives.
    expect(await f.offer('run-2', [offer('https://a.vn/x', 70)], at(1), opts)).toEqual([])
    expect((await f.get(first[0]!.id))!.priority).toBe(70)
    expect(await f.offer('run-2', [offer('https://a.vn/x', 10)], at(2), opts)).toEqual([])
    expect((await f.get(first[0]!.id))!.priority).toBe(70)
    expect(await f.offer('run-2', [offer('mailto:x@a.vn')], at(2), opts)).toEqual([])
  })

  test('an abandoned lease is claimable again; the old run can no longer settle it', async () => {
    const f = memoryFrontier()
    const [e] = await f.offer('run-1', [offer('https://a.vn/x')], T0, opts)
    const again = await f.offer('run-2', [offer('https://a.vn/x')], at(61), opts)
    expect(again.map((x) => x.leaseRunId)).toEqual(['run-2'])
    await f.complete(
      e!.id,
      'run-1',
      { notModified: false, etag: 'old', lastModified: null, contentSha256: 'x', recrawlDays: 30 },
      at(62),
    )
    expect((await f.get(e!.id))!.status).toBe('claimed')
    await f.fail(e!.id, 'run-1', 'http_500', true, at(62))
    expect((await f.get(e!.id))!.attempts).toBe(0)
  })

  test('complete stores validators and makes the page due after the recrawl days; 304 keeps them', async () => {
    const f = memoryFrontier()
    const [e] = await f.offer('run-1', [offer('https://a.vn/x')], T0, opts)
    await f.complete(
      e!.id,
      'run-1',
      {
        notModified: false,
        etag: '"v1"',
        lastModified: 'Mon',
        contentSha256: 'abc',
        recrawlDays: 30,
      },
      T0,
    )
    const done = (await f.get(e!.id))!
    expect(done).toMatchObject({
      status: 'done',
      etag: '"v1"',
      lastModified: 'Mon',
      contentSha256: 'abc',
      leaseRunId: null,
      lastFetchedAt: T0.toISOString(),
    })
    expect(done.dueAt).toBe(at(30 * 24 * 60).toISOString())
    expect(await f.offer('run-2', [offer('https://a.vn/x')], at(29 * 24 * 60), opts)).toEqual([])
    const [again] = await f.offer('run-2', [offer('https://a.vn/x')], at(30 * 24 * 60), opts)
    await f.complete(
      again!.id,
      'run-2',
      { notModified: true, etag: null, lastModified: null, contentSha256: null, recrawlDays: 7 },
      at(30 * 24 * 60),
    )
    expect((await f.get(e!.id))!).toMatchObject({
      etag: '"v1"',
      lastModified: 'Mon',
      contentSha256: 'abc',
    })
  })

  test('retryable failures back off and give up after the attempt limit; permanent ones wait 30 days', async () => {
    const f = memoryFrontier()
    const [e] = await f.offer('run-1', [offer('https://a.vn/x')], T0, opts)
    let now = T0
    for (let attempt = 1; attempt < FRONTIER_POLICY.maxAttempts; attempt++) {
      await f.fail(e!.id, `run-${attempt}`, 'upstream_busy', true, now)
      const s = (await f.get(e!.id))!
      expect(s).toMatchObject({
        status: 'queued',
        attempts: attempt,
        lastErrorCode: 'upstream_busy',
      })
      expect(s.dueAt).toBe(new Date(now.getTime() + backoffMinutes(attempt) * 60_000).toISOString())
      now = new Date(Date.parse(s.dueAt!))
      const [c] = await f.offer(`run-${attempt + 1}`, [offer('https://a.vn/x')], now, opts)
      expect(c!.id).toBe(e!.id)
    }
    await f.fail(e!.id, `run-${FRONTIER_POLICY.maxAttempts}`, 'upstream_busy', true, now)
    expect((await f.get(e!.id))!.status).toBe('failed')

    const [p] = await f.offer('run-x', [offer('https://b.vn/y')], T0, opts)
    await f.fail(p!.id, 'run-x', 'robots_disallowed', false, T0)
    expect((await f.get(p!.id))!).toMatchObject({
      status: 'failed',
      attempts: 1,
      dueAt: at(30 * 24 * 60).toISOString(),
    })
  })

  test('claimDue takes what earlier runs of the same origin and area left, fairly', async () => {
    const f = memoryFrontier()
    const urls = Array.from({ length: 30 }, (_, i) => offer(`https://a.vn/${i}`, i))
    const claimed = await f.offer('run-1', [...urls, offer('https://b.vn/1')], T0, {
      leaseMinutes: 60,
      perHost: 5,
    })
    expect(claimed).toHaveLength(6)
    expect(claimed.filter((c) => c.host === 'a.vn').map((c) => c.priority)).toEqual([
      29, 28, 27, 26, 25,
    ])
    const left = await f.claimDue(
      'run-2',
      { originSourceId: 'duckduckgo', areaId: 'hcmc-district-7', limit: 3 },
      at(1),
      { leaseMinutes: 60, perHost: 5 },
    )
    expect(left.map((c) => c.priority)).toEqual([24, 23, 22])
    expect(
      await f.claimDue(
        'run-2',
        { originSourceId: 'other', areaId: 'hcmc-district-7', limit: 3 },
        at(1),
        opts,
      ),
    ).toEqual([])
    expect(await f.get('missing')).toBeNull()
  })

  test('property: two runs never hold the same entry at once', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.tuple(
            fc.constantFrom('run-a', 'run-b'),
            fc.integer({ min: 0, max: 9 }),
            fc.integer({ min: 0, max: 120 }),
          ),
          { maxLength: 30 },
        ),
        async (steps) => {
          const f = memoryFrontier()
          let minute = 0
          const holder = new Map<string, { run: string; until: number }>()
          for (const [run, n, dt] of steps) {
            minute += dt
            const got = await f.offer(run, [offer(`https://a.vn/${n}`)], at(minute), opts)
            for (const e of got) {
              const h = holder.get(e.id)
              if (h && h.until > minute) expect(h.run).toBe(run) // never stolen while leased
              holder.set(e.id, { run, until: minute + opts.leaseMinutes })
            }
          }
        },
      ),
    )
  })
})

describe('cells', () => {
  const base: CellState = {
    areaId: 'a',
    sourceId: 's',
    cellKey: 'k',
    status: 'pending',
    cursor: null,
    attempts: 0,
    dueAt: null,
    leaseRunId: null,
    leaseUntil: null,
    lastRunId: null,
    lastErrorCode: null,
    found: 0,
    finishedAt: null,
    ...INITIAL_ADAPT_STATE,
  }

  test('claimable: new, due (with grace), forced, abandoned lease', () => {
    const iso = (m: number) => at(m).toISOString()
    expect(cellClaimable(base, T0, false)).toBe(true)
    expect(cellClaimable({ ...base, status: 'done', dueAt: iso(60) }, T0, false)).toBe(true) // within grace
    expect(cellClaimable({ ...base, status: 'failed', dueAt: iso(60) }, T0, false)).toBe(false) // backoff: no grace
    expect(
      cellClaimable(
        { ...base, status: 'done', dueAt: iso(CELL_POLICY.dueGraceMinutes + 1) },
        T0,
        false,
      ),
    ).toBe(false)
    expect(cellClaimable({ ...base, status: 'done', dueAt: iso(10_000) }, T0, true)).toBe(true)
    expect(cellClaimable({ ...base, status: 'running', leaseUntil: iso(5) }, T0, true)).toBe(false)
    expect(cellClaimable({ ...base, status: 'running', leaseUntil: iso(0) }, T0, false)).toBe(true)
    expect(cellClaimable({ ...base, status: 'running', leaseUntil: null }, T0, false)).toBe(true)
  })

  test('backoff doubles from an hour and caps at 7 days', () => {
    expect([1, 2, 3].map(cellBackoffMinutes)).toEqual([60, 120, 240])
    expect(cellBackoffMinutes(30)).toBe(7 * 24 * 60)
  })

  test('a run claims due units up to the limit, checkpoints, finishes; the next run skips them', async () => {
    const c = memoryCellStore()
    const keys = ['g1:0', 'g1:1', 'g1:2', 'g1:1']
    expect(
      await c.claim('run-1', 'a', 's', keys, T0, { leaseMinutes: 60, force: false, limit: 2 }),
    ).toEqual({
      claimed: ['g1:0', 'g1:1'],
      notDue: 0,
      deferred: 1,
    })
    // The deferred unit exists and is due; the held ones are not claimable even when forced.
    expect(await c.get('a', 's', 'g1:2')).toMatchObject({ status: 'pending' })
    expect(await c.claim('run-2', 'a', 's', keys, T0, { leaseMinutes: 60, force: true })).toEqual({
      claimed: ['g1:2'],
      notDue: 2,
      deferred: 0,
    })
    await c.checkpoint('a', 's', 'g1:0', 'run-1', { page: 3 }, 20)
    await c.checkpoint('a', 's', 'g1:0', 'run-2', { page: 9 }, 5) // not the lease holder
    expect(await c.get('a', 's', 'g1:0')).toMatchObject({
      cursor: { page: 3 },
      found: 20,
      status: 'running',
    })
    await c.finish('a', 's', 'g1:0', 'run-1', T0, 30)
    expect(await c.get('a', 's', 'g1:0')).toMatchObject({
      status: 'done',
      cursor: null,
      dueAt: at(30 * 24 * 60).toISOString(),
      finishedAt: T0.toISOString(),
    })
    expect(
      (await c.claim('run-3', 'a', 's', ['g1:0'], at(1), { leaseMinutes: 60, force: false }))
        .notDue,
    ).toBe(1)
    // Due within the grace window of a finished unit.
    const early = 30 * 24 * 60 - CELL_POLICY.dueGraceMinutes
    expect(
      (await c.claim('run-3', 'a', 's', ['g1:0'], at(early), { leaseMinutes: 60, force: false }))
        .claimed,
    ).toEqual(['g1:0'])
    expect(await c.get('a', 'other', 'g1:0')).toBeNull()
  })

  test('a failed unit keeps its cursor, backs off, and resumes in a later run', async () => {
    const c = memoryCellStore()
    await c.claim('run-1', 'a', 's', ['k'], T0, { leaseMinutes: 60, force: false })
    await c.checkpoint('a', 's', 'k', 'run-1', { query: 2 }, 4)
    await c.fail('a', 's', 'k', 'run-1', 'search_challenged', T0)
    expect(await c.get('a', 's', 'k')).toMatchObject({
      status: 'failed',
      attempts: 1,
      cursor: { query: 2 },
      lastErrorCode: 'search_challenged',
      dueAt: at(60).toISOString(),
    })
    await c.fail('a', 's', 'k', 'run-1', 'again', T0) // no lease: ignored
    await c.finish('a', 's', 'k', 'run-1', T0, 30) // no lease: ignored
    expect((await c.get('a', 's', 'k'))!.attempts).toBe(1)
    // A failure backoff has no grace.
    expect(
      (await c.claim('run-2', 'a', 's', ['k'], at(59), { leaseMinutes: 60, force: false })).claimed,
    ).toEqual([])
    expect(
      (await c.claim('run-2', 'a', 's', ['k'], at(60), { leaseMinutes: 60, force: false })).claimed,
    ).toEqual(['k'])
    expect((await c.get('a', 's', 'k'))!.cursor).toEqual({ query: 2 })
  })

  test('property: a unit is held by at most one live lease', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.tuple(
            fc.constantFrom('r1', 'r2', 'r3'),
            fc.boolean(),
            fc.integer({ min: 0, max: 90 }),
            fc.constantFrom('claim', 'finish', 'fail'),
          ),
          { maxLength: 25 },
        ),
        async (steps) => {
          const c = memoryCellStore()
          let minute = 0
          let holder: { run: string; until: number } | null = null
          for (const [run, force, dt, op] of steps) {
            minute += dt
            if (op === 'claim') {
              const got = await c.claim(run, 'a', 's', ['k'], at(minute), {
                leaseMinutes: 60,
                force,
              })
              expect(got.claimed.length + got.notDue + got.deferred).toBe(1)
              if (got.claimed.length) {
                if (holder && holder.until > minute) expect(holder.run).toBe(run)
                holder = { run, until: minute + 60 }
              }
            } else if (op === 'finish') {
              await c.finish('a', 's', 'k', run, at(minute), 1)
              if (holder?.run === run) holder = null
            } else {
              await c.fail('a', 's', 'k', run, 'x', at(minute))
              if (holder?.run === run) holder = null
            }
          }
        },
      ),
    )
  })
})
