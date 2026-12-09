import { PLAYER_ATTRIBUTES, type PlayerAttribute } from '@scm/contract'
import { PLAYER_CARD_RULES, type AttributeScores, type RatingRules } from './rules'

/*
 * Layer 3, peer skill ratings (ADR 0039 section 4): one pure function from the whole set of
 * ratings (plus the anonymous residuals of deleted raters) to a value per player and
 * attribute. Steps: base weight (relation, new rater), rater credibility from agreement with
 * consensus (leave-ratee-out, so a score never changes its own weight), reciprocal inflation
 * (pairs and groups that rate each other high), repeated ratings combined, Bayesian shrinkage
 * to the population mean, visibility and strengths.
 *
 * Every sum runs over a canonical order, so the result does not depend on input order.
 */

export type RatingRecord = {
  matchId: string
  raterId: string
  /** The rater's club when they rated ("team"). */
  raterTeam: string
  rateeId: string
  relation: 'opponent' | 'teammate'
  raterPriorMatches: number
  scores: AttributeScores
}

/** What is left of deleted raters' ratings of one player: anonymous sums. */
export type ResidualRecord = {
  rateeId: string
  attribute: PlayerAttribute
  weight: number
  weightedSum: number
  ratings: number
  raters: number
  /** Opposing rater clubs. */
  teams: readonly string[]
}

export type AttributeStat = {
  userId: string
  attribute: PlayerAttribute
  /** Shrunk mean, 1..5. */
  mean: number
  weight: number
  ratings: number
  raters: number
  /** Distinct opposing teams that rated it. */
  teams: number
  established: boolean
  publicStrength: boolean
}

export type Aggregation = {
  stats: AttributeStat[]
  /** Population mean per attribute (the shrinkage prior). */
  priors: Record<PlayerAttribute, number>
  /** Effective weight of each rating per attribute, by `matchId|raterId|rateeId` (diagnostics, erasure). */
  weights: Map<string, number>
}

export const ratingKey = (r: Pick<RatingRecord, 'matchId' | 'raterId' | 'rateeId'>) =>
  `${r.matchId}|${r.raterId}|${r.rateeId}`

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function scoresOf(r: RatingRecord): [PlayerAttribute, number][] {
  const out: [PlayerAttribute, number][] = []
  for (const a of PLAYER_ATTRIBUTES) {
    const s = r.scores[a]
    if (s !== undefined && s !== null) out.push([a, s])
  }
  return out
}

function meanScore(r: RatingRecord): number {
  const s = scoresOf(r)
  return s.reduce((t, [, v]) => t + v, 0) / s.length
}

/** Relation weight times the new-rater factor. */
export function baseWeight(r: RatingRecord, rules: RatingRules = PLAYER_CARD_RULES.ratings) {
  const rel = rules.weights[r.relation]
  return r.raterPriorMatches < rules.newRaterMatches ? rel * rules.newRaterFactor : rel
}

/** Mean absolute deviation, shrunk to the prior and mapped to a weight in [min, 1]. */
export function credibilityFrom(
  deviationSum: number,
  count: number,
  rules: RatingRules = PLAYER_CARD_RULES.ratings,
): number {
  const meanDev =
    (rules.credibilityPriorDeviation * rules.credibilityPriorWeight + deviationSum) /
    (rules.credibilityPriorWeight + count)
  const c = 1 - Math.max(0, meanDev - rules.credibilityTolerance) / rules.credibilityScale
  return Math.min(1, Math.max(rules.credibilityMin, c))
}

/** Penalty of a pair with `mutual` matches of high ratings both ways. */
export function reciprocalPenalty(
  mutual: number,
  rules: RatingRules = PLAYER_CARD_RULES.ratings,
): number {
  if (mutual < rules.reciprocalMinMatches) return 1
  const extra = mutual - rules.reciprocalMinMatches + 1
  return Math.max(rules.reciprocalFloor, rules.reciprocalPenalty ** extra)
}

/** Shrinks a weighted sum towards the prior: (k * prior + sum) / (k + weight). */
export function shrink(prior: number, weightedSum: number, weight: number, k: number): number {
  return (k * prior + weightedSum) / (k + weight)
}

export function aggregateAttributes(
  input: readonly RatingRecord[],
  residuals: readonly ResidualRecord[] = [],
  rules: RatingRules = PLAYER_CARD_RULES.ratings,
): Aggregation {
  const ratings = [...input].sort(
    (a, b) => cmp(a.raterId, b.raterId) || cmp(a.rateeId, b.rateeId) || cmp(a.matchId, b.matchId),
  )
  const res = [...residuals].sort(
    (a, b) => cmp(a.rateeId, b.rateeId) || cmp(a.attribute, b.attribute),
  )
  const k = rules.priorWeight
  const base = ratings.map((r) => baseWeight(r, rules))

  // 1. Population prior per attribute (base weights, plus residuals).
  const priors = {} as Record<PlayerAttribute, number>
  for (const a of PLAYER_ATTRIBUTES) {
    let w = 0
    let s = 0
    ratings.forEach((r, i) => {
      const v = r.scores[a]
      if (v === undefined || v === null) return
      w += base[i]!
      s += base[i]! * v
    })
    for (const x of res) {
      if (x.attribute !== a) continue
      w += x.weight
      s += x.weightedSum
    }
    priors[a] = w > 0 ? s / w : rules.defaultPrior
  }

  // 2. First-pass consensus sums per ratee and attribute.
  const cKey = (ratee: string, a: PlayerAttribute) => `${ratee}|${a}`
  const consensus = new Map<string, { w: number; s: number }>()
  ratings.forEach((r, i) => {
    for (const [a, v] of scoresOf(r)) {
      const c = consensus.get(cKey(r.rateeId, a)) ?? { w: 0, s: 0 }
      c.w += base[i]!
      c.s += base[i]! * v
      consensus.set(cKey(r.rateeId, a), c)
    }
  })

  // 3. Deviation of every score from the leave-one-out consensus, summed per rater and per
  //    (rater, ratee): the credibility for ratee X leaves out the rater's ratings of X. The
  //    consensus shrinks to the fixed default prior, not the population mean: the population
  //    mean contains every score, so it would let one score move other raters' weights and
  //    break monotonicity (a higher score must never lower the ratee's value).
  const devTotal = new Map<string, { d: number; n: number }>()
  const devPair = new Map<string, { d: number; n: number }>()
  ratings.forEach((r, i) => {
    for (const [a, v] of scoresOf(r)) {
      const c = consensus.get(cKey(r.rateeId, a))!
      const loo = shrink(rules.defaultPrior, c.s - base[i]! * v, c.w - base[i]!, k)
      const d = Math.abs(v - loo)
      const t = devTotal.get(r.raterId) ?? { d: 0, n: 0 }
      t.d += d
      t.n += 1
      devTotal.set(r.raterId, t)
      const pk = `${r.raterId}|${r.rateeId}`
      const p = devPair.get(pk) ?? { d: 0, n: 0 }
      p.d += d
      p.n += 1
      devPair.set(pk, p)
    }
  })
  const credibility = (rater: string, ratee: string) => {
    const t = devTotal.get(rater)!
    const p = devPair.get(`${rater}|${ratee}`) ?? { d: 0, n: 0 }
    return credibilityFrom(t.d - p.d, t.n - p.n, rules)
  }

  // 4. Reciprocity: matches with a high rating, per directed pair.
  const high = new Map<string, Set<string>>()
  for (const r of ratings) {
    if (meanScore(r) < rules.highScore) continue
    const key = `${r.raterId}|${r.rateeId}`
    const set = high.get(key) ?? new Set<string>()
    set.add(r.matchId)
    high.set(key, set)
  }
  const pairPenalty = (x: string, y: string) => {
    const xy = high.get(`${x}|${y}`)?.size ?? 0
    const yx = high.get(`${y}|${x}`)?.size ?? 0
    return reciprocalPenalty(Math.min(xy, yx), rules)
  }
  // Groups: a rater whose high ratings mostly go to people who rate them high back.
  const partners = new Map<string, { all: number; mutual: number }>()
  for (const key of [...high.keys()].sort()) {
    const [x, y] = key.split('|') as [string, string]
    const p = partners.get(x) ?? { all: 0, mutual: 0 }
    p.all += 1
    if (high.has(`${y}|${x}`)) p.mutual += 1
    partners.set(x, p)
  }
  const groupPenalty = (rater: string) => {
    const p = partners.get(rater)
    if (!p || p.mutual < rules.groupMinPartners || p.mutual / p.all <= rules.groupShare) return 1
    return rules.groupPenalty
  }

  // 5. Effective weights, combined per (rater, ratee, attribute).
  const weights = new Map<string, number>()
  type Combo = { w: number; s: number; n: number; team: string; relation: RatingRecord['relation'] }
  const combos = new Map<string, Combo>()
  ratings.forEach((r, i) => {
    const w =
      base[i]! *
      credibility(r.raterId, r.rateeId) *
      pairPenalty(r.raterId, r.rateeId) *
      groupPenalty(r.raterId)
    weights.set(ratingKey(r), w)
    for (const [a, v] of scoresOf(r)) {
      const key = `${r.rateeId}|${a}|${r.raterId}`
      const c = combos.get(key) ?? { w: 0, s: 0, n: 0, team: r.raterTeam, relation: r.relation }
      c.w += w
      c.s += w * v
      c.n += 1
      // An opponent rating marks the team as opposing even if the pair were once teammates.
      if (r.relation === 'opponent') {
        c.relation = 'opponent'
        c.team = r.raterTeam
      }
      combos.set(key, c)
    }
  })

  // 6. Per ratee and attribute: shrunk mean, evidence, visibility.
  type Acc = {
    w: number
    s: number
    ratings: number
    raters: number
    teams: Set<string>
  }
  const acc = new Map<string, Acc>()
  const get = (ratee: string, a: PlayerAttribute) => {
    const key = cKey(ratee, a)
    let x = acc.get(key)
    if (!x) {
      x = { w: 0, s: 0, ratings: 0, raters: 0, teams: new Set() }
      acc.set(key, x)
    }
    return x
  }
  for (const key of [...combos.keys()].sort()) {
    const c = combos.get(key)!
    const [ratee, a] = key.split('|') as [string, PlayerAttribute]
    const x = get(ratee, a)
    const w = c.w / Math.sqrt(c.n) // mean weight * sqrt(n)
    x.w += w
    x.s += c.w > 0 ? (w * c.s) / c.w : 0
    x.ratings += c.n
    x.raters += 1
    if (c.relation === 'opponent') x.teams.add(c.team)
  }
  for (const r of res) {
    const x = get(r.rateeId, r.attribute)
    x.w += r.weight
    x.s += r.weightedSum
    x.ratings += r.ratings
    x.raters += r.raters
    for (const t of r.teams) x.teams.add(t)
  }

  const stats: AttributeStat[] = []
  for (const key of [...acc.keys()].sort()) {
    const x = acc.get(key)!
    const [userId, attribute] = key.split('|') as [string, PlayerAttribute]
    const mean = Math.min(5, Math.max(1, shrink(priors[attribute], x.s, x.w, k)))
    stats.push({
      userId,
      attribute,
      mean,
      weight: x.w,
      ratings: x.ratings,
      raters: x.raters,
      teams: Math.min(x.teams.size, x.ratings),
      established: x.w >= rules.establishedWeight && x.teams.size >= rules.establishedTeams,
      publicStrength: false,
    })
  }
  markStrengths(stats, priors, rules)
  return { stats, priors, weights }
}

/** Marks at most `maxPublicStrengths` clear strengths per player (strongest first). */
export function markStrengths(
  stats: AttributeStat[],
  priors: Record<PlayerAttribute, number>,
  rules: RatingRules = PLAYER_CARD_RULES.ratings,
) {
  const byUser = new Map<string, AttributeStat[]>()
  for (const s of stats) {
    s.publicStrength = false
    const list = byUser.get(s.userId) ?? []
    list.push(s)
    byUser.set(s.userId, list)
  }
  for (const list of byUser.values()) {
    list
      .filter(
        (s) =>
          s.established &&
          s.mean >= rules.strengthThreshold &&
          s.mean - priors[s.attribute] >= rules.strengthMargin,
      )
      .sort(
        (a, b) =>
          b.mean - a.mean ||
          PLAYER_ATTRIBUTES.indexOf(a.attribute) - PLAYER_ATTRIBUTES.indexOf(b.attribute),
      )
      .slice(0, rules.maxPublicStrengths)
      .forEach((s) => (s.publicStrength = true))
  }
}

/** Whether the player may see an attribute's value without revealing one rater. */
export function visibleToOwner(
  s: Pick<AttributeStat, 'raters'>,
  rules: RatingRules = PLAYER_CARD_RULES.ratings,
) {
  return s.raters >= rules.ownViewMinRaters
}
