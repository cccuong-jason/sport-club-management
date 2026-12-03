import vocabulary from '../../config/vocabulary.vi.json'
import { alternation, fold } from '../text'

const V = vocabulary.time
const D = vocabulary.days

export type TimeRange = { from: string; to: string }

const pad = (n: number) => String(n).padStart(2, '0')

const HOUR_MARK = alternation(V.hourMarkers)
/** An hour marker ("h", "gio"...) as a regex fragment, for other matchers. */
export const vocabularyTimeMarker = `(?:${HOUR_MARK})(?![a-z])`
const PERIOD = alternation([...V.pm, ...V.am, ...V.night])
const PM = new Set(V.pm)
const NIGHT = new Set(V.night)

/** One clock time: 17h, 17h30, 17:30, 5 gio chieu, 17g, or a bare hour next to one of those. */
const TIME = `(\\d{1,2})(?:\\s*(?::|(?:${HOUR_MARK})(?![a-z]))\\s*(\\d{2})?)?\\s*(?:(${PERIOD})\\b)?`

const RANGE = new RegExp(
  `(?<![\\d.,a-z])${TIME}\\s*(?:${alternation(D.rangeSeparators)})\\s*${TIME}(?![\\d.,]|\\s*(?:k|tr|d|nguoi)\\b)`,
  'i',
)

/** At least one end must carry an hour marker or a colon, so "1-2" or "500-700" is not a time. */
const MARKED = new RegExp(`\\d\\s*(?::\\d|(?:${HOUR_MARK})(?![a-z]))`)

function toMinutes(h: string, m: string | undefined, period: string | undefined): number | null {
  let hour = Number(h)
  const minute = m ? Number(m) : 0
  if (minute > 59 || hour > 24) return null
  if (period && PM.has(period) && hour < 12) hour += 12
  if (period && NIGHT.has(period) && hour >= 6 && hour < 12) hour += 12
  if (hour === 24 && minute > 0) return null
  return hour * 60 + minute
}

const fmt = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`

/**
 * Parses the first time range in text: "5h-17h", "17h30 - 22h", "17:00-22:00",
 * hour words with afternoon/evening period words. An end at midnight becomes "24:00". Ranges that
 * run past midnight ("22h-2h") are cut at 24:00, since the contract has no
 * overnight slot.
 */
export function parseTimeRange(raw: string): TimeRange | null {
  const m = RANGE.exec(fold(raw))
  if (!m || !MARKED.test(m[0])) return null
  // A period word after the end time applies to both ends when the start has none ("5-10h" + evening).
  const startPeriod = m[3] ?? (m[6] && Number(m[1]) < Number(m[4]) ? m[6] : undefined)
  const from = toMinutes(m[1]!, m[2], startPeriod)
  let to = toMinutes(m[4]!, m[5], m[6])
  if (from === null || to === null || from >= 24 * 60) return null
  if (to === 0) to = 24 * 60
  if (to <= from) to = 24 * 60
  return { from: fmt(from), to: fmt(to) }
}

/** Every time range in text, in order. */
export function findTimeRanges(raw: string): TimeRange[] {
  const out: TimeRange[] = []
  const re = new RegExp(RANGE.source, 'gi')
  for (const m of fold(raw).matchAll(re)) {
    const r = parseTimeRange(m[0])
    if (r) out.push(r)
  }
  return out
}

/** Removes time ranges from already folded text (so their digits are not read as prices). */
export function stripTimeRanges(folded: string): string {
  return folded.replace(new RegExp(RANGE.source, 'gi'), (m) => (MARKED.test(m) ? ' ' : m))
}
