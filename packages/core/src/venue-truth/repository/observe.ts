import { observationInput, type ObservationField, type ObservationInput } from '@scm/contract'
import { eq } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { venues } from '../../db/venue-schema'
import { DomainError } from '../../domain/context'
import { assertId, notFound } from '../../repositories/guards'
import type { VenueTruthConfig } from '../domain'
import { insertObservations } from './ingest'
import { recomputeVenue } from './truth'
import { withVenueWriter, type VenueActor } from './tx'

/**
 * Appends first-party observations about a venue that is already known by id (no entity
 * resolution), then recomputes it. Used for player check-ins at a match booked at the venue.
 * Observations are validated against the ingest contract and are idempotent like ingest
 * (same source, ref, field, time and value: recorded once). Unknown venue: not_found.
 */
export async function recordVenueObservations(
  db: Database,
  actor: VenueActor,
  venueId: string,
  input: readonly unknown[],
  opts: { now?: Date; config?: VenueTruthConfig } = {},
): Promise<{ insertedObservations: number }> {
  assertId(venueId, 'Venue')
  const parsed: ObservationInput[] = input.map((o, i) => {
    const r = observationInput.safeParse(o)
    if (!r.success) {
      throw new DomainError(
        'validation_failed',
        `Invalid observation at ${i}.${r.error.issues[0]?.path.join('.') ?? ''}`,
      )
    }
    // First-party observations come from no crawl source (ADR 0048).
    return { ...r.data, origin: null }
  })
  const now = opts.now ?? new Date()
  return withVenueWriter(db, actor, async (tx) => {
    const [venue] = await tx
      .select({ id: venues.id })
      .from(venues)
      .where(eq(venues.id, venueId))
      .for('update')
    if (!venue) throw notFound('Venue')
    const inserted = await insertObservations(tx, venueId, parsed, null)
    if (inserted.length > 0) {
      await recomputeVenue(tx, venueId, now, {
        fields: [...new Set(inserted)] as ObservationField[],
        // Unset: defaults plus operator-approved priors (ADR 0045).
        config: opts.config,
      })
    }
    return { insertedObservations: inserted.length }
  })
}
