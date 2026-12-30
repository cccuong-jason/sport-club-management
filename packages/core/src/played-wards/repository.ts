import {
  PLAYED_GAMES_MAX,
  PlayedGamesQuery,
  type PlayedGame,
  type PlayedGameList,
  type PlayedWards,
} from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import { areasByCode } from '../areas'
import type { Database, Tx } from '../db/client'
import { DomainError, type UserContext } from '../domain/context'
import { withPlayerStats } from '../player-card/repository/tx'
import { rowsOf } from '../venue-truth/repository/tx'

/*
 * Wards played (ADR 0077). A game counts when it took place with the person there, by the facts
 * the player card counts (ADR 0039, 0053): a confirmed place in a played game, or `played` on a
 * confirmed roster of a played match. Signing up, a no-show and a cancelled game are not playing.
 *
 * Wards say where a person lives. These reads cross clubs, so they run as scm_player_stats, and
 * every query is about the one person it is given.
 */

/**
 * The person's games with the unit each stands in: where the venue is now (the canonical one after
 * a merge), else the position kept on the game. Null outside every outline, or with no position.
 */
const played = (userId: string): SQL => sql`
  played as (
    select 'game' as kind, g.id, null::uuid as club_id, g.sport, g.starts_at, g.venue_name,
      g.venue_id, g.venue_lat, g.venue_lng
    from game_places p join games g on g.id = p.game_id
    where p.user_id = ${userId}::uuid and p.state = 'confirmed' and g.status = 'played'
    union all
    select 'match', m.id, e.club_id, m.sport, m.starts_at, m.venue_name,
      m.venue_id, m.venue_lat, m.venue_lng
    from match_roster_entries e
    join match_rosters r on r.match_id = e.match_id and r.side = e.side and r.status = 'confirmed'
    join match_posts m on m.id = e.match_id and m.status = 'played'
    where e.user_id = ${userId}::uuid and e.attendance = 'played'
  ), placed as (
    select p.*, (
      select min(a.code) from map_areas a
      where a.kind <> 'province' and ST_Covers(a.outline, coalesce(c.location::geometry,
        ST_SetSRID(ST_MakePoint(p.venue_lng, p.venue_lat), 4326)))
    ) as ward
    from played p
    left join venues v on v.id = p.venue_id
    left join venues c on c.id = coalesce(v.merged_into_id, v.id)
  )`

export type PlayedWardCounts = {
  /** `wardId` is the unit's GSO code (ADR 0067). Most games first, then by code. */
  wards: { wardId: string; games: number }[]
  /** Games at a place nobody can tell the ward of; all of them while `map_areas` is empty. */
  withoutWard: number
}

/**
 * How many games the person played in each ward. For any code that needs the count: it opens no
 * transaction and must run in one of `withPlayerStats`.
 */
export async function loadPlayedWards(tx: Tx, userId: string): Promise<PlayedWardCounts> {
  const rows = rowsOf<{ ward: string | null; games: number | string }>(
    await tx.execute(sql`
      with ${played(userId)}
      select ward, count(*)::int as games from placed group by ward order by games desc, ward`),
  )
  return {
    wards: rows.flatMap((r) => (r.ward ? [{ wardId: r.ward, games: Number(r.games) }] : [])),
    withoutWard: Number(rows.find((r) => r.ward === null)?.games ?? 0),
  }
}

/** The caller's own wards, with names and drawings. Never for anybody else: nothing takes an id. */
export async function getPlayedWards(db: Database, user: UserContext): Promise<PlayedWards> {
  const { wards, withoutWard } = await withPlayerStats(db, (tx) => loadPlayedWards(tx, user.userId))
  const areas = await areasByCode(
    db,
    wards.map((w) => w.wardId),
  )
  // The outlines may be replaced between the two reads: a code that went away has no name.
  const named = wards.flatMap((w) => {
    const area = areas.get(w.wardId)
    return area ? [{ ...area, games: w.games }] : []
  })
  const games = wards.reduce((n, w) => n + w.games, withoutWard)
  return { wards: named, games, withoutWard: games - named.reduce((n, w) => n + w.games, 0) }
}

/** The caller's games in one ward (or those without one), latest first. */
export async function listPlayedGames(
  db: Database,
  user: UserContext,
  query: PlayedGamesQuery,
): Promise<PlayedGameList> {
  const q = PlayedGamesQuery.safeParse(query)
  if (!q.success) throw new DomainError('validation_failed', 'Expected a ward code or none')
  const ward = q.data.ward === 'none' ? sql`ward is null` : sql`ward = ${q.data.ward}`
  type Row = Omit<PlayedGame, 'startsAt' | 'clubId' | 'venueName'> & {
    club_id: string | null
    starts_at: Date | string
    venue_name: string
  }
  const rows = await withPlayerStats(db, async (tx) =>
    rowsOf<Row>(
      await tx.execute(sql`
        with ${played(user.userId)}
        select kind, id, club_id, sport, starts_at, venue_name from placed
        where ${ward} order by starts_at desc, id desc limit ${PLAYED_GAMES_MAX + 1}`),
    ),
  )
  return {
    items: rows.slice(0, PLAYED_GAMES_MAX).map((r) => ({
      kind: r.kind,
      id: r.id,
      clubId: r.club_id,
      sport: r.sport,
      startsAt: new Date(r.starts_at).toISOString(),
      venueName: r.venue_name,
    })),
    more: rows.length > PLAYED_GAMES_MAX,
  }
}
