import 'server-only'
import type { PlaceState } from '@scm/contract'
import { venueStatusesById } from '@scm/core'
import { cache } from 'react'
import { fromGame, type MatchCardData } from '@/components/match/data'
import { getDb } from './db'
import { loadJoinableGames, loadMyGames, type OpenGameList } from './games'
import { loadOwnCard } from './player'
import type { Session } from './session'

/*
 * The Games feed (owner decision, 23 Dec 2026): the games a player can join, plus the ones they
 * already hold a place in (public ones, as the feed lists), each in its place by kick-off, until
 * it starts. A quick join then leaves the card where it was, showing "You're in" and a link to
 * the game page, where leaving is (ADR 0053). Home's list of games to join keeps #51's rule
 * (own games are on the week).
 */

/** Places that keep a game on the viewer's feed: in, offered, waiting, asked. */
export const HELD: readonly PlaceState[] = ['confirmed', 'offered', 'waitlisted', 'requested']

export const loadGamesFeed = cache(
  async (session: Session, days: number): Promise<OpenGameList> => {
    const [list, mine, own] = await Promise.all([
      loadJoinableGames(session, days),
      loadMyGames(session),
      loadOwnCard(session),
    ])
    const now = Date.now()
    const until = now + days * 86_400_000
    // A cut list stops at its last card: a held game after it would jump the gap.
    const last = list.complete ? Infinity : (list.cards.at(-1)?.startsAt.getTime() ?? -Infinity)
    const listed = new Set(list.cards.map((c) => c.id))
    const held = mine.filter(({ game, myPlace }) => {
      const start = Date.parse(game.startsAt)
      return (
        myPlace !== null &&
        HELD.includes(myPlace.state) &&
        game.status !== 'cancelled' &&
        // Only a game the feed lists stays in it; an unlisted one is reached by its link.
        game.visibility === 'public' &&
        !listed.has(game.id) &&
        start > now &&
        start <= Math.min(until, last)
      )
    })
    if (held.length === 0) return list

    const linked = held.flatMap(({ game }) => (game.venue.venueId ? [game.venue.venueId] : []))
    const statuses = new Map(
      (linked.length ? await venueStatusesById(await getDb(), linked) : []).map((v) => [
        v.venueId,
        v.status,
      ]),
    )
    const level =
      own?.level && !own.level.provisional
        ? { band: own.level.band, sports: ['football', 'futsal'] }
        : null
    const cards: MatchCardData[] = held.map(({ game, myPlace }) =>
      fromGame(game, {
        venueStatus: game.venue.venueId ? (statuses.get(game.venue.venueId) ?? null) : null,
        level,
        myPlace: myPlace?.state ?? null,
      }),
    )
    return {
      ...list,
      cards: [...list.cards, ...cards].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()),
    }
  },
)
