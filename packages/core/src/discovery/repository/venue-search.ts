import {
  DISCOVERY_LIMITS,
  GeneratedNameLabel,
  VenueStatus,
  type PitchType,
  type VenueSearchItem,
  type VenueSearchQueryParsed,
  type VenueSearchResponse,
  type VenueSport,
} from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { venueDistricts } from '../../venue-truth/repository/districts'
import { rowsOf } from '../../venue-truth/repository/tx'
import { DEFAULT_DISCOVERY_CONFIG, TRUST_RANK, type DiscoveryConfig } from '../domain/config'
import { decodeCursor, encodeCursor, fingerprint } from '../domain/cursor'
import { minuteOfWeek } from '../domain/local-time'
import {
  parseArea,
  parseLimit,
  parsePriceRange,
  parseSearchText,
  type SearchArea,
} from '../domain/query'
import { geoPoint, toNum, withDiscoveryReader } from './tx'

/** Validated venue search (what the SQL needs). */
export type VenueSearchPlan = {
  area: SearchArea
  text: string | null
  pitchType: PitchType | null
  sport: VenueSport | null
  openAt: Date | null
  minute: number | null
  price: { min: number; max: number } | null
  statuses: VenueStatus[]
  sort: 'relevance' | 'distance'
  limit: number
}

/** Checks the query and turns it into a plan, or refuses with a DiscoveryProblemCode. */
export function planVenueSearch(q: VenueSearchQueryParsed): VenueSearchPlan {
  const area = parseArea(q, {
    maxRadiusM: DISCOVERY_LIMITS.venueMaxRadiusM,
    defaultRadiusM: DISCOVERY_LIMITS.venueDefaultRadiusM,
    maxBoxDeg: DISCOVERY_LIMITS.venueMaxBoxDeg,
  })!
  const openAt = q.openAt ? new Date(q.openAt) : null
  const minTrust = TRUST_RANK[q.minTrust]
  const statuses = VenueStatus.options.filter(
    (s) =>
      (s === 'possibly_closed' ? q.includePossiblyClosed : true) &&
      (s === 'possibly_closed' || TRUST_RANK[s] >= minTrust),
  )
  return {
    area,
    text: parseSearchText(q.q),
    pitchType: q.pitchType ?? null,
    sport: q.sport ?? null,
    openAt,
    minute: openAt ? minuteOfWeek(openAt) : null,
    price: parsePriceRange(q.priceMinVnd, q.priceMaxVnd),
    statuses,
    sort: q.sort,
    limit: parseLimit(q.limit, DISCOVERY_LIMITS.pageMax, DISCOVERY_LIMITS.pageDefault),
  }
}

type Row = {
  venue_id: string
  slug: string
  name: string
  name_label: unknown
  status: VenueStatus
  confidence: number
  pitch_types: string[] | string
  sports: string[] | string
  price_from_vnd: number | string | null
  price_from_unit: 'hour' | 'match' | null
  price_from_pitch_type: PitchType | null
  price_from_sport: VenueSport | null
  last_verified_at: Date | string | null
  lat: number
  lng: number
  dist: number
  p_distance: number
  p_trust: number
  p_freshness: number
  p_completeness: number
  score: number
  at_amount: number | string | null
  at_unit: 'hour' | 'match' | null
  at_pitch_type: PitchType | null
  at_sport: VenueSport | null
}

/** Postgres text[] on either driver. */
function textArray(v: string[] | string): string[] {
  if (Array.isArray(v)) return v
  const inner = v.replace(/^\{|\}$/g, '')
  return inner === '' ? [] : inner.split(',').map((s) => s.replace(/^"|"$/g, ''))
}

/**
 * The ranking of rankVenue() as SQL over the candidate row `c` (columns dist, status,
 * confidence, fresh_at, completeness). Parity with the pure function is tested.
 */
function rankParts(config: DiscoveryConfig, now: Date) {
  const c = config.venue
  const statusWeight = sql.join(
    VenueStatus.options.map((s) => sql`when ${s} then ${c.statusWeight[s]}::float8`),
    sql` `,
  )
  const distance = sql`(1.0 / (1.0 + greatest(c.dist, 0) / ${c.distanceHalfM}::float8))`
  const trust = sql`least(1.0, greatest(0.0, (case c.status ${statusWeight} else 0.0 end) * ${c.statusMix}::float8
    + least(1.0, greatest(0.0, c.confidence::float8)) * (1.0 - ${c.statusMix}::float8)))`
  const freshness = sql`(case when c.fresh_at is null then 0.0 else power(0.5::float8,
    greatest(0.0, extract(epoch from (${now.toISOString()}::timestamptz - c.fresh_at))::float8) / 86400.0
    / ${c.freshnessHalfLifeDays}::float8) end)`
  const completeness = sql`least(1.0, greatest(0.0, c.completeness::float8))`
  const w = c.weights
  const score = sql`least(1.0, greatest(0.0, ${w.distance}::float8 * ${distance} + ${w.trust}::float8 * ${trust}
    + ${w.freshness}::float8 * ${freshness} + ${w.completeness}::float8 * ${completeness}))`
  return { distance, trust, freshness, completeness, score }
}

/**
 * Public venue search on the venue_search read model (ADR 0027): near a point or in a
 * map box, filtered by pitch type, opening hours at a local time, price of the slot
 * covering that time, trust status and an accent-insensitive name. Ranked by the
 * documented relevance score (or by distance), with keyset pagination: the cursor holds
 * the last sort key, the query's fingerprint and the clock of the first page.
 */
export async function searchVenues(
  db: Database,
  q: VenueSearchQueryParsed,
  opts: { now?: Date; config?: DiscoveryConfig } = {},
): Promise<VenueSearchResponse> {
  const plan = planVenueSearch(q)
  const config = opts.config ?? DEFAULT_DISCOVERY_CONFIG
  const fp = fingerprint({ ...plan, limit: undefined, openAt: plan.openAt?.toISOString() })
  const cursor = q.cursor ? decodeCursor(q.cursor, fp, 'number') : null
  const now = cursor ? new Date(cursor.a) : (opts.now ?? new Date())

  const ref = geoPoint(plan.area.center)
  const where: SQL[] = []
  if (plan.area.kind === 'point') {
    where.push(sql`ST_DWithin(s.location, ${ref}, ${plan.area.radiusM}::float8)`)
  } else {
    const a = plan.area
    const env = sql`ST_MakeEnvelope(${a.minLng}::float8, ${a.minLat}::float8, ${a.maxLng}::float8, ${a.maxLat}::float8, 4326)`
    where.push(sql`s.location && ${env}::geography`)
    where.push(sql`ST_Intersects(s.location::geometry, ${env})`)
  }
  where.push(
    sql`s.status in (${sql.join(
      plan.statuses.map((s) => sql`${s}`),
      sql`, `,
    )})`,
  )
  if (plan.pitchType) where.push(sql`s.pitch_types @> array[${plan.pitchType}]::text[]`)
  if (plan.sport) where.push(sql`s.sports @> array[${plan.sport}]::text[]`)
  if (plan.text) {
    where.push(sql`(s.name_search like ${`%${plan.text}%`} or ${plan.text} <% s.name_search)`)
  }
  if (plan.minute !== null) where.push(sql`s.open_hours @> ${plan.minute}::int4`)

  // Price slots: the slot must match the pitch type and cover the local time when given.
  const slot = (alias: SQL) => {
    const on: SQL[] = [sql`p.venue_id = ${alias}.venue_id`]
    if (plan.pitchType) on.push(sql`p.pitch_type = ${plan.pitchType}`)
    if (plan.sport) on.push(sql`p.sport = ${plan.sport}`)
    if (plan.minute !== null) on.push(sql`p.week_minutes @> ${plan.minute}::int4`)
    if (plan.price) {
      on.push(sql`p.amount_vnd between ${plan.price.min}::bigint and ${plan.price.max}::bigint`)
    }
    return sql.join(on, sql` and `)
  }
  if (plan.price) {
    where.push(sql`exists (select 1 from venue_search_prices p where ${slot(sql`s`)})`)
  }
  const atSlot = plan.openAt
    ? sql`(select p.amount_vnd, p.unit, p.pitch_type, p.sport from venue_search_prices p
        where ${slot(sql`r`)} order by p.amount_vnd, p.fact_key limit 1)`
    : sql`(select null::bigint as amount_vnd, null::text as unit, null::text as pitch_type,
        null::text as sport)`
  // "From" price: the venue's cheapest slot, or the cheapest of the sport asked for.
  const from = plan.sport
    ? sql`(select p.amount_vnd, p.unit, p.pitch_type, p.sport from venue_search_prices p
        where p.venue_id = r.venue_id and p.sport = ${plan.sport}
        order by p.amount_vnd, p.fact_key limit 1)`
    : sql`(select r.price_from_vnd as amount_vnd, r.price_from_unit as unit,
        r.price_from_pitch_type as pitch_type, r.price_from_sport as sport)`

  const parts = rankParts(config, now)
  const after = cursor
    ? plan.sort === 'distance'
      ? sql`where (r.dist > ${cursor.k[0]}::float8 or (r.dist = ${cursor.k[0]}::float8 and r.venue_id > ${cursor.k[1]}::uuid))`
      : sql`where (r.score < ${cursor.k[0]}::float8 or (r.score = ${cursor.k[0]}::float8 and r.venue_id > ${cursor.k[1]}::uuid))`
    : sql``
  const order =
    plan.sort === 'distance'
      ? sql`order by r.dist, r.venue_id`
      : sql`order by r.score desc, r.venue_id`

  return withDiscoveryReader(db, async (tx) => {
    const rows = rowsOf<Row>(
      await tx.execute(sql`
        with c as (
          select s.*, ST_Distance(s.location, ${ref}) as dist,
            ST_Y(s.location::geometry) as lat, ST_X(s.location::geometry) as lng
          from venue_search s
          where ${sql.join(where, sql` and `)}
        ), r as (
          select c.*, ${parts.distance} as p_distance, ${parts.trust} as p_trust,
            ${parts.freshness} as p_freshness, ${parts.completeness} as p_completeness,
            ${parts.score} as score
          from c
        )
        select r.venue_id, r.slug, r.name, r.name_label, r.status, r.confidence, r.pitch_types,
          r.sports, fp.amount_vnd as price_from_vnd, fp.unit as price_from_unit,
          fp.pitch_type as price_from_pitch_type, fp.sport as price_from_sport, r.last_verified_at,
          r.lat, r.lng, r.dist, r.p_distance, r.p_trust, r.p_freshness, r.p_completeness, r.score,
          at.amount_vnd as at_amount, at.unit as at_unit, at.pitch_type as at_pitch_type,
          at.sport as at_sport
        from r left join lateral ${atSlot} at on true
        left join lateral ${from} fp on true
        ${after}
        ${order}
        limit ${plan.limit + 1}`),
    )
    const page = rows.slice(0, plan.limit)
    const districts = await venueDistricts(
      tx,
      page.map((r) => r.venue_id),
    )
    const items: VenueSearchItem[] = page.map((r) => ({
      slug: r.slug,
      name: r.name,
      nameLabel: r.name_label === null ? null : GeneratedNameLabel.parse(r.name_label),
      status: r.status,
      location: { lat: toNum(r.lat), lng: toNum(r.lng) },
      district: districts.get(r.venue_id) ?? null,
      distanceM: Math.round(toNum(r.dist)),
      pitchTypes: textArray(r.pitch_types).sort() as PitchType[],
      sports: textArray(r.sports) as VenueSport[],
      priceFrom:
        r.price_from_vnd === null
          ? null
          : {
              pitchType: r.price_from_pitch_type!,
              // Rows not rebuilt since ADR 0058 hold football prices only.
              sport: r.price_from_sport ?? 'football',
              amountVnd: toNum(r.price_from_vnd),
              unit: r.price_from_unit!,
            },
      priceAt:
        r.at_amount === null
          ? null
          : {
              pitchType: r.at_pitch_type!,
              sport: r.at_sport ?? 'football',
              amountVnd: toNum(r.at_amount),
              unit: r.at_unit!,
            },
      confidence: toNum(r.confidence),
      lastVerifiedAt:
        r.last_verified_at === null ? null : new Date(r.last_verified_at).toISOString(),
      rank: {
        score: toNum(r.score),
        distance: toNum(r.p_distance),
        trust: toNum(r.p_trust),
        freshness: toNum(r.p_freshness),
        completeness: toNum(r.p_completeness),
      },
    }))
    const last = page[page.length - 1]
    const nextCursor =
      rows.length > plan.limit && last
        ? encodeCursor({
            f: fp,
            a: now.getTime(),
            k: [toNum(plan.sort === 'distance' ? last.dist : last.score), last.venue_id],
          })
        : null
    return { items, nextCursor, asOf: now.toISOString() }
  })
}
