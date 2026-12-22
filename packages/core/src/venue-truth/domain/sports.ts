import {
  sportValue,
  venueSport,
  type ObservationField,
  type VenueSport,
  type VenueSportInfo,
} from '@scm/contract'

/*
 * Which sports a venue offers and what is known about each (ADR 0058), from its computed facts.
 *
 *   - every `sport` fact names its sport;
 *   - a price names its sport, or is a football price when it does not (rows collected before
 *     sports existed keep their key and their hash);
 *   - pitch sizes are football pitches;
 *   - a venue none of these say anything about is a football venue: until ADR 0058 the crawler
 *     looked for nothing else, and every other sport is always stated by a `sport` fact.
 *
 * sportsSql() in ../repository/sports.ts is the same rule in SQL (parity-tested).
 */

export type SportFact = { field: ObservationField | string; value: unknown }

const ORDER = new Map<string, number>(venueSport.options.map((s, i) => [s, i]))
const byOrder = (a: VenueSport, b: VenueSport) => ORDER.get(a)! - ORDER.get(b)!

/** The sport a stored price is for. */
export function sportOfPrice(value: unknown): VenueSport {
  const s = value && typeof value === 'object' ? (value as { sport?: unknown }).sport : undefined
  const parsed = venueSport.safeParse(s)
  return parsed.success ? parsed.data : 'football'
}

/** Football in the wide sense: the pages and words about football pitches fit this sport. */
export const isFootball = (s: VenueSport) => s === 'football' || s === 'futsal'

export function venueSportsOf(facts: readonly SportFact[]): VenueSport[] {
  const out = new Set<VenueSport>()
  for (const f of facts) {
    if (f.field === 'sport') {
      const v = sportValue.safeParse(f.value)
      if (v.success) out.add(v.data.sport)
    } else if (f.field === 'price') {
      out.add(sportOfPrice(f.value))
    } else if (f.field === 'pitch_types') {
      out.add('football')
    }
  }
  if (out.size === 0) out.add('football')
  return [...out].sort(byOrder)
}

/** One entry per sport of the venue, with nulls for what no source says. */
export function venueSportInfo(facts: readonly SportFact[]): VenueSportInfo[] {
  const info = new Map<VenueSport, VenueSportInfo>(
    venueSportsOf(facts).map((sport) => [
      sport,
      { sport, courts: null, surface: null, cover: null, hours: null },
    ]),
  )
  for (const f of facts) {
    if (f.field !== 'sport') continue
    const parsed = sportValue.safeParse(f.value)
    if (!parsed.success) continue
    const v = parsed.data
    const row = info.get(v.sport)!
    if (v.attr === 'courts') row.courts = v.value
    else if (v.attr === 'surface') row.surface = v.value
    else if (v.attr === 'cover') row.cover = v.value
    else if (v.attr === 'hours') row.hours = v.value
  }
  return [...info.values()]
}
