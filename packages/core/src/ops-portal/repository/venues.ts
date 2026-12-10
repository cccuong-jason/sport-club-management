import type { GeneratedNameLabel } from '@scm/contract'
import { inArray } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { venues } from '../../db/venue-schema'
import { withVenueReader } from '../../venue-truth/repository/tx'

/*
 * Venue names for the portal's verification screens (ADR 0045 data, ADR 0044 portal): the
 * public name fields only, read as scm_app like any public venue read.
 */

export type OpsVenueLabel = {
  venueId: string
  slug: string
  displayName: string
  nameLabel: GeneratedNameLabel | null
  status: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Labels of these venues by id; unknown and malformed ids are left out. */
export async function opsVenueLabels(
  db: Database,
  ids: readonly string[],
): Promise<Map<string, OpsVenueLabel>> {
  const wanted = [...new Set(ids.filter((id) => UUID.test(id)))]
  if (wanted.length === 0) return new Map()
  const rows = await withVenueReader(db, (tx) =>
    tx
      .select({
        venueId: venues.id,
        slug: venues.slug,
        displayName: venues.displayName,
        nameLabel: venues.nameLabel,
        status: venues.status,
      })
      .from(venues)
      .where(inArray(venues.id, wanted)),
  )
  return new Map(
    rows.map((r) => [
      r.venueId,
      { ...r, nameLabel: (r.nameLabel as GeneratedNameLabel | null) ?? null },
    ]),
  )
}
