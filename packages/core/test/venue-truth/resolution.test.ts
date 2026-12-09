import { describe, expect, test } from 'vitest'
import {
  matchCandidate,
  toMatchEntity,
  undecidedJudge,
  type NearbyVenue,
} from '../../src/venue-truth/domain'
import { DEFAULT_MATCHER_CONFIG } from '../../src/venue-resolution/domain'

/*
 * Ingest-time matching runs the venue matcher (ADR 0037): `match` only in the auto-merge band,
 * `ambiguous` (held for review) from `bands.ingestHold`, `new` otherwise; doubtful pairs below
 * the hold become venues and the dedupe job queues them.
 */

const at = (lat: number, lng: number) => ({ lat, lng })
const BASE = at(10.8, 106.7)
const north = (m: number) => at(BASE.lat + m / 111_195, BASE.lng)

const venue = (
  id: string,
  name: string,
  location: NearbyVenue['location'] = BASE,
  phones: string[] = [],
  extra: Partial<NearbyVenue> = {},
): NearbyVenue => ({ id, name, location, phones, ...extra })

describe('matchCandidate', () => {
  test('nothing nearby is new', () => {
    expect(matchCandidate({ name: 'Hoa Mai', location: BASE, phones: [] }, []).outcome).toBe('new')
  })

  test('the same distinctive name on the same spot is a match, scores reported', () => {
    const r = matchCandidate({ name: 'San bong Hoa Mai', location: north(20), phones: [] }, [
      venue('a', 'Hoa Mai Football'),
      venue('b', 'Phuong Nam', north(60)),
    ])
    expect(r).toMatchObject({ outcome: 'match', venueId: 'a' })
    expect(r.scores[0]).toMatchObject({
      venueId: 'a',
      distanceM: 20,
      nameSimilarity: 1,
      sharedPhone: false,
      band: 'auto_merge',
    })
    expect(r.scores[1]).toMatchObject({ venueId: 'b', band: 'distinct' })
  })

  test('a shared number and a similar name nearby is a match, phone formats do not matter', () => {
    expect(
      matchCandidate({ name: 'Hoa Mai Arena', location: north(100), phones: ['0901234567'] }, [
        venue('a', 'San bong Hoa Mai', BASE, ['+84901234567']),
      ]),
    ).toMatchObject({ outcome: 'match', venueId: 'a' })
    expect(
      matchCandidate({ name: 'Hoa Mai', location: null, phones: ['+84901234567'] }, [
        venue('a', 'Hoa Mai', BASE, ['0901 234 567']),
      ]),
    ).toMatchObject({ outcome: 'match', venueId: 'a' })
  })

  test('the same name 90 m away with nothing else is held for review', () => {
    const r = matchCandidate({ name: 'San bong Hoa Mai', location: north(90), phones: [] }, [
      venue('a', 'Hoa Mai Football'),
    ])
    expect(r).toMatchObject({ outcome: 'ambiguous', venueIds: ['a'] })
    expect(r.scores[0]!.score).toBeGreaterThanOrEqual(DEFAULT_MATCHER_CONFIG.bands.ingestHold)
  })

  test('a loosely similar name on the same spot becomes a venue (the dedupe job queues the pair)', () => {
    const r = matchCandidate({ name: 'Hoa Mai Xanh', location: north(20), phones: [] }, [
      venue('a', 'Hoa Mai Do'),
    ])
    expect(r.outcome).toBe('new')
    expect(r.scores[0]!.band).toBe('review')
  })

  test('a different name next door is new', () => {
    const r = matchCandidate({ name: 'Phuong Nam', location: north(80), phones: [] }, [
      venue('a', 'Hoa Mai'),
    ])
    expect(r).toMatchObject({ outcome: 'new', scores: [{ band: 'distinct' }] })
  })

  test('numbered siblings never match, even with the owner phone', () => {
    const r = matchCandidate({ name: 'Hoa Mai 2', location: north(30), phones: ['0901234567'] }, [
      venue('a', 'Hoa Mai 1', BASE, ['0901234567']),
    ])
    expect(r.outcome).not.toBe('match')
    expect(r.scores[0]!.band).not.toBe('auto_merge')
  })

  test('one owner phone on a differently named pitch far away is new', () => {
    expect(
      matchCandidate({ name: 'Other', location: north(2000), phones: ['+84901234567'] }, [
        venue('a', 'Hoa Mai', BASE, ['+84901234567']),
      ]).outcome,
    ).toBe('new')
  })

  test('a generic-only name close by is new (nothing identifies it)', () => {
    expect(
      matchCandidate({ name: 'San bong Quan 7', location: north(100), phones: [] }, [
        venue('a', 'Hoa Mai'),
      ]).outcome,
    ).toBe('new')
  })

  test('two clear matches are ambiguous', () => {
    const r = matchCandidate({ name: 'Hoa Mai', location: BASE, phones: [] }, [
      venue('a', 'Hoa Mai', north(10)),
      venue('b', 'Hoa Mai', north(20)),
    ])
    expect(r).toMatchObject({ outcome: 'ambiguous', venueIds: ['a', 'b'] })
  })

  test('a clear match next to a likely one is ambiguous', () => {
    const r = matchCandidate({ name: 'Hoa Mai', location: BASE, phones: [] }, [
      venue('a', 'Hoa Mai', north(10)),
      venue('b', 'Hoa Mai Football', north(120)),
    ])
    expect(r.outcome).toBe('ambiguous')
  })

  test('a ward-level geocode cannot prove closeness: same name is held, not matched', () => {
    const r = matchCandidate(
      {
        name: 'Hoa Mai',
        location: { ...north(10), accuracyM: 1200, method: 'geocode', level: 'ward' },
        phones: [],
      },
      [venue('a', 'Hoa Mai')],
    )
    expect(r.outcome).toBe('ambiguous')
    expect(r.scores[0]!.band).toBe('review')
  })

  test('aliases, pitch types, websites and wards are used', () => {
    const cand = {
      name: 'Completely other',
      aliases: ['Hoa Mai'],
      location: north(15),
      phones: [],
      pitchTypes: ['5', '7'],
      websites: ['https://www.hoamai.vn/'],
      addresses: ['1 Le Loi, P. Tan Phong, Q.7'],
    }
    const r = matchCandidate(cand, [
      venue('a', 'Hoa Mai', BASE, [], {
        pitchTypes: ['7', '5'],
        websites: ['hoamai.vn'],
        addresses: ['Phuong Tan Phong, Quan 7'],
      }),
    ])
    expect(r).toMatchObject({ outcome: 'match', venueId: 'a' })
  })

  test('no coordinates and no phone: a strong name alone is held', () => {
    expect(
      matchCandidate({ name: 'Hoa Mai', location: null, phones: [] }, [venue('a', 'Hoa Mai')]),
    ).toMatchObject({ outcome: 'ambiguous', scores: [{ distanceM: null }] })
  })

  test('toMatchEntity carries every field with defaults', () => {
    expect(toMatchEntity('x', { name: 'A', location: null, phones: [] })).toEqual({
      id: 'x',
      names: ['A'],
      phones: [],
      location: null,
      pitchTypes: [],
      addresses: [],
      websites: [],
      sourceFamilies: [],
    })
    expect(
      toMatchEntity('x', { name: 'A', aliases: ['B'], location: { lat: 1, lng: 2 }, phones: [] })
        .location,
    ).toEqual({ lat: 1, lng: 2, accuracyM: null, method: undefined, level: undefined })
  })

  test('an unnamed candidate (generated label, ADR 0040) brings no name evidence', () => {
    expect(
      toMatchEntity('x', { name: '', aliases: [' '], location: null, phones: [] }).names,
    ).toEqual([])
    // Next to a named venue with nothing else in common: never an automatic merge.
    const near = matchCandidate({ name: '', location: north(20), phones: [] }, [
      venue('a', 'Hoa Mai'),
    ])
    expect(near.outcome).not.toBe('match')
    expect(near.scores[0]!.nameSimilarity).toBe(0)
    // Two unnamed objects side by side are not merged on position alone.
    expect(
      matchCandidate({ name: '', location: north(10), phones: [] }, [venue('b', '')]).outcome,
    ).not.toBe('match')
    // A shared phone at 20 m makes it a strong pair, but without a name it is held for an
    // operator rather than merged (the name term is neutral, not positive).
    expect(
      matchCandidate({ name: '', location: north(20), phones: ['+84901234567'] }, [
        venue('a', 'Hoa Mai', BASE, ['+84901234567']),
      ]),
    ).toMatchObject({ outcome: 'ambiguous', venueIds: ['a'], scores: [{ band: 'review' }] })
  })

  test('the default judge never decides', async () => {
    await expect(
      undecidedJudge.judge({
        candidate: { name: 'x', location: null, phones: [] },
        venues: [],
        scores: [],
      }),
    ).resolves.toEqual({ decision: 'unsure' })
  })
})
