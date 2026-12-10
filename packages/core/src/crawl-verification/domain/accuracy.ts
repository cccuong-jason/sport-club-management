import type { ObservationField, SourceKind } from '@scm/contract'
import {
  DAY_MS,
  independentWitnesses,
  priorOf,
  sourceFamily,
  valuesAgree,
  type CorroborationObservation,
  type IndependentWitness,
  type VenueTruthConfig,
} from '../../venue-truth/domain'
import type { SourceAccuracyConfig } from './config'

/*
 * Per-source accuracy (ADR 0045), pure part.
 *
 * Leave-one-out: for every current witness of a fact, the reference is what the *other*
 * witnesses establish without it:
 *   - a first-hand source (check-in, owner, operator, inquiry, player report) states it, all
 *     first-hand sources agreeing; or
 *   - at least `minFamilies` other independent families agree and no current family states
 *     anything else.
 * Facts without such a reference are skipped (no comparison). The witness then agrees or
 * disagrees with the reference. Precision = agree / (agree + disagree), per source kind and
 * per source family (a website host, a social target; per-object families such as OSM ids
 * roll up to their kind).
 *
 * Priors move in bounded steps towards a shrunk estimate and only when an operator approves.
 */

export type Comparison = {
  sourceKind: SourceKind
  /** Host or social target for web sources; the kind for per-object families. */
  family: string
  field: ObservationField
  agree: boolean
}

/** The family a source is rated under (no user ids, no per-object ids). */
export function accuracySubject(source: SourceKind, sourceRef: string): string {
  if (/^https?:\/\//i.test(sourceRef.trim())) return sourceFamily(source, sourceRef)
  return source
}

type Reference = { value: unknown } | null

function referenceFor(
  field: ObservationField,
  others: readonly IndependentWitness[],
  vt: VenueTruthConfig,
  acc: SourceAccuracyConfig,
): Reference {
  const firstHand = others.filter((w) => acc.referenceSources.includes(w.obs.source))
  if (firstHand.length > 0) {
    const head = firstHand[0]!
    return firstHand.every((w) => valuesAgree(field, w.value, head.value, vt))
      ? { value: head.value }
      : null
  }
  if (others.length < vt.corroboration.minFamilies) return null
  const head = others[0]!
  return others.every((w) => valuesAgree(field, w.value, head.value, vt))
    ? { value: head.value }
    : null
}

/**
 * Comparisons for one venue. Observations of derived sources (geocoder, LLM judge) are
 * neither rated nor references. Independent of input order.
 */
export function leaveOneOut(
  observations: readonly CorroborationObservation[],
  now: Date,
  vt: VenueTruthConfig,
  acc: SourceAccuracyConfig,
): Comparison[] {
  const derived = new Set<string>(vt.corroboration.derivedSources)
  const groups = new Map<string, CorroborationObservation[]>()
  for (const o of observations) {
    if (derived.has(o.source) || !(acc.fields as readonly string[]).includes(o.field)) continue
    const key = `${o.field}\u0000${o.factKey}`
    const g = groups.get(key)
    if (g) g.push(o)
    else groups.set(key, [o])
  }
  const out: Comparison[] = []
  for (const group of groups.values()) {
    const field = group[0]!.field
    const stale =
      vt.corroboration.staleAfterDays[field as keyof typeof vt.corroboration.staleAfterDays]
    const witnesses = independentWitnesses(group, now.getTime() - stale * DAY_MS)
      .filter((w) => w.current)
      // Canonical order: the reference pick never depends on input order.
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.family < b.family ? -1 : 1))
    if (witnesses.length < 2) continue
    for (const w of witnesses) {
      const ref = referenceFor(
        field,
        witnesses.filter((o) => o !== w),
        vt,
        acc,
      )
      if (!ref) continue
      out.push({
        sourceKind: w.obs.source,
        family: accuracySubject(w.obs.source, w.obs.sourceRef),
        field,
        agree: valuesAgree(field, w.value, ref.value, vt),
      })
    }
  }
  return out
}

export type AccuracyRow = {
  level: 'kind' | 'family'
  subject: string
  sourceKind: SourceKind
  field: ObservationField
  agree: number
  disagree: number
  precision: number | null
}

/** Sums comparisons per (kind, field) and per (family, field). Sorted for stable output. */
export function aggregateAccuracy(comparisons: readonly Comparison[]): AccuracyRow[] {
  const rows = new Map<string, AccuracyRow>()
  const bump = (level: 'kind' | 'family', subject: string, c: Comparison) => {
    const key = `${level}\u0000${subject}\u0000${c.field}`
    let r = rows.get(key)
    if (!r) {
      r = {
        level,
        subject,
        sourceKind: c.sourceKind,
        field: c.field,
        agree: 0,
        disagree: 0,
        precision: null,
      }
      rows.set(key, r)
    }
    if (c.agree) r.agree++
    else r.disagree++
  }
  for (const c of comparisons) {
    bump('kind', c.sourceKind, c)
    bump('family', c.family, c)
  }
  return [...rows.values()]
    .map((r) => ({
      ...r,
      precision: r.agree + r.disagree > 0 ? r.agree / (r.agree + r.disagree) : null,
    }))
    .sort((a, b) =>
      a.level !== b.level
        ? a.level < b.level
          ? -1
          : 1
        : a.subject !== b.subject
          ? a.subject < b.subject
            ? -1
            : 1
          : a.field < b.field
            ? -1
            : a.field > b.field
              ? 1
              : 0,
    )
}

export type PriorProposal = {
  sourceKind: SourceKind
  field: ObservationField
  currentPrior: number
  proposedPrior: number
  precision: number
  samples: number
}

const round3 = (n: number) => Math.round(n * 1000) / 1000

/**
 * Proposed prior changes from kind-level rows: the estimate is the measured precision
 * shrunk towards the current prior (`shrinkage` pseudo-samples), the step is capped at
 * `maxStep`, the result clamped to [minPrior, maxPrior]; changes under `minChange` and
 * kinds whose prior is fixed are not proposed.
 */
export function proposePriors(
  rows: readonly AccuracyRow[],
  vt: VenueTruthConfig,
  acc: SourceAccuracyConfig,
): PriorProposal[] {
  const out: PriorProposal[] = []
  for (const r of rows) {
    if (r.level !== 'kind' || r.precision === null) continue
    if (acc.fixedPriorSources.includes(r.sourceKind)) continue
    const n = r.agree + r.disagree
    if (n < acc.minSamples) continue
    const current = priorOf(vt, r.sourceKind, r.field)
    const target = (n * r.precision + acc.shrinkage * current) / (n + acc.shrinkage)
    const step = Math.max(-acc.maxStep, Math.min(acc.maxStep, target - current))
    const proposed = round3(Math.max(acc.minPrior, Math.min(acc.maxPrior, current + step)))
    if (Math.abs(proposed - current) < acc.minChange || proposed === current) continue
    out.push({
      sourceKind: r.sourceKind,
      field: r.field,
      currentPrior: current,
      proposedPrior: proposed,
      precision: round3(r.precision),
      samples: n,
    })
  }
  return out
}

export type AppliedPrior = { sourceKind: string; field: string; prior: number }

/**
 * The venue truth config with operator-approved priors (per source kind and field) laid
 * over the field overrides. Unknown kinds or fields are ignored.
 */
export function applyPriorOverrides(
  base: VenueTruthConfig,
  applied: readonly AppliedPrior[],
): VenueTruthConfig {
  if (applied.length === 0) return base
  const sourceFieldPriors: VenueTruthConfig['sourceFieldPriors'] = {}
  for (const [kind, fields] of Object.entries(base.sourceFieldPriors)) {
    sourceFieldPriors[kind as SourceKind] = { ...fields }
  }
  for (const a of applied) {
    if (!(a.sourceKind in base.sourcePriors) || !(a.field in base.halfLifeDays)) continue
    const kind = a.sourceKind as SourceKind
    sourceFieldPriors[kind] = { ...sourceFieldPriors[kind], [a.field]: a.prior }
  }
  return { ...base, sourceFieldPriors }
}
