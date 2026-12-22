import {
  refreshCoverage,
  sourceLabeler,
  type CoverageClassifier,
  type CoverageCounts,
  type CoverageReport,
  type Database,
} from '@scm/core'
import type { JobHandler } from './scheduler'
import { loadAreas, parseAddress, provinceIndex, provinceOf, type Area } from '@scm/crawler'

/*
 * Coverage reporting in the worker (ADR 0036). Core keeps the projection and its SQL; the
 * worker supplies what core cannot know: which province an address or a pin is in (the
 * crawler's address parser and area boxes) and which registry source a directory host is.
 */

/**
 * Province by address first (the parser maps former provinces to the 34 current ones), else
 * by the pin as the OSM extract partitions the country (`provinceOf`: the box the pin lies
 * deepest inside, its polygon when known, else the nearest box within the gap). The same rule
 * places SEO pages (ADR 0043) and the crawl's area runs, so a venue counts in one province
 * everywhere (ADR 0046; the smallest box put central Ho Chi Minh City in Dong Thap). The pin
 * is still the weaker basis and is reported as such.
 */
export function coverageClassifier(
  directoryHosts: Record<string, string>,
  areas: Area[] = loadAreas(),
): CoverageClassifier {
  const index = provinceIndex(areas)
  return {
    provinceOf({ address, location }) {
      if (address) {
        const parsed = parseAddress(address, index)
        if (parsed.provinceId && parsed.country !== 'foreign')
          return { provinceId: parsed.provinceId, basis: 'address' }
      }
      if (location) {
        const hit = provinceOf(location, areas)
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

/** Per sport (ADR 0058): what is known for each, then venues per province and sport (the gaps). */
function sportTables(rows: CoverageReport['sports']): string[] {
  const sports = [...new Set(rows.map((r) => r.sport))]
  const places = [...new Set(rows.map((r) => r.provinceId))]
  const at = new Map(rows.map((r) => [`${r.provinceId}|${r.sport}`, r]))
  const scope = places[0]! // the country first, or the one province asked for
  return [
    grid([
      ['sport', 'venues', 'shown', 'price', 'courts', 'surface', 'cover', 'contact'],
      ...sports.map((s) => {
        const r = at.get(`${scope}|${s}`)!
        const facts = [r.withPrice, r.withCourts, r.withSurface, r.withCover, r.withContact]
        return [s, String(r.venues), String(r.publishable), ...facts.map((n) => pct(n, r.venues))]
      }),
    ]),
    ...(places.length > 1
      ? [
          '',
          grid([
            ['venues by sport', ...sports],
            ...places
              .filter((p) => p !== '*')
              .map((p) => [p, ...sports.map((s) => String(at.get(`${p}|${s}`)?.venues ?? 0))]),
          ]),
        ]
      : []),
  ]
}

/** The report as text tables: totals, per source, per province (nationwide), per sport, overlap. */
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
  if (r.sports.length) out.push('', ...sportTables(r.sports))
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
