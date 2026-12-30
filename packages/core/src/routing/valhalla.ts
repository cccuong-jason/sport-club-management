import type { RouteTurn } from '@scm/contract'
import { z } from 'zod'

/*
 * Our own router (ADR 0067): Valhalla, reached inside the machine only. Positions travel in a POST
 * body: Valhalla logs the path of a request, never its body. Nothing here logs, and an error
 * carries a code alone.
 */

export type RoadPoint = { lat: number; lng: number }

export type FoundRoute = {
  metres: number
  /** [lng, lat] */
  line: [number, number][]
  roads: { name: string; metres: number; turn: RouteTurn }[]
}

/** The way, `no_route` when there is none, `unavailable` when the router cannot say. */
export type RouteAnswer = FoundRoute | 'no_route' | 'unavailable'

export interface Router {
  route(from: RoadPoint, to: RoadPoint): Promise<RouteAnswer>
}

/** One person's way to one venue by motorbike, at a city's pace; no traffic is known. */
export type TravelTime = { metres: number; seconds: number }

/**
 * Travel times from every start to every end in one request, `null` where there is no way;
 * `unavailable` when the router cannot say.
 */
export interface TravelTimes {
  times(
    from: readonly RoadPoint[],
    to: readonly RoadPoint[],
  ): Promise<(TravelTime | null)[][] | 'unavailable'>
}

/**
 * The speed a motorbike keeps up, km/h (Valhalla's `top_speed`), for minutes only. With its own
 * 45 a trip through Ho Chi Minh City averages 40, which nobody rides there; with 25 it averages 24.
 */
export const CITY_SPEED_KMH = 25

const Matrix = z.object({
  sources_to_targets: z.array(
    z.array(
      z.object({
        distance: z.number().nonnegative().nullable(),
        time: z.number().nonnegative().nullable(),
      }),
    ),
  ),
})

const Maneuver = z.object({
  type: z.number().int(),
  street_names: z.array(z.string()).optional(),
  length: z.number().nonnegative(),
})
type Maneuver = z.infer<typeof Maneuver>

const Trip = z.object({
  trip: z.object({
    summary: z.object({ length: z.number().nonnegative() }),
    legs: z.array(z.object({ shape: z.string(), maneuvers: z.array(Maneuver) })).min(1),
  }),
})

/** Valhalla's error codes for "these two are not connected" and "no road near this point". */
const NO_WAY = new Set([170, 171, 442])

export const ROUTER_TIMEOUT_MS = 3000

export function valhallaRouter(opts: {
  url: string
  fetch?: typeof fetch
  timeoutMs?: number
}): Router & TravelTimes {
  const call = opts.fetch ?? fetch
  // A pitch in a park sits on paths nothing leads to: snap to a road that goes somewhere.
  const at = (p: RoadPoint) => ({ lat: p.lat, lon: p.lng, minimum_reachability: 100 })
  const ask = (path: string, body: object) =>
    call(new URL(path, opts.url).href, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, costing: 'motor_scooter', units: 'kilometers' }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? ROUTER_TIMEOUT_MS),
      redirect: 'error',
    })
  return {
    async times(from, to) {
      try {
        const res = await ask('/sources_to_targets', {
          sources: from.map(at),
          targets: to.map(at),
          costing_options: { motor_scooter: { top_speed: CITY_SPEED_KMH } },
        })
        if (!res.ok) return 'unavailable'
        const m = Matrix.safeParse(await res.json())
        if (!m.success) return 'unavailable'
        const rows = m.data.sources_to_targets
        if (rows.length !== from.length || rows.some((r) => r.length !== to.length))
          return 'unavailable'
        return rows.map((r) =>
          r.map((c) =>
            c.distance === null || c.time === null
              ? null
              : { metres: Math.round(c.distance * 1000), seconds: Math.round(c.time) },
          ),
        )
      } catch {
        return 'unavailable'
      }
    },
    async route(from, to) {
      try {
        const res = await ask('/route', {
          locations: [at(from), at(to)],
          language: 'vi-VN',
          directions_type: 'maneuvers',
        })
        const body: unknown = await res.json()
        if (!res.ok) {
          const e = z.object({ error_code: z.number() }).safeParse(body)
          return e.success && NO_WAY.has(e.data.error_code) ? 'no_route' : 'unavailable'
        }
        const trip = Trip.safeParse(body)
        return trip.success ? toRoute(trip.data) : 'unavailable'
      } catch {
        // Down, slow or not JSON. The reason may quote the request: it goes nowhere.
        return 'unavailable'
      }
    },
  }
}

function toRoute({ trip }: z.infer<typeof Trip>): RouteAnswer {
  const line = trip.legs.flatMap((l, i) => decodeLine(l.shape).slice(i ? 1 : 0))
  if (line.length === 0) return 'unavailable'
  // Already there: a line needs two ends.
  if (line.length === 1) line.push(line[0]!)
  return {
    metres: Math.round(trip.summary.length * 1000),
    line,
    roads: mainRoads(trip.legs.flatMap((l) => l.maneuvers)),
  }
}

/** Valhalla's encoded line (Google's format with six decimals) as [lng, lat], to about a metre. */
export function decodeLine(shape: string): [number, number][] {
  const out: [number, number][] = []
  let at = 0
  let lat = 0
  let lng = 0
  const next = () => {
    let result = 0
    let shift = 0
    let byte: number
    do {
      byte = shape.charCodeAt(at++) - 63
      if (!(byte >= 0)) return Number.NaN
      result += (byte & 31) * 2 ** shift
      shift += 5
    } while (byte >= 32)
    return result % 2 ? -(result + 1) / 2 : result / 2
  }
  while (at < shape.length) {
    lat += next()
    lng += next()
    if (Number.isNaN(lat) || Number.isNaN(lng)) return []
    out.push([Math.round(lng / 10) / 1e5, Math.round(lat / 10) / 1e5])
  }
  return out
}

/** Valhalla's maneuver types (its `DirectionsLeg.Maneuver.Type`) that turn. */
const TURNS: Record<number, RouteTurn> = {
  9: 'right', // slight
  10: 'right',
  11: 'right', // sharp
  12: 'back',
  13: 'back',
  14: 'left', // sharp
  15: 'left',
  16: 'left', // slight
  18: 'right', // ramp
  19: 'left',
  20: 'right', // exit
  21: 'left',
  23: 'right', // stay
  24: 'left',
}

/** Most roads worth naming on the way. */
export const MAIN_ROADS = 6

/** A highway number beside a street's own name: people look for the name. */
const NUMBERED = /^[A-Z\u0110]{1,3}\.?\s?\d+[A-Z]?$/

/**
 * The roads of a trip a rider remembers: pieces of one road joined, then the shortest and the
 * unnamed counted with the road before them until few are left. The metres still add up.
 */
export function mainRoads(maneuvers: readonly Maneuver[]): FoundRoute['roads'] {
  type Piece = { name: string | null; metres: number; turn: RouteTurn }
  let pieces: Piece[] = []
  const join = (list: Piece[]) => {
    const out: Piece[] = []
    for (const p of list) {
      const last = out[out.length - 1]
      if (last && last.name === p.name) last.metres += p.metres
      else out.push({ ...p })
    }
    return out
  }
  for (const m of maneuvers) {
    const names = m.street_names ?? []
    pieces.push({
      name: names.find((n) => !NUMBERED.test(n)) ?? names[0] ?? null,
      metres: m.length * 1000,
      turn: TURNS[m.type] ?? 'straight',
    })
  }
  pieces = join(pieces.filter((p) => p.metres > 0))
  const total = pieces.reduce((s, p) => s + p.metres, 0)
  const small = Math.max(100, total * 0.04)
  for (;;) {
    const named = pieces.filter((p) => p.name !== null)
    if (named.length === 0) return []
    // Unnamed pieces go first, then the shortest road.
    const gone =
      pieces.find((p) => p.name === null) ??
      [...pieces]
        .sort((a, b) => a.metres - b.metres)
        .find((p) => pieces.length > 1 && (p.metres < small || pieces.length > MAIN_ROADS))
    if (!gone) break
    const i = pieces.indexOf(gone)
    // The first piece has no road before it: it goes with the next.
    pieces[i ? i - 1 : 1]!.metres += gone.metres
    if (i === 0) pieces[1]!.turn = 'straight'
    pieces = join(pieces.filter((p) => p !== gone))
  }
  return pieces.map((p) => ({
    name: p.name!,
    metres: Math.max(1, Math.round(p.metres)),
    turn: p.turn,
  }))
}
