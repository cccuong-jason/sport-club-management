import 'server-only'
import { cache } from 'react'
import {
  DomainError,
  getGame,
  getOrganiserPaymentAccount,
  getTeamReputation,
  listMyGames,
  searchOpenFeed,
  searchOpenMatches,
  venueStatusesById,
  type ClubContext,
} from '@scm/core'
import {
  DISCOVERY_LIMITS,
  GAME_PLAYER_FORMATS,
  OpenFeedQuery,
  OpenMatchQuery,
  type GamePlayerFormat,
  type GameView,
  type HostReliability,
  type MyGameItem,
  type OrganiserPaymentAccountView,
  type PlaceState,
  type VenueStatus,
} from '@scm/contract'
import {
  fromGame,
  fromOpenMatch,
  type MatchCardData,
  type ViewerLevel,
} from '@/components/match/data'
import type { Captain } from '@/components/match/MatchCard'
import { getDb } from './db'
import { loadOwnCard } from './player'
import type { Session } from './session'

/*
 * Read models for the match cards (ADR 0051): games individual players join (ADR 0053), read as
 * the signed-in person, and match posts between clubs, read for the club the viewer runs.
 */

const DAY_MS = 86_400_000
const LIVE: readonly PlaceState[] = ['requested', 'confirmed', 'waitlisted', 'offered']

const notFoundAsNull = <T>(p: Promise<T>): Promise<T | null> =>
  p.catch((e: unknown) => {
    if (e instanceof DomainError && e.code === 'not_found') return null
    throw e
  })

/** One game as the caller sees it (ADR 0053), or null when it is not there for them. */
export const loadGame = cache(
  async (session: Session, gameId: string, shareToken?: string): Promise<GameView | null> =>
    notFoundAsNull(getGame(await getDb(), { userId: session.userId }, gameId, { shareToken })),
)

/** The caller's receiving account for priced games, or null before they set one. */
export const loadPaymentAccount = cache(
  async (session: Session): Promise<OrganiserPaymentAccountView | null> =>
    notFoundAsNull(getOrganiserPaymentAccount(await getDb(), { userId: session.userId })),
)

/** One page of `listMyGames`: a shorter list is the whole list. */
const MY_GAMES_PAGE = 100

/**
 * How the viewer does as an organiser (ADR 0057), read from any game of theirs, which carries it.
 * Someone who never organised is new; null when their games do not all fit one page and none of
 * those is their own, so nothing is claimed.
 */
export const loadHostRecord = cache(async (session: Session): Promise<HostReliability | null> => {
  const db = await getDb()
  const pages = await Promise.all(
    (['active', 'past'] as const).map((scope) =>
      listMyGames(db, { userId: session.userId }, { scope, limit: MY_GAMES_PAGE }),
    ),
  )
  const own = pages.flatMap((p) => p.items).find((i) => i.role === 'organiser')
  if (own) return own.game.hostReliability
  return pages.every((p) => p.items.length < MY_GAMES_PAGE) ? { kind: 'new' } : null
})

/** Trust status of the directory venues the items link to. */
async function venueStatuses(ids: (string | null)[]): Promise<Record<string, VenueStatus>> {
  const linked = ids.filter((id) => id !== null)
  const out: Record<string, VenueStatus> = {}
  if (linked.length === 0) return out
  for (const v of await venueStatusesById(await getDb(), linked)) out[v.venueId] = v.status
  return out
}

const loadListedGames = cache(async (session: Session) => {
  const db = await getDb()
  const user = { userId: session.userId }
  const [active, past] = await Promise.all([
    listMyGames(db, user, { scope: 'active' }),
    listMyGames(db, user, { scope: 'past', limit: 100 }),
  ])
  return { active: active.items, past: past.items }
})

/**
 * The viewer's games: upcoming ones, and those called off before their kick-off. `all` holds those
 * that are over too.
 */
export const loadMyGames = cache(
  async (session: Session, scope: 'ahead' | 'all' = 'ahead'): Promise<MyGameItem[]> => {
    const now = new Date()
    const { active, past } = await loadListedGames(session)
    const mine = (i: MyGameItem) =>
      i.role === 'organiser' || (i.myPlace !== null && LIVE.includes(i.myPlace.state))
    return [
      ...active.filter(mine),
      ...past.filter((i) =>
        scope === 'all' && new Date(i.game.startsAt) <= now
          ? mine(i) && i.game.status !== 'cancelled'
          : i.game.status === 'cancelled' && new Date(i.game.startsAt) > now,
      ),
    ]
  },
)

/**
 * The viewer's own level, once it is settled. Core rates skill from football and futsal matches
 * only (ADR 0039), so it says nothing about a badminton game.
 */
export async function viewerLevel(session: Session): Promise<ViewerLevel | null> {
  const level = (await loadOwnCard(session))?.level
  return level && !level.provisional ? { band: level.band, sports: ['football', 'futsal'] } : null
}

export type OpenGameList = {
  cards: MatchCardData[]
  /** False when more games exist than one page of a format holds. */
  complete: boolean
  hasLevel: boolean
}

/** Games individual players can join in the next `days` days, soonest first. */
export const loadJoinableGames = cache(
  async (session: Session, days: number): Promise<OpenGameList> => {
    const db = await getDb()
    const to = new Date(Date.now() + days * DAY_MS).toISOString()
    // One bounded read per format: the mixed feed would spend its page on match posts.
    const page = (format: GamePlayerFormat) =>
      searchOpenFeed(
        db,
        null,
        OpenFeedQuery.parse({ format, to, level: 'any', limit: DISCOVERY_LIMITS.pageMax }),
        { audience: 'signed_in' },
      )
    const [pages, mine, level] = await Promise.all([
      Promise.all(GAME_PLAYER_FORMATS.map(page)),
      loadMyGames(session),
      viewerLevel(session),
    ])
    const games = pages.flatMap((p) =>
      p.items.flatMap((i) => (i.kind === 'game' ? [i.game.game] : [])),
    )
    // A cut page hides later games of its format: stop the merged list where the first cut is.
    const cuts = pages.flatMap((p) => {
      const last = p.nextCursor ? p.items.at(-1) : undefined
      return last?.kind === 'game' ? [Date.parse(last.game.game.startsAt)] : []
    })
    const until = Math.min(...cuts, Infinity)
    const kept = games
      .filter((g) => Date.parse(g.startsAt) <= until)
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    const statuses = await venueStatuses(kept.map((g) => g.venue.venueId))
    const places = new Map(mine.map((i) => [i.game.id, i.myPlace?.state ?? null]))
    return {
      cards: kept
        // The viewer's own games are on their schedule, not in the list of games to join.
        .filter((g) => !places.has(g.id))
        .map((g) =>
          fromGame(g, {
            venueStatus: g.venue.venueId ? (statuses[g.venue.venueId] ?? null) : null,
            level,
          }),
        ),
      complete: cuts.length === 0,
      hasLevel: level !== null,
    }
  },
)

/**
 * The team the viewer runs: the active club when they are its admin, otherwise the first club
 * where they are. Match posts between clubs show only to such a captain.
 */
export function captainOf(session: Session): (Captain & { ctx: ClubContext }) | null {
  const runs = session.memberships.filter((m) => m.status === 'active' && m.role === 'admin')
  const club = runs.find((m) => m.clubId === session.ctx?.clubId) ?? runs[0]
  return club
    ? {
        clubId: club.clubId,
        name: club.clubName,
        ctx: { clubId: club.clubId, userId: session.userId, role: club.role },
      }
    : null
}

/** Match posts the captain's team could take in the next `days` days, soonest first. */
export const loadTeamMatches = cache(
  async (
    session: Session,
    days: number,
  ): Promise<{ cards: MatchCardData[]; complete: boolean }> => {
    const captain = captainOf(session)
    if (!captain) return { cards: [], complete: true }
    const db = await getDb()
    const [page, own] = await Promise.all([
      searchOpenMatches(
        db,
        captain.ctx,
        OpenMatchQuery.parse({
          level: 'any',
          to: new Date(Date.now() + days * DAY_MS).toISOString(),
          limit: DISCOVERY_LIMITS.pageMax,
        }),
      ),
      getTeamReputation(db, { userId: session.userId }, captain.clubId).catch((e: unknown) => {
        if (e instanceof DomainError) return null
        throw e
      }),
    ])
    // A provisional level spans almost every band, so it "fits" everything: a card only claims a
    // fit once the team has a settled level.
    const settled = own !== null && !own.level.provisional
    const statuses = await venueStatuses(page.items.map((i) => i.post.venue.venueId))
    return {
      cards: page.items.map((i) =>
        fromOpenMatch(
          settled ? i : { ...i, levelFit: null },
          i.post.venue.venueId ? (statuses[i.post.venue.venueId] ?? null) : null,
        ),
      ),
      complete: page.nextCursor === null,
    }
  },
)
