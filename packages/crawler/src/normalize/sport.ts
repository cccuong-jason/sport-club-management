import { venueSport, type CourtCover, type CourtSurface, type VenueSport } from '@scm/contract'
import vocabulary from '../../config/vocabulary.vi.json'
import { escapeRegExp, fold } from '../text'

/*
 * Sport words in Vietnamese and English to the ids of the sports table (ADR 0052, 0058), and
 * the court vocabulary of each sport. Words are data (config/vocabulary.vi.json).
 */

const S = vocabulary.sports
const SURFACES = vocabulary.courtSurface

/** A phrase as written in text or in a URL slug: a space may be a hyphen, "_" or nothing. */
const loose = (phrase: string) => phrase.split(' ').map(escapeRegExp).join('[\\s_-]*')
const bounded = (words: readonly string[]) =>
  `(?<![a-z0-9])(?:${[...words]
    .sort((a, b) => b.length - a.length)
    .map(loose)
    .join('|')})(?![a-z0-9])`

const isSport = (s: string): s is VenueSport => venueSport.safeParse(s).success

/** In the order of the config: every other sport before football (see its comment). */
const RULES = Object.entries(S.words).map(([sport, words]) => {
  if (!isSport(sport)) throw new Error(`vocabulary.vi.json: unknown sport ${sport}`)
  return { sport, words, re: new RegExp(bounded(words), 'g') }
})

/** A hotel is not a pitch: its word ends with the one for a pitch. */
const NOT_SPORTS = new RegExp(bounded(S.notSports), 'g')

/**
 * A bridge called Long ("C\u1ea7u Long Bi\u00ean"): with its marks it is not the word for
 * badminton, without them it reads the same. Only text written with marks can tell.
 */
const BRIDGE_LONG = /(?<!\p{L})c\u1ea7u\s+long(?!\p{L})/giu

/** Sports a text names, in order of mention, each once. */
export function detectSports(raw: string): VenueSport[] {
  let s = fold(raw.normalize('NFC').replace(BRIDGE_LONG, '#')).replace(NOT_SPORTS, '#')
  const found: { at: number; sport: VenueSport }[] = []
  for (const r of RULES) {
    // Blanked out at the same length, so positions hold and "table tennis" is not tennis.
    s = s.replace(r.re, (m, at: number) => {
      found.push({ at, sport: r.sport })
      return '#'.repeat(m.length)
    })
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.sport))]
}

/** Words before a number that names a place or a court instead of counting (district 7, no. 3). */
const NUMBERED = '\\b(?:quan|q|phuong|p|so|duong|khu|ap|to)\\.?[ \\t]*'

const COUNT_RULES = RULES.filter((r) => r.sport !== 'football' && r.sport !== 'futsal').map(
  (r) => ({
    sport: r.sport,
    re: new RegExp(
      `(?<![\\d.,/-])(?<!${NUMBERED})(\\d{1,3})[ \\t]*(?:(?:${S.courtWords.join('|')})[ \\t]+)?${bounded(r.words)}`,
      'g',
    ),
  }),
)

/**
 * Court counts a text states next to a sport ("8 badminton courts"). A sport with two
 * different numbers gets none: a page that lists several venues says nothing about one.
 */
export function findCourtCounts(raw: string): Map<VenueSport, number> {
  const s = fold(raw)
  const out = new Map<VenueSport, number>()
  for (const r of COUNT_RULES) {
    const counts = new Set([...s.matchAll(r.re)].map((m) => Number(m[1])))
    const [only] = counts
    if (counts.size === 1 && only! >= 1 && only! <= 200) out.set(r.sport, only!)
  }
  return out
}

const SURFACE_RULES = Object.entries(SURFACES.words).map(([surface, words]) => ({
  surface: surface as CourtSurface,
  re: new RegExp(bounded(words)),
}))

/** The surface of a sport's courts, or null when the text names none that sport is played on. */
export function normalizeCourtSurface(
  raw: string | null | undefined,
  sport: VenueSport,
): CourtSurface | null {
  const s = fold(raw ?? '')
  if (!s) return null
  const allowed: readonly string[] = SURFACES.bySport[sport]
  return SURFACE_RULES.find((r) => allowed.includes(r.surface) && r.re.test(s))?.surface ?? null
}

const COVER_RULES = (['outdoor', 'indoor', 'covered'] as const).map((cover) => ({
  cover,
  re: new RegExp(bounded(vocabulary.cover[cover]), 'g'),
}))

/** Indoor, under a roof or in the open; null when the text says none or more than one. */
export function normalizeCover(raw: string | null | undefined): CourtCover | null {
  let s = fold(raw ?? '')
  const found = new Set<CourtCover>()
  for (const r of COVER_RULES) {
    s = s.replace(r.re, (m) => {
      found.add(r.cover)
      return '#'.repeat(m.length)
    })
  }
  // "Indoor, with a roof" is indoor.
  if (found.has('indoor')) found.delete('covered')
  return found.size === 1 ? [...found][0]! : null
}

const FIXED = vocabulary.terms.fixedSchedule
const PER_PERSON = vocabulary.terms.perPerson

/** Why a price row is not a court's price for anyone, or null when it is. */
export function priceTermReason(raw: string): 'price_fixed_schedule' | 'price_per_person' | null {
  const s = fold(raw)
  if (PER_PERSON.some((w) => s.includes(w))) return 'price_per_person'
  if (FIXED.some((w) => s.includes(w))) return 'price_fixed_schedule'
  return null
}
