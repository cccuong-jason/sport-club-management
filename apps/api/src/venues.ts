import {
  ClaimVerificationInput,
  ClaimVerificationResponse,
  CompleteVerificationInput,
  EnqueueVerificationInput,
  IngestResponse,
  ResolutionReviewList,
  TaskIdParams,
  VenueDetail,
  VenueListQuery,
  VenueListResponse,
  VenueSlugParams,
  VerificationTask,
  VerificationTaskList,
  VerificationTaskListQuery,
  routes,
  venueCandidate,
} from '@scm/contract'
import {
  claimVerificationTask,
  completeVerificationTask,
  enqueueVerificationTask,
  getVenueBySlug,
  ingestCandidate,
  listOpenResolutionReviews,
  listVenues,
  listVerificationTasks,
  type Database,
} from '@scm/core'
import type { Context, Hono } from 'hono'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

export type VenueDeps = {
  /** Database handle; venue routes answer 500 `internal` without one. */
  db?: Database
  /** Internal token check; without one every internal endpoint answers 401. */
  internalAuth?: InternalAuth
  /** Clock, for tests. */
  now?: () => Date
}

/** OpenAPI path template to a Hono route: /venues/{slug} -> /venues/:slug */
export const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

const PUBLIC_CACHE = 'public, max-age=60, stale-while-revalidate=300'

async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw new HttpProblem('bad_request', 'Body must be JSON')
  }
}

export function mountVenueRoutes(app: Hono, deps: VenueDeps) {
  const db = () => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const now = () => (deps.now ? deps.now() : new Date())
  const auth: InternalAuth = deps.internalAuth ?? (() => null)
  const service = (c: Context) => authorize(c, auth, 'service')
  const operator = (c: Context) => authorize(c, auth, 'operator')

  app.get(honoPath(routes.listVenues.path), async (c) => {
    const query = VenueListQuery.parse(c.req.query())
    c.header('cache-control', PUBLIC_CACHE)
    return reply(c, VenueListResponse, await listVenues(db(), query))
  })

  app.get(honoPath(routes.getVenue.path), async (c) => {
    const { slug } = VenueSlugParams.parse(c.req.param())
    c.header('cache-control', PUBLIC_CACHE)
    return reply(c, VenueDetail, await getVenueBySlug(db(), slug))
  })

  app.post(honoPath(routes.ingestVenueCandidate.path), async (c) => {
    const who = service(c)
    const candidate = venueCandidate.parse(await jsonBody(c))
    const result = await ingestCandidate(db(), who, candidate, { now: now() })
    return reply(c, IngestResponse, result)
  })

  app.get(honoPath(routes.listVerificationTasks.path), async (c) => {
    const who = operator(c)
    const query = VerificationTaskListQuery.parse(c.req.query())
    const items = await listVerificationTasks(db(), who, query)
    return reply(c, VerificationTaskList, { items })
  })

  app.post(honoPath(routes.enqueueVerificationTask.path), async (c) => {
    const who = operator(c)
    const input = EnqueueVerificationInput.parse(await jsonBody(c))
    return reply(c, VerificationTask, await enqueueVerificationTask(db(), who, input))
  })

  app.post(honoPath(routes.claimVerificationTask.path), async (c) => {
    const who = operator(c)
    const input = ClaimVerificationInput.parse(await jsonBody(c))
    const task = await claimVerificationTask(db(), who, input, { now: now() })
    return reply(c, ClaimVerificationResponse, { task })
  })

  app.post(honoPath(routes.completeVerificationTask.path), async (c) => {
    const who = operator(c)
    const { taskId } = TaskIdParams.parse(c.req.param())
    const input = CompleteVerificationInput.parse(await jsonBody(c))
    const task = await completeVerificationTask(db(), who, taskId, input, { now: now() })
    return reply(c, VerificationTask, task)
  })

  app.get(honoPath(routes.listResolutionReviews.path), async (c) => {
    const who = operator(c)
    const items = await listOpenResolutionReviews(db(), who)
    return reply(c, ResolutionReviewList, { items })
  })
}
