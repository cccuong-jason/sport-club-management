import { and, asc, gt, isNull, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { venues } from '../../db/venue-schema'
import { DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from '../domain'
import { loadVenueTruthConfig } from '../../crawl-verification/repository/priors'
import {
  loadSourceContext,
  refreshSourceSiteLinks,
} from '../../crawl-verification/repository/sources'
import { recomputeVenue } from './truth'
import { rowsOf, withVenueWriter, type VenueActor } from './tx'

export type RecomputeJobResult = {
  venues: number
  facts: number
  statusChanges: { venueId: string; from: string; to: string }[]
  /** Venues whose owner_claimed flag disagreed with their verified claims. */
  ownerClaimedFixed: number
  /** Site links found from common site phones (ADR 0048). */
  siteLinks: number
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
  // Operator-approved priors (ADR 0045) laid over the caller's config (the config store's,
  // ADR 0044) or the defaults, loaded once per run.
  const config = await withVenueWriter(db, actor, (tx) =>
    loadVenueTruthConfig(tx, opts.config ?? DEFAULT_VENUE_TRUTH_CONFIG),
  )
  const result: RecomputeJobResult = {
    venues: 0,
    facts: 0,
    statusChanges: [],
    ownerClaimedFixed: 0,
    siteLinks: 0,
  }
  // Which sites one organisation runs, from every number on record, then the probation list
  // and organisations every venue below is judged with (ADR 0048).
  result.siteLinks = (
    await withVenueWriter(db, actor, (tx) => refreshSourceSiteLinks(tx, config, now))
  ).length
  const sources = await withVenueWriter(db, actor, (tx) => loadSourceContext(tx, config))
  // Venues whose claimant was deleted outside deleteUserAccount (ADR 0041); the loop
  // below recomputes their truth with everyone else's.
  result.ownerClaimedFixed = (
    await withVenueWriter(db, actor, (tx) => resyncOwnerClaimed(tx))
  ).length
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
      const r = await withVenueWriter(db, actor, (tx) =>
        recomputeVenue(tx, id, now, { config, sources }),
      )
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

/**
 * Safety net (set-based, ADR 0041): every venue whose owner_claimed disagrees with its
 * verified claims is corrected (a claimant deleted outside deleteUserAccount). Runs as
 * scm_venue_writer in the caller's transaction; returns the venues it changed.
 */
export async function resyncOwnerClaimed(tx: Tx): Promise<string[]> {
  const rows = rowsOf<{ id: string }>(
    await tx.execute(sql`
      update venues v
         set owner_claimed = not v.owner_claimed
       where v.owner_claimed <> exists (
               select 1 from venue_claims c
                where c.venue_id = v.id and c.status = 'verified')
      returning v.id`),
  )
  return rows.map((r) => r.id)
}
