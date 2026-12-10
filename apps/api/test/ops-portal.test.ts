import { beforeAll, describe, expect, test } from 'vitest'
import {
  AuditList,
  ConfigModuleDetail,
  ConfigModuleList,
  ConfigPreview,
  ConfigVersionView,
  FlaggedClosureList,
  OpsAreaList,
  OpsCellList,
  OpsCellView,
  OpsFrontierEntry,
  OpsFrontierList,
  OpsMe,
  OpsOverview,
  OpsRunDetail,
  OpsRunList,
  OpsRunRequestList,
  OpsRunRequestView,
  OpsRunView,
  OpsSnapshotView,
  OpsSourceList,
  OpsSourceView,
  Problem,
  ServiceSecretList,
  buildOpenApiDocument,
  opsPortalRoutes,
} from '@scm/contract'
import {
  CONFIG_MODULES,
  grantStaff,
  pgContentStore,
  pgSnapshotBytes,
  reportServiceEnv,
  schema,
  type Database,
} from '@scm/core'
import {
  claimCrawlCells,
  createCrawlRun,
  offerFrontier,
  saveCrawlSnapshots,
  syncCrawlAreas,
  syncCrawlSources,
  type CrawlSourceDefinition,
} from '@scm/core/crawler'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'
import { internalAuthFromTokens, MIN_TOKEN_LENGTH } from '../src/internal-auth'
import { defaultOpsPortalLimiters, OPS_PORTAL_BUDGETS } from '../src/ops-portal'
import { fixedWindowLimiter } from '../src/rate-limit'

/*
 * The ops portal API (ADR 0044) end to end on PGlite: every route with each role (none,
 * non-staff, viewer, operator token, operator, admin, the ingest service token), validation,
 * problem codes, pagination and the per-caller rate limit.
 */

const NOW = new Date('2026-12-11T03:00:00Z')
const OPERATOR_TOKEN = 'o'.repeat(MIN_TOKEN_LENGTH)
const SERVICE_TOKEN = 's'.repeat(MIN_TOKEN_LENGTH)
const internalAuth = internalAuthFromTokens([
  { token: OPERATOR_TOKEN, principal: { kind: 'operator', id: 'alice' } },
  { token: SERVICE_TOKEN, principal: { kind: 'service', id: 'ingest' } },
])
const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}

let db: Database
let app: ReturnType<typeof createApp>
const users: Record<'viewer' | 'operator' | 'admin' | 'outsider', string> = {
  viewer: '',
  operator: '',
  admin: '',
  outsider: '',
}
type Who = keyof typeof users | 'token' | 'service' | 'none'
let runId = ''
let entryId = ''
let snapshotKey = ''

const big = () => fixedWindowLimiter({ limit: 10_000, windowMs: 60_000 })

function headers(who: Who): Record<string, string> {
  if (who === 'none') return {}
  if (who === 'token') return { authorization: `Bearer ${OPERATOR_TOKEN}` }
  if (who === 'service') return { authorization: `Bearer ${SERVICE_TOKEN}` }
  return { authorization: `Bearer user:${users[who]}` }
}

async function call(who: Who, method: string, path: string, body?: unknown, target = app) {
  return target.request(path, {
    method,
    headers: {
      ...headers(who),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toContain('application/problem+json')
  const p = Problem.parse(await res.json())
  expect(p.code).toBe(code)
  return p
}

async function ok<T>(
  res: Response,
  schema: { parse: (v: unknown) => T },
  status = 200,
): Promise<T> {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  expect(res.headers.get('cache-control')).toBe('no-store')
  return schema.parse(JSON.parse(text))
}

function source(id: string, over: Partial<CrawlSourceDefinition> = {}): CrawlSourceDefinition {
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

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  const rows = await db
    .insert(schema.users)
    .values(
      (['viewer', 'operator', 'admin', 'outsider'] as const).map((k) => ({
        name: `Ops ${k}`,
        email: `ops.${k}@example.test`,
      })),
    )
    .returning({ id: schema.users.id, email: schema.users.email })
  for (const r of rows) users[r.email.split('.')[1]!.split('@')[0] as keyof typeof users] = r.id
  const cli = { kind: 'cli' as const, name: 'test', role: 'admin' as const }
  for (const role of ['viewer', 'operator', 'admin'] as const) {
    await grantStaff(db, cli, { email: `ops.${role}@example.test`, role })
  }
  await syncCrawlSources(db, [
    source('web_page'),
    source('toplist', {
      adapter: 'directory',
      baseUrl: 'https://toplist.vn',
      candidateSource: 'directory_site',
    }),
  ])
  await syncCrawlAreas(db, [
    { id: 'ha-noi', name: 'Ha Noi', nameEn: 'Hanoi', kind: 'city', provinceId: null },
  ])
  const run = await createCrawlRun(db, {
    areaId: 'ha-noi',
    source: 'web_page',
    sourceId: 'web_page',
    trigger: 'cli',
    dryRun: true,
    maxPages: 10,
    maxLlmTokens: 0,
    deadlineAt: new Date(Date.now() + 3_600_000),
  })
  runId = run.id
  const [entry] = await offerFrontier(
    db,
    runId,
    [
      {
        url: 'https://a.example.vn/x',
        canonicalUrl: 'https://a.example.vn/x',
        host: 'a.example.vn',
        sourceId: 'web_page',
        originSourceId: 'toplist',
        areaId: 'ha-noi',
        priority: 50,
      },
    ],
    new Date('2026-12-01T00:00:00Z'),
    { leaseMinutes: 1, perHost: 5 },
  )
  entryId = entry!.id
  await claimCrawlCells(
    db,
    runId,
    'ha-noi',
    'web_page',
    ['area'],
    new Date('2026-12-01T00:00:00Z'),
    {
      leaseMinutes: 1,
      force: true,
    },
  )
  const blob = await pgContentStore(db).put(new TextEncoder().encode('<p>Goi 0912345678</p>'))
  snapshotKey = `web_page/${blob.sha256}`
  await saveCrawlSnapshots(db, [
    {
      key: snapshotKey,
      runId,
      source: 'web_page',
      sourceRef: 'https://a.example.vn/x',
      url: 'https://a.example.vn/x',
      kind: 'html',
      contentType: 'text/html',
      byteSize: blob.byteSize,
      sha256: blob.sha256,
      httpStatus: 200,
      fetchedAt: NOW.toISOString(),
      publishedAt: null,
      related: [],
    },
  ])
  await reportServiceEnv(db, 'api', { DATABASE_URL: 'postgres://x' }, [
    'DATABASE_URL',
    'CLERK_SECRET_KEY',
  ])
  app = createApp({
    db,
    auth,
    internalAuth,
    now: () => NOW,
    opsPortalLimiters: { read: big(), write: big() },
    snapshotBytes: pgSnapshotBytes(db),
  })
}, 180_000)

const R = opsPortalRoutes
const path = (template: string, params: Record<string, string> = {}) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => encodeURIComponent(params[k] ?? ''))

describe('authentication and roles', () => {
  const every = Object.values(R).map(
    (r) => [r.operationId, r.method.toUpperCase(), r.path, r.staffRole] as const,
  )

  const ANY = {
    sourceId: 'web_page',
    runId: '0193c0de-0000-7000-8000-000000000000',
    requestId: '0193c0de-0000-7000-8000-000000000000',
    entryId: '0193c0de-0000-7000-8000-000000000000',
    moduleId: 'discovery',
  }

  test.each(every)(
    '%s: 401 without credentials, 403 for non-staff and the service token',
    async (_id, method, p) => {
      const url = path(p, ANY)
      await problem(await call('none', method, url), 401, 'unauthenticated')
      await problem(await call('outsider', method, url), 403, 'forbidden')
      await problem(await call('service', method, url), 403, 'forbidden')
    },
  )

  test.each(every.filter(([, , , role]) => role !== 'viewer'))(
    '%s: a viewer may not write',
    async (_id, method, p) => {
      await problem(await call('viewer', method, path(p, ANY), {}), 403, 'forbidden')
    },
  )

  test.each(every.filter(([, , , role]) => role === 'admin'))(
    '%s: config writes need admin, not an operator or token',
    async (_id, method, p) => {
      for (const who of ['operator', 'token'] as const) {
        await problem(await call(who, method, path(p, ANY), {}), 403, 'forbidden')
      }
    },
  )

  test('me: staff role or the operator token', async () => {
    expect(await ok(await call('admin', 'GET', R.opsMe.path), OpsMe)).toEqual({
      kind: 'staff',
      id: users.admin,
      role: 'admin',
    })
    expect(await ok(await call('token', 'GET', R.opsMe.path), OpsMe)).toEqual({
      kind: 'token',
      id: 'alice',
      role: 'operator',
    })
  })

  test('the OpenAPI document lists both schemes and the role', () => {
    const doc = buildOpenApiDocument({ title: 't', version: '1' })
    const op = doc.paths['/internal/ops/config/{moduleId}/versions']!.post as Record<
      string,
      unknown
    >
    expect(op.security).toEqual([{ bearerAuth: [] }, { internalToken: [] }])
    expect(op['x-required-role']).toBe('staff:admin')
  })
})

describe('reads', () => {
  test('overview, sources, areas, secrets', async () => {
    const o = await ok(await call('viewer', 'GET', R.opsOverview.path), OpsOverview)
    expect(o.runs24h.running).toBe(1)
    const s = await ok(await call('viewer', 'GET', R.opsListSources.path), OpsSourceList)
    expect(s.items.map((x) => x.id)).toEqual(['toplist', 'web_page'])
    const a = await ok(await call('viewer', 'GET', R.opsListAreas.path), OpsAreaList)
    expect(a.items).toEqual([
      { id: 'ha-noi', name: 'Ha Noi', nameEn: 'Hanoi', kind: 'city', provinceId: null },
    ])
    const sec = await ok(await call('viewer', 'GET', R.opsListSecrets.path), ServiceSecretList)
    expect(sec.items.map((x) => [x.name, x.isSet])).toEqual([
      ['CLERK_SECRET_KEY', false],
      ['DATABASE_URL', true],
    ])
    expect(JSON.stringify(sec)).not.toContain('postgres://')
  })

  test('runs: list, filters, detail, validation, not found', async () => {
    const list = await ok(
      await call('viewer', 'GET', `${R.opsListRuns.path}?source=web_page&limit=1`),
      OpsRunList,
    )
    expect(list.items.map((r) => r.id)).toEqual([runId])
    const d = await ok(await call('viewer', 'GET', path(R.opsGetRun.path, { runId })), OpsRunDetail)
    expect(d.snapshots.map((x) => x.key)).toEqual([snapshotKey])
    await problem(
      await call('viewer', 'GET', `${R.opsListRuns.path}?limit=0`),
      400,
      'validation_failed',
    )
    await problem(
      await call('viewer', 'GET', `${R.opsListRuns.path}?status=weird`),
      400,
      'validation_failed',
    )
    await problem(
      await call('viewer', 'GET', path(R.opsGetRun.path, { runId: 'nope' })),
      400,
      'validation_failed',
    )
    await problem(
      await call(
        'viewer',
        'GET',
        path(R.opsGetRun.path, { runId: '0193c0de-0000-7000-8000-000000000000' }),
      ),
      404,
      'run_not_found',
    )
  })

  test('snapshot viewer: masked text; unknown key; no store', async () => {
    const v = await ok(
      await call(
        'viewer',
        'GET',
        `${R.opsGetSnapshot.path}?key=${encodeURIComponent(snapshotKey)}`,
      ),
      OpsSnapshotView,
    )
    expect(v.content).toMatchObject({ kind: 'text', text: 'Goi [phone]' })
    await problem(
      await call('viewer', 'GET', `${R.opsGetSnapshot.path}?key=nope`),
      404,
      'snapshot_not_found',
    )
    await problem(await call('viewer', 'GET', R.opsGetSnapshot.path), 400, 'validation_failed')
    const noStore = createApp({
      db,
      auth,
      internalAuth,
      now: () => NOW,
      opsPortalLimiters: { read: big(), write: big() },
    })
    await problem(
      await call(
        'viewer',
        'GET',
        `${R.opsGetSnapshot.path}?key=${encodeURIComponent(snapshotKey)}`,
        undefined,
        noStore,
      ),
      503,
      'snapshot_store_unavailable',
    )
  })

  test('frontier, cells, closures, audit, config', async () => {
    const f = await ok(
      await call('viewer', 'GET', `${R.opsListFrontier.path}?host=a.example.vn`),
      OpsFrontierList,
    )
    expect(f.items.map((e) => e.id)).toEqual([entryId])
    const c = await ok(
      await call('viewer', 'GET', `${R.opsListCells.path}?area=ha-noi`),
      OpsCellList,
    )
    expect(c.items.map((x) => x.cellKey)).toEqual(['area'])
    const cl = await ok(
      await call('viewer', 'GET', R.opsListFlaggedClosures.path),
      FlaggedClosureList,
    )
    expect(cl).toEqual({ items: [], nextCursor: null })
    const au = await ok(
      await call('viewer', 'GET', `${R.opsListAudit.path}?targetType=staff_member`),
      AuditList,
    )
    expect(au.items).toHaveLength(3)
    await problem(
      await call('viewer', 'GET', `${R.opsListAudit.path}?cursor=x`),
      400,
      'validation_failed',
    )
    const m = await ok(await call('viewer', 'GET', R.opsListConfig.path), ConfigModuleList)
    expect(m.items.map((x) => x.id)).toContain('discovery')
    const d = await ok(
      await call('viewer', 'GET', path(R.opsGetConfig.path, { moduleId: 'discovery' })),
      ConfigModuleDetail,
    )
    expect(d.effective).toEqual(CONFIG_MODULES.discovery.defaults)
    await problem(
      await call('viewer', 'GET', path(R.opsGetConfig.path, { moduleId: 'nope_x' })),
      404,
      'unknown_config_module',
    )
  })
})

describe('writes', () => {
  test('source switch', async () => {
    const p = path(R.opsSetSourceEnabled.path, { sourceId: 'toplist' })
    const off = await ok(await call('token', 'POST', p, { enabled: false }), OpsSourceView)
    expect(off.enabled).toBe(false)
    await ok(await call('operator', 'POST', p, { enabled: true }), OpsSourceView)
    await problem(await call('operator', 'POST', p, { enabled: 'yes' }), 400, 'validation_failed')
    await problem(await call('operator', 'POST', p, 'not json'), 400, 'validation_failed')
    await problem(
      await call('operator', 'POST', path(R.opsSetSourceEnabled.path, { sourceId: 'nope' }), {
        enabled: true,
      }),
      404,
      'unknown_source',
    )
  })

  test('run requests: create, list, cancel; unknown area and source', async () => {
    const created = await ok(
      await call('operator', 'POST', R.opsRequestRun.path, {
        areaId: 'ha-noi',
        sourceIds: ['web_page'],
        dryRun: true,
      }),
      OpsRunRequestView,
      201,
    )
    expect(created).toMatchObject({
      status: 'pending',
      requestedBy: `staff:${users.operator}`,
      force: false,
      maxPages: null,
    })
    const list = await ok(
      await call('viewer', 'GET', `${R.opsListRunRequests.path}?status=pending`),
      OpsRunRequestList,
    )
    expect(list.items.map((r) => r.id)).toEqual([created.id])
    const cancelled = await ok(
      await call('token', 'POST', path(R.opsCancelRunRequest.path, { requestId: created.id })),
      OpsRunRequestView,
    )
    expect(cancelled.status).toBe('cancelled')
    await problem(
      await call('token', 'POST', path(R.opsCancelRunRequest.path, { requestId: created.id })),
      409,
      'run_request_not_pending',
    )
    await problem(
      await call(
        'token',
        'POST',
        path(R.opsCancelRunRequest.path, { requestId: '0193c0de-0000-7000-8000-000000000000' }),
      ),
      404,
      'run_request_not_found',
    )
    await problem(
      await call('operator', 'POST', R.opsRequestRun.path, {
        areaId: 'nowhere',
        sourceIds: ['web_page'],
        dryRun: true,
      }),
      400,
      'unknown_area',
    )
    await problem(
      await call('operator', 'POST', R.opsRequestRun.path, {
        areaId: 'ha-noi',
        sourceIds: ['nope'],
        dryRun: true,
      }),
      404,
      'unknown_source',
    )
    await problem(
      await call('operator', 'POST', R.opsRequestRun.path, {
        areaId: 'ha-noi',
        sourceIds: [],
        dryRun: true,
      }),
      400,
      'validation_failed',
    )
    await problem(
      await call('operator', 'POST', R.opsRequestRun.path, {
        areaId: 'ha-noi',
        sourceIds: ['web_page'],
        dryRun: true,
        extra: 1,
      }),
      400,
      'validation_failed',
    )
  })

  test('frontier and cells', async () => {
    const e = await ok(
      await call('operator', 'POST', path(R.opsUpdateFrontier.path, { entryId }), {
        action: 'requeue',
      }),
      OpsFrontierEntry,
    )
    expect(e.status).toBe('queued')
    await problem(
      await call('operator', 'POST', path(R.opsUpdateFrontier.path, { entryId }), {
        action: 'explode',
      }),
      400,
      'validation_failed',
    )
    await problem(
      await call(
        'operator',
        'POST',
        path(R.opsUpdateFrontier.path, { entryId: '0193c0de-0000-7000-8000-000000000000' }),
        {
          action: 'done',
        },
      ),
      404,
      'frontier_entry_not_found',
    )
    const cell = await ok(
      await call('token', 'POST', R.opsUpdateCell.path, {
        areaId: 'ha-noi',
        sourceId: 'web_page',
        cellKey: 'area',
        action: 'done',
      }),
      OpsCellView,
    )
    expect(cell.status).toBe('done')
    await problem(
      await call('token', 'POST', R.opsUpdateCell.path, {
        areaId: 'ha-noi',
        sourceId: 'web_page',
        cellKey: 'l:none',
        action: 'done',
      }),
      404,
      'cell_not_found',
    )
    await problem(
      await call('token', 'POST', R.opsUpdateCell.path, {
        areaId: 'ha-noi',
        sourceId: 'web_page',
        cellKey: '../x',
        action: 'done',
      }),
      400,
      'validation_failed',
    )
  })

  test('run cancel', async () => {
    const v = await ok(
      await call('operator', 'POST', path(R.opsCancelRun.path, { runId })),
      OpsRunView,
    )
    expect(v).toMatchObject({ status: 'stopped', stopReason: 'cancelled' })
    await problem(
      await call('operator', 'POST', path(R.opsCancelRun.path, { runId })),
      409,
      'run_not_running',
    )
    await problem(
      await call(
        'operator',
        'POST',
        path(R.opsCancelRun.path, { runId: '0193c0de-0000-7000-8000-000000000000' }),
      ),
      404,
      'run_not_found',
    )
  })

  test('config: preview, publish, conflict, invalid with field errors, unchanged, rollback', async () => {
    const id = 'venue_closure'
    const doc = { ...CONFIG_MODULES.venue_closure.defaults, windowDays: 40 }
    const pv = await ok(
      await call('admin', 'POST', path(R.opsPreviewConfig.path, { moduleId: id }), {
        document: doc,
      }),
      ConfigPreview,
    )
    expect(pv.changes).toEqual([{ path: 'windowDays', before: 60, after: 40 }])
    const v1 = await ok(
      await call('admin', 'POST', path(R.opsPublishConfig.path, { moduleId: id }), {
        document: doc,
        baseVersion: 0,
        note: 'x',
      }),
      ConfigVersionView,
      201,
    )
    expect(v1).toMatchObject({ version: 1, createdBy: `staff:${users.admin}` })
    await problem(
      await call('admin', 'POST', path(R.opsPublishConfig.path, { moduleId: id }), {
        document: doc,
        baseVersion: 0,
      }),
      409,
      'config_version_conflict',
    )
    await problem(
      await call('admin', 'POST', path(R.opsPublishConfig.path, { moduleId: id }), {
        document: doc,
        baseVersion: 1,
      }),
      400,
      'config_unchanged',
    )
    const bad = await problem(
      await call('admin', 'POST', path(R.opsPreviewConfig.path, { moduleId: id }), {
        document: { ...doc, windowDays: 'soon' },
      }),
      400,
      'config_invalid',
    )
    expect(bad.errors).toEqual([
      expect.objectContaining({
        path: 'windowDays',
        code: 'invalid_type',
        message: 'invalid_type',
      }),
    ])
    await problem(
      await call('admin', 'POST', path(R.opsPublishConfig.path, { moduleId: id }), {
        document: doc,
      }),
      400,
      'validation_failed',
    )
    const rb = await ok(
      await call('admin', 'POST', path(R.opsRollbackConfig.path, { moduleId: id }), {
        toVersion: 0,
        baseVersion: 1,
      }),
      ConfigVersionView,
      201,
    )
    expect(rb).toMatchObject({ version: 2, kind: 'rollback', rollbackOf: 0, overrides: {} })
    await problem(
      await call('admin', 'POST', path(R.opsRollbackConfig.path, { moduleId: id }), {
        toVersion: 5,
        baseVersion: 2,
      }),
      404,
      'config_version_not_found',
    )
    await problem(
      await call('admin', 'POST', path(R.opsPublishConfig.path, { moduleId: 'nope_x' }), {
        document: {},
        baseVersion: 0,
      }),
      404,
      'unknown_config_module',
    )
    const audit = await ok(
      await call('viewer', 'GET', `${R.opsListAudit.path}?targetType=config_module&targetId=${id}`),
      AuditList,
    )
    expect(audit.items.map((a) => [a.action, a.actorName])).toEqual([
      ['config_rolled_back', 'Ops admin'],
      ['config_published', 'Ops admin'],
    ])
  })
})

describe('rate limits and configuration', () => {
  test('reads and writes have separate budgets per caller; 429 rate_limited', async () => {
    const limited = createApp({
      db,
      auth,
      internalAuth,
      now: () => NOW,
      opsPortalLimiters: {
        read: fixedWindowLimiter({ limit: 2, windowMs: 60_000 }),
        write: fixedWindowLimiter({ limit: 1, windowMs: 60_000 }),
      },
    })
    for (let i = 0; i < 2; i++)
      expect((await call('viewer', 'GET', R.opsMe.path, undefined, limited)).status).toBe(200)
    const res = await call('viewer', 'GET', R.opsMe.path, undefined, limited)
    await problem(res, 429, 'rate_limited')
    expect(res.headers.get('retry-after')).toBeTruthy()
    // Another caller has its own budget.
    expect((await call('admin', 'GET', R.opsMe.path, undefined, limited)).status).toBe(200)
    const p = path(R.opsSetSourceEnabled.path, { sourceId: 'web_page' })
    expect((await call('operator', 'POST', p, { enabled: true }, limited)).status).toBe(200)
    await problem(
      await call('operator', 'POST', p, { enabled: true }, limited),
      429,
      'rate_limited',
    )
  })

  test('without a database: 500', async () => {
    const none = createApp({ db: null, auth, internalAuth, now: () => NOW })
    await problem(await call('token', 'GET', R.opsOverview.path, undefined, none), 500, 'internal')
  })
})

describe('default limiters', () => {
  test('600 reads and 60 writes per minute, shared through Postgres or in process', async () => {
    const now = Date.UTC(2026, 11, 11, 3)
    for (const limiters of [defaultOpsPortalLimiters(db), defaultOpsPortalLimiters(null)]) {
      const key = `token:limits-${Math.random()}`
      let last = await limiters.write.take(key, now)
      for (let i = 1; i < OPS_PORTAL_BUDGETS.writesPerMinute; i++)
        last = await limiters.write.take(key, now)
      expect(last).toMatchObject({ allowed: true, limit: 60, remaining: 0 })
      expect((await limiters.write.take(key, now)).allowed).toBe(false)
      // Reads have their own, larger budget.
      expect(await limiters.read.take(key, now)).toMatchObject({ allowed: true, limit: 600 })
    }
  })
})
