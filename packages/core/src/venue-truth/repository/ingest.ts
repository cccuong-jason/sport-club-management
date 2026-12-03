import {
  venueCandidate,
  type IngestResponse,
  type LocationValue,
  type ObservationField,
  type ObservationInput,
  type VenueCandidate,
} from '@scm/contract'
import { and, eq, inArray, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { observations, resolutionReviews, venueSources, venues } from '../../db/venue-schema'
import { DomainError } from '../../domain/context'
import {
  DEFAULT_VENUE_TRUTH_CONFIG,
  factKeyOf,
  matchCandidate,
  normalizeObservationValue,
  normalizeVenueName,
  shortHash,
  slugify,
  sourceFamily,
  type NearbyVenue,
  type ResolutionCandidate,
  type VenueTruthConfig,
} from '../domain'
import { recomputeVenue, valueHashOf } from './truth'
import { rowsOf, withVenueWriter, type VenueActor } from './tx'

export type IngestOptions = { now?: Date; config?: VenueTruthConfig }

const refKey = (source: string, ref: string) => JSON.stringify([source, ref])

function parseCandidate(input: unknown): VenueCandidate {
  const parsed = venueCandidate.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new DomainError(
      'validation_failed',
      `Invalid venue candidate at ${issue?.path.join('.') || '(root)'}: ${issue?.message ?? ''}`,
    )
  }
  return parsed.data
}

function resolutionInput(c: VenueCandidate): ResolutionCandidate {
  const name = c.observations.find((o) => o.field === 'name')?.value as string
  const loc = c.observations.find((o) => o.field === 'location')?.value as LocationValue | undefined
  const phones = c.observations
    .filter((o) => o.field === 'phone' || o.field === 'zalo')
    .map((o) => o.value as string)
  return { name, location: loc ? { lat: loc.lat, lng: loc.lng } : null, phones }
}

/** Venues near the candidate or sharing one of its numbers, with their known numbers. */
async function nearbyVenues(
  tx: Tx,
  c: ResolutionCandidate,
  cfg: VenueTruthConfig,
): Promise<NearbyVenue[]> {
  const phoneHashes = c.phones.map((p) => valueHashOf(normalizeObservationValue('phone', p)))
  const near = c.location
    ? sql`ST_DWithin(v.location, ST_SetSRID(ST_MakePoint(${c.location.lng}::float8, ${c.location.lat}::float8), 4326)::geography, ${cfg.resolution.searchRadiusM}::float8)`
    : sql`false`
  const byPhone =
    phoneHashes.length > 0
      ? sql`v.id in (select o.venue_id from observations o where o.field in ('phone', 'zalo') and o.value_hash in (${sql.join(
          phoneHashes.map((h) => sql`${h}`),
          sql`, `,
        )}))`
      : sql`false`
  const rows = rowsOf<{ id: string; name: string; lat: number | null; lng: number | null }>(
    await tx.execute(sql`
      select v.id, v.display_name as name,
        ST_Y(v.location::geometry) as lat, ST_X(v.location::geometry) as lng
      from venues v
      where (${near}) or (${byPhone})
      limit 50`),
  )
  if (rows.length === 0) return []
  const phones = await tx
    .selectDistinct({ venueId: observations.venueId, value: observations.value })
    .from(observations)
    .where(
      and(
        inArray(
          observations.venueId,
          rows.map((r) => r.id),
        ),
        inArray(observations.field, ['phone', 'zalo']),
      ),
    )
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    location: r.lat === null || r.lng === null ? null : { lat: Number(r.lat), lng: Number(r.lng) },
    phones: phones.filter((p) => p.venueId === r.id).map((p) => String(p.value)),
  }))
}

async function createVenue(tx: Tx, c: VenueCandidate, name: string, now: Date) {
  const base = slugify(name, 60)
  const taken = await tx
    .select({ slug: venues.slug })
    .from(venues)
    .where(or(eq(venues.slug, base), sql`${venues.slug} like ${`${base}-%`}`))
  const used = new Set(taken.map((t) => t.slug))
  let slug = used.has(base)
    ? `${base}-${shortHash(refKey(c.source, c.sourceRef)).slice(0, 6)}`
    : base
  for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`
  const [row] = await tx
    .insert(venues)
    .values({
      slug,
      displayName: name,
      nameKey: normalizeVenueName(name),
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: venues.id, slug: venues.slug })
  return row!
}

/**
 * Takes one crawled venue candidate into the system of record:
 *
 * 1. If any of its source references is already linked to a venue, that is the venue.
 *    Otherwise entity resolution (matchCandidate) against venues within the search radius
 *    or sharing a phone: match -> link, new -> create, ambiguous -> hold the candidate in
 *    `resolution_reviews` (no venue is created; nothing public changes).
 * 2. Links every source reference to the venue (venue_sources).
 * 3. Appends observations; idempotent on (source, sourceRef, field, observedAt, value hash).
 * 4. Recomputes the facts of the touched fields, the venue status and its confidence.
 *
 * One transaction, serialized per candidate reference with an advisory lock.
 */
export async function ingestCandidate(
  db: Database,
  actor: VenueActor,
  input: unknown,
  opts: IngestOptions = {},
): Promise<IngestResponse> {
  const candidate = parseCandidate(input)
  const now = opts.now ?? new Date()
  const cfg = opts.config ?? DEFAULT_VENUE_TRUTH_CONFIG

  return withVenueWriter(db, actor, async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${refKey(candidate.source, candidate.sourceRef)}, 0))`,
    )

    const refs = new Map<string, { source: VenueCandidate['source']; sourceRef: string }>()
    refs.set(refKey(candidate.source, candidate.sourceRef), candidate)
    for (const o of candidate.observations) refs.set(refKey(o.source, o.sourceRef), o)

    const linked = await tx
      .select({
        venueId: venueSources.venueId,
        source: venueSources.source,
        ref: venueSources.sourceRef,
      })
      .from(venueSources)
      .where(
        or(
          ...[...refs.values()].map((r) =>
            and(eq(venueSources.source, r.source), eq(venueSources.sourceRef, r.sourceRef)),
          ),
        ),
      )
    const own = linked.find((l) => l.source === candidate.source && l.ref === candidate.sourceRef)

    let venueId: string
    let slug: string
    let outcome: IngestResponse['outcome']
    const existing = own ?? linked[0]
    if (existing) {
      venueId = existing.venueId
      const [v] = await tx.select({ slug: venues.slug }).from(venues).where(eq(venues.id, venueId))
      slug = v!.slug
      outcome = 'updated'
    } else {
      const rc = resolutionInput(candidate)
      const nearby = await nearbyVenues(tx, rc, cfg)
      const match = matchCandidate(rc, nearby, cfg)
      if (match.outcome === 'ambiguous') {
        const [review] = await tx
          .insert(resolutionReviews)
          .values({
            source: candidate.source,
            sourceRef: candidate.sourceRef,
            candidate,
            candidateVenueIds: match.venueIds,
            scores: match.scores.filter((s) => match.venueIds.includes(s.venueId)),
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [resolutionReviews.source, resolutionReviews.sourceRef],
            targetWhere: sql`status = 'open'`,
            set: {
              candidate: sql`excluded.candidate`,
              candidateVenueIds: sql`excluded.candidate_venue_ids`,
              scores: sql`excluded.scores`,
              updatedAt: now,
            },
          })
          .returning({ id: resolutionReviews.id })
        return {
          outcome: 'ambiguous',
          venueId: null,
          slug: null,
          insertedObservations: 0,
          reviewId: review!.id,
        }
      }
      if (match.outcome === 'match') {
        venueId = match.venueId
        const [v] = await tx
          .select({ slug: venues.slug })
          .from(venues)
          .where(eq(venues.id, venueId))
        slug = v!.slug
        outcome = 'matched'
      } else {
        const created = await createVenue(tx, candidate, rc.name, now)
        venueId = created.id
        slug = created.slug
        outcome = 'created'
      }
    }

    await tx
      .insert(venueSources)
      .values(
        [...refs.values()].map((r) => ({
          venueId,
          source: r.source,
          sourceRef: r.sourceRef,
          sourceFamily: sourceFamily(r.source, r.sourceRef),
          firstSeenAt: now,
          lastFetchedAt: new Date(candidate.fetchedAt),
        })),
      )
      .onConflictDoUpdate({
        target: [venueSources.source, venueSources.sourceRef],
        set: {
          lastFetchedAt: sql`greatest(venue_sources.last_fetched_at, excluded.last_fetched_at)`,
        },
      })

    const inserted = await insertObservations(tx, venueId, candidate.observations, null)
    if (inserted.length > 0) {
      await recomputeVenue(tx, venueId, now, {
        fields: [...new Set(inserted)],
        config: cfg,
      })
    } else if (outcome === 'updated') {
      outcome = 'unchanged'
    }
    return { outcome, venueId, slug, insertedObservations: inserted.length, reviewId: null }
  })
}

/** Appends observations (validated), skipping ones already recorded. Returns inserted fields. */
export async function insertObservations(
  tx: Tx,
  venueId: string,
  input: readonly ObservationInput[],
  reporterUserId: string | null,
  weight = 1,
): Promise<ObservationField[]> {
  if (input.length === 0) return []
  const rows = input.map((o) => {
    const value = normalizeObservationValue(o.field, o.value)
    return {
      venueId,
      field: o.field,
      factKey: factKeyOf(o.field, value),
      value,
      valueHash: valueHashOf(value),
      source: o.source,
      sourceRef: o.sourceRef,
      sourceFamily: sourceFamily(o.source, o.sourceRef, reporterUserId),
      observedAt: new Date(o.observedAt),
      fetchedAt: new Date(o.fetchedAt),
      evidenceKey: o.evidenceKey,
      evidenceHash: o.evidenceHash ?? null,
      extractor: o.extractor,
      extractorConfidence: o.extractorConfidence,
      reporterUserId,
      weight,
    }
  })
  const inserted = await tx
    .insert(observations)
    .values(rows)
    .onConflictDoNothing({
      target: [
        observations.source,
        observations.sourceRef,
        observations.field,
        observations.observedAt,
        observations.valueHash,
      ],
    })
    .returning({ field: observations.field })
  return inserted.map((r) => r.field)
}
