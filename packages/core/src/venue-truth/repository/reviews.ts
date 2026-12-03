import type { ResolutionReview, VenueCandidate } from '@scm/contract'
import { asc, eq, inArray } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { resolutionReviews, venues } from '../../db/venue-schema'
import type { MatchScore } from '../domain'
import { iso, withVenueWriter, type VenueActor } from './tx'

/**
 * Open entity-resolution reviews: candidates held because they might be a known venue.
 * For an operator screen or a ResolutionJudge (not wired yet; see ADR 0017).
 */
export async function listOpenResolutionReviews(
  db: Database,
  actor: VenueActor,
  opts: { limit?: number } = {},
): Promise<ResolutionReview[]> {
  return withVenueWriter(db, actor, async (tx) => {
    const rows = await tx
      .select()
      .from(resolutionReviews)
      .where(eq(resolutionReviews.status, 'open'))
      .orderBy(asc(resolutionReviews.createdAt))
      .limit(opts.limit ?? 50)
    const ids = [...new Set(rows.flatMap((r) => r.candidateVenueIds))]
    const known = ids.length
      ? await tx
          .select({ id: venues.id, slug: venues.slug, name: venues.displayName })
          .from(venues)
          .where(inArray(venues.id, ids))
      : []
    return rows.map((r) => {
      const candidate = r.candidate as VenueCandidate
      const scores = r.scores as MatchScore[]
      return {
        id: r.id,
        source: r.source,
        candidateName: String(candidate.observations.find((o) => o.field === 'name')?.value ?? ''),
        candidateVenues: r.candidateVenueIds.flatMap((venueId) => {
          const v = known.find((k) => k.id === venueId)
          const s = scores.find((x) => x.venueId === venueId)
          return v
            ? [
                {
                  venueId,
                  slug: v.slug,
                  name: v.name,
                  distanceM: s?.distanceM ?? null,
                  nameSimilarity: s?.nameSimilarity ?? 0,
                  sharedPhone: s?.sharedPhone ?? false,
                },
              ]
            : []
        }),
        status: r.status,
        createdAt: iso(r.createdAt)!,
      }
    })
  })
}
