import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { districtLabelOf } from '../domain/district'
import { rowsOf } from './tx'

/** What a card knows about its place: a directory venue, an address, both or neither. */
export type VenuePlace = { venueId: string | null; address: string | null }

/**
 * Short district labels of directory venues (ADR 0057), from public rows only: the venue's
 * address fact, else the ward its page was placed in (ADR 0043, 0047). A merged venue answers
 * with its canonical one. Venues without either are absent from the map.
 */
export async function venueDistricts(
  tx: Tx,
  venueIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(venueIds)]
  const out = new Map<string, string>()
  if (ids.length === 0) return out
  const rows = rowsOf<{ id: string; address: string | null; ward_name: string | null }>(
    await tx.execute(sql`
      select v.id, p.ward_name,
        (select f.value #>> '{}' from venue_facts f
          where f.venue_id = c.id and f.field = 'address'
          order by f.confidence desc, f.fact_key limit 1) as address
      from venues v
      join venues c on c.id = coalesce(v.merged_into_id, v.id) and c.publishable
      left join venue_pages p on p.venue_id = c.id
      where v.id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`),
  )
  for (const r of rows) {
    const label = districtLabelOf(r.address) ?? r.ward_name
    if (label) out.set(r.id, label)
  }
  return out
}

/**
 * District label per place, in order: what the poster's address says, else what the directory
 * knows about the venue, else null. One query at most.
 */
export async function placeDistricts(
  tx: Tx,
  places: readonly VenuePlace[],
): Promise<(string | null)[]> {
  const own = places.map((p) => districtLabelOf(p.address))
  const known = await venueDistricts(
    tx,
    places.flatMap((p, i) => (own[i] === null && p.venueId ? [p.venueId] : [])),
  )
  return places.map((p, i) => own[i] ?? (p.venueId ? (known.get(p.venueId) ?? null) : null))
}
