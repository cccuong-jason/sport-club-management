import { VenueSearchQuery, type PublicStats } from '@scm/contract'
import { sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { planVenueSearch } from '../discovery/repository/venue-search'
import { withDiscoveryReader } from '../discovery/repository/tx'
import { withPlayerStats } from '../player-card/repository/tx'
import { rowsOf } from '../venue-truth/repository/tx'

/*
 * What the whole product has, as three counts (ADR 0085). Public: no name, id, place or club leaves here.
 *
 * A finished game: not cancelled, its end is past, and at least two people were in it. In a game that people join
 * one by one these are the confirmed places (a no-show was not in it, the organiser only with a place of their own).
 * In a match between two clubs it is the two who agreed on it; one person who runs both clubs is not two people.
 * The stored status alone does not do: the sweeper writes `played` some time after the end.
 */

/** The venue statuses the map shows when nobody filters it; the box does not matter here. */
const SHOWN = planVenueSearch(
  VenueSearchQuery.parse({ minLat: 10, minLng: 106, maxLat: 10.1, maxLng: 106.1 }),
).statuses

export async function getPublicStats(db: Database, now: Date = new Date()): Promise<PublicStats> {
  const at = sql`${now.toISOString()}::timestamptz`
  const [games, rest] = await Promise.all([
    withPlayerStats(db, async (tx) =>
      rowsOf<{ n: number }>(
        await tx.execute(sql`
          select (
            select count(*) from games g
            where g.status <> 'cancelled' and g.ends_at <= ${at} and exists (
              select 1 from game_places p where p.game_id = g.id and p.state = 'confirmed' offset 1
            )
          )::int + (
            select count(*) from match_posts m
            where m.status in ('confirmed', 'played') and m.ends_at <= ${at}
              and m.guest_club_id is not null and (m.created_by = m.accepted_by) is not true
          )::int as n`),
      ),
    ),
    withDiscoveryReader(db, async (tx) =>
      rowsOf<{ venues: number; provinces: number }>(
        await tx.execute(sql`
          select (
            select count(*)::int from venue_search where status in (${sql.join(
              SHOWN.map((s) => sql`${s}`),
              sql`, `,
            )})
          ) as venues,
          (select count(*)::int from map_areas where kind = 'province') as provinces`),
      ),
    ),
  ])
  return {
    gamesFinished: Number(games[0]!.n),
    venues: Number(rest[0]!.venues),
    provinces: Number(rest[0]!.provinces),
  }
}
