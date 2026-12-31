import type { GameAmenity } from '@scm/contract'
import type { ReactNode } from 'react'

/*
 * The Games list (ADR 0060): what one game needs, built on the server
 * (lib/server/games-deck.tsx), and the pure rules of the stack and the rail. Isomorphic.
 */

export type DeckGame = {
  id: string
  /** A game individual players join, or a match post between teams. */
  kind: 'game' | 'match'
  sport: string
  venueId: string | null
  /** Null for a game with no position: it is listed apart. */
  at: { lat: number; lng: number } | null
  startsAt: string
  /** "19:30". */
  time: string
  /** "Today", "Tomorrow", "Sat 26/12". */
  day: string
  today: boolean
  /** Who runs it: the organiser's public name, or the club. */
  host: string
  /** The host's given name, or the club: under a circle on the rail. */
  hostShort: string
  /** Places; null for a match between teams, or when nobody said how many. */
  capacity: number | null
  taken: number
  /** What the organiser said is there. */
  amenities: readonly GameAmenity[]
  /** The game in words, for a browser without JavaScript. */
  plain: { name: string; venue: string; href: string | null }
  /** The game's row in a list (`GameRow`): what kind of game, and when it ends. */
  row: { kind: string; until: string }
  /** The game on its court (ADR 0079), drawn by the server with its action. */
  card: ReactNode
  /** The card's action alone, for the bar under the cards. */
  action: ReactNode
}

export type SportCount = { sport: string; count: number }

/** One card of the stack: a sport, its games soonest first, and how many there are in all. */
export type DeckStack = {
  sport: string
  games: DeckGame[]
  /** From the pins, so it also counts games the list has not loaded. */
  count: number
}

const byStart = (a: DeckGame, b: DeckGame) =>
  Date.parse(a.startsAt) - Date.parse(b.startsAt) || (a.id < b.id ? -1 : 1)

/** The games by sport, the sport with most games first (then the soonest). */
export function deckStacks(games: readonly DeckGame[], counts: readonly SportCount[]): DeckStack[] {
  const bySport = new Map<string, DeckGame[]>(counts.map((c) => [c.sport, []]))
  for (const g of games) bySport.set(g.sport, [...(bySport.get(g.sport) ?? []), g])
  const count = new Map(counts.map((c) => [c.sport, c.count]))
  const first = (s: DeckStack) => (s.games[0] ? Date.parse(s.games[0].startsAt) : Infinity)
  return [...bySport]
    .map(([sport, list]) => ({
      sport,
      games: list.sort(byStart),
      count: Math.max(count.get(sport) ?? 0, list.length),
    }))
    .filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count || first(a) - first(b) || (a.sport < b.sport ? -1 : 1))
}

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

export type RailStop = {
  key: string
  time: string
  /** The day, on its first stop when it is not today. */
  day: string | null
  /** Time and day in words, for screen readers. */
  label: string
  games: DeckGame[]
}

/** The rail's stops: one per kick-off time, the games in the order given. */
export function railStops(games: readonly DeckGame[]): RailStop[] {
  const stops: RailStop[] = []
  let day: string | null = null
  for (const g of games) {
    const last = stops.at(-1)
    if (last?.key === g.startsAt) {
      last.games.push(g)
      continue
    }
    stops.push({
      key: g.startsAt,
      time: g.time,
      day: g.today || g.day === day ? null : g.day,
      label: g.today ? g.time : `${g.time}, ${g.day}`,
      games: [g],
    })
    day = g.day
  }
  return stops
}

/** The arcs of a ring with one segment per place, clockwise from the top (viewBox 52 x 52). */
export function ringSegments(places: number): string[] {
  const step = (2 * Math.PI) / places
  const gap = Math.min(places > 6 ? 0.09 : 0.13, step / 4)
  const at = (a: number) =>
    `${(26 + 23 * Math.cos(a)).toFixed(1)} ${(26 + 23 * Math.sin(a)).toFixed(1)}`
  return Array.from({ length: places }, (_, i) => {
    const from = i * step - Math.PI / 2 + gap
    const to = (i + 1) * step - Math.PI / 2 - gap
    return `M${at(from)}A23 23 0 ${to - from > Math.PI ? 1 : 0} 1 ${at(to)}`
  })
}
