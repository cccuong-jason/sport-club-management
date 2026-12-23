import type { HostReliability } from '@scm/contract'
import type { TrustKey } from '@/components/match/parts'
import type { HeldState } from '@/components/games/JoinedAction'
import type { JoinOutcome } from '@/components/games/quick-join'
import type { JoinButtonProps } from '@/components/match/JoinButton'

/*
 * The Games list as a stack of sport cards (ADR 0060): the plain data one game needs, built on
 * the server (lib/server/games-deck.ts), and the pure rules of the stack. Isomorphic.
 */

export type LevelKind = 'any' | 'fits' | 'above' | 'below' | 'range'

/** How a game's level sits next to the viewer's: what the level chip says and draws. */
export function levelKind(g: {
  levelMin: number
  levelMax: number
  levelGap: number | null
}): LevelKind {
  if (g.levelMin <= 1 && g.levelMax >= 5) return 'any'
  if (g.levelGap === null) return 'range'
  return g.levelGap === 0 ? 'fits' : g.levelGap > 0 ? 'above' : 'below'
}

export type DeckGame = {
  id: string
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
  venue: string
  trust: TrustKey | null
  /** Who runs it: the organiser's public name, or the club. */
  host: string
  /** The host's given name, or the club: under a circle on the rail. */
  hostShort: string
  /** Places and how many are taken; null for a match between teams (no head count there). */
  capacity: number | null
  taken: number
  waitlisted: number
  /** "Doubles", "7-a-side". */
  format: string
  /** "96% on time", "New here"; the kind picks the chip's icon. */
  reliability: { kind: HostReliability['kind']; label: string }
  /** The level next to the viewer's own when it is known, else the game's range. */
  level: { kind: LevelKind; label: string }
  /** What ends the search or how long is left: "Full", "1h20 left"; `dot` closes soon. */
  status: { label: string; dot?: boolean } | null
  myPlace: HeldState | null
  /** The viewer runs it: no join action. */
  hosting: boolean
  href: string | null
  /** The game in words, for screen readers. */
  name: string
  /** Null when there is nothing the viewer can do. */
  action: JoinButtonProps | null
  /**
   * The other players' given names: filled only for a game the viewer is in or runs, from their
   * own view of it (core's buildGameView). Never from the public feed, which has no names.
   */
  mates: string[]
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

/** A game right after a join, before the server has drawn it again: the viewer holds a place. */
export function withJoin(g: DeckGame, outcome: JoinOutcome | null | undefined): DeckGame {
  if (!outcome || g.myPlace) return g
  return {
    ...g,
    myPlace: outcome,
    taken: g.taken + (outcome === 'confirmed' ? 1 : 0),
    waitlisted: g.waitlisted + (outcome === 'waitlisted' ? 1 : 0),
  }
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

/** Places still free; null for a match between teams. */
export const freePlaces = (g: Pick<DeckGame, 'capacity' | 'taken'>) =>
  g.capacity === null ? null : Math.max(0, g.capacity - g.taken)
