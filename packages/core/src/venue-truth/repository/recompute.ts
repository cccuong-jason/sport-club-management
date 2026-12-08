import { and, asc, gt, isNull } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { venues } from '../../db/venue-schema'
import { DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from '../domain'
import { recomputeVenue } from './truth'
import { withVenueWriter, type VenueActor } from './tx'

export type RecomputeJobResult = {
  venues: number
  facts: number
  statusChanges: { venueId: string; from: string; to: string }[]
}

/**
 * Daily job: confidence decays with time even when nothing new is observed, and statuses
 * lapse (`verified` after N days, `possibly_closed` after a year of silence). Recomputes
 * every venue from its observations (computeVenueTruth) in batches, one short transaction
 * per venue so the job never holds locks for long. Safe to re-run; results depend only on
 * the observations and `now`.
 */
export async function recomputeVenueTruth(
  db: Database,
  actor: VenueActor,
  opts: { now?: Date; batchSize?: number; config?: VenueTruthConfig } = {},
): Promise<RecomputeJobResult> {
  const now = opts.now ?? new Date()
  const batchSize = opts.batchSize ?? 200
  const config = opts.config ?? DEFAULT_VENUE_TRUTH_CONFIG
  const result: RecomputeJobResult = { venues: 0, facts: 0, statusChanges: [] }
  let after: string | null = null
  for (;;) {
    const cursor: string | null = after
    const batch: { id: string }[] = await withVenueWriter(db, actor, (tx) =>
      tx
        .select({ id: venues.id })
        .from(venues)
        .where(
          // Merged venues are recomputed as part of their canonical venue (ADR 0037).
          and(isNull(venues.mergedIntoId), cursor ? gt(venues.id, cursor) : undefined),
        )
        .orderBy(asc(venues.id))
        .limit(batchSize),
    )
    for (const { id } of batch) {
      const r = await withVenueWriter(db, actor, (tx) => recomputeVenue(tx, id, now, { config }))
      result.venues++
      result.facts += r.facts
      if (r.statusBefore !== r.truth.status) {
        result.statusChanges.push({ venueId: id, from: r.statusBefore, to: r.truth.status })
      }
    }
    if (batch.length < batchSize) return result
    after = batch[batch.length - 1]!.id
  }
}
