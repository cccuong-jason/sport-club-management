import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  claimCrawlCells,
  claimRunRequests,
  createCrawlRun,
  finishRunRequest,
  offerFrontier,
  saveCrawlSnapshots,
  syncCrawlAreas,
  syncCrawlSources,
  withCrawler,
  type CrawlSourceDefinition,
} from '../src/crawler'
import { pgContentStore } from '../src/blobs/postgres'
import { withClub } from '../src/db/client'
import { OPS_PORTAL_TABLES } from '../src/db/ops-portal-schema'
import {
  createConfigReader,
  getConfigModule,
  listConfigModules,
  previewConfig,
  publishConfig,
  rollbackConfig,
  CONFIG_MODULES,
} from '../src/config-store'
import {
  auditAfter,
  cancelOpsRun,
  cancelOpsRunRequest,
  getOpsOverview,
  getOpsRun,
  getOpsSnapshot,
  listedVenuePhones,
  opsVenueLabels,
  getStaffRole,
  grantStaff,
  listAuditLog,
  listOpsAreas,
  listOpsCells,
  listOpsFrontier,
  listOpsRunRequests,
  listOpsRuns,
  listOpsSources,
  listServiceEnv,
  listStaff,
  pgSnapshotBytes,
  reportServiceEnv,
  requestOpsRun,
  revokeStaff,
  setOpsSourceEnabled,
  snapshotBytesFromEnv,
  updateOpsCell,
  updateOpsFrontierEntry,
  withOpsPortal,
  OpsPortalError,
  type OpsActor,
} from '../src/ops-portal'
import { rowsOf } from '../src/venue-truth/repository/tx'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

/*
 * The ops portal (ADR 0044) on a real Postgres (PGlite): roles and RLS of the new tables,
 * staff grants, the config store (publish, conflict, rollback, history, live reader), run
 * requests from the portal to the worker, cancel, the work lists, the snapshot viewer and the
 * overview. Every write leaves an audit row.
 */

let t: TestDb
let adminUserId: string
let viewerUserId: string

const T0 = new Date('2026-12-11T03:00:00.000Z')
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)

const admin = (): OpsActor => ({ kind: 'staff', userId: adminUserId, role: 'admin' })
const operator: OpsActor = { kind: 'token', id: 'alice', role: 'operator' }
const viewer = (): OpsActor => ({ kind: 'staff', userId: viewerUserId, role: 'viewer' })
const cli = { kind: 'cli' as const, name: 'owner', role: 'admin' as const }

function src(id: string, over: Partial<CrawlSourceDefinition> = {}): CrawlSourceDefinition {
  return {
    id,
    adapter: 'web_page',
    candidateSource: 'web_page',
    description: `${id} source`,
    baseUrl: null,
    allowedPaths: [],
    rateLimitMs: 2000,
    robotsPolicy: 'respect',
    enabled: true,
    granularity: 'area',
    cellSizeKm: null,
    recrawlDays: 30,
    priority: 50,
    settings: {},
    ...over,
  }
}

async function refusal(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(OpsPortalError)
  return (err as OpsPortalError).problemCode
}

async function expectDenied(p: Promise<unknown>, what: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err, `${what} should be denied`).toBeInstanceOf(Error)
  const cause = (err as Error & { cause?: Error }).cause
  expect(String(cause?.message ?? (err as Error).message), what).toMatch(/permission denied/)
}

const newRun = async (sourceId: string, over: { status?: string; startedAt?: Date } = {}) => {
  const run = await createCrawlRun(t.db, {
    areaId: 'hcmc-district-7',
    source: 'web_page',
    sourceId,
    trigger: 'cli',
    dryRun: true,
    maxPages: 100,
    maxLlmTokens: 0,
    deadlineAt: at(600),
  })
  if (over.status || over.startedAt) {
    await t.raw.execute(
      sql`update crawl_runs set status = ${over.status ?? 'running'}, started_at = ${(over.startedAt ?? T0).toISOString()}::timestamptz,
          finished_at = case when ${over.status ?? 'running'} = 'running' then null else now() end where id = ${run.id}`,
    )
  }
  return run.id
}

beforeAll(async () => {
  t = await createTestDb()
  adminUserId = await seedUser(t, 'Portal Admin')
  viewerUserId = await seedUser(t, 'Portal Viewer')
  await syncCrawlSources(t.db, [
    src('web_page'),
    src('osm_extract', {
      adapter: 'osm_extract',
      candidateSource: 'osm',
      baseUrl: 'https://download.geofabrik.de/asia/vietnam-latest.osm.pbf',
      settings: { licence: 'ODbL-1.0', attribution: 'OpenStreetMap contributors' },
    }),
    src('toplist', {
      adapter: 'directory',
      baseUrl: 'https://toplist.vn',
      candidateSource: 'directory_site',
    }),
  ])
  await syncCrawlAreas(t.db, [
    {
      id: 'hcmc-district-7',
      name: 'District 7',
      nameEn: 'District 7',
      kind: 'district',
      provinceId: 'ho-chi-minh',
    },
    { id: 'ha-noi', name: 'Ha Noi', nameEn: 'Hanoi', kind: 'city', provinceId: null },
  ])
}, 120_000)

afterAll(async () => {
  await t.close()
})

describe('roles and RLS', () => {
  test('RLS is enabled and forced on every new table', async () => {
    const r = await t.raw.execute(
      sql`select relname, relrowsecurity, relforcerowsecurity from pg_class where relname in (${sql.join(
        OPS_PORTAL_TABLES.map((x) => sql`${x}`),
        sql`, `,
      )})`,
    )
    const rows = (
      r as unknown as { rows: { relrowsecurity: boolean; relforcerowsecurity: boolean }[] }
    ).rows
    expect(rows).toHaveLength(OPS_PORTAL_TABLES.length)
    expect(rows.every((x) => x.relrowsecurity && x.relforcerowsecurity)).toBe(true)
  })

  test('scm_app reads config versions and writes env flags, and nothing else of the portal', async () => {
    const u = await seedUser(t, 'Portal Club Admin')
    const club = await seedClub(t, 'Portal Club', u)
    const asApp = (q: string) =>
      withClub(t.db, ctxOf(club, u, 'admin'), (tx) => tx.execute(sql.raw(q)))
    await asApp('select count(*) from config_versions')
    await asApp('select count(*) from ops_service_env')
    for (const table of ['staff_members', 'ops_audit_log', 'crawl_run_requests', 'crawl_areas']) {
      await expectDenied(asApp(`select count(*) from ${table}`), table)
    }
    await expectDenied(
      asApp(
        `insert into config_versions (id, module, version, overrides, kind, created_by) values (gen_random_uuid(), 'discovery', 99, '{}', 'publish', 'cli:x')`,
      ),
      'config insert',
    )
  })

  test('the audit log and config versions are append-only for scm_ops_portal', async () => {
    await auditAfter(t.db, cli, { action: 'test_entry', targetType: 'test', targetId: 'x' })
    await expectDenied(
      withOpsPortal(t.db, (tx) => tx.execute(sql`update ops_audit_log set action = 'x'`)),
      'audit update',
    )
    await expectDenied(
      withOpsPortal(t.db, (tx) => tx.execute(sql`delete from ops_audit_log`)),
      'audit delete',
    )
    await expectDenied(
      withOpsPortal(t.db, (tx) => tx.execute(sql`delete from config_versions`)),
      'config delete',
    )
    await expectDenied(
      withOpsPortal(t.db, (tx) => tx.execute(sql`update config_versions set note = 'x'`)),
      'config update',
    )
  })

  test('scm_ops_portal writes only the allowed columns of the crawler tables', async () => {
    await expectDenied(
      withOpsPortal(t.db, (tx) => tx.execute(sql`update crawl_sources set rate_limit_ms = 100`)),
      'source rate',
    )
    await expectDenied(
      withOpsPortal(t.db, (tx) => tx.execute(sql`delete from crawl_runs`)),
      'run delete',
    )
    await expectDenied(
      withOpsPortal(t.db, (tx) => tx.execute(sql`update crawl_runs set pages_fetched = 0`)),
      'run counters',
    )
    await expectDenied(
      withOpsPortal(t.db, (tx) => tx.execute(sql`select email, phone_number from users`)),
      'user phone',
    )
    await withOpsPortal(t.db, (tx) => tx.execute(sql`select id, name, email from users limit 1`))
  })

  test('scm_crawler cannot read staff, audit or config', async () => {
    for (const table of ['staff_members', 'ops_audit_log', 'config_versions']) {
      await expectDenied(
        withCrawler(t.db, (tx) => tx.execute(sql.raw(`select count(*) from ${table}`))),
        table,
      )
    }
  })

  test('the CHECKs refuse malformed rows', async () => {
    const bad = [
      sql`insert into ops_audit_log (id, actor, action, target_type, target_id) values (gen_random_uuid(), 'someone', 'x_y', 't', '1')`,
      sql`insert into config_versions (id, module, version, overrides, kind, created_by) values (gen_random_uuid(), 'discovery', 1, '[]', 'publish', 'cli:x')`,
      sql`insert into config_versions (id, module, version, overrides, kind, created_by) values (gen_random_uuid(), 'discovery', 1, '{}', 'rollback', 'cli:x')`,
      sql`insert into config_versions (id, module, version, overrides, kind, rollback_of, created_by) values (gen_random_uuid(), 'discovery', 2, '{}', 'rollback', 2, 'cli:x')`,
      sql`insert into crawl_run_requests (id, area_id, source_ids, dry_run, requested_by) values (gen_random_uuid(), 'x', '{}', true, 'cli:x')`,
      sql`insert into crawl_run_requests (id, area_id, source_ids, dry_run, requested_by, status) values (gen_random_uuid(), 'x', '{a}', true, 'cli:x', 'started')`,
      sql`insert into staff_members (user_id, role, granted_by) values (${adminUserId}, 'owner', 'cli:x')`,
    ]
    for (const q of bad) {
      const err = await t.raw.execute(q).then(
        () => null,
        (e: unknown) => e,
      )
      expect(err, String(q.queryChunks)).toBeInstanceOf(Error)
    }
  })
})

describe('staff', () => {
  test('the CLI grants, changes and revokes roles; each is audited', async () => {
    expect(await getStaffRole(t.db, adminUserId)).toBeNull()
    const g = await grantStaff(t.db, cli, { email: 'portal.admin@example.test', role: 'operator' })
    expect(g).toEqual({ userId: adminUserId, role: 'operator', previous: null })
    const g2 = await grantStaff(t.db, cli, { email: 'PORTAL.ADMIN@example.test', role: 'admin' })
    expect(g2.previous).toBe('operator')
    expect(await getStaffRole(t.db, adminUserId)).toBe('admin')
    await grantStaff(t.db, cli, { email: 'portal.viewer@example.test', role: 'viewer' })
    expect((await listStaff(t.db)).map((s) => [s.email, s.role, s.grantedBy])).toEqual([
      ['portal.admin@example.test', 'admin', 'cli:owner'],
      ['portal.viewer@example.test', 'viewer', 'cli:owner'],
    ])
    expect(await revokeStaff(t.db, cli, { email: 'portal.viewer@example.test' })).toBe(true)
    expect(await revokeStaff(t.db, cli, { email: 'portal.viewer@example.test' })).toBe(false)
    expect(await getStaffRole(t.db, viewerUserId)).toBeNull()
    await grantStaff(t.db, cli, { email: 'portal.viewer@example.test', role: 'viewer' })
    const trail = await listAuditLog(t.db, { targetType: 'staff_member', targetId: adminUserId })
    expect(trail.items.map((a) => [a.action, a.before, a.after])).toEqual([
      ['staff_granted', { role: 'operator' }, { role: 'admin' }],
      ['staff_granted', null, { role: 'operator' }],
    ])
  })

  test('unknown emails and malformed ids', async () => {
    expect(
      await refusal(grantStaff(t.db, cli, { email: 'nobody@example.test', role: 'admin' })),
    ).toBe('staff_user_not_found')
    expect(await getStaffRole(t.db, 'not-a-uuid')).toBeNull()
  })
})

describe('config store', () => {
  test('a module starts at version 0 with the defaults', async () => {
    const list = await listConfigModules(t.db)
    expect(list.map((m) => m.id)).toEqual(Object.keys(CONFIG_MODULES).sort())
    expect(list.every((m) => m.version === 0 && m.status === 'ok')).toBe(true)
    const d = await getConfigModule(t.db, 'venue_closure')
    expect(d.effective).toEqual(CONFIG_MODULES.venue_closure.defaults)
    expect(d.history).toEqual([])
  })

  test('publish stores only the changed leaves; preview shows the diff; audit has before/after', async () => {
    const doc = { ...CONFIG_MODULES.venue_closure.defaults, windowDays: 45 }
    const preview = await previewConfig(t.db, 'venue_closure', doc)
    expect(preview).toMatchObject({
      baseVersion: 0,
      overrides: { windowDays: 45 },
      changes: [{ path: 'windowDays', before: 60, after: 45 }],
    })
    const v1 = await publishConfig(t.db, admin(), 'venue_closure', {
      document: doc,
      note: ' shorter window ',
      baseVersion: 0,
    })
    expect(v1).toMatchObject({
      version: 1,
      kind: 'publish',
      overrides: { windowDays: 45 },
      note: 'shorter window',
    })
    expect(v1.createdBy).toBe(`staff:${adminUserId}`)
    const audit = await listAuditLog(t.db, {
      targetType: 'config_module',
      targetId: 'venue_closure',
    })
    expect(audit.items[0]).toMatchObject({
      action: 'config_published',
      actorName: 'Portal Admin',
      before: { version: 0, overrides: {} },
      after: { version: 1, overrides: { windowDays: 45 } },
    })
  })

  test('a stale base version is a conflict; an unchanged document is refused', async () => {
    const doc = { ...CONFIG_MODULES.venue_closure.defaults, windowDays: 30 }
    expect(
      await refusal(
        publishConfig(t.db, admin(), 'venue_closure', { document: doc, baseVersion: 0 }),
      ),
    ).toBe('config_version_conflict')
    const same = { ...CONFIG_MODULES.venue_closure.defaults, windowDays: 45 }
    expect(
      await refusal(
        publishConfig(t.db, admin(), 'venue_closure', { document: same, baseVersion: 1 }),
      ),
    ).toBe('config_unchanged')
  })

  test('two publishes from the same base: exactly one wins', async () => {
    const a = { ...CONFIG_MODULES.venue_closure.defaults, windowDays: 50 }
    const b = { ...CONFIG_MODULES.venue_closure.defaults, windowDays: 55 }
    const results = await Promise.allSettled([
      publishConfig(t.db, admin(), 'venue_closure', { document: a, baseVersion: 1 }),
      publishConfig(t.db, admin(), 'venue_closure', { document: b, baseVersion: 1 }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect((lost.reason as OpsPortalError).problemCode).toBe('config_version_conflict')
    expect((await getConfigModule(t.db, 'venue_closure')).version).toBe(2)
  })

  test('invalid documents come back as field issues; only admins publish', async () => {
    const bad = { ...CONFIG_MODULES.venue_closure.defaults, windowDays: 0, extra: 1 }
    const err = (await publishConfig(t.db, admin(), 'venue_closure', {
      document: bad,
      baseVersion: 2,
    }).catch((e: unknown) => e)) as OpsPortalError
    expect(err.problemCode).toBe('config_invalid')
    expect(err.issues).toEqual([
      { path: '', code: 'unrecognized_keys', params: { keys: 'extra' } },
      { path: 'windowDays', code: 'too_small', params: { minimum: 1, inclusive: 1 } },
    ])
    expect(
      await refusal(
        publishConfig(t.db, operator, 'venue_closure', { document: bad, baseVersion: 2 }),
      ),
    ).toBe('forbidden')
    expect(await refusal(getConfigModule(t.db, 'nope'))).toBe('unknown_config_module')
  })

  test('rollback appends a version with the old overrides; to 0 restores the defaults', async () => {
    const before = await getConfigModule(t.db, 'venue_closure')
    const r = await rollbackConfig(t.db, admin(), 'venue_closure', {
      toVersion: 1,
      baseVersion: 2,
      note: 'back',
    })
    expect(r).toMatchObject({
      version: 3,
      kind: 'rollback',
      rollbackOf: 1,
      overrides: { windowDays: 45 },
    })
    const after = await getConfigModule(t.db, 'venue_closure')
    expect(after.effective).toEqual({ ...CONFIG_MODULES.venue_closure.defaults, windowDays: 45 })
    expect(
      after.history.map((h) => [
        h.version,
        h.kind,
        h.changes.map((c) => [c.path, c.before, c.after]),
      ]),
    ).toEqual([
      [
        3,
        'rollback',
        [
          [
            'windowDays',
            before.effective && (before.effective as { windowDays: number }).windowDays,
            45,
          ],
        ],
      ],
      [2, 'publish', [['windowDays', 45, (before.effective as { windowDays: number }).windowDays]]],
      [1, 'publish', [['windowDays', 60, 45]]],
    ])
    const r0 = await rollbackConfig(t.db, admin(), 'venue_closure', {
      toVersion: 0,
      baseVersion: 3,
    })
    expect(r0).toMatchObject({ version: 4, rollbackOf: 0, overrides: {} })
    expect((await getConfigModule(t.db, 'venue_closure')).effective).toEqual(
      CONFIG_MODULES.venue_closure.defaults,
    )
    expect(
      await refusal(
        rollbackConfig(t.db, admin(), 'venue_closure', { toVersion: 4, baseVersion: 4 }),
      ),
    ).toBe('config_version_not_found')
    expect(
      await refusal(
        rollbackConfig(t.db, admin(), 'venue_closure', { toVersion: 1, baseVersion: 3 }),
      ),
    ).toBe('config_version_conflict')
  })

  test('the reader picks up a new version after its TTL, without a restart', async () => {
    let clock = 0
    const reader = createConfigReader(t.db, { ttlMs: 1000, now: () => clock })
    expect((await reader.read('discovery')).version).toBe(0)
    const doc = structuredClone(CONFIG_MODULES.discovery.defaults)
    doc.minFactConfidence = 0.2
    await publishConfig(t.db, admin(), 'discovery', { document: doc, baseVersion: 0 })
    expect((await reader.get('discovery')).minFactConfidence).toBe(0.1)
    clock = 1000
    const read = await reader.read('discovery')
    expect(read).toMatchObject({ version: 1, source: 'store', problem: null })
    expect(read.value.minFactConfidence).toBe(0.2)
  })

  test('stored overrides that no longer pass the schema: defaults and config_invalid', async () => {
    await t.raw.execute(
      sql`insert into config_versions (id, module, version, overrides, kind, created_by) values (gen_random_uuid(), 'crawl_retention', 1, '{"snapshotDays": -5}', 'publish', 'cli:test')`,
    )
    const problems: string[] = []
    const reader = createConfigReader(t.db, { onProblem: (id, p) => problems.push(`${id}:${p}`) })
    expect(await reader.read('crawl_retention')).toMatchObject({
      version: 0,
      source: 'defaults',
      problem: 'config_invalid',
      value: CONFIG_MODULES.crawl_retention.defaults,
    })
    expect(problems).toEqual(['crawl_retention:config_invalid'])
    const detail = await getConfigModule(t.db, 'crawl_retention')
    expect(detail.status).toBe('invalid')
    expect(detail.issues[0]).toMatchObject({ path: 'snapshotDays', code: 'too_small' })
    // A publish over an invalid state is allowed (it is how the operator repairs it).
    const fixed = await publishConfig(t.db, admin(), 'crawl_retention', {
      document: CONFIG_MODULES.crawl_retention.defaults,
      baseVersion: 1,
    })
    expect(fixed.overrides).toEqual({})
  })

  test('entity resolution keeps its open-ended distance step through the store', async () => {
    const reader = createConfigReader(t.db)
    const m = await reader.get('entity_resolution')
    expect(m.distance.at(-1)!.maxM).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('run requests', () => {
  test('a request needs a known area and sources; it is audited', async () => {
    expect(
      await refusal(
        requestOpsRun(t.db, operator, { areaId: 'nowhere', sourceIds: ['web_page'], dryRun: true }),
      ),
    ).toBe('unknown_area')
    expect(
      await refusal(
        requestOpsRun(t.db, operator, {
          areaId: 'ha-noi',
          sourceIds: ['web_page', 'nope'],
          dryRun: true,
        }),
      ),
    ).toBe('unknown_source')
    expect(
      await refusal(
        requestOpsRun(t.db, viewer(), { areaId: 'ha-noi', sourceIds: ['web_page'], dryRun: true }),
      ),
    ).toBe('forbidden')
    const r = await requestOpsRun(t.db, operator, {
      areaId: 'ha-noi',
      sourceIds: ['web_page', 'toplist', 'web_page'],
      dryRun: true,
      maxPages: 20,
    })
    expect(r).toMatchObject({
      status: 'pending',
      sourceIds: ['web_page', 'toplist'],
      requestedBy: 'token:alice',
      maxPages: 20,
    })
    const trail = await listAuditLog(t.db, { targetType: 'crawl_run_request', targetId: r.id })
    expect(trail.items[0]).toMatchObject({ action: 'crawl_run_requested', actorName: null })
  })

  test('two workers claim disjoint requests; finish records each source; a lost claim is refused', async () => {
    const extra = await requestOpsRun(t.db, operator, {
      areaId: 'hcmc-district-7',
      sourceIds: ['toplist'],
      dryRun: false,
    })
    const [a, b] = await Promise.all([
      claimRunRequests(t.db, at(1), 1),
      claimRunRequests(t.db, at(1), 1),
    ])
    const ids = [...a, ...b].map((r) => r.id)
    expect(new Set(ids).size).toBe(ids.length)
    const all = [...a, ...b, ...(await claimRunRequests(t.db, at(1)))]
    expect(all.map((r) => r.id)).toContain(extra.id)
    const first = all.find((r) => r.sourceIds.length === 2)!
    const runId = await newRun('web_page')
    expect(
      await finishRunRequest(
        t.db,
        first,
        { web_page: { runId }, toplist: { error: 'source_not_configured' } },
        at(2),
      ),
    ).toBe(true)
    expect(await finishRunRequest(t.db, first, { web_page: { runId } }, at(3))).toBe(false)
    const listed = await listOpsRunRequests(t.db)
    expect(listed.items.find((r) => r.id === first.id)).toMatchObject({
      status: 'started',
      results: { web_page: { runId }, toplist: { error: 'source_not_configured' } },
    })
    const other = all.find((r) => r.id === extra.id)!
    expect(
      await finishRunRequest(t.db, other, { toplist: { error: 'unknown_source' } }, at(2)),
    ).toBe(true)
    expect((await listOpsRunRequests(t.db, { status: 'failed' })).items.map((r) => r.id)).toEqual([
      extra.id,
    ])
    expect((await getOpsRun(t.db, runId)).requestId).toBe(first.id)
  })

  test('a stale claim is taken over; cancel works only before any claim', async () => {
    const r = await requestOpsRun(t.db, operator, {
      areaId: 'ha-noi',
      sourceIds: ['web_page'],
      dryRun: true,
    })
    const c1 = await claimRunRequests(t.db, at(10))
    expect(c1.map((x) => x.id)).toEqual([r.id])
    expect(await claimRunRequests(t.db, at(15))).toEqual([])
    const c2 = await claimRunRequests(t.db, at(21))
    expect(c2.map((x) => x.id)).toEqual([r.id])
    expect(await finishRunRequest(t.db, c1[0]!, { web_page: { error: 'x' } }, at(22))).toBe(false)
    expect(await refusal(cancelOpsRunRequest(t.db, operator, r.id))).toBe('run_request_not_pending')
    const p = await requestOpsRun(t.db, operator, {
      areaId: 'ha-noi',
      sourceIds: ['web_page'],
      dryRun: true,
    })
    const cancelled = await cancelOpsRunRequest(t.db, operator, p.id)
    expect(cancelled.status).toBe('cancelled')
    expect((await claimRunRequests(t.db, at(30))).map((x) => x.id)).not.toContain(p.id)
    expect(await refusal(cancelOpsRunRequest(t.db, operator, p.id))).toBe('run_request_not_pending')
    expect(
      await refusal(cancelOpsRunRequest(t.db, operator, '0193c0de-0000-7000-8000-000000000000')),
    ).toBe('run_request_not_found')
  })
})

describe('runs', () => {
  test('lists newest first with filters and a cursor; cancel stops a running run once', async () => {
    const old = await newRun('toplist', { status: 'failed', startedAt: at(-60 * 24 * 3) })
    const running = await newRun('toplist', { status: 'running', startedAt: at(-5) })
    const page1 = await listOpsRuns(t.db, { sourceId: 'toplist', limit: 1 })
    expect(page1.items.map((r) => r.id)).toEqual([running])
    const page2 = await listOpsRuns(t.db, {
      sourceId: 'toplist',
      limit: 1,
      cursor: page1.nextCursor!,
    })
    expect(page2.items.map((r) => r.id)).toEqual([old])
    expect(page2.nextCursor).toBeNull()
    expect((await listOpsRuns(t.db, { status: 'failed' })).items.map((r) => r.id)).toContain(old)
    expect((await listOpsRuns(t.db, { cursor: 'garbage' })).items).toEqual([])

    const stopped = await cancelOpsRun(t.db, operator, running)
    expect(stopped).toMatchObject({ status: 'stopped', stopReason: 'cancelled' })
    expect(await refusal(cancelOpsRun(t.db, operator, running))).toBe('run_not_running')
    expect(await refusal(cancelOpsRun(t.db, viewer(), old))).toBe('forbidden')
    expect(await refusal(cancelOpsRun(t.db, operator, 'x'))).toBe('run_not_found')
    expect(await refusal(getOpsRun(t.db, '0193c0de-0000-7000-8000-000000000000'))).toBe(
      'run_not_found',
    )
  })
})

describe('sources', () => {
  test('effective values apply the politeness overrides; the switch is audited and idempotent', async () => {
    const politeness = {
      hostIntervalsMs: { 'toplist.vn': 5000 },
      sources: { toplist: { rateLimitMs: 9000 }, web_page: { recrawlDays: 3 } },
    }
    const list = await listOpsSources(t.db, politeness)
    expect(list.find((s) => s.id === 'toplist')).toMatchObject({
      rateLimitMs: 2000,
      effectiveRateLimitMs: 9000,
      effectiveRecrawlDays: 30,
      host: 'toplist.vn',
      hostIntervalMs: 5000,
    })
    expect(list.find((s) => s.id === 'web_page')).toMatchObject({
      effectiveRecrawlDays: 3,
      host: null,
    })
    expect(list.find((s) => s.id === 'osm_extract')).toMatchObject({
      licence: 'ODbL-1.0',
      attribution: 'OpenStreetMap contributors',
    })
    const off = await setOpsSourceEnabled(t.db, operator, 'toplist', false)
    expect(off.enabled).toBe(false)
    await setOpsSourceEnabled(t.db, operator, 'toplist', false)
    const trail = await listAuditLog(t.db, { targetType: 'crawl_source', targetId: 'toplist' })
    expect(trail.items).toHaveLength(1)
    expect(trail.items[0]).toMatchObject({
      action: 'crawl_source_disabled',
      before: { enabled: true },
      after: { enabled: false },
    })
    await setOpsSourceEnabled(t.db, operator, 'toplist', true)
    expect(await refusal(setOpsSourceEnabled(t.db, operator, 'nope', true))).toBe('unknown_source')
    expect(await refusal(setOpsSourceEnabled(t.db, viewer(), 'toplist', true))).toBe('forbidden')
  })
})

describe('frontier and cells', () => {
  test('re-queue and mark done; a live lease is refused; audited', async () => {
    const runId = await newRun('web_page')
    const [entry] = await offerFrontier(
      t.db,
      runId,
      [
        {
          url: 'https://a.example.vn/san',
          canonicalUrl: 'https://a.example.vn/san',
          host: 'a.example.vn',
          sourceId: 'web_page',
          originSourceId: 'toplist',
          areaId: 'ha-noi',
          priority: 60,
        },
      ],
      new Date(),
      { leaseMinutes: 60, perHost: 10 },
    )
    expect(entry?.status).toBe('claimed')
    expect(await refusal(updateOpsFrontierEntry(t.db, operator, entry!.id, 'requeue'))).toBe(
      'frontier_entry_leased',
    )
    const later = new Date(Date.now() + 2 * 3_600_000)
    const q = await updateOpsFrontierEntry(t.db, operator, entry!.id, 'requeue', later)
    expect(q).toMatchObject({
      status: 'queued',
      attempts: 0,
      leaseUntil: null,
      dueAt: later.toISOString(),
    })
    const d = await updateOpsFrontierEntry(t.db, operator, entry!.id, 'done', later)
    expect(d.status).toBe('done')
    expect(Date.parse(d.dueAt!) - later.getTime()).toBe(30 * 86_400_000)
    const list = await listOpsFrontier(t.db, { host: 'A.example.vn', status: 'done' })
    expect(list.items.map((e) => e.id)).toEqual([entry!.id])
    const trail = await listAuditLog(t.db, { targetType: 'crawl_frontier', targetId: entry!.id })
    expect(trail.items.map((a) => a.action)).toEqual(['frontier_marked_done', 'frontier_requeued'])
    expect(await refusal(updateOpsFrontierEntry(t.db, operator, 'nope', 'done'))).toBe(
      'frontier_entry_not_found',
    )

    const claimed = await claimCrawlCells(
      t.db,
      runId,
      'ha-noi',
      'web_page',
      ['area', 'l:ba-dinh'],
      new Date(),
      {
        leaseMinutes: 30,
        force: true,
      },
    )
    expect(claimed.claimed).toHaveLength(2)
    const ref = { areaId: 'ha-noi', sourceId: 'web_page', cellKey: 'l:ba-dinh' }
    expect(await refusal(updateOpsCell(t.db, operator, ref, 'requeue'))).toBe('cell_leased')
    const cell = await updateOpsCell(t.db, operator, ref, 'done', later)
    expect(cell).toMatchObject({ status: 'done', finishedAt: later.toISOString() })
    const re = await updateOpsCell(t.db, operator, ref, 'requeue', later)
    expect(re).toMatchObject({ status: 'pending', dueAt: later.toISOString(), attempts: 0 })
    const p1 = await listOpsCells(t.db, { areaId: 'ha-noi', limit: 1 })
    const p2 = await listOpsCells(t.db, { areaId: 'ha-noi', limit: 1, cursor: p1.nextCursor! })
    expect([...p1.items, ...p2.items].map((c) => c.cellKey)).toEqual(['area', 'l:ba-dinh'])
    expect(
      await refusal(updateOpsCell(t.db, operator, { ...ref, cellKey: 'l:none' }, 'done')),
    ).toBe('cell_not_found')
    expect(await refusal(updateOpsCell(t.db, viewer(), ref, 'done'))).toBe('forbidden')
  })
})

describe('snapshot viewer', () => {
  test('text with PII masked, from Postgres bytes; unknown keys and missing stores', async () => {
    const runId = await newRun('web_page')
    const html =
      '<html><body><h1>San bong A</h1><p>Lien he 0912 345 678, a@b.vn</p><script>x()</script></body></html>'
    const blob = await pgContentStore(t.db).put(new TextEncoder().encode(html))
    await saveCrawlSnapshots(t.db, [
      {
        key: `web_page/${blob.sha256}`,
        runId,
        source: 'web_page',
        sourceRef: 'https://a.example.vn/san',
        url: 'https://a.example.vn/san',
        kind: 'html',
        contentType: 'text/html; charset=utf-8',
        byteSize: blob.byteSize,
        sha256: blob.sha256,
        httpStatus: 200,
        fetchedAt: T0.toISOString(),
        publishedAt: null,
        related: [],
      },
    ])
    const detail = await getOpsRun(t.db, runId)
    expect(detail.snapshots.map((s) => s.key)).toEqual([`web_page/${blob.sha256}`])
    const view = await getOpsSnapshot(t.db, pgSnapshotBytes(t.db), `web_page/${blob.sha256}`)
    expect(view.content).toEqual({
      kind: 'text',
      text: 'San bong A\n\nLien he [phone], [email]',
      truncated: false,
      redacted: { email: 1, phone: 1, idNumber: 0, profile: 0, venuePhonesShown: 0 },
    })
    expect(await refusal(getOpsSnapshot(t.db, null, `web_page/${blob.sha256}`))).toBe(
      'snapshot_store_unavailable',
    )
    expect(await refusal(getOpsSnapshot(t.db, pgSnapshotBytes(t.db), 'nope'))).toBe(
      'snapshot_not_found',
    )
    expect(snapshotBytesFromEnv(t.db, {})).toBeNull()
    expect(snapshotBytesFromEnv(t.db, { CRAWL_BLOB_STORE: 's3' })).toBeNull()
    const fromEnv = snapshotBytesFromEnv(t.db, { CRAWL_BLOB_STORE: 'postgres' })
    expect((await getOpsSnapshot(t.db, fromEnv, `web_page/${blob.sha256}`)).content.kind).toBe(
      'text',
    )
    // Bytes collected by retention: the row says so.
    const gone = { get: async () => null }
    expect((await getOpsSnapshot(t.db, gone, `web_page/${blob.sha256}`)).content).toEqual({
      kind: 'gone',
    })
  })
})

describe('snapshot viewer: venue numbers', () => {
  test('a number a live venue lists publicly stays visible; every other number is masked', async () => {
    const venue = async (slug: string, phone: string, field = 'phone') => {
      const id = rowsOf<{ id: string }>(
        await t.raw.execute(
          sql`insert into venues (slug, display_name) values (${slug}, ${slug}) returning id`,
        ),
      )[0]!.id
      await t.raw.execute(sql`
        insert into venue_facts (venue_id, field, value, confidence, supporting_sources)
        values (${id}, ${field}::observation_field, ${JSON.stringify(phone)}::jsonb, 0.6, 1)`)
      return id
    }
    const listed = await venue('listed-pitch', '+84912345678')
    await venue('zalo-pitch', '+84933333333', 'zalo')
    // A merged venue's facts are not what the public sees.
    const merged = await venue('merged-pitch', '+84944444444')
    await t.raw.execute(sql`update venues set merged_into_id = ${listed} where id = ${merged}`)

    const runId = await newRun('web_page')
    const page =
      'Pitch: 0912.345.678 or +84 933 333 333. Owner mobile 0987 654 321. Old: 0944 444 444.'
    const blob = await pgContentStore(t.db).put(new TextEncoder().encode(page))
    const key = `web_page/${blob.sha256}`
    await saveCrawlSnapshots(t.db, [
      {
        key,
        runId,
        source: 'web_page',
        sourceRef: 'https://b.example.vn/list',
        url: 'https://b.example.vn/list',
        kind: 'html',
        contentType: 'text/plain; charset=utf-8',
        byteSize: blob.byteSize,
        sha256: blob.sha256,
        httpStatus: 200,
        fetchedAt: T0.toISOString(),
        publishedAt: null,
        related: [],
      },
    ])
    const view = await getOpsSnapshot(t.db, pgSnapshotBytes(t.db), key)
    expect(view.content).toEqual({
      kind: 'text',
      text: 'Pitch: 0912.345.678 or +84 933 333 333. Owner mobile [phone]. Old: [phone].',
      truncated: false,
      redacted: { email: 0, phone: 2, idNumber: 0, profile: 0, venuePhonesShown: 2 },
    })
    expect(await listedVenuePhones(t.db, [])).toEqual(new Set())
    // Names for the verification screens: public fields only; unknown and malformed ids drop.
    const labels = await opsVenueLabels(t.db, [
      listed,
      'nope',
      '00000000-0000-4000-8000-000000000000',
    ])
    expect([...labels.keys()]).toEqual([listed])
    expect(labels.get(listed)).toEqual({
      venueId: listed,
      slug: 'listed-pitch',
      displayName: 'listed-pitch',
      nameLabel: null,
      status: 'unverified',
    })
    expect((await opsVenueLabels(t.db, [])).size).toBe(0)
  })
})

describe('overview, env and areas', () => {
  test('counts, blocked sources and queue depth', async () => {
    const now = new Date()
    const blocked = await newRun('osm_extract', {
      status: 'failed',
      startedAt: new Date(now.getTime() - 3_600_000),
    })
    await t.raw.execute(
      sql`update crawl_runs set stop_reason = 'robots_disallowed', reasons = '{"robots_disallowed": 4}' where id = ${blocked}`,
    )
    const o = await getOpsOverview(t.db, now)
    expect(o.runs24h.failed).toBeGreaterThanOrEqual(1)
    expect(o.blocked).toContainEqual(
      expect.objectContaining({
        sourceId: 'osm_extract',
        kind: 'robots',
        code: 'robots_disallowed',
        count: 4,
      }),
    )
    expect(o.recentFailures.map((r) => r.id)).toContain(blocked)
    expect(o.queue.runRequestsPending).toBeGreaterThanOrEqual(0)
    expect(o.coverage).toMatchObject({ asOf: null, totals: { venues: 0 }, provinces: [] })
  })

  test('services report which secrets are set, never their values', async () => {
    await reportServiceEnv(
      t.db,
      'api',
      { DATABASE_URL: 'postgres://secret', CLERK_SECRET_KEY: '  ' },
      ['DATABASE_URL', 'CLERK_SECRET_KEY'],
    )
    await reportServiceEnv(t.db, 'api', { DATABASE_URL: '' }, ['DATABASE_URL'])
    const list = await listServiceEnv(t.db)
    expect(list.map((e) => [e.service, e.name, e.isSet])).toEqual([
      ['api', 'CLERK_SECRET_KEY', false],
      ['api', 'DATABASE_URL', false],
    ])
    const raw = await t.raw.execute(sql`select * from ops_service_env`)
    expect(JSON.stringify(raw)).not.toContain('secret')
  })

  test('areas sync is an upsert', async () => {
    await syncCrawlAreas(t.db, [
      { id: 'ha-noi', name: 'Ha Noi 2', nameEn: 'Hanoi', kind: 'city', provinceId: null },
    ])
    const areas = await listOpsAreas(t.db)
    expect(areas.map((a) => [a.id, a.name])).toEqual([
      ['ha-noi', 'Ha Noi 2'],
      ['hcmc-district-7', 'District 7'],
    ])
  })
})
