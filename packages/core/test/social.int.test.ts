import { sql } from 'drizzle-orm'
import fc from 'fast-check'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createCrawlRun, saveCrawlSnapshot, withCrawler } from '../src/crawler'
import { withClub } from '../src/db/client'
import {
  addSocialScrolls,
  deleteSocialSnapshots,
  getSocialSourceState,
  haltSocialSource,
  listExpiredSocialSnapshots,
  listSocialSources,
  listSocialTargetVisits,
  pauseSocialSource,
  pruneSocialUsage,
  recordSocialTargetVisit,
  resumeSocialSource,
  SOCIAL_TABLES,
  SocialError,
  socialLocalDay,
  takeSocialNavigation,
  withSocialRole,
} from '../src/social'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

/*
 * Social sources (ADR 0033) on PGlite: state transitions and their append-only log, the
 * atomic daily budget, target visits, snapshot retention, and the roles: scm_app sees
 * nothing, scm_crawler records only system events, scm_social_operator only pauses and
 * resumes, and nobody rewrites the log.
 */

let t: TestDb
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})

const T0 = new Date('2026-12-05T05:00:00Z')
const at = (min: number) => new Date(T0.getTime() + min * 60_000)

async function reset() {
  await t.raw.execute(sql`delete from social_source_events`)
  await t.raw.execute(sql`delete from social_account_usage`)
  await t.raw.execute(sql`delete from social_target_visits`)
  await t.raw.execute(sql`update social_sources set status = 'active', reason = null`)
  await t.raw.execute(sql`delete from crawl_snapshots`)
}
beforeEach(reset)

async function codeOf(p: Promise<unknown>) {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  )
  expect(e).toBeInstanceOf(SocialError)
  return (e as SocialError).code
}

/** Drizzle wraps the Postgres error; the reason is in `cause`. */
async function pgError(p: Promise<unknown>, what = '') {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  )
  expect(e, `${what} should fail`).toBeInstanceOf(Error)
  const cause = (e as Error & { cause?: Error }).cause
  return String(cause?.message ?? (e as Error).message)
}

const events = async () =>
  (
    await t.raw.execute<{ platform: string; kind: string; reason: string | null; actor: string }>(
      sql`select platform, kind, reason, actor from social_source_events order by occurred_at, id`,
    )
  ).rows

describe('platform state', () => {
  test('both platforms are seeded active by the migration', async () => {
    expect(await getSocialSourceState(t.db, 'facebook')).toMatchObject({
      platform: 'facebook',
      status: 'active',
      reason: null,
    })
    expect((await getSocialSourceState(t.db, 'tiktok')).status).toBe('active')
  })

  test('a halt is recorded once with its run; repeated halts and halts of a paused platform change nothing', async () => {
    const run = await createCrawlRun(t.db, {
      areaId: 'a',
      source: 'facebook_page',
      trigger: 'schedule',
      dryRun: false,
      maxPages: 2,
      maxLlmTokens: 0,
      deadlineAt: at(60),
    })
    const first = await haltSocialSource(t.db, {
      platform: 'facebook',
      reason: 'checkpoint',
      runId: run.id,
      now: at(1),
    })
    expect(first).toEqual({
      changed: true,
      state: { platform: 'facebook', status: 'halted', reason: 'checkpoint', since: at(1) },
    })
    const again = await haltSocialSource(t.db, {
      platform: 'facebook',
      reason: 'captcha',
      now: at(2),
    })
    expect(again).toMatchObject({ changed: false, state: { reason: 'checkpoint', since: at(1) } })
    await pauseSocialSource(t.db, { platform: 'tiktok', now: at(3) })
    expect(
      await haltSocialSource(t.db, { platform: 'tiktok', reason: 'rate_limited', now: at(4) }),
    ).toMatchObject({ changed: false, state: { status: 'paused', reason: 'owner_paused' } })
    expect(await events()).toEqual([
      { platform: 'facebook', kind: 'halted', reason: 'checkpoint', actor: 'system' },
      { platform: 'tiktok', kind: 'paused', reason: 'owner_paused', actor: 'operator' },
    ])
    const [row] = (
      await t.raw.execute<{ run_id: string }>(
        sql`select run_id from social_source_events where kind = 'halted'`,
      )
    ).rows
    expect(row!.run_id).toBe(run.id)
  })

  test('concurrent halts record one event', async () => {
    const results = await Promise.all(
      (['checkpoint', 'captcha', 'login_wall', 'rate_limited'] as const).map((reason, i) =>
        haltSocialSource(t.db, { platform: 'facebook', reason, now: at(i) }),
      ),
    )
    expect(results.filter((r) => r.changed)).toHaveLength(1)
    expect(await events()).toHaveLength(1)
  })

  test('owner controls: list, pause, resume; each is idempotent', async () => {
    await takeSocialNavigation(t.db, {
      platform: 'facebook',
      localDay: socialLocalDay(T0),
      limit: 5,
      now: T0,
    })
    const list = await listSocialSources(t.db, { now: T0 })
    expect(list).toEqual([
      {
        platform: 'facebook',
        status: 'active',
        reason: null,
        since: expect.any(String),
        navigationsToday: 1,
        lastEvent: null,
      },
      expect.objectContaining({ platform: 'tiktok', navigationsToday: 0 }),
    ])
    const p1 = await pauseSocialSource(t.db, { platform: 'facebook', now: at(1) })
    const p2 = await pauseSocialSource(t.db, { platform: 'facebook', now: at(2) })
    expect(p1).toMatchObject({
      status: 'paused',
      reason: 'owner_paused',
      since: at(1).toISOString(),
    })
    expect(p2.since).toBe(at(1).toISOString())
    const r1 = await resumeSocialSource(t.db, { platform: 'facebook', now: at(3) })
    const r2 = await resumeSocialSource(t.db, { platform: 'facebook', now: at(4) })
    expect(r1).toMatchObject({
      status: 'active',
      reason: null,
      lastEvent: { kind: 'resumed', reason: null, actor: 'operator', at: at(3).toISOString() },
    })
    expect(r2.since).toBe(at(3).toISOString())
    expect((await events()).map((e) => e.kind)).toEqual(['paused', 'resumed'])
    // A halt is resumed the same way.
    await haltSocialSource(t.db, { platform: 'facebook', reason: 'login_wall', now: at(5) })
    expect((await resumeSocialSource(t.db, { platform: 'facebook', now: at(6) })).status).toBe(
      'active',
    )
  })

  test('a missing platform row is recreated as active', async () => {
    await t.raw.execute(sql`delete from social_sources where platform = 'tiktok'`)
    expect(await getSocialSourceState(t.db, 'tiktok')).toMatchObject({ status: 'active' })
    expect((await listSocialSources(t.db, { now: T0 }))[1]).toMatchObject({
      platform: 'tiktok',
      status: 'active',
    })
    expect(
      await haltSocialSource(t.db, { platform: 'tiktok', reason: 'captcha', now: T0 }),
    ).toMatchObject({ changed: true })
  })
})

describe('daily budget', () => {
  const day = '2026-12-05'

  test('takes navigations up to the limit, per platform and local day', async () => {
    const take = (platform: 'facebook' | 'tiktok', localDay: string, limit: number) =>
      takeSocialNavigation(t.db, { platform, localDay, limit, now: T0 })
    expect(await take('facebook', day, 2)).toEqual({ taken: true, navigations: 1 })
    expect(await take('facebook', day, 2)).toEqual({ taken: true, navigations: 2 })
    expect(await take('facebook', day, 2)).toEqual({ taken: false, navigations: 2 })
    // A raised limit allows more; a lowered one refuses.
    expect(await take('facebook', day, 3)).toEqual({ taken: true, navigations: 3 })
    expect(await take('facebook', day, 1)).toEqual({ taken: false, navigations: 3 })
    expect(await take('facebook', day, 0)).toEqual({ taken: false, navigations: 3 })
    expect(await take('facebook', '2026-12-06', 0)).toEqual({ taken: false, navigations: 0 })
    expect(await take('tiktok', day, 2)).toEqual({ taken: true, navigations: 1 })
    expect(await take('facebook', '2026-12-06', 2)).toEqual({ taken: true, navigations: 1 })
  })

  test('concurrent takes never exceed the limit', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 12 }),
        async (limit, n) => {
          await t.raw.execute(sql`delete from social_account_usage`)
          const r = await Promise.all(
            Array.from({ length: n }, () =>
              takeSocialNavigation(t.db, { platform: 'facebook', localDay: day, limit, now: T0 }),
            ),
          )
          expect(r.filter((x) => x.taken)).toHaveLength(Math.min(limit, n))
        },
      ),
      { numRuns: 15 },
    )
  })

  test('scrolls add up on the day row; zero writes nothing', async () => {
    await addSocialScrolls(t.db, { platform: 'tiktok', localDay: day, scrolls: 0, now: T0 })
    expect((await t.raw.execute(sql`select * from social_account_usage`)).rows).toHaveLength(0)
    await addSocialScrolls(t.db, { platform: 'tiktok', localDay: day, scrolls: 3, now: T0 })
    await addSocialScrolls(t.db, { platform: 'tiktok', localDay: day, scrolls: 2, now: T0 })
    await takeSocialNavigation(t.db, { platform: 'tiktok', localDay: day, limit: 5, now: T0 })
    const [row] = (
      await t.raw.execute<{ navigations: number; scrolls: number }>(
        sql`select navigations, scrolls from social_account_usage`,
      )
    ).rows
    expect(row).toEqual({ navigations: 1, scrolls: 5 })
  })

  test('usage rows before a day are pruned', async () => {
    for (const d of ['2026-11-01', '2026-11-30', '2026-12-05']) {
      await takeSocialNavigation(t.db, { platform: 'facebook', localDay: d, limit: 5, now: T0 })
    }
    expect(await pruneSocialUsage(t.db, '2026-11-30')).toBe(1)
    expect(await pruneSocialUsage(t.db, '2026-11-30')).toBe(0)
  })

  test('local day is Asia/Ho_Chi_Minh', () => {
    expect(socialLocalDay(new Date('2026-12-05T16:59:59.999Z'))).toBe('2026-12-05')
    expect(socialLocalDay(new Date('2026-12-05T17:00:00Z'))).toBe('2026-12-06')
  })
})

describe('target visits', () => {
  const visit = (over: Partial<Parameters<typeof recordSocialTargetVisit>[1]> = {}) =>
    recordSocialTargetVisit(t.db, {
      targetId: 'thanh-dat',
      platform: 'facebook',
      at: T0,
      outcome: 'visited',
      failed: false,
      nextDueAt: at(60),
      runId: null,
      ...over,
    })

  test('failures count up, a success resets them; list per platform by next due', async () => {
    expect((await visit({ failed: true, outcome: 'timeout' })).consecutiveFailures).toBe(1)
    expect((await visit({ failed: true, outcome: 'not_found' })).consecutiveFailures).toBe(2)
    expect(await visit({ at: at(5), nextDueAt: at(5) })).toMatchObject({
      consecutiveFailures: 0,
      lastOutcome: 'visited',
      lastVisitedAt: at(5),
    })
    await visit({ targetId: 'd7-group', nextDueAt: at(1) })
    await visit({ targetId: 'tt-1', platform: 'tiktok' })
    expect((await listSocialTargetVisits(t.db, 'facebook')).map((v) => v.targetId)).toEqual([
      'd7-group',
      'thanh-dat',
    ])
    expect((await listSocialTargetVisits(t.db, 'tiktok')).map((v) => v.targetId)).toEqual(['tt-1'])
  })

  test('the run reference is cleared when the run is deleted', async () => {
    const run = await createCrawlRun(t.db, {
      areaId: 'a',
      source: 'tiktok',
      trigger: 'schedule',
      dryRun: false,
      maxPages: 1,
      maxLlmTokens: 0,
      deadlineAt: at(60),
    })
    await visit({ runId: run.id })
    await t.raw.execute(sql`delete from crawl_runs where id = ${run.id}`)
    expect((await listSocialTargetVisits(t.db, 'facebook'))[0]!.lastRunId).toBeNull()
  })
})

describe('snapshot retention', () => {
  const snap = (key: string, source: 'facebook_page' | 'tiktok' | 'osm', fetchedAt: Date) =>
    saveCrawlSnapshot(t.db, {
      key,
      runId: null,
      source,
      sourceRef: key,
      url: null,
      kind: 'social-raw',
      contentType: 'text/html',
      byteSize: 1,
      sha256: 'x'.repeat(64),
      httpStatus: 200,
      fetchedAt: fetchedAt.toISOString(),
      publishedAt: null,
      related: [],
    })

  test('lists social snapshots fetched before the cut-off, oldest first, capped', async () => {
    await snap('s/old-fb', 'facebook_page', at(-3000))
    await snap('s/old-tt', 'tiktok', at(-2000))
    await snap('s/old-osm', 'osm', at(-5000))
    await snap('s/new-fb', 'facebook_page', at(10))
    expect(await listExpiredSocialSnapshots(t.db, { before: T0, limit: 10 })).toEqual([
      's/old-fb',
      's/old-tt',
    ])
    expect(await listExpiredSocialSnapshots(t.db, { before: T0, limit: 1 })).toEqual(['s/old-fb'])
  })

  test('deletes only social rows, whatever keys are passed', async () => {
    await snap('s/fb', 'facebook_page', at(-10))
    await snap('s/osm', 'osm', at(-10))
    expect(await deleteSocialSnapshots(t.db, [])).toBe(0)
    expect(await deleteSocialSnapshots(t.db, ['s/fb', 's/osm', 's/none'])).toBe(1)
    const keys = (await t.raw.execute<{ key: string }>(sql`select key from crawl_snapshots`)).rows
    expect(keys.map((k) => k.key)).toEqual(['s/osm'])
  })
})

describe('input validation', () => {
  test('refuses bad platforms, reasons, days, limits, ids and outcomes with one code', async () => {
    const bad = [
      getSocialSourceState(t.db, 'instagram' as 'facebook'),
      haltSocialSource(t.db, {
        platform: 'facebook',
        reason: 'owner_paused' as 'captcha',
        now: T0,
      }),
      takeSocialNavigation(t.db, {
        platform: 'facebook',
        localDay: '5/12/2026',
        limit: 1,
        now: T0,
      }),
      takeSocialNavigation(t.db, {
        platform: 'facebook',
        localDay: '2026-12-05',
        limit: -1,
        now: T0,
      }),
      takeSocialNavigation(t.db, {
        platform: 'facebook',
        localDay: '2026-12-05',
        limit: 1.5,
        now: T0,
      }),
      addSocialScrolls(t.db, {
        platform: 'facebook',
        localDay: '2026-12-05',
        scrolls: -1,
        now: T0,
      }),
      addSocialScrolls(t.db, { platform: 'facebook', localDay: 'x', scrolls: 1, now: T0 }),
      listSocialTargetVisits(t.db, 'x' as 'facebook'),
      recordSocialTargetVisit(t.db, {
        targetId: 'Bad Id',
        platform: 'facebook',
        at: T0,
        outcome: 'visited',
        failed: false,
        nextDueAt: T0,
        runId: null,
      }),
      recordSocialTargetVisit(t.db, {
        targetId: 'ok',
        platform: 'facebook',
        at: T0,
        outcome: 'Not A Code',
        failed: false,
        nextDueAt: T0,
        runId: null,
      }),
      recordSocialTargetVisit(t.db, {
        targetId: 'ok',
        platform: 'facebook',
        at: T0,
        outcome: 'visited',
        failed: false,
        nextDueAt: at(-1),
        runId: null,
      }),
      listExpiredSocialSnapshots(t.db, { before: T0, limit: 0 }),
      listExpiredSocialSnapshots(t.db, { before: T0, limit: 1001 }),
      pruneSocialUsage(t.db, 'yesterday'),
      pauseSocialSource(t.db, { platform: 'x' as 'facebook', now: T0 }),
      resumeSocialSource(t.db, { platform: 'x' as 'facebook', now: T0 }),
    ]
    for (const p of bad) expect(await codeOf(p)).toBe('social_invalid_input')
  })
})

describe('constraints', () => {
  test('state and event checks hold even for the table owner', async () => {
    const fails = [
      sql`update social_sources set status = 'halted', reason = null where platform = 'facebook'`,
      sql`update social_sources set status = 'paused', reason = 'captcha' where platform = 'facebook'`,
      sql`update social_sources set status = 'active', reason = 'captcha' where platform = 'facebook'`,
      sql`insert into social_sources (platform) values ('instagram')`,
      sql`insert into social_source_events (id, platform, kind, reason, actor) values (gen_random_uuid(), 'facebook', 'halted', 'captcha', 'operator')`,
      sql`insert into social_source_events (id, platform, kind, reason, actor) values (gen_random_uuid(), 'facebook', 'paused', 'owner_paused', 'system')`,
      sql`insert into social_source_events (id, platform, kind, reason, actor) values (gen_random_uuid(), 'facebook', 'resumed', 'captcha', 'operator')`,
      sql`insert into social_account_usage (platform, local_day, navigations) values ('facebook', '2026-12-05', -1)`,
      sql`insert into social_target_visits (target_id, platform, last_visited_at, last_outcome, next_due_at) values ('a', 'facebook', now(), 'ok', now() - interval '1 hour')`,
      sql`insert into social_target_visits (target_id, platform, last_visited_at, last_outcome, next_due_at) values ('-a', 'facebook', now(), 'ok', now())`,
    ]
    for (const [i, q] of fails.entries()) {
      expect(await pgError(t.raw.execute(q), String(i)), String(i)).toMatch(/violates check/)
    }
  })
})

describe('roles and row security', () => {
  test('RLS is enabled and forced on every social table', async () => {
    const r = await t.raw.execute<{
      relname: string
      relrowsecurity: boolean
      relforcerowsecurity: boolean
    }>(
      sql`select relname, relrowsecurity, relforcerowsecurity from pg_class where relname in ('social_sources','social_source_events','social_account_usage','social_target_visits') order by relname`,
    )
    expect(r.rows).toHaveLength(SOCIAL_TABLES.length)
    expect(r.rows.every((x) => x.relrowsecurity && x.relforcerowsecurity)).toBe(true)
  })

  test('scm_app sees nothing', async () => {
    const owner = await seedUser(t, 'Social Owner')
    const club = await seedClub(t, 'Social Club', owner)
    for (const table of SOCIAL_TABLES) {
      const msg = await pgError(
        withClub(t.db, ctxOf(club, owner, 'admin'), (tx) =>
          tx.execute(sql.raw(`select count(*) from ${table}`)),
        ),
      )
      expect(msg, table).toMatch(/permission denied/)
    }
  })

  test('the event log is append-only for both roles', async () => {
    await haltSocialSource(t.db, { platform: 'facebook', reason: 'captcha', now: T0 })
    for (const role of ['scm_crawler', 'scm_social_operator'] as const) {
      for (const q of [
        `update social_source_events set reason = 'checkpoint'`,
        `delete from social_source_events`,
      ]) {
        const msg = await pgError(withSocialRole(t.db, role, (tx) => tx.execute(sql.raw(q))))
        expect(msg, `${role}: ${q}`).toMatch(/permission denied/)
      }
    }
    expect(await events()).toHaveLength(1)
  })

  test('the worker records only system events; the owner only operator events', async () => {
    const insert = (actor: string, kind: string, reason: string | null) =>
      sql.raw(
        `insert into social_source_events (id, platform, kind, reason, actor) values (gen_random_uuid(), 'facebook', '${kind}', ${reason ? `'${reason}'` : 'null'}, '${actor}')`,
      )
    expect(
      await pgError(
        withSocialRole(t.db, 'scm_crawler', (tx) =>
          tx.execute(insert('operator', 'resumed', null)),
        ),
      ),
    ).toMatch(/row-level security/)
    expect(
      await pgError(
        withSocialRole(t.db, 'scm_social_operator', (tx) =>
          tx.execute(insert('system', 'halted', 'captcha')),
        ),
      ),
    ).toMatch(/row-level security/)
  })

  test('the owner role cannot touch the budget, visits, snapshots or club data', async () => {
    for (const q of [
      `insert into social_account_usage (platform, local_day) values ('facebook', '2026-12-05')`,
      `update social_account_usage set navigations = 0`,
      `select count(*) from social_target_visits`,
      `select count(*) from crawl_snapshots`,
      `select count(*) from crawl_runs`,
      `select count(*) from clubs`,
      `select count(*) from users`,
    ]) {
      const msg = await pgError(
        withSocialRole(t.db, 'scm_social_operator', (tx) => tx.execute(sql.raw(q))),
      )
      expect(msg, q).toMatch(/permission denied/)
    }
  })

  test('the worker role reads crawler data but no club data', async () => {
    await expect(
      withCrawler(t.db, (tx) => tx.execute(sql`select count(*) from social_target_visits`)),
    ).resolves.toBeDefined()
    for (const table of ['clubs', 'users']) {
      const msg = await pgError(
        withSocialRole(t.db, 'scm_crawler', (tx) =>
          tx.execute(sql.raw(`select count(*) from ${table}`)),
        ),
      )
      expect(msg, table).toMatch(/permission denied/)
    }
  })
})
