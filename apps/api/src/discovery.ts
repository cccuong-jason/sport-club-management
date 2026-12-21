import type { Context, Hono } from 'hono'
import type { z } from 'zod'
import {
  ClubBlock,
  ClubBlockList,
  DiscoveryProfile,
  MapPlaceList,
  OpenMatchPinResponse,
  OpenMatchResponse,
  OpponentSuggestionList,
  VenueSearchResponse,
  discoveryRoutes,
} from '@scm/contract'
import {
  blockClub,
  getDiscoveryProfile,
  listClubBlocks,
  resolveClubContext,
  searchMapPlaces,
  searchOpenMatchPins,
  searchOpenMatches,
  searchVenues,
  setDiscoveryProfile,
  suggestOpponents,
  unblockClub,
  type ClubContext,
  type Database,
} from '@scm/core'
import type { Authenticator, Caller } from './auth'
import { sendCached } from './cache'
import { HttpProblem } from './problem'
import { enforce, fixedWindowLimiter, rateKey, sharedLimiter, type RateLimiter } from './rate-limit'

export type DiscoveryDeps = {
  db: Database | null
  auth: Authenticator
  now: () => Date
  /** Budgets for the discovery reads; defaults are in-memory fixed windows. */
  limiters?: { anonymous: RateLimiter; user: RateLimiter }
}

/** Anonymous: 60 searches a minute per address. Signed in: 120 a minute per user. */
export const DISCOVERY_LIMITS = {
  anonymous: { limit: 60, windowMs: 60_000 },
  user: { limit: 120, windowMs: 60_000 },
} as const

/** Shared budgets when there is a database, per-process ones otherwise. */
export const defaultDiscoveryLimiters = (db: Database | null = null) =>
  db
    ? {
        anonymous: sharedLimiter(db, {
          scope: 'discovery:anonymous',
          ...DISCOVERY_LIMITS.anonymous,
        }),
        user: sharedLimiter(db, { scope: 'discovery:user', ...DISCOVERY_LIMITS.user }),
      }
    : {
        anonymous: fixedWindowLimiter(DISCOVERY_LIMITS.anonymous),
        user: fixedWindowLimiter(DISCOVERY_LIMITS.user),
      }

/** Public search results: shared caches may keep them briefly (the data changes slowly). */
export const PUBLIC_SEARCH_CACHE = 'public, max-age=30, s-maxage=60, stale-while-revalidate=120'
/** Per-club results: the browser may reuse them for a moment, shared caches never. */
export const PRIVATE_SEARCH_CACHE = 'private, max-age=15'

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')
const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T

function send<S extends z.ZodType>(c: Context, schema: S, value: unknown) {
  c.header('cache-control', 'no-store')
  return c.json(schema.parse(json<z.input<S>>(value)) as object, 200)
}

export function mountDiscoveryRoutes(app: Hono, deps: DiscoveryDeps) {
  const limiters = deps.limiters ?? defaultDiscoveryLimiters(deps.db ?? null)
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }

  async function caller(c: Context): Promise<Caller> {
    const who = await deps.auth.authenticate(c.req.header('authorization'))
    if (!who) throw new HttpProblem('unauthenticated')
    return who
  }

  /** Public routes: a valid token earns the caller its own budget; otherwise the address. */
  async function limitPublic(c: Context) {
    const header = c.req.header('authorization')
    const who = header ? await deps.auth.authenticate(header) : null
    enforce(
      c,
      await (who ? limiters.user : limiters.anonymous).take(
        rateKey(c, who?.userId ?? null),
        deps.now().getTime(),
      ),
    )
  }

  async function club(c: Context, limited: boolean): Promise<ClubContext> {
    const who = await caller(c)
    if (limited) {
      enforce(c, await limiters.user.take(rateKey(c, who.userId), deps.now().getTime()))
    }
    const clubId = c.req.param('clubId') ?? ''
    const { ctx } = await resolveClubContext(db(), who, clubId)
    if (!ctx || ctx.clubId !== clubId) throw new HttpProblem('not_found')
    return ctx
  }

  async function body(c: Context): Promise<unknown> {
    try {
      return await c.req.json()
    } catch {
      throw new HttpProblem('bad_request', 'Body must be JSON')
    }
  }

  const r = discoveryRoutes
  type Name = keyof typeof r
  const handlers: Record<Name, (c: Context) => Promise<Response>> = {
    searchVenues: async (c) => {
      await limitPublic(c)
      const q = r.searchVenues.query.parse(c.req.query())
      return sendCached(
        c,
        VenueSearchResponse,
        await searchVenues(db(), q, { now: deps.now() }),
        PUBLIC_SEARCH_CACHE,
      )
    },
    searchOpenMatches: async (c) => {
      await limitPublic(c)
      const q = r.searchOpenMatches.query.parse(c.req.query())
      const res = await searchOpenMatches(db(), null, q, { now: deps.now() })
      return sendCached(c, OpenMatchResponse, res, PUBLIC_SEARCH_CACHE)
    },
    discoverMatchesForClub: async (c) => {
      const ctx = await club(c, true)
      const q = r.discoverMatchesForClub.query.parse(c.req.query())
      const res = await searchOpenMatches(db(), ctx, q, { now: deps.now() })
      return sendCached(c, OpenMatchResponse, res, PRIVATE_SEARCH_CACHE)
    },
    searchOpenMatchPins: async (c) => {
      await limitPublic(c)
      const q = r.searchOpenMatchPins.query.parse(c.req.query())
      const res = await searchOpenMatchPins(db(), null, q, { now: deps.now() })
      return sendCached(c, OpenMatchPinResponse, res, PUBLIC_SEARCH_CACHE)
    },
    discoverMatchPinsForClub: async (c) => {
      const ctx = await club(c, true)
      const q = r.discoverMatchPinsForClub.query.parse(c.req.query())
      const res = await searchOpenMatchPins(db(), ctx, q, { now: deps.now() })
      return sendCached(c, OpenMatchPinResponse, res, PRIVATE_SEARCH_CACHE)
    },
    searchMapPlaces: async (c) => {
      await limitPublic(c)
      const q = r.searchMapPlaces.query.parse(c.req.query())
      return sendCached(c, MapPlaceList, await searchMapPlaces(db(), q), PUBLIC_SEARCH_CACHE)
    },
    suggestOpponents: async (c) => {
      const ctx = await club(c, true)
      const q = r.suggestOpponents.query.parse(c.req.query())
      const res = await suggestOpponents(db(), ctx, q, { now: deps.now() })
      return sendCached(c, OpponentSuggestionList, res, PRIVATE_SEARCH_CACHE)
    },
    getDiscoveryProfile: async (c) => {
      const ctx = await club(c, false)
      return send(c, DiscoveryProfile, await getDiscoveryProfile(db(), ctx))
    },
    setDiscoveryProfile: async (c) => {
      const ctx = await club(c, false)
      const input = r.setDiscoveryProfile.body.parse(await body(c))
      return send(c, DiscoveryProfile, await setDiscoveryProfile(db(), ctx, input))
    },
    listClubBlocks: async (c) => {
      const ctx = await club(c, false)
      return send(c, ClubBlockList, { items: await listClubBlocks(db(), ctx) })
    },
    blockClub: async (c) => {
      const ctx = await club(c, false)
      const p = r.blockClub.params.parse(c.req.param())
      return send(c, ClubBlock, await blockClub(db(), ctx, p.blockedClubId))
    },
    unblockClub: async (c) => {
      const ctx = await club(c, false)
      const p = r.unblockClub.params.parse(c.req.param())
      await unblockClub(db(), ctx, p.blockedClubId)
      return c.body(null, 204)
    },
  }

  for (const [name, handler] of Object.entries(handlers) as [
    Name,
    (c: Context) => Promise<Response>,
  ][]) {
    const route = r[name]
    app.on(route.method.toUpperCase(), honoPath(route.path), handler)
  }
}
