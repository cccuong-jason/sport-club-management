import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import type { SourceKind } from '@scm/contract'
import {
  accuracySubject,
  aggregateAccuracy,
  applyPriorOverrides,
  DEFAULT_SOURCE_ACCURACY_CONFIG as ACC,
  leaveOneOut,
  proposePriors,
  type AccuracyRow,
  type Comparison,
} from '../../src/crawl-verification/domain'
import {
  DEFAULT_VENUE_TRUTH_CONFIG as VT,
  priorOf,
  type CorroborationObservation,
} from '../../src/venue-truth/domain'

const NOW = new Date('2026-12-10T00:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000)
let seq = 0
const o = (
  source: SourceKind,
  sourceRef: string,
  value: unknown,
  over: Partial<CorroborationObservation> = {},
): CorroborationObservation => ({
  id: `a${String(++seq).padStart(4, '0')}`,
  field: 'phone',
  factKey: '',
  value,
  source,
  sourceRef,
  observedAt: daysAgo(5),
  ...over,
})
const A = '+84901234567'
const B = '+84907654321'

describe('accuracySubject', () => {
  test('web sources are rated per host or social target; per-object refs roll up to the kind', () => {
    expect(accuracySubject('directory_site', 'https://www.example.vn/san/1')).toBe(
      'directory_site:example.vn',
    )
    expect(accuracySubject('osm', 'way/123')).toBe('osm')
    expect(accuracySubject('player_checkin', 'user:42')).toBe('player_checkin')
  })
})

describe('leaveOneOut', () => {
  test('three agreeing families: each is compared against the other two and agrees', () => {
    const c = leaveOneOut(
      [
        o('osm', 'way/1', A),
        o('directory_site', 'https://a.vn/x', A),
        o('web_page', 'https://b.vn/y', A),
      ],
      NOW,
      VT,
      ACC,
    )
    expect(c).toHaveLength(3)
    expect(c.every((x) => x.agree)).toBe(true)
  })

  test('two against one: the one disagrees; the two have no reference (the rest disagree)', () => {
    const c = leaveOneOut(
      [
        o('osm', 'way/1', A),
        o('directory_site', 'https://a.vn/x', A),
        o('web_page', 'https://b.vn/y', B),
      ],
      NOW,
      VT,
      ACC,
    )
    expect(c).toEqual([
      { sourceKind: 'web_page', family: 'web_page:b.vn', field: 'phone', agree: false },
    ])
  })

  test('a first-hand source alone is a reference; first-hand sources that disagree are none', () => {
    const c = leaveOneOut(
      [
        o('player_checkin', 'user:1', A, { reporterUserId: 'u1' }),
        o('directory_site', 'https://a.vn/x', B),
      ],
      NOW,
      VT,
      ACC,
    )
    expect(c).toEqual([
      { sourceKind: 'directory_site', family: 'directory_site:a.vn', field: 'phone', agree: false },
    ])
    const split = leaveOneOut(
      [
        o('player_checkin', 'user:1', A, { reporterUserId: 'u1' }),
        o('owner', 'owner:1', B),
        o('directory_site', 'https://a.vn/x', B),
      ],
      NOW,
      VT,
      ACC,
    )
    expect(split.find((x) => x.sourceKind === 'directory_site')).toBeUndefined()
  })

  test('derived sources, stale witnesses and fields outside the list are left out', () => {
    const c = leaveOneOut(
      [
        o('osm', 'way/1', A),
        o('directory_site', 'https://a.vn/x', A),
        o('llm_assessment', 'llm-judge:k:q1', A, { assessment: 'supported' }),
        o('web_page', 'https://b.vn/y', B, { observedAt: daysAgo(1000) }),
        o('osm', 'way/1', 'artificial_turf', { field: 'surface' }),
      ],
      NOW,
      VT,
      ACC,
    )
    expect(c).toEqual([])
  })

  test('property: the comparisons do not depend on input order', () => {
    const arb = fc.array(
      fc.record({
        kind: fc.constantFrom<SourceKind>('osm', 'directory_site', 'web_page', 'player_checkin'),
        host: fc.integer({ min: 0, max: 4 }),
        value: fc.constantFrom(A, B),
      }),
      { minLength: 1, maxLength: 8 },
    )
    fc.assert(
      fc.property(arb, fc.integer(), (rs, seed) => {
        const obs = rs.map((r, i) =>
          o(r.kind, r.kind === 'osm' ? `way/${r.host}` : `https://h${r.host}.vn/${i}`, r.value, {
            id: `p${i}`,
            reporterUserId: r.kind === 'player_checkin' ? `u${r.host}` : null,
          }),
        )
        const shuffled = [...obs].sort(
          (x, y) => ((x.id.charCodeAt(1) * seed) % 7) - ((y.id.charCodeAt(1) * seed) % 7),
        )
        const key = (cs: Comparison[]) => cs.map((c) => JSON.stringify(c)).sort()
        expect(key(leaveOneOut(shuffled, NOW, VT, ACC))).toEqual(
          key(leaveOneOut(obs, NOW, VT, ACC)),
        )
      }),
    )
  })
})

describe('aggregateAccuracy', () => {
  test('sums per kind and per family with precision; sorted', () => {
    const rows = aggregateAccuracy([
      { sourceKind: 'directory_site', family: 'directory_site:a.vn', field: 'phone', agree: true },
      { sourceKind: 'directory_site', family: 'directory_site:a.vn', field: 'phone', agree: false },
      { sourceKind: 'directory_site', family: 'directory_site:b.vn', field: 'phone', agree: true },
    ])
    expect(rows).toEqual([
      {
        level: 'family',
        subject: 'directory_site:a.vn',
        sourceKind: 'directory_site',
        field: 'phone',
        agree: 1,
        disagree: 1,
        precision: 0.5,
      },
      {
        level: 'family',
        subject: 'directory_site:b.vn',
        sourceKind: 'directory_site',
        field: 'phone',
        agree: 1,
        disagree: 0,
        precision: 1,
      },
      {
        level: 'kind',
        subject: 'directory_site',
        sourceKind: 'directory_site',
        field: 'phone',
        agree: 2,
        disagree: 1,
        precision: 2 / 3,
      },
    ])
    expect(aggregateAccuracy([])).toEqual([])
  })

  test('order: level, then subject, then field, whatever the input order', () => {
    const cs: Comparison[] = [
      { sourceKind: 'osm', family: 'osm', field: 'price', agree: true },
      { sourceKind: 'osm', family: 'osm', field: 'name', agree: false },
      { sourceKind: 'web_page', family: 'web_page:z.vn', field: 'name', agree: true },
      { sourceKind: 'directory_site', family: 'directory_site:a.vn', field: 'phone', agree: true },
    ]
    const keys = (rows: AccuracyRow[]) => rows.map((r) => `${r.level}/${r.subject}/${r.field}`)
    expect(keys(aggregateAccuracy(cs))).toEqual([
      'family/directory_site:a.vn/phone',
      'family/osm/name',
      'family/osm/price',
      'family/web_page:z.vn/name',
      'kind/directory_site/phone',
      'kind/osm/name',
      'kind/osm/price',
      'kind/web_page/name',
    ])
    expect(keys(aggregateAccuracy([...cs].reverse()))).toEqual(keys(aggregateAccuracy(cs)))
  })
})

describe('proposePriors', () => {
  const row = (over: Partial<AccuracyRow>): AccuracyRow => ({
    level: 'kind',
    subject: 'directory_site',
    sourceKind: 'directory_site',
    field: 'phone',
    agree: 90,
    disagree: 10,
    precision: 0.9,
    ...over,
  })

  test('a bounded step toward the shrunk estimate', () => {
    const current = priorOf(VT, 'directory_site', 'phone')
    const [p] = proposePriors([row({ agree: 100, disagree: 0, precision: 1 })], VT, ACC)
    expect(p).toMatchObject({
      sourceKind: 'directory_site',
      field: 'phone',
      currentPrior: current,
      samples: 100,
    })
    expect(p!.proposedPrior).toBeCloseTo(Math.min(ACC.maxPrior, current + ACC.maxStep), 3)
    const [down] = proposePriors([row({ agree: 0, disagree: 100, precision: 0 })], VT, ACC)
    expect(down!.proposedPrior).toBeCloseTo(Math.max(ACC.minPrior, current - ACC.maxStep), 3)
  })

  test('nothing for family rows, fixed kinds, few samples, or a precision at the prior', () => {
    const current = priorOf(VT, 'directory_site', 'phone')
    expect(
      proposePriors([row({ level: 'family', subject: 'directory_site:a.vn' })], VT, ACC),
    ).toEqual([])
    expect(proposePriors([row({ sourceKind: 'owner', subject: 'owner' })], VT, ACC)).toEqual([])
    expect(proposePriors([row({ agree: 5, disagree: 0, precision: 1 })], VT, ACC)).toEqual([])
    expect(proposePriors([row({ precision: null })], VT, ACC)).toEqual([])
    expect(proposePriors([row({ precision: current, agree: 1000, disagree: 0 })], VT, ACC)).toEqual(
      [],
    )
  })

  test('property: proposals stay within bounds and move at most maxStep', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 500 }),
        (agree, disagree) => {
          fc.pre(agree + disagree > 0)
          for (const p of proposePriors(
            [row({ agree, disagree, precision: agree / (agree + disagree) })],
            VT,
            ACC,
          )) {
            expect(p.proposedPrior).toBeGreaterThanOrEqual(ACC.minPrior)
            expect(p.proposedPrior).toBeLessThanOrEqual(ACC.maxPrior)
            expect(Math.abs(p.proposedPrior - p.currentPrior)).toBeLessThanOrEqual(
              ACC.maxStep + 0.0005,
            )
            expect(p.proposedPrior).not.toBe(p.currentPrior)
          }
        },
      ),
    )
  })
})

describe('applyPriorOverrides', () => {
  test('lays approved priors over the field priors; unknown kinds and fields are ignored', () => {
    expect(applyPriorOverrides(VT, [])).toBe(VT)
    const cfg = applyPriorOverrides(VT, [
      { sourceKind: 'directory_site', field: 'phone', prior: 0.61 },
      { sourceKind: 'nonsense', field: 'phone', prior: 0.9 },
      { sourceKind: 'osm', field: 'nonsense', prior: 0.9 },
    ])
    expect(priorOf(cfg, 'directory_site', 'phone')).toBe(0.61)
    expect(priorOf(cfg, 'osm', 'phone')).toBe(priorOf(VT, 'osm', 'phone'))
    // The base config is not mutated.
    expect(priorOf(VT, 'directory_site', 'phone')).not.toBe(0.61)
  })
})
