import {
  DISCOVERY_LIMITS,
  type GameAmenity,
  type GameFormat,
  type GenderMix,
  type HostReliability,
  type LevelRange,
  type MatchPitchType,
  type OpenMatchItem,
  type OpenMatchQueryParsed,
  type OpenMatchResponse,
} from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import { insideArea } from '../../areas/repository'
import { withClub, type Database, type Tx } from '../../db/client'
import type { ClubContext } from '../../domain/context'
import { noteForVisitor, type Audience } from '../../domain/visitor'
import { REPUTATION, reliabilityRates } from '../../matches/domain/reputation'
import { MATCH_RULES } from '../../matches/domain/rules'
import { postState } from '../../matches/domain/post-state'
import { acceptBy, feeShares } from '../../matches/domain/state-machine'
import { clubHostReliability } from '../../host-reliability/repository'
import { placeDistricts } from '../../venue-truth/repository/districts'
import { rowsOf } from '../../venue-truth/repository/tx'
import { DEFAULT_DISCOVERY_CONFIG, type DiscoveryConfig } from '../domain/config'
import { decodeCursor, encodeCursor, fingerprint } from '../domain/cursor'
import { DiscoveryError } from '../domain/errors'
import {
  INITIAL_LEVEL,
  fitsDeclaredBands,
  levelRange,
  overlaps,
  type Interval,
  type StoredLevel,
} from '../domain/level'
import { parseArea, parseLimit, parseTimeWindow, type SearchArea } from '../domain/query'
import { geoPoint, toDate, toNum, withDiscoveryReader } from './tx'

const HOUR_MS = 3_600_000

/** Same expression as the match_posts_discovery_geo index (migration 0016). */
export const POST_GEO = sql`(ST_SetSRID(ST_MakePoint(m.venue_lng, m.venue_lat), 4326)::geography)`

/** Reputation columns every level/reliability calculation reads. */
export type ReputationRow = {
  rating: number | null
  rating_deviation: number | null
  volatility: number | null
  rated_matches: number | null
  last_rated_at: Date | string | null
  weight_total: number | null
  weight_no_show: number | null
  weight_late_cancel: number | null
  matches: number | null
}

export function storedLevelOf(r: ReputationRow): StoredLevel {
  if (r.rating === null) return INITIAL_LEVEL
  return {
    rating: toNum(r.rating),
    deviation: toNum(r.rating_deviation),
    volatility: toNum(r.volatility),
    ratedMatches: toNum(r.rated_matches),
    lastRatedAt: toDate(r.last_rated_at),
  }
}

export function reliabilityOf(r: ReputationRow) {
  const matches = r.matches === null ? 0 : toNum(r.matches)
  const rates = reliabilityRates({
    weightTotal: toNum(r.weight_total ?? 0),
    weightNoShow: toNum(r.weight_no_show ?? 0),
    weightLateCancel: toNum(r.weight_late_cancel ?? 0),
    decayedAt: null,
    matches,
    noShows: 0,
    lateCancels: 0,
  })
  const round = (x: number | null) => (x === null ? null : Math.round(x * 1000) / 1000)
  return {
    matches,
    noShowRate: round(rates.noShowRate),
    lateCancelRate: round(rates.lateCancelRate),
    lowSample: matches < REPUTATION.reliabilityMinMatches,
  }
}

const REP_COLUMNS = sql`r.rating, r.rating_deviation, r.volatility, r.rated_matches, r.last_rated_at,
  r.weight_total, r.weight_no_show, r.weight_late_cancel, r.matches`

/** The viewer club's own level (team_reputations is public read). */
export async function viewerLevel(tx: Tx, clubId: string, now: Date, config: DiscoveryConfig) {
  const [row] = rowsOf<ReputationRow>(
    await tx.execute(
      sql`select ${REP_COLUMNS} from team_reputations r where r.club_id = ${clubId}`,
    ),
  )
  return levelRange(row ? storedLevelOf(row) : INITIAL_LEVEL, now, config.levelIntervalK)
}

/**
 * SQL for a host's rating interval as of `now`: the stored deviation grown for idle
 * 30-day periods (Glicko-2, capped at the initial deviation), the same as effectiveLevel().
 */
function hostInterval(now: Date, k: number) {
  const scale = 173.7178
  const periods = sql`(case when r.last_rated_at is null then 0
    else greatest(0, floor(extract(epoch from (${now.toISOString()}::timestamptz - r.last_rated_at)) / ${REPUTATION.glickoPeriodDays * 86400}::float8)) end)`
  const rd = sql`(case when r.club_id is null then ${REPUTATION.glickoInitialDeviation}::float8
    when ${periods} <= 0 then r.rating_deviation
    else least(${REPUTATION.glickoInitialDeviation}::float8,
      sqrt(power(r.rating_deviation / ${scale}::float8, 2) + ${periods} * power(r.volatility, 2)) * ${scale}::float8) end)`
  const rating = sql`coalesce(r.rating, ${REPUTATION.glickoInitialRating}::float8)`
  return {
    lo: sql`(${rating} - ${k}::float8 * ${rd})`,
    hi: sql`(${rating} + ${k}::float8 * ${rd})`,
  }
}

type PostRow = ReputationRow & {
  id: string
  share_token: string
  status: 'open'
  club_id: string
  host_club_name: string
  venue_id: string | null
  venue_name: string
  venue_address: string | null
  venue_lat: number | null
  venue_lng: number | null
  starts_at: Date | string
  ends_at: Date | string
  sport: string
  format: GameFormat
  pitch_type: MatchPitchType | null
  level_min: number
  level_max: number
  gender_mix: GenderMix | null
  amenities: GameAmenity[] | string
  created_at: Date | string
  fee_split: OpenMatchItem['post']['feeSplit']
  pitch_fee: number | string | null
  host_fee_share: number | string | null
  guest_fee_share: number | string | null
  deposit_amount: number | string
  late_cancel_hours: number
  visibility: 'public'
  note: string | null
  dist: number | null
  k_start: number | string
}

export type OpenMatchPlan = {
  area: SearchArea | null
  window: { from: Date; to: Date }
  pitchType: MatchPitchType | null
  sport: string | null
  format: GameFormat | null
  level: 'compatible' | 'any'
  /** Only posts with no position (ADR 0055). */
  unplaced: boolean
  /** GSO code: only inside this area's outline (ADR 0067). */
  inside: string | null
  sort: 'soonest' | 'distance'
  limit: number
}

export function planOpenMatchSearch(q: OpenMatchQueryParsed, now: Date): OpenMatchPlan {
  const area = parseArea(q, {
    maxRadiusM: DISCOVERY_LIMITS.matchMaxRadiusM,
    defaultRadiusM: DISCOVERY_LIMITS.matchDefaultRadiusM,
    maxBoxDeg: DISCOVERY_LIMITS.matchMaxBoxDeg,
    optional: true,
  })
  if (q.sort === 'distance' && !area) {
    throw new DiscoveryError('invalid_location', 'sort=distance needs lat and lng')
  }
  const unplaced = q.placement === 'unplaced'
  if (unplaced && (area || q.area)) {
    throw new DiscoveryError('invalid_location', 'placement=unplaced takes no point, box or area')
  }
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
    unplaced,
    inside: q.area ?? null,
    sort: q.sort,
    limit: parseLimit(q.limit, DISCOVERY_LIMITS.pageMax, DISCOVERY_LIMITS.pageDefault),
  }
}

/** What every open-post read filters on: the plan's filters, minus its area and sort. */
export type OpenPostFilters = Pick<
  OpenMatchPlan,
  'area' | 'window' | 'pitchType' | 'sport' | 'format' | 'level' | 'unplaced' | 'inside'
>

type ViewerLevel = (LevelRange & { interval: Interval }) | null

/**
 * The WHERE conditions on `match_posts m` (joined to `team_reputations r`) shared by the
 * open-match list and the map pins (ADR 0027, 0055): open, public, before the accept
 * cut-off, kicking off in the window, the sport/format/pitch filters, inside the area,
 * and for a viewer club: not its own posts, no blocks either way, and with
 * level=compatible only posts whose bands and host rating overlap the viewer's.
 */
export function openPostConditions(
  plan: OpenPostFilters,
  o: { now: Date; viewer: ClubContext | null; me: ViewerLevel; config: DiscoveryConfig },
  opts: { area?: boolean } = {},
): SQL[] {
  const { now, viewer, me, config } = o
  const where: SQL[] = [
    sql`m.status = 'open'`,
    sql`m.visibility = 'public'`,
    sql`m.starts_at > ${new Date(now.getTime() + MATCH_RULES.acceptCutoffBeforeStartHours * HOUR_MS).toISOString()}::timestamptz`,
    sql`m.starts_at >= ${plan.window.from.toISOString()}::timestamptz`,
    sql`m.starts_at < ${plan.window.to.toISOString()}::timestamptz`,
  ]
  if (plan.pitchType) where.push(sql`m.pitch_type = ${plan.pitchType}`)
  if (plan.sport) where.push(sql`m.sport = ${plan.sport}`)
  if (plan.format) where.push(sql`m.format = ${plan.format}`)
  const area = opts.area === false ? null : plan.area
  if (area?.kind === 'point') {
    where.push(sql`m.venue_lat is not null`)
    where.push(sql`ST_DWithin(${POST_GEO}, ${geoPoint(area.center)}, ${area.radiusM}::float8)`)
  } else if (area?.kind === 'box') {
    // `&&` on the geography expression uses the partial GiST index (migration 0016).
    const env = sql`ST_MakeEnvelope(${area.minLng}::float8, ${area.minLat}::float8, ${area.maxLng}::float8, ${area.maxLat}::float8, 4326)`
    where.push(sql`m.venue_lat is not null`)
    where.push(sql`${POST_GEO} && ${env}::geography`)
    where.push(sql`ST_Intersects(${POST_GEO}::geometry, ${env})`)
  }
  if (plan.inside && opts.area !== false)
    where.push(insideArea(plan.inside, sql`m.venue_lat`, sql`m.venue_lng`))
  if (plan.unplaced) where.push(sql`(m.venue_lat is null or m.venue_lng is null)`)
  if (viewer) {
    where.push(sql`m.club_id <> ${viewer.clubId}::uuid`)
    where.push(sql`not exists (select 1 from club_blocks b
      where (b.club_id = ${viewer.clubId}::uuid and b.blocked_club_id = m.club_id)
         or (b.club_id = m.club_id and b.blocked_club_id = ${viewer.clubId}::uuid))`)
  }
  if (me && plan.level === 'compatible') where.push(levelFitSql(me, now, config))
  return where
}

/** SQL boolean: the post's declared bands and its host's rating both overlap the viewer's. */
export function levelFitSql(
  me: LevelRange & { interval: Interval },
  now: Date,
  config: DiscoveryConfig,
): SQL {
  const host = hostInterval(now, config.levelIntervalK)
  return sql`(m.level_max >= ${me.bandMin} and m.level_min <= ${me.bandMax}
    and ${host.lo} <= ${me.interval.hi}::float8 and ${host.hi} >= ${me.interval.lo}::float8)`
}

/**
 * Open match posts another club can join (ADR 0027): status open, visibility public
 * (link-only posts are never listed), still before the accept cut-off, kicking off in
 * the window, optionally near a point or in a map box (ADR 0055) and of a sport or pitch
 * type. With a viewer club: never its own posts nor posts of clubs it blocked or that
 * blocked it, and with level=compatible only posts whose declared bands and host rating
 * interval overlap the viewer's rating interval (Glicko-2, +-2 deviations). Keyset
 * pagination by kick-off or distance. Filters: `openPostConditions`. Without a viewer club a
 * post is shown as a visitor may read it (domain/visitor.ts) unless `audience` says otherwise.
 */
export async function searchOpenMatches(
  db: Database,
  viewer: ClubContext | null,
  q: OpenMatchQueryParsed,
  opts: { now?: Date; config?: DiscoveryConfig; audience?: Audience } = {},
): Promise<OpenMatchResponse> {
  const config = opts.config ?? DEFAULT_DISCOVERY_CONFIG
  const full = viewer !== null || opts.audience === 'signed_in'
  const firstNow = opts.now ?? new Date()
  // The fingerprint covers the query as sent (not the derived window), so later pages
  // re-plan against the first page's clock.
  const fp = fingerprint({ ...q, cursor: undefined, limit: undefined, viewer: viewer?.clubId })
  const cursor = q.cursor ? decodeCursor(q.cursor, fp, 'number') : null
  const now = cursor ? new Date(cursor.a) : firstNow
  const plan = planOpenMatchSearch(q, now)

  const run = async (tx: Tx): Promise<OpenMatchResponse> => {
    const me = viewer ? await viewerLevel(tx, viewer.clubId, now, config) : null
    const where = openPostConditions(plan, { now, viewer, me, config })
    const ref = plan.area ? geoPoint(plan.area.center) : null
    const dist = ref ? sql`ST_Distance(${POST_GEO}, ${ref})` : sql`null::float8`
    const startKey = sql`(extract(epoch from m.starts_at) * 1000000)::bigint`
    if (cursor) {
      where.push(
        plan.sort === 'distance'
          ? sql`(${dist} > ${cursor.k[0]}::float8 or (${dist} = ${cursor.k[0]}::float8 and m.id > ${cursor.k[1]}::uuid))`
          : sql`(${startKey} > ${cursor.k[0]}::bigint or (${startKey} = ${cursor.k[0]}::bigint and m.id > ${cursor.k[1]}::uuid))`,
      )
    }
    const order = plan.sort === 'distance' ? sql`order by 2, m.id` : sql`order by m.starts_at, m.id`
    const rows = rowsOf<PostRow>(
      await tx.execute(sql`
        select m.id, ${dist} as dist, m.share_token, m.status, m.club_id, m.host_club_name, m.venue_id,
          m.venue_name, m.venue_address, m.venue_lat, m.venue_lng, m.starts_at, m.ends_at, m.pitch_type,
          m.sport, m.format, m.gender_mix, m.amenities, m.created_at,
          m.level_min, m.level_max, m.fee_split, m.pitch_fee, m.host_fee_share, m.guest_fee_share,
          m.deposit_amount,
          m.late_cancel_hours, m.visibility, m.note, ${startKey} as k_start, ${REP_COLUMNS}
        from match_posts m left join team_reputations r on r.club_id = m.club_id
        where ${sql.join(where, sql` and `)}
        ${order}
        limit ${plan.limit + 1}`),
    )
    const page = rows.slice(0, plan.limit)
    const hosts = await clubHostReliability(
      tx,
      page.map((r) => r.club_id),
    )
    const districts = await placeDistricts(
      tx,
      page.map((r) => ({ venueId: r.venue_id, address: r.venue_address })),
    )
    const items: OpenMatchItem[] = page.map((r, i) =>
      toItem(
        full ? r : { ...r, note: noteForVisitor(r.note) },
        me,
        now,
        config,
        hosts.get(r.club_id)!,
        districts[i] ?? null,
      ),
    )
    const last = page[page.length - 1]
    const nextCursor =
      rows.length > plan.limit && last
        ? encodeCursor({
            f: fp,
            a: now.getTime(),
            k: [plan.sort === 'distance' ? toNum(last.dist) : toNum(last.k_start), last.id],
          })
        : null
    return {
      items,
      nextCursor,
      asOf: now.toISOString(),
      viewerLevel: me ? publicRange(me) : null,
    }
  }
  return viewer ? withClub(db, viewer, run) : withDiscoveryReader(db, run)
}

const publicRange = (l: LevelRange & { interval: Interval }): LevelRange => ({
  rating: l.rating,
  deviation: l.deviation,
  bandMin: l.bandMin,
  bandMax: l.bandMax,
  provisional: l.provisional,
})

function toItem(
  r: PostRow,
  me: (LevelRange & { interval: Interval }) | null,
  now: Date,
  config: DiscoveryConfig,
  hostReliability: HostReliability,
  district: string | null,
): OpenMatchItem {
  const startsAt = toDate(r.starts_at)!
  const hostLevel = levelRange(storedLevelOf(r), now, config.levelIntervalK)
  const location =
    r.venue_lat !== null && r.venue_lng !== null
      ? { lat: toNum(r.venue_lat), lng: toNum(r.venue_lng) }
      : null
  const rel = reliabilityOf(r)
  return {
    post: {
      id: r.id,
      shareToken: r.share_token,
      status: r.status,
      hostClubId: r.club_id,
      hostClubName: r.host_club_name,
      hostReliability,
      venue: {
        venueId: r.venue_id,
        name: r.venue_name,
        address: r.venue_address,
        district,
        location,
      },
      startsAt: startsAt.toISOString(),
      endsAt: toDate(r.ends_at)!.toISOString(),
      sport: r.sport,
      format: r.format,
      pitchType: r.pitch_type,
      levelMin: toNum(r.level_min),
      levelMax: toNum(r.level_max),
      postState: postState(r.status),
      genderMix: r.gender_mix,
      amenities: pgArray<GameAmenity>(r.amenities),
      postedAt: toDate(r.created_at)!.toISOString(),
      feeSplit: r.fee_split,
      pitchFee: r.pitch_fee === null ? null : toNum(r.pitch_fee),
      feeShares: feeShares(
        r.fee_split,
        r.pitch_fee === null ? null : toNum(r.pitch_fee),
        r.host_fee_share !== null && r.guest_fee_share !== null
          ? { host: toNum(r.host_fee_share), guest: toNum(r.guest_fee_share) }
          : null,
      ),
      depositAmount: toNum(r.deposit_amount),
      lateCancelHours: toNum(r.late_cancel_hours),
      visibility: r.visibility,
      note: r.note,
      acceptBy: acceptBy({ startsAt }).toISOString(),
    },
    distanceM: r.dist === null ? null : Math.round(toNum(r.dist)),
    host: {
      level: publicRange(hostLevel),
      reliability: { matches: rel.matches, noShowRate: rel.noShowRate, lowSample: rel.lowSample },
    },
    levelFit: me
      ? {
          declaredBands: fitsDeclaredBands(me.interval, toNum(r.level_min), toNum(r.level_max)),
          ratings: overlaps(me.interval, hostLevel.interval),
        }
      : null,
  }
}

/** A text[] column from raw SQL: drivers return an array, or the '{a,b}' literal. */
function pgArray<T extends string>(v: T[] | string): T[] {
  if (Array.isArray(v)) return v
  const inner = v.replace(/^\{|\}$/g, '')
  return (inner ? inner.split(',') : []) as T[]
}
