import { describe, expect, test } from 'vitest'
import {
  buildVenueSearchRow,
  COMPLETENESS_FACTS,
  type ProjectionFact,
  type ProjectionVenue,
} from '../../src/discovery/domain'

const T0 = new Date('2026-11-01T00:00:00Z')
const T1 = new Date('2026-11-10T00:00:00Z')
const T2 = new Date('2026-11-20T00:00:00Z')

const venue: ProjectionVenue = {
  id: '0190f3a2-7c1e-7d4b-9a51-0123456789ab',
  slug: 'alpha-arena',
  name: 'Alpha  Arena!',
  status: 'multi_source',
  confidence: 0.7,
  lat: 10.7,
  lng: 106.7,
  lastVerifiedAt: null,
  lastActivityAt: T1,
  updatedAt: T0,
}

const fact = (
  field: ProjectionFact['field'],
  value: unknown,
  over: Partial<ProjectionFact> = {},
): ProjectionFact => ({
  field,
  factKey: '',
  value,
  confidence: 0.8,
  updatedAt: T0,
  ...over,
})

const price = (amountVnd: number, key: string, pitchType = '7') =>
  fact(
    'price',
    { pitchType, dayType: 'weekday', from: '17:00', to: '22:00', amountVnd, unit: 'hour' },
    { factKey: key },
  )

describe('sports (ADR 0058)', () => {
  const sport = (value: Record<string, unknown>) =>
    fact('sport', value, { factKey: `${String(value.sport)}|${String(value.attr)}` })

  test('a venue nothing says a sport about is a football venue', () => {
    expect(buildVenueSearchRow(venue, [])!.row.sports).toEqual(['football'])
    expect(buildVenueSearchRow(venue, [price(300_000, 'a')])!.row.sports).toEqual(['football'])
  })

  test('a badminton hall is not a football pitch, and its price is not a pitch size', () => {
    const r = buildVenueSearchRow(venue, [
      sport({ sport: 'badminton', attr: 'courts', value: 8 }),
      fact(
        'price',
        {
          pitchType: 'other',
          sport: 'badminton',
          dayType: 'any',
          from: '05:00',
          to: '17:00',
          amountVnd: 80_000,
          unit: 'hour',
        },
        { factKey: 'badminton|any|05:00-17:00' },
      ),
    ])!
    expect(r.row.sports).toEqual(['badminton'])
    expect(r.row.pitchTypes).toEqual([])
    expect(r.row.priceFrom).toMatchObject({ amountVnd: 80_000, sport: 'badminton' })
    expect(r.prices[0]!.sport).toBe('badminton')
  })

  test('football prices and other sports together', () => {
    const r = buildVenueSearchRow(venue, [
      price(300_000, 'a'),
      sport({ sport: 'tennis', attr: 'offered', value: true }),
    ])!
    expect(r.row.sports).toEqual(['football', 'tennis'])
  })
})

describe('buildVenueSearchRow', () => {
  test('no location: not searchable', () => {
    expect(buildVenueSearchRow({ ...venue, lat: null }, [])).toBeNull()
    expect(buildVenueSearchRow({ ...venue, lng: null }, [])).toBeNull()
  })

  test('a bare venue: folded name, nothing known, freshness from the last activity', () => {
    const r = buildVenueSearchRow(venue, [])!
    expect(r.prices).toEqual([])
    expect(r.row).toMatchObject({
      nameSearch: 'alpha arena',
      completeness: 0,
      pitchTypes: [],
      openHours: null,
      priceFrom: null,
      freshAt: T1,
      sourceUpdatedAt: T0,
    })
  })

  test('every key fact counts once towards completeness', () => {
    const facts = [
      fact('address', '1 Road'),
      fact('phone', '+84901234567'),
      fact('zalo', '+84901234567'),
      fact('photo', 'https://x.example/a.jpg', { factKey: 'a' }),
      fact('photo', 'https://x.example/b.jpg', { factKey: 'b' }),
      fact('pitch_types', ['5', '7', 'bogus']),
      fact('opening_hours', [{ days: [1], open: '05:00', close: '23:00' }]),
      price(300_000, 'k1'),
      fact('surface', 'artificial_grass'),
    ]
    const r = buildVenueSearchRow(venue, facts)!
    expect(r.row.completeness).toBe(1)
    expect(COMPLETENESS_FACTS).toHaveLength(6)
    expect(r.row.pitchTypes).toEqual(['5', '7'])
    expect(r.row.openHours).toBe('{[1740,2820)}')
  })

  test('prices: one row per slot, cheapest first; pitch types from prices too', () => {
    const r = buildVenueSearchRow(venue, [
      price(500_000, 'b', '11'),
      price(300_000, 'z'),
      price(300_000, 'a'),
    ])!
    expect(r.prices.map((p) => p.factKey)).toEqual(['a', 'z', 'b'])
    expect(r.row.priceFrom).toEqual({
      amountVnd: 300_000,
      unit: 'hour',
      pitchType: '7',
      sport: 'football',
    })
    expect(r.row.pitchTypes).toEqual(['11', '7'])
    expect(r.prices[0]!.weekMinutes).toBe(
      '{[2460,2760),[3900,4200),[5340,5640),[6780,7080),[8220,8520)}',
    )
  })

  test('low-confidence facts and malformed values are ignored', () => {
    const r = buildVenueSearchRow(
      venue,
      [
        price(100_000, 'low', '5'),
        fact('price', { pitchType: '7', amountVnd: -1 }, { factKey: 'bad' }),
        fact('opening_hours', 'always'),
        fact('pitch_types', 'seven'),
        fact('address', 'x', { confidence: 0.05 }),
      ].map((f, i) => (i === 0 ? { ...f, confidence: 0.09 } : f)),
    )!
    expect(r.prices).toEqual([])
    expect(r.row.openHours).toBeNull()
    expect(r.row.pitchTypes).toEqual([])
    expect(r.row.completeness).toBe(0)
    // The threshold is a parameter.
    expect(
      buildVenueSearchRow(venue, [{ ...price(100_000, 'low', '5'), confidence: 0.09 }], 0)!.prices,
    ).toHaveLength(1)
  })

  test('sourceUpdatedAt is the newest of the venue and all its facts (even ignored ones)', () => {
    const r = buildVenueSearchRow(venue, [fact('address', 'x', { updatedAt: T2, confidence: 0 })])!
    expect(r.row.sourceUpdatedAt).toEqual(T2)
  })

  test('freshAt is the newest of last verification and last activity; confidence is clamped', () => {
    expect(buildVenueSearchRow({ ...venue, lastVerifiedAt: T2 }, [])!.row.freshAt).toEqual(T2)
    expect(buildVenueSearchRow({ ...venue, lastActivityAt: null }, [])!.row.freshAt).toBeNull()
    expect(buildVenueSearchRow({ ...venue, confidence: 1.5 }, [])!.row.confidence).toBe(1)
    expect(buildVenueSearchRow({ ...venue, confidence: -1 }, [])!.row.confidence).toBe(0)
  })
})

describe('unnamed venues (ADR 0040)', () => {
  const label = { key: 'nearStreet' as const, params: { place: 'Lotus  Street' } }

  test('the label is carried and the place makes the venue findable', () => {
    const built = buildVenueSearchRow({ ...venue, name: '', nameLabel: label }, [])!
    expect(built.row).toMatchObject({ name: '', nameLabel: label, nameSearch: 'lotus street' })
  })

  test('a named venue has no label and is found by its name', () => {
    const built = buildVenueSearchRow(venue, [])!
    expect(built.row.nameLabel).toBeNull()
    expect(built.row.nameSearch).toBe('alpha arena')
    expect(buildVenueSearchRow({ ...venue, name: '', nameLabel: null }, [])!.row.nameSearch).toBe(
      '',
    )
  })
})
