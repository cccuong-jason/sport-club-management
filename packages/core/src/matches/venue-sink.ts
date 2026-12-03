import type { ObservationInput } from '@scm/contract'
import type { Database } from '../db/client'
import { recordVenueObservations } from '../venue-truth/repository/observe'
import type { VenueActor } from '../venue-truth/repository/tx'
import type { CheckinObservation, VenueObservationSink } from './domain/checkin'

/** The actor recorded on check-in observations (`app.actor`). */
export const CHECKIN_ACTOR: VenueActor = { kind: 'service', id: 'player-checkin' }

/**
 * A check-in as a venue truth observation: the venue's location as seen by a player
 * standing at the pitch. All check-ins of one match share the sourceRef `match:<id>`, so
 * they count as one independent source, not one per player.
 */
export function checkinObservation(o: CheckinObservation): ObservationInput {
  const at = o.observedAt.toISOString()
  return {
    field: 'location',
    value: { lat: o.location.lat, lng: o.location.lng, accuracyM: o.accuracyM },
    source: o.source,
    sourceRef: `match:${o.matchId}`,
    observedAt: at,
    fetchedAt: at,
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
}

/** Sends check-ins to the venue truth service (append observation, recompute the venue). */
export function venueTruthObservationSink(
  db: Database,
  actor: VenueActor = CHECKIN_ACTOR,
): VenueObservationSink {
  return {
    async record(o) {
      await recordVenueObservations(db, actor, o.venueId, [checkinObservation(o)], {
        now: o.observedAt,
      })
    },
  }
}
