import type { VenueOperatingStatus } from '@scm/contract'
import keywords from '../config/keywords.vi.json'
import { alternation, fold } from './text'
import { vocabularyTimeMarker } from './normalize/time'

/*
 * Status signals: posts and pages that say a venue is closing, closed for a
 * while, being transferred ("for sale") or liquidated. These become status
 * observation candidates with LOW confidence: one post is a hint, not proof.
 * The venue truth service weighs them against other sources.
 */

export type StatusSignal = {
  code: string
  status: VenueOperatingStatus
  /** The folded text around the match, for the run log and review. */
  evidence: string
  confidence: number
}

/** Confidence for a status taken from one post or page. Kept low on purpose. */
export const SIGNAL_CONFIDENCE = 0.3

type Rule = { code: string; status: VenueOperatingStatus; re: RegExp }

const RULES: Rule[] = keywords.signals.status.map((r) => ({
  code: r.code,
  status: r.status as VenueOperatingStatus,
  re: new RegExp(`\\b(?:${alternation(r.phrases)})\\b`, 'g'),
}))

const NEGATION = new RegExp(`\\b(?:${alternation(keywords.signals.negations)})\\s*$`)
/** "dong cua luc 22h" is a closing time, not a closure. */
const TIME_AFTER = new RegExp(
  `^\\s*(?:\\S+\\s+){0,2}?\\d{1,2}\\s*(?::\\d{2}|${vocabularyTimeMarker})`,
)
const WITHIN = keywords.signals.timeAfterWithin

/**
 * Finds status signals in text. Rules are tried in order (temporary closure
 * before closure, so "temporarily closed" is not read as a permanent closure);
 * a span claimed by an earlier rule is not matched again. Negated phrases
 * ("not closed") and daily closing times ("closes at 22h") are ignored. The
 * phrases themselves are in config/keywords.vi.json.
 */
export function detectStatusSignals(raw: string): StatusSignal[] {
  const s = fold(raw)
  const claimed: [number, number][] = []
  const out: StatusSignal[] = []
  for (const rule of RULES) {
    for (const m of s.matchAll(rule.re)) {
      const start = m.index
      const end = start + m[0].length
      if (claimed.some(([a, b]) => start < b && end > a)) continue
      claimed.push([start, end])
      const before = s.slice(Math.max(0, start - 20), start)
      const after = s.slice(end, end + WITHIN)
      if (NEGATION.test(before)) continue
      if (TIME_AFTER.test(after)) continue
      const evidence = s.slice(Math.max(0, start - 60), Math.min(s.length, end + 60)).trim()
      if (out.some((o) => o.code === rule.code)) continue
      out.push({ code: rule.code, status: rule.status, evidence, confidence: SIGNAL_CONFIDENCE })
    }
  }
  return out
}

/** The strongest status claim among signals: closed over temporarily_closed. */
export function strongestSignal(signals: StatusSignal[]): StatusSignal | null {
  return (
    signals.find((s) => s.status === 'closed') ??
    signals.find((s) => s.status === 'temporarily_closed') ??
    null
  )
}
