import { appendFileSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import golden from '../../config/crawl-verification-golden.json'
import {
  goldenReport,
  originsBelowGate,
  type GoldenCounts,
  type GoldenReport,
  type GoldenVenue,
} from '../../src/crawl-verification/domain'

/*
 * The golden set of crawl-only verification (ADR 0045, section 5;
 * docs/engineering/crawl-verification-golden-set.md): venues sampled from a real dry-run crawl,
 * the values their stored snapshots state labelled by hand. Prints the precision/recall tables
 * into the CI log (and the job summary on GitHub Actions) and fails below the floors.
 */

const venues = golden.venues as unknown as GoldenVenue[]
const now = new Date(golden.capturedAt)
const floors = golden.floors
// Every source, so each registry source's own precision shows (ADR 0048).
const all = goldenReport(venues, now)
const probation = originsBelowGate(all, floors.originGatePrecision, floors.minLabelledForOriginGate)
// What gets published: sources below the gate on probation.
const report = goldenReport(venues, now, undefined, { probationOrigins: new Set(probation) })

const pct = (x: number | null) => (x === null ? '-' : `${Math.round(x * 1000) / 10}%`)
const row = (label: string, c: GoldenCounts) =>
  `| ${label} | ${c.facts} | ${c.correct} | ${c.wrong} | ${c.unknown} | ${pct(c.precision)} |`
const header = (what: string) => [
  `| ${what} | facts | correct | wrong | unknown | precision |`,
  '| --- | --- | --- | --- | --- | --- |',
]
const VERDICTS = ['corroborated', 'single_source', 'conflicting', 'stale'] as const

function markdown(r: GoldenReport, title: string): string {
  return [
    `### Crawl verification golden set: ${title} (${r.venues} venues, ${golden.method})`,
    '',
    `Unpublished (only sources on probation know them): ${r.unpublished.venues} venues, ${r.unpublished.realVenues} real, ${r.unpublished.notVenues} not venues.`,
    '',
    'Leading value of each fact (existence excluded):',
    '',
    ...header('verdict'),
    ...VERDICTS.map((v) => row(v, r.byVerdict[v])),
    '',
    ...header('source kind'),
    ...Object.entries(r.bySource)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([s, c]) => row(s, c)),
    '',
    ...header('registry source'),
    ...Object.entries(r.byOrigin)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([s, c]) => row(s, c)),
    '',
    `Existence against "is a sports venue" (${r.existence.labelledVenues} labelled, ${r.existence.realVenues} real):`,
    '',
    ...header('verdict'),
    ...VERDICTS.map((v) => row(v, r.existence.byVerdict[v])),
    '',
    ...header('source kind'),
    ...Object.entries(r.existence.bySource)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([s, c]) => row(s, c)),
    '',
    `Corroborated recall: ${pct(r.corroboratedRecall)}; existence recall: ${pct(r.existence.recall)}.`,
    `Conflicting: ${r.conflicts.flagged} flagged, ${r.conflicts.withError} hold a wrong value (precision ${pct(r.conflicts.precision)}); ${r.conflicts.mixed} facts mix a right and a wrong value, ${r.conflicts.mixedFlagged} flagged (recall ${pct(r.conflicts.recall)}).`,
  ].join('\n')
}

const known = (c: GoldenCounts) => c.correct + c.wrong

// The crawl source registry (read as a file: core does not import the crawler).
const registry = JSON.parse(
  readFileSync(new URL('../../../crawler/config/sources.json', import.meta.url), 'utf8'),
) as { sources: { id: string; trust?: string }[] }

describe('crawl verification golden set', () => {
  test('labelled venues from every stratum, other sports included', () => {
    expect(venues).toHaveLength(109)
    const sports = new Set(
      venues.flatMap((v) =>
        v.observations.flatMap((o) =>
          o.field === 'sport' ? [(o.value as { sport: string }).sport] : [],
        ),
      ),
    )
    for (const s of [
      'badminton',
      'pickleball',
      'tennis',
      'table_tennis',
      'basketball',
      'volleyball',
    ])
      expect(sports).toContain(s)
    expect(new Set(venues.map((v) => v.stratum)).size).toBeGreaterThanOrEqual(3)
    expect(venues.every((v) => v.observations.length > 0)).toBe(true)
    expect(venues.every((v) => v.labels.length > 0)).toBe(true)
  })

  test('precision floors (corroborated only once enough of it is labelled)', () => {
    const md = [
      markdown(all, 'every source'),
      `Below the ${pct(floors.originGatePrecision)} gate, on probation: ${probation.join(', ') || 'none'}.`,
      markdown(report, 'published (probation applied)'),
    ].join('\n\n')
    console.log(md)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`)
    expect(report.byVerdict.single_source.precision!).toBeGreaterThanOrEqual(
      floors.singleSourcePrecision,
    )
    expect(report.existence.byVerdict.single_source.precision!).toBeGreaterThanOrEqual(
      floors.singleSourceExistencePrecision,
    )
    if (known(report.byVerdict.corroborated) >= floors.minLabelledForCorroboratedFloor) {
      expect(report.byVerdict.corroborated.precision!).toBeGreaterThanOrEqual(
        floors.corroboratedPrecision,
      )
    }
  })

  test('every registry source below the precision gate is on probation in the registry', () => {
    const onProbation = registry.sources.filter((s) => s.trust === 'probation').map((s) => s.id)
    const ids = new Set(registry.sources.map((s) => s.id))
    for (const origin of probation) {
      expect(ids.has(origin)).toBe(true)
      expect(onProbation).toContain(origin)
    }
  })

  test('the numbers recorded in the ADR are the numbers measured', () => {
    const precisionBy = (r: Record<string, GoldenCounts>) =>
      Object.fromEntries(Object.entries(r).map(([s, c]) => [s, c.precision]))
    expect({
      probation,
      allSingleSourcePrecision: all.byVerdict.single_source.precision,
      byOrigin: precisionBy(all.byOrigin),
      existenceByOrigin: precisionBy(all.existence.byOrigin),
      unpublished: report.unpublished,
      corroboratedPrecision: report.byVerdict.corroborated.precision,
      corroboratedFacts: report.byVerdict.corroborated.facts,
      singleSourcePrecision: report.byVerdict.single_source.precision,
      singleSourceExistencePrecision: report.existence.byVerdict.single_source.precision,
      bySource: Object.fromEntries(
        Object.entries(report.bySource).map(([s, c]) => [s, c.precision]),
      ),
      existenceBySource: Object.fromEntries(
        Object.entries(report.existence.bySource).map(([s, c]) => [s, c.precision]),
      ),
      conflictsFlagged: report.conflicts.flagged,
    }).toEqual(golden.measured)
  })
})
