import type { GeocodeLevel, ObservationInput } from '@scm/contract'
import { eq, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { geocodeCache, venueGeocodes } from '../../db/venue-resolution-schema'
import { venues } from '../../db/venue-schema'
import { insertObservations } from '../../venue-truth/repository/ingest'
import { recomputeVenue } from '../../venue-truth/repository/truth'
import { rowsOf, withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'

/*
 * Storage side of geocoding (ADR 0037). The geocoder itself lives in the crawler; the worker
 * walks: targets -> geocoder (through this cache) -> outcome. A geocoded pin is an observation
 * like any other (source `geocoder`, method `geocode`, its level and radius), so the truth
 * engine weighs it against surveyed pins and a coarse pin never becomes the venue's exact
 * location (`isPreciseLocation`).
 */

export type GeocodeTarget = { venueId: string; address: string; name: string | null }

/**
 * Live venues with an address but no precise pin, that were never geocoded, whose address
 * changed since, or whose last attempt failed and is due again. A `no_match` for the same
 * address is final until the address changes.
 */
export async function listGeocodeTargets(
  db: Database,
  actor: VenueActor,
  opts: { now?: Date; limit?: number } = {},
): Promise<GeocodeTarget[]> {
  const now = (opts.now ?? new Date()).toISOString()
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 1000))
  return withVenueWriter(db, actor, async (tx) =>
    rowsOf<{ venue_id: string; address: string; name: string | null }>(
      await tx.execute(sql`
        select v.id as venue_id, a.value #>> '{}' as address, n.value #>> '{}' as name
        from venues v
        join venue_facts a on a.venue_id = v.id and a.field = 'address' and a.fact_key = ''
        left join venue_facts n on n.venue_id = v.id and n.field = 'name' and n.fact_key = ''
        left join venue_geocodes g on g.venue_id = v.id
        where v.merged_into_id is null
          and v.location is null
          and jsonb_typeof(a.value) = 'string'
          and (
            g.venue_id is null
            or g.address <> a.value #>> '{}'
            or (g.status = 'failed' and g.next_attempt_at <= ${now}::timestamptz)
          )
        order by g.venue_id is not null, v.created_at, v.id
        limit ${limit}`),
    ).map((r) => ({ venueId: r.venue_id, address: r.address, name: r.name })),
  )
}

export type GeocodeCacheEntry = {
  key: string
  provider: string
  query: string
  status: 'found' | 'not_found'
  hits: unknown[]
  attribution: string
  fetchedAt: string
}

/** The permanent result cache (policy: cache every result), shared by all workers. */
export function geocodeCacheStore(db: Database, actor: VenueActor) {
  return {
    async get(key: string): Promise<GeocodeCacheEntry | null> {
      const [row] = await withVenueWriter(db, actor, (tx) =>
        tx.select().from(geocodeCache).where(eq(geocodeCache.cacheKey, key)),
      )
      if (!row) return null
      return {
        key: row.cacheKey,
        provider: row.provider,
        query: row.query,
        status: row.status as GeocodeCacheEntry['status'],
        hits: row.hits as unknown[],
        attribution: row.attribution ?? '',
        fetchedAt: row.fetchedAt.toISOString(),
      }
    },
    async put(e: GeocodeCacheEntry): Promise<void> {
      await withVenueWriter(db, actor, (tx) =>
        tx
          .insert(geocodeCache)
          .values({
            cacheKey: e.key,
            provider: e.provider,
            query: e.query.slice(0, 500),
            status: e.status,
            hits: e.hits,
            attribution: e.attribution || null,
            fetchedAt: new Date(e.fetchedAt),
          })
          .onConflictDoNothing(),
      )
    },
  }
}

export type GeocodeRecord =
  | {
      status: 'geocoded'
      lat: number
      lng: number
      level: GeocodeLevel
      accuracyM: number
      confidence: number
      provider: string
      cacheKey: string
      /** When the geocoder answered (the cache entry): the observation time, so a replay is a no-op. */
      fetchedAt: string
      requests: number
    }
  | { status: 'no_match'; requests: number }
  | { status: 'failed'; errorCode: string; requests: number }

/** Retry delay after the n-th failed attempt: 1 h, 4 h, 16 h, 64 h, then 7 days. */
export function geocodeBackoffMs(attempts: number): number {
  const hour = 3_600_000
  return Math.min(7 * 24 * hour, hour * 4 ** Math.max(0, attempts - 1))
}

export const GEOCODE_EXTRACTOR_VERSION = 'v1'

/**
 * Records one geocoding outcome for a venue: the `venue_geocodes` row (attempts, backoff) and,
 * for a hit, a location observation plus a recompute. Skips venues that were merged meanwhile.
 * Idempotent: the same cached answer for the same venue inserts no second observation.
 */
export async function recordGeocode(
  db: Database,
  actor: VenueActor,
  venueId: string,
  address: string,
  outcome: GeocodeRecord,
  opts: { now?: Date } = {},
): Promise<{ recorded: boolean; insertedObservations: number }> {
  const now = opts.now ?? new Date()
  return withVenueWriter(db, actor, async (tx) => {
    const [v] = await tx
      .select({ id: venues.id, mergedIntoId: venues.mergedIntoId })
      .from(venues)
      .where(eq(venues.id, venueId))
      .for('update')
    if (!v || v.mergedIntoId) return { recorded: false, insertedObservations: 0 }
    const [prev] = await tx
      .select({ attempts: venueGeocodes.attempts, address: venueGeocodes.address })
      .from(venueGeocodes)
      .where(eq(venueGeocodes.venueId, venueId))
    const attempts = prev && prev.address === address ? prev.attempts + 1 : 1
    const row = {
      address,
      status: outcome.status,
      level: outcome.status === 'geocoded' ? outcome.level : null,
      confidence: outcome.status === 'geocoded' ? outcome.confidence : null,
      provider: outcome.status === 'geocoded' ? outcome.provider : null,
      cacheKey: outcome.status === 'geocoded' ? outcome.cacheKey : null,
      requests: outcome.requests,
      attempts,
      lastErrorCode: outcome.status === 'failed' ? outcome.errorCode.slice(0, 64) : null,
      nextAttemptAt:
        outcome.status === 'failed' ? new Date(now.getTime() + geocodeBackoffMs(attempts)) : null,
      updatedAt: now,
    }
    await tx
      .insert(venueGeocodes)
      .values({ venueId, ...row, createdAt: now })
      .onConflictDoUpdate({ target: venueGeocodes.venueId, set: row })
    if (outcome.status !== 'geocoded') return { recorded: true, insertedObservations: 0 }

    const at = new Date(outcome.fetchedAt).toISOString()
    const obs: ObservationInput = {
      field: 'location',
      value: {
        lat: outcome.lat,
        lng: outcome.lng,
        accuracyM: outcome.accuracyM,
        method: 'geocode',
        level: outcome.level,
      },
      source: 'geocoder',
      sourceRef: `${outcome.provider}:${outcome.cacheKey}`,
      observedAt: at,
      fetchedAt: at,
      evidenceKey: null,
      evidenceHash: outcome.cacheKey,
      extractor: `geocode:${outcome.provider}@${GEOCODE_EXTRACTOR_VERSION}`,
      extractorConfidence: outcome.confidence,
    }
    const inserted = await insertObservations(tx, venueId, [obs], null)
    if (inserted.length > 0) await recomputeVenue(tx, venueId, now, { fields: ['location'] })
    return { recorded: true, insertedObservations: inserted.length }
  })
}
