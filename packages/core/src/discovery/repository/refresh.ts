import { GeneratedNameLabel, type ObservationField, type VenueStatus } from '@scm/contract'
import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { rowsOf, withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import { DEFAULT_DISCOVERY_CONFIG, type DiscoveryConfig } from '../domain/config'
import { buildVenueSearchRow, type ProjectionFact } from '../domain/projection'
import { toDate, toNum } from './tx'

export type RefreshResult = { scanned: number; upserted: number; removed: number }

type VenueRow = {
  id: string
  slug: string
  name: string
  name_label: unknown
  status: VenueStatus
  confidence: number
  lat: number | null
  lng: number | null
  last_verified_at: unknown
  last_activity_at: unknown
  updated_at: unknown
}

type FactRow = {
  venue_id: string
  field: ObservationField
  fact_key: string
  value: unknown
  confidence: number
  updated_at: unknown
}

/**
 * Venues whose search row is missing or older than the venue or one of its facts, or
 * whose row should go (the venue lost its location). `all` rebuilds everything.
 */
async function staleBatch(tx: Tx, after: string | null, limit: number, all: boolean) {
  const from = after ? sql`and v.id > ${after}::uuid` : sql``
  const stale = all
    ? sql`true`
    : sql`(s.venue_id is null and v.location is not null and v.merged_into_id is null and v.publishable)
        or (s.venue_id is not null
          and (v.location is null or v.merged_into_id is not null or not v.publishable))
        or v.updated_at > s.source_updated_at
        or exists (select 1 from venue_facts f where f.venue_id = v.id and f.updated_at > s.source_updated_at)`
  return rowsOf<{ id: string }>(
    await tx.execute(sql`
      select v.id from venues v left join venue_search s on s.venue_id = v.id
      where (${stale}) ${from}
      order by v.id limit ${limit}`),
  ).map((r) => r.id)
}

/** Rebuilds the search rows of the given venues in one transaction. */
async function refreshVenues(
  tx: Tx,
  ids: string[],
  config: DiscoveryConfig,
): Promise<{ upserted: number; removed: number }> {
  if (ids.length === 0) return { upserted: 0, removed: 0 }
  const idList = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  // Serialize concurrent refreshes per venue (transaction-scoped, ordered to avoid
  // deadlocks) without locking the venue domain's own rows.
  await tx.execute(sql`
    select count(pg_advisory_xact_lock(hashtextextended('venue_search:' || x::text, 0)))
    from (select unnest(array[${idList}]) as x order by 1) ids`)
  const venues = rowsOf<VenueRow>(
    await tx.execute(sql`
      select v.id, v.slug, v.display_name as name, v.name_label, v.status, v.confidence,
        -- A merged venue has no search row of its own (ADR 0037), nor has a venue only
        -- sources on probation know (ADR 0048): no location, row removed.
        case when v.merged_into_id is null and v.publishable then ST_Y(v.location::geometry) end as lat,
        case when v.merged_into_id is null and v.publishable then ST_X(v.location::geometry) end as lng,
        v.last_verified_at, v.last_activity_at, v.updated_at
      from venues v where v.id in (${idList})
      order by v.id`),
  )
  const facts = rowsOf<FactRow>(
    await tx.execute(sql`
      select venue_id, field, fact_key, value, confidence, updated_at
      from venue_facts where venue_id in (${idList})`),
  )
  const factsBy = new Map<string, ProjectionFact[]>()
  for (const f of facts) {
    const list = factsBy.get(f.venue_id) ?? []
    list.push({
      field: f.field,
      factKey: f.fact_key,
      value: f.value,
      confidence: toNum(f.confidence),
      updatedAt: toDate(f.updated_at)!,
    })
    factsBy.set(f.venue_id, list)
  }

  let upserted = 0
  let removed = 0
  for (const v of venues) {
    const built = buildVenueSearchRow(
      {
        id: v.id,
        slug: v.slug,
        name: v.name,
        nameLabel: v.name_label === null ? null : GeneratedNameLabel.parse(v.name_label),
        status: v.status,
        confidence: toNum(v.confidence),
        lat: v.lat === null ? null : toNum(v.lat),
        lng: v.lng === null ? null : toNum(v.lng),
        lastVerifiedAt: toDate(v.last_verified_at),
        lastActivityAt: toDate(v.last_activity_at),
        updatedAt: toDate(v.updated_at)!,
      },
      factsBy.get(v.id) ?? [],
      config.minFactConfidence,
    )
    if (!built) {
      const r = rowsOf(
        await tx.execute(sql`delete from venue_search where venue_id = ${v.id} returning venue_id`),
      )
      removed += r.length
      continue
    }
    const { row, prices } = built
    const pitchTypes = sql`array[${sql.join(
      row.pitchTypes.map((p) => sql`${p}`),
      sql`, `,
    )}]::text[]`
    const sports = sql`array[${sql.join(
      row.sports.map((s) => sql`${s}`),
      sql`, `,
    )}]::text[]`
    await tx.execute(sql`
      insert into venue_search (venue_id, slug, name, name_label, name_search, location, status, confidence,
        completeness, pitch_types, sports, open_hours, price_from_vnd, price_from_unit,
        price_from_pitch_type, price_from_sport,
        last_verified_at, fresh_at, source_updated_at, refreshed_at)
      values (${row.venueId}, ${row.slug}, ${row.name},
        ${row.nameLabel === null ? null : JSON.stringify(row.nameLabel)}::jsonb, ${row.nameSearch},
        ST_SetSRID(ST_MakePoint(${row.lng}::float8, ${row.lat}::float8), 4326)::geography,
        ${row.status}, ${row.confidence}, ${row.completeness}, ${row.pitchTypes.length ? pitchTypes : sql`'{}'::text[]`},
        ${sports},
        ${row.openHours}::int4multirange, ${row.priceFrom?.amountVnd ?? null}::bigint,
        ${row.priceFrom?.unit ?? null}, ${row.priceFrom?.pitchType ?? null}, ${row.priceFrom?.sport ?? null},
        ${row.lastVerifiedAt?.toISOString() ?? null}::timestamptz, ${row.freshAt?.toISOString() ?? null}::timestamptz,
        ${row.sourceUpdatedAt.toISOString()}::timestamptz, now())
      on conflict (venue_id) do update set
        slug = excluded.slug, name = excluded.name, name_label = excluded.name_label,
        name_search = excluded.name_search,
        location = excluded.location, status = excluded.status, confidence = excluded.confidence,
        completeness = excluded.completeness, pitch_types = excluded.pitch_types,
        sports = excluded.sports, price_from_sport = excluded.price_from_sport,
        open_hours = excluded.open_hours, price_from_vnd = excluded.price_from_vnd,
        price_from_unit = excluded.price_from_unit, price_from_pitch_type = excluded.price_from_pitch_type,
        last_verified_at = excluded.last_verified_at, fresh_at = excluded.fresh_at,
        source_updated_at = excluded.source_updated_at, refreshed_at = now()`)
    const keep = prices.map((p) => sql`${p.factKey}`)
    await tx.execute(sql`
      delete from venue_search_prices where venue_id = ${row.venueId}
      ${keep.length ? sql`and fact_key not in (${sql.join(keep, sql`, `)})` : sql``}`)
    for (const p of prices) {
      await tx.execute(sql`
        insert into venue_search_prices (venue_id, fact_key, pitch_type, sport, week_minutes, amount_vnd, unit)
        values (${p.venueId}, ${p.factKey}, ${p.pitchType}, ${p.sport}, ${p.weekMinutes}::int4multirange,
          ${p.amountVnd}::bigint, ${p.unit})
        on conflict (venue_id, fact_key) do update set pitch_type = excluded.pitch_type,
          sport = excluded.sport,
          week_minutes = excluded.week_minutes, amount_vnd = excluded.amount_vnd, unit = excluded.unit`)
    }
    upserted++
  }
  return { upserted, removed }
}

/**
 * Brings the venue search read model up to date with venues and venue_facts (ADR 0027).
 * Incremental by default (only venues changed since their row was built); `all: true`
 * rebuilds every row. One short transaction per batch; each venue is locked while
 * its search row is rebuilt (advisory lock), so concurrent refreshes serialize per venue and converge
 * on the same rows. Idempotent: a second run with no source changes does nothing.
 * Run it after ingest or the daily recompute (`pnpm --filter @scm/core discovery:refresh`).
 */
export async function refreshVenueSearch(
  db: Database,
  actor: VenueActor,
  opts: { all?: boolean; batchSize?: number; config?: DiscoveryConfig; venueIds?: string[] } = {},
): Promise<RefreshResult> {
  const batchSize = opts.batchSize ?? 200
  const config = opts.config ?? DEFAULT_DISCOVERY_CONFIG
  const result: RefreshResult = { scanned: 0, upserted: 0, removed: 0 }
  if (opts.venueIds) {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    const ids = [...new Set(opts.venueIds.filter((id) => UUID.test(id)))].sort()
    for (let i = 0; i < ids.length; i += batchSize) {
      const batch = ids.slice(i, i + batchSize)
      const r = await withVenueWriter(db, actor, (tx) => refreshVenues(tx, batch, config))
      result.scanned += batch.length
      result.upserted += r.upserted
      result.removed += r.removed
    }
    return result
  }
  let after: string | null = null
  for (;;) {
    const cursor: string | null = after
    const r = await withVenueWriter(db, actor, async (tx) => {
      const ids = await staleBatch(tx, cursor, batchSize, opts.all ?? false)
      return { ids, ...(await refreshVenues(tx, ids, config)) }
    })
    result.scanned += r.ids.length
    result.upserted += r.upserted
    result.removed += r.removed
    if (r.ids.length < batchSize) return result
    after = r.ids[r.ids.length - 1]!
  }
}
