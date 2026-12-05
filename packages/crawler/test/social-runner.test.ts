import { describe, expect, test } from 'vitest'
import {
  CrawlError,
  createSocialRunner,
  dueTargets,
  facebookAdapter,
  memoryBlobStore,
  memoryCrawlStore,
  memoryIngestSink,
  memorySocialState,
  nextDueAt,
  parseSocialTargets,
  rulesExtractor,
  tiktokSourceAdapter,
  type BrowserDriver,
  type IngestSink,
  type SocialTarget,
} from '../src'
import { AREAS, fixtureBrowser, openPacing, T0, TARGETS, testFetcher } from './social-helpers'

const HOUR = 3_600_000

function setup(
  opts: {
    driver?: BrowserDriver
    targets?: readonly SocialTarget[]
    platforms?: ('facebook' | 'tiktok')[]
    sink?: IngestSink
    killSwitch?: () => boolean
    now?: () => Date
    perTick?: number
    daily?: number
    hours?: { start: string; end: string }
  } = {},
) {
  let clock = T0
  const now = opts.now ?? (() => clock)
  const driver = opts.driver ?? fixtureBrowser()
  const state = memorySocialState()
  const store = memoryCrawlStore()
  const blobs = memoryBlobStore()
  const sink = opts.sink ?? memoryIngestSink()
  const targets = opts.targets ?? TARGETS
  const pacingOver = {
    navigationsPerTick: opts.perTick ?? 4,
    dailyNavigations: opts.daily ?? 40,
    ...(opts.hours ? { activeHours: opts.hours } : {}),
  }
  const platforms = opts.platforms ?? ['facebook', 'tiktok']
  const killSwitch = opts.killSwitch ?? (() => false)
  const fetchers = Object.fromEntries(
    platforms.map((p) => [
      p,
      testFetcher(p, driver, { state, pacing: pacingOver, now, killSwitch }).fetcher,
    ]),
  )
  const log: Record<string, unknown>[] = []
  const runner = createSocialRunner({
    store,
    blobs,
    state,
    sink,
    fetchers,
    adapters: {
      facebook: facebookAdapter({ browser: true, targets, extractor: rulesExtractor() }),
      tiktok: tiktokSourceAdapter({ browser: true, targets, extractor: rulesExtractor() }),
    },
    targets,
    pacing: {
      facebook: openPacing('facebook', pacingOver),
      tiktok: openPacing('tiktok', pacingOver),
    },
    killSwitch,
    now,
    log: (e) => void log.push(e),
  })
  return {
    runner,
    state,
    store,
    blobs,
    sink,
    driver,
    log,
    advance: (ms: number) => (clock = new Date(clock.getTime() + ms)),
  }
}

const runs = (store: ReturnType<typeof memoryCrawlStore>) => [...store.runs.values()]

describe('social tick', () => {
  test('visits due targets of both platforms; one run per visit; candidates sent', async () => {
    const t = setup()
    const r = await t.runner.tick()
    expect(r).toMatchObject({ visits: 4, pages: 5, failedVisits: 0, halted: 0, killSwitch: 0 })
    expect(r.candidates).toBe(11)
    expect(r.emitted).toBe(11)
    expect((t.sink as ReturnType<typeof memoryIngestSink>).received).toHaveLength(11)
    const all = runs(t.store)
    expect(all.map((x) => [x.source, x.areaId, x.status])).toEqual([
      ['facebook_page', 'hcmc', 'succeeded'],
      ['facebook_page', 'hcmc-district-7', 'succeeded'],
      ['tiktok', 'hcmc-district-7', 'succeeded'],
      ['tiktok', 'hcmc', 'succeeded'],
    ])
    expect(all[1]!.pagesFetched).toBe(2)
    expect(all[1]!.counters).toMatchObject({
      snapshots: 4,
      extracted: 2,
      emitted: 4,
      discovered: 2,
    })
    // Sanitised snapshot + raw page per view.
    expect(t.blobs.size()).toBe(10)
    const visits = await t.state.visits('facebook')
    expect(
      visits.map((v) => [v.targetId, v.lastOutcome, v.nextDueAt.getTime() - T0.getTime()]),
    ).toEqual([
      ['saigon-rentals', 'visited', 24 * HOUR],
      ['thanh-dat', 'visited', 72 * HOUR],
    ])
  })

  test('nothing is due right after a visit; the next tick is idle', async () => {
    const t = setup()
    await t.runner.tick()
    t.advance(HOUR)
    expect(await t.runner.tick()).toMatchObject({ visits: 0, idle: 2 })
    t.advance(24 * HOUR)
    expect(await t.runner.tick()).toMatchObject({ visits: 1, idle: 1 })
  })

  test('the kill switch stops the whole tick', async () => {
    const t = setup({ killSwitch: () => true })
    expect(await t.runner.tick()).toMatchObject({ killSwitch: 1, visits: 0 })
    expect(t.driver).toMatchObject({ calls: [] })
  })

  test('halted and paused platforms are skipped; a halt alerts through the result', async () => {
    const t = setup()
    t.state.set('facebook', { status: 'halted', reason: 'checkpoint' })
    t.state.set('tiktok', { status: 'paused', reason: 'owner_paused' })
    expect(await t.runner.tick()).toMatchObject({ halted: 1, paused: 1, visits: 0 })
  })

  test('outside active hours', async () => {
    const night = () => new Date('2026-12-05T16:00:00Z') // 23:00 local
    const t = setup({ now: night, hours: { start: '08:00', end: '21:30' } })
    expect(await t.runner.tick()).toMatchObject({ outsideHours: 2, visits: 0 })
  })

  test('a stop page halts the platform mid-tick; the other platform still runs', async () => {
    const driver = fixtureBrowser({
      'https://www.facebook.com/groups/1234567890?sorting_setting=CHRONOLOGICAL': {
        html: '<p>x</p>',
        finalUrl: 'https://www.facebook.com/checkpoint/123/',
      },
    })
    const t = setup({ driver })
    const r = await t.runner.tick()
    expect(r).toMatchObject({ halted: 1, visits: 2 }) // both TikTok targets
    expect(t.state.halts).toEqual([
      { platform: 'facebook', reason: 'checkpoint', runId: expect.any(String) },
    ])
    const fbRuns = runs(t.store).filter((x) => x.source === 'facebook_page')
    expect(fbRuns).toHaveLength(1) // the Page was never visited after the halt
    expect(fbRuns[0]).toMatchObject({ status: 'stopped', stopReason: 'social_stop_checkpoint' })
    // The halted target keeps its due date: it is visited again after the owner resumes.
    expect((await t.state.visits('facebook')).map((v) => v.targetId)).toEqual([])
    expect(await t.runner.tick()).toMatchObject({ halted: 1 })
  })

  test('the per-tick limit counts page loads; a target is never split across ticks', async () => {
    const t = setup({ platforms: ['facebook'], perTick: 2 })
    expect(await t.runner.tick()).toMatchObject({ visits: 1, pages: 1 }) // the group (1 load) fits, the Page (2) not
    t.advance(60_000)
    expect(await t.runner.tick()).toMatchObject({ visits: 1, pages: 2 })
  })

  test('a target larger than the tick limit still runs when it is first', async () => {
    const page = TARGETS.filter((x) => x.id === 'thanh-dat')
    const t = setup({ platforms: ['facebook'], perTick: 1, targets: page })
    expect(await t.runner.tick()).toMatchObject({ visits: 1, pages: 2 })
  })

  test('the daily budget stops the platform for the day', async () => {
    const t = setup({ platforms: ['facebook'], daily: 1 })
    const r = await t.runner.tick()
    expect(r).toMatchObject({ visits: 1, budgetSpent: 1 })
    const stopped = runs(t.store).find((x) => x.status === 'stopped')
    expect(stopped).toMatchObject({ stopReason: 'social_budget_daily' })
  })

  test('a failed visit backs the target off; a join wall waits a week', async () => {
    const driver = fixtureBrowser({
      'https://www.facebook.com/groups/1234567890?sorting_setting=CHRONOLOGICAL': {
        html: '<div role="main"><div role="button">Join</div></div>',
      },
      'https://www.facebook.com/thanhdat.pitch/about': { html: '', status: 404 },
      'https://www.facebook.com/thanhdat.pitch': { html: '', status: 404 },
    })
    const t = setup({ driver, platforms: ['facebook'] })
    const r = await t.runner.tick()
    expect(r).toMatchObject({ visits: 2, failedVisits: 2 })
    const v = Object.fromEntries((await t.state.visits('facebook')).map((x) => [x.targetId, x]))
    expect(v['saigon-rentals']).toMatchObject({
      lastOutcome: 'social_group_not_readable',
      consecutiveFailures: 1,
    })
    expect(v['saigon-rentals']!.nextDueAt.getTime() - T0.getTime()).toBe(7 * 24 * HOUR)
    expect(v['thanh-dat']).toMatchObject({ lastOutcome: 'not_found', consecutiveFailures: 1 })
    expect(v['thanh-dat']!.nextDueAt.getTime() - T0.getTime()).toBe(2 * HOUR)
    expect(runs(t.store).map((x) => [x.status, x.stopReason])).toEqual([
      ['failed', 'social_group_not_readable'],
      ['failed', 'not_found'],
    ])
    t.advance(2 * HOUR)
    await t.runner.tick()
    const again = (await t.state.visits('facebook')).find((x) => x.targetId === 'thanh-dat')!
    expect(again.consecutiveFailures).toBe(2)
    expect(again.nextDueAt.getTime() - (T0.getTime() + 2 * HOUR)).toBe(4 * HOUR)
  })

  test('one failing view of two still counts the visit as done', async () => {
    const driver = fixtureBrowser({
      'https://www.facebook.com/thanhdat.pitch/about': { html: '', status: 404 },
    })
    const page = TARGETS.filter((x) => x.id === 'thanh-dat')
    const t = setup({ driver, platforms: ['facebook'], targets: page })
    expect(await t.runner.tick()).toMatchObject({ visits: 1, failedVisits: 0, candidates: 3 })
    expect(runs(t.store)[0]).toMatchObject({ status: 'succeeded', reasons: { not_found: 1 } })
  })

  test('candidates are sent once: a replayed visit with the same content is skipped', async () => {
    const t = setup({ platforms: ['tiktok'] })
    await t.runner.tick()
    const sent = (t.sink as ReturnType<typeof memoryIngestSink>).received.length
    // Same clock, same pages: identical candidates (same keys) are not sent again.
    for (const v of await t.state.visits('tiktok')) {
      await t.state.recordVisit({
        ...v,
        platform: 'tiktok',
        at: v.lastVisitedAt,
        outcome: 'visited',
        failed: false,
        nextDueAt: v.lastVisitedAt,
        runId: null,
      })
    }
    const r = await t.runner.tick()
    expect(r.candidates).toBe(sent)
    expect(r.emitted).toBe(0)
    expect((t.sink as ReturnType<typeof memoryIngestSink>).received).toHaveLength(sent)
  })

  test('sink errors are counted on the run; the visit still succeeds', async () => {
    const sink: IngestSink = {
      ingest: async () => {
        throw new CrawlError('ingest_unavailable', true)
      },
    }
    const t = setup({
      platforms: ['tiktok'],
      sink,
      targets: TARGETS.filter((x) => x.id === 'phu-my'),
    })
    expect(await t.runner.tick()).toMatchObject({ visits: 1, emitted: 0, failedVisits: 0 })
    expect(runs(t.store)[0]).toMatchObject({
      status: 'succeeded',
      reasons: { ingest_unavailable: 3 },
    })
  })

  test('unexpected errors become internal_error and are logged by name only', async () => {
    const t = setup({ platforms: ['tiktok'], targets: TARGETS.filter((x) => x.id === 'phu-my') })
    const adapterThrows = createSocialRunner({
      store: t.store,
      blobs: t.blobs,
      state: t.state,
      sink: t.sink,
      fetchers: { tiktok: testFetcher('tiktok', fixtureBrowser()).fetcher },
      adapters: {
        facebook: null as never,
        tiktok: {
          ...tiktokSourceAdapter({ browser: true, targets: TARGETS, extractor: rulesExtractor() }),
          fetch: async () => {
            throw new TypeError('boom')
          },
        },
      },
      targets: TARGETS.filter((x) => x.id === 'phu-my'),
      pacing: { facebook: openPacing('facebook'), tiktok: openPacing('tiktok') },
      killSwitch: () => false,
      now: () => T0,
      log: (e) => void t.log.push(e),
    })
    expect(await adapterThrows.tick()).toMatchObject({ visits: 1, failedVisits: 1 })
    expect(t.log).toContainEqual({
      event: 'social_visit_error',
      platform: 'tiktok',
      target: 'phu-my',
      name: 'TypeError',
    })
  })

  test('an aborted signal stops between visits', async () => {
    const t = setup({ platforms: ['facebook'] })
    const ac = new AbortController()
    ac.abort()
    expect(await t.runner.tick({ signal: ac.signal })).toMatchObject({ visits: 0 })
  })

  test('platform codes from the fetcher end the platform for the tick (kill switch flipped mid-tick)', async () => {
    let calls = 0
    const t = setup({ platforms: ['facebook'], killSwitch: () => calls++ > 0 })
    expect(await t.runner.tick()).toMatchObject({ killSwitch: 1, visits: 0 })
    expect(runs(t.store)[0]).toMatchObject({ status: 'stopped', stopReason: 'social_kill_switch' })
  })

  test.each([
    ['paused', 'social_paused', { paused: 1 }],
    ['halted', 'social_source_halted', { halted: 1 }],
    ['night', 'social_outside_hours', { outsideHours: 1 }],
  ] as const)(
    'a platform code mid-tick (%s) ends the platform: %s',
    async (what, code, counter) => {
      let clock = T0
      const inner = memoryIngestSink()
      const sink: IngestSink = {
        ingest: async (c) => {
          // After the first target's candidates, change the world before the next page load.
          if (what === 'paused')
            t.state.set('facebook', { status: 'paused', reason: 'owner_paused' })
          if (what === 'halted') t.state.set('facebook', { status: 'halted', reason: 'captcha' })
          if (what === 'night') clock = new Date('2026-12-05T16:00:00Z')
          return inner.ingest(c)
        },
      }
      const t = setup({
        platforms: ['facebook'],
        sink,
        now: () => clock,
        hours: { start: '08:00', end: '21:30' },
      })
      const r = await t.runner.tick()
      expect(r).toMatchObject({ visits: 1, ...counter })
      expect(runs(t.store)[1]).toMatchObject({ status: 'stopped', stopReason: code })
    },
  )

  test('a browser that does not start stops the platform for the tick', async () => {
    const driver: BrowserDriver = {
      open: async () => {
        throw new Error('no chromium')
      },
    }
    const t = setup({ platforms: ['facebook'], driver })
    expect(await t.runner.tick()).toMatchObject({ visits: 0, pages: 0, failedVisits: 0 })
    expect(runs(t.store)).toHaveLength(1)
    expect(runs(t.store)[0]).toMatchObject({ status: 'stopped', stopReason: 'browser_unavailable' })
    expect(await t.state.visits('facebook')).toEqual([])
  })

  test('a platform without a browser is not crawled', async () => {
    const t = setup({ platforms: [] })
    expect(await t.runner.tick()).toMatchObject({ visits: 0, idle: 0, halted: 0 })
  })
})

describe('due targets and next visits', () => {
  const [a, b, c] = parseSocialTargets(
    {
      targets: [
        { id: 'a', kind: 'fb_page', ref: 'aaa', areaId: 'hcmc' },
        { id: 'b', kind: 'fb_group', ref: '123456', areaId: 'hcmc' },
        { id: 'c', kind: 'fb_group', ref: '654321', areaId: 'hcmc', enabled: false },
      ],
    },
    AREAS,
  )
  const visit = (targetId: string, last: number, due: number) => ({
    targetId,
    lastVisitedAt: new Date(T0.getTime() + last),
    nextDueAt: new Date(T0.getTime() + due),
    lastOutcome: 'visited',
    consecutiveFailures: 0,
  })

  test('never visited first, then the oldest visit; disabled and not-yet-due skipped', () => {
    expect(dueTargets([a!, b!, c!], [], T0).map((t) => t.id)).toEqual(['a', 'b'])
    expect(
      dueTargets([a!, b!], [visit('a', -10, 0), visit('b', -20, 0)], T0).map((t) => t.id),
    ).toEqual(['b', 'a'])
    expect(dueTargets([a!, b!], [visit('a', -10, 1)], T0).map((t) => t.id)).toEqual(['b'])
  })

  test('next due: revisit, a week for a join wall, backoff otherwise', () => {
    expect(
      nextDueAt(a!, T0, { ok: true, code: 'visited', failures: 1 }).getTime() - T0.getTime(),
    ).toBe(72 * HOUR)
    expect(
      nextDueAt(b!, T0, { ok: false, code: 'social_group_not_readable', failures: 1 }).getTime() -
        T0.getTime(),
    ).toBe(168 * HOUR)
    expect(
      nextDueAt(b!, T0, { ok: false, code: 'timeout', failures: 3 }).getTime() - T0.getTime(),
    ).toBe(8 * HOUR)
    expect(
      nextDueAt(b!, T0, { ok: false, code: 'timeout', failures: 9 }).getTime() - T0.getTime(),
    ).toBe(24 * HOUR)
  })
})
