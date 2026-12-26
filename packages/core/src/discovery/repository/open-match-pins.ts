import {
  DISCOVERY_LIMITS,
  type FeeSplitRule,
  type MatchPitchType,
  type OpenMatchPin,
  type OpenMatchPinQueryParsed,
  type OpenMatchPinResponse,
  type VenueStatus,
} from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import { withClub, type Database, type Tx } from '../../db/client'
import type { ClubContext } from '../../domain/context'
import { acceptBy, feeShares } from '../../matches/domain/state-machine'
import { rowsOf } from '../../venue-truth/repository/tx'
import { DEFAULT_DISCOVERY_CONFIG, type DiscoveryConfig } from '../domain/config'
import { decodeCursor, encodeCursor, fingerprint } from '../domain/cursor'
import { DiscoveryError } from '../domain/errors'
import { parseArea, parseLimit, parseTimeWindow } from '../domain/query'
import { levelFitSql, openPostConditions, viewerLevel, type OpenPostFilters } from './open-matches'
import { toDate, toNum, withDiscoveryReader } from './tx'

export type OpenMatchPinPlan = OpenPostFilters & { limit: number }

/** A pin search always has a box: the map's viewport. */
export function planOpenMatchPins(q: OpenMatchPinQueryParsed, now: Date): OpenMatchPinPlan {
  const area = parseArea(q, {
    maxRadiusM: DISCOVERY_LIMITS.matchMaxRadiusM,
    defaultRadiusM: DISCOVERY_LIMITS.matchDefaultRadiusM,
    maxBoxDeg: DISCOVERY_LIMITS.matchMaxBoxDeg,
    optional: true,
  })
  if (!area && !q.area) throw new DiscoveryError('invalid_location', 'A pin search needs a map box')
  return {
    area,
    window: parseTimeWindow(
      q.from ? new Date(q.from) : undefined,
      q.to ? new Date(q.to) : undefined,
      now,
      {
        defaultDays: DISCOVERY_LIMITS.matchDefaultWindowDays,
        maxDays: DISCOVERY_LIMITS.matchMaxWindowDays,
      },
    ),
    pitchType: q.pitchType ?? null,
    sport: q.sport ?? null,
    format: q.format ?? null,
    level: q.level,
    unplaced: false,
    inside: q.area ?? null,
    limit: parseLimit(q.limit, DISCOVERY_LIMITS.pinPageMax, DISCOVERY_LIMITS.pinPageDefault),
  }
}

/**
 * The place a post is pinned at: its directory venue, else its own position rounded to 4
 * decimals (about 11 m), so posts at the same free-text pitch share a pin.
 */
const PLACE_KEY = sql`(case when m.venue_id is not null then 'v:' || m.venue_id::text
  else 'p:' || to_char(round(m.venue_lat::numeric, 4), 'FM990.0000') || ','
    || to_char(round(m.venue_lng::numeric, 4), 'FM990.0000') end)`

type PinRow = {
  key: string
  n: number | string
  lat: number | string
  lng: number | string
  fits: boolean | null
  k_start: number | string
  sports: unknown
  id: string
  venue_id: string | null
  venue_name: string
  venue_status: VenueStatus | null
  host_club_name: string
  starts_at: Date | string
  sport: string
  pitch_type: MatchPitchType | null
  level_min: number
  level_max: number
  fee_split: FeeSplitRule
  pitch_fee: number | string | null
  host_fee_share: number | string | null
  guest_fee_share: number | string | null
}

/** A json column from raw SQL: decoded by some drivers, a string from others. */
const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T))

/**
 * Open-game map pins (ADR 0055): the open posts of `searchOpenMatches` inside a map box,
 * grouped per place (directory venue, or a free-text venue's rounded position). Each pin
 * carries its count, the count per sport, the soonest game (for the popup) and, for a
 * viewer club, whether any game there fits its level. Posts without a position cannot be
 * pinned; `unplaced` counts them for the same filters. Soonest next game first, keyset
 * paginated on (next kick-off, next post id).
 */
export async function searchOpenMatchPins(
  db: Database,
  viewer: ClubContext | null,
  q: OpenMatchPinQueryParsed,
  opts: { now?: Date; config?: DiscoveryConfig } = {},
): Promise<OpenMatchPinResponse> {
  const config = opts.config ?? DEFAULT_DISCOVERY_CONFIG
  const fp = fingerprint({ ...q, cursor: undefined, limit: undefined, viewer: viewer?.clubId })
  const cursor = q.cursor ? decodeCursor(q.cursor, fp, 'number') : null
  const now = cursor ? new Date(cursor.a) : (opts.now ?? new Date())
  const plan = planOpenMatchPins(q, now)

  const run = async (tx: Tx): Promise<OpenMatchPinResponse> => {
    const me = viewer ? await viewerLevel(tx, viewer.clubId, now, config) : null
    const ctx = { now, viewer, me, config }
    const where = openPostConditions(plan, ctx)
    const fits = me ? levelFitSql(me, now, config) : sql`null::boolean`
    const after: SQL = cursor
      ? sql`where (p.k_start > ${cursor.k[0]}::bigint or (p.k_start = ${cursor.k[0]}::bigint and p.next_id > ${cursor.k[1]}::uuid))`
      : sql``
    const rows = rowsOf<PinRow>(
      await tx.execute(sql`
        with g as (
          select m.id, m.venue_id, m.venue_name, m.venue_lat, m.venue_lng, m.starts_at, m.sport,
            m.pitch_type, m.level_min, m.level_max, m.host_club_name, m.fee_split, m.pitch_fee,
            m.host_fee_share, m.guest_fee_share, ${PLACE_KEY} as key, ${fits} as fits
          from match_posts m left join team_reputations r on r.club_id = m.club_id
          where ${sql.join(where, sql` and `)}
        ), nx as (
          select distinct on (g.key) g.key, g.id as next_id,
            (extract(epoch from g.starts_at) * 1000000)::bigint as k_start
          from g order by g.key, g.starts_at, g.id
        ), p as (
          select nx.key, nx.next_id, nx.k_start, count(*) as n, avg(g.venue_lat) as lat,
            avg(g.venue_lng) as lng, bool_or(g.fits) as fits
          from nx join g on g.key = nx.key
          group by nx.key, nx.next_id, nx.k_start
        ), page as (
          select * from p ${after} order by p.k_start, p.next_id limit ${plan.limit + 1}
        )
        select page.key, page.n, page.lat, page.lng, page.fits, page.k_start,
          (select json_agg(json_build_object('sport', s.sport, 'count', s.c) order by s.c desc, s.sport)
             from (select g.sport, count(*)::int as c from g where g.key = page.key group by g.sport) s
          ) as sports,
          g.id, g.venue_id, g.venue_name, vs.status as venue_status, g.host_club_name, g.starts_at,
          g.sport, g.pitch_type, g.level_min, g.level_max, g.fee_split, g.pitch_fee,
          g.host_fee_share, g.guest_fee_share
        from page join g on g.id = page.next_id
        left join venue_search vs on vs.venue_id = g.venue_id
        order by page.k_start, page.next_id`),
    )
    const [unplaced] = rowsOf<{ n: number | string }>(
      await tx.execute(sql`
        select count(*) as n from match_posts m left join team_reputations r on r.club_id = m.club_id
        where ${sql.join(openPostConditions({ ...plan, unplaced: true }, ctx, { area: false }), sql` and `)}`),
    )
    const page = rows.slice(0, plan.limit)
    const last = page[page.length - 1]
    return {
      pins: page.map(toPin),
      nextCursor:
        rows.length > plan.limit && last
          ? encodeCursor({ f: fp, a: now.getTime(), k: [toNum(last.k_start), last.id] })
          : null,
      asOf: now.toISOString(),
      unplaced: unplaced ? toNum(unplaced.n) : 0,
    }
  }
  return viewer ? withClub(db, viewer, run) : withDiscoveryReader(db, run)
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6

function toPin(r: PinRow): OpenMatchPin {
  const startsAt = toDate(r.starts_at)!
  const pitchFee = r.pitch_fee === null ? null : toNum(r.pitch_fee)
  const shares = feeShares(
    r.fee_split,
    pitchFee,
    r.host_fee_share !== null && r.guest_fee_share !== null
      ? { host: toNum(r.host_fee_share), guest: toNum(r.guest_fee_share) }
      : null,
  )
  return {
    key: r.key,
    venueId: r.venue_id,
    venueStatus: r.venue_id ? r.venue_status : null,
    venueName: r.venue_name,
    location: { lat: round6(toNum(r.lat)), lng: round6(toNum(r.lng)) },
    count: toNum(r.n),
    sports: json<{ sport: string; count: number }[]>(r.sports).map((s) => ({
      sport: s.sport,
      count: toNum(s.count),
    })),
    fitsLevel: r.fits === null ? null : Boolean(r.fits),
    next: {
      postId: r.id,
      hostClubName: r.host_club_name,
      startsAt: startsAt.toISOString(),
      acceptBy: acceptBy({ startsAt }).toISOString(),
      sport: r.sport,
      pitchType: r.pitch_type,
      guestFee: shares ? shares.guest : null,
      levelMin: toNum(r.level_min),
      levelMax: toNum(r.level_max),
    },
  }
}
