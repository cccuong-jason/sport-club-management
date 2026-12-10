import {
  geocodeCacheStore,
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
  geocodeQueries,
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
  },
): Promise<GeocodeTickResult> {
  const cache = opts.cache ?? dbGeocodeCache(db)
  const r: GeocodeTickResult = {
    targets: 0,
    geocoded: 0,
    noMatch: 0,
    failed: 0,
    deferred: 0,
    requests: 0,
    skipped: 0,
    levels: {},
  }
  const targets = await listGeocodeTargets(db, GEOCODE_ACTOR, { now: opts.now(), limit: 200 })
  r.targets = targets.length
  for (const t of targets) {
    const budget = opts.maxRequests - r.requests
    if (opts.signal?.aborted || budget <= 0) {
      r.deferred++
      continue
    }
    const address = normalizeAddress(t.address)
    const ladder = geocodeQueries(address, t.name).length
    let out
    try {
      out = await geocodeAddress(address, t.name, {
        geocoder,
        cache,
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
        { now: opts.now() },
      )
      continue
    }
    r.requests += out.requests
    if (out.status === 'geocoded') {
      r.geocoded++
      r.levels[out.level] = (r.levels[out.level] ?? 0) + 1
      const rec = await recordGeocode(db, GEOCODE_ACTOR, t.venueId, t.address, out, {
        now: opts.now(),
      })
      if (!rec.recorded) r.skipped++
    } else if (out.reason === 'no_hit' && out.tried < ladder) {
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
        { now: opts.now() },
      )
    }
  }
  return r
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
            const r = await runGeocodeTick(deps.db, deps.geocoder!, {
              now,
              signal,
              maxRequests: deps.maxRequestsPerTick,
            })
            const { levels, ...counts } = r
            return {
              ...counts,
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
