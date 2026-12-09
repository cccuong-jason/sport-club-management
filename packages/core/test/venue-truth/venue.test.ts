import { describe, expect, test } from 'vitest'
import {
  computeVenueTruth,
  normalizeObservationValue,
  type VenueObservation,
} from '../../src/venue-truth/domain'

const NOW = new Date('2026-12-01T00:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000)

const obs = (
  p: Partial<VenueObservation> & Pick<VenueObservation, 'field' | 'value'>,
): VenueObservation => ({
  source: 'google_places',
  sourceRef: 'place-1',
  observedAt: daysAgo(10),
  factKey: '',
  ...p,
})

const loc = (lat: number) => ({ lat, lng: 106.7, accuracyM: 5 })

describe('computeVenueTruth', () => {
  test('one fact per field and key, cached name and location, overall confidence', () => {
    const t = computeVenueTruth(
      [
        obs({ field: 'name', value: 'Alpha Football Pitch' }),
        obs({ field: 'location', value: loc(10.8) }),
        obs({ field: 'phone', value: '+84999000000' }),
        obs({ field: 'price', factKey: '7|weekday|17:00-22:00', value: { amountVnd: 1 } }),
        obs({ field: 'price', factKey: '5|weekday|17:00-22:00', value: { amountVnd: 2 } }),
      ],
      { phoneUnreachableCount: 0 },
      NOW,
    )
    expect(t.facts.map((f) => `${f.field}:${f.factKey}`)).toEqual([
      'location:',
      'name:',
      'phone:',
      'price:5|weekday|17:00-22:00',
      'price:7|weekday|17:00-22:00',
    ])
    expect(t.name).toBe('Alpha Football Pitch')
    expect(t.location).toEqual({ lat: 10.8, lng: 106.7 })
    expect(t.confidence).toBeGreaterThan(0)
    expect(t.confidence).toBeLessThan(1)
    expect(t).toMatchObject({
      status: 'unverified',
      lastVerifyingAt: null,
      lastActivityAt: daysAgo(10),
    })
  })

  test('two independent sources on the location make it multi_source', () => {
    const t = computeVenueTruth(
      [
        obs({ field: 'name', value: 'Alpha' }),
        obs({ field: 'location', value: loc(10.8) }),
        obs({ field: 'location', value: loc(10.8001), source: 'osm', sourceRef: 'node/1' }),
      ],
      { phoneUnreachableCount: 0 },
      NOW,
    )
    expect(t.status).toBe('multi_source')
  })

  test('without a location, the name carries identity', () => {
    const t = computeVenueTruth(
      [
        obs({ field: 'name', value: 'Alpha' }),
        obs({ field: 'name', value: 'Alpha', source: 'osm', sourceRef: 'n' }),
      ],
      { phoneUnreachableCount: 0 },
      NOW,
    )
    expect(t).toMatchObject({ status: 'multi_source', location: null })
  })

  test('verifying sources, closure reports and unreachable phones', () => {
    const base = [obs({ field: 'name', value: 'Alpha' })]
    const verified = computeVenueTruth(
      [
        ...base,
        obs({
          field: 'lighting',
          value: true,
          source: 'operator',
          sourceRef: 'task:1',
          observedAt: daysAgo(1),
        }),
      ],
      { phoneUnreachableCount: 0 },
      NOW,
    )
    expect(verified).toMatchObject({ status: 'verified', lastVerifyingAt: daysAgo(1) })
    const closed = computeVenueTruth(
      [
        ...base,
        obs({
          field: 'status',
          value: 'closed',
          source: 'operator',
          sourceRef: 'task:2',
          observedAt: daysAgo(1),
        }),
      ],
      { phoneUnreachableCount: 0 },
      NOW,
    )
    expect(closed).toMatchObject({ status: 'possibly_closed', reasons: ['reported_closed'] })
    expect(computeVenueTruth(base, { phoneUnreachableCount: 5 }, NOW).status).toBe(
      'possibly_closed',
    )
    expect(
      computeVenueTruth(base, { phoneUnreachableCount: 0, ownerClaimed: true }, NOW).status,
    ).toBe('owner_claimed')
  })

  test('crawled pages saying closed are hints, not a status (ADR 0040)', () => {
    const base = [obs({ field: 'name', value: 'Alpha' })]
    const page = obs({
      field: 'status',
      value: 'closed',
      source: 'web_page',
      sourceRef: 'https://news.example.com/a',
      observedAt: daysAgo(1),
    })
    const one = computeVenueTruth([...base, page], { phoneUnreachableCount: 0 }, NOW)
    expect(one.reasons).not.toContain('reported_closed')
    const two = computeVenueTruth(
      [
        ...base,
        page,
        obs({
          field: 'status',
          value: 'closed',
          source: 'web_page',
          sourceRef: 'https://other.example.org/b',
          observedAt: daysAgo(2),
        }),
      ],
      { phoneUnreachableCount: 0 },
      NOW,
    )
    // Two independent pages: still hints. The closure rule decides (window, contradictions).
    expect(two.reasons).not.toContain('reported_closed')
    expect(
      computeVenueTruth(base, { phoneUnreachableCount: 0, closureHints: true }, NOW),
    ).toMatchObject({ status: 'possibly_closed', reasons: ['closure_hints'] })
  })

  test('several verifying sources stating closed: the newest is compared', () => {
    const base = [obs({ field: 'name', value: 'Alpha' })]
    const status = (value: string, source: 'operator' | 'zalo_inquiry', days: number) =>
      obs({ field: 'status', value, source, sourceRef: `task:${days}`, observedAt: daysAgo(days) })
    const closed = computeVenueTruth(
      [...base, status('closed', 'operator', 9), status('closed', 'zalo_inquiry', 1)],
      { phoneUnreachableCount: 0 },
      NOW,
    )
    expect(closed.reasons).toContain('reported_closed')
  })

  test('no observations: nothing known', () => {
    expect(computeVenueTruth([], { phoneUnreachableCount: 0 }, NOW)).toMatchObject({
      facts: [],
      name: null,
      location: null,
      confidence: 0,
      status: 'possibly_closed',
      reasons: ['no_recent_activity'],
    })
  })
})

describe('normalizeObservationValue', () => {
  test('canonical stored forms', () => {
    expect(normalizeObservationValue('phone', '0999 000 000')).toBe('+84999000000')
    expect(normalizeObservationValue('zalo', 'not a phone')).toBe('not a phone')
    expect(normalizeObservationValue('phone', 5)).toBe(5)
    expect(normalizeObservationValue('pitch_types', ['7', '5', '7'])).toEqual(['5', '7'])
    expect(normalizeObservationValue('pitch_types', '7')).toBe('7')
    expect(
      normalizeObservationValue('opening_hours', [
        { days: [3, 1, 1], open: '05:00', close: '22:00' },
      ]),
    ).toEqual([{ days: [1, 3], open: '05:00', close: '22:00' }])
    expect(normalizeObservationValue('opening_hours', 'x')).toBe('x')
    expect(
      normalizeObservationValue('location', { lat: 1, lng: 2, accuracyM: undefined, extra: 1 }),
    ).toEqual({
      lat: 1,
      lng: 2,
      accuracyM: null,
    })
    expect(normalizeObservationValue('name', '  Alpha   Pitch ')).toBe('Alpha Pitch')
    expect(normalizeObservationValue('website', 7)).toBe(7)
    expect(normalizeObservationValue('lighting', true)).toBe(true)
  })
})
