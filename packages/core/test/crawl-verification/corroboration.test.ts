import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import type { SourceKind } from '@scm/contract'
import {
  CorroborationConfig,
  computeVenueTruth,
  corroborateExistence,
  corroborateField,
  corroborateVenue,
  corroboratedIdentityFamilies,
  DEFAULT_CORROBORATION_CONFIG,
  DEFAULT_VENUE_TRUTH_CONFIG,
  independentWitnesses,
  scoresInTruth,
  type CorroborationObservation,
  type VenueObservation,
} from '../../src/venue-truth/domain'

const NOW = new Date('2026-12-10T00:00:00Z')
const DAY = 86_400_000
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY)

let seq = 0
const o = (
  p: Partial<CorroborationObservation> &
    Pick<CorroborationObservation, 'field' | 'value' | 'source' | 'sourceRef'>,
): CorroborationObservation => ({
  id: `o${String(++seq).padStart(4, '0')}`,
  factKey: '',
  observedAt: daysAgo(10),
  ...p,
})

const PHONE_A = '+84901234567'
const PHONE_B = '+84907654321'
const site = (host: string, path = '/san-a') => `https://${host}${path}`

describe('corroborateField', () => {
  test('two independent families stating one value: corroborated', () => {
    const v = corroborateField(
      'phone',
      '',
      [
        o({ field: 'phone', value: PHONE_A, source: 'osm', sourceRef: 'way/1' }),
        o({ field: 'phone', value: PHONE_A, source: 'directory_site', sourceRef: site('a.vn') }),
      ],
      NOW,
    )!
    expect(v).toMatchObject({
      verdict: 'corroborated',
      value: PHONE_A,
      families: 2,
      rivalFamilies: 0,
    })
    expect(v.evidence.map((e) => e.role)).toEqual(['support', 'support'])
    expect(v.judge).toBeNull()
  })

  test('one website on many pages, or one text copied across hosts, is one witness', () => {
    const sameHost = corroborateField(
      'phone',
      '',
      [
        o({
          field: 'phone',
          value: PHONE_A,
          source: 'directory_site',
          sourceRef: site('a.vn', '/1'),
        }),
        o({
          field: 'phone',
          value: PHONE_A,
          source: 'directory_site',
          sourceRef: site('www.a.vn', '/2'),
        }),
      ],
      NOW,
    )!
    expect(sameHost).toMatchObject({ verdict: 'single_source', families: 1 })
    const copied = corroborateField(
      'phone',
      '',
      [
        o({
          field: 'phone',
          value: PHONE_A,
          source: 'web_page',
          sourceRef: site('a.vn'),
          evidenceHash: 'h1',
        }),
        o({
          field: 'phone',
          value: PHONE_A,
          source: 'web_page',
          sourceRef: site('b.vn'),
          evidenceHash: 'h1',
        }),
      ],
      NOW,
    )!
    expect(copied).toMatchObject({ verdict: 'single_source', families: 1 })
  })

  test('current families that disagree: conflicting, leading value by families then recency', () => {
    const v = corroborateField(
      'phone',
      '',
      [
        o({
          field: 'phone',
          value: PHONE_A,
          source: 'osm',
          sourceRef: 'way/1',
          observedAt: daysAgo(40),
        }),
        o({ field: 'phone', value: PHONE_A, source: 'directory_site', sourceRef: site('a.vn') }),
        o({
          field: 'phone',
          value: PHONE_B,
          source: 'directory_site',
          sourceRef: site('b.vn'),
          observedAt: daysAgo(1),
        }),
      ],
      NOW,
    )!
    expect(v).toMatchObject({
      verdict: 'conflicting',
      value: PHONE_A,
      families: 2,
      rivalFamilies: 1,
    })
    expect(v.evidence.map((e) => e.role)).toEqual(['support', 'support', 'rival'])
    // A tie on families goes to the newest statement.
    const tie = corroborateField(
      'phone',
      '',
      [
        o({
          field: 'phone',
          value: PHONE_A,
          source: 'osm',
          sourceRef: 'way/1',
          observedAt: daysAgo(40),
        }),
        o({
          field: 'phone',
          value: PHONE_B,
          source: 'directory_site',
          sourceRef: site('b.vn'),
          observedAt: daysAgo(2),
        }),
      ],
      NOW,
    )!
    expect(tie).toMatchObject({ verdict: 'conflicting', value: PHONE_B })
  })

  test('a source that changed its value is one witness saying the newest value', () => {
    const v = corroborateField(
      'phone',
      '',
      [
        o({
          field: 'phone',
          value: PHONE_A,
          source: 'osm',
          sourceRef: 'way/1',
          observedAt: daysAgo(100),
        }),
        o({
          field: 'phone',
          value: PHONE_B,
          source: 'osm',
          sourceRef: 'way/1',
          observedAt: daysAgo(5),
        }),
      ],
      NOW,
    )!
    expect(v).toMatchObject({ verdict: 'single_source', value: PHONE_B, rivalFamilies: 0 })
  })

  test('nothing within the window: stale, with the newest statement as the value', () => {
    const window = DEFAULT_CORROBORATION_CONFIG.staleAfterDays.price
    const v = corroborateField(
      'price',
      '7|weekday|17:00-22:00',
      [
        o({
          field: 'price',
          factKey: '7|weekday|17:00-22:00',
          value: { amountVnd: 500_000 },
          source: 'directory_site',
          sourceRef: site('a.vn'),
          observedAt: daysAgo(window + 30),
        }),
        o({
          field: 'price',
          factKey: '7|weekday|17:00-22:00',
          value: { amountVnd: 450_000 },
          source: 'osm',
          sourceRef: 'way/1',
          observedAt: daysAgo(window + 5),
        }),
      ],
      NOW,
    )!
    expect(v).toMatchObject({ verdict: 'stale', value: { amountVnd: 450_000 }, families: 0 })
    expect(v.evidence.every((e) => e.role === 'stale')).toBe(true)
    // An old statement next to a current one is stale evidence, not a rival.
    const mixed = corroborateField(
      'phone',
      '',
      [
        o({
          field: 'phone',
          value: PHONE_B,
          source: 'directory_site',
          sourceRef: site('b.vn'),
          observedAt: daysAgo(900),
        }),
        o({ field: 'phone', value: PHONE_A, source: 'osm', sourceRef: 'way/1' }),
      ],
      NOW,
    )!
    expect(mixed).toMatchObject({ verdict: 'single_source', rivalFamilies: 0 })
    expect(mixed.evidence.map((e) => e.role)).toEqual(['support', 'stale'])
  })

  test('derived sources (a geocoded pin, the LLM judge) are never witnesses', () => {
    const loc = { lat: 21.03, lng: 105.85, accuracyM: 20 }
    const v = corroborateField(
      'location',
      '',
      [
        o({ field: 'location', value: loc, source: 'osm', sourceRef: 'way/1' }),
        o({ field: 'location', value: loc, source: 'geocoder', sourceRef: 'nominatim:1' }),
        o({
          field: 'location',
          value: loc,
          source: 'llm_assessment',
          sourceRef: 'llm-judge:x:q1',
          assessment: 'supported',
        }),
      ],
      NOW,
    )!
    expect(v).toMatchObject({ verdict: 'single_source', families: 1 })
    expect(
      corroborateField(
        'location',
        '',
        [o({ field: 'location', value: loc, source: 'geocoder', sourceRef: 'n:1' })],
        NOW,
      ),
    ).toBeNull()
  })

  test('the judge breaks a tie, flags staleness, and is ignored once a source speaks after it', () => {
    const a = o({
      field: 'phone',
      value: PHONE_A,
      source: 'osm',
      sourceRef: 'way/1',
      observedAt: daysAgo(3),
    })
    const b = o({
      field: 'phone',
      value: PHONE_B,
      source: 'directory_site',
      sourceRef: site('b.vn'),
      observedAt: daysAgo(2),
    })
    const supportsA = o({
      field: 'phone',
      value: PHONE_A,
      source: 'llm_assessment',
      sourceRef: 'llm-judge:k:q1',
      observedAt: daysAgo(1),
      assessment: 'supported',
      extractorConfidence: 0.8,
    })
    const tie = corroborateField('phone', '', [a, b, supportsA], NOW)!
    expect(tie).toMatchObject({ verdict: 'conflicting', value: PHONE_A })
    expect(tie.judge).toMatchObject({ assessment: 'supported', value: PHONE_A, confidence: 0.8 })

    const outdated = o({
      field: 'phone',
      value: PHONE_A,
      source: 'llm_assessment',
      sourceRef: 'llm-judge:k:q1',
      observedAt: daysAgo(1),
      assessment: 'outdated',
    })
    expect(corroborateField('phone', '', [a, outdated], NOW)).toMatchObject({
      verdict: 'stale',
      value: PHONE_A,
    })
    // Outdated about another value than the leading one changes nothing.
    const otherValue = { ...outdated, id: 'ox', value: PHONE_B }
    expect(corroborateField('phone', '', [a, otherValue], NOW)).toMatchObject({
      verdict: 'single_source',
    })
    // A source after the judge: the judge's reading is old news.
    const later = o({
      field: 'phone',
      value: PHONE_A,
      source: 'directory_site',
      sourceRef: site('c.vn'),
      observedAt: daysAgo(0),
    })
    const v = corroborateField('phone', '', [a, outdated, later], NOW)!
    expect(v).toMatchObject({ verdict: 'corroborated', judge: null })
  })

  test('the judge never lifts single_source to corroborated', () => {
    const a = o({ field: 'name', value: 'Arena One', source: 'osm', sourceRef: 'way/1' })
    const j = o({
      field: 'name',
      value: 'Arena One',
      source: 'llm_assessment',
      sourceRef: 'llm-judge:k:q1',
      observedAt: daysAgo(1),
      assessment: 'supported',
    })
    expect(corroborateField('name', '', [a, j], NOW)).toMatchObject({
      verdict: 'single_source',
      families: 1,
    })
  })

  test('evidence is capped and ordered support, rival, stale; newest first within a role', () => {
    const cfg = {
      ...DEFAULT_VENUE_TRUTH_CONFIG,
      corroboration: { ...DEFAULT_CORROBORATION_CONFIG, maxEvidence: 3 },
    }
    const obs = [1, 2, 3, 4].map((n) =>
      o({
        field: 'phone',
        value: PHONE_A,
        source: 'directory_site',
        sourceRef: site(`s${n}.vn`),
        observedAt: daysAgo(n),
      }),
    )
    const v = corroborateField('phone', '', obs, NOW, cfg)!
    expect(v.families).toBe(4)
    expect(v.evidence.map((e) => e.family)).toEqual([
      'directory_site:s1.vn',
      'directory_site:s2.vn',
      'directory_site:s3.vn',
    ])
  })
})

describe('corroborateExistence', () => {
  const listed = (n: number, d = 10) =>
    o({
      field: 'name',
      value: `Arena ${n}`,
      source: 'directory_site',
      sourceRef: site(`h${n}.vn`),
      observedAt: daysAgo(d),
    })

  test('verdict by current independent listings; closure flag makes it conflicting', () => {
    expect(corroborateExistence([listed(1)], NOW, false)).toMatchObject({
      verdict: 'single_source',
      families: 1,
      value: null,
    })
    expect(corroborateExistence([listed(1), listed(2)], NOW, false)).toMatchObject({
      verdict: 'corroborated',
      families: 2,
    })
    expect(corroborateExistence([listed(1), listed(2)], NOW, true)).toMatchObject({
      verdict: 'conflicting',
    })
    expect(corroborateExistence([listed(1, 400)], NOW, false)).toMatchObject({
      verdict: 'stale',
      families: 0,
    })
    expect(corroborateExistence([], NOW, false)).toBeNull()
    expect(
      corroborateExistence(
        [o({ field: 'location', value: {}, source: 'geocoder', sourceRef: 'n' })],
        NOW,
        false,
      ),
    ).toBeNull()
  })
})

describe('corroborateVenue', () => {
  test('existence first, then fields in a fixed order; fields outside the list are skipped', () => {
    const vs = corroborateVenue(
      [
        o({
          field: 'price',
          factKey: 'b',
          value: { amountVnd: 1 },
          source: 'osm',
          sourceRef: 'way/1',
        }),
        o({
          field: 'price',
          factKey: 'a',
          value: { amountVnd: 1 },
          source: 'osm',
          sourceRef: 'way/1',
        }),
        o({ field: 'surface', value: 'artificial_turf', source: 'osm', sourceRef: 'way/1' }),
        o({ field: 'name', value: 'Arena', source: 'osm', sourceRef: 'way/1' }),
      ],
      NOW,
    )
    expect(vs.map((v) => `${v.field}:${v.factKey}`)).toEqual([
      'existence:',
      'name:',
      'price:a',
      'price:b',
    ])
  })

  test('identity families: the best corroborated identity fact only', () => {
    const vs = corroborateVenue(
      [
        o({ field: 'name', value: 'Arena', source: 'osm', sourceRef: 'way/1' }),
        o({ field: 'name', value: 'Arena', source: 'directory_site', sourceRef: site('a.vn') }),
        o({
          field: 'price',
          factKey: 'k',
          value: { amountVnd: 1 },
          source: 'osm',
          sourceRef: 'way/1',
        }),
        o({
          field: 'price',
          factKey: 'k',
          value: { amountVnd: 1 },
          source: 'directory_site',
          sourceRef: site('a.vn'),
        }),
        o({
          field: 'price',
          factKey: 'k',
          value: { amountVnd: 1 },
          source: 'web_page',
          sourceRef: site('b.vn'),
        }),
      ],
      NOW,
    )
    expect(corroboratedIdentityFamilies(vs)).toBe(2)
    expect(corroboratedIdentityFamilies([])).toBe(0)
  })
})

describe('independentWitnesses', () => {
  test('the family label is the smallest family of the group', () => {
    const ws = independentWitnesses(
      [
        o({
          field: 'phone',
          value: PHONE_A,
          source: 'web_page',
          sourceRef: site('z.vn'),
          evidenceHash: 'h',
        }),
        o({
          field: 'phone',
          value: PHONE_A,
          source: 'web_page',
          sourceRef: site('a.vn'),
          evidenceHash: 'h',
        }),
      ],
      0,
    )
    expect(ws).toHaveLength(1)
    expect(ws[0]!.family).toBe('web_page:a.vn')
  })
})

describe('config', () => {
  test('the defaults parse and the schema refuses nonsense', () => {
    expect(CorroborationConfig.parse(DEFAULT_CORROBORATION_CONFIG)).toEqual(
      DEFAULT_CORROBORATION_CONFIG,
    )
    expect(
      CorroborationConfig.safeParse({ ...DEFAULT_CORROBORATION_CONFIG, minFamilies: 1 }).success,
    ).toBe(false)
  })
})

describe('venue truth with LLM assessments', () => {
  const vo = (
    p: Partial<VenueObservation> &
      Pick<VenueObservation, 'field' | 'value' | 'source' | 'sourceRef'>,
  ): VenueObservation => ({
    factKey: '',
    observedAt: daysAgo(10),
    ...p,
  })

  test('only supported, non-status assessments score; none is a witness or activity', () => {
    expect(
      scoresInTruth({ source: 'llm_assessment', field: 'phone', assessment: 'supported' }),
    ).toBe(true)
    expect(
      scoresInTruth({ source: 'llm_assessment', field: 'phone', assessment: 'outdated' }),
    ).toBe(false)
    expect(
      scoresInTruth({ source: 'llm_assessment', field: 'status', assessment: 'supported' }),
    ).toBe(false)
    expect(scoresInTruth({ source: 'osm', field: 'status' })).toBe(true)

    const base = [
      vo({
        field: 'name',
        value: 'Arena',
        source: 'osm',
        sourceRef: 'way/1',
        observedAt: daysAgo(500),
      }),
    ]
    const judged = [
      ...base,
      vo({
        field: 'name',
        value: 'Arena',
        source: 'llm_assessment',
        sourceRef: 'llm-judge:k:q1',
        observedAt: daysAgo(1),
        assessment: 'supported',
      }),
    ]
    const a = computeVenueTruth(base, { phoneUnreachableCount: 0 }, NOW)
    const b = computeVenueTruth(judged, { phoneUnreachableCount: 0 }, NOW)
    expect(b.lastActivityAt).toEqual(a.lastActivityAt)
    expect(b.status).toBe(a.status)
    expect(b.verdicts.find((v) => v.field === 'name')).toMatchObject({ families: 1 })
  })
})

/* Properties (fast-check). */

const KINDS: SourceKind[] = ['osm', 'directory_site', 'web_page', 'facebook_page', 'google_places']
const VALUES = [PHONE_A, PHONE_B, '+84912000111']

const arbObs = fc.record({
  source: fc.constantFrom(...KINDS),
  host: fc.integer({ min: 0, max: 5 }),
  value: fc.constantFrom(...VALUES),
  age: fc.integer({ min: 0, max: 800 }),
  hash: fc.option(fc.constantFrom('h1', 'h2'), { nil: null }),
})

type ArbObs = { source: SourceKind; host: number; value: string; age: number; hash: string | null }
const toObs = (r: ArbObs, i: number): CorroborationObservation => ({
  id: `p${String(i).padStart(4, '0')}`,
  field: 'phone',
  factKey: '',
  value: r.value,
  source: r.source,
  sourceRef: r.source === 'osm' ? `way/${r.host}` : site(`h${r.host}.vn`, `/p${i}`),
  observedAt: daysAgo(r.age),
  evidenceHash: r.hash,
})

describe('properties', () => {
  test('copies of one source never corroborate: any number of observations from one family', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ age: fc.integer({ min: 0, max: 300 }), path: fc.string({ maxLength: 8 }) }),
          { minLength: 1, maxLength: 12 },
        ),
        fc.constantFrom(...KINDS.filter((k) => k !== 'osm')),
        (items, source) => {
          const obs = items.map((it, i) =>
            o({
              field: 'phone',
              value: PHONE_A,
              source,
              sourceRef: site('one.vn', `/${encodeURIComponent(it.path)}`),
              observedAt: daysAgo(it.age),
              id: `d${i}`,
            }),
          )
          const v = corroborateField('phone', '', obs, NOW)!
          expect(v.verdict).not.toBe('corroborated')
          expect(v.families).toBeLessThanOrEqual(1)
          expect(corroborateExistence(obs, NOW, false)!.verdict).not.toBe('corroborated')
        },
      ),
    )
  })

  test('one text copied across any number of hosts never corroborates', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10 }), (n) => {
        const obs = Array.from({ length: n }, (_, i) =>
          o({
            field: 'phone',
            value: PHONE_A,
            source: 'web_page',
            sourceRef: site(`m${i}.vn`),
            evidenceHash: 'same',
          }),
        )
        expect(corroborateField('phone', '', obs, NOW)!.verdict).toBe('single_source')
      }),
    )
  })

  test('verdicts do not depend on the order of observations', () => {
    fc.assert(
      fc.property(
        fc
          .array(arbObs, { minLength: 1, maxLength: 10 })
          .chain((rs) =>
            fc.tuple(
              fc.constant(rs.map(toObs)),
              fc.shuffledSubarray(rs.map(toObs), { minLength: rs.length, maxLength: rs.length }),
            ),
          ),
        ([obs, shuffled]) => {
          expect(corroborateVenue(shuffled, NOW)).toEqual(corroborateVenue(obs, NOW))
        },
      ),
    )
  })

  test('an LLM assessment never closes a venue nor changes its status, whatever it says', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            assessment: fc.constantFrom('supported', 'contradicted', 'outdated'),
            value: fc.constantFrom('closed', 'temporarily_closed', 'open'),
            age: fc.integer({ min: 0, max: 30 }),
            confidence: fc.double({ min: 0, max: 1, noNaN: true }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        fc.boolean(),
        (judged, osmSaysOpen) => {
          const base: VenueObservation[] = [
            {
              field: 'name',
              value: 'Arena',
              source: 'osm',
              sourceRef: 'way/1',
              factKey: '',
              observedAt: daysAgo(20),
            },
            ...(osmSaysOpen
              ? [
                  {
                    field: 'status' as const,
                    value: 'open',
                    source: 'osm' as const,
                    sourceRef: 'way/1',
                    factKey: '',
                    observedAt: daysAgo(20),
                  },
                ]
              : []),
          ]
          const withJudge: VenueObservation[] = [
            ...base,
            ...judged.map((j, i) => ({
              field: (i % 2 ? 'status' : 'name') as 'status' | 'name',
              value: i % 2 ? j.value : 'Arena',
              source: 'llm_assessment' as const,
              sourceRef: `llm-judge:k:q${i}`,
              factKey: '',
              observedAt: daysAgo(j.age),
              assessment: j.assessment,
              extractorConfidence: j.confidence,
            })),
          ]
          const a = computeVenueTruth(base, { phoneUnreachableCount: 0 }, NOW)
          const b = computeVenueTruth(withJudge, { phoneUnreachableCount: 0 }, NOW)
          expect(b.status).toBe(a.status)
        },
      ),
    )
  })
})
