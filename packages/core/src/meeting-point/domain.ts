import { MEETING_LIMITS } from '@scm/contract'

/*
 * Which venue is fair (ADR 0075): the one where the person who travels longest travels least, then
 * the lowest total. Pure functions; the caller brings the venues and the trips.
 */

export type Point = { lat: number; lng: number }

const EARTH_M = 6_371_000
const rad = (deg: number) => (deg * Math.PI) / 180

/** Metres in a straight line (haversine). */
export function straightM(a: Point, b: Point): number {
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The greatest distance between any two people. */
export function apartM(starts: readonly Point[]): number {
  let max = 0
  starts.forEach((a, i) => {
    for (const b of starts.slice(i + 1)) max = Math.max(max, straightM(a, b))
  })
  return max
}

export type Fair<T> = { item: T; costs: number[] }

/**
 * Fairest first. `costs` holds each person's cost in units people can tell apart (whole minutes,
 * hundreds of metres): finer ones would never tie, and the total would never count.
 */
export function byFairness<T extends { id: string }>(a: Fair<T>, b: Fair<T>): number {
  const sum = (x: Fair<T>) => x.costs.reduce((n, c) => n + c, 0)
  return (
    Math.max(...a.costs) - Math.max(...b.costs) ||
    sum(a) - sum(b) ||
    (a.item.id < b.item.id ? -1 : 1)
  )
}

/** Straight distances, compared to 100 m. */
export const straightCosts = (starts: readonly Point[], to: Point) =>
  starts.map((s) => Math.round(straightM(s, to) / 100))

/** What a screen shows: whole minutes, never zero. */
export const minutesOf = (seconds: number) => Math.max(1, Math.round(seconds / 60))

/**
 * Venues the router is asked about: with four people 48 trips in one request, 0.2 s of CPU. The
 * router has a quarter of one (ADR 0067), so twice as many would come near its 3 s.
 */
export const ROUTED_VENUES = 12
/** Half of them keep this distance, so a river at the best spot does not decide for all. */
const SPREAD_M = 1500

/**
 * The venues worth a real route out of those sorted by straight distance: the best half, then the
 * best that stand somewhere else.
 */
export function shortlist<T extends Point>(sorted: readonly T[], size = ROUTED_VENUES): T[] {
  if (sorted.length <= size) return [...sorted]
  const picked = sorted.slice(0, Math.ceil(size / 2))
  for (const v of sorted.slice(picked.length)) {
    if (picked.length === size) return picked
    if (picked.every((p) => straightM(p, v) >= SPREAD_M)) picked.push(v)
  }
  for (const v of sorted) {
    if (picked.length === size) break
    if (!picked.includes(v)) picked.push(v)
  }
  return picked
}

/** Side of the cells a venue read is widened to, in degrees: a query never names a start. */
export const CELL_DEG = 0.25
const DEG_M = 111_320

export type Box = { minLat: number; minLng: number; maxLat: number; maxLng: number }

/** The cells around everybody and `marginM` beyond. */
export function searchBox(starts: readonly Point[], marginM: number): Box {
  const lats = starts.map((s) => s.lat)
  const lngs = starts.map((s) => s.lng)
  const dLat = marginM / DEG_M
  const dLng = marginM / (DEG_M * Math.cos(rad(Math.max(...lats))))
  const down = (v: number) => Math.floor(v / CELL_DEG) * CELL_DEG
  const up = (v: number) => Math.ceil(v / CELL_DEG) * CELL_DEG
  return {
    minLat: down(Math.min(...lats) - dLat),
    minLng: down(Math.min(...lngs) - dLng),
    maxLat: up(Math.max(...lats) + dLat),
    maxLng: up(Math.max(...lngs) + dLng),
  }
}

/** How far around everybody venues are looked for, at first and at most. */
export const firstMarginM = (starts: readonly Point[]) => apartM(starts) / 2 + 5_000
export const MAX_MARGIN_M = 50_000

/**
 * The next margin to read with, or null when no venue outside this one can be a proposal. A venue
 * outside is farther than the margin from everybody.
 */
export function nextMarginM(marginM: number, sorted: readonly Fair<unknown>[]): number | null {
  if (marginM >= MAX_MARGIN_M) return null
  const last = sorted[MEETING_LIMITS.proposals - 1]
  const reach = last ? Math.max(...last.costs) * 100 + 50 : Infinity
  if (reach <= marginM) return null
  return Math.min(MAX_MARGIN_M, reach === Infinity ? marginM * 3 : reach)
}
