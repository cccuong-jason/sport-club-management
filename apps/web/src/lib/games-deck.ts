import type { GameAmenity } from '@scm/contract'
import type { ReactNode } from 'react'

/*
 * The list of Find a game: what one game needs, built on the server (lib/server/games-deck.tsx), and the
 * pure rules of the list. Isomorphic.
 */

export type DeckGame = {
  id: string
  /** A game individual players join, or a match post between teams. */
  kind: 'game' | 'match'
  sport: string
  sportName: string
  venueId: string | null
  /** Null for a game with no position: it is listed apart. */
  at: { lat: number; lng: number } | null
  startsAt: string
  /** "19:30". */
  time: string
  /** "Saturday 02/01". */
  date: string
  title: string
  /** How it stands, on the right of its row: "7 places left", "You're in". */
  left: string
  /** Whether it still has a place (a match between teams: is still open). */
  free: boolean
  /** It waits for the viewer's yes: the words that say so. */
  waiting?: string
  /** What the organiser said is there. */
  amenities: readonly GameAmenity[]
  /** The game in words, for a browser without JavaScript. */
  plain: { name: string; venue: string; href: string | null }
  /** The game opened in the list (`OpenGame`), drawn by the server. */
  open: ReactNode
  /** Its action alone, for the way to the pitch. */
  action: ReactNode
}

export type SportCount = { sport: string; count: number }

/** Soonest first; two at one hour keep one order. */
export const byStart = (a: DeckGame, b: DeckGame) =>
  Date.parse(a.startsAt) - Date.parse(b.startsAt) || (a.id < b.id ? -1 : 1)

/** The game open before one is asked for: the soonest with a place left; all full, the soonest. */
export const openAtStart = <G extends Pick<DeckGame, 'free'>>(listed: readonly G[]) =>
  listed.find((g) => g.free) ?? listed[0]

/** Per-sport counts of several places added up, most first. */
export function addCounts(lists: readonly (readonly SportCount[])[]): SportCount[] {
  const sum = new Map<string, number>()
  for (const { sport, count } of lists.flat()) sum.set(sport, (sum.get(sport) ?? 0) + count)
  return [...sum]
    .map(([sport, count]) => ({ sport, count }))
    .sort((a, b) => b.count - a.count || (a.sport < b.sport ? -1 : 1))
}

/** Two lists as one, each game once; the first list's copy wins (it is the fresher one). */
export function mergeGames(fresh: readonly DeckGame[], more: readonly DeckGame[]): DeckGame[] {
  const seen = new Set(fresh.map((g) => g.id))
  return [...fresh, ...more.filter((g) => !seen.has(g.id))]
}
