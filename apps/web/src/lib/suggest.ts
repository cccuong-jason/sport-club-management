import { distanceKm, type Point } from './distance'

/*
 * The games Home suggests (ADR 0062): the best fit large, three more as rows. The server gives a short list of games with a place;
 * the choice is made on the device, because only the device knows where the player is. Pure.
 */

export const SUGGESTED = 4

export type Candidate = {
  id: string
  sport: string
  /** Bands from the player's level to the game's; null while unknown. */
  levelGap: number | null
  at: Point | null
  /** Days from now to kick-off. */
  inDays: number
  /** The player holds a place in it. */
  held: boolean
}

/**
 * How badly a game fits, in "kilometres": another sport weighs like 30 km, a level off by one
 * like 5, a day later like 1. A distance or a level nobody knows costs a little, and is never
 * claimed on the card. Beyond 40 km further away makes no difference.
 */
export function misfit(g: Candidate, sports: readonly string[], from: Point | null): number {
  const sport = sports.length === 0 || sports.includes(g.sport) ? 0 : 30
  const level = g.levelGap === null ? 2 : Math.abs(g.levelGap) * 5
  const away = !from ? 0 : g.at ? Math.min(40, distanceKm(from, g.at)) : 15
  return sport + level + away + g.inDays
}

/**
 * At most four, the best fit first. A game the player just joined here (`kept`) stays where it
 * was, so its last shirt is seen to fill; other games they hold a place in are not suggested.
 */
export function suggest<G extends Candidate>(
  games: readonly G[],
  {
    sports,
    from,
    kept,
  }: { sports: readonly string[]; from: Point | null; kept: readonly string[] },
): G[] {
  const cost = new Map(games.map((g) => [g, misfit(g, sports, from)]))
  const best = games
    .filter((g) => !g.held)
    .sort((a, b) => cost.get(a)! - cost.get(b)! || a.inDays - b.inDays)
  const out = best.slice(0, SUGGESTED)
  kept.forEach((id, place) => {
    const joined = games.find((g) => g.held && g.id === id)
    if (joined) out.splice(place, 0, joined)
  })
  return out.slice(0, SUGGESTED)
}
