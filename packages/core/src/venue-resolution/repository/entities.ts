import type { LocationValue } from '@scm/contract'
import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { rowsOf } from '../../venue-truth/repository/tx'
import type { MatchEntity } from '../domain'

type ObsRow = { eid: string; field: string; value: unknown }
type FamilyRow = { eid: string; family: string }
type VenueRow = {
  id: string
  name: string
  location: unknown
  lat: number | null
  lng: number | null
}

const ENTITY_FIELDS = sql`('name', 'phone', 'zalo', 'website', 'pitch_types', 'pitch_count', 'address')`

/**
 * Match entities of venues: every distinct name, number, website, address, pitch type and count any
 * source gave the venue or a venue merged into it, its location fact (with the accuracy and
 * geocode level) or cached pin, and the families of its references. `ids` limits it to some
 * venues (ingest, label snapshots); without it every live venue is loaded (the dedupe job).
 */
export async function loadMatchEntities(tx: Tx, ids?: readonly string[]): Promise<MatchEntity[]> {
  if (ids && ids.length === 0) return []
  const list = ids
    ? sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )
    : null
  // Whose an observation counts for: the venue itself when it was asked for by id (also a
  // merged one, for label snapshots), otherwise its canonical venue.
  const eid = list
    ? sql`case when v.id in (${list}) then v.id else coalesce(v.merged_into_id, v.id) end`
    : sql`coalesce(v.merged_into_id, v.id)`
  const only = list ? sql`and ${eid} in (${list})` : sql``
  const venuesOnly = list ? sql`v.id in (${list})` : sql`v.merged_into_id is null`
  const venueRows = rowsOf<VenueRow>(
    await tx.execute(sql`
      select v.id, case when v.name_source = 'generated' then '' else v.display_name end as name,
        f.value as location,
        ST_Y(v.location::geometry) as lat, ST_X(v.location::geometry) as lng
      from venues v
      left join venue_facts f on f.venue_id = v.id and f.field = 'location' and f.fact_key = ''
      where ${venuesOnly}
      order by v.id`),
  )
  const obs = rowsOf<ObsRow>(
    await tx.execute(sql`
      select distinct ${eid} as eid, o.field::text as field, o.value
      from observations o join venues v on v.id = o.venue_id
      where o.field in ${ENTITY_FIELDS} ${only}`),
  )
  const families = rowsOf<FamilyRow>(
    await tx.execute(sql`
      select distinct ${eid} as eid, s.source_family as family
      from venue_sources s join venues v on v.id = s.venue_id
      where true ${only}`),
  )

  type Mutable = MatchEntity & {
    names: string[]
    phones: string[]
    pitchTypes: string[]
    addresses: string[]
    websites: string[]
    sourceFamilies: string[]
    pitchCounts: number[]
  }
  const byId = new Map<string, Mutable>()
  for (const v of venueRows) {
    const fact = v.location as LocationValue | null
    const location = fact
      ? {
          lat: fact.lat,
          lng: fact.lng,
          accuracyM: fact.accuracyM ?? null,
          method: fact.method,
          level: fact.level,
        }
      : v.lat !== null && v.lng !== null
        ? { lat: Number(v.lat), lng: Number(v.lng), accuracyM: null }
        : null
    byId.set(v.id, {
      id: v.id,
      // A generated label is never name evidence (ADR 0040): an unnamed venue has no name.
      names: v.name ? [v.name] : [],
      phones: [],
      location,
      pitchTypes: [],
      addresses: [],
      websites: [],
      sourceFamilies: [],
      pitchCounts: [],
    })
  }
  for (const o of obs) {
    const e = byId.get(o.eid)
    if (!e) continue
    if (o.field === 'name' && typeof o.value === 'string' && !e.names.includes(o.value)) {
      e.names.push(o.value)
    } else if ((o.field === 'phone' || o.field === 'zalo') && typeof o.value === 'string') {
      e.phones.push(o.value)
    } else if (o.field === 'website' && typeof o.value === 'string') e.websites.push(o.value)
    else if (o.field === 'address' && typeof o.value === 'string') e.addresses.push(o.value)
    else if (o.field === 'pitch_types' && Array.isArray(o.value)) {
      for (const p of o.value) if (!e.pitchTypes.includes(String(p))) e.pitchTypes.push(String(p))
    } else if (o.field === 'pitch_count' && typeof o.value === 'number') {
      if (!e.pitchCounts.includes(o.value)) e.pitchCounts.push(o.value)
    }
  }
  for (const f of families) byId.get(f.eid)?.sourceFamilies.push(f.family)
  return [...byId.values()]
}
