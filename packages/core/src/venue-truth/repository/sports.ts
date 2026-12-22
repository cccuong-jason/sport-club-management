import { sql, type SQL } from 'drizzle-orm'

/*
 * The sports of venues in SQL: the same rule as venueSportsOf() in ../domain/sports.ts.
 */

/** Rows (venue_id, sport) for the venues of `venues` (a relation with a venue_id column). */
export function sportsSql(venues: SQL): SQL {
  return sql`(
    select f.venue_id, split_part(f.fact_key, '|', 1) as sport
      from venue_facts f join ${venues} on x.venue_id = f.venue_id
      where f.field::text = 'sport'
    union
    select f.venue_id, coalesce(f.value->>'sport', 'football')
      from venue_facts f join ${venues} on x.venue_id = f.venue_id
      where f.field::text = 'price'
    union
    select f.venue_id, 'football'
      from venue_facts f join ${venues} on x.venue_id = f.venue_id
      where f.field::text = 'pitch_types'
    union
    select x.venue_id, 'football' from ${venues}
      where not exists (select 1 from venue_facts f
        where f.venue_id = x.venue_id and f.field::text in ('sport', 'price', 'pitch_types'))
  )`
}

/** True for a venue that offers `sport`; `venueId` is a column reference. */
export function offersSportSql(venueId: SQL, sport: string): SQL {
  const stated = sql`exists (select 1 from venue_facts f where f.venue_id = ${venueId} and (
    (f.field::text = 'sport' and split_part(f.fact_key, '|', 1) = ${sport})
    or (f.field::text = 'price' and coalesce(f.value->>'sport', 'football') = ${sport})
    or (f.field::text = 'pitch_types' and ${sport} = 'football')))`
  if (sport !== 'football') return stated
  return sql`(${stated} or not exists (select 1 from venue_facts f
    where f.venue_id = ${venueId} and f.field::text in ('sport', 'price', 'pitch_types')))`
}

/** Football or futsal: the venues the football pages (ADR 0043) are about. */
export const isFootballVenueSql = (venueId: SQL): SQL =>
  sql`(${offersSportSql(venueId, 'football')} or ${offersSportSql(venueId, 'futsal')})`
