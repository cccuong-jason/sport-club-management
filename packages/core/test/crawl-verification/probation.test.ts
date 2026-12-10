import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  computeVenueTruth,
  organisationIndex,
  type VenueObservation,
} from '../../src/venue-truth/domain'

const NOW = new Date('2026-12-01T00:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000)
const PROBATION = { probationOrigins: new Set(['commoncrawl']) }
const STATE = { phoneUnreachableCount: 0 }

const cc = (p: Partial<VenueObservation> & Pick<VenueObservation, 'field' | 'value'>) =>
  ({
    source: 'web_page',
    sourceRef: 'https://shop.vn/tham-san',
    observedAt: daysAgo(5),
    factKey: '',
    origin: 'commoncrawl',
    ...p,
  }) as VenueObservation

const dir = (p: Partial<VenueObservation> & Pick<VenueObservation, 'field' | 'value'>) =>
  ({
    source: 'directory_site',
    sourceRef: 'https://thegioithethao.vn/san-a',
    observedAt: daysAgo(5),
    factKey: '',
    origin: 'thegioithethao',
    ...p,
  }) as VenueObservation

describe('sources on probation (ADR 0048)', () => {
  test('a venue only a probation source knows is kept, unpublished and uncorroborated', () => {
    const obs = [
      cc({ field: 'name', value: 'Tham San Futsal' }),
      cc({ field: 'phone', value: '+84901234567' }),
      cc({ field: 'phone', value: '+84901234567', sourceRef: 'https://other.vn/san-x' }),
    ]
    const t = computeVenueTruth(obs, { ...STATE, sources: PROBATION }, NOW)
    expect(t.publishable).toBe(false)
    expect(t.verdicts).toEqual([])
    // Operators still see what the page said.
    expect(t.name).toBe('Tham San Futsal')
    expect(t.facts.map((f) => f.field)).toEqual(['name', 'phone'])

    const open = computeVenueTruth(obs, STATE, NOW)
    expect(open.publishable).toBe(true)
    expect(open.verdicts.find((v) => v.field === 'phone')?.verdict).toBe('corroborated')
  })

  test('next to a trusted source, probation observations count for nothing', () => {
    const obs = [
      dir({ field: 'name', value: 'San A' }),
      dir({ field: 'phone', value: '+84901234567' }),
      cc({ field: 'name', value: 'San A' }),
      cc({ field: 'phone', value: '+84907654321' }),
      cc({ field: 'price', factKey: '7|weekday|17:00-22:00', value: { amountVnd: 500000 } }),
    ]
    const t = computeVenueTruth(obs, { ...STATE, sources: PROBATION }, NOW)
    expect(t.publishable).toBe(true)
    expect(t.facts.map((f) => f.field)).toEqual(['name', 'phone'])
    expect(t.facts.find((f) => f.field === 'phone')).toMatchObject({
      value: '+84901234567',
      conflicting: false,
    })
    expect(t.verdicts.map((v) => `${v.field}:${v.verdict}`)).toEqual([
      'existence:single_source',
      'name:single_source',
      'phone:single_source',
    ])
    expect(t.verdicts.flatMap((v) => v.evidence.map((e) => e.source))).not.toContain('web_page')
  })

  test('an observation without an origin is never on probation', () => {
    const t = computeVenueTruth(
      [cc({ field: 'name', value: 'San B', origin: null })],
      { ...STATE, sources: PROBATION },
      NOW,
    )
    expect(t.publishable).toBe(true)
    expect(t.verdicts.map((v) => v.field)).toEqual(['existence', 'name'])
  })

  test('only LLM assessments left: not publishable', () => {
    const t = computeVenueTruth(
      [
        cc({ field: 'name', value: 'San C' }),
        {
          field: 'name',
          value: 'San C',
          source: 'llm_assessment',
          sourceRef: 'llm-judge:x:q1',
          observedAt: daysAgo(1),
          factKey: '',
          assessment: 'supported',
        },
      ],
      { ...STATE, sources: PROBATION },
      NOW,
    )
    expect(t.publishable).toBe(false)
  })

  test('sister sites of one organisation do not lift a venue to multi_source', () => {
    const page = (host: string) =>
      [
        { field: 'name', value: 'San D' },
        { field: 'location', value: { lat: 21.03, lng: 105.8, accuracyM: 10 } },
      ].map(
        (p) =>
          ({
            ...p,
            source: 'web_page',
            sourceRef: `https://${host}/san-d`,
            observedAt: daysAgo(3),
            factKey: '',
          }) as VenueObservation,
      )
    const obs = [...page('a.vn'), ...page('b.vn')]
    expect(computeVenueTruth(obs, STATE, NOW).status).toBe('multi_source')
    const grouped = computeVenueTruth(
      obs,
      { ...STATE, sources: { organisations: organisationIndex({ groups: [['a.vn', 'b.vn']] }) } },
      NOW,
    )
    expect(grouped.status).toBe('unverified')
    expect(grouped.facts.find((f) => f.field === 'name')?.supportingSources).toBe(1)
  })

  test('probation never adds corroboration or publication (property)', () => {
    const row = fc.record({
      origin: fc.constantFrom('commoncrawl', 'thegioithethao', null),
      host: fc.constantFrom('a.vn', 'b.vn', 'c.vn'),
      phone: fc.constantFrom('+84901234567', '+84907654321'),
    })
    fc.assert(
      fc.property(fc.array(row, { minLength: 1, maxLength: 6 }), (rows) => {
        const obs = rows.map(
          (r) =>
            ({
              field: 'phone',
              value: r.phone,
              source: 'web_page',
              sourceRef: `https://${r.host}/p`,
              observedAt: daysAgo(2),
              factKey: '',
              origin: r.origin,
            }) as VenueObservation,
        )
        const open = computeVenueTruth(obs, STATE, NOW)
        const gated = computeVenueTruth(obs, { ...STATE, sources: PROBATION }, NOW)
        const fam = (t: typeof open) =>
          Math.max(0, ...t.verdicts.filter((v) => v.field === 'phone').map((v) => v.families))
        expect(fam(gated)).toBeLessThanOrEqual(fam(open))
        expect(gated.publishable).toBe(rows.some((r) => r.origin !== 'commoncrawl'))
      }),
    )
  })
})
