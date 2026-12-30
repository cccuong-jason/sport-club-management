import { CARD_DESIGNS, CARD_SPORTS, SPORT_SKILLS } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  countDesigns,
  DESIGN_NEEDS,
  designProgress,
  earnedDesigns,
} from '../../src/player-card/domain/designs'
import { PlayerCardRulesSchema } from '../../src/player-card/domain/rules-schema'
import { PLAYER_CARD_RULES } from '../../src/player-card/domain/rules'
import {
  addCounts,
  countPeople,
  lastBatchAt,
  picksToReveal,
  skillScore,
  sportStrengths,
} from '../../src/player-card/domain/strengths'

describe('the numbers', () => {
  test('six different skills for each of the eight sports', () => {
    for (const s of CARD_SPORTS) expect(new Set(SPORT_SKILLS[s]).size).toBe(6)
  })

  test('50 to 99, never lower with more people', () => {
    expect([0, 1, 3, 8, 20, 50].map((n) => skillScore(n))).toEqual([50, 55, 63, 75, 85, 92])
    fc.assert(
      fc.property(fc.nat(5000), fc.nat(5000), (a, b) => {
        const [lo, hi] = [Math.min(a, b), Math.max(a, b)]
        expect(skillScore(lo)).toBeLessThanOrEqual(skillScore(hi))
        expect(skillScore(hi)).toBeLessThanOrEqual(99)
      }),
    )
  })

  test('nothing is shown below three people; the big number is the best three', () => {
    expect(sportStrengths('football', 2, { pace: 2 })).toBeNull()
    const s = sportStrengths('football', 8, { pace: 8, passing: 3 })!
    expect(s.score).toBe(Math.round((75 + 63 + 50) / 3))
    expect(s.skills.map((k) => k.id)).toEqual([...SPORT_SKILLS.football])
    expect(s.skills.find((k) => k.id === 'stamina')).toEqual({
      id: 'stamina',
      score: 50,
      chosen: false,
    })
  })

  test('one person counts once, however often they choose', () => {
    const r = countPeople([
      { raterId: 'a', skills: ['pace', 'passing'] },
      { raterId: 'a', skills: ['pace'] },
      { raterId: 'b', skills: ['pace'] },
    ])
    expect(r).toEqual({ raters: 2, counts: { pace: 2, passing: 1 } })
    expect(addCounts(r.counts, { pace: 1, stamina: 1 })).toEqual({
      pace: 3,
      passing: 1,
      stamina: 1,
    })
  })
})

describe('the batch', () => {
  test('starts at 06:00 in Vietnam', () => {
    expect(lastBatchAt(new Date('2027-06-02T00:00:00Z')).toISOString()).toBe(
      '2027-06-01T23:00:00.000Z',
    )
    expect(lastBatchAt(new Date('2027-06-01T22:59:59Z')).toISOString()).toBe(
      '2027-05-31T23:00:00.000Z',
    )
    expect(lastBatchAt(new Date('2027-06-01T23:00:00Z')).toISOString()).toBe(
      '2027-06-01T23:00:00.000Z',
    )
  })

  test('takes choices about one person in one sport only from three different people', () => {
    const pick = (raterId: string, rateeId = 'x', sport = 'tennis') => ({
      id: `${raterId}${rateeId}${sport}${Math.random()}`,
      raterId,
      rateeId,
      sport,
    })
    expect(picksToReveal([pick('a'), pick('b'), pick('b')])).toEqual([])
    expect(picksToReveal([pick('a'), pick('b'), pick('c', 'x', 'football')])).toEqual([])
    const ready = [pick('a'), pick('b'), pick('c')]
    expect(picksToReveal([...ready, pick('a', 'y')])).toEqual(ready)
  })
})

describe('designs', () => {
  const utc = (s: string) => new Date(s)

  test('evening, daytime and rain are read in Vietnam time', () => {
    const counts = countDesigns({
      wards: 4,
      playedAt: [
        utc('2027-05-01T10:59:00Z'), // 17:59, May
        utc('2027-05-01T11:00:00Z'), // 18:00, May
        utc('2027-04-30T17:00:00Z'), // 00:00 on 1 May
        utc('2027-11-30T16:59:00Z'), // 23:59 on 30 November
        utc('2027-11-30T17:00:00Z'), // 00:00 on 1 December
      ],
    })
    expect(counts).toEqual({
      home_ground: 0,
      floodlights: 2,
      afternoon_sun: 3,
      rainy_season: 4,
      around_town: 4,
      hundred: 5,
    })
  })

  test('the first design is there at once; what was earned stays', () => {
    expect(earnedDesigns({})).toEqual(['home_ground'])
    expect(earnedDesigns({ floodlights: 9 }, ['floodlights', 'nonsense'])).toEqual([
      'home_ground',
      'floodlights',
    ])
    expect(earnedDesigns({ hundred: 100, around_town: 10 })).toEqual([
      'home_ground',
      'around_town',
      'hundred',
    ])
  })

  test('progress stops at what is needed', () => {
    const p = designProgress({ floodlights: 12, hundred: 30 }, ['floodlights'])
    expect(p.map((d) => d.id)).toEqual([...CARD_DESIGNS])
    expect(p[1]).toEqual({ id: 'floodlights', earned: true, have: 10, need: 10 })
    expect(p[5]).toEqual({ id: 'hundred', earned: false, have: 30, need: DESIGN_NEEDS.hundred })
  })
})

test('rules stored before strengths existed stay valid and get the defaults', () => {
  const old = structuredClone(PLAYER_CARD_RULES) as unknown as Record<string, unknown> & {
    roster: Record<string, unknown>
  }
  delete old.strengths
  delete old.roster.otherSports
  expect(PlayerCardRulesSchema.parse(old)).toEqual(PLAYER_CARD_RULES)
})
