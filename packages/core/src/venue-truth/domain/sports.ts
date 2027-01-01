import {
  sportValue,
  venueSport,
  type ObservationField,
  type SportValue,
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

type Statement = { field: string; value: unknown; source: string; sourceRef: string }

/** Sources that list a venue as a whole; a geocoder, a player or an operator states one fact. */
const LISTING_SOURCES = new Set<string>([
  'osm',
  'google_places',
  'web_page',
  'directory_site',
  'facebook_page',
  'tiktok',
])

/**
 * A listing that names no sport is about football (see above), but only as long as nobody
 * names another sport: once a venue gets a `sport` fact, silence would read as "no football".
 * This spells the silence out: for a venue with any `sport` statement, each listing that has a
 * name and no sport gets an `offered` statement for football, as old and as sure as its name.
 * Returns only what is to be added; a venue nobody named a sport for gets nothing.
 */
export function impliedFootball<T extends Statement>(
  statements: readonly T[],
): (T & { factKey: string })[] {
  if (!statements.some((o) => o.field === 'sport')) return []
  const key = (o: T) => `${o.source} ${o.sourceRef}`
  const namesSport = new Set(
    statements
      .filter(
        (o) => o.field === 'sport' || (o.field === 'price' && sportOfPrice(o.value) !== 'football'),
      )
      .map(key),
  )
  return statements
    .filter((o) => o.field === 'name' && LISTING_SOURCES.has(o.source) && !namesSport.has(key(o)))
    .map((o) => ({
      ...o,
      field: 'sport',
      factKey: 'football|offered',
      value: { sport: 'football', attr: 'offered', value: true } satisfies SportValue,
    }))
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
