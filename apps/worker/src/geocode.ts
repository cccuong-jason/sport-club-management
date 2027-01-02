import {
  distancesToAreas,
  geocodeCacheStore,
  listGeocodesToRejudge,
  listGeocodeTargets,
  recordGeocode,
  runVenueDedupe,
  type ConfigReader,
  type Database,
  type VenueActor,
} from '@scm/core'
import type { JobName } from '@scm/contract'
import {
  createHttp,
  geocodeAddress,
  GEOCODE_JUDGE_VERSION,
  GEOCODE_QUERY_VERSION,
  GeocodeHit,
  isCrawlError,
  nominatimGeocoder,
  nominatimIntervalMs,
  normalizeAddress,
  userAgent,
  type CachedGeocode,
  type FetchLike,
  type GeocodeCache,
  type Geocoder,
  type HostLimiter,
  type PlaceLocator,
} from '@scm/crawler'
import { z } from 'zod'
import type { WorkerEnv } from './env'
import type { JobContext, JobHandler } from './scheduler'

/*
 * Geocoding and dedupe jobs (ADR 0037). venue_geocode is off unless GEOCODER is set; on the
 * public Nominatim it sends at most one request per GEOCODE_INTERVAL_MS (15 s by default: the
 * policy's 4 per minute for scheduled scripts), through the host limiter every worker shares,
 * and caches every answer for good. https://operations.osmfoundation.org/policies/nominatim/
 */

export const GEOCODE_ACTOR: VenueActor = { kind: 'service', id: 'venue-geocode' }
export const DEDUPE_ACTOR: VenueActor = { kind: 'service', id: 'venue-dedupe' }

const Hits = z.array(GeocodeHit)

/** The core cache table as the crawler's cache; entries that no longer parse are misses. */
export function dbGeocodeCache(db: Database, actor: VenueActor = GEOCODE_ACTOR): GeocodeCache {
  const store = geocodeCacheStore(db, actor)
  return {
    async get(key) {
      const e = await store.get(key)
      if (!e) return null
      const hits = Hits.safeParse(e.hits)
      return hits.success ? { ...e, hits: hits.data } : null
    },
    async put(e: CachedGeocode) {
      await store.put(e)
    },
  }
}

/** The ward outlines of map_areas (ADR 0067), which decide whether a pin lies where it should. */
export const dbPlaceLocator = (db: Database): PlaceLocator => ({
  locate: (points, codes) => distancesToAreas(db, codes, points),
})

const addCounts = (to: Record<string, number>, from: Record<string, number>) => {
  for (const [k, n] of Object.entries(from)) to[k] = (to[k] ?? 0) + n
}

/** The configured geocoder, or null when GEOCODER is off. */
export function geocoderFromEnv(
  env: Pick<
    WorkerEnv,
    'GEOCODER' | 'NOMINATIM_URL' | 'NOMINATIM_EMAIL' | 'GEOCODE_INTERVAL_MS' | 'CRAWLER_CONTACT_URL'
  >,
  deps: { fetch: FetchLike; limiter: HostLimiter },
): Geocoder | null {
  if (env.GEOCODER !== 'nominatim') return null
  const baseUrl = env.NOMINATIM_URL ?? undefined
  const host = new URL(baseUrl ?? 'https://nominatim.openstreetmap.org').hostname
  const http = createHttp({
    fetch: deps.fetch,
    limiter: deps.limiter,
    userAgent: userAgent(env.CRAWLER_CONTACT_URL),
    hostIntervalsMs: {
      [host]: nominatimIntervalMs(
        baseUrl ?? `https://${host}`,
        env.GEOCODE_INTERVAL_MS ?? undefined,
      ),
    },
    timeoutMs: 20_000,
    maxBytes: 1024 * 1024,
    // Waiting longer than a few slots means another worker holds the host: try next tick.
    maxWaitMs: 60_000,
  })
  return nominatimGeocoder({ http, baseUrl, email: env.NOMINATIM_EMAIL })
}

export type GeocodeTickResult = {
  targets: number
  geocoded: number
  noMatch: number
  failed: number
  deferred: number
  requests: number
  skipped: number
  levels: Record<string, number>
  /** Hits that were refused, by reason (ADR 0098). */
  rejected: Record<string, number>
  /** Accepted pins whose ward has no outline: the ward named in the answer decided. */
  placedByName: number
}

/** One tick: geocodes due venues until the request budget is spent. */
export async function runGeocodeTick(
  db: Database,
  geocoder: Geocoder,
  opts: {
    now: () => Date
    maxRequests: number
    maxRequestsPerAddress?: number
    signal?: AbortSignal
    cache?: GeocodeCache
    locator?: PlaceLocator
  },
): Promise<GeocodeTickResult> {
  const cache = opts.cache ?? dbGeocodeCache(db)
  const locator = opts.locator ?? dbPlaceLocator(db)
  const versions = { judgeVersion: GEOCODE_JUDGE_VERSION, queryVersion: GEOCODE_QUERY_VERSION }
  const r: GeocodeTickResult = {
    targets: 0,
    geocoded: 0,
    noMatch: 0,
    failed: 0,
    deferred: 0,
    requests: 0,
    skipped: 0,
    levels: {},
    rejected: {},
    placedByName: 0,
  }
  const targets = await listGeocodeTargets(db, GEOCODE_ACTOR, {
    now: opts.now(),
    limit: 200,
    queryVersion: GEOCODE_QUERY_VERSION,
  })
  r.targets = targets.length
  for (const t of targets) {
    const budget = opts.maxRequests - r.requests
    if (opts.signal?.aborted || budget <= 0) {
      r.deferred++
      continue
    }
    const address = normalizeAddress(t.address)
    let out
    try {
      out = await geocodeAddress(address, t.name, {
        geocoder,
        cache,
        locator,
        maxRequests: Math.min(budget, opts.maxRequestsPerAddress ?? 4),
        now: opts.now,
      })
    } catch (e) {
      if (isCrawlError(e) && e.code === 'rate_limited') {
        // The host is busy (another worker): leave everything for the next tick.
        r.deferred++
        continue
      }
      const code = isCrawlError(e) ? e.code : 'internal_error'
      r.requests++
      r.failed++
      await recordGeocode(
        db,
        GEOCODE_ACTOR,
        t.venueId,
        t.address,
        { status: 'failed', errorCode: code, requests: 1 },
        { now: opts.now(), versions },
      )
      continue
    }
    r.requests += out.requests
    addCounts(r.rejected, out.rejected)
    if (out.status === 'geocoded') {
      r.geocoded++
      r.levels[out.level] = (r.levels[out.level] ?? 0) + 1
      if (out.placeBy === 'name') r.placedByName++
      const rec = await recordGeocode(db, GEOCODE_ACTOR, t.venueId, t.address, out, {
        now: opts.now(),
        versions,
      })
      if (!rec.recorded) r.skipped++
    } else if (out.reason === 'not_asked') {
      // The per-address budget ran out mid-ladder: the cache keeps what was asked.
      r.deferred++
    } else {
      r.noMatch++
      await recordGeocode(
        db,
        GEOCODE_ACTOR,
        t.venueId,
        t.address,
        { status: 'no_match', requests: out.requests },
        { now: opts.now(), versions },
      )
    }
  }
  return r
}

export type GeocodeRejudgeResult = {
  judged: number
  /** Still, or now, with a pin of any level. */
  geocoded: number
  noMatch: number
  /** Venues that had an exact location from a pin that no longer counts. */
  lostLocation: number
  /** Not every query of today has an answer: asked when the geocoder is next on. */
  toAskAgain: number
  skipped: number
  levels: Record<string, number>
  rejected: Record<string, number>
}

/**
 * Judges every outcome of former rules again (ADR 0098), from `geocode_cache` alone: no request
 * is sent, so it also runs with the geocoder switched off. A pin that no longer passes stops
 * counting and its venue is recomputed from its other observations; nothing is deleted.
 * Idempotent: a second run finds nothing to do. With `dryRun` it only counts.
 */
export async function rejudgeGeocodes(
  db: Database,
  opts: {
    now: () => Date
    dryRun?: boolean
    signal?: AbortSignal
    cache?: GeocodeCache
    locator?: PlaceLocator
    onVenue?: (v: { venueId: string; lostLocation: boolean; level: string | null }) => void
  },
): Promise<GeocodeRejudgeResult> {
  const cache = opts.cache ?? dbGeocodeCache(db)
  const locator = opts.locator ?? dbPlaceLocator(db)
  const r: GeocodeRejudgeResult = {
    judged: 0,
    geocoded: 0,
    noMatch: 0,
    lostLocation: 0,
    toAskAgain: 0,
    skipped: 0,
    levels: {},
    rejected: {},
  }
  let after: string | null = null
  for (;;) {
    const batch = await listGeocodesToRejudge(db, GEOCODE_ACTOR, {
      judgeVersion: GEOCODE_JUDGE_VERSION,
      after,
    })
    if (batch.length === 0) return r
    for (const t of batch) {
      if (opts.signal?.aborted) return r
      after = t.venueId
      const out = await geocodeAddress(normalizeAddress(t.address), t.name, {
        geocoder: null,
        cache,
        locator,
        formerQueries: true,
        now: opts.now,
      })
      const complete = out.status === 'geocoded' ? out.complete : out.reason !== 'not_asked'
      if (!opts.dryRun) {
        const rec = await recordGeocode(
          db,
          GEOCODE_ACTOR,
          t.venueId,
          t.address,
          out.status === 'geocoded' ? out : { status: 'no_match', requests: 0 },
          {
            now: opts.now(),
            rejudge: true,
            versions: {
              judgeVersion: GEOCODE_JUDGE_VERSION,
              queryVersion: complete ? GEOCODE_QUERY_VERSION : null,
            },
          },
        )
        if (!rec.recorded) {
          r.skipped++
          continue
        }
        if (rec.lostLocation) r.lostLocation++
        opts.onVenue?.({
          venueId: t.venueId,
          lostLocation: rec.lostLocation,
          level: out.status === 'geocoded' ? out.level : null,
        })
      }
      r.judged++
      addCounts(r.rejected, out.rejected)
      if (!complete) r.toAskAgain++
      if (out.status === 'geocoded') {
        r.geocoded++
        r.levels[out.level] = (r.levels[out.level] ?? 0) + 1
      } else r.noMatch++
    }
  }
}

export function geocodeHandlers(deps: {
  db: Database
  geocoder: Geocoder | null
  maxRequestsPerTick: number
  maxAutoMerges: number
  kick: (job: JobName) => Promise<unknown>
  /** The thresholds from the config store (ADR 0044); default the code's. */
  config?: ConfigReader
}): { venue_dedupe: JobHandler } & Partial<Record<'venue_geocode', JobHandler>> {
  return {
    ...(deps.geocoder
      ? {
          async venue_geocode({ now, signal }: JobContext) {
            // Former rules first, so a pin found wrong does not wait for its turn in the queue.
            const again = await rejudgeGeocodes(deps.db, { now, signal })
            const r = await runGeocodeTick(deps.db, deps.geocoder!, {
              now,
              signal,
              maxRequests: deps.maxRequestsPerTick,
            })
            const { levels, rejected, ...counts } = r
            return {
              ...counts,
              rejudged: again.judged,
              lostLocation: again.lostLocation,
              ...Object.fromEntries(Object.entries(rejected).map(([k, v]) => [`rejected_${k}`, v])),
              ...Object.fromEntries(Object.entries(levels).map(([k, v]) => [`level_${k}`, v])),
            }
          },
        }
      : {}),
    async venue_dedupe({ now }: JobContext) {
      const r = await runVenueDedupe(deps.db, DEDUPE_ACTOR, {
        now: now(),
        maxAutoMerges: deps.maxAutoMerges,
        ...(deps.config ? { config: await deps.config.get('entity_resolution') } : {}),
      })
      // Merged venues leave the search index: refresh it now.
      if (r.merged > 0) await deps.kick('discovery_refresh')
      const { blocking, ...counts } = r
      return {
        ...counts,
        oversizedPhoneBlocks: blocking.oversizedPhoneBlocks,
        oversizedNameBlocks: blocking.oversizedNameBlocks,
      }
    },
  }
}
