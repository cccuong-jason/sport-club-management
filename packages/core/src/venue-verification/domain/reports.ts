import type {
  CreateReportInput,
  ObservationField,
  VenueReportHoldReason,
  VenueReportKind,
  VenueReportOutcome,
  VenueReportStatus,
  VenueVerificationProblemCode,
} from '@scm/contract'
import { factKeyOf, normalizeObservationValue, valuesAgree } from '../../venue-truth/domain'
import {
  DAY_MS,
  DEFAULT_VENUE_VERIFICATION_CONFIG,
  HOUR_MS,
  type VenueVerificationConfig,
} from './config'

/** The observation field each report kind is about. */
export const REPORT_FIELD: Record<VenueReportKind, ObservationField> = {
  closed: 'status',
  wrong_price: 'price',
  wrong_phone: 'phone',
  wrong_pitch_type: 'pitch_types',
}

const clamp = (n: number, lo: number, hi: number) =>
  Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo

/** Whole days between account creation and the report (never negative). */
export function accountAgeDays(createdAt: Date, now: Date): number {
  return Math.max(0, (now.getTime() - createdAt.getTime()) / DAY_MS)
}

/** New accounts count less: linear up to `fullWeightAccountAgeDays`, floored. */
export function accountAgeFactor(
  ageDays: number,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): number {
  const r = cfg.report
  return clamp(ageDays / r.fullWeightAccountAgeDays, r.minAgeFactor, 1)
}

/**
 * Reporter reliability, learned from ground truth: posterior mean of a Beta(a, b) prior
 * over confirmed vs refuted outcomes. Starts at a / (a + b) (0.5) with no history.
 */
export function reliabilityScore(
  counts: { confirmed: number; refuted: number },
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): number {
  const { a, b } = cfg.report.reliabilityPrior
  const c = Math.max(0, counts.confirmed)
  const r = Math.max(0, counts.refuted)
  return (c + a) / (c + r + a + b)
}

/** Observation weight of a report: account-age factor x reliability, in [0, 1]. */
export function reportWeight(
  ageDays: number,
  reliability: number,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): number {
  const w = accountAgeFactor(ageDays, cfg) * clamp(reliability, 0, 1)
  return Math.round(w * 10_000) / 10_000
}

/**
 * Burst: at least `threshold` reports on one venue from accounts younger than
 * `newAccountDays` within the last `windowHours` (the new report included). A burst holds
 * reports for review instead of letting them change the venue.
 */
export function isBurst(
  recent: readonly { accountAgeDays: number; createdAt: Date }[],
  now: Date,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): boolean {
  const b = cfg.report.burst
  const since = now.getTime() - b.windowHours * HOUR_MS
  const fromNew = recent.filter(
    (r) =>
      r.createdAt.getTime() > since &&
      r.createdAt.getTime() <= now.getTime() &&
      r.accountAgeDays < b.newAccountDays,
  )
  return fromNew.length >= b.threshold
}

export function reportDecision(
  s: { burst: boolean; reliability: number },
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): { status: VenueReportStatus; holdReason: VenueReportHoldReason | null } {
  if (s.burst) return { status: 'pending_review', holdReason: 'burst' }
  if (s.reliability < cfg.report.holdBelowReliability) {
    return { status: 'pending_review', holdReason: 'low_reliability' }
  }
  return { status: 'applied', holdReason: null }
}

/** May this reporter file this report now? Null when yes. */
export function reportRefusal(
  s: { reportsLastDay: number; duplicateInWindow: boolean },
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
): VenueVerificationProblemCode | null {
  if (s.duplicateInWindow) return 'report_duplicate'
  if (s.reportsLastDay >= cfg.report.perUserPerDay) return 'report_rate_limited'
  return null
}

/** The observation a report makes, if it carries a value (a bare "wrong" makes none). */
export function reportObservation(
  input: CreateReportInput,
): { field: ObservationField; value: unknown } | null {
  const field = REPORT_FIELD[input.kind]
  if (input.proposed === null || input.proposed === undefined) return null
  return { field, value: input.proposed }
}

export type FactValue = { factKey: string; value: unknown }

/**
 * Judges a report against ground truth (observations from an answered inquiry or an
 * operator), field by field:
 * - with a correction: confirmed when the truth agrees with it, refuted otherwise;
 * - "closed" without detail: confirmed when the truth is not `open`;
 * - a bare "wrong": confirmed when the truth disagrees with what the venue page showed
 *   (the snapshot), refuted when it agrees.
 * Multi-valued fields (price) compare only matching fact keys. Null = nothing to judge.
 */
export function judgeReport(
  report: { kind: VenueReportKind; proposed: unknown; snapshot: readonly FactValue[] },
  truth: readonly { field: ObservationField; value: unknown }[],
): VenueReportOutcome | null {
  const field = REPORT_FIELD[report.kind]
  const facts = truth
    .filter((t) => t.field === field)
    .map((t) => {
      const value = normalizeObservationValue(field, t.value)
      return { factKey: factKeyOf(field, value), value }
    })
  if (facts.length === 0) return null

  if (report.kind === 'closed') {
    return facts.some((f) => f.value !== 'open') ? 'confirmed' : 'refuted'
  }

  if (report.proposed !== null && report.proposed !== undefined) {
    const proposed = normalizeObservationValue(field, report.proposed)
    const key = factKeyOf(field, proposed)
    const same = facts.filter((f) => f.factKey === key)
    if (same.length === 0) return null
    return same.some((f) => valuesAgree(field, f.value, proposed)) ? 'confirmed' : 'refuted'
  }

  let compared = 0
  let disagree = 0
  for (const s of report.snapshot) {
    for (const f of facts) {
      if (f.factKey !== s.factKey) continue
      compared++
      if (!valuesAgree(field, f.value, s.value)) disagree++
    }
  }
  if (compared === 0) return null
  return disagree > 0 ? 'confirmed' : 'refuted'
}
