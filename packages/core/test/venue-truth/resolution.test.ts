import { describe, expect, test } from 'vitest'
import { matchCandidate, undecidedJudge, type NearbyVenue } from '../../src/venue-truth/domain'

const at = (lat: number, lng: number) => ({ lat, lng })
// ~0.0009 deg latitude is ~100 m
const BASE = at(10.8, 106.7)
const north = (m: number) => at(BASE.lat + m / 111_195, BASE.lng)

const venue = (id: string, name: string, location = BASE, phones: string[] = []): NearbyVenue => ({
  id,
  name,
  location,
  phones,
})

describe('matchCandidate', () => {
  test('nothing nearby is new', () => {
    expect(matchCandidate({ name: 'Hoa Mai', location: BASE, phones: [] }, []).outcome).toBe('new')
  })
  test('same name within 150 m is a match', () => {
    const r = matchCandidate({ name: 'San bong Hoa Mai', location: north(90), phones: [] }, [
      venue('a', 'Hoa Mai Football'),
      venue('b', 'Phuong Nam', north(60)),
    ])
    expect(r).toMatchObject({ outcome: 'match', venueId: 'a' })
    expect(r.scores[0]).toMatchObject({
      venueId: 'a',
      distanceM: 90,
      nameSimilarity: 1,
      sharedPhone: false,
    })
  })
  test('shared phone nearby or without coordinates is a match', () => {
    expect(
      matchCandidate(
        { name: 'Completely different', location: north(100), phones: ['0901234567'] },
        [venue('a', 'Hoa Mai', BASE, ['+84901234567'])],
      ),
    ).toMatchObject({ outcome: 'match', venueId: 'a' })
    expect(
      matchCandidate({ name: 'X', location: null, phones: ['+84901234567'] }, [
        venue('a', 'Hoa Mai', BASE, ['0901 234 567']),
      ]),
    ).toMatchObject({ outcome: 'match', venueId: 'a' })
  })
  test('loosely similar name on the same spot is a match', () => {
    expect(
      matchCandidate({ name: 'Hoa Mai Xanh', location: north(20), phones: [] }, [
        venue('a', 'Hoa Mai Do'),
      ]),
    ).toMatchObject({ outcome: 'match' })
  })
  test('different name next door is new', () => {
    expect(
      matchCandidate({ name: 'Phuong Nam', location: north(80), phones: [] }, [
        venue('a', 'Hoa Mai'),
      ]).outcome,
    ).toBe('new')
  })
  test('sibling venues with different numbers are ambiguous, not a match', () => {
    const r = matchCandidate({ name: 'Hoa Mai 2', location: north(30), phones: [] }, [
      venue('a', 'Hoa Mai 1'),
    ])
    expect(r).toMatchObject({ outcome: 'ambiguous', venueIds: ['a'] })
  })
  test('shared phone far away is ambiguous (chain or moved)', () => {
    expect(
      matchCandidate({ name: 'Other', location: north(2000), phones: ['+84901234567'] }, [
        venue('a', 'Hoa Mai', BASE, ['+84901234567']),
      ]).outcome,
    ).toBe('ambiguous')
  })
  test('strong name a few hundred metres off is ambiguous (bad geocode)', () => {
    expect(
      matchCandidate({ name: 'Hoa Mai', location: north(300), phones: [] }, [venue('a', 'Hoa Mai')])
        .outcome,
    ).toBe('ambiguous')
  })
  test('a generic-only name close by is ambiguous', () => {
    expect(
      matchCandidate({ name: 'San bong Quan 7', location: north(100), phones: [] }, [
        venue('a', 'Hoa Mai'),
      ]).outcome,
    ).toBe('ambiguous')
  })
  test('two clear matches are ambiguous', () => {
    const r = matchCandidate({ name: 'Hoa Mai', location: BASE, phones: [] }, [
      venue('a', 'Hoa Mai', north(10)),
      venue('b', 'Hoa Mai', north(20)),
    ])
    expect(r).toMatchObject({ outcome: 'ambiguous', venueIds: ['a', 'b'] })
  })
  test('no coordinates and no phone is new', () => {
    expect(
      matchCandidate({ name: 'Hoa Mai', location: null, phones: [] }, [venue('a', 'Hoa Mai')]),
    ).toMatchObject({
      outcome: 'new',
      scores: [{ distanceM: null }],
    })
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
