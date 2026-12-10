import {
  dispatchSeoRevalidation,
  getSeoIndexingReport,
  refreshSeoPages,
  sitemapParts,
  type SeoIndexingReport,
  type AreaClassifier,
  type Database,
  type Revalidator,
  wardSlugOf,
} from '@scm/core'
import { ProvinceId } from '@scm/contract'
import {
  loadAreas,
  parseAddress,
  provinceIndex,
  provinceOf,
  wardIndex,
  type Area,
  type WardIndex,
  type WardUnit,
} from '@scm/crawler'
import type { JobHandler } from './scheduler'

/*
 * SEO pages in the worker (ADR 0043). Core keeps the projections; the worker supplies the
 * placement (the crawler's address parser and the extract's province partition) and the
 * revalidation transport (SEO_REVALIDATE_URL / SEO_REVALIDATE_SECRET, never logged).
 */

/**
 * Province by address first (the parser maps former provinces to the 34 current ones), else
 * by the pin as the OSM extract partitions the country. A ward only from an address in the
 * current two-level form (no former district, no former province, not a numbered ward: older
 * forms name wards that the 2025 reform merged or renamed) and only when the official ward
 * list knows it (ADR 0046): the page then carries the official name. An address that names a
 * ward but no province is placed by the ward when the name is unique in the country and the
 * pin, if any, agrees.
 */
export function seoAreaClassifier(
  areas: Area[] = loadAreas(),
  wards: WardIndex = wardIndex(),
): AreaClassifier {
  const index = provinceIndex(areas)
  const parse = (id: string | null | undefined) => {
    const r = ProvinceId.safeParse(id)
    return r.success ? r.data : null
  }
  const wardOf = (u: WardUnit) => ({
    ward: u.name,
    wardSlug: wards.ambiguous(u) ? codeSlug(u) : null,
  })
  return {
    placeOf({ address, location }) {
      const parsed = address ? parseAddress(address, index) : null
      if (parsed?.country === 'foreign') return null
      const w = parsed?.ward?.trim() ?? ''
      // Numbered wards ("ward 5") were all merged away in 2025: without a district they name nothing.
      const current = w !== '' && !/^\d+$/.test(w) && !parsed?.district && !parsed?.legacyProvince
      const byAddress = parse(parsed?.provinceId)
      if (byAddress) {
        const unit = current ? wards.match(byAddress, w) : null
        return {
          provinceId: byAddress,
          basis: 'address',
          ...(unit ? wardOf(unit) : { ward: null }),
        }
      }
      // The OSM extract's partition rule: the box the pin lies deepest inside (polygon when
      // known), else the nearest box within the gap. Same answer as the crawl's area runs.
      const byPin = location ? parse(provinceOf(location, areas)?.id) : null
      const unit = current ? wards.match(null, w) : null
      const byWard = unit ? parse(unit.provinceId) : null
      if (unit && byWard && (byPin === null || byPin === byWard)) {
        return { provinceId: byWard, basis: 'address', ...wardOf(unit) }
      }
      return byPin ? { provinceId: byPin, basis: 'location', ward: null } : null
    },
  }
}

/** Two units of one province whose names fold alike: the GSO code tells their pages apart. */
function codeSlug(u: WardUnit): string {
  const base = (wardSlugOf(u.name) ?? u.kind.replace('_', '-')).slice(0, 74).replace(/-+$/, '')
  return `${base}-${u.code}`
}

/** seo_pages_refresh: placement of changed venues, pruning of merged ones, area pages. */
export function seoPagesRefreshHandler(deps: {
  db: Database
  classifier: AreaClassifier
}): JobHandler {
  return async ({ now }) => {
    const r = await refreshSeoPages(deps.db, { classifier: deps.classifier, now: now() })
    return { ...r }
  }
}

/** seo_revalidate: queued page events to the web's revalidate endpoint (drained without one). */
export function seoRevalidateHandler(deps: {
  db: Database
  revalidator: Revalidator | null
}): JobHandler {
  return async ({ now }) => {
    const r = await dispatchSeoRevalidation(deps.db, { revalidator: deps.revalidator, now: now() })
    return { ...r }
  }
}

const REASON_COLUMNS = ['possibly_closed', 'generated_single_source', 'thin'] as const

/** The --seo dry-run report as text: venue pages per province, areas, sitemap files. */
export function seoTable(
  r: SeoIndexingReport,
  sitemap: { files: number; perFile: number },
): string {
  const head = [
    'province',
    'venues',
    'index',
    'noindex',
    ...REASON_COLUMNS.map((c) => c.replace(/_/g, '-')),
    'ward',
    'wards',
  ]
  const line = (label: string, c: SeoIndexingReport['totals']) => [
    label,
    String(c.venues),
    String(c.indexable),
    String(c.noindex),
    ...REASON_COLUMNS.map((k) => String(c.reasons[k] ?? 0)),
    String(c.withWard),
    String(c.wards),
  ]
  const rows = [head, ...r.provinces.map((p) => line(p.provinceId, p)), line('all', r.totals)]
  const widths = head.map((_, i) => Math.max(...rows.map((row) => row[i]!.length)))
  const grid = rows
    .map((row) =>
      row.map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join('  '),
    )
    .join('\n')
  return [
    'seo pages (ADR 0043)',
    '',
    grid,
    '',
    `areas: ${r.areas.indexableProvinces}/${r.areas.provinces} provinces and ${r.areas.indexableWards}/${r.areas.wards} wards indexable`,
    `slugs: ${r.slugs.venues} venues (${r.slugs.generatedLabels} from generated labels), ${r.slugs.history} history rows`,
    `sitemap: ${sitemap.files} venue files of at most ${sitemap.perFile} venues, plus areas.xml`,
  ].join('\n')
}

/** --seo (dry run): places venues, builds the area pages, and reports indexability. */
export async function seoDryRun(db: Database, classifier: AreaClassifier) {
  const now = new Date()
  // Pages exist from the recompute at ingest; the refresh places them and builds areas.
  const refresh = await refreshSeoPages(db, { classifier, now })
  const report = await getSeoIndexingReport(db)
  const { parts, perFile } = await sitemapParts(db)
  return { refresh, report, sitemap: { files: parts.length, perFile } }
}
