import { locationValue, type VenueMatchBand } from '@scm/contract'
import { DEFAULT_MATCHER_CONFIG, type MatcherConfig } from './config'
import { prepareEntity, type MatchEntity } from './entity'
import { pairFeatures } from './features'
import { scorePair } from './score'

/*
 * Measuring the matcher against labelled pairs (ADR 0037): the evaluation fixture in CI, and
 * operator decisions exported as labels. Pure.
 */

export type LabelledPair = {
  id: string
  category: string
  label: 'same' | 'different'
  a: MatchEntity
  b: MatchEntity
}

export type ScoredLabelledPair = {
  id: string
  category: string
  label: 'same' | 'different'
  score: number
  band: VenueMatchBand
}

export type ThresholdRow = {
  threshold: number
  /** Pairs at or above the threshold that are the same venue / all pairs at or above it. */
  precision: number
  /** Same-venue pairs at or above the threshold / all same-venue pairs. */
  recall: number
  predicted: number
}

export type BandReport = {
  pairs: number
  same: number
  different: number
  autoMerge: { count: number; precision: number; recall: number; falseMerges: string[] }
  /** auto_merge or review: what a human or the matcher will look at. */
  reviewOrBetter: { count: number; recall: number }
  distinct: { count: number; precision: number; missedSame: string[] }
  byCategory: Record<string, Record<VenueMatchBand, number>>
}

const ratio = (num: number, den: number) =>
  den === 0 ? 1 : Math.round((num / den) * 10_000) / 10_000

export function scoreLabelledPairs(
  pairs: readonly LabelledPair[],
  cfg: MatcherConfig = DEFAULT_MATCHER_CONFIG,
): ScoredLabelledPair[] {
  return pairs.map((p) => {
    const s = scorePair(pairFeatures(prepareEntity(p.a), prepareEntity(p.b)), cfg)
    return { id: p.id, category: p.category, label: p.label, score: s.score, band: s.band }
  })
}

/** Precision and recall of "score >= t" for each threshold (vetoes ignored). */
export function thresholdTable(
  scored: readonly ScoredLabelledPair[],
  thresholds: readonly number[],
): ThresholdRow[] {
  const same = scored.filter((s) => s.label === 'same').length
  return thresholds.map((t) => {
    const hit = scored.filter((s) => s.score >= t)
    const tp = hit.filter((s) => s.label === 'same').length
    return {
      threshold: t,
      precision: ratio(tp, hit.length),
      recall: ratio(tp, same),
      predicted: hit.length,
    }
  })
}

/** What the bands (with vetoes) do to the labelled pairs. */
export function bandReport(scored: readonly ScoredLabelledPair[]): BandReport {
  const same = scored.filter((s) => s.label === 'same')
  const auto = scored.filter((s) => s.band === 'auto_merge')
  const reviewOrBetter = scored.filter((s) => s.band !== 'distinct')
  const distinct = scored.filter((s) => s.band === 'distinct')
  const byCategory: BandReport['byCategory'] = {}
  for (const s of scored) {
    const row = (byCategory[s.category] ??= { auto_merge: 0, review: 0, distinct: 0 })
    row[s.band]++
  }
  return {
    pairs: scored.length,
    same: same.length,
    different: scored.length - same.length,
    autoMerge: {
      count: auto.length,
      precision: ratio(auto.filter((s) => s.label === 'same').length, auto.length),
      recall: ratio(auto.filter((s) => s.label === 'same').length, same.length),
      falseMerges: auto.filter((s) => s.label === 'different').map((s) => s.id),
    },
    reviewOrBetter: {
      count: reviewOrBetter.length,
      recall: ratio(reviewOrBetter.filter((s) => s.label === 'same').length, same.length),
    },
    distinct: {
      count: distinct.length,
      precision: ratio(distinct.filter((s) => s.label === 'different').length, distinct.length),
      missedSame: distinct.filter((s) => s.label === 'same').map((s) => s.id),
    },
    byCategory,
  }
}

export type OperatorLabel = {
  id: string
  venueAId: string
  venueBId: string
  label: string
  source: string
  entityA: unknown
  entityB: unknown
}

const asStrings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

/** A label snapshot back to a matcher entity; null when it is not one (e.g. a deleted venue). */
export function snapshotEntity(v: unknown): MatchEntity | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.id !== 'string') return null
  const names = asStrings(o.names)
  if (names.length === 0) return null
  const loc = locationValue.safeParse(o.location)
  const location = loc.success ? loc.data : null
  return {
    id: o.id,
    names,
    phones: asStrings(o.phones),
    location,
    pitchTypes: asStrings(o.pitchTypes),
    addresses: asStrings(o.addresses),
    websites: asStrings(o.websites),
    sourceFamilies: asStrings(o.sourceFamilies),
  }
}

/**
 * Operator decisions as evaluation pairs (the feedback loop of ADR 0037): one pair per venue
 * pair, the latest label winning (a split overrides the merge before it), the label source as
 * category. Labels whose snapshots are unusable are left out.
 */
export function labelsToEvalPairs(labels: readonly OperatorLabel[]): LabelledPair[] {
  const latest = new Map<string, OperatorLabel>()
  for (const l of labels) latest.set(`${l.venueAId}|${l.venueBId}`, l)
  const out: LabelledPair[] = []
  for (const l of latest.values()) {
    const a = snapshotEntity(l.entityA)
    const b = snapshotEntity(l.entityB)
    if (!a || !b || (l.label !== 'same' && l.label !== 'different')) continue
    out.push({ id: `label-${l.id}`, category: l.source, label: l.label, a, b })
  }
  return out
}
