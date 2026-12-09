import { createHash } from 'node:crypto'
import { asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { SourceKind } from '@scm/contract'
import type { Database, Tx } from '../../db/client'
import {
  coverageOverlap,
  coverageStats,
  venueCoverage,
  venueCoverageSources,
} from '../../db/crawl-coverage-schema'
import { withOpsRole } from '../../ops/repository/tx'
import { rowsOf, withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import {
  ALL,
  coverageDigest,
  CONTRIBUTED,
  emptyCounts,
  venueCoverage as computeVenueCoverage,
  type CoverageClassifier,
  type CoverageCounts,
  type CoverageStat,
  type OverlapStat,
  type VenueCoverage,
} from '../domain/coverage'

/*
 * Coverage projection (ADR 0036). refreshCoverage() walks every venue in id order, in
 * batches: it reads the venue's facts, references and observation sources, computes its row
 * (province, facts, pin precision, sources) and writes it only when its digest changed. Then
 * it rebuilds the pre-aggregated tables (coverage_stats, coverage_overlap) from the rows with
 * one GROUP BY each, in one transaction, so a report never sees half a refresh. Reports read
 * only the aggregates by primary key: a nationwide report is a few hundred rows.
 *
 * Writes as scm_venue_writer (venue data is global, ADR 0015); reports read as
 * scm_ops_reader (the API) or scm_venue_writer (the worker's CLI).
 *
 * Merged venues (ADR 0037): only canonical venues (merged_into_id null) get a row. A member's
 * references and observations count for its canonical venue, rows of venues merged since the
 * last refresh are pruned before the aggregates are rebuilt, and a canonical venue's member set
 * is part of its digest, so a merge or a split rewrites its row.
 */

export const COVERAGE_ACTOR: VenueActor = { kind: 'service', id: 'coverage-refresh' }

export type RefreshCoverageResult = {
  venues: number
  written: number
  unchanged: number
  stats: number
  overlaps: number
  batches: number
  /** Rows removed because their venue was merged into another one. */
  pruned: number
}

const FACT_FIELDS = ['address', 'location', 'price', 'phone', 'zalo', 'opening_hours', 'photo']
/** Host of an absolute URL reference, lower case without `www.` (null for other refs). */
const HOST_SQL = (col: string) =>
  sql.raw(
    `nullif(regexp_replace(lower(substring(${col} from '^[A-Za-z][A-Za-z0-9+.-]*://(?:[^/?#@]*@)?([^/?#:@]+)')), '^www\\.', ''), '')`,
  )

/** The row digest; a canonical venue with members also hashes its sorted member ids. */
const digest = (row: VenueCoverage, members: readonly string[] = []) => {
  const h = createHash('sha256').update(coverageDigest(row))
  if (members.length) h.update(`\u0000members:${[...members].sort().join(',')}`)
  return h.digest('hex')
}

type Batch = { rows: VenueCoverage[]; membersOf: Map<string, string[]> }

async function computeBatch(
  tx: Tx,
  ids: string[],
  statusOf: Map<string, { status: string; nameSource: string }>,
  classifier: CoverageClassifier,
): Promise<Batch> {
  const idList = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  // Venues merged into one of these: their references and observations count for it.
  const members = rowsOf<{ id: string; canonical: string }>(
    await tx.execute(sql`
      select id, merged_into_id as canonical from venues
      where merged_into_id in (${idList}) order by id`),
  )
  const canonicalOf = new Map(members.map((m) => [m.id, m.canonical]))
  const membersOf = new Map<string, string[]>()
  for (const m of members) membersOf.set(m.canonical, [...(membersOf.get(m.canonical) ?? []), m.id])
  const allList = sql.join(
    [...ids, ...members.map((m) => m.id)].map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const fieldList = sql.join(
    FACT_FIELDS.map((f) => sql`${f}`),
    sql`, `,
  )
  const facts = rowsOf<{ venue_id: string; field: string; value: unknown }>(
    await tx.execute(sql`
      select venue_id, field::text as field, value from venue_facts
      where venue_id in (${idList}) and field::text in (${fieldList})
      order by venue_id, field, fact_key`),
  )
  const refs = rowsOf<{ venue_id: string; source: SourceKind; host: string | null }>(
    await tx.execute(sql`
      select distinct venue_id, source::text as source, ${HOST_SQL('source_ref')} as host
      from venue_sources where venue_id in (${allList})`),
  )
  const contributed = sql.join(
    CONTRIBUTED.map((f) => sql`${f}`),
    sql`, `,
  )
  const contributions = rowsOf<{
    venue_id: string
    field: string
    source: SourceKind
    host: string | null
  }>(
    await tx.execute(sql`
      select distinct venue_id, field::text as field, source::text as source,
        ${HOST_SQL('source_ref')} as host
      from observations
      where venue_id in (${allList}) and field::text in (${contributed})`),
  )
  const group = <T extends { venue_id: string }>(list: T[]) => {
    const m = new Map<string, T[]>()
    for (const r of list) {
      const key = canonicalOf.get(r.venue_id) ?? r.venue_id
      m.set(key, [...(m.get(key) ?? []), r])
    }
    return m
  }
  const factsBy = group(facts)
  const refsBy = group(refs)
  const contribBy = group(contributions)
  const rows = ids.map((venueId) =>
    computeVenueCoverage(
      {
        venueId,
        status: statusOf.get(venueId)!.status,
        nameSource: statusOf.get(venueId)!.nameSource === 'generated' ? 'generated' : 'observed',
        facts: factsBy.get(venueId) ?? [],
        references: refsBy.get(venueId) ?? [],
        contributions: contribBy.get(venueId) ?? [],
      },
      classifier,
    ),
  )
  return { rows, membersOf }
}

/**
 * Recomputes the projection. `signal` stops between batches (the scheduler's lease); the
 * aggregates are then rebuilt from what is there, so a stopped refresh still leaves a
 * consistent report.
 */
export async function refreshCoverage(
  db: Database,
  opts: {
    classifier: CoverageClassifier
    now: Date
    batchSize?: number
    signal?: AbortSignal
  },
): Promise<RefreshCoverageResult> {
  const batchSize = Math.max(1, Math.min(2_000, opts.batchSize ?? 500))
  const out: RefreshCoverageResult = {
    venues: 0,
    written: 0,
    unchanged: 0,
    stats: 0,
    overlaps: 0,
    batches: 0,
    pruned: 0,
  }
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    if (opts.signal?.aborted) break
    const done = await withVenueWriter(db, COVERAGE_ACTOR, async (tx) => {
      const batch = rowsOf<{ id: string; status: string; name_source: string }>(
        await tx.execute(sql`
          select id, status::text as status, name_source from venues
          where id > ${after}::uuid and merged_into_id is null
          order by id limit ${batchSize}`),
      )
      if (batch.length === 0) return true
      out.batches++
      out.venues += batch.length
      const ids = batch.map((b) => b.id)
      after = ids[ids.length - 1]!
      const { rows, membersOf } = await computeBatch(
        tx,
        ids,
        new Map(batch.map((b) => [b.id, { status: b.status, nameSource: b.name_source }])),
        opts.classifier,
      )
      const existing = await tx
        .select({ venueId: venueCoverage.venueId, rowHash: venueCoverage.rowHash })
        .from(venueCoverage)
        .where(inArray(venueCoverage.venueId, ids))
        .for('update')
      const hashOf = new Map(existing.map((e) => [e.venueId, e.rowHash]))
      const changed = rows
        .map((r) => ({ row: r, hash: digest(r, membersOf.get(r.venueId)) }))
        .filter((r) => hashOf.get(r.row.venueId) !== r.hash)
      out.unchanged += rows.length - changed.length
      if (changed.length === 0) return batch.length < batchSize
      out.written += changed.length
      const changedIds = changed.map((c) => c.row.venueId)
      await tx.delete(venueCoverageSources).where(inArray(venueCoverageSources.venueId, changedIds))
      await tx
        .insert(venueCoverage)
        .values(
          changed.map(({ row, hash }) => ({
            venueId: row.venueId,
            provinceId: row.provinceId,
            provinceBasis: row.provinceBasis,
            hasPrice: row.hasPrice,
            hasPhone: row.hasPhone,
            hasZalo: row.hasZalo,
            locationPrecision: row.locationPrecision,
            hasHours: row.hasHours,
            photoCount: row.photoCount,
            venueStatus: row.venueStatus,
            sourceCount: row.sourceCount,
            nameSource: row.nameSource,
            rowHash: hash,
            refreshedAt: opts.now,
          })),
        )
        .onConflictDoUpdate({
          target: venueCoverage.venueId,
          set: {
            provinceId: sql`excluded.province_id`,
            provinceBasis: sql`excluded.province_basis`,
            hasPrice: sql`excluded.has_price`,
            hasPhone: sql`excluded.has_phone`,
            hasZalo: sql`excluded.has_zalo`,
            locationPrecision: sql`excluded.location_precision`,
            hasHours: sql`excluded.has_hours`,
            photoCount: sql`excluded.photo_count`,
            venueStatus: sql`excluded.venue_status`,
            sourceCount: sql`excluded.source_count`,
            nameSource: sql`excluded.name_source`,
            rowHash: sql`excluded.row_hash`,
            refreshedAt: sql`excluded.refreshed_at`,
          },
        })
      const sources = changed.flatMap(({ row }) =>
        row.sources.map((s) => ({ venueId: row.venueId, ...s })),
      )
      if (sources.length) await tx.insert(venueCoverageSources).values(sources)
      return batch.length < batchSize
    })
    if (done) break
  }
  const agg = await rebuildAggregates(db, opts.now)
  out.stats = agg.stats
  out.overlaps = agg.overlaps
  out.pruned = agg.pruned
  return out
}

/** Province key as stored: an id, or 'unknown'; the grouping total (null) becomes '*'. */
const P = sql.raw(`coalesce(province_id, '${ALL}')`)
const VP = sql.raw(`coalesce(v.province_id, '${ALL}')`)

async function rebuildAggregates(db: Database, now: Date) {
  const at = now.toISOString()
  return withVenueWriter(db, COVERAGE_ACTOR, async (tx) => {
    // Rows of venues that no longer exist went with them (FK cascade). Rows of venues merged
    // since their last refresh go here, in the same transaction as the aggregates, so even an
    // aborted refresh reports canonical venues only (their sources go by cascade).
    const pruned = rowsOf<{ venue_id: string }>(
      await tx.execute(sql`
        delete from venue_coverage c using venues v
        where v.id = c.venue_id and v.merged_into_id is not null
        returning c.venue_id`),
    ).length
    await tx.delete(coverageStats)
    await tx.delete(coverageOverlap)
    // All sources per province, and nationwide (grouping set ()).
    await tx.execute(sql`
      insert into coverage_stats (province_id, source_label, venues, with_price, with_phone,
        with_zalo, with_location, location_precise, location_approximate, location_coarse,
        location_unknown, with_hours, with_photos, verified, multi_source, unique_venues,
        placed_by_address, placed_by_location, generated_names, refreshed_at)
      select ${P}, '*', count(*),
        count(*) filter (where has_price), count(*) filter (where has_phone),
        count(*) filter (where has_zalo), count(*) filter (where location_precision <> 'none'),
        count(*) filter (where location_precision = 'precise'),
        count(*) filter (where location_precision = 'approximate'),
        count(*) filter (where location_precision = 'coarse'),
        count(*) filter (where location_precision = 'unknown'),
        count(*) filter (where has_hours), count(*) filter (where photo_count > 0),
        count(*) filter (where venue_status = 'verified'),
        count(*) filter (where source_count > 1), count(*) filter (where source_count = 1),
        count(*) filter (where province_basis = 'address'),
        count(*) filter (where province_basis = 'location'),
        count(*) filter (where name_source = 'generated'),
        ${at}::timestamptz
      from venue_coverage
      group by grouping sets ((province_id), ())`)
    // Per source label: what that source gave.
    await tx.execute(sql`
      insert into coverage_stats (province_id, source_label, venues, with_price, with_phone,
        with_zalo, with_location, location_precise, location_approximate, location_coarse,
        location_unknown, with_hours, with_photos, verified, multi_source, unique_venues,
        placed_by_address, placed_by_location, generated_names, refreshed_at)
      select ${VP}, s.source_label, count(*),
        count(*) filter (where s.gave_price), count(*) filter (where s.gave_phone),
        count(*) filter (where s.gave_zalo),
        count(*) filter (where s.gave_location and v.location_precision <> 'none'),
        count(*) filter (where s.gave_location and v.location_precision = 'precise'),
        count(*) filter (where s.gave_location and v.location_precision = 'approximate'),
        count(*) filter (where s.gave_location and v.location_precision = 'coarse'),
        count(*) filter (where s.gave_location and v.location_precision = 'unknown'),
        count(*) filter (where s.gave_hours), count(*) filter (where s.gave_photo),
        count(*) filter (where v.venue_status = 'verified'),
        count(*) filter (where v.source_count > 1), count(*) filter (where v.source_count = 1),
        count(*) filter (where v.province_basis = 'address'),
        count(*) filter (where v.province_basis = 'location'),
        count(*) filter (where v.name_source = 'generated'),
        ${at}::timestamptz
      from venue_coverage_sources s join venue_coverage v on v.venue_id = s.venue_id
      group by grouping sets ((v.province_id, s.source_label), (s.source_label))`)
    // Pairs of labels that know the same venue (byte order, as the CHECK and the domain).
    await tx.execute(sql`
      insert into coverage_overlap (province_id, source_a, source_b, venues, refreshed_at)
      select ${VP}, a.source_label, b.source_label, count(*),
        ${at}::timestamptz
      from venue_coverage_sources a
      join venue_coverage_sources b
        on b.venue_id = a.venue_id and a.source_label collate "C" < b.source_label collate "C"
      join venue_coverage v on v.venue_id = a.venue_id
      group by grouping sets ((v.province_id, a.source_label, b.source_label),
        (a.source_label, b.source_label))`)
    const [counts] = rowsOf<{ stats: number | string; overlaps: number | string }>(
      await tx.execute(sql`
        select (select count(*) from coverage_stats) as stats,
               (select count(*) from coverage_overlap) as overlaps`),
    )
    return { stats: Number(counts!.stats), overlaps: Number(counts!.overlaps), pruned }
  })
}

// ---- reports ---------------------------------------------------------------------------

export type CoverageReport = {
  /** When the aggregates were built; null before the first refresh. */
  asOf: string | null
  /** The province asked for, or null for the nationwide report. */
  provinceId: string | null
  totals: CoverageCounts
  sources: (CoverageCounts & { sourceLabel: string })[]
  /** Nationwide report only: one row per province (and 'unknown'), all sources. */
  provinces: (CoverageCounts & { provinceId: string })[]
  overlap: { sourceA: string; sourceB: string; venues: number }[]
}

type StatRow = typeof coverageStats.$inferSelect

const countsOf = (r: StatRow): CoverageCounts => ({
  venues: r.venues,
  withPrice: r.withPrice,
  withPhone: r.withPhone,
  withZalo: r.withZalo,
  withLocation: r.withLocation,
  locationPrecise: r.locationPrecise,
  locationApproximate: r.locationApproximate,
  locationCoarse: r.locationCoarse,
  locationUnknown: r.locationUnknown,
  withHours: r.withHours,
  withPhotos: r.withPhotos,
  verified: r.verified,
  multiSource: r.multiSource,
  uniqueVenues: r.uniqueVenues,
  placedByAddress: r.placedByAddress,
  placedByLocation: r.placedByLocation,
  generatedNames: r.generatedNames,
})

/** The report for one province, or nationwide. Reads the aggregates only. */
export async function getCoverageReport(
  db: Database,
  opts: { provinceId?: string | null; as?: 'operator' | 'worker' } = {},
): Promise<CoverageReport> {
  const key = opts.provinceId ?? ALL
  const read = async (tx: Tx) => {
    const stats = await tx
      .select()
      .from(coverageStats)
      .where(eq(coverageStats.provinceId, key))
      .orderBy(asc(coverageStats.sourceLabel))
    const provinces =
      key === ALL
        ? await tx
            .select()
            .from(coverageStats)
            .where(sql`${coverageStats.sourceLabel} = '*' and ${coverageStats.provinceId} <> '*'`)
            .orderBy(asc(coverageStats.provinceId))
        : []
    const overlap = await tx
      .select()
      .from(coverageOverlap)
      .where(eq(coverageOverlap.provinceId, key))
      .orderBy(
        desc(coverageOverlap.venues),
        asc(coverageOverlap.sourceA),
        asc(coverageOverlap.sourceB),
      )
    return { stats, provinces, overlap }
  }
  const { stats, provinces, overlap } =
    opts.as === 'worker'
      ? await withVenueWriter(db, COVERAGE_ACTOR, read)
      : await withOpsRole(db, 'scm_ops_reader', read)
  const total = stats.find((s) => s.sourceLabel === ALL)
  const asOf = total?.refreshedAt ?? provinces[0]?.refreshedAt ?? null
  return {
    asOf: asOf ? asOf.toISOString() : null,
    provinceId: opts.provinceId ?? null,
    totals: total ? countsOf(total) : emptyCounts(),
    sources: stats
      .filter((s) => s.sourceLabel !== ALL)
      .map((s) => ({ sourceLabel: s.sourceLabel, ...countsOf(s) }))
      .sort((a, b) => b.venues - a.venues || a.sourceLabel.localeCompare(b.sourceLabel)),
    provinces: provinces.map((p) => ({ provinceId: p.provinceId, ...countsOf(p) })),
    overlap: overlap.map((o) => ({ sourceA: o.sourceA, sourceB: o.sourceB, venues: o.venues })),
  }
}

/** Raw aggregate rows (tests compare them with aggregateCoverage()). */
export async function listCoverageAggregates(
  db: Database,
): Promise<{ stats: CoverageStat[]; overlap: OverlapStat[] }> {
  return withVenueWriter(db, COVERAGE_ACTOR, async (tx) => {
    const stats = await tx.select().from(coverageStats)
    const overlap = await tx.select().from(coverageOverlap)
    return {
      stats: stats
        .map((s) => ({ provinceId: s.provinceId, sourceLabel: s.sourceLabel, ...countsOf(s) }))
        .sort((a, b) =>
          `${a.provinceId} ${a.sourceLabel}`.localeCompare(`${b.provinceId} ${b.sourceLabel}`),
        ),
      overlap: overlap
        .map((o) => ({
          provinceId: o.provinceId,
          sourceA: o.sourceA,
          sourceB: o.sourceB,
          venues: o.venues,
        }))
        .sort((a, b) =>
          `${a.provinceId} ${a.sourceA} ${a.sourceB}`.localeCompare(
            `${b.provinceId} ${b.sourceA} ${b.sourceB}`,
          ),
        ),
    }
  })
}
