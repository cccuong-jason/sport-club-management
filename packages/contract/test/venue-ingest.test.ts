import { describe, expect, test } from 'vitest'
import { observationInput, venueCandidate } from '../src'

const base = {
  source: 'osm',
  sourceRef: 'way/123',
  observedAt: '2026-11-30T10:00:00Z',
  fetchedAt: '2026-12-03T08:00:00.000Z',
  evidenceKey: 'crawl/osm/abc.json',
  extractor: 'osm-v1',
  extractorConfidence: 0.9,
} as const

describe('observationInput', () => {
  test('accepts a price observation with a 24:00 end', () => {
    const r = observationInput.parse({
      ...base,
      field: 'price',
      value: {
        pitchType: '7',
        dayType: 'weekend',
        from: '17:00',
        to: '24:00',
        amountVnd: 650_000,
        unit: 'hour',
      },
    })
    expect(r.field).toBe('price')
  })

  test('rejects a fractional amount, a bad time and a monthly unit', () => {
    const bad = (value: object) =>
      observationInput.safeParse({ ...base, field: 'price', value }).success
    const ok = {
      pitchType: '5',
      dayType: 'any',
      from: '05:00',
      to: '17:00',
      amountVnd: 300_000,
      unit: 'hour',
    }
    expect(bad(ok)).toBe(true)
    expect(bad({ ...ok, amountVnd: 300_000.5 })).toBe(false)
    expect(bad({ ...ok, from: '24:30' })).toBe(false)
    expect(bad({ ...ok, unit: 'month' })).toBe(false)
  })

  test('phone must be E.164', () => {
    expect(
      observationInput.safeParse({ ...base, field: 'phone', value: '+84912345678' }).success,
    ).toBe(true)
    expect(
      observationInput.safeParse({ ...base, field: 'phone', value: '0912345678' }).success,
    ).toBe(false)
  })

  test('value type follows the field', () => {
    expect(observationInput.safeParse({ ...base, field: 'lighting', value: 'yes' }).success).toBe(
      false,
    )
    expect(observationInput.safeParse({ ...base, field: 'status', value: 'closed' }).success).toBe(
      true,
    )
    expect(
      observationInput.safeParse({ ...base, field: 'surface', value: 'artificial_grass' }).success,
    ).toBe(true)
    expect(
      observationInput.safeParse({ ...base, field: 'surface', value: 'artificial_turf' }).success,
    ).toBe(false)
    expect(
      observationInput.safeParse({
        ...base,
        field: 'opening_hours',
        value: [{ days: [1, 2, 3, 4, 5], open: '05:00', close: '23:00' }],
      }).success,
    ).toBe(true)
    expect(
      observationInput.safeParse({
        ...base,
        field: 'opening_hours',
        value: [{ days: [7], open: '05:00', close: '23:00' }],
      }).success,
    ).toBe(false)
  })
})

describe('venueCandidate', () => {
  const name = { ...base, field: 'name', value: 'Pitch One' }
  const location = { ...base, field: 'location', value: { lat: 10.73, lng: 106.72, accuracyM: 10 } }

  test('needs a name observation', () => {
    const c = { source: 'osm', sourceRef: 'way/123', fetchedAt: base.fetchedAt }
    expect(venueCandidate.safeParse({ ...c, observations: [name, location] }).success).toBe(true)
    expect(venueCandidate.safeParse({ ...c, observations: [location] }).success).toBe(false)
    expect(venueCandidate.safeParse({ ...c, observations: [] }).success).toBe(false)
  })
})
