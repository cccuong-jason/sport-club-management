import { PLAYER_ATTRIBUTES, type PlayerAttribute } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  aggregateAttributes,
  baseWeight,
  credibilityFrom,
  markStrengths,
  ratingKey,
  reciprocalPenalty,
  shrink,
  visibleToOwner,
  type AttributeStat,
  type RatingRecord,
  type ResidualRecord,
} from '../../src/player-card/domain/aggregate'
import { PLAYER_CARD_RULES, type RatingRules } from '../../src/player-card/domain/rules'

const R = PLAYER_CARD_RULES.ratings
/** No reciprocity or group penalties: weights then never depend on any score. */
const NO_PENALTIES: RatingRules = { ...R, reciprocalMinMatches: 1e9, groupMinPartners: 1e9 }

let seq = 0
function rating(over: Partial<RatingRecord> & { scores?: RatingRecord['scores'] }): RatingRecord {
  seq += 1
  return {
    matchId: `m${seq}`,
    raterId: `r${seq}`,
    raterTeam: `t${seq}`,
    rateeId: 'p',
    relation: 'opponent',
    raterPriorMatches: 10,
    scores: { pace: 4 },
    ...over,
  }
}

const statOf = (stats: AttributeStat[], user: string, a: PlayerAttribute) =>
  stats.find((s) => s.userId === user && s.attribute === a)

/** Ratings by opponents from `teams` distinct teams, one rater each. */
const fromTeams = (n: number, score: number, attribute: PlayerAttribute = 'pace', ratee = 'p') =>
  Array.from({ length: n }, (_, i) =>
    rating({
      matchId: `m-${ratee}-${i}`,
      raterId: `r-${ratee}-${attribute}-${i}`,
      raterTeam: `t${i}`,
      rateeId: ratee,
      scores: { [attribute]: score },
    }),
  )

describe('building blocks', () => {
  test('base weight: relation and new raters', () => {
    expect(baseWeight(rating({}))).toBe(1)
    expect(baseWeight(rating({ relation: 'teammate' }))).toBeCloseTo(0.4)
    expect(baseWeight(rating({ raterPriorMatches: 2 }))).toBeCloseTo(0.5)
    expect(baseWeight(rating({ relation: 'teammate', raterPriorMatches: 0 }))).toBeCloseTo(0.2)
    expect(baseWeight(rating({ raterPriorMatches: R.newRaterMatches }))).toBe(1)
  })

  test('credibility: neutral at the prior, floored, capped', () => {
    expect(credibilityFrom(0, 0)).toBe(1)
    expect(credibilityFrom(0, 100)).toBe(1)
    expect(credibilityFrom(400, 100)).toBe(R.credibilityMin)
    const mid = credibilityFrom(150, 100)
    expect(mid).toBeGreaterThan(R.credibilityMin)
    expect(mid).toBeLessThan(1)
  })

  test('credibility never rises with more deviation (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 400, noNaN: true }),
        fc.double({ min: 0, max: 50, noNaN: true }),
        fc.integer({ min: 1, max: 100 }),
        (d, extra, n) => {
          expect(credibilityFrom(d + extra, n)).toBeLessThanOrEqual(credibilityFrom(d, n))
        },
      ),
    )
  })

  test('reciprocal penalty grows with mutual matches, down to the floor', () => {
    expect(reciprocalPenalty(0)).toBe(1)
    expect(reciprocalPenalty(R.reciprocalMinMatches - 1)).toBe(1)
    expect(reciprocalPenalty(R.reciprocalMinMatches)).toBeCloseTo(R.reciprocalPenalty)
    expect(reciprocalPenalty(R.reciprocalMinMatches + 1)).toBeCloseTo(R.reciprocalPenalty ** 2)
    expect(reciprocalPenalty(100)).toBe(R.reciprocalFloor)
  })

  test('shrink', () => {
    expect(shrink(3, 0, 0, 5)).toBe(3)
    expect(shrink(3, 50, 10, 5)).toBeCloseTo((15 + 50) / 15)
  })

  test('visibility to the owner needs enough distinct raters', () => {
    expect(visibleToOwner({ raters: R.ownViewMinRaters - 1 })).toBe(false)
    expect(visibleToOwner({ raters: R.ownViewMinRaters })).toBe(true)
  })

  test('rating key', () => {
    expect(ratingKey({ matchId: 'm', raterId: 'a', rateeId: 'b' })).toBe('m|a|b')
  })
})

describe('aggregateAttributes', () => {
  test('nothing rated: default priors, no stats', () => {
    const r = aggregateAttributes([])
    expect(r.stats).toEqual([])
    for (const a of PLAYER_ATTRIBUTES) expect(r.priors[a]).toBe(R.defaultPrior)
  })

  test('established at the weight and team thresholds', () => {
    // 8 opponents from 8 teams, all agreeing: weight 8, established.
    const ok = aggregateAttributes(fromTeams(8, 4))
    expect(statOf(ok.stats, 'p', 'pace')).toMatchObject({
      ratings: 8,
      raters: 8,
      teams: 8,
      established: true,
    })
    expect(statOf(ok.stats, 'p', 'pace')!.weight).toBeCloseTo(8)
    // 7 ratings: not enough weight.
    expect(statOf(aggregateAttributes(fromTeams(7, 4)).stats, 'p', 'pace')!.established).toBe(false)
    // 10 ratings from 2 teams: not enough teams.
    const twoTeams = fromTeams(10, 4).map((r, i) => ({ ...r, raterTeam: `t${i % 2}` }))
    const s = statOf(aggregateAttributes(twoTeams).stats, 'p', 'pace')!
    expect(s.teams).toBe(2)
    expect(s.established).toBe(false)
  })

  test('teammates count less and never as an opposing team', () => {
    const mates = fromTeams(12, 4).map((r) => ({ ...r, relation: 'teammate' as const }))
    const s = statOf(aggregateAttributes(mates).stats, 'p', 'pace')!
    expect(s.weight).toBeCloseTo(12 * R.weights.teammate)
    expect(s.teams).toBe(0)
    expect(s.established).toBe(false)
  })

  test('one rater rating the same player many times counts as sqrt(n) ratings', () => {
    const same = Array.from({ length: 9 }, (_, i) =>
      rating({ matchId: `m${i}`, raterId: 'r', raterTeam: 't', scores: { pace: 4 } }),
    )
    const s = statOf(aggregateAttributes(same).stats, 'p', 'pace')!
    expect(s.weight).toBeCloseTo(3)
    expect(s.ratings).toBe(9)
    expect(s.raters).toBe(1)
    expect(s.teams).toBe(1)
  })

  test('a lone outlier rater gets less credibility than agreeing raters', () => {
    // Raters A..H rate players p1..p4; the outlier rates everyone the opposite way.
    const players = ['p1', 'p2', 'p3', 'p4']
    const honest = ['a', 'b', 'c', 'd', 'e', 'f']
    const list: RatingRecord[] = []
    for (const p of players) {
      const truth = p === 'p1' || p === 'p2' ? 5 : 2
      honest.forEach((h, i) =>
        list.push(
          rating({
            matchId: `${p}${h}`,
            raterId: h,
            raterTeam: `t${i}`,
            rateeId: p,
            scores: { pace: truth },
          }),
        ),
      )
      list.push(
        rating({
          matchId: `${p}x`,
          raterId: 'x',
          raterTeam: 'tx',
          rateeId: p,
          scores: { pace: 7 - truth },
        }),
      )
    }
    const { weights } = aggregateAttributes(list)
    const wx = weights.get(ratingKey({ matchId: 'p1x', raterId: 'x', rateeId: 'p1' }))!
    const wa = weights.get(ratingKey({ matchId: 'p1a', raterId: 'a', rateeId: 'p1' }))!
    expect(wx).toBeLessThan(wa * 0.75)
    expect(wa).toBeGreaterThan(0.9)
  })

  test('reciprocal high ratings are discounted, one-way ones are not', () => {
    const list: RatingRecord[] = []
    for (let i = 0; i < 3; i++) {
      list.push(
        rating({
          matchId: `m${i}`,
          raterId: 'x',
          rateeId: 'y',
          raterTeam: 'tx',
          scores: { pace: 5 },
        }),
      )
      list.push(
        rating({
          matchId: `m${i}`,
          raterId: 'y',
          rateeId: 'x',
          raterTeam: 'ty',
          scores: { pace: 5 },
        }),
      )
      list.push(
        rating({
          matchId: `m${i}`,
          raterId: 'z',
          rateeId: 'x',
          raterTeam: 'tz',
          scores: { pace: 5 },
        }),
      )
    }
    const { weights } = aggregateAttributes(list)
    const w = (rater: string, ratee: string) =>
      weights.get(ratingKey({ matchId: 'm0', raterId: rater, rateeId: ratee }))!
    expect(w('x', 'y')).toBeCloseTo(w('z', 'x') * reciprocalPenalty(3), 6)
    expect(w('z', 'x')).toBeGreaterThan(w('x', 'y'))
  })

  test('a rating ring is discounted as a group', () => {
    // Four players rate each other 5 every match (each pair only once, so no pair penalty).
    const ring = ['a', 'b', 'c', 'd']
    const list: RatingRecord[] = []
    for (const x of ring)
      for (const y of ring)
        if (x !== y)
          list.push(
            rating({
              matchId: 'm',
              raterId: x,
              rateeId: y,
              raterTeam: `t${x}`,
              scores: { pace: 5 },
            }),
          )
    list.push(
      rating({ matchId: 'm', raterId: 'o', rateeId: 'a', raterTeam: 'to', scores: { pace: 5 } }),
    )
    const w = (rules: RatingRules, rater: string) =>
      aggregateAttributes(list, [], rules).weights.get(
        ratingKey({ matchId: 'm', raterId: rater, rateeId: 'a' }),
      )!
    const noGroup = { ...R, groupMinPartners: 1e9 }
    expect(w(R, 'b')).toBeCloseTo(w(noGroup, 'b') * R.groupPenalty, 12)
    // The outsider rates high but gets no high ratings back: not a group.
    expect(w(R, 'o')).toBeCloseTo(w(noGroup, 'o'), 12)
  })

  test('residuals of deleted raters keep counting', () => {
    const residual: ResidualRecord = {
      rateeId: 'p',
      attribute: 'pace',
      weight: 4,
      weightedSum: 20,
      ratings: 4,
      raters: 2,
      teams: ['tA', 'tB'],
    }
    const without = statOf(aggregateAttributes(fromTeams(6, 5)).stats, 'p', 'pace')!
    const withRes = statOf(aggregateAttributes(fromTeams(6, 5), [residual]).stats, 'p', 'pace')!
    expect(withRes.weight).toBeCloseTo(without.weight + 4)
    expect(withRes.ratings).toBe(10)
    expect(withRes.raters).toBe(8)
    expect(withRes.teams).toBe(8)
    expect(withRes.established).toBe(true)
    expect(without.established).toBe(false)
    // A residual alone still makes a stat.
    const only = aggregateAttributes([], [residual])
    expect(statOf(only.stats, 'p', 'pace')!.mean).toBeCloseTo(5)
  })

  test('strengths: established, high, above the mean, at most three', () => {
    const list = [
      ...fromTeams(10, 5, 'pace'),
      ...fromTeams(10, 5, 'shooting'),
      ...fromTeams(10, 5, 'passing'),
      ...fromTeams(10, 5, 'dribbling'),
      ...fromTeams(10, 2, 'defending'),
      // Others pull the population means down.
      ...PLAYER_ATTRIBUTES.flatMap((a) => fromTeams(10, 2, a, 'q')),
    ]
    const { stats } = aggregateAttributes(list)
    const strong = stats.filter((s) => s.userId === 'p' && s.publicStrength).map((s) => s.attribute)
    expect(strong).toHaveLength(3)
    expect(strong).not.toContain('defending')
    expect(stats.filter((s) => s.userId === 'q' && s.publicStrength)).toEqual([])
  })

  test('markStrengths resets earlier flags', () => {
    const s: AttributeStat = {
      userId: 'p',
      attribute: 'pace',
      mean: 2,
      weight: 10,
      ratings: 10,
      raters: 10,
      teams: 5,
      established: true,
      publicStrength: true,
    }
    markStrengths([s], { ...aggregateAttributes([]).priors })
    expect(s.publicStrength).toBe(false)
  })
})

// --- Properties ------------------------------------------------------------------------------

const ids = ['a', 'b', 'c', 'd', 'e']
const score = fc.integer({ min: 1, max: 5 })
const ratingArb = fc.record({
  match: fc.integer({ min: 0, max: 6 }),
  rater: fc.constantFrom(...ids),
  ratee: fc.constantFrom(...ids),
  relation: fc.constantFrom('opponent' as const, 'teammate' as const),
  prior: fc.integer({ min: 0, max: 6 }),
  scores: fc.record(
    {
      pace: score,
      shooting: score,
      passing: score,
      dribbling: score,
      defending: score,
      stamina: score,
    },
    { requiredKeys: [] },
  ),
})
const ratingsArb = fc.array(ratingArb, { maxLength: 60 }).map((xs) => {
  const seen = new Set<string>()
  const out: RatingRecord[] = []
  for (const x of xs) {
    if (x.rater === x.ratee) continue
    if (Object.keys(x.scores).length === 0) continue
    const key = `${x.match}|${x.rater}|${x.ratee}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      matchId: `m${x.match}`,
      raterId: x.rater,
      raterTeam: `t${x.rater}`,
      rateeId: x.ratee,
      relation: x.relation,
      raterPriorMatches: x.prior,
      scores: x.scores,
    })
  }
  return out
})

describe('aggregateAttributes properties', () => {
  test('order independence: any permutation gives the identical result', () => {
    fc.assert(
      fc.property(ratingsArb, fc.integer(), (list, seed) => {
        const a = aggregateAttributes(list)
        const shuffled = [...list]
          .map((r, i) => ({ r, k: (i * 2654435761 + seed) >>> 0 }))
          .sort((x, y) => x.k - y.k)
          .map((x) => x.r)
        const b = aggregateAttributes(shuffled)
        expect(b.stats).toEqual(a.stats)
        expect(b.priors).toEqual(a.priors)
        expect([...b.weights.entries()].sort()).toEqual([...a.weights.entries()].sort())
      }),
    )
  })

  test('shrinkage bounds: between the prior and the scores, never outside 1..5', () => {
    fc.assert(
      fc.property(ratingsArb, (list) => {
        const { stats, priors } = aggregateAttributes(list)
        for (const s of stats) {
          const scores = list
            .filter((r) => r.rateeId === s.userId)
            .map((r) => r.scores[s.attribute])
            .filter((v): v is number => v !== undefined && v !== null)
          const lo = Math.min(priors[s.attribute], ...scores)
          const hi = Math.max(priors[s.attribute], ...scores)
          expect(s.mean).toBeGreaterThanOrEqual(lo - 1e-9)
          expect(s.mean).toBeLessThanOrEqual(hi + 1e-9)
          expect(s.mean).toBeGreaterThanOrEqual(1)
          expect(s.mean).toBeLessThanOrEqual(5)
          expect(s.weight).toBeGreaterThan(0)
          expect(s.teams).toBeLessThanOrEqual(s.raters)
          expect(s.raters).toBeLessThanOrEqual(s.ratings)
        }
      }),
    )
  })

  test('shrinkage: with little evidence the value stays near the prior', () => {
    fc.assert(
      fc.property(score, (v) => {
        const { stats, priors } = aggregateAttributes([
          ...fromTeams(1, v, 'pace', 'p'),
          ...fromTeams(20, 3, 'pace', 'q'),
        ])
        const s = statOf(stats, 'p', 'pace')!
        // One rating of weight <= 1 against prior weight 5: at most 1/6 of the way.
        expect(Math.abs(s.mean - priors.pace)).toBeLessThanOrEqual(
          Math.abs(v - priors.pace) / 6 + 1e-9,
        )
      }),
    )
  })

  test('monotonicity: raising one score never lowers that value (penalties off)', () => {
    fc.assert(
      fc.property(
        ratingsArb,
        fc.nat(),
        fc.constantFrom(...PLAYER_ATTRIBUTES),
        (list, pick, attr) => {
          const candidates = list
            .map((r, i) => ({ r, i }))
            .filter(({ r }) => {
              const v = r.scores[attr]
              return v !== undefined && v !== null && v < 5
            })
          if (candidates.length === 0) return
          const { r, i } = candidates[pick % candidates.length]!
          const raised = list.map((x, j) =>
            j === i ? { ...x, scores: { ...x.scores, [attr]: (r.scores[attr] as number) + 1 } } : x,
          )
          const before = statOf(aggregateAttributes(list, [], NO_PENALTIES).stats, r.rateeId, attr)!
          const after = statOf(
            aggregateAttributes(raised, [], NO_PENALTIES).stats,
            r.rateeId,
            attr,
          )!
          expect(after.mean).toBeGreaterThanOrEqual(before.mean - 1e-12)
          expect(after.weight).toBeCloseTo(before.weight, 12)
        },
      ),
    )
  })

  test('no leak: only established, high, above-mean attributes are strengths, at most 3', () => {
    fc.assert(
      fc.property(ratingsArb, (list) => {
        const { stats, priors } = aggregateAttributes(list)
        const perUser = new Map<string, number>()
        for (const s of stats) {
          if (!s.publicStrength) continue
          perUser.set(s.userId, (perUser.get(s.userId) ?? 0) + 1)
          expect(s.established).toBe(true)
          expect(s.weight).toBeGreaterThanOrEqual(R.establishedWeight)
          expect(s.teams).toBeGreaterThanOrEqual(R.establishedTeams)
          expect(s.mean).toBeGreaterThanOrEqual(R.strengthThreshold)
          expect(s.mean - priors[s.attribute]).toBeGreaterThanOrEqual(R.strengthMargin)
          // Never weaker than an attribute of the same player that is not shown.
          for (const o of stats)
            if (o.userId === s.userId && o.established && !o.publicStrength && o.mean > s.mean)
              expect(o.mean).toBeLessThan(R.strengthThreshold)
        }
        for (const n of perUser.values()) expect(n).toBeLessThanOrEqual(R.maxPublicStrengths)
      }),
    )
  })
})
