import { CARD_SPORTS, SPORT_POSITIONS, SportPositionInput } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import { computeReputation } from '../../src/player-card/domain/reputation'
import { playerSports } from '../../src/player-sports'

const played = (sport: string, n: number, missed = 0) => ({
  sport,
  ...computeReputation(
    Array.from({ length: n + missed }, (_, i) => ({
      matchId: `m${i}`,
      startsAt: new Date(i * 1000),
      attendance: i < missed ? ('no_show' as const) : ('played' as const),
      checkedInAt: null,
      punctualityApplies: false,
    })),
    0,
  ),
})
const nothing = { listed: [], positions: [], reputations: [], clubSports: [] }

describe('the sports of a player and the main one (ADR 0070)', () => {
  test('nothing known: football, with nothing invented', () => {
    expect(playerSports(nothing)).toEqual({
      main: 'football',
      sports: [
        {
          sport: 'football',
          positions: [],
          positionShared: false,
          listed: false,
          matchesPlayed: 0,
          noShows: 0,
          lateCancels: 0,
          showUpRate: null,
          showUpStreak: 0,
          badges: [],
        },
      ],
    })
  })

  test('most matches is main; a tie and no match at all keep the order they picked', () => {
    const listed = ['badminton', 'football', 'tennis']
    const main = (reputations: ReturnType<typeof played>[]) =>
      playerSports({ ...nothing, listed, reputations }).sports.map((s) => s.sport)
    expect(main([])).toEqual(['badminton', 'football', 'tennis'])
    expect(main([played('tennis', 3), played('football', 3)])).toEqual([
      'football',
      'badminton',
      'tennis',
    ])
    expect(main([played('tennis', 4), played('football', 3)])[0]).toBe('tennis')
    // Not coming is no match played.
    expect(main([played('tennis', 0, 9)])[0]).toBe('badminton')
  })

  test('a sport shows by a position, a played match or a team; each once, unknown ones never', () => {
    const view = playerSports({
      listed: ['tennis', 'curling'],
      positions: [{ sport: 'volleyball', positions: ['setter'], shared: true }],
      reputations: [played('basketball', 1), played('pickleball', 0, 1), played('other', 5)],
      clubSports: ['volleyball', 'futsal', 'other'],
    })
    expect(view.sports.map((s) => s.sport)).toEqual([
      'basketball',
      'tennis',
      'futsal',
      'volleyball',
    ])
    expect(view.sports.map((s) => s.listed)).toEqual([false, true, false, false])
    expect(view.sports[3]).toMatchObject({ positions: ['setter'], positionShared: true })
  })

  test('the numbers and medals of one sport are its own', () => {
    const { sports } = playerSports({
      ...nothing,
      reputations: [played('football', 10, 1), played('badminton', 3)],
    })
    expect(sports[0]).toMatchObject({ sport: 'football', matchesPlayed: 10, showUpRate: 0.909 })
    expect(sports[0]!.badges).toContain('matches10')
    expect(sports[1]).toMatchObject({ sport: 'badminton', showUpRate: 1, showUpStreak: 3 })
    expect(sports[1]!.badges).not.toContain('matches10')
  })

  test('a position belongs to its sport', () => {
    for (const sport of CARD_SPORTS)
      expect(
        SportPositionInput.safeParse({ sport, positions: [...SPORT_POSITIONS[sport]] }).success,
      ).toBe(true)
    const bad = (sport: string, positions: string[]) =>
      SportPositionInput.safeParse({ sport, positions }).success
    expect(bad('badminton', ['GK'])).toBe(false)
    expect(bad('football', ['GK', 'GK'])).toBe(false)
    expect(bad('curling', [])).toBe(false)
  })
})
