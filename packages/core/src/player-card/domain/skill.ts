import { DAY_MS, PLAYER_CARD_RULES, type SkillRules } from './rules'

/*
 * Layer 2, level from results (ADR 0039 section 3): Weng-Lin Bradley-Terry full-pairing
 * update for two teams (Weng and Lin, JMLR 12, 2011, algorithm 1), with team strength scaled
 * to the format size so that listing substitutes does not make a team stronger.
 *
 * Team T of n players in a format of N a side: X_T = a * sum(X_j) with a = N / n, so
 *   mu_T = a * sum(mu_j),  s2_T = a^2 * sum(s2_j).
 * The update of player j is the Bayesian update of X_j given the observation on X_T:
 *   mu_j  += a * s2_j / c * (s - p)
 *   s2_j  *= max(1 - a^2 * s2_j / s2_T * delta_T, kappa)
 * which is exactly Weng-Lin when n = N (a = 1).
 */

export type Skill = { mu: number; sigma: number }

/** 1: the first team won, 0.5: draw, 0: the first team lost. Scores never matter. */
export type TeamScore = 0 | 0.5 | 1

export function newSkill(rules: SkillRules = PLAYER_CARD_RULES.skill): Skill {
  return { mu: rules.mu, sigma: rules.sigma }
}

type Prepared = { a: number; mu: number; s2: number; players: { mu: number; s2: number }[] }

function prepare(team: readonly Skill[], formatSize: number, rules: SkillRules): Prepared {
  if (team.length === 0) throw new RangeError('A team needs at least one player')
  if (!(formatSize >= 1)) throw new RangeError('Format size must be at least 1')
  // Dynamics first: skills drift a little between matches (tau).
  const players = team.map((p) => ({ mu: p.mu, s2: p.sigma * p.sigma + rules.tau * rules.tau }))
  const a = formatSize / team.length
  return {
    a,
    mu: a * players.reduce((s, p) => s + p.mu, 0),
    s2: a * a * players.reduce((s, p) => s + p.s2, 0),
    players,
  }
}

/** Probability that the first team beats the second (Bradley-Terry, before the match). */
export function winProbability(
  first: readonly Skill[],
  second: readonly Skill[],
  formatSize: number,
  rules: SkillRules = PLAYER_CARD_RULES.skill,
): number {
  const A = prepare(first, formatSize, rules)
  const B = prepare(second, formatSize, rules)
  const c = Math.sqrt(A.s2 + B.s2 + 2 * rules.beta * rules.beta)
  return 1 / (1 + Math.exp((B.mu - A.mu) / c))
}

/** New skills of both teams after one match, players in the order given. */
export function rateTeams(
  first: readonly Skill[],
  second: readonly Skill[],
  score: TeamScore,
  formatSize: number,
  rules: SkillRules = PLAYER_CARD_RULES.skill,
): { first: Skill[]; second: Skill[] } {
  const A = prepare(first, formatSize, rules)
  const B = prepare(second, formatSize, rules)
  const c = Math.sqrt(A.s2 + B.s2 + 2 * rules.beta * rules.beta)
  const pA = 1 / (1 + Math.exp((B.mu - A.mu) / c))
  const pB = 1 - pA
  const update = (T: Prepared, s: number, p: number) => {
    const gamma = Math.sqrt(T.s2) / c
    const delta = ((gamma * T.s2) / (c * c)) * pA * pB
    return T.players.map((pl) => {
      const mu = pl.mu + ((T.a * pl.s2) / c) * (s - p)
      const shrink = Math.max(1 - ((T.a * T.a * pl.s2) / T.s2) * delta, rules.kappa)
      return { mu, sigma: Math.sqrt(pl.s2 * shrink) }
    })
  }
  return { first: update(A, score, pA), second: update(B, 1 - score, pB) }
}

/** Level band 1..5 from mu (the 1..5 levels of match posts). */
export function levelBand(mu: number, rules: SkillRules = PLAYER_CARD_RULES.skill): number {
  return 1 + rules.bandEdges.filter((edge) => mu >= edge).length
}

export function isProvisional(sigma: number, rules: SkillRules = PLAYER_CARD_RULES.skill) {
  return sigma > rules.maxSigmaForBand
}

export type PercentileInput = {
  userId: string
  province: string | null
  mu: number
  sigma: number
  lastRatedAt: Date | null
}

export type PercentileResult = {
  /** Share of the other active, established players of the province below this one. */
  percentile: number | null
  population: number
  bandPublic: boolean
}

function isActive(p: PercentileInput, now: Date, rules: SkillRules) {
  return (
    p.lastRatedAt !== null && now.getTime() - p.lastRatedAt.getTime() <= rules.activeDays * DAY_MS
  )
}

/**
 * Province percentiles for every player (ADR 0039 section 3). Only active, established
 * players form a province's population and get a percentile; the band is public at or above
 * `publicPercentile` when the population is at least `minProvincePopulation`.
 */
export function provincePercentiles(
  players: readonly PercentileInput[],
  now: Date,
  rules: SkillRules = PLAYER_CARD_RULES.skill,
): Map<string, PercentileResult> {
  const pools = new Map<string, number[]>()
  const eligible = (p: PercentileInput) =>
    p.province !== null && isActive(p, now, rules) && !isProvisional(p.sigma, rules)
  for (const p of players) {
    if (!eligible(p)) continue
    const pool = pools.get(p.province!) ?? []
    pool.push(p.mu)
    pools.set(p.province!, pool)
  }
  for (const pool of pools.values()) pool.sort((x, y) => x - y)
  const out = new Map<string, PercentileResult>()
  for (const p of players) {
    const pool = eligible(p) ? pools.get(p.province!)! : null
    if (!pool || pool.length < rules.minProvincePopulation) {
      out.set(p.userId, { percentile: null, population: pool?.length ?? 0, bandPublic: false })
      continue
    }
    const below = bound(pool, p.mu, false)
    const ties = bound(pool, p.mu, true) - below - 1 // others with the same mu
    const percentile = (below + 0.5 * ties) / (pool.length - 1)
    out.set(p.userId, {
      percentile,
      population: pool.length,
      bandPublic: percentile >= rules.publicPercentile,
    })
  }
  return out
}

/** Index of the first element >= x (or > x when `strict`) in a sorted array. */
function bound(sorted: readonly number[], x: number, strict: boolean): number {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (sorted[mid]! < x || (strict && sorted[mid] === x)) lo = mid + 1
    else hi = mid
  }
  return lo
}
