import { DAY_MS } from './rules'

/*
 * Team reputation, maintained incrementally when a match ends so that no
 * club ever needs to read another club's match history (ADR 0023):
 * - reliability: recency-weighted no-show and late-cancel rates;
 * - fair play: Bayesian average of opponents' 1..5 ratings;
 * - level: Glicko-2 rating from played results.
 */

export const REPUTATION = {
  /** An observation loses half its weight after this many days. */
  reliabilityHalfLifeDays: 120,
  /** Below this many matches the reliability numbers are flagged. */
  reliabilityMinMatches: 5,
  /** Fair-play prior: new teams start at this score, worth this many ratings. */
  fairPlayPriorMean: 4,
  fairPlayPriorWeight: 5,
  fairPlayMinRatings: 3,
  /** Glicko-2 system constant and defaults (Glickman 2012). */
  glickoTau: 0.5,
  glickoInitialRating: 1500,
  glickoInitialDeviation: 350,
  glickoInitialVolatility: 0.06,
  /** Inactivity is one rating period per this many days (deviation grows back). */
  glickoPeriodDays: 30,
  /** Above this deviation, or below the match count, the level is provisional. */
  levelProvisionalDeviation: 110,
  levelMinMatches: 5,
} as const

// ---------------------------------------------------------------------------
// Reliability

export type ReliabilityKind = 'showed' | 'no_show' | 'late_cancel'

export type ReliabilityState = {
  /** Decayed weights, valid as of decayedAt. */
  weightTotal: number
  weightNoShow: number
  weightLateCancel: number
  decayedAt: Date | null
  /** Raw counts, for minimum-sample flags. */
  matches: number
  noShows: number
  lateCancels: number
}

export const EMPTY_RELIABILITY: ReliabilityState = {
  weightTotal: 0,
  weightNoShow: 0,
  weightLateCancel: 0,
  decayedAt: null,
  matches: 0,
  noShows: 0,
  lateCancels: 0,
}

function decay(fromMs: number, toMs: number): number {
  return Math.pow(0.5, (toMs - fromMs) / (REPUTATION.reliabilityHalfLifeDays * DAY_MS))
}

/**
 * Adds one observation with exponential recency weighting. Weights are kept
 * relative to the newest observation; an older one arriving late enters with
 * its already-decayed weight, so the order of arrival does not matter.
 */
export function addReliability(
  s: ReliabilityState,
  kind: ReliabilityKind,
  at: Date,
): ReliabilityState {
  const t = at.getTime()
  const last = s.decayedAt?.getTime() ?? t
  const anchor = Math.max(last, t)
  const keep = decay(last, anchor)
  const w = decay(t, anchor)
  return {
    weightTotal: s.weightTotal * keep + w,
    weightNoShow: s.weightNoShow * keep + (kind === 'no_show' ? w : 0),
    weightLateCancel: s.weightLateCancel * keep + (kind === 'late_cancel' ? w : 0),
    decayedAt: new Date(anchor),
    matches: s.matches + 1,
    noShows: s.noShows + (kind === 'no_show' ? 1 : 0),
    lateCancels: s.lateCancels + (kind === 'late_cancel' ? 1 : 0),
  }
}

/**
 * Takes one earlier observation back out (a no-fault waiver, ADR 0026). Decay
 * is linear in the weights, so subtracting the observation's weight as of
 * decayedAt is exact; tiny float residues are clamped at zero.
 */
export function removeReliability(
  s: ReliabilityState,
  kind: ReliabilityKind,
  at: Date,
): ReliabilityState {
  if (s.matches === 0 || s.decayedAt === null) return s
  if (kind === 'no_show' && s.noShows === 0) return s
  if (kind === 'late_cancel' && s.lateCancels === 0) return s
  const anchor = s.decayedAt.getTime()
  const w = decay(Math.min(at.getTime(), anchor), anchor)
  const clamp = (x: number) => (x < 1e-12 ? 0 : x)
  return {
    weightTotal: clamp(s.weightTotal - w),
    weightNoShow: clamp(s.weightNoShow - (kind === 'no_show' ? w : 0)),
    weightLateCancel: clamp(s.weightLateCancel - (kind === 'late_cancel' ? w : 0)),
    decayedAt: s.decayedAt,
    matches: s.matches - 1,
    noShows: s.noShows - (kind === 'no_show' ? 1 : 0),
    lateCancels: s.lateCancels - (kind === 'late_cancel' ? 1 : 0),
  }
}

export function reliabilityRates(s: ReliabilityState) {
  if (s.weightTotal <= 0) return { noShowRate: null, lateCancelRate: null }
  return {
    noShowRate: s.weightNoShow / s.weightTotal,
    lateCancelRate: s.weightLateCancel / s.weightTotal,
  }
}

// ---------------------------------------------------------------------------
// Fair play

/** Bayesian average: the prior counts as fairPlayPriorWeight ratings of fairPlayPriorMean. */
export function fairPlayScore(sum: number, count: number): number {
  const { fairPlayPriorMean: m, fairPlayPriorWeight: c } = REPUTATION
  return (m * c + sum) / (c + count)
}

// ---------------------------------------------------------------------------
// Level: Glicko-2 (http://www.glicko.net/glicko/glicko2.pdf)

export type Glicko = { rating: number; deviation: number; volatility: number }
export type GlickoGame = { opponent: Glicko; score: 0 | 0.5 | 1 }

const SCALE = 173.7178
const toMu = (r: number) => (r - 1500) / SCALE
const toPhi = (rd: number) => rd / SCALE
const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI))
const expected = (mu: number, muJ: number, phiJ: number) =>
  1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)))

export const INITIAL_GLICKO: Glicko = {
  rating: REPUTATION.glickoInitialRating,
  deviation: REPUTATION.glickoInitialDeviation,
  volatility: REPUTATION.glickoInitialVolatility,
}

/** Grows the deviation for idle rating periods (uncertainty returns with inactivity). */
export function inflateDeviation(p: Glicko, periods: number): Glicko {
  if (periods <= 0) return p
  const phi = toPhi(p.deviation)
  const grown = Math.sqrt(phi * phi + periods * p.volatility * p.volatility) * SCALE
  return { ...p, deviation: Math.min(grown, REPUTATION.glickoInitialDeviation) }
}

/** One Glicko-2 rating period for a player with the given games. */
export function glicko2(
  p: Glicko,
  games: ReadonlyArray<GlickoGame>,
  tau: number = REPUTATION.glickoTau,
): Glicko {
  const mu = toMu(p.rating)
  const phi = toPhi(p.deviation)
  if (games.length === 0) return inflateDeviation(p, 1)

  let vInv = 0
  let sum = 0
  for (const { opponent, score } of games) {
    const muJ = toMu(opponent.rating)
    const phiJ = toPhi(opponent.deviation)
    const e = expected(mu, muJ, phiJ)
    vInv += g(phiJ) ** 2 * e * (1 - e)
    sum += g(phiJ) * (score - e)
  }
  const v = 1 / vInv
  const delta = v * sum

  // New volatility by the Illinois algorithm (step 5 of the paper).
  const a = Math.log(p.volatility ** 2)
  const f = (x: number) => {
    const ex = Math.exp(x)
    return (
      (ex * (delta ** 2 - phi ** 2 - v - ex)) / (2 * (phi ** 2 + v + ex) ** 2) - (x - a) / tau ** 2
    )
  }
  let A = a
  let B: number
  if (delta ** 2 > phi ** 2 + v) {
    B = Math.log(delta ** 2 - phi ** 2 - v)
  } else {
    let k = 1
    while (f(a - k * tau) < 0) k++
    B = a - k * tau
  }
  let fA = f(A)
  let fB = f(B)
  for (let i = 0; Math.abs(B - A) > 1e-6 && i < 100; i++) {
    const C = A + ((A - B) * fA) / (fB - fA)
    const fC = f(C)
    if (fC * fB <= 0) {
      A = B
      fA = fB
    } else {
      fA = fA / 2
    }
    B = C
    fB = fC
  }
  const sigma = Math.exp(A / 2)

  const phiStar = Math.sqrt(phi ** 2 + sigma ** 2)
  const phiNew = 1 / Math.sqrt(1 / phiStar ** 2 + 1 / v)
  const muNew = mu + phiNew ** 2 * sum
  return { rating: muNew * SCALE + 1500, deviation: phiNew * SCALE, volatility: sigma }
}

/** Idle rating periods between the last rated match and now. */
export function idlePeriods(lastRatedAt: Date | null, now: Date): number {
  if (!lastRatedAt) return 0
  return Math.max(
    0,
    Math.floor((now.getTime() - lastRatedAt.getTime()) / (REPUTATION.glickoPeriodDays * DAY_MS)),
  )
}

/**
 * Rates one played match for both teams at once (each from the other's
 * pre-match rating), after growing each deviation for its idle periods.
 */
export function rateMatch(
  host: Glicko & { lastRatedAt: Date | null },
  guest: Glicko & { lastRatedAt: Date | null },
  hostScore: number,
  guestScore: number,
  at: Date,
): { host: Glicko; guest: Glicko } {
  const h = inflateDeviation(host, idlePeriods(host.lastRatedAt, at))
  const gst = inflateDeviation(guest, idlePeriods(guest.lastRatedAt, at))
  const s: 0 | 0.5 | 1 = hostScore > guestScore ? 1 : hostScore < guestScore ? 0 : 0.5
  return {
    host: glicko2(strip(h), [{ opponent: strip(gst), score: s }]),
    guest: glicko2(strip(gst), [{ opponent: strip(h), score: (1 - s) as 0 | 0.5 | 1 }]),
  }
}

const strip = (p: Glicko): Glicko => ({
  rating: p.rating,
  deviation: p.deviation,
  volatility: p.volatility,
})

/** Maps a rating to the 1..5 level band used on match posts. */
export function levelBand(rating: number): 1 | 2 | 3 | 4 | 5 {
  if (rating < 1350) return 1
  if (rating < 1450) return 2
  if (rating < 1550) return 3
  if (rating < 1650) return 4
  return 5
}

export function isProvisionalLevel(deviation: number, ratedMatches: number): boolean {
  return (
    deviation > REPUTATION.levelProvisionalDeviation || ratedMatches < REPUTATION.levelMinMatches
  )
}
