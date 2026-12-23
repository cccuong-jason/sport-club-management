import { distanceKm, type Point } from './distance'

/*
 * What Home's map shows (ADR 0059): the selected day's games around the player. Pure, and run in
 * the browser, because the player's position never leaves it.
 */

/** Around the player: about half an hour on a motorbike. */
export const NEAR_KM = 10

export const near = (from: Point, to: Point) => distanceKm(from, to) <= NEAR_KM

export type Placed = { id: string; at: Point }
export type Place<G extends Placed> = { key: string; at: Point; games: G[] }

/** Games grouped by pitch (about 10 m), in the order they come: soonest first. */
export function placesOf<G extends Placed>(games: readonly G[]): Place<G>[] {
  const out = new Map<string, Place<G>>()
  for (const g of games) {
    const key = `${g.at.lat.toFixed(4)},${g.at.lng.toFixed(4)}`
    const place = out.get(key)
    if (place) place.games.push(g)
    else out.set(key, { key, at: g.at, games: [g] })
  }
  return [...out.values()]
}

export type Frame = { sw: Point; ne: Point }

/**
 * The view to open with: the games near the centre, else the soonest game wherever it is, else
 * the centre alone. A known position is always in it.
 */
export function frameOf(centre: Point, me: Point | null, games: readonly Placed[]): Frame {
  const close = games.filter((g) => near(centre, g.at)).map((g) => g.at)
  const seen = close.length > 0 ? close : games.slice(0, 1).map((g) => g.at)
  const points = seen.length > 0 ? (me && close.length > 0 ? [...seen, me] : seen) : [centre]
  const lats = points.map((p) => p.lat)
  const lngs = points.map((p) => p.lng)
  return {
    sw: { lat: Math.min(...lats), lng: Math.min(...lngs) },
    ne: { lat: Math.max(...lats), lng: Math.max(...lngs) },
  }
}
