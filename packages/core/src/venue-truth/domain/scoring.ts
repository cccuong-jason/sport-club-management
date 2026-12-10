import { DAY_MS, DEFAULT_VENUE_TRUTH_CONFIG, priorOf, type VenueTruthConfig } from './config'
import { valuesAgree } from './agreement'
import { groupIndependent } from './independence'
import type { FieldScore, ScoredObservation } from './types'

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
const round4 = (n: number) => Math.round(n * 10_000) / 10_000

/** Freshness multiplier: 1 when observed now, 0.5 after one half-life. Future dates count as now. */
export function decayFactor(observedAt: Date, now: Date, halfLifeDays: number): number {
  const ageDays = Math.max(0, now.getTime() - observedAt.getTime()) / DAY_MS
  return 0.5 ** (ageDays / halfLifeDays)
}

/** How much one observation counts today: source prior x extractor confidence x weight x decay. */
export function observationWeight(
  o: ScoredObservation,
  now: Date,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): number {
  const prior = priorOf(cfg, o.source, o.field)
  const extractor = o.extractorConfidence ?? 1
  const extra = o.weight ?? 1
  return (
    clamp01(prior * clamp01(extractor) * Math.max(0, extra)) *
    decayFactor(o.observedAt, now, cfg.halfLifeDays[o.field])
  )
}

/** Probability that at least one of several independent witnesses is right (noisy-OR). */
export function combineSupport(weights: readonly number[]): number {
  return 1 - weights.reduce((p, w) => p * (1 - clamp01(w)), 1)
}

type Witness = {
  value: unknown
  weight: number
  /** Observations of this witness that state its value (for lastVerifiedAt). */
  dates: Date[]
  /** False for a witness made only of non-witness sources (the LLM judge, ADR 0045). */
  counts: boolean
}

type Cluster = { value: unknown; witnesses: Witness[]; support: number; latest: number }

/**
 * Computes the current truth of one field (or one keyed fact such as a price slot) from
 * all its observations:
 *
 * 1. Each observation gets a weight: source prior x extractor confidence x weight x
 *    half-life decay since `observedAt`.
 * 2. Observations that are not independent (same source family or same evidence hash)
 *    collapse into one witness. A witness says what its most recent observation says, with
 *    the best weight among its observations that say the same.
 * 3. Witnesses that agree (field-specific tolerance) form a cluster; its support is the
 *    noisy-OR of its witnesses' weights.
 *    Non-witness sources (the LLM judge) add weight but are never counted as a supporting
 *    source, and a rival made only of them is never a conflict (ADR 0045).
 * 4. The strongest cluster wins. Confidence is its support, pulled down by the combined
 *    support of rival clusters. A rival with at least `conflictRatio` of the winner's
 *    support (and above `conflictFloor`) marks the fact as conflicting.
 *
 * Returns null when there are no observations.
 */
export function scoreField(
  observations: readonly ScoredObservation[],
  now: Date,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
  orgOf?: (family: string) => string | null,
): FieldScore | null {
  if (observations.length === 0) return null
  const field = observations[0]!.field
  if (observations.some((o) => o.field !== field)) {
    throw new Error('scoreField: observations of one field only')
  }
  const weights = observations.map((o) => observationWeight(o, now, cfg))
  const nonWitness = new Set<string>(cfg.nonWitnessSources)

  const witnesses: Witness[] = groupIndependent(observations, orgOf).map((idx) => {
    const latest = idx.reduce((best, i) => {
      const t = observations[i]!.observedAt.getTime()
      const tb = observations[best]!.observedAt.getTime()
      return t > tb || (t === tb && weights[i]! > weights[best]!) ? i : best
    })
    const value = observations[latest]!.value
    const same = idx.filter((i) => valuesAgree(field, observations[i]!.value, value, cfg))
    return {
      value,
      weight: Math.max(...same.map((i) => weights[i]!)),
      dates: same.map((i) => observations[i]!.observedAt),
      counts: idx.some((i) => !nonWitness.has(observations[i]!.source)),
    }
  })

  const clusters: Cluster[] = []
  for (const w of [...witnesses].sort((a, b) => b.weight - a.weight)) {
    const home = clusters.find((c) => valuesAgree(field, c.value, w.value, cfg))
    if (home) home.witnesses.push(w)
    else clusters.push({ value: w.value, witnesses: [w], support: 0, latest: 0 })
  }
  for (const c of clusters) {
    c.support = combineSupport(c.witnesses.map((w) => w.weight))
    c.latest = Math.max(...c.witnesses.flatMap((w) => w.dates.map((d) => d.getTime())))
  }
  clusters.sort((a, b) => b.support - a.support || b.latest - a.latest)

  const [winner, ...rivals] = clusters as [Cluster, ...Cluster[]]
  const rivalSupport = combineSupport(rivals.map((c) => c.support))
  const confidence = winner.support * (1 - cfg.rivalPenalty * rivalSupport)
  const conflicting = rivals.some(
    (c) =>
      c.witnesses.some((w) => w.counts) &&
      c.support >= cfg.conflictFloor &&
      c.support >= cfg.conflictRatio * winner.support,
  )

  return {
    value: winner.value,
    confidence: round4(clamp01(confidence)),
    lastVerifiedAt: new Date(winner.latest),
    supportingSources: winner.witnesses.filter((w) => w.counts).length,
    conflicting,
  }
}
