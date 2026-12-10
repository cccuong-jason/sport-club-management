import { createHash } from 'node:crypto'
import { GeneratedNameLabel, type ObservationField } from '@scm/contract'
import { and, asc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { venueClosureState } from '../../db/venue-closure-schema'
import { observations, venueFacts, venueSources, venues } from '../../db/venue-schema'
import { publishVenueStatusChanged } from '../../notifications/producers/venues'
import { syncVenuePage, type VenuePageSync } from '../../seo/repository/pages'
import {
  canonicalJson,
  computeVenueTruth,
  DEFAULT_VENUE_TRUTH_CONFIG,
  normalizeVenueName,
  type VenueTruth,
  type VenueTruthConfig,
} from '../domain'

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const valueHashOf = (value: unknown) => sha256(canonicalJson(value))

export type RecomputeResult = {
  facts: number
  statusBefore: string
  truth: VenueTruth
  /** The venue's SEO page after the recompute (slug, digest, indexing; ADR 0043). */
  page: VenuePageSync
}

/**
 * Recomputes a venue from all its observations and persists facts, status, confidence and
 * the cached name/location. With `fields`, only facts of those fields are written (status
 * and confidence always use every fact). Runs inside a writer transaction; locks the venue
 * row so concurrent recomputes of one venue serialize.
 *
 * A canonical venue's observations include those of every venue merged into it (ADR 0037):
 * observations are never re-pointed, the merge log decides whose they count for.
 */
export async function recomputeVenue(
  tx: Tx,
  venueId: string,
  now: Date,
  opts: { fields?: readonly ObservationField[]; config?: VenueTruthConfig } = {},
): Promise<RecomputeResult> {
  const cfg = opts.config ?? DEFAULT_VENUE_TRUTH_CONFIG
  const [venue] = await tx
    .select({
      status: venues.status,
      phoneUnreachableCount: venues.phoneUnreachableCount,
      ownerClaimed: venues.ownerClaimed,
      displayName: venues.displayName,
      nameSource: venues.nameSource,
      nameLabel: venues.nameLabel,
    })
    .from(venues)
    .where(eq(venues.id, venueId))
    .for('update')
  if (!venue) throw new Error(`recomputeVenue: venue ${venueId} missing`)
  const [closure] = await tx
    .select({ possiblyClosed: venueClosureState.possiblyClosed })
    .from(venueClosureState)
    .where(eq(venueClosureState.venueId, venueId))
  const members = memberIds(tx, venueId)

  const obs = await tx
    .select({
      field: observations.field,
      factKey: observations.factKey,
      value: observations.value,
      source: observations.source,
      sourceRef: observations.sourceRef,
      observedAt: observations.observedAt,
      evidenceHash: observations.evidenceHash,
      extractorConfidence: observations.extractorConfidence,
      weight: observations.weight,
      reporterUserId: observations.reporterUserId,
    })
    .from(observations)
    .where(or(eq(observations.venueId, venueId), inArray(observations.venueId, members)))

  const truth = computeVenueTruth(
    obs,
    { ...venue, closureHints: closure?.possiblyClosed ?? false },
    now,
    cfg,
  )
  const write = opts.fields
    ? truth.facts.filter((f) => opts.fields!.includes(f.field))
    : truth.facts

  if (write.length > 0) {
    await tx
      .insert(venueFacts)
      .values(
        write.map((f) => ({
          venueId,
          field: f.field,
          factKey: f.factKey,
          value: f.value,
          confidence: f.confidence,
          lastVerifiedAt: f.lastVerifiedAt,
          supportingSources: f.supportingSources,
          conflicting: f.conflicting,
          updatedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [venueFacts.venueId, venueFacts.field, venueFacts.factKey],
        set: {
          value: sql`excluded.value`,
          confidence: sql`excluded.confidence`,
          lastVerifiedAt: sql`excluded.last_verified_at`,
          supportingSources: sql`excluded.supporting_sources`,
          conflicting: sql`excluded.conflicting`,
          updatedAt: sql`excluded.updated_at`,
        },
      })
  }

  const naming = truth.name
    ? observedName(truth.name)
    : ((await generatedName(tx, venueId, members)) ?? {
        // Neither a name nor a label (cannot happen through ingest): keep what is cached.
        displayName: venue.displayName,
        nameKey: normalizeVenueName(venue.displayName),
        nameSource: venue.nameSource,
        nameLabel: venue.nameLabel,
      })
  await tx
    .update(venues)
    .set({
      ...naming,
      location: truth.location
        ? sql`ST_SetSRID(ST_MakePoint(${truth.location.lng}::float8, ${truth.location.lat}::float8), 4326)::geography`
        : sql`null`,
      status: truth.status,
      confidence: truth.confidence,
      lastVerifiedAt: truth.lastVerifyingAt,
      lastActivityAt: truth.lastActivityAt,
      updatedAt: now,
    })
    .where(eq(venues.id, venueId))

  const parsedLabel = GeneratedNameLabel.safeParse(naming.nameLabel)
  await publishVenueStatusChanged(
    tx,
    venueId,
    naming.displayName,
    venue.status,
    truth.status,
    now,
    naming.nameSource === 'generated' && parsedLabel.success ? parsedLabel.data : null,
  )
  const page = await syncVenuePage(
    tx,
    venueId,
    {
      name: naming.displayName,
      nameSource: naming.nameSource === 'generated' ? 'generated' : 'observed',
      nameLabel: naming.nameLabel,
      previousNameSource: venue.nameSource,
      status: truth.status,
      location: truth.location ? { lat: truth.location.lat, lng: truth.location.lng } : null,
      observations: obs,
      truthConfig: cfg,
    },
    now,
  )
  return { facts: write.length, statusBefore: venue.status, truth, page }
}

const observedName = (name: string) => ({
  displayName: name,
  nameKey: normalizeVenueName(name),
  nameSource: 'observed',
  nameLabel: null,
})

/**
 * The generated label of a venue no source named (ADR 0040): the label of its first
 * reference (or a merged member's) that carries one, by (source, reference), so the choice
 * does not depend on insertion order. Null when no reference has a label.
 */
async function generatedName(tx: Tx, venueId: string, members: ReturnType<typeof memberIds>) {
  const [row] = await tx
    .select({ label: venueSources.nameLabel })
    .from(venueSources)
    .where(
      and(
        or(eq(venueSources.venueId, venueId), inArray(venueSources.venueId, members)),
        isNotNull(venueSources.nameLabel),
      ),
    )
    .orderBy(asc(venueSources.source), asc(venueSources.sourceRef))
    .limit(1)
  const label = GeneratedNameLabel.safeParse(row?.label)
  if (!label.success) return null
  return { displayName: '', nameKey: '', nameSource: 'generated', nameLabel: label.data }
}

const memberIds = (tx: Tx, venueId: string) =>
  tx.select({ id: venues.id }).from(venues).where(eq(venues.mergedIntoId, venueId))

/** Facts of some venues, for list pages (pitch types, lowest price). */
export async function factsOf(tx: Tx, venueIds: string[], fields: ObservationField[]) {
  if (venueIds.length === 0) return []
  return tx
    .select({
      venueId: venueFacts.venueId,
      field: venueFacts.field,
      value: venueFacts.value,
      confidence: venueFacts.confidence,
    })
    .from(venueFacts)
    .where(and(inArray(venueFacts.venueId, venueIds), inArray(venueFacts.field, fields)))
}
