import type { GeoPoint, MatchProblemCode } from '@scm/contract'
import { MATCH_RULES, MINUTE_MS } from './rules'

const EARTH_RADIUS_M = 6_371_008.8

/** Great-circle distance in metres. */
export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

export type CheckinAttempt = GeoPoint & { accuracyM: number }

/**
 * A check-in is valid inside the time window around the match and, when the
 * pitch location is known, close enough to it (allowing for some GPS error).
 * Without a known location only the time window applies.
 */
export function validateCheckin(
  match: { startsAt: Date; endsAt: Date; venueLocation: GeoPoint | null },
  attempt: CheckinAttempt,
  now: Date,
): { ok: true; distanceM: number | null } | { ok: false; code: MatchProblemCode } {
  const opens = match.startsAt.getTime() - MATCH_RULES.checkinOpensMinutesBefore * MINUTE_MS
  const closes = match.endsAt.getTime() + MATCH_RULES.checkinClosesMinutesAfter * MINUTE_MS
  if (now.getTime() < opens || now.getTime() > closes)
    return { ok: false, code: 'checkin_window_closed' }
  if (attempt.accuracyM > MATCH_RULES.checkinMaxAccuracyM)
    return { ok: false, code: 'checkin_inaccurate' }
  if (!match.venueLocation) return { ok: true, distanceM: null }
  const distance = haversineMeters(match.venueLocation, attempt)
  const allowed =
    MATCH_RULES.checkinMaxDistanceM +
    Math.min(attempt.accuracyM, MATCH_RULES.checkinAccuracyAllowanceM)
  if (distance > allowed) return { ok: false, code: 'checkin_too_far' }
  return { ok: true, distanceM: Math.round(distance) }
}

// ---------------------------------------------------------------------------
// Venue observations (the receiver lives with the venue directory)

/**
 * Evidence about a venue: a player was physically at this point at this time
 * for a match booked at the venue. The venue directory decides what to do with
 * it (confirm the pin, refresh "last verified").
 */
export type CheckinObservation = {
  venueId: string
  source: 'player_checkin'
  observedAt: Date
  location: GeoPoint
  accuracyM: number
  /** Distance to the venue's known location, null when it has none yet. */
  distanceM: number | null
  matchId: string
}

export interface VenueObservationSink {
  record(observation: CheckinObservation): Promise<void>
}

/** Drops observations: the API's default when it has no database. */
export const noopVenueObservationSink: VenueObservationSink = { record: async () => {} }

/** Keeps observations in memory (tests, local demos). */
export class InMemoryVenueObservationSink implements VenueObservationSink {
  readonly items: CheckinObservation[] = []
  async record(observation: CheckinObservation) {
    this.items.push(observation)
  }
}
