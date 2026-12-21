import {
  boxAround,
  boxContains,
  closingSoon,
  dateStrip,
  dayWindow,
  fetchBox,
  inBox,
  parseDay,
  pinFor,
  pinKeyOf,
  roundPosition,
  tooWide,
  vnDayKey,
} from '@/lib/games-map'
import { clusterPins, worldPx } from '@/lib/map-clusters'

const view = { minLat: 10.7, minLng: 106.6, maxLat: 10.8, maxLng: 106.7 }

describe('boxes', () => {
  test('rounds a position to 3 decimals', () => {
    expect(roundPosition({ lat: 10.776912, lng: 106.700987 })).toEqual({
      lat: 10.777,
      lng: 106.701,
    })
  })

  test('fetchBox grows the view by a quarter on each side and contains it', () => {
    const b = fetchBox(view, 2)
    expect(b).toEqual({ minLat: 10.675, minLng: 106.575, maxLat: 10.825, maxLng: 106.725 })
    expect(boxContains(b, view)).toBe(true)
  })

  test('fetchBox never asks for more than the API limit', () => {
    const wide = { minLat: 9, minLng: 105, maxLat: 12, maxLng: 108 }
    const b = fetchBox(wide, 2)
    expect(b.maxLat - b.minLat).toBeCloseTo(2)
    expect(b.maxLng - b.minLng).toBeCloseTo(2)
    expect(tooWide(wide, 2)).toBe(true)
    expect(tooWide(view, 2)).toBe(false)
  })

  test('boxAround widens longitude for the latitude', () => {
    const b = boxAround({ lat: 21.03, lng: 105.85 }, 0.05)
    expect(b.maxLat - b.minLat).toBeCloseTo(0.1)
    expect(b.maxLng - b.minLng).toBeGreaterThan(0.1)
    expect(inBox(b, { lat: 21.03, lng: 105.85 })).toBe(true)
  })
})

describe('days', () => {
  // 2026-12-21 23:30 in Vietnam.
  const now = new Date('2026-12-21T16:30:00Z')

  test('day keys are Vietnam dates', () => {
    expect(vnDayKey(now)).toBe('2026-12-21')
    expect(vnDayKey(new Date('2026-12-21T17:00:00Z'))).toBe('2026-12-22')
  })

  test('the strip starts today and runs 14 days', () => {
    const strip = dateStrip(now, 14)
    expect(strip).toHaveLength(14)
    expect(strip[0]).toBe('2026-12-21')
    expect(strip[13]).toBe('2027-01-03')
  })

  test('parseDay accepts only strip days', () => {
    expect(parseDay('2026-12-25', now, 14)).toBe('2026-12-25')
    expect(parseDay('2026-12-20', now, 14)).toBeNull()
    expect(parseDay('2027-01-04', now, 14)).toBeNull()
    expect(parseDay('tomorrow', now, 14)).toBeNull()
    expect(parseDay(undefined, now, 14)).toBeNull()
  })

  test('dayWindow is one Vietnam day', () => {
    expect(dayWindow('2026-12-21')).toEqual({
      from: '2026-12-21T00:00:00+07:00',
      to: '2026-12-22T00:00:00+07:00',
    })
  })
})

describe('pins', () => {
  const pins = [
    { key: 'v:venue-1', location: { lat: 10.78, lng: 106.69 } },
    { key: 'p:10.7700,106.6500', location: { lat: 10.77, lng: 106.65 } },
  ]

  test('pin keys follow core: venue id, else the position at 4 decimals', () => {
    expect(pinKeyOf({ venueId: 'venue-1', location: null })).toBe('v:venue-1')
    expect(pinKeyOf({ venueId: null, location: { lat: 10.77, lng: 106.65 } })).toBe(
      'p:10.7700,106.6500',
    )
    expect(pinKeyOf({ venueId: null, location: null })).toBeNull()
  })

  test('pinFor matches exactly, else the nearest place pin within 25 m', () => {
    expect(pinFor(pins, { venueId: 'venue-1', location: null })?.key).toBe('v:venue-1')
    expect(pinFor(pins, { venueId: null, location: { lat: 10.77005, lng: 106.65 } })?.key).toBe(
      'p:10.7700,106.6500',
    )
    expect(pinFor(pins, { venueId: null, location: { lat: 10.771, lng: 106.65 } })).toBeNull()
    expect(pinFor(pins, { venueId: 'venue-2', location: { lat: 10.78, lng: 106.69 } })).toBeNull()
  })

  test('closing soon: the accept cut-off is less than 2 hours away', () => {
    const now = new Date('2026-12-21T10:00:00Z')
    expect(closingSoon({ acceptBy: '2026-12-21T11:59:00Z' }, now)).toBe(true)
    expect(closingSoon({ acceptBy: '2026-12-21T12:01:00Z' }, now)).toBe(false)
    expect(closingSoon({ acceptBy: '2026-12-21T09:59:00Z' }, now)).toBe(false)
  })
})

describe('clusterPins', () => {
  const pin = (key: string, lat: number, lng: number, count: number, sport = 'football') => ({
    key,
    location: { lat, lng },
    count,
    sports: [{ sport, count }],
  })
  const near = [
    pin('v:a', 10.78, 106.7, 3),
    pin('v:b', 10.781, 106.701, 1, 'futsal'),
    pin('v:c', 21.03, 105.85, 2),
  ]
  const opts = { radiusPx: 60, maxZoom: 13 }

  test('groups close places below the max zoom, keeps far ones apart', () => {
    const nodes = clusterPins(near, 11, opts)
    expect(nodes).toHaveLength(2)
    const cluster = nodes.find((n) => n.kind === 'cluster')
    expect(cluster).toMatchObject({
      kind: 'cluster',
      id: 'c:v:a|v:b',
      total: 4,
      sports: [
        { sport: 'football', count: 3 },
        { sport: 'futsal', count: 1 },
      ],
    })
    expect(nodes.find((n) => n.kind === 'pin')?.id).toBe('v:c')
  })

  test('every place is a pin from the max zoom', () => {
    expect(clusterPins(near, 13, opts).every((n) => n.kind === 'pin')).toBe(true)
  })

  test('world pixels double per zoom step on 512 px tiles', () => {
    expect(worldPx({ lat: 0, lng: 180 }, 0).x).toBe(512)
    expect(worldPx({ lat: 0, lng: 0 }, 1)).toEqual({ x: 512, y: 512 })
  })
})
