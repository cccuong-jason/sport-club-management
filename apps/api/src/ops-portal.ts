import type { Context, Hono } from 'hono'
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
  ServiceSecretList,
  opsPortalRoutes as r,
} from '@scm/contract'
import {
  cancelOpsRun,
  cancelOpsRunRequest,
  createConfigReader,
  getConfigModule,
  getOpsOverview,
  getOpsRun,
  getOpsSnapshot,
  getStaffRole,
  hasRole,
  listAuditLog,
  listConfigModules,
  listFlaggedClosures,
  listOpsAreas,
  listOpsCells,
  listOpsFrontier,
  listOpsRunRequests,
  listOpsRuns,
  listOpsSources,
  listServiceEnv,
  previewConfig,
  publishConfig,
  requestOpsRun,
  rollbackConfig,
  setOpsSourceEnabled,
  updateOpsCell,
  updateOpsFrontierEntry,
  type ConfigReader,
  type Database,
  type OpsActor,
  type SnapshotBytes,
  type StaffRole,
} from '@scm/core'
import type { Authenticator } from './auth'
import type { InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { enforce, fixedWindowLimiter, sharedLimiter, type RateLimiter } from './rate-limit'
import { reply } from './respond'

/*
 * The ops portal API (ADR 0044). A caller is either an operator token (INTERNAL_OPERATOR_TOKENS,
 * role `operator`) or a Clerk session whose user has a staff_members row (its role). Reads need
 * `viewer`, writes `operator`, config writes `admin`; core checks the role again. Every write is
 * audited in core. Budgets per caller: 600 reads and 60 writes a minute.
 */

export type OpsPortalLimiters = { read: RateLimiter; write: RateLimiter }

export type OpsPortalDeps = {
  db: Database | null
  auth: Authenticator
  internalAuth?: InternalAuth
  now: () => Date
  limiters?: OpsPortalLimiters
  /** Where the snapshot viewer reads bytes; null answers 503 `snapshot_store_unavailable`. */
  snapshotBytes?: SnapshotBytes | null
  config?: ConfigReader
}

export const OPS_PORTAL_BUDGETS = { readsPerMinute: 600, writesPerMinute: 60 } as const

export function defaultOpsPortalLimiters(db: Database | null): OpsPortalLimiters {
  const windowMs = 60_000
  const read = OPS_PORTAL_BUDGETS.readsPerMinute
  const write = OPS_PORTAL_BUDGETS.writesPerMinute
  return db
    ? {
        read: sharedLimiter(db, { scope: 'ops_portal_read', limit: read, windowMs }),
        write: sharedLimiter(db, { scope: 'ops_portal_write', limit: write, windowMs }),
      }
    : {
        read: fixedWindowLimiter({ limit: read, windowMs }),
        write: fixedWindowLimiter({ limit: write, windowMs }),
      }
}

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

const actorKey = (a: OpsActor) =>
  a.kind === 'staff' ? `staff:${a.userId}` : a.kind === 'token' ? `token:${a.id}` : `cli:${a.name}`

export function mountOpsPortalRoutes(app: Hono, deps: OpsPortalDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const internal: InternalAuth = deps.internalAuth ?? (() => null)
  const limiters = deps.limiters ?? defaultOpsPortalLimiters(deps.db)
  const config = deps.config ?? createConfigReader(deps.db)

  /** The caller, at least `min`; 401 without credentials, 403 below the role. */
  async function caller(c: Context, min: StaffRole, kind: 'read' | 'write'): Promise<OpsActor> {
    const header = c.req.header('authorization')
    const token = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '')?.[1]
    let actor: OpsActor | null = null
    const principal = token ? internal(token) : null
    if (principal) {
      // The ingest service token is not an operator.
      if (principal.kind !== 'operator')
        throw new HttpProblem('forbidden', 'Operator or staff required')
      actor = { kind: 'token', id: principal.id, role: 'operator' }
    } else {
      const user = await deps.auth.authenticate(header)
      if (!user)
        throw new HttpProblem('unauthenticated', 'A staff session or operator token is required')
      const role = await getStaffRole(db(), user.userId)
      if (!role) throw new HttpProblem('forbidden', 'Staff only')
      actor = { kind: 'staff', userId: user.userId, role }
    }
    if (!hasRole(actor.role, min))
      throw new HttpProblem('forbidden', `This endpoint requires ${min}`)
    const limiter = kind === 'read' ? limiters.read : limiters.write
    enforce(c, await limiter.take(actorKey(actor), deps.now().getTime()))
    c.header('cache-control', 'no-store')
    return actor
  }
  const viewer = (c: Context) => caller(c, 'viewer', 'read')
  const operator = (c: Context) => caller(c, 'operator', 'write')
  const admin = (c: Context) => caller(c, 'admin', 'write')
  const body = async (c: Context): Promise<unknown> => {
    try {
      return await c.req.json()
    } catch {
      throw new HttpProblem('validation_failed', 'Body must be JSON')
    }
  }
  const politeness = () => config.get('crawl_politeness')

  app.get(r.opsMe.path, async (c) => {
    const a = await viewer(c)
    return reply(c, OpsMe, {
      kind: a.kind === 'staff' ? 'staff' : 'token',
      id: a.kind === 'staff' ? a.userId : a.kind === 'token' ? a.id : a.name,
      role: a.role,
    })
  })

  app.get(r.opsOverview.path, async (c) => {
    await viewer(c)
    return reply(c, OpsOverview, await getOpsOverview(db(), deps.now()))
  })

  app.get(r.opsListSources.path, async (c) => {
    await viewer(c)
    return reply(c, OpsSourceList, { items: await listOpsSources(db(), await politeness()) })
  })

  app.post(honoPath(r.opsSetSourceEnabled.path), async (c) => {
    const a = await operator(c)
    const p = r.opsSetSourceEnabled.params.parse(c.req.param())
    const b = r.opsSetSourceEnabled.body.parse(await body(c))
    const source = await setOpsSourceEnabled(db(), a, p.sourceId, b.enabled, await politeness())
    return reply(c, OpsSourceView, source)
  })

  app.get(r.opsListAreas.path, async (c) => {
    await viewer(c)
    return reply(c, OpsAreaList, { items: await listOpsAreas(db()) })
  })

  app.get(r.opsListRuns.path, async (c) => {
    await viewer(c)
    const q = r.opsListRuns.query.parse(c.req.query())
    const page = await listOpsRuns(db(), {
      cursor: q.cursor,
      limit: q.limit,
      areaId: q.area,
      sourceId: q.source,
      status: q.status,
    })
    return reply(c, OpsRunList, page)
  })

  app.get(honoPath(r.opsGetRun.path), async (c) => {
    await viewer(c)
    const p = r.opsGetRun.params.parse(c.req.param())
    const q = r.opsGetRun.query.parse(c.req.query())
    return reply(c, OpsRunDetail, await getOpsRun(db(), p.runId, q))
  })

  app.post(honoPath(r.opsCancelRun.path), async (c) => {
    const a = await operator(c)
    const p = r.opsCancelRun.params.parse(c.req.param())
    return reply(c, OpsRunView, await cancelOpsRun(db(), a, p.runId))
  })

  app.get(r.opsListRunRequests.path, async (c) => {
    await viewer(c)
    const q = r.opsListRunRequests.query.parse(c.req.query())
    return reply(c, OpsRunRequestList, await listOpsRunRequests(db(), q))
  })

  app.post(r.opsRequestRun.path, async (c) => {
    const a = await operator(c)
    const b = r.opsRequestRun.body.parse(await body(c))
    return reply(c, OpsRunRequestView, await requestOpsRun(db(), a, b), 201)
  })

  app.post(honoPath(r.opsCancelRunRequest.path), async (c) => {
    const a = await operator(c)
    const p = r.opsCancelRunRequest.params.parse(c.req.param())
    return reply(c, OpsRunRequestView, await cancelOpsRunRequest(db(), a, p.requestId))
  })

  app.get(r.opsGetSnapshot.path, async (c) => {
    await viewer(c)
    const q = r.opsGetSnapshot.query.parse(c.req.query())
    return reply(c, OpsSnapshotView, await getOpsSnapshot(db(), deps.snapshotBytes ?? null, q.key))
  })

  app.get(r.opsListFrontier.path, async (c) => {
    await viewer(c)
    const q = r.opsListFrontier.query.parse(c.req.query())
    const page = await listOpsFrontier(db(), {
      cursor: q.cursor,
      limit: q.limit,
      sourceId: q.source,
      status: q.status,
      host: q.host,
      areaId: q.area,
    })
    return reply(c, OpsFrontierList, page)
  })

  app.post(honoPath(r.opsUpdateFrontier.path), async (c) => {
    const a = await operator(c)
    const p = r.opsUpdateFrontier.params.parse(c.req.param())
    const b = r.opsUpdateFrontier.body.parse(await body(c))
    return reply(
      c,
      OpsFrontierEntry,
      await updateOpsFrontierEntry(db(), a, p.entryId, b.action, deps.now()),
    )
  })

  app.get(r.opsListCells.path, async (c) => {
    await viewer(c)
    const q = r.opsListCells.query.parse(c.req.query())
    const page = await listOpsCells(db(), {
      cursor: q.cursor,
      limit: q.limit,
      areaId: q.area,
      sourceId: q.source,
      status: q.status,
    })
    return reply(c, OpsCellList, page)
  })

  app.post(r.opsUpdateCell.path, async (c) => {
    const a = await operator(c)
    const { action, ...ref } = r.opsUpdateCell.body.parse(await body(c))
    return reply(c, OpsCellView, await updateOpsCell(db(), a, ref, action, deps.now()))
  })

  app.get(r.opsListFlaggedClosures.path, async (c) => {
    await viewer(c)
    const q = r.opsListFlaggedClosures.query.parse(c.req.query())
    // A read: the venue role is only how the closure tables are reached.
    const page = await listFlaggedClosures(db(), { kind: 'operator', id: 'ops-portal' }, q)
    return reply(c, FlaggedClosureList, page)
  })

  app.get(r.opsListConfig.path, async (c) => {
    await viewer(c)
    return reply(c, ConfigModuleList, { items: await listConfigModules(db()) })
  })

  app.get(honoPath(r.opsGetConfig.path), async (c) => {
    await viewer(c)
    const p = r.opsGetConfig.params.parse(c.req.param())
    return reply(c, ConfigModuleDetail, await getConfigModule(db(), p.moduleId))
  })

  app.post(honoPath(r.opsPreviewConfig.path), async (c) => {
    await admin(c)
    const p = r.opsPreviewConfig.params.parse(c.req.param())
    const b = r.opsPreviewConfig.body.parse(await body(c))
    return reply(c, ConfigPreview, await previewConfig(db(), p.moduleId, b.document))
  })

  app.post(honoPath(r.opsPublishConfig.path), async (c) => {
    const a = await admin(c)
    const p = r.opsPublishConfig.params.parse(c.req.param())
    const b = r.opsPublishConfig.body.parse(await body(c))
    const version = await publishConfig(db(), a, p.moduleId, b)
    config.invalidate()
    return reply(c, ConfigVersionView, version, 201)
  })

  app.post(honoPath(r.opsRollbackConfig.path), async (c) => {
    const a = await admin(c)
    const p = r.opsRollbackConfig.params.parse(c.req.param())
    const b = r.opsRollbackConfig.body.parse(await body(c))
    const version = await rollbackConfig(db(), a, p.moduleId, b)
    config.invalidate()
    return reply(c, ConfigVersionView, version, 201)
  })

  app.get(r.opsListSecrets.path, async (c) => {
    await viewer(c)
    return reply(c, ServiceSecretList, { items: await listServiceEnv(db()) })
  })

  app.get(r.opsListAudit.path, async (c) => {
    await viewer(c)
    const q = r.opsListAudit.query.parse(c.req.query())
    return reply(c, AuditList, await listAuditLog(db(), q))
  })
}
