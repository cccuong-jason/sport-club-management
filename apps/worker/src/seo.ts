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
  loadWards,
  parseAddress,
  provinceIndex,
  provinceOf,
  wardBoundaries,
  wardIndex,
  wardMapping,
  wardShapesFor,
  type Area,
  type WardBoundaries,
  type WardIndex,
  type WardMapping,
  type WardUnit,
} from '@scm/crawler'
import type { JobHandler } from './scheduler'

/*
 * SEO pages in the worker (ADR 0043). Core keeps the projections; the worker supplies the
 * placement (the crawler's address parser, the extract's province partition, the ward list,
 * the OSM ward outlines and the 2025 mapping of former wards) and the revalidation transport
 * (SEO_REVALIDATE_URL / SEO_REVALIDATE_SECRET, never logged).
 */

export type WardSources = {
  wards: WardIndex
  /** Former wards to current units (ADR 0047); null: not used. */
  mapping: WardMapping | null
  /** OSM outlines of the current units (ADR 0047); null: none built yet. */
  boundaries: WardBoundaries | null
}

/** A pin closer than this to a ward's edge places no ward (outlines are simplified to 10 m). */
export const BOUNDARY_MARGIN_M = 20

/**
 * Province by address first (the parser maps former provinces to the 34 current ones), else
 * by the pin as the OSM extract partitions the country. An address that names a ward but no
 * province is placed by the ward when the name is unique in the country and the pin, if any,
 * agrees. The ward, always a current unit of that province (ADR 0046, 0047), from:
 *
 *   1. address   the address in the two-level form of July 2025 (no former district, no former
 *                province, not a numbered ward) names a unit of the official list;
 *   2. boundary  else an OSM outline holds a precise pin, at least its accuracy (and 20 m)
 *                inside the edge;
 *   3. mapping   else the address names a former ward (with its former district when the
 *                name occurs twice) that went whole into one new unit.
 *
 * Nothing else: a former ward split between new units and an imprecise pin give the province
 * only.
 */
export function seoAreaClassifier(
  areas: Area[] = loadAreas(),
  sources: Partial<WardSources> = {},
): AreaClassifier {
  const wards = sources.wards ?? wardIndex()
  const mapping = sources.mapping === undefined ? wardMapping() : sources.mapping
  const boundaries = sources.boundaries ?? null
  const index = provinceIndex(areas)
  const parse = (id: string | null | undefined) => {
    const r = ProvinceId.safeParse(id)
    return r.success ? r.data : null
  }
  const wardOf = (u: WardUnit, wardBasis: 'address' | 'boundary' | 'mapping') => ({
    ward: u.name,
    wardSlug: wards.ambiguous(u) ? codeSlug(u) : null,
    wardBasis,
  })
  const version = [
    'wards-v2',
    mapping ? 'mapping-v1' : null,
    boundaries ? `osm-${boundaries.md5}` : null,
  ]
    .filter(Boolean)
    .join('+')
  return {
    version,
    placeOf({ address, location }) {
      const parsed = address ? parseAddress(address, index) : null
      if (parsed?.country === 'foreign') return null
      const w = parsed?.ward?.trim() ?? ''
      // Numbered wards ("ward 5") were all merged away in 2025: they are former wards.
      const current = w !== '' && !/^\d+$/.test(w) && !parsed?.district && !parsed?.legacyProvince
      let provinceId: ProvinceId
      let basis: 'address' | 'location'
      const byAddress = parse(parsed?.provinceId)
      if (byAddress) {
        const unit = current ? wards.match(byAddress, w) : null
        if (unit) return { provinceId: byAddress, basis: 'address', ...wardOf(unit, 'address') }
        provinceId = byAddress
        basis = 'address'
      } else {
        // The OSM extract's partition rule: the box the pin lies deepest inside (polygon when
        // known), else the nearest box within the gap. Same answer as the crawl's area runs.
        const byPin = location ? parse(provinceOf(location, areas)?.id) : null
        const unit = current ? wards.match(null, w) : null
        const byWard = unit ? parse(unit.provinceId) : null
        if (unit && byWard && (byPin === null || byPin === byWard)) {
          return { provinceId: byWard, basis: 'address', ...wardOf(unit, 'address') }
        }
        if (!byPin) return null
        provinceId = byPin
        basis = 'location'
      }
      if (boundaries && location?.precise === true) {
        const margin = Math.max(BOUNDARY_MARGIN_M, location.accuracyM ?? 0)
        const unit = boundaries.unitAt(location, margin)
        if (unit && unit.provinceId === provinceId) {
          return { provinceId, basis, ...wardOf(unit, 'boundary') }
        }
      }
      if (mapping && w !== '') {
        const hit = mapping.lookup(provinceId, w, parsed?.district ?? null)
        if (hit && hit.unit.provinceId === provinceId) {
          return { provinceId, basis, ...wardOf(hit.unit, 'mapping') }
        }
      }
      return { provinceId, basis, ward: null }
    },
  }
}

/**
 * The classifier with the ward outlines of the cached OSM extract (CRAWL_CACHE_DIR), built on
 * first use and again when the extract changes (its md5). Without a cache directory, or before
 * the first download, or when the outlines cannot be built: no boundaries (logged).
 */
export function seoClassifierLoader(opts: {
  areas?: Area[]
  cacheDir: string | null
  log?: (event: Record<string, unknown>) => void
}): () => Promise<AreaClassifier> {
  const areas = opts.areas ?? loadAreas()
  const units = loadWards().units
  const wards = wardIndex(units)
  const mapping = wardMapping(undefined, units)
  let memo: { md5: string | null; classifier: AreaClassifier } | null = null
  return async () => {
    let boundaries: WardBoundaries | null = null
    if (opts.cacheDir) {
      try {
        const shapes = await wardShapesFor(opts.cacheDir, { units, areas })
        if (shapes && memo?.md5 === shapes.md5) return memo.classifier
        if (shapes) {
          boundaries = wardBoundaries(shapes, units)
          opts.log?.({
            event: 'seo_ward_outlines',
            outlines: boundaries.size,
            unmatched: shapes.stats.unmatched.length,
            duplicates: shapes.stats.duplicates,
          })
        }
      } catch (e) {
        opts.log?.({
          event: 'seo_ward_outlines_failed',
          name: e instanceof Error ? e.name : 'error',
        })
      }
    }
    const md5 = boundaries?.md5 ?? null
    if (memo && memo.md5 === md5) return memo.classifier
    memo = { md5, classifier: seoAreaClassifier(areas, { wards, mapping, boundaries }) }
    return memo.classifier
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
  classifier: AreaClassifier | (() => Promise<AreaClassifier>)
}): JobHandler {
  return async ({ now }) => {
    const classifier =
      typeof deps.classifier === 'function' ? await deps.classifier() : deps.classifier
    const r = await refreshSeoPages(deps.db, { classifier, now: now() })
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
    `wards by: address ${r.wardBases.address}, OSM outline ${r.wardBases.boundary}, former-ward mapping ${r.wardBases.mapping}`,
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
