import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { PLAYER_CARD_RULES } from '../../src/player-card/domain/rules'
import {
  isProvisional,
  levelBand,
  newSkill,
  provincePercentiles,
  rateTeams,
  winProbability,
  type PercentileInput,
  type Skill,
} from '../../src/player-card/domain/skill'

const S = PLAYER_CARD_RULES.skill
const skill = fc.record({
  mu: fc.double({ min: 5, max: 45, noNaN: true }),
  sigma: fc.double({ min: 0.5, max: 9, noNaN: true }),
})
const team = fc.array(skill, { minLength: 1, maxLength: 12 })
const score = fc.constantFrom<0 | 0.5 | 1>(0, 0.5, 1)
const format = fc.constantFrom(5, 7, 11)
const fresh = (n: number): Skill[] => Array.from({ length: n }, () => newSkill())

describe('rateTeams (Weng-Lin Bradley-Terry, scaled teams)', () => {
  test('a reference update: two fresh 7-a-side teams, first wins', () => {
    const r = rateTeams(fresh(7), fresh(7), 1, 7)
    // Equal teams: p = 0.5; winners gain, losers lose the same amount, uncertainty shrinks.
    const s2 = S.sigma ** 2 + S.tau ** 2
    const c = Math.sqrt(2 * 7 * s2 + 2 * S.beta ** 2)
    expect(r.first[0]!.mu).toBeCloseTo(S.mu + (s2 / c) * 0.5, 10)
    expect(r.second[0]!.mu).toBeCloseTo(S.mu - (s2 / c) * 0.5, 10)
    expect(r.first[0]!.sigma).toBeLessThan(S.sigma)
    expect(r.first[0]!.sigma).toBeCloseTo(r.second[0]!.sigma, 12)
  })

  test('a draw between equal teams changes no mu', () => {
    const r = rateTeams(fresh(5), fresh(5), 0.5, 5)
    for (const p of [...r.first, ...r.second]) expect(p.mu).toBeCloseTo(S.mu, 12)
  })

  test('winners never lose skill, losers never gain (property)', () => {
    fc.assert(
      fc.property(team, team, format, (a, b, n) => {
        const r = rateTeams(a, b, 1, n)
        r.first.forEach((p, i) => expect(p.mu).toBeGreaterThanOrEqual(a[i]!.mu))
        r.second.forEach((p, i) => expect(p.mu).toBeLessThanOrEqual(b[i]!.mu))
        // A win that was certain to a double's precision teaches nothing; any other win does.
        if (1 - winProbability(a, b, n) < 1e-9) return
        r.first.forEach((p, i) => expect(p.mu).toBeGreaterThan(a[i]!.mu))
        r.second.forEach((p, i) => expect(p.mu).toBeLessThan(b[i]!.mu))
      }),
    )
  })

  test('monotone in the outcome: win >= draw >= loss for every player (property)', () => {
    fc.assert(
      fc.property(team, team, format, (a, b, n) => {
        const [w, d, l] = ([1, 0.5, 0] as const).map((s) => rateTeams(a, b, s, n))
        a.forEach((_, i) => {
          expect(w!.first[i]!.mu).toBeGreaterThan(d!.first[i]!.mu)
          expect(d!.first[i]!.mu).toBeGreaterThan(l!.first[i]!.mu)
        })
      }),
    )
  })

  test('mirror symmetry: swapping teams and outcome swaps the result (property)', () => {
    fc.assert(
      fc.property(team, team, score, format, (a, b, s, n) => {
        const x = rateTeams(a, b, s, n)
        const y = rateTeams(b, a, (1 - s) as 0 | 0.5 | 1, n)
        x.first.forEach((p, i) => {
          expect(p.mu).toBeCloseTo(y.second[i]!.mu, 9)
          expect(p.sigma).toBeCloseTo(y.second[i]!.sigma, 9)
        })
      }),
    )
  })

  test('the order of players in a team does not matter (property)', () => {
    fc.assert(
      fc.property(team, team, score, format, (a, b, s, n) => {
        const x = rateTeams(a, b, s, n)
        const rev = rateTeams([...a].reverse(), b, s, n)
        x.first.forEach((p, i) => {
          const q = rev.first[a.length - 1 - i]!
          expect(p.mu).toBeCloseTo(q.mu, 9)
          expect(p.sigma).toBeCloseTo(q.sigma, 9)
        })
      }),
    )
  })

  test('uncertainty: never above prior plus dynamics, never zero (property)', () => {
    fc.assert(
      fc.property(team, team, score, format, (a, b, s, n) => {
        const r = rateTeams(a, b, s, n)
        r.first.forEach((p, i) => {
          expect(p.sigma).toBeLessThanOrEqual(Math.sqrt(a[i]!.sigma ** 2 + S.tau ** 2) + 1e-12)
          expect(p.sigma).toBeGreaterThan(0)
          expect(Number.isFinite(p.mu)).toBe(true)
        })
      }),
    )
  })

  test('an upset moves more than an expected win (property)', () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 15, noNaN: true }), (gap) => {
        const strong = [{ mu: 25 + gap, sigma: 4 }]
        const weak = [{ mu: 25 - gap, sigma: 4 }]
        const expected = rateTeams(strong, weak, 1, 1).first[0]!.mu - strong[0]!.mu
        const upset = rateTeams(weak, strong, 1, 1).first[0]!.mu - weak[0]!.mu
        expect(upset).toBeGreaterThan(expected)
      }),
    )
  })

  test('listing substitutes does not make a team stronger (property)', () => {
    fc.assert(
      fc.property(skill, fc.integer({ min: 1, max: 4 }), (p, extra) => {
        const seven = Array.from({ length: 7 }, () => p)
        const padded = Array.from({ length: 7 + extra }, () => p)
        const level = Array.from({ length: 7 }, () => ({ mu: p.mu, sigma: 4 }))
        // Same team mean: against an equal opponent, padding changes nothing.
        expect(winProbability(padded, level, 7)).toBeCloseTo(0.5, 12)
        // Against anyone else, padding never flips who is favoured.
        const opp = fresh(7)
        const a = winProbability(seven, opp, 7) - 0.5
        const b = winProbability(padded, opp, 7) - 0.5
        expect(Math.sign(a)).toBe(Math.sign(b))
        // Each player of a bigger squad gets a smaller share of the team's update.
        const da = rateTeams(seven, opp, 1, 7).first[0]!.mu - p.mu
        const db = rateTeams(padded, opp, 1, 7).first[0]!.mu - p.mu
        expect(db).toBeLessThan(da)
      }),
    )
  })

  test('win probabilities of both sides add up to one (property)', () => {
    fc.assert(
      fc.property(team, team, format, (a, b, n) => {
        expect(winProbability(a, b, n) + winProbability(b, a, n)).toBeCloseTo(1, 12)
      }),
    )
  })

  test('refuses empty teams and bad formats', () => {
    expect(() => rateTeams([], fresh(1), 1, 5)).toThrow(RangeError)
    expect(() => rateTeams(fresh(1), fresh(1), 1, 0)).toThrow(RangeError)
  })

  test('the variance floor (kappa) keeps sigma positive after extreme certainty', () => {
    const sure = [{ mu: 25, sigma: 1e-6 }]
    const r = rateTeams(sure, sure, 1, 1, { ...S, tau: 0 })
    expect(r.first[0]!.sigma).toBeGreaterThan(0)
  })
})

describe('bands', () => {
  test('edges', () => {
    expect(levelBand(19.99)).toBe(1)
    expect(levelBand(20)).toBe(2)
    expect(levelBand(S.mu)).toBe(3)
    expect(levelBand(28)).toBe(4)
    expect(levelBand(32)).toBe(5)
    expect(levelBand(100)).toBe(5)
    expect(isProvisional(S.sigma)).toBe(true)
    expect(isProvisional(S.maxSigmaForBand)).toBe(false)
  })

  test('monotone in mu (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -50, max: 100, noNaN: true }),
        fc.double({ min: 0, max: 10, noNaN: true }),
        (mu, d) => {
          expect(levelBand(mu + d)).toBeGreaterThanOrEqual(levelBand(mu))
        },
      ),
    )
  })
})

describe('provincePercentiles', () => {
  const now = new Date('2027-06-01T00:00:00Z')
  const recent = new Date('2027-05-01T00:00:00Z')
  const player = (i: number, over: Partial<PercentileInput> = {}): PercentileInput => ({
    userId: `u${String(i).padStart(3, '0')}`,
    province: 'da-nang',
    mu: 20 + i,
    sigma: 3,
    lastRatedAt: recent,
    ...over,
  })

  test('ranks active, established players; top 40% public', () => {
    const list = Array.from({ length: 11 }, (_, i) => player(i))
    const r = provincePercentiles(list, now)
    expect(r.get('u000')).toEqual({ percentile: 0, population: 11, bandPublic: false })
    expect(r.get('u010')).toEqual({ percentile: 1, population: 11, bandPublic: true })
    expect(r.get('u006')!.percentile).toBeCloseTo(0.6)
    expect(r.get('u006')!.bandPublic).toBe(true)
    expect(r.get('u005')!.bandPublic).toBe(false)
  })

  test('too small a population, provisional, inactive or no province: no percentile', () => {
    const small = Array.from({ length: 9 }, (_, i) => player(i))
    expect([...provincePercentiles(small, now).values()].every((p) => p.percentile === null)).toBe(
      true,
    )
    const list = [
      ...Array.from({ length: 10 }, (_, i) => player(i)),
      player(50, { sigma: 6 }),
      player(51, { lastRatedAt: new Date('2026-01-01T00:00:00Z') }),
      player(52, { lastRatedAt: null }),
      player(53, { province: null }),
    ]
    const r = provincePercentiles(list, now)
    for (const id of ['u050', 'u051', 'u052', 'u053']) {
      expect(r.get(id)).toMatchObject({ percentile: null, bandPublic: false })
    }
    expect(r.get('u009')).toEqual({ percentile: 1, population: 10, bandPublic: true })
  })

  test('ties share the middle rank; provinces are separate', () => {
    const list = [
      ...Array.from({ length: 10 }, (_, i) => player(i, { mu: 25 })),
      ...Array.from({ length: 10 }, (_, i) => player(100 + i, { province: 'hue', mu: 10 })),
    ]
    const r = provincePercentiles(list, now)
    expect(r.get('u000')!.percentile).toBeCloseTo(0.5)
    expect(r.get('u100')!.percentile).toBeCloseTo(0.5)
  })

  test('percentiles are within [0, 1] and monotone in mu within a province (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 50, noNaN: true }), { minLength: 10, maxLength: 40 }),
        (mus) => {
          const list = mus.map((mu, i) => player(i, { mu }))
          const r = provincePercentiles(list, now)
          const sorted = [...list].sort((a, b) => a.mu - b.mu)
          let prev = -1
          for (const p of sorted) {
            const q = r.get(p.userId)!.percentile!
            expect(q).toBeGreaterThanOrEqual(0)
            expect(q).toBeLessThanOrEqual(1)
            expect(q).toBeGreaterThanOrEqual(prev)
            prev = q
          }
        },
      ),
    )
  })
})
