import {
  venueCandidate,
  type GeneratedNameLabel,
  type IngestResponse,
  type LocationValue,
  type ObservationField,
  type ObservationInput,
  type VenueCandidate,
} from '@scm/contract'
import { and, eq, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { observations, resolutionReviews, venueSources, venues } from '../../db/venue-schema'
import { DomainError } from '../../domain/context'
import { loadMatchEntities } from '../../venue-resolution/repository/entities'
import type { MatcherConfig } from '../../venue-resolution/domain/config'
import {
  DEFAULT_VENUE_TRUTH_CONFIG,
  factKeyOf,
  matchCandidate,
  normalizeObservationValue,
  normalizeVenueName,
  sourceFamily,
  type NearbyVenue,
  type ResolutionCandidate,
  type VenueTruthConfig,
} from '../domain'
import { SEO_PAGE_RULES } from '../../seo/domain/config'
import { hash6, labelSlugBase, nameSlugBase, slugCandidates } from '../../seo/domain/slug'
import { claimSlug } from '../../seo/repository/slugs'
import { recomputeVenue, valueHashOf } from './truth'
import { rowsOf, withVenueWriter, type VenueActor } from './tx'

export type IngestOptions = { now?: Date; config?: VenueTruthConfig; matcher?: MatcherConfig }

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
  const values = (field: string) =>
    c.observations.filter((o) => o.field === field).map((o) => o.value)
  const [name, ...aliases] = [...new Set(values('name') as string[])]
  const loc = values('location')[0] as LocationValue | undefined
  return {
    // An unnamed candidate carries a generated label instead (ADR 0040): no name evidence.
    name: name ?? '',
    aliases,
    location: loc ?? null,
    phones: [...(values('phone') as string[]), ...(values('zalo') as string[])],
    pitchTypes: [...new Set((values('pitch_types') as string[][]).flat())],
    addresses: values('address') as string[],
    websites: values('website') as string[],
    sourceFamilies: [
      ...new Set([c, ...c.observations].map((o) => sourceFamily(o.source, o.sourceRef))),
    ],
  }
}

/**
 * Live venues near the candidate or sharing one of its numbers (a number on a venue merged
 * into another counts for the canonical one), as match entities.
 */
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
      ? sql`v.id in (select coalesce(m.merged_into_id, m.id) from observations o
          join venues m on m.id = o.venue_id
          where o.field in ('phone', 'zalo') and o.value_hash in (${sql.join(
            phoneHashes.map((h) => sql`${h}`),
            sql`, `,
          )}))`
      : sql`false`
  const ids = rowsOf<{ id: string }>(
    await tx.execute(sql`
      select v.id from venues v
      where v.merged_into_id is null and ((${near}) or (${byPhone}))
      limit 50`),
  ).map((r) => r.id)
  const entities = await loadMatchEntities(tx, ids)
  return entities.map((e) => ({
    id: e.id,
    name: e.names[0] ?? '',
    aliases: e.names.slice(1),
    location: e.location,
    phones: e.phones,
    pitchTypes: e.pitchTypes,
    addresses: e.addresses,
    websites: e.websites,
    sourceFamilies: e.sourceFamilies,
  }))
}

async function createVenue(tx: Tx, c: VenueCandidate, name: string, now: Date) {
  const label = name ? null : (c.nameLabel ?? null)
  const refHash = hash6(refKey(c.source, c.sourceRef))
  // An unnamed venue's slug is never a bare place name: `pitch-<place>-<hash>` (ADR 0040).
  // Candidates are claimed in savepoints, so concurrent inserts of one name never fail and
  // never take a former slug of another venue (ADR 0043).
  const candidates = label
    ? slugCandidates(labelSlugBase(label.params.place, refHash), refHash, true)
    : slugCandidates(
        nameSlugBase(name, SEO_PAGE_RULES.slug.nameMaxLength),
        refKey(c.source, c.sourceRef),
      )
  const { result } = await claimSlug(tx, candidates, null, async (sp, slug) => {
    const [row] = await sp
      .insert(venues)
      .values({
        slug,
        displayName: label ? '' : name,
        nameKey: label ? '' : normalizeVenueName(name),
        nameSource: label ? 'generated' : 'observed',
        nameLabel: label,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: venues.id, slug: venues.slug })
    return row!
  })
  return result
}

/**
 * Takes one crawled venue candidate into the system of record:
 *
 * 1. If any of its source references is already linked to a venue, that is the venue.
 *    (A reference of a venue merged into another counts for the canonical venue.)
 *    Otherwise entity resolution (matchCandidate, the venue matcher of ADR 0037) against live
 *    venues within the search radius or sharing a phone: match -> link, new -> create,
 *    ambiguous -> hold the candidate in `resolution_reviews` (no venue is created).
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
      // A reference of a merged venue counts for its canonical venue (ADR 0037).
      const [v] = await tx
        .select({ id: venues.id, slug: venues.slug })
        .from(venues)
        .where(
          eq(
            venues.id,
            sql`(select coalesce(m.merged_into_id, m.id) from venues m where m.id = ${existing.venueId})`,
          ),
        )
      venueId = v!.id
      slug = v!.slug
      outcome = 'updated'
    } else {
      const rc = resolutionInput(candidate)
      const nearby = await nearbyVenues(tx, rc, cfg)
      const match = matchCandidate(rc, nearby, opts.matcher)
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

    const labelChanged = await setReferenceLabel(tx, candidate, candidate.nameLabel ?? null)
    const inserted = await insertObservations(tx, venueId, candidate.observations, null)
    if (inserted.length > 0 || labelChanged) {
      await recomputeVenue(tx, venueId, now, {
        fields: [...new Set(inserted)],
        // Unset: defaults plus operator-approved priors (ADR 0045).
        config: opts.config,
      })
    } else if (outcome === 'updated') {
      outcome = 'unchanged'
    }
    return { outcome, venueId, slug, insertedObservations: inserted.length, reviewId: null }
  })
}

/**
 * Records the candidate reference's generated label (ADR 0040): set while the reference gives
 * no name, cleared as soon as it does. Returns whether it changed (the venue's name is then
 * recomputed even without new observations).
 */
async function setReferenceLabel(
  tx: Tx,
  c: VenueCandidate,
  label: GeneratedNameLabel | null,
): Promise<boolean> {
  const json = label ? JSON.stringify(label) : null
  const changed = await tx
    .update(venueSources)
    .set({ nameLabel: label })
    .where(
      and(
        eq(venueSources.source, c.source),
        eq(venueSources.sourceRef, c.sourceRef),
        sql`${venueSources.nameLabel} is distinct from ${json}::jsonb`,
      ),
    )
    .returning({ id: venueSources.id })
  return changed.length > 0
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
      origin: o.origin ?? null,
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
