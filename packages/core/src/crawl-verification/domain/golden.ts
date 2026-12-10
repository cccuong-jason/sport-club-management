import type { FieldVerdictKind, ObservationField, SourceKind } from '@scm/contract'
import { valuesAgree } from '../../venue-truth/domain/agreement'
import { DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from '../../venue-truth/domain/config'
import {
  corroborateVenue,
  type CorroborationObservation,
  type FieldVerdict,
} from '../../venue-truth/domain/corroboration'
import { canonicalJson } from '../../venue-truth/domain/normalize'

/*
 * The golden set (ADR 0045, section 5): venues sampled from a real crawl, with the values
 * each venue's stored snapshots state labelled by hand. Measures how far the deterministic
 * verdicts can be trusted: is a corroborated value right, and does `conflicting` point at a
 * real error?
 */

export type GoldenValueLabel = 'correct' | 'wrong' | 'unknown'

export type GoldenObservation = Omit<CorroborationObservation, 'observedAt' | 'source'> & {
  source: SourceKind
  observedAt: string
}

export type GoldenVenue = {
  key: string
  stratum: string
  /** Is this a football venue at all (not a shop, a news item, another sport)? null: unclear. */
  isVenue: boolean | null
  closureFlagged?: boolean
  observations: GoldenObservation[]
  labels: { field: ObservationField; factKey: string; value: unknown; label: GoldenValueLabel }[]
  note?: string
}

export type GoldenCounts = {
  facts: number
  correct: number
  wrong: number
  unknown: number
  /** correct / (correct + wrong); null when nothing is labelled. */
  precision: number | null
}

export type GoldenReport = {
  venues: number
  existence: {
    labelledVenues: number
    realVenues: number
    corroborated: GoldenCounts
    /** Real venues whose existence is corroborated / real venues. */
    recall: number | null
    /** Existence verdicts against "is a football venue" (correct = it is). */
    byVerdict: Record<FieldVerdictKind, GoldenCounts>
    /** The same, by the source kind of the venue's newest statement. */
    bySource: Record<string, GoldenCounts>
  }
  /** Leading value of every non-existence fact, by verdict. */
  byVerdict: Record<FieldVerdictKind, GoldenCounts>
  byField: Record<string, Record<FieldVerdictKind, GoldenCounts>>
  /** Leading values by the source kind that states them (its newest supporting statement). */
  bySource: Record<string, GoldenCounts>
  corroboratedRecall: number | null
  conflicts: {
    flagged: number
    /** Flagged facts where some stated value is labelled wrong. */
    withError: number
    precision: number | null
    /** Facts with a wrong and a correct stated value. */
    mixed: number
    mixedFlagged: number
    recall: number | null
  }
  /** Leading values labelled wrong, for the CI log. */
  wrongLeads: { key: string; field: string; factKey: string; verdict: FieldVerdictKind }[]
}

const VERDICTS: readonly FieldVerdictKind[] = [
  'corroborated',
  'single_source',
  'conflicting',
  'stale',
]

const ratio = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 1000) / 1000)

function counts(): GoldenCounts {
  return { facts: 0, correct: 0, wrong: 0, unknown: 0, precision: null }
}

function add(c: GoldenCounts, label: GoldenValueLabel) {
  c.facts++
  c[label]++
  c.precision = ratio(c.correct, c.correct + c.wrong)
}

function byVerdict(): Record<FieldVerdictKind, GoldenCounts> {
  return Object.fromEntries(VERDICTS.map((v) => [v, counts()])) as Record<
    FieldVerdictKind,
    GoldenCounts
  >
}

/** The label of a value: exact (canonical JSON) first, then the field's agreement rule. */
export function labelOf(
  venue: GoldenVenue,
  field: ObservationField,
  factKey: string,
  value: unknown,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): GoldenValueLabel {
  const same = venue.labels.filter((l) => l.field === field && l.factKey === factKey)
  const key = canonicalJson(value)
  const exact = same.find((l) => canonicalJson(l.value) === key)
  if (exact) return exact.label
  const near = same.filter((l) => l.label !== 'unknown' && valuesAgree(field, l.value, value, cfg))
  if (near.length === 0) return 'unknown'
  // Agreeing labels that disagree with each other say nothing.
  return near.every((l) => l.label === near[0]!.label) ? near[0]!.label : 'unknown'
}

/**
 * The source kind of the newest supporting statement; for existence, or a fact with no current
 * support (stale), of the newest statement of any role.
 */
function leadSource(v: FieldVerdict): string | null {
  const newest = (es: FieldVerdict['evidence']) =>
    es.reduce<FieldVerdict['evidence'][number] | null>(
      (best, e) => (!best || e.observedAt > best.observedAt ? e : best),
      null,
    )
  const support =
    v.field === 'existence' ? null : newest(v.evidence.filter((e) => e.role === 'support'))
  return (support ?? newest(v.evidence))?.source ?? null
}

export function goldenReport(
  venues: readonly GoldenVenue[],
  now: Date,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): GoldenReport {
  const report: GoldenReport = {
    venues: venues.length,
    existence: {
      labelledVenues: 0,
      realVenues: 0,
      corroborated: counts(),
      recall: null,
      byVerdict: byVerdict(),
      bySource: {},
    },
    byVerdict: byVerdict(),
    byField: {},
    bySource: {},
    corroboratedRecall: null,
    conflicts: {
      flagged: 0,
      withError: 0,
      precision: null,
      mixed: 0,
      mixedFlagged: 0,
      recall: null,
    },
    wrongLeads: [],
  }
  let correctLeads = 0
  let correctCorroborated = 0
  let realCorroborated = 0
  for (const venue of venues) {
    const obs: CorroborationObservation[] = venue.observations.map((o) => ({
      ...o,
      observedAt: new Date(o.observedAt),
    }))
    const verdicts = corroborateVenue(obs, now, { closureFlagged: venue.closureFlagged }, cfg)
    for (const v of verdicts) {
      if (v.field === 'existence') {
        if (venue.isVenue === null) continue
        report.existence.labelledVenues++
        if (venue.isVenue) report.existence.realVenues++
        const real: GoldenValueLabel = venue.isVenue ? 'correct' : 'wrong'
        add(report.existence.byVerdict[v.verdict], real)
        const src = leadSource(v)
        if (src) add((report.existence.bySource[src] ??= counts()), real)
        if (v.verdict === 'corroborated') {
          add(report.existence.corroborated, venue.isVenue ? 'correct' : 'wrong')
          if (venue.isVenue) realCorroborated++
        }
        continue
      }
      const field = v.field as ObservationField
      const label = labelOf(venue, field, v.factKey, v.value, cfg)
      add(report.byVerdict[v.verdict], label)
      report.byField[v.field] ??= byVerdict()
      add(report.byField[v.field]![v.verdict], label)
      const src = leadSource(v)
      if (src) add((report.bySource[src] ??= counts()), label)
      if (label === 'correct') {
        correctLeads++
        if (v.verdict === 'corroborated') correctCorroborated++
      }
      if (label === 'wrong') {
        report.wrongLeads.push({
          key: venue.key,
          field: v.field,
          factKey: v.factKey,
          verdict: v.verdict,
        })
      }
      const stated = obs
        .filter((o) => o.field === field && o.factKey === v.factKey && !o.assessment)
        .map((o) => labelOf(venue, field, v.factKey, o.value, cfg))
      const hasWrong = stated.includes('wrong')
      const mixed = hasWrong && stated.includes('correct')
      if (v.verdict === 'conflicting') {
        report.conflicts.flagged++
        if (hasWrong) report.conflicts.withError++
      }
      if (mixed) {
        report.conflicts.mixed++
        if (v.verdict === 'conflicting') report.conflicts.mixedFlagged++
      }
    }
  }
  report.existence.recall = ratio(realCorroborated, report.existence.realVenues)
  report.corroboratedRecall = ratio(correctCorroborated, correctLeads)
  report.conflicts.precision = ratio(report.conflicts.withError, report.conflicts.flagged)
  report.conflicts.recall = ratio(report.conflicts.mixedFlagged, report.conflicts.mixed)
  report.wrongLeads.sort(
    (a, b) =>
      a.key.localeCompare(b.key) ||
      a.field.localeCompare(b.field) ||
      a.factKey.localeCompare(b.factKey),
  )
  return report
}
