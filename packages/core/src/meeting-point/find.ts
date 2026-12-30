import {
  GeneratedNameLabel,
  MEETING_LIMITS,
  OSM_ATTRIBUTION,
  type MapAreaKind,
  type MeetingInput,
  type MeetingProblemCode,
  type MeetingProposal,
  type MeetingTrip,
  type MeetingView,
  type VenueSport,
  type VenueStatus,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../db/client'
import { withDiscoveryReader } from '../discovery/repository/tx'
import type { TravelTimes } from '../routing/valhalla'
import { venueDistricts } from '../venue-truth/repository/districts'
import { rowsOf } from '../venue-truth/repository/tx'
import {
  apartM,
  byFairness,
  firstMarginM,
  minutesOf,
  nextMarginM,
  searchBox,
  shortlist,
  straightCosts,
  straightM,
  type Fair,
  type Point,
} from './domain'

/*
 * A fair meeting point (ADR 0077). The areas people set out from are used for this one answer: a
 * place picked on the map is in no query, log or error, and venues are read by wide cells. Only
 * our own router is asked.
 */

const STATUS = {
  ward_unplaced: 'not_found',
  too_far_apart: 'validation_failed',
} as const satisfies Record<MeetingProblemCode, string>

/** Why there is no answer. The message is the code: areas stay out of error reports. */
export class MeetingError extends Error {
  readonly code: (typeof STATUS)[MeetingProblemCode]
  constructor(readonly problemCode: MeetingProblemCode) {
    super(problemCode)
    this.name = 'MeetingError'
    this.code = STATUS[problemCode]
  }
}

/** A caller's budget: one answer costs the router up to 48 trips. */
export const MEETING_LIMIT = { limit: 20, windowMs: 60_000 } as const

/** Open games are counted this far ahead, like the Games feed. */
const GAMES_DAYS = 14

/** A point inside each ward: its middle, or a point on its land when the middle is not. */
async function startsOf(tx: Tx, from: MeetingInput['from']): Promise<Point[]> {
  const codes = [...new Set(from.flatMap((f) => ('ward' in f ? [f.ward] : [])))]
  const rows = codes.length
    ? rowsOf<{ code: string; lat: number; lng: number }>(
        await tx.execute(sql`
          select a.code, ST_Y(p.at) as lat, ST_X(p.at) as lng
          from map_areas a cross join lateral (
            select case when ST_Covers(a.outline, ST_Centroid(a.outline))
              then ST_Centroid(a.outline) else ST_PointOnSurface(a.outline) end as at) p
          where a.outline is not null and a.kind <> 'province' and a.code in (${sql.join(
            codes.map((c) => sql`${c}`),
            sql`, `,
          )})`),
      )
    : []
  const middle = new Map(rows.map((r) => [r.code, { lat: Number(r.lat), lng: Number(r.lng) }]))
  return from.map((f) => {
    if (!('ward' in f)) return { lat: f.lat, lng: f.lng }
    const at = middle.get(f.ward)
    if (!at) throw new MeetingError('ward_unplaced')
    return at
  })
}

type Candidate = Point & { id: string }

/** Venues of the sport the public may see, by straight distance, fairest first. */
async function candidates(tx: Tx, sport: VenueSport, starts: Point[]): Promise<Fair<Candidate>[]> {
  for (let margin = firstMarginM(starts); ;) {
    const b = searchBox(starts, margin)
    const rows = rowsOf<{ id: string; lat: number | string; lng: number | string }>(
      await tx.execute(sql`
        select s.venue_id as id, ST_Y(s.location::geometry) as lat, ST_X(s.location::geometry) as lng
        from venue_search s
        join venues v on v.id = s.venue_id and v.publishable and v.merged_into_id is null
        where s.location && ST_MakeEnvelope(${b.minLng}::float8, ${b.minLat}::float8,
            ${b.maxLng}::float8, ${b.maxLat}::float8, 4326)::geography
          and s.sports @> array[${sport}]::text[]
          and s.status <> 'possibly_closed' and v.status <> 'possibly_closed'`),
    )
    const sorted = rows
      .map((r) => {
        const item = { id: r.id, lat: Number(r.lat), lng: Number(r.lng) }
        return { item, costs: straightCosts(starts, item) }
      })
      .sort(byFairness)
    const next = nextMarginM(margin, sorted)
    if (next === null) return sorted
    margin = next
  }
}

type Picked = { id: string; trips: MeetingTrip[] }

async function pick(
  starts: Point[],
  sorted: Fair<Candidate>[],
  router: TravelTimes | null,
): Promise<{ by: MeetingView['by']; picked: Picked[] }> {
  const straight = () => ({
    by: 'distance' as const,
    picked: sorted.slice(0, MEETING_LIMITS.proposals).map(({ item }) => ({
      id: item.id,
      trips: starts.map((s) => ({ metres: Math.round(straightM(s, item)), minutes: null })),
    })),
  })
  if (!router || sorted.length === 0) return straight()
  const venues = shortlist(sorted.map((s) => s.item))
  const times = await router.times(starts, venues)
  if (times === 'unavailable') return straight()
  const routed = venues.flatMap((item, v) => {
    const trips = starts.map((_, p) => times[p]![v] ?? null)
    // A venue one of them cannot reach is no meeting point.
    if (trips.some((t) => t === null)) return []
    const known = trips.map((t) => ({ metres: t!.metres, minutes: minutesOf(t!.seconds) }))
    return [{ item: { id: item.id, trips: known }, costs: known.map((t) => t.minutes) }]
  })
  if (routed.length === 0) return straight()
  return {
    by: 'route',
    picked: routed
      .sort(byFairness)
      .slice(0, MEETING_LIMITS.proposals)
      .map((r) => r.item),
  }
}

type VenueRow = {
  id: string
  slug: string
  name: string
  name_label: unknown
  status: VenueStatus
  lat: number | string
  lng: number | string
  ward_code: string | null
  ward_kind: MapAreaKind | null
  ward_name: string | null
  open_games: number | string
}

async function proposals(
  tx: Tx,
  picked: Picked[],
  sport: VenueSport,
  now: Date,
): Promise<MeetingProposal[]> {
  if (picked.length === 0) return []
  const until = new Date(now.getTime() + GAMES_DAYS * 86_400_000)
  const ids = sql.join(
    picked.map((p) => sql`${p.id}::uuid`),
    sql`, `,
  )
  const rows = rowsOf<VenueRow>(
    await tx.execute(sql`
      select s.venue_id as id, s.slug, s.name, s.name_label, s.status,
        ST_Y(s.location::geometry) as lat, ST_X(s.location::geometry) as lng,
        a.code as ward_code, a.kind as ward_kind, a.name as ward_name,
        (select count(*) from games g join venues gv on gv.id = g.venue_id
          where coalesce(gv.merged_into_id, gv.id) = s.venue_id and g.sport = ${sport}
            and g.status = 'open' and g.visibility = 'public'
            and g.confirmed_count + g.offered_count < g.capacity
            and g.starts_at > ${now.toISOString()}::timestamptz
            and g.starts_at < ${until.toISOString()}::timestamptz) as open_games
      from venue_search s
      left join lateral (
        select m.code, m.kind, m.name from map_areas m
        where m.kind <> 'province' and ST_Covers(m.outline, s.location::geometry)
        order by m.code limit 1) a on true
      where s.venue_id in (${ids})`),
  )
  const districts = await venueDistricts(
    tx,
    picked.map((p) => p.id),
  )
  const byId = new Map(rows.map((r) => [r.id, r]))
  return picked.flatMap(({ id, trips }) => {
    const r = byId.get(id)
    if (!r) return []
    return [
      {
        venue: {
          id: r.id,
          slug: r.slug,
          name: r.name,
          nameLabel: r.name_label === null ? null : GeneratedNameLabel.parse(r.name_label),
          status: r.status,
          location: { lat: Number(r.lat), lng: Number(r.lng) },
          district: districts.get(id) ?? null,
          ward: r.ward_code ? { code: r.ward_code, kind: r.ward_kind!, name: r.ward_name! } : null,
        },
        trips,
        openGames: Number(r.open_games),
      },
    ]
  })
}

/** Up to three venues that are fair to everybody. Without a router: by straight distance. */
export async function findMeetingPoint(
  db: Database,
  input: MeetingInput,
  router: TravelTimes | null,
  now: Date = new Date(),
): Promise<MeetingView> {
  const { starts, sorted } = await withDiscoveryReader(db, async (tx) => {
    const points = await startsOf(tx, input.from)
    if (apartM(points) > MEETING_LIMITS.maxApartM) throw new MeetingError('too_far_apart')
    return { starts: points, sorted: await candidates(tx, input.sport, points) }
  })
  // No transaction waits for the router.
  const { by, picked } = await pick(starts, sorted, router)
  return {
    by,
    starts,
    proposals: await withDiscoveryReader(db, (tx) => proposals(tx, picked, input.sport, now)),
    attribution: OSM_ATTRIBUTION,
  }
}
