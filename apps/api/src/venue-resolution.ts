import type { Context, Hono } from 'hono'
import {
  VenueMatchDecision,
  VenueMatchKeepSeparateInput,
  VenueMatchListQuery,
  VenueMatchMergeInput,
  VenueMatchPairList,
  VenueMatchPairParams,
  VenueMergeEventParams,
  VenueSplitInput,
  VenueSplitResult,
  VenueClosureDecisionList,
  VenueClosureListQuery,
  VenueClosureParams,
  venueClosureRoutes,
  venueResolutionRoutes as r,
} from '@scm/contract'
import {
  keepVenueMatchSeparate,
  listVenueClosureDecisions,
  listVenueMatches,
  mergeVenueMatch,
  splitVenueMergeDecision,
  type Database,
} from '@scm/core'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

/*
 * The venue match review queue (ADR 0037), operator token only: pairs the matcher was unsure
 * about, merge or keep separate (each decision is a training label), and split to undo any
 * merge, automatic or not. Refusals are problem+json with a specific code
 * (venue_match_decided, venue_match_stale, venue_merge_not_found, ...).
 */

export type VenueResolutionDeps = {
  db: Database | null
  internalAuth?: InternalAuth
  now: () => Date
}

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

async function jsonBody(c: Context): Promise<unknown> {
  const text = await c.req.text()
  if (text.trim() === '') return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new HttpProblem('bad_request', 'Body must be JSON')
  }
}

export function mountVenueResolutionRoutes(app: Hono, deps: VenueResolutionDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const internal: InternalAuth = deps.internalAuth ?? (() => null)
  const operator = (c: Context) => authorize(c, internal, 'operator')

  // Closure hints (ADR 0040): the decisions behind a venue's possibly_closed status.
  app.get(honoPath(venueClosureRoutes.listVenueClosureDecisions.path), async (c) => {
    const who = operator(c)
    const { venueId } = VenueClosureParams.parse(c.req.param())
    const query = VenueClosureListQuery.parse(c.req.query())
    c.header('cache-control', 'no-store')
    const page = await listVenueClosureDecisions(db(), who, venueId, {
      limit: query.limit,
      before: query.cursor,
    })
    return reply(c, VenueClosureDecisionList, { items: page.items, nextCursor: page.next })
  })

  app.get(r.listVenueMatches.path, async (c) => {
    const who = operator(c)
    const query = VenueMatchListQuery.parse(c.req.query())
    c.header('cache-control', 'no-store')
    return reply(c, VenueMatchPairList, await listVenueMatches(db(), who, query))
  })

  app.post(honoPath(r.mergeVenueMatch.path), async (c) => {
    const who = operator(c)
    const { pairId } = VenueMatchPairParams.parse(c.req.param())
    const input = VenueMatchMergeInput.parse(await jsonBody(c))
    return reply(
      c,
      VenueMatchDecision,
      await mergeVenueMatch(db(), who, pairId, input, { now: deps.now() }),
    )
  })

  app.post(honoPath(r.keepVenueMatchSeparate.path), async (c) => {
    const who = operator(c)
    const { pairId } = VenueMatchPairParams.parse(c.req.param())
    const input = VenueMatchKeepSeparateInput.parse(await jsonBody(c))
    return reply(
      c,
      VenueMatchDecision,
      await keepVenueMatchSeparate(db(), who, pairId, input, { now: deps.now() }),
    )
  })

  app.post(honoPath(r.splitVenueMerge.path), async (c) => {
    const who = operator(c)
    const { eventId } = VenueMergeEventParams.parse(c.req.param())
    const input = VenueSplitInput.parse(await jsonBody(c))
    return reply(
      c,
      VenueSplitResult,
      await splitVenueMergeDecision(db(), who, eventId, input, { now: deps.now() }),
    )
  })
}
