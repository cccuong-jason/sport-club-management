import {
  refreshCoverage,
  sourceLabeler,
  type CoverageClassifier,
  type CoverageCounts,
  type CoverageReport,
  type Database,
} from '@scm/core'
import type { JobHandler } from './scheduler'
import { loadAreas, parseAddress, provinceIndex, type Area } from '@scm/crawler'

/*
 * Coverage reporting in the worker (ADR 0036). Core keeps the projection and its SQL; the
 * worker supplies what core cannot know: which province an address or a pin is in (the
 * crawler's address parser and area boxes) and which registry source a directory host is.
 */

/**
 * Province by address first (the parser maps former provinces to the 34 current ones), else
 * by the pin: the smallest province box that contains it. Boxes overlap at borders, so the
 * pin is the weaker basis and is reported as such.
 */
export function coverageClassifier(
  directoryHosts: Record<string, string>,
  areas: Area[] = loadAreas(),
): CoverageClassifier {
  const index = provinceIndex(areas)
  const provinces = areas
    .filter((a) => a.kind !== 'district')
    .map((a) => ({
      id: a.id,
      box: a.bbox,
      size: (a.bbox.north - a.bbox.south) * (a.bbox.east - a.bbox.west),
    }))
    .sort((a, b) => a.size - b.size || (a.id < b.id ? -1 : 1))
  return {
    provinceOf({ address, location }) {
      if (address) {
        const parsed = parseAddress(address, index)
        if (parsed.provinceId && parsed.country !== 'foreign')
          return { provinceId: parsed.provinceId, basis: 'address' }
      }
      if (location) {
        const { lat, lng } = location
        const hit = provinces.find(
          (p) => lat >= p.box.south && lat <= p.box.north && lng >= p.box.west && lng <= p.box.east,
        )
        if (hit) return { provinceId: hit.id, basis: 'location' }
      }
      return null
    },
    labelOf: sourceLabeler(directoryHosts),
  }
}

const pct = (n: number, of: number) => (of === 0 ? '-' : `${Math.round((n * 100) / of)}%`)

const COLUMNS: [string, (c: CoverageCounts) => string][] = [
  ['venues', (c) => String(c.venues)],
  ['price', (c) => pct(c.withPrice, c.venues)],
  ['phone', (c) => pct(c.withPhone, c.venues)],
  ['zalo', (c) => pct(c.withZalo, c.venues)],
  ['pin', (c) => pct(c.withLocation, c.venues)],
  ['precise', (c) => pct(c.locationPrecise, c.venues)],
  ['hours', (c) => pct(c.withHours, c.venues)],
  ['photos', (c) => pct(c.withPhotos, c.venues)],
  ['verified', (c) => pct(c.verified, c.venues)],
  ['unique', (c) => String(c.uniqueVenues)],
]

function grid(rows: string[][]): string {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)))
  return rows
    .map((r) =>
      r
        .map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!)))
        .join('  ')
        .trimEnd(),
    )
    .join('\n')
}

/** The report as text tables: totals, per source, per province (nationwide), overlap. */
export function coverageTable(r: CoverageReport): string {
  const scope = r.provinceId ?? 'vietnam'
  const out: string[] = [
    `coverage: ${scope}  as of ${r.asOf ?? 'never (run the crawl_coverage_refresh job or --refresh)'}`,
    '',
  ]
  const head = ['', ...COLUMNS.map(([h]) => h)]
  const line = (label: string, c: CoverageCounts) => [label, ...COLUMNS.map(([, f]) => f(c))]
  out.push(
    grid([
      ['source', ...head.slice(1)],
      line('all', r.totals),
      ...r.sources.map((s) => line(s.sourceLabel, s)),
    ]),
  )
  if (r.provinces.length) {
    out.push(
      '',
      grid([['province', ...head.slice(1)], ...r.provinces.map((p) => line(p.provinceId, p))]),
    )
  }
  if (r.overlap.length) {
    out.push(
      '',
      grid([
        ['source a', 'source b', 'shared venues'],
        ...r.overlap.map((o) => [o.sourceA, o.sourceB, String(o.venues)]),
      ]),
    )
  }
  const placed = r.totals.placedByAddress + r.totals.placedByLocation
  out.push(
    '',
    `placed: ${placed}/${r.totals.venues} (address ${r.totals.placedByAddress}, pin ${r.totals.placedByLocation})`,
    `names: ${r.totals.venues - r.totals.generatedNames} from sources, ${r.totals.generatedNames} generated labels`,
  )
  return out.join('\n')
}

/** The crawl_coverage_refresh job: rebuilds the projection in batches, stops on a lost lease. */
export function coverageRefreshHandler(deps: {
  db: Database
  classifier: CoverageClassifier
}): JobHandler {
  return async ({ now, signal }) => {
    const r = await refreshCoverage(deps.db, { classifier: deps.classifier, now: now(), signal })
    return {
      venues: r.venues,
      written: r.written,
      unchanged: r.unchanged,
      stats: r.stats,
      overlaps: r.overlaps,
      batches: r.batches,
      pruned: r.pruned,
    }
  }
}
