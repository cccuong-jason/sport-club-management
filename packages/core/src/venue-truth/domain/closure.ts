import type { SourceKind } from '@scm/contract'
import { DAY_MS, DEFAULT_VENUE_TRUTH_CONFIG, type ClosureConfig } from './config'
import { groupIndependent, sourceFamily } from './independence'

/*
 * Closure hints (ADR 0040). The crawler records `closure_hint` / `opening_hint` change events
 * per source reference (ADR 0036) and `not_seen` item events when a dataset stops listing an
 * object (ADR 0038). This rule turns them into the venue truth status `possibly_closed`:
 *
 *   - only hints inside the window (default 60 days, ending now) count;
 *   - a contradiction (an opening hint, a player check-in, a confirmed played match, an "open"
 *     from a verifying source) voids every hint at or before it: only strictly newer hints
 *     count;
 *   - hints are grouped into independent witnesses with venue truth's rules (source family,
 *     evidence hash): two Facebook groups are two witnesses, one group posting N times is one,
 *     the same text copied into two groups is one;
 *   - a witness weighs 1 when it holds a closure hint, `notSeenWeight` (0.5) when it only
 *     stopped listing the venue;
 *   - flagged when the witnesses weigh at least `minWitnessWeight` (2) and at least one of
 *     them is a closure hint: `not_seen` alone never flags a venue.
 *
 * Pure and independent of the order of its input.
 */

export const CLOSURE_HINT_KINDS = ['closure_hint', 'not_seen'] as const
export const CONTRADICTION_KINDS = [
  'opening_hint',
  'checkin',
  'confirmed_match',
  'verified_open',
] as const
export type ClosureHintKind = (typeof CLOSURE_HINT_KINDS)[number]
export type ContradictionKind = (typeof CONTRADICTION_KINDS)[number]
export type ClosureSignalKind = ClosureHintKind | ContradictionKind

export type ClosureSignal = {
  kind: ClosureSignalKind
  /** The row in its log: change event, item event, observation or match id. */
  id: string
  at: Date
  /** Source kind and reference: they decide the witness family. */
  source: SourceKind
  sourceRef: string
  /** Hash of the text that stated it; copies of one text are one witness. */
  evidenceHash?: string | null
}

export type SignalRef = { kind: ClosureSignalKind; id: string; at: string }

export type ClosureWitness = {
  /** The smallest source family in the witness (a label; the group may span several). */
  family: string
  weight: number
  signals: SignalRef[]
}

export type ClosureVerdict = {
  possiblyClosed: boolean
  /** Sum of the counted witnesses' weights. */
  witnessWeight: number
  /** Witnesses of the counted hints (inside the window, newer than any contradiction). */
  witnesses: ClosureWitness[]
  /** The newest contradiction that voided at least one hint of the window, if any. */
  contradiction: SignalRef | null
}

const EPS = 1e-9
const isHint = (k: ClosureSignalKind): k is ClosureHintKind =>
  (CLOSURE_HINT_KINDS as readonly string[]).includes(k)

const ref = (s: ClosureSignal): SignalRef => ({ kind: s.kind, id: s.id, at: s.at.toISOString() })

/** Total order on signals: time, then kind, then id. Every tie is broken by content. */
export function compareSignals(a: ClosureSignal, b: ClosureSignal): number {
  const t = a.at.getTime() - b.at.getTime()
  if (t !== 0) return t
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function validConfig(cfg: ClosureConfig) {
  if (!(cfg.windowDays > 0) || !(cfg.minWitnessWeight > 0)) {
    throw new Error('closure config: windowDays and minWitnessWeight must be positive')
  }
  if (!(cfg.notSeenWeight >= 0 && cfg.notSeenWeight <= 1)) {
    throw new Error('closure config: notSeenWeight must be within 0..1')
  }
}

function witnessesOf(hints: readonly ClosureSignal[], cfg: ClosureConfig): ClosureWitness[] {
  const groups = groupIndependent(hints)
  return (
    groups
      .map((idx) => {
        const members = idx.map((i) => hints[i]!).sort(compareSignals)
        const families = members.map((m) => sourceFamily(m.source, m.sourceRef)).sort()
        const full = members.some((m) => m.kind === 'closure_hint')
        return {
          family: families[0]!,
          weight: full ? 1 : cfg.notSeenWeight,
          signals: members.map(ref),
        }
      })
      // Families are unique across witnesses (one family is one group), so this is total.
      .sort((a, b) => (a.family < b.family ? -1 : 1))
  )
}

const flagged = (ws: readonly ClosureWitness[], cfg: ClosureConfig) => {
  const total = ws.reduce((n, w) => n + w.weight, 0)
  const full = ws.some((w) => w.signals.some((s) => s.kind === 'closure_hint'))
  return { total, yes: full && total + EPS >= cfg.minWitnessWeight }
}

/** The closure verdict for one venue from all its signals, at `now`. */
export function decideClosure(
  signals: readonly ClosureSignal[],
  now: Date,
  cfg: ClosureConfig = DEFAULT_VENUE_TRUTH_CONFIG.closure,
): ClosureVerdict {
  validConfig(cfg)
  const from = now.getTime() - cfg.windowDays * DAY_MS
  const inWindow = signals
    .filter((s) => s.at.getTime() > from && s.at.getTime() <= now.getTime())
    .sort(compareSignals)
  const contradictions = inWindow.filter((s) => !isHint(s.kind))
  const latest = contradictions.at(-1) ?? null
  // A hint at the very instant of a contradiction is not newer than it: the contradiction wins.
  const cut = latest?.at.getTime() ?? Number.NEGATIVE_INFINITY
  const hints = inWindow.filter((s) => isHint(s.kind) && s.at.getTime() > cut)
  const voided = inWindow.some((s) => isHint(s.kind) && s.at.getTime() <= cut)
  const witnesses = witnessesOf(hints, cfg)
  const { total, yes } = flagged(witnesses, cfg)
  return {
    possiblyClosed: yes,
    witnessWeight: Math.round(total * 1000) / 1000,
    witnesses,
    contradiction: voided && latest ? ref(latest) : null,
  }
}

// ---- the decision log ---------------------------------------------------------------------

export type ClosureOutcome = 'possibly_closed' | 'cleared'
export type ClosureReason = 'closure_hints' | 'contradicted' | 'lapsed'

/**
 * What to append to the log, given the venue's current state (null: never decided) and the
 * new verdict: nothing when the outcome did not change.
 */
export function nextClosureDecision(
  current: { possiblyClosed: boolean } | null,
  verdict: ClosureVerdict,
): { outcome: ClosureOutcome; reason: ClosureReason } | null {
  const was = current?.possiblyClosed ?? false
  if (verdict.possiblyClosed === was) return null
  if (verdict.possiblyClosed) return { outcome: 'possibly_closed', reason: 'closure_hints' }
  return { outcome: 'cleared', reason: verdict.contradiction ? 'contradicted' : 'lapsed' }
}

export type StoredClosureDecision = {
  id: string
  venueId: string
  outcome: ClosureOutcome
  decidedAt: Date
}

export type ClosureState = {
  venueId: string
  possiblyClosed: boolean
  since: Date | null
  lastDecisionId: string
}

/**
 * The state projection from the log: per venue, its latest decision (ids are UUIDv7, so the
 * largest id is the latest). `since` is when the latest decision flagged it.
 */
export function foldClosureDecisions(log: readonly StoredClosureDecision[]): ClosureState[] {
  const latest = new Map<string, StoredClosureDecision>()
  for (const d of log) {
    const cur = latest.get(d.venueId)
    if (!cur || d.id > cur.id) latest.set(d.venueId, d)
  }
  return [...latest.values()]
    .map((d) => ({
      venueId: d.venueId,
      possiblyClosed: d.outcome === 'possibly_closed',
      since: d.outcome === 'possibly_closed' ? d.decidedAt : null,
      lastDecisionId: d.id,
    }))
    .sort((a, b) => (a.venueId < b.venueId ? -1 : 1))
}
