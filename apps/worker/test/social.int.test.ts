import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import {
  listJobStatus,
  listSocialSources,
  listSocialTargetVisits,
  listSocialTargets,
  pauseSocialSource,
  resumeSocialSource,
  setSocialTargetEnabled,
  takeSocialNavigation,
} from '@scm/core'
import { getCrawlSnapshot, listCrawlRuns, setCrawlSourceEnabled } from '@scm/core/crawler'
import { DEFAULT_CRAWL_RETENTION, runCrawlRetention } from '@scm/core'
import { fakeBrowserDriver, memoryBlobStore, type FakePage, type FetchLike } from '@scm/crawler'
import { loadEnv } from '../src/env'
import { createRuntime, memoryContentStore, type Runtime } from '../src/runtime'
import {
  definitionOf,
  pgSocialState,
  socialCrawl,
  socialRetentionHandler,
  targetOf,
} from '../src/social'

/*
 * The social jobs (ADR 0033) in the worker on PGlite: the tick with a fake browser serving
 * the crawler's sanitised fixtures, the Postgres state (halts, budgets, visits), alerting
 * through the job's health, the owner's pause and the env kill switch, a bad targets file,
 * and snapshot retention. No network, no real browser.
 */

const NOON = new Date('2026-12-05T05:00:00Z') // 12:00 in Ho Chi Minh City
const DAY = 86_400_000
const fixture = (name: string) =>
  readFileSync(
    new URL(`../../../packages/crawler/test/fixtures/social/${name}`, import.meta.url),
    'utf8',
  )
const PAGE_URL = 'https://www.facebook.com/thanhdat.pitch'
const ABOUT_URL = 'https://www.facebook.com/thanhdat.pitch/about'
const GROUP_URL = 'https://www.facebook.com/groups/1234567890?sorting_setting=CHRONOLOGICAL'
const PAGES: Record<string, string> = {
  [PAGE_URL]: 'fb-page-posts.html',
  [ABOUT_URL]: 'fb-page-about.html',
  [GROUP_URL]: 'fb-group-feed.html',
}
const noNetwork: FetchLike = async () => {
  throw new Error('no network in tests')
}

let dir: string
let targetsFile: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'social-int-'))
  targetsFile = join(dir, 'targets.json')
  writeFileSync(
    targetsFile,
    JSON.stringify({
      targets: [
        { id: 'thanh-dat', kind: 'fb_page', ref: 'thanhdat.pitch', areaId: 'hcmc-district-7' },
        { id: 'd7-rentals', kind: 'fb_group', ref: '1234567890', areaId: 'hcmc-district-7' },
      ],
    }),
  )
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

let rt: Runtime | null = null
afterEach(async () => {
  await rt?.stop()
  rt = null
})

function browser(over: Record<string, FakePage> = {}) {
  return fakeBrowserDriver((url) => {
    if (over[url]) return over[url]
    const name = PAGES[url]
    return name ? { html: fixture(name) } : undefined
  })
}

async function boot(
  env: Record<string, string> = {},
  extra: Parameters<typeof createRuntime>[1] = {},
) {
  const posted: unknown[] = []
  const ingest: FetchLike = async (_url, init) => {
    posted.push(JSON.parse(String(init?.body)))
    return Response.json({ venueId: `v${posted.length}`, outcome: 'created' })
  }
  const driver = browser()
  const blobs = memoryContentStore()
  const events: Record<string, unknown>[] = []
  rt = await createRuntime(
    loadEnv({
      DATABASE_URL: 'pglite://memory',
      INGEST_URL: 'http://ingest.test',
      INTERNAL_SERVICE_TOKEN: 'token-not-real',
      SOCIAL_CRAWL: 'true',
      SOCIAL_PLATFORMS: 'facebook',
      SOCIAL_TARGETS_FILE: targetsFile,
      ...env,
    }),
    {
      fetch: noNetwork,
      ingestFetch: ingest,
      blobs,
      browser: driver,
      pollingIntervalSeconds: 1,
      now: () => NOON,
      random: () => 0,
      sleep: async () => {},
      log: (e) => events.push(e),
      ...extra,
    },
  )
  return { rt, posted, driver, blobs, events }
}

const healthOf = async (r: Runtime, job: string) =>
  (await listJobStatus(r.db, { now: NOON })).find((j) => j.job === job)?.health

describe('social crawl tick on PGlite', () => {
  test('visits the due targets, records runs, budget and visits, and sends venue facts only', async () => {
    const { rt, posted, driver } = await boot()
    const out = await rt.scheduler.execute('social_crawl_tick')
    expect(out).toMatchObject({
      status: 'succeeded',
      errorCode: null,
      result: { visits: 2, pages: 3, failedVisits: 0, halted: 0 },
    })
    expect(driver.calls.map((c) => c.url)).toEqual([GROUP_URL, ABOUT_URL, PAGE_URL])
    const runs = await listCrawlRuns(rt.db, { areaId: 'hcmc-district-7' })
    expect(runs.map((r) => [r.source, r.status, r.trigger]).sort()).toEqual([
      ['facebook_page', 'succeeded', 'schedule'],
      ['facebook_page', 'succeeded', 'schedule'],
    ])
    const visits = await listSocialTargetVisits(rt.db, 'facebook')
    expect(visits.map((v) => [v.targetId, v.lastOutcome, v.consecutiveFailures])).toEqual([
      ['d7-rentals', 'visited', 0],
      ['thanh-dat', 'visited', 0],
    ])
    const [fb] = await listSocialSources(rt.db, { now: NOON })
    expect(fb).toMatchObject({ platform: 'facebook', status: 'active', navigationsToday: 3 })
    // Candidates went to ingest; nothing about the people who posted or commented.
    expect(posted.length).toBeGreaterThan(0)
    const text = JSON.stringify(posted)
    for (const leak of ['profile.php', 'hoang.van.phuc', 'tran.thi.cuc', '/people/', '/user/']) {
      expect(text).not.toContain(leak)
    }
    expect(await healthOf(rt, 'social_crawl_tick')).toBe('ok')
    // Nothing is due one tick later.
    expect(await rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'succeeded',
      result: { visits: 0, idle: 1 },
    })
  })

  test('a checkpoint halts the platform, fails the job (health alerts) until the owner resumes', async () => {
    const over: Record<string, FakePage> = {
      [GROUP_URL]: {
        html: fixture('fb-checkpoint.html'),
        finalUrl: 'https://www.facebook.com/checkpoint/1/',
      },
    }
    const driver = browser(over)
    const { rt } = await boot({}, { browser: driver })
    expect(await rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'failed',
      errorCode: 'social_source_halted',
      result: { halted: 1, visits: 0 },
    })
    expect(driver.calls.map((c) => c.url)).toEqual([GROUP_URL]) // the Page was not visited after the stop
    expect(await healthOf(rt, 'social_crawl_tick')).toBe('failing')
    const [fb] = await listSocialSources(rt.db, { now: NOON })
    expect(fb).toMatchObject({
      status: 'halted',
      reason: 'checkpoint',
      lastEvent: { kind: 'halted', reason: 'checkpoint', actor: 'system' },
    })
    const [run] = await listCrawlRuns(rt.db, { areaId: 'hcmc-district-7' })
    expect(run).toMatchObject({ status: 'stopped', stopReason: 'social_stop_checkpoint' })

    // Still halted: the next tick fails again without loading a page.
    expect(await rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'failed',
      errorCode: 'social_source_halted',
    })
    expect(driver.calls).toHaveLength(1)

    // The owner clears the checkpoint by hand and resumes; the next tick crawls again.
    await resumeSocialSource(rt.db, { platform: 'facebook', now: NOON })
    delete over[GROUP_URL]
    expect(await rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'succeeded',
      result: { visits: 2 },
    })
    expect(await healthOf(rt, 'social_crawl_tick')).toBe('ok')
  })

  test('an owner pause and the env kill switch stop the tick without alerting', async () => {
    const paused = await boot()
    await pauseSocialSource(paused.rt.db, { platform: 'facebook', now: NOON })
    expect(await paused.rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'succeeded',
      result: { paused: 1, visits: 0 },
    })
    expect(paused.driver.calls).toEqual([])
    expect(await healthOf(paused.rt, 'social_crawl_tick')).toBe('ok')
    await paused.rt.stop()
    rt = null

    const killed = await boot({ SOCIAL_KILL_SWITCH: 'true' })
    expect(await killed.rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'succeeded',
      result: { killSwitch: 1, visits: 0 },
    })
    expect(killed.driver.calls).toEqual([])
  })

  test('targets live in the registry: the file seeds it, an operator switch holds', async () => {
    let clock = NOON
    const { rt, driver, events } = await boot({}, { now: () => clock })
    expect(await rt.scheduler.execute('social_crawl_tick')).toMatchObject({ result: { visits: 2 } })
    expect(events).toContainEqual({ event: 'social_targets_synced', inserted: 2, updated: 0 })
    expect((await listSocialTargets(rt.db)).map((t) => t.id).sort()).toEqual([
      'd7-rentals',
      'thanh-dat',
    ])
    expect(await setSocialTargetEnabled(rt.db, 'd7-rentals', false)).toMatchObject({
      enabled: false,
    })
    // Both are due again three days later; only the enabled Page is visited.
    clock = new Date(NOON.getTime() + 3 * DAY)
    driver.calls.length = 0
    expect(await rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'succeeded',
      result: { visits: 1 },
    })
    expect(driver.calls.map((c) => c.url)).toEqual([ABOUT_URL, PAGE_URL])
    // The registry source switched off: nothing of that platform is active.
    await setCrawlSourceEnabled(rt.db, 'facebook_page', false)
    clock = new Date(NOON.getTime() + 7 * DAY)
    driver.calls.length = 0
    expect(await rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'succeeded',
      result: { visits: 0 },
    })
    expect(driver.calls).toEqual([])
  })

  test('seed entries and registry rows convert both ways', () => {
    const t = {
      id: 'x',
      platform: 'tiktok' as const,
      kind: 'tiktok_profile' as const,
      ref: 'san',
      areaId: 'ha-noi',
      enabled: true,
    }
    const row = (revisitHours: number | null) => ({
      ...definitionOf(t),
      revisitHours,
      sourceId: 'tiktok',
      sourceEnabled: true,
      createdAt: NOON.toISOString(),
      updatedAt: NOON.toISOString(),
    })
    expect(definitionOf(t)).toEqual({ ...t, revisitHours: null })
    expect(targetOf(row(null))).toEqual(t)
    expect(targetOf(row(48))).toEqual({ ...t, revisitHours: 48 })
  })

  test('the daily budget is shared through the database', async () => {
    const { rt, driver } = await boot({ SOCIAL_FACEBOOK_DAILY_NAVIGATIONS: '2' })
    // Another process already took one navigation today.
    await takeSocialNavigation(rt.db, {
      platform: 'facebook',
      localDay: '2026-12-05',
      limit: 2,
      now: NOON,
    })
    expect(await rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'succeeded',
      result: { visits: 1, budgetSpent: 1 },
    })
    expect(driver.calls.map((c) => c.url)).toEqual([GROUP_URL])
  })

  test('a targets file that does not load fails the job with its code', async () => {
    const bad = join(dir, 'bad.json')
    writeFileSync(
      bad,
      JSON.stringify({ targets: [{ id: 'x', kind: 'fb_page', ref: 'p', areaId: 'nowhere' }] }),
    )
    const a = await boot({ SOCIAL_TARGETS_FILE: bad })
    expect(a.events).toContainEqual({ event: 'social_crawl_off', code: 'social_targets_invalid' })
    expect(await a.rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'failed',
      errorCode: 'social_targets_invalid',
    })
    await a.rt.stop()
    rt = null
    const b = await boot({ SOCIAL_TARGETS_FILE: join(dir, 'missing.json') })
    expect(await b.rt.scheduler.execute('social_crawl_tick')).toMatchObject({
      status: 'failed',
      errorCode: 'social_targets_unreadable',
    })
  })

  test('built with defaults: the LLM reads posts only when SOCIAL_LLM_EXTRACTION is on', async () => {
    const { rt } = await boot({ SOCIAL_CRAWL: 'false' })
    const llm = { id: 'llm-test', extract: async () => ({ pages: [] }) } as never
    const base = {
      db: rt.db,
      store: rt.store,
      blobs: memoryBlobStore(),
      limiter: { reserve: async () => 0 },
      sink: { ingest: async () => ({ venueId: null, outcome: 'created' }) },
      areas: rt.areas,
      targets: [],
    }
    const events: Record<string, unknown>[] = []
    for (const [flag, llmOn] of [
      ['true', 1],
      ['false', 0],
    ] as const) {
      const env = loadEnv({ DATABASE_URL: 'pglite://memory', SOCIAL_LLM_EXTRACTION: flag })
      const s = socialCrawl({ ...base, env, llm, log: (e) => events.push(e) })
      expect(events.at(-1)).toMatchObject({ event: 'social_crawl_started', llm: llmOn, targets: 0 })
      await s.stop()
    }
    // No clock, log or browser given: real ones, and no browser opens while nothing is due.
    const env = loadEnv({ DATABASE_URL: 'pglite://memory' })
    const s = socialCrawl({ ...base, env, llm: null })
    const ac = new AbortController()
    expect(await s.job({ now: () => new Date(), signal: ac.signal, log: () => {} })).toMatchObject({
      visits: 0,
    })
    await s.stop()
    // A loader failure that is not a config error is a bug: it is thrown.
    expect(() =>
      socialCrawl({ ...base, env, llm: null, targets: undefined, areas: null as never }),
    ).toThrow(TypeError)
  })

  test('the Postgres state store with the real clock', async () => {
    const { rt } = await boot({ SOCIAL_CRAWL: 'false' })
    const state = pgSocialState(rt.db)
    expect(await state.halt('tiktok', 'captcha', null)).toBe(true)
    expect(await state.halt('tiktok', 'captcha', null)).toBe(false)
    expect((await state.state('tiktok')).status).toBe('halted')
  })

  test('without SOCIAL_CRAWL the tick is disabled; no browser is opened', async () => {
    const { rt, driver } = await boot({ SOCIAL_CRAWL: 'false' })
    expect(await rt.scheduler.execute('social_crawl_tick')).toEqual({
      job: 'social_crawl_tick',
      status: 'disabled',
    })
    expect(driver.opened).toEqual([])
    expect(rt.social).toBeNull()
  })
})

describe('social snapshot retention on PGlite', () => {
  const html = (key: string) => new TextEncoder().encode(`<html>${key}</html>`)

  async function seed(r: Runtime, key: string, source: string, ageDays: number, body = key) {
    const bytes = html(body)
    const { sha256 } = await r.blobs.put(bytes)
    await r.store.saveSnapshots([
      {
        key,
        runId: null,
        source: source as 'osm',
        sourceRef: key,
        url: null,
        kind: 'social-raw',
        contentType: 'text/html',
        byteSize: bytes.byteLength,
        sha256,
        httpStatus: 200,
        fetchedAt: new Date(NOON.getTime() - ageDays * DAY).toISOString(),
        publishedAt: null,
        related: [],
      },
    ])
    return sha256
  }

  test('deletes social snapshot rows past the window and marks their blobs; crawl_retention collects the bytes', async () => {
    const { rt, blobs } = await boot({ SOCIAL_CRAWL: 'false' })
    const fbOld = await seed(rt, 'crawl/facebook-page/old.html', 'facebook_page', 31)
    const ttOld = await seed(rt, 'crawl/tiktok/old.html', 'tiktok', 45)
    await seed(rt, 'crawl/facebook-page/new.html', 'facebook_page', 29)
    const osmOld = await seed(rt, 'crawl/osm/old.html', 'osm', 400)
    await takeSocialNavigation(rt.db, {
      platform: 'facebook',
      localDay: '2026-10-01',
      limit: 5,
      now: NOON,
    })
    await takeSocialNavigation(rt.db, {
      platform: 'facebook',
      localDay: '2026-12-05',
      limit: 5,
      now: NOON,
    })

    expect(await rt.scheduler.execute('social_retention')).toMatchObject({
      status: 'succeeded',
      result: { snapshots: 2, usageRows: 1 },
    })
    expect(await getCrawlSnapshot(rt.db, 'crawl/facebook-page/old.html')).toBeNull()
    expect(await getCrawlSnapshot(rt.db, 'crawl/facebook-page/new.html')).not.toBeNull()
    expect(await getCrawlSnapshot(rt.db, 'crawl/osm/old.html')).not.toBeNull()
    // Bytes stay until the grace period of the mark has passed.
    expect(await blobs.has(fbOld)).toBe(true)
    // Idempotent.
    expect(await rt.scheduler.execute('social_retention')).toMatchObject({
      result: { snapshots: 0, usageRows: 0 },
    })
    // crawl_retention (snapshot expiry off) collects marks once they are a day old.
    const collected = await runCrawlRetention(rt.db, {
      now: new Date(Date.now() + 25 * 3_600_000),
      config: { ...DEFAULT_CRAWL_RETENTION, snapshotDays: 0, jobKeyDays: 0 },
      blobs,
    })
    expect(collected).toMatchObject({ blobsDeleted: 2 })
    expect(await blobs.has(fbOld)).toBe(false)
    expect(await blobs.has(ttOld)).toBe(false)
    expect(await blobs.has(osmOld)).toBe(true)
  })

  test('works in batches until the window is empty; stops when the lease is lost', async () => {
    const { rt } = await boot({ SOCIAL_CRAWL: 'false' })
    for (let i = 0; i < 5; i++) await seed(rt, `crawl/tiktok/b${i}.html`, 'tiktok', 40 + i)
    const handler = socialRetentionHandler({ db: rt.db, retentionDays: 30, batchSize: 2 })
    const lost = new AbortController()
    lost.abort()
    const ctx = { now: () => NOON, log: () => {} }
    expect(await handler({ ...ctx, signal: lost.signal })).toEqual({ snapshots: 0, usageRows: 0 })
    expect(await handler({ ...ctx, signal: new AbortController().signal })).toEqual({
      snapshots: 5,
      usageRows: 0,
    })
  })

  test('bytes another snapshot still names are not marked', async () => {
    const { rt } = await boot({ SOCIAL_CRAWL: 'false', SOCIAL_SNAPSHOT_RETENTION_DAYS: '7' })
    const shared = await seed(rt, 'crawl/facebook-page/a.html', 'facebook_page', 8, 'same page')
    await seed(rt, 'crawl/facebook-page/b.html', 'facebook_page', 1, 'same page')
    expect(await rt.scheduler.execute('social_retention')).toMatchObject({
      status: 'succeeded',
      result: { snapshots: 1 },
    })
    // A collection run long after the grace period keeps the shared bytes.
    const collected = await runCrawlRetention(rt.db, {
      now: new Date(Date.now() + 48 * 3_600_000),
      config: { ...DEFAULT_CRAWL_RETENTION, snapshotDays: 0, jobKeyDays: 0 },
      blobs: rt.blobs,
    })
    expect(collected).toMatchObject({ blobsMarked: 0, blobsDeleted: 0, blobMarksCleared: 0 })
    expect(await rt.blobs.has(shared)).toBe(true)
  })
})
