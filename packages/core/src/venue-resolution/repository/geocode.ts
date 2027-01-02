import type { GeocodeLevel, ObservationInput } from '@scm/contract'
import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { geocodeCache, venueGeocodes } from '../../db/venue-resolution-schema'
import { observations, venues } from '../../db/venue-schema'
import { insertObservations } from '../../venue-truth/repository/ingest'
import { normalizeObservationValue } from '../../venue-truth/domain'
import { recomputeVenue, valueHashOf } from '../../venue-truth/repository/truth'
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
 * changed since, whose last attempt failed and is due again, or that were asked about with
 * former queries (ADR 0098). Otherwise a `no_match` for the same address is final until the
 * address changes.
 */
export async function listGeocodeTargets(
  db: Database,
  actor: VenueActor,
  opts: { now?: Date; limit?: number; queryVersion?: number } = {},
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
            or (g.status <> 'failed' and g.query_version < ${opts.queryVersion ?? 1})
          )
        order by g.venue_id is not null, v.created_at, v.id
        limit ${limit}`),
    ).map((r) => ({ venueId: r.venue_id, address: r.address, name: r.name })),
  )
}

/**
 * Outcomes judged by former rules, by venue id: the address as it was geocoded, and the venue's
 * name. Venues merged since are included, because their pins count for the canonical venue.
 */
export async function listGeocodesToRejudge(
  db: Database,
  actor: VenueActor,
  opts: { judgeVersion: number; after?: string | null; limit?: number },
): Promise<GeocodeTarget[]> {
  const after = opts.after ? sql`and g.venue_id > ${opts.after}::uuid` : sql``
  return withVenueWriter(db, actor, async (tx) =>
    rowsOf<{ venue_id: string; address: string; name: string | null }>(
      await tx.execute(sql`
        select g.venue_id, g.address, n.value #>> '{}' as name
        from venue_geocodes g
        left join venue_facts n on n.venue_id = g.venue_id and n.field = 'name' and n.fact_key = ''
        where g.judge_version < ${opts.judgeVersion} and g.status <> 'failed' ${after}
        order by g.venue_id
        limit ${Math.max(1, Math.min(opts.limit ?? 200, 1000))}`),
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

/** The rules and queries of one outcome (the crawler's GEOCODE_*_VERSION). */
export type GeocodeVersions = {
  judgeVersion: number
  /** Null keeps the stored one: not every query of this version has an answer yet. */
  queryVersion: number | null
}

export type GeocodeRecorded = {
  recorded: boolean
  insertedObservations: number
  /** The venue (the canonical one after a merge) had an exact location and has none now. */
  lostLocation: boolean
}

/**
 * Records one geocoding outcome for a venue: the `venue_geocodes` row (attempts, backoff,
 * versions) and, for a hit, a location observation. The row names the observation in effect; an
 * outcome without a pin names none, so an earlier pin stops counting. Recomputes the venue when
 * that changed. A failure changes nothing that counted. Skips venues that were merged meanwhile,
 * except when judging again, where the canonical venue is recomputed. Idempotent: the same cached
 * answer for the same venue inserts no second observation.
 */
export async function recordGeocode(
  db: Database,
  actor: VenueActor,
  venueId: string,
  address: string,
  outcome: GeocodeRecord,
  opts: { now?: Date; versions?: GeocodeVersions; rejudge?: boolean } = {},
): Promise<GeocodeRecorded> {
  const now = opts.now ?? new Date()
  const versions = opts.versions ?? { judgeVersion: 1, queryVersion: 1 }
  return withVenueWriter(db, actor, async (tx) => {
    const skipped = { recorded: false, insertedObservations: 0, lostLocation: false }
    const [v] = await tx
      .select({ id: venues.id, mergedIntoId: venues.mergedIntoId })
      .from(venues)
      .where(eq(venues.id, venueId))
      .for('update')
    if (!v || (v.mergedIntoId && !opts.rejudge)) return skipped
    const [prev] = await tx
      .select({
        attempts: venueGeocodes.attempts,
        address: venueGeocodes.address,
        requests: venueGeocodes.requests,
        queryVersion: venueGeocodes.queryVersion,
        judgeVersion: venueGeocodes.judgeVersion,
        observationId: venueGeocodes.observationId,
      })
      .from(venueGeocodes)
      .where(eq(venueGeocodes.venueId, venueId))
    // Geocoded again between the listing and now: that outcome is the newer one.
    if (opts.rejudge && (!prev || prev.judgeVersion >= versions.judgeVersion)) return skipped

    let inserted = 0
    let observationId = outcome.status === 'failed' ? (prev?.observationId ?? null) : null
    if (outcome.status === 'geocoded') {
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
        // With the venue: two venues of one ward share the answer, and each has its observation.
        sourceRef: `${outcome.provider}:${outcome.cacheKey}:${venueId}`,
        observedAt: at,
        fetchedAt: at,
        evidenceKey: null,
        evidenceHash: outcome.cacheKey,
        extractor: `geocode:${outcome.provider}@v${versions.judgeVersion}`,
        extractorConfidence: outcome.confidence,
      }
      inserted = (await insertObservations(tx, venueId, [obs], null)).length
      const [stored] = await tx
        .select({ id: observations.id })
        .from(observations)
        .where(
          and(
            eq(observations.source, obs.source),
            eq(observations.sourceRef, obs.sourceRef),
            eq(observations.field, obs.field),
            eq(observations.observedAt, new Date(at)),
            eq(
              observations.valueHash,
              valueHashOf(normalizeObservationValue(obs.field, obs.value)),
            ),
          ),
        )
      observationId = stored!.id
    }

    const attempts = prev && prev.address === address ? prev.attempts + (opts.rejudge ? 0 : 1) : 1
    const row = {
      address,
      status: outcome.status,
      level: outcome.status === 'geocoded' ? outcome.level : null,
      confidence: outcome.status === 'geocoded' ? outcome.confidence : null,
      provider: outcome.status === 'geocoded' ? outcome.provider : null,
      cacheKey: outcome.status === 'geocoded' ? outcome.cacheKey : null,
      requests: opts.rejudge ? prev!.requests : outcome.requests,
      attempts,
      lastErrorCode: outcome.status === 'failed' ? outcome.errorCode.slice(0, 64) : null,
      nextAttemptAt:
        outcome.status === 'failed' ? new Date(now.getTime() + geocodeBackoffMs(attempts)) : null,
      judgeVersion: versions.judgeVersion,
      queryVersion: versions.queryVersion ?? prev?.queryVersion ?? 1,
      observationId,
      updatedAt: now,
    }
    await tx
      .insert(venueGeocodes)
      .values({ venueId, ...row, createdAt: now })
      .onConflictDoUpdate({ target: venueGeocodes.venueId, set: row })

    let lostLocation = false
    if ((prev?.observationId ?? null) !== observationId) {
      const counted = v.mergedIntoId ?? venueId
      const [had] = await tx
        .select({ location: sql<boolean>`${venues.location} is not null` })
        .from(venues)
        .where(eq(venues.id, counted))
      const r = await recomputeVenue(tx, counted, now, { fields: ['location'] })
      lostLocation = had!.location && r.truth.location === null
    }
    return { recorded: true, insertedObservations: inserted, lostLocation }
  })
}
