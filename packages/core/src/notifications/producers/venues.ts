import type { VenueStatus } from '@scm/contract'
import type { Tx } from '../../db/client'
import { publishEvent } from '../repository/outbox'

/** After a recompute changed a venue's public status (inside the venue writer transaction). */
export async function publishVenueStatusChanged(
  tx: Tx,
  venueId: string,
  venueName: string,
  from: VenueStatus,
  to: VenueStatus,
  now: Date,
) {
  if (from === to) return
  await publishEvent(tx, {
    code: 'venue.status_changed',
    params: { venueId, venueName, from, to },
    audienceClubIds: [],
    subject: { type: 'venue', id: venueId },
    dedupeKey: `venue.status_changed:${venueId}:${to}:${now.toISOString()}`,
    occurredAt: now,
    actorUserId: null,
  })
}
