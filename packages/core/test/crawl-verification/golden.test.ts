import { describe, expect, test } from 'vitest'
import {
  goldenReport,
  labelOf,
  type GoldenObservation,
  type GoldenVenue,
} from '../../src/crawl-verification/domain'

const NOW = new Date('2026-12-10T00:00:00Z')
const AT = '2026-11-30T00:00:00.000Z'
const PHONE_A = '0901234567'
const PHONE_B = '0907654321'

let seq = 0
const o = (
  p: Partial<GoldenObservation> &
    Pick<GoldenObservation, 'field' | 'value' | 'source' | 'sourceRef'>,
): GoldenObservation => ({
  id: `o${String(++seq).padStart(4, '0')}`,
  factKey: '',
  observedAt: AT,
  ...p,
})

const venue = (p: Partial<GoldenVenue> & Pick<GoldenVenue, 'key'>): GoldenVenue => ({
  stratum: 'single',
  isVenue: true,
  observations: [],
  labels: [],
  ...p,
})

describe('labelOf', () => {
  const v = venue({
    key: 'g1',
    labels: [
      { field: 'phone', factKey: '', value: '090 123 4567', label: 'correct' },
      { field: 'name', factKey: '', value: 'Arena Delta', label: 'correct' },
      { field: 'name', factKey: '', value: 'arena  delta', label: 'wrong' },
      { field: 'name', factKey: '', value: 'Arena Omega', label: 'unknown' },
    ],
  })

  test('exact value first, then the field agreement rule', () => {
    expect(labelOf(v, 'phone', '', '090 123 4567')).toBe('correct')
    expect(labelOf(v, 'phone', '', '+84901234567')).toBe('correct')
    expect(labelOf(v, 'name', '', 'Arena Delta')).toBe('correct')
  })

  test('no label, another fact key, or agreeing labels that disagree: unknown', () => {
    expect(labelOf(v, 'phone', '', PHONE_B)).toBe('unknown')
    expect(labelOf(v, 'phone', 'other', PHONE_A)).toBe('unknown')
    expect(labelOf(v, 'name', '', 'ARENA DELTA')).toBe('unknown')
    expect(labelOf(v, 'name', '', 'Arena Omega')).toBe('unknown')
  })
})

describe('goldenReport', () => {
  const corroborated = venue({
    key: 'g1',
    stratum: 'corroborated',
    observations: [
      o({ field: 'name', value: 'Arena Delta', source: 'osm', sourceRef: 'way/1' }),
      o({
        field: 'name',
        value: 'Arena Delta',
        source: 'directory_site',
        sourceRef: 'https://a.vn/x',
      }),
      o({ field: 'phone', value: PHONE_A, source: 'directory_site', sourceRef: 'https://a.vn/x' }),
    ],
    labels: [
      { field: 'name', factKey: '', value: 'Arena Delta', label: 'correct' },
      { field: 'phone', factKey: '', value: PHONE_A, label: 'wrong' },
    ],
  })
  const conflicting = venue({
    key: 'g2',
    stratum: 'conflicting',
    observations: [
      o({ field: 'phone', value: PHONE_A, source: 'osm', sourceRef: 'node/2' }),
      o({ field: 'phone', value: PHONE_B, source: 'directory_site', sourceRef: 'https://b.vn/y' }),
    ],
    labels: [
      { field: 'phone', factKey: '', value: PHONE_A, label: 'correct' },
      { field: 'phone', factKey: '', value: PHONE_B, label: 'wrong' },
    ],
  })
  const notAVenue = venue({
    key: 'g3',
    isVenue: false,
    observations: [
      o({ field: 'name', value: 'Turf shop', source: 'osm', sourceRef: 'node/3' }),
      o({ field: 'name', value: 'Turf shop', source: 'web_page', sourceRef: 'https://c.vn/' }),
    ],
  })
  const unclear = venue({
    key: 'g4',
    isVenue: null,
    observations: [
      o({
        field: 'name',
        value: 'Pitch 4',
        source: 'osm',
        sourceRef: 'node/4',
        observedAt: '2020-01-01T00:00:00.000Z',
      }),
    ],
    labels: [{ field: 'name', factKey: '', value: 'Pitch 4', label: 'correct' }],
  })

  const r = goldenReport([corroborated, conflicting, notAVenue, unclear], NOW)

  test('existence: corroborated precision and recall over labelled venues only', () => {
    expect(r.venues).toBe(4)
    expect(r.existence).toMatchObject({ labelledVenues: 3, realVenues: 2, recall: 1 })
    expect(r.existence.corroborated).toMatchObject({
      facts: 3,
      correct: 2,
      wrong: 1,
      precision: 0.667,
    })
  })

  test('leading values by verdict and field; wrong leads are listed', () => {
    expect(r.byVerdict.corroborated).toMatchObject({
      facts: 2,
      correct: 1,
      unknown: 1,
      precision: 1,
    })
    expect(r.byVerdict.single_source).toMatchObject({ facts: 1, wrong: 1, precision: 0 })
    expect(r.byVerdict.stale).toMatchObject({ facts: 1, correct: 1 })
    expect(r.byField.phone!.conflicting.facts).toBe(1)
    expect(r.wrongLeads.map((w) => `${w.key}/${w.field}/${w.verdict}`)).toEqual(
      expect.arrayContaining(['g1/phone/single_source']),
    )
    // Two correct leading values (g1 name, g4 name) plus g2's if the leader is right.
    expect(r.corroboratedRecall).not.toBeNull()
  })

  test('existence by verdict and by source; leading values by source', () => {
    expect(r.existence.byVerdict.corroborated).toMatchObject({ facts: 3, correct: 2, wrong: 1 })
    expect(r.existence.byVerdict.single_source.facts + r.existence.byVerdict.stale.facts).toBe(0)
    expect(Object.values(r.existence.bySource).reduce((n, c) => n + c.facts, 0)).toBe(3)
    expect(r.bySource.directory_site).toMatchObject({ wrong: 1 })
    const total = Object.values(r.bySource).reduce((n, c) => n + c.facts, 0)
    const byVerdictTotal = Object.values(r.byVerdict).reduce((n, c) => n + c.facts, 0)
    expect(total).toBe(byVerdictTotal)
  })

  test('conflicts: flagged facts with a wrong value, and mixed facts that got flagged', () => {
    expect(r.conflicts).toMatchObject({
      flagged: 1,
      withError: 1,
      precision: 1,
      mixed: 1,
      mixedFlagged: 1,
      recall: 1,
    })
  })

  test('order of venues does not change the report', () => {
    expect(goldenReport([unclear, notAVenue, conflicting, corroborated], NOW)).toEqual(r)
  })

  test('an empty set has no ratios', () => {
    const e = goldenReport([], NOW)
    expect(e.existence.recall).toBeNull()
    expect(e.corroboratedRecall).toBeNull()
    expect(e.conflicts.precision).toBeNull()
    expect(e.byVerdict.corroborated.precision).toBeNull()
  })
})
