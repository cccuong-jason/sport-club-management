import {
  ExternalGame,
  ExternalGameQuery,
  type ExternalGameList,
  type ExternalGameView,
  type ProvinceId,
  type VenueSport,
} from '@scm/contract'
import { and, asc, eq, gt, inArray, lte, sql, type SQL } from 'drizzle-orm'
import { withCrawler } from '../crawler/role'
import type { Database } from '../db/client'
import { externalGames } from '../db/external-games-schema'
import { decodeCursor, encodeCursor, fingerprint } from '../discovery/domain/cursor'
import { DiscoveryError } from '../discovery/domain/errors'
import { withDiscoveryReader } from '../discovery/repository/tx'
import { DomainError } from '../domain/context'
import { venueDistricts } from '../venue-truth/repository/districts'
import { rowsOf } from '../venue-truth/repository/tx'
import { EXTERNAL_GAME_MAX_AGE_MINUTES } from './config'
import { matchGameVenue, type KnownVenue } from './domain'
import { externalGamesEnabled } from './switch'

/*
 * Games from other sites (ADR 0074). Global public data, so no ClubContext. The worker writes as
 * scm_crawler; everybody reads as scm_app, and only through listExternalGames, which asks the
 * switch first. No other query of ours touches this table.
 */

const VN_OFFSET_MS = 7 * 3_600_000
/** The instant with the clock of Asia/Ho_Chi_Minh, which has no daylight saving. */
const vnTime = (d: Date) =>
  new Date(d.getTime() + VN_OFFSET_MS).toISOString().replace(/\.\d+Z$/, '+07:00')

type Row = typeof externalGames.$inferSelect

const factsOf = (r: Row): ExternalGame => ({
  source: r.source,
  sourceName: r.sourceName,
  sourceUrl: r.sourceUrl,
  sport: r.sport as VenueSport,
  startsAt: vnTime(r.startsAt),
  endsAt: vnTime(r.endsAt),
  venueName: r.venueName,
  area: { ward: r.ward, district: r.district, province: r.province },
  level: r.level,
  price:
    r.priceMinVnd === null || r.priceMaxVnd === null
      ? null
      : { minVnd: r.priceMinVnd, maxVnd: r.priceMaxVnd },
  freePlaces: r.freePlaces,
})

/** The slug of a game's venue today: the canonical one after a merge, none when not public. */
const VENUE_SLUG = sql<string | null>`(
  select c.slug from venues v join venues c on c.id = coalesce(v.merged_into_id, v.id)
  where v.id = ${externalGames.venueId} and c.publishable)`

/** One page of open games, soonest first. Empty while the switch is off. */
export async function listExternalGames(
  db: Database,
  query: ExternalGameQuery,
  now: Date,
): Promise<ExternalGameList> {
  const parsed = ExternalGameQuery.safeParse(query)
  if (!parsed.success) throw new DomainError('validation_failed', 'Invalid query')
  const { cursor, limit, ...filters } = parsed.data
  const { sport, province, from, to } = filters
  if (to && Date.parse(to) <= (from ? Date.parse(from) : now.getTime())) {
    throw new DiscoveryError('invalid_time_window', '`to` must be after `from`')
  }
  const print = fingerprint(filters)
  const after = cursor ? decodeCursor(cursor, print, 'number').k : null
  if (after && Number.isNaN(new Date(after[0] as number).getTime())) {
    throw new DiscoveryError('invalid_cursor', 'Malformed cursor key')
  }
  if (!(await externalGamesEnabled(db))) return { items: [], nextCursor: null }

  const t = externalGames
  const where: (SQL | undefined)[] = [
    gt(t.startsAt, now),
    gt(t.readAt, new Date(now.getTime() - EXTERNAL_GAME_MAX_AGE_MINUTES * 60_000)),
    sport && eq(t.sport, sport),
    province && eq(t.provinceId, province),
    from ? sql`${t.startsAt} >= ${new Date(from).toISOString()}::timestamptz` : undefined,
    to ? sql`${t.startsAt} < ${new Date(to).toISOString()}::timestamptz` : undefined,
    after
      ? sql`(${t.startsAt}, ${t.id}) > (${new Date(after[0] as number).toISOString()}::timestamptz, ${after[1]}::uuid)`
      : undefined,
  ].map((c) => c || undefined)
  const rows = await withDiscoveryReader(db, (tx) =>
    tx
      .select({ game: t, venueSlug: VENUE_SLUG })
      .from(t)
      .where(and(...where))
      .orderBy(asc(t.startsAt), asc(t.id))
      .limit(limit + 1),
  )
  const page = rows.slice(0, limit)
  const last = page.at(-1)?.game
  return {
    items: page.map(({ game, venueSlug }): ExternalGameView => ({
      id: game.id,
      ...factsOf(game),
      venueSlug,
      readAt: vnTime(game.readAt),
    })),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor({ f: print, a: now.getTime(), k: [last.startsAt.getTime(), last.id] })
        : null,
  }
}

// --- the worker ----------------------------------------------------------------------------

/** Games of a source that have not started, the longest unchecked first. */
export async function knownExternalGames(
  db: Database,
  source: string,
  now: Date,
): Promise<ExternalGame[]> {
  const rows = await withCrawler(db, (tx) =>
    tx
      .select()
      .from(externalGames)
      .where(and(eq(externalGames.source, source), gt(externalGames.startsAt, now)))
      .orderBy(asc(externalGames.readAt), asc(externalGames.startsAt)),
  )
  return rows.map(factsOf)
}

/** A game to store, with what we worked out about its place. */
export type PlacedExternalGame = {
  game: ExternalGame
  provinceId: ProvinceId | null
  venueId: string | null
}

/**
 * Stores what one run learned: games it saw open, and the URLs the source said are not open any
 * more. A game in neither list is left as it is, and ages out of the route on its own.
 */
export async function saveExternalGames(
  db: Database,
  run: {
    source: string
    games: readonly PlacedExternalGame[]
    gone: readonly string[]
    readAt: Date
  },
): Promise<{ saved: number; gone: number }> {
  // The strict schema once more, right before the table: an extra key is an error.
  const values = run.games.map(({ game, provinceId, venueId }) => {
    const g = ExternalGame.parse(game)
    if (g.source !== run.source) throw new DomainError('validation_failed', 'Another source')
    return {
      source: g.source,
      sourceName: g.sourceName,
      sourceUrl: g.sourceUrl,
      sport: g.sport,
      startsAt: new Date(g.startsAt),
      endsAt: new Date(g.endsAt),
      venueName: g.venueName,
      ward: g.area.ward,
      district: g.area.district,
      province: g.area.province,
      provinceId,
      level: g.level,
      priceMinVnd: g.price?.minVnd ?? null,
      priceMaxVnd: g.price?.maxVnd ?? null,
      freePlaces: g.freePlaces,
      venueId,
      readAt: run.readAt,
    }
  })
  return withCrawler(db, async (tx) => {
    for (const v of values) {
      await tx
        .insert(externalGames)
        .values(v)
        .onConflictDoUpdate({ target: externalGames.sourceUrl, set: v })
    }
    const gone = run.gone.length
      ? await tx
          .delete(externalGames)
          .where(
            and(
              eq(externalGames.source, run.source),
              inArray(externalGames.sourceUrl, [...run.gone]),
            ),
          )
          .returning({ id: externalGames.id })
      : []
    return { saved: values.length, gone: gone.length }
  })
}

/** Deletes the games that are over. */
export async function deleteEndedExternalGames(db: Database, now: Date): Promise<number> {
  const rows = await withCrawler(db, (tx) =>
    tx
      .delete(externalGames)
      .where(lte(externalGames.endsAt, now))
      .returning({ id: externalGames.id }),
  )
  return rows.length
}

/**
 * Our venue of each game, by source URL: only sure matches (matchGameVenue), and only among the
 * public venues we have placed in the game's own province.
 */
export async function matchExternalGameVenues(
  db: Database,
  games: readonly { game: ExternalGame; provinceId: ProvinceId | null }[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const named = games.filter((g) => g.game.venueName && g.provinceId)
  for (const provinceId of new Set(named.map((g) => g.provinceId!))) {
    const known = await publicVenuesOf(db, provinceId)
    const ids = new Map(known.map((v) => [v.slug, v.id]))
    for (const { game } of named.filter((g) => g.provinceId === provinceId)) {
      const r = matchGameVenue(game, known)
      if (r.outcome === 'matched') out.set(game.sourceUrl, ids.get(r.match.slug)!)
    }
  }
  return out
}

async function publicVenuesOf(
  db: Database,
  provinceId: ProvinceId,
): Promise<(KnownVenue & { id: string })[]> {
  return withDiscoveryReader(db, async (tx) => {
    const rows = rowsOf<{ id: string; slug: string; name: string; sports: unknown }>(
      await tx.execute(sql`
        select v.id, v.slug, s.name, to_json(s.sports) as sports
        from venue_search s
        join venues v on v.id = s.venue_id and v.publishable and v.merged_into_id is null
        join venue_pages p on p.venue_id = v.id and p.province_id = ${provinceId}
        where s.name <> ''`),
    )
    const districts = await venueDistricts(
      tx,
      rows.map((r) => r.id),
    )
    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      district: districts.get(r.id) ?? null,
      sports: (typeof r.sports === 'string' ? JSON.parse(r.sports) : r.sports) as VenueSport[],
    }))
  })
}
