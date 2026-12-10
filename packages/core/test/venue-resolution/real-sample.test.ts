import { appendFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import sample from '../fixtures/venue-match-real-sample.json'
import {
  DEFAULT_MATCHER_CONFIG,
  pairFeatures,
  prepareEntity,
  scorePair,
  type LabelledPair,
  type MatcherConfig,
} from '../../src/venue-resolution/domain'

/*
 * The matcher on a hand-labelled real sample (ADR 0048, section 4): OpenStreetMap against
 * directory pairs from a Hanoi dry run. Auto-merge precision must stay at or above 0.98, no
 * pair labelled different may merge, and the numbers recorded in the ADR are the measured ones.
 */

type SamplePair = Omit<LabelledPair, 'label'> & {
  label: 'same' | 'different' | 'unsure'
  note: string
}

const pairs = sample.pairs as unknown as SamplePair[]
const scored = pairs.filter((p) => p.label !== 'unsure')

// er-v1 as it was: no pitch count, no positive coarse distance, no geography veto, and
// neighbouring pitch sizes counted as disjoint.
const V1: MatcherConfig = {
  ...DEFAULT_MATCHER_CONFIG,
  version: 'er-v1',
  name: { ...DEFAULT_MATCHER_CONFIG.name, coarseStrong: 2 },
  coarseDistance: DEFAULT_MATCHER_CONFIG.coarseDistance.map((s, i) =>
    i === 0 ? { ...s, logOdds: 0 } : s,
  ),
  pitchCount: { same: 0, different: 0 },
  vetoes: { ...DEFAULT_MATCHER_CONFIG.vetoes, requireGeographyOrContact: false },
}

function bands(cfg: MatcherConfig, v1 = false) {
  return scored.map((p) => {
    const f = pairFeatures(prepareEntity(p.a), prepareEntity(p.b))
    const s = scorePair(v1 ? { ...f, pitchTypesAdjacent: false } : f, cfg)
    return { id: p.id, label: p.label, band: s.band, score: s.score }
  })
}

function summary(rows: ReturnType<typeof bands>) {
  const auto = rows.filter((r) => r.band === 'auto_merge')
  const same = rows.filter((r) => r.label === 'same')
  const tp = auto.filter((r) => r.label === 'same').length
  return {
    autoMerge: auto.length,
    autoMergePrecision: auto.length === 0 ? null : Math.round((tp / auto.length) * 1000) / 1000,
    autoMergeRecall: Math.round((tp / same.length) * 1000) / 1000,
    reviewOrBetterRecall:
      Math.round((same.filter((r) => r.band !== 'distinct').length / same.length) * 1000) / 1000,
    falseMerges: auto.filter((r) => r.label !== 'same').map((r) => r.id),
  }
}

const v1 = summary(bands(V1, true))
const v2 = summary(bands(DEFAULT_MATCHER_CONFIG))

describe('venue matcher on the hand-labelled real sample', () => {
  test('labels of both kinds, every pair from OSM against a directory', () => {
    expect(pairs.length).toBeGreaterThanOrEqual(20)
    expect(scored.filter((p) => p.label === 'same').length).toBeGreaterThanOrEqual(10)
    expect(scored.filter((p) => p.label === 'different').length).toBeGreaterThanOrEqual(5)
    for (const p of pairs) {
      expect(p.a.sourceFamilies.every((f) => f.startsWith('osm:'))).toBe(true)
      expect(p.b.sourceFamilies.every((f) => f.startsWith('directory_site:'))).toBe(true)
    }
  })

  test('auto-merge precision at least 0.98; nothing labelled different merges', () => {
    const md = [
      `### Venue matcher on the real sample (${pairs.length} pairs, ${scored.length} labelled)`,
      '',
      '| | auto-merge | precision | recall | review or better |',
      '| --- | --- | --- | --- | --- |',
      `| er-v1 | ${v1.autoMerge} | ${v1.autoMergePrecision ?? '-'} | ${v1.autoMergeRecall} | ${v1.reviewOrBetterRecall} |`,
      `| ${DEFAULT_MATCHER_CONFIG.version} | ${v2.autoMerge} | ${v2.autoMergePrecision ?? '-'} | ${v2.autoMergeRecall} | ${v2.reviewOrBetterRecall} |`,
    ].join('\n')
    console.log(md)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`)
    expect(v2.falseMerges).toEqual([])
    expect(v2.autoMergePrecision!).toBeGreaterThanOrEqual(0.98)
  })

  test('the numbers recorded in the ADR are the numbers measured', () => {
    expect({ v1, v2 }).toEqual({
      v1: {
        autoMerge: 0,
        autoMergePrecision: null,
        autoMergeRecall: 0,
        reviewOrBetterRecall: 0.824,
        falseMerges: [],
      },
      v2: {
        autoMerge: 5,
        autoMergePrecision: 1,
        autoMergeRecall: 0.294,
        reviewOrBetterRecall: 0.882,
        falseMerges: [],
      },
    })
  })
})
