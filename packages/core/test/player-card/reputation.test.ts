import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import badgesJson from '../../config/player-badges.json'
import {
  computeReputation,
  earnedBadges,
  isLowSample,
  parseBadgeConfig,
  PLAYER_BADGES,
  showUpRate,
  type Reputation,
  type ReputationFact,
} from '../../src/player-card/domain/reputation'

const K0 = new Date('2027-01-01T10:00:00Z').getTime()
const MIN = 60_000

function fact(
  i: number,
  attendance: ReputationFact['attendance'] = 'played',
  checkInMinutes: number | null = -10,
): ReputationFact {
  const startsAt = new Date(K0 + i * 7 * 24 * 60 * MIN)
  return {
    matchId: `m${String(i).padStart(4, '0')}`,
    startsAt,
    attendance,
    checkedInAt:
      checkInMinutes === null ? null : new Date(startsAt.getTime() + checkInMinutes * MIN),
  }
}

const rep = (over: Partial<Reputation> = {}): Reputation => ({
  matchesPlayed: 0,
  noShows: 0,
  lateCancels: 0,
  fairPlayUpheld: 0,
  showUpStreak: 0,
  bestShowUpStreak: 0,
  punctualStreak: 0,
  bestPunctualStreak: 0,
  lastMatchAt: null,
  ...over,
})

describe('computeReputation', () => {
  test('nothing yet', () => {
    expect(computeReputation([], 0)).toEqual(rep())
    expect(showUpRate(rep())).toBeNull()
    expect(isLowSample(rep())).toBe(true)
  })

  test('counts, rate and streaks', () => {
    const facts = [
      fact(1),
      fact(2),
      fact(3, 'no_show'),
      fact(4),
      fact(5, 'played', 4), // within the 5-minute grace
      fact(6, 'played', 6), // late: breaks the punctual streak, not the show-up streak
      fact(7, 'late_cancel'),
      fact(8),
      fact(9, 'played', null), // no check-in: not provably on time
    ]
    const r = computeReputation(facts, 2)
    expect(r).toEqual({
      matchesPlayed: 7,
      noShows: 1,
      lateCancels: 1,
      fairPlayUpheld: 2,
      showUpStreak: 2,
      bestShowUpStreak: 3,
      punctualStreak: 0,
      bestPunctualStreak: 2,
      lastMatchAt: facts[8]!.startsAt,
    })
    expect(showUpRate(r)).toBeCloseTo(7 / 9)
    expect(isLowSample(r)).toBe(false)
  })

  test('the grace period is configurable', () => {
    expect(computeReputation([fact(1, 'played', 6)], 0, 10).bestPunctualStreak).toBe(1)
    expect(computeReputation([fact(1, 'played', 6)], 0, 5).bestPunctualStreak).toBe(0)
  })

  const facts = fc.array(
    fc.record({
      i: fc.integer({ min: 0, max: 500 }),
      attendance: fc.constantFrom('played', 'no_show', 'late_cancel'),
      check: fc.option(fc.integer({ min: -30, max: 30 })),
    }),
    { maxLength: 40 },
  )
  const build = (xs: { i: number; attendance: string; check: number | null }[]) => {
    // One fact per match.
    const seen = new Set<number>()
    return xs
      .filter((x) => !seen.has(x.i) && seen.add(x.i))
      .map((x) => fact(x.i, x.attendance as ReputationFact['attendance'], x.check))
  }

  test('order independence and invariants (property)', () => {
    fc.assert(
      fc.property(facts, fc.nat(), (xs, seed) => {
        const list = build(xs)
        const shuffled = [...list].sort(
          (a, b) =>
            ((a.matchId.charCodeAt(4) * 31 + seed) % 7) -
            ((b.matchId.charCodeAt(4) * 31 + seed) % 7),
        )
        const r = computeReputation(list, 0)
        expect(computeReputation(shuffled, 0)).toEqual(r)
        expect(r.matchesPlayed + r.noShows + r.lateCancels).toBe(list.length)
        expect(r.showUpStreak).toBeLessThanOrEqual(r.bestShowUpStreak)
        expect(r.punctualStreak).toBeLessThanOrEqual(r.bestPunctualStreak)
        expect(r.bestShowUpStreak).toBeLessThanOrEqual(r.matchesPlayed)
        expect(r.bestPunctualStreak).toBeLessThanOrEqual(r.bestShowUpStreak)
        const rate = showUpRate(r)
        if (rate !== null) expect(rate).toBeGreaterThanOrEqual(0)
        if (rate !== null) expect(rate).toBeLessThanOrEqual(1)
      }),
    )
  })

  test('one more played match never lowers the best streaks or the count (property)', () => {
    fc.assert(
      fc.property(facts, (xs) => {
        const list = build(xs)
        const before = computeReputation(list, 0)
        const after = computeReputation([...list, fact(10_000, 'played', 0)], 0)
        expect(after.matchesPlayed).toBe(before.matchesPlayed + 1)
        expect(after.bestShowUpStreak).toBeGreaterThanOrEqual(before.bestShowUpStreak)
        expect(after.showUpStreak).toBe(before.showUpStreak + 1)
        expect(after.bestPunctualStreak).toBeGreaterThanOrEqual(before.bestPunctualStreak)
      }),
    )
  })
})

describe('badges', () => {
  test('the shipped config is valid and every id is a message key', () => {
    expect(PLAYER_BADGES.badges.length).toBeGreaterThan(0)
    expect(parseBadgeConfig(badgesJson)).toEqual(PLAYER_BADGES)
  })

  test('matches thresholds, with lesser badges superseded', () => {
    expect(earnedBadges(rep({ matchesPlayed: 9 }))).toEqual([])
    expect(earnedBadges(rep({ matchesPlayed: 10, noShows: 1 }))).toEqual(['matches10'])
    // 50 matches without an upheld report also earns the fair-play badge.
    expect(earnedBadges(rep({ matchesPlayed: 50, noShows: 1 }))).toEqual([
      'matches50',
      'fairPlay20',
    ])
    expect(earnedBadges(rep({ matchesPlayed: 100, noShows: 1, fairPlayUpheld: 1 }))).toEqual([
      'matches100',
    ])
  })

  test('never missed needs the minimum and a clean record', () => {
    expect(earnedBadges(rep({ matchesPlayed: 9 }))).not.toContain('neverMissed')
    expect(earnedBadges(rep({ matchesPlayed: 10 }))).toContain('neverMissed')
    expect(earnedBadges(rep({ matchesPlayed: 10, lateCancels: 1 }))).not.toContain('neverMissed')
  })

  test('streak and fair-play badges', () => {
    expect(earnedBadges(rep({ matchesPlayed: 5, bestPunctualStreak: 5, noShows: 1 }))).toEqual([
      'punctual5',
    ])
    expect(
      earnedBadges(rep({ matchesPlayed: 30, bestPunctualStreak: 20, bestShowUpStreak: 25 })),
    ).toEqual(['matches10', 'neverMissed', 'punctual20', 'reliable25', 'fairPlay20'])
    expect(earnedBadges(rep({ matchesPlayed: 20, fairPlayUpheld: 1 }))).not.toContain('fairPlay20')
  })

  test('invalid configs are refused', () => {
    const ok = { badges: [{ id: 'aB', kind: 'matches_played', min: 1 }] }
    expect(() => parseBadgeConfig(ok)).not.toThrow()
    expect(() => parseBadgeConfig({ badges: [] })).toThrow()
    expect(() => parseBadgeConfig({ badges: [ok.badges[0], ok.badges[0]] })).toThrow(/duplicate/)
    expect(() =>
      parseBadgeConfig({ badges: [{ id: 'bad-id', kind: 'matches_played', min: 1 }] }),
    ).toThrow(/message key/)
    expect(() => parseBadgeConfig({ ...ok, supersedes: { aB: ['zz'] } })).toThrow(/unknown/)
    expect(() => parseBadgeConfig({ badges: [{ id: 'aB', kind: 'goals', min: 1 }] })).toThrow()
  })
})
