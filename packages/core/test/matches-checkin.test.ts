import { describe, expect, test } from 'vitest'
import {
  haversineMeters,
  InMemoryVenueObservationSink,
  noopVenueObservationSink,
  validateCheckin,
} from '../src/matches/domain'

const START = new Date('2026-12-20T12:00:00Z')
const MIN = 60_000
const at = (minutes: number) => new Date(START.getTime() + minutes * MIN)
const pitch = { lat: 10.7769, lng: 106.7009 }
const match = { startsAt: START, endsAt: at(90), venueLocation: pitch }
/** A point `m` metres north of the pitch. */
const north = (m: number) => ({ lat: pitch.lat + m / 111_195, lng: pitch.lng })

describe('haversine', () => {
  test('known distance (one degree of latitude)', () => {
    expect(haversineMeters({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111_195, -1)
    expect(haversineMeters(pitch, pitch)).toBe(0)
  })
})

describe('validateCheckin', () => {
  test('on time and on site', () => {
    expect(validateCheckin(match, { ...north(50), accuracyM: 10 }, at(-5))).toEqual({
      ok: true,
      distanceM: 50,
    })
  })

  test('time window: opens 60 min before, closes 30 min after the end', () => {
    const p = { ...north(0), accuracyM: 5 }
    expect(validateCheckin(match, p, at(-61))).toEqual({ ok: false, code: 'checkin_window_closed' })
    expect(validateCheckin(match, p, at(-60)).ok).toBe(true)
    expect(validateCheckin(match, p, at(120)).ok).toBe(true)
    expect(validateCheckin(match, p, at(121))).toEqual({ ok: false, code: 'checkin_window_closed' })
  })

  test('distance allows up to 100 m of reported GPS error', () => {
    expect(validateCheckin(match, { ...north(210), accuracyM: 5 }, at(0))).toEqual({
      ok: false,
      code: 'checkin_too_far',
    })
    expect(validateCheckin(match, { ...north(260), accuracyM: 80 }, at(0)).ok).toBe(true)
    expect(validateCheckin(match, { ...north(320), accuracyM: 200 }, at(0)).ok).toBe(false)
  })

  test('refuses very inaccurate fixes', () => {
    expect(validateCheckin(match, { ...north(0), accuracyM: 251 }, at(0))).toEqual({
      ok: false,
      code: 'checkin_inaccurate',
    })
  })

  test('unknown venue location: time window only', () => {
    expect(
      validateCheckin(
        { ...match, venueLocation: null },
        { lat: 21, lng: 105, accuracyM: 30 },
        at(0),
      ),
    ).toEqual({
      ok: true,
      distanceM: null,
    })
  })
})

describe('venue observation sinks', () => {
  test('in-memory sink keeps what it receives; no-op drops it', async () => {
    const sink = new InMemoryVenueObservationSink()
    const o = {
      venueId: '00000000-0000-4000-8000-000000000001',
      source: 'player_checkin' as const,
      observedAt: START,
      location: pitch,
      accuracyM: 10,
      distanceM: 0,
      matchId: '00000000-0000-4000-8000-000000000002',
    }
    await sink.record(o)
    await noopVenueObservationSink.record(o)
    expect(sink.items).toEqual([o])
  })
})
