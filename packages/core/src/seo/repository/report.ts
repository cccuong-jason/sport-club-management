import { sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { rowsOf, withVenueReader } from '../../venue-truth/repository/tx'

/*
 * Indexing report (ADR 0043): how many venue pages per province are indexable, and why the
 * others are not. Read as scm_app; used by the crawl CLI's --seo dry run and for operators.
 * Pages of venues that are not publishable (ADR 0048) are not served, so they are not counted.
 */

export type SeoProvinceCounts = {
  /** Current province id, or `unknown` for venues the classifier could not place. */
  provinceId: string
  venues: number
  indexable: number
  noindex: number
  /** Noindex pages per reason; a page with two reasons counts under both. */
  reasons: Record<string, number>
  /** Pages with a ward, and distinct wards. */
  withWard: number
  wards: number
}

export type SeoIndexingReport = {
  provinces: SeoProvinceCounts[]
  totals: Omit<SeoProvinceCounts, 'provinceId'>
  areas: { provinces: number; wards: number; indexableProvinces: number; indexableWards: number }
  slugs: { venues: number; generatedLabels: number; history: number }
  /** Pages with a ward by how it was found (ADR 0047): address, OSM outline, former-ward mapping. */
  wardBases: { address: number; boundary: number; mapping: number }
}

export async function getSeoIndexingReport(db: Database): Promise<SeoIndexingReport> {
  return withVenueReader(db, async (tx) => {
    const rows = rowsOf<{
      province: string
      venues: number
      indexable: number
      with_ward: number
      wards: number
    }>(
      await tx.execute(sql`
        select coalesce(p.province_id, 'unknown') as province, count(*)::int as venues,
          count(*) filter (where p.indexable)::int as indexable,
          count(p.ward_slug)::int as with_ward,
          count(distinct p.ward_slug)::int as wards
        from venue_pages p join venues v on v.id = p.venue_id
        where v.merged_into_id is null and v.publishable
        group by 1 order by 1`),
    )
    const reasons = rowsOf<{ province: string; reason: string; n: number }>(
      await tx.execute(sql`
        select coalesce(p.province_id, 'unknown') as province, r.reason, count(*)::int as n
        from venue_pages p join venues v on v.id = p.venue_id,
          unnest(p.noindex_reasons) as r(reason)
        where v.merged_into_id is null and v.publishable
        group by 1, 2 order by 1, 2`),
    )
    // Aggregates without GROUP BY always return one row.
    const [areas] = rowsOf<{ provinces: number; wards: number; ip: number; iw: number }>(
      await tx.execute(sql`
        select count(*) filter (where kind = 'province')::int as provinces,
          count(*) filter (where kind = 'ward')::int as wards,
          count(*) filter (where kind = 'province' and indexable)::int as ip,
          count(*) filter (where kind = 'ward' and indexable)::int as iw
        from seo_areas`),
    )
    const [slugs] = rowsOf<{ venues: number; generated: number; history: number }>(
      await tx.execute(sql`
        select (select count(*)::int from venues where merged_into_id is null) as venues,
          (select count(*)::int from venues where merged_into_id is null and name_source = 'generated') as generated,
          (select count(*)::int from venue_slugs) as history`),
    )
    const [bases] = rowsOf<{ address: number; boundary: number; mapping: number }>(
      await tx.execute(sql`
        select count(*) filter (where p.ward_basis = 'address')::int as address,
          count(*) filter (where p.ward_basis = 'boundary')::int as boundary,
          count(*) filter (where p.ward_basis = 'mapping')::int as mapping
        from venue_pages p join venues v on v.id = p.venue_id
        where v.merged_into_id is null and v.publishable`),
    )
    const provinces: SeoProvinceCounts[] = rows.map((r) => ({
      provinceId: r.province,
      venues: Number(r.venues),
      indexable: Number(r.indexable),
      noindex: Number(r.venues) - Number(r.indexable),
      reasons: Object.fromEntries(
        reasons.filter((x) => x.province === r.province).map((x) => [x.reason, Number(x.n)]),
      ),
      withWard: Number(r.with_ward),
      wards: Number(r.wards),
    }))
    const totals = provinces.reduce<SeoIndexingReport['totals']>(
      (t, p) => {
        for (const [k, n] of Object.entries(p.reasons)) t.reasons[k] = (t.reasons[k] ?? 0) + n
        return {
          venues: t.venues + p.venues,
          indexable: t.indexable + p.indexable,
          noindex: t.noindex + p.noindex,
          reasons: t.reasons,
          withWard: t.withWard + p.withWard,
          wards: t.wards + p.wards,
        }
      },
      { venues: 0, indexable: 0, noindex: 0, reasons: {}, withWard: 0, wards: 0 },
    )
    return {
      provinces,
      totals,
      areas: {
        provinces: Number(areas!.provinces),
        wards: Number(areas!.wards),
        indexableProvinces: Number(areas!.ip),
        indexableWards: Number(areas!.iw),
      },
      slugs: {
        venues: Number(slugs!.venues),
        generatedLabels: Number(slugs!.generated),
        history: Number(slugs!.history),
      },
      wardBases: {
        address: Number(bases!.address),
        boundary: Number(bases!.boundary),
        mapping: Number(bases!.mapping),
      },
    }
  })
}
