import { appendFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import golden from '../fixtures/crawl-verification-golden.json'
import {
  goldenReport,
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
const report = goldenReport(venues, now)
const floors = golden.floors

const pct = (x: number | null) => (x === null ? '-' : `${Math.round(x * 1000) / 10}%`)
const row = (label: string, c: GoldenCounts) =>
  `| ${label} | ${c.facts} | ${c.correct} | ${c.wrong} | ${c.unknown} | ${pct(c.precision)} |`
const header = (what: string) => [
  `| ${what} | facts | correct | wrong | unknown | precision |`,
  '| --- | --- | --- | --- | --- | --- |',
]
const VERDICTS = ['corroborated', 'single_source', 'conflicting', 'stale'] as const

function markdown(r: GoldenReport): string {
  return [
    `### Crawl verification golden set (${r.venues} venues, ${golden.method})`,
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
    `Existence against "is a football venue" (${r.existence.labelledVenues} labelled, ${r.existence.realVenues} real):`,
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

describe('crawl verification golden set', () => {
  test('100 labelled venues from every stratum', () => {
    expect(venues).toHaveLength(100)
    expect(new Set(venues.map((v) => v.stratum)).size).toBeGreaterThanOrEqual(3)
    expect(venues.every((v) => v.observations.length > 0)).toBe(true)
    expect(venues.every((v) => v.labels.length > 0)).toBe(true)
  })

  test('precision floors (corroborated only once enough of it is labelled)', () => {
    const md = markdown(report)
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

  test('the numbers recorded in the ADR are the numbers measured', () => {
    expect({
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
