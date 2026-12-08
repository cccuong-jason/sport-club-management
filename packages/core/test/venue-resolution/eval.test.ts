import { appendFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import evalSet from '../fixtures/venue-match-eval.json'
import {
  bandReport,
  DEFAULT_MATCHER_CONFIG,
  scoreLabelledPairs,
  thresholdTable,
  type LabelledPair,
} from '../../src/venue-resolution/domain'
import { legacyMatchCandidate } from './legacy-rules'

/*
 * The quality bar of entity resolution (ADR 0037), measured on the labelled evaluation set
 * (scripts/build-venue-match-eval.mjs). Prints the precision/recall table into the CI log
 * (and the job summary on GitHub Actions) and fails if auto-merge precision drops below 0.98.
 */

const pairs = evalSet.pairs as unknown as LabelledPair[]
const scored = scoreLabelledPairs(pairs)
const report = bandReport(scored)
const thresholds = [-3, -2, -1.5, -1, 0, 1, 2, 3, 3.5, 4, 4.5, 5, 6, 7, 8]
const table = thresholdTable(scored, thresholds)

function markdown(): string {
  const lines = [
    `### Venue matcher ${DEFAULT_MATCHER_CONFIG.version} on the evaluation set (${report.pairs} pairs: ${report.same} same, ${report.different} different)`,
    '',
    `Bands: auto-merge >= ${DEFAULT_MATCHER_CONFIG.bands.autoMerge}, review >= ${DEFAULT_MATCHER_CONFIG.bands.review} (vetoes move auto-merge pairs to review).`,
    '',
    '| band | pairs | precision | recall |',
    '| --- | --- | --- | --- |',
    `| auto-merge | ${report.autoMerge.count} | ${report.autoMerge.precision} | ${report.autoMerge.recall} |`,
    `| review or auto-merge | ${report.reviewOrBetter.count} | - | ${report.reviewOrBetter.recall} |`,
    `| distinct (precision of "different") | ${report.distinct.count} | ${report.distinct.precision} | - |`,
    '',
    '| score >= | predicted same | precision | recall |',
    '| --- | --- | --- | --- |',
    ...table.map((r) => `| ${r.threshold} | ${r.predicted} | ${r.precision} | ${r.recall} |`),
    '',
    '| category | auto-merge | review | distinct |',
    '| --- | --- | --- | --- |',
    ...Object.entries(report.byCategory).map(
      ([c, r]) => `| ${c} | ${r.auto_merge} | ${r.review} | ${r.distinct} |`,
    ),
  ]
  return lines.join('\n')
}

describe('venue matcher evaluation set', () => {
  test('has at least 300 labelled pairs of both kinds and every scenario', () => {
    expect(pairs.length).toBeGreaterThanOrEqual(300)
    expect(report.same).toBeGreaterThanOrEqual(150)
    expect(report.different).toBeGreaterThanOrEqual(150)
    expect(Object.keys(report.byCategory).length).toBeGreaterThanOrEqual(10)
  })

  test('auto-merge precision is at least 0.98 (the CI gate)', () => {
    const md = markdown()
    console.log(md)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`)
    expect(report.autoMerge.falseMerges).toEqual(
      report.autoMerge.precision >= 0.98 ? report.autoMerge.falseMerges : [],
    )
    expect(report.autoMerge.precision).toBeGreaterThanOrEqual(0.98)
  })

  test('recall floors: auto-merge finds most duplicates, review catches nearly all', () => {
    expect(report.autoMerge.recall).toBeGreaterThanOrEqual(0.5)
    expect(report.reviewOrBetter.recall).toBeGreaterThanOrEqual(0.9)
  })

  test('sibling pitches and chains never merge automatically', () => {
    for (const c of ['different_numbered_siblings', 'different_chain_branches'] as const) {
      expect(report.byCategory[c]?.auto_merge ?? 0).toBe(0)
    }
  })

  test('the matcher beats the ingest rules it replaces (ADR 0017) on the same pairs', () => {
    // The old rules as a pairwise decision: `match` counts as an automatic merge.
    let tp = 0
    let fp = 0
    for (const p of pairs) {
      const r = legacyMatchCandidate(
        {
          name: p.a.names[0]!,
          location: p.a.location,
          phones: p.a.phones,
        },
        [{ id: 'b', name: p.b.names[0]!, location: p.b.location, phones: p.b.phones }],
      )
      if (r.outcome === 'match') {
        if (p.label === 'same') tp++
        else fp++
      }
    }
    const legacyPrecision = tp / (tp + fp)
    console.log(
      `legacy ingest rules: ${tp + fp} automatic matches, precision ${legacyPrecision.toFixed(4)}, recall ${(tp / report.same).toFixed(4)}`,
    )
    expect(report.autoMerge.precision).toBeGreaterThanOrEqual(legacyPrecision)
  })
})
