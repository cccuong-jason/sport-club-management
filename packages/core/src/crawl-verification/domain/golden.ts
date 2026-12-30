import type { FieldVerdictKind, ObservationField, SourceKind } from '@scm/contract'
import { valuesAgree } from '../../venue-truth/domain/agreement'
import { withoutFillOnlyRivals } from '../../venue-truth/domain/venue'
import { DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from '../../venue-truth/domain/config'
import {
  corroborateVenue,
  type CorroborationObservation,
  type FieldVerdict,
} from '../../venue-truth/domain/corroboration'
import { canonicalJson } from '../../venue-truth/domain/normalize'
import type { SourceContext } from '../../venue-truth/domain/venue'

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
  /** Registry id of the crawl source that produced it (ADR 0048). */
  origin?: string | null
}

export type GoldenVenue = {
  key: string
  stratum: string
  /** Is this a venue of a supported sport at all (not a shop, a news item)? null: unclear. */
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
    /** Existence verdicts against "is a sports venue" (correct = it is). */
    byVerdict: Record<FieldVerdictKind, GoldenCounts>
    /** The same, by the source kind of the venue's newest statement. */
    bySource: Record<string, GoldenCounts>
    /** The same, by the registry source (origin) of that statement; '-' without one. */
    byOrigin: Record<string, GoldenCounts>
  }
  /** Venues only sources on probation know: not published, left out of every other count. */
  unpublished: { venues: number; realVenues: number; notVenues: number }
  /** Leading value of every non-existence fact, by verdict. */
  byVerdict: Record<FieldVerdictKind, GoldenCounts>
  byField: Record<string, Record<FieldVerdictKind, GoldenCounts>>
  /** Leading values by the source kind that states them (its newest supporting statement). */
  bySource: Record<string, GoldenCounts>
  /** Leading values by the registry source (origin) of that statement; '-' without one. */
  byOrigin: Record<string, GoldenCounts>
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
 * The newest supporting statement; for existence, or a fact with no current support (stale),
 * the newest statement of any role.
 */
function leadEvidence(v: FieldVerdict): FieldVerdict['evidence'][number] | null {
  const newest = (es: FieldVerdict['evidence']) =>
    es.reduce<FieldVerdict['evidence'][number] | null>(
      (best, e) => (!best || e.observedAt > best.observedAt ? e : best),
      null,
    )
  const support =
    v.field === 'existence' ? null : newest(v.evidence.filter((e) => e.role === 'support'))
  return support ?? newest(v.evidence)
}

/**
 * The report over every venue. With `sources` (ADR 0048), observations of sources on
 * probation are dropped next to trusted ones, venues only they know are counted as
 * unpublished and left out, and organisations join sister sites.
 */
export function goldenReport(
  venues: readonly GoldenVenue[],
  now: Date,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
  sources: SourceContext = {},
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
      byOrigin: {},
    },
    unpublished: { venues: 0, realVenues: 0, notVenues: 0 },
    byVerdict: byVerdict(),
    byField: {},
    bySource: {},
    byOrigin: {},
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
  const probation = sources.probationOrigins ?? new Set<string>()
  for (const venue of venues) {
    const all = venue.observations.map((o) => ({ ...o, observedAt: new Date(o.observedAt) }))
    const trusted = all.filter((o) => !(o.origin != null && probation.has(o.origin)))
    if (!trusted.some((o) => !cfg.nonWitnessSources.includes(o.source))) {
      report.unpublished.venues++
      if (venue.isVenue === true) report.unpublished.realVenues++
      if (venue.isVenue === false) report.unpublished.notVenues++
      continue
    }
    const obs: CorroborationObservation[] = withoutFillOnlyRivals(trusted, now, cfg)
    const originOf = new Map(trusted.map((o) => [o.id, o.origin ?? '-']))
    const verdicts = corroborateVenue(
      obs,
      now,
      { closureFlagged: venue.closureFlagged, organisations: sources.organisations },
      cfg,
    )
    for (const v of verdicts) {
      const lead = leadEvidence(v)
      const src = lead?.source ?? null
      const origin = lead ? (originOf.get(lead.observationId) ?? '-') : null
      if (v.field === 'existence') {
        if (venue.isVenue === null) continue
        report.existence.labelledVenues++
        if (venue.isVenue) report.existence.realVenues++
        const real: GoldenValueLabel = venue.isVenue ? 'correct' : 'wrong'
        add(report.existence.byVerdict[v.verdict], real)
        if (src) add((report.existence.bySource[src] ??= counts()), real)
        if (origin) add((report.existence.byOrigin[origin] ??= counts()), real)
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
      if (src) add((report.bySource[src] ??= counts()), label)
      if (origin) add((report.byOrigin[origin] ??= counts()), label)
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

/**
 * Registry sources whose leading values are right less often than `floor` on the golden set,
 * among those with at least `minLabelled` labelled values (ADR 0048). They belong on probation
 * in the registry until they reach the floor. Sorted.
 */
export function originsBelowGate(
  report: GoldenReport,
  floor: number,
  minLabelled: number,
): string[] {
  return Object.entries(report.byOrigin)
    .filter(([origin, c]) => origin !== '-' && c.correct + c.wrong >= minLabelled)
    .filter(([, c]) => (c.precision ?? 0) < floor)
    .map(([origin]) => origin)
    .sort()
}

/** The judge against the golden labels, per field (`judge --golden`). */
export type GoldenJudgeScore = {
  /** Accepted `supported` answers whose value is labelled correct. */
  supportedCorrect: number
  /** Accepted `supported` answers on a value labelled wrong: the judge should have refused. */
  supportedWrong: number
  /** Accepted `contradicted` / `outdated` answers on a value labelled wrong: errors caught. */
  contradictedWrong: number
  /** Accepted `contradicted` / `outdated` answers on a value labelled correct. */
  contradictedCorrect: number
  /** Accepted `not_enough_evidence` answers. */
  abstained: number
  /** Answers the validator refused (no exact quote, low confidence...). */
  rejected: number
  /** Questions the model did not answer. */
  missing: number
  /** Accepted answers on a value the golden set does not label (or labels unknown). */
  unlabelled: number
  /** supportedCorrect / (supportedCorrect + supportedWrong); null without either. */
  precision: number | null
}

export const emptyGoldenJudgeScore = (): GoldenJudgeScore => ({
  supportedCorrect: 0,
  supportedWrong: 0,
  contradictedWrong: 0,
  contradictedCorrect: 0,
  abstained: 0,
  rejected: 0,
  missing: 0,
  unlabelled: 0,
  precision: null,
})

type ScoredAnswer = {
  field: string | null
  factKey: string
  answer: 'supported' | 'contradicted' | 'outdated' | 'not_enough_evidence' | null
  candidate: { value: unknown } | null
}

/**
 * Adds one venue's validated judge answers to the per-field scores (and `total`). `translate`
 * maps a live value back to the golden set's (its phone numbers are placeholders).
 */
export function scoreGoldenJudgement(
  venue: GoldenVenue,
  answers: {
    accepted: readonly ScoredAnswer[]
    rejected: readonly ScoredAnswer[]
    /** Fields of the questions the model did not answer. */
    missingFields: readonly string[]
  },
  into: Record<string, GoldenJudgeScore>,
  translate: (field: string, value: unknown) => unknown = (_f, v) => v,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
) {
  const bump = (field: string, key: Exclude<keyof GoldenJudgeScore, 'precision'>) => {
    for (const f of [field, 'total']) {
      const s = (into[f] ??= emptyGoldenJudgeScore())
      s[key]++
      s.precision = ratio(s.supportedCorrect, s.supportedCorrect + s.supportedWrong)
    }
  }
  for (const a of answers.accepted) {
    const field = a.field ?? 'unknown'
    if (a.answer === 'not_enough_evidence' || !a.candidate) {
      bump(field, 'abstained')
      continue
    }
    const label = labelOf(
      venue,
      field as ObservationField,
      a.factKey,
      translate(field, a.candidate.value),
      cfg,
    )
    if (label === 'unknown') bump(field, 'unlabelled')
    else if (a.answer === 'supported')
      bump(field, label === 'correct' ? 'supportedCorrect' : 'supportedWrong')
    else bump(field, label === 'wrong' ? 'contradictedWrong' : 'contradictedCorrect')
  }
  for (const r of answers.rejected) bump(r.field ?? 'unknown', 'rejected')
  for (const f of answers.missingFields) bump(f, 'missing')
}
