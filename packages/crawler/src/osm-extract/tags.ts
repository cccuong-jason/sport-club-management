import keywords from '../../config/keywords.vi.json'
import { fold } from '../text'
import { courtSportsOf } from './courts'

/*
 * Which OpenStreetMap objects are venues, from their tags alone (pure).
 *
 *   pitch   leisure=pitch with sport soccer, futsal or football (any item of a `;` list), or
 *           with no sport tag at all and a name that says football ("San bong ...").
 *   centre  leisure=sports_centre. A centre is a venue when its sport or name says football,
 *           or when a football pitch lies inside it (decided later, by geometry), so every
 *           centre is kept as a possible parent.
 *
 *           So is a named sports hall, stadium or sports club whose sport tag names one of the
 *           other sports (ADR 0089); a stadium for football alone is not a pitch to rent.
 *
 *   court   leisure=pitch for one of the other sports (courts.ts, ADR 0058): never part of a
 *           football venue's pitches.
 *
 * A sport tag that names other sports only (basketball, tennis) is never overridden by the
 * name. Name phrases are folded Vietnamese search input (config/keywords.vi.json).
 */

export type OsmTags = Record<string, string>

export type Classification =
  | { role: 'pitch'; by: 'sport' | 'name' }
  | { role: 'centre'; football: boolean }
  | { role: 'court' }
  | null

export type NamePhrases = { include: readonly string[]; exclude: readonly string[] }

export const DEFAULT_NAME_PHRASES: NamePhrases = {
  include: keywords.osmExtract.namePhrases,
  exclude: keywords.osmExtract.excludePhrases,
}

const FOOTBALL_SPORTS = new Set(['soccer', 'futsal', 'football'])

export function sportsOf(tags: OsmTags): string[] {
  return (tags.sport ?? '')
    .split(';')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

export const hasFootballSport = (tags: OsmTags) =>
  sportsOf(tags).some((s) => FOOTBALL_SPORTS.has(s))

/** The names an object carries, most specific first. */
export function namesOf(tags: OsmTags): string[] {
  return [tags.name, tags['name:vi'], tags['name:en'], tags.official_name, tags.alt_name]
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean)
}

/** A folded phrase matched on word boundaries ("san bong" in "san bong da", not "xsan"). */
function containsPhrase(folded: string, phrase: string): boolean {
  let at = folded.indexOf(phrase)
  while (at >= 0) {
    const before = at === 0 ? ' ' : folded[at - 1]!
    const after = folded[at + phrase.length] ?? ' '
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true
    at = folded.indexOf(phrase, at + 1)
  }
  return false
}

export function nameSaysFootball(
  tags: OsmTags,
  phrases: NamePhrases = DEFAULT_NAME_PHRASES,
): boolean {
  return namesOf(tags).some((n) => {
    const f = fold(n)
    if (phrases.exclude.some((p) => containsPhrase(f, p))) return false
    return phrases.include.some((p) => containsPhrase(f, p))
  })
}

export function classify(
  tags: OsmTags,
  phrases: NamePhrases = DEFAULT_NAME_PHRASES,
): Classification {
  const leisure = tags.leisure
  if (leisure === 'pitch') {
    if (hasFootballSport(tags)) return { role: 'pitch', by: 'sport' }
    if (sportsOf(tags).length === 0 && nameSaysFootball(tags, phrases)) {
      return { role: 'pitch', by: 'name' }
    }
    return courtSportsOf(tags).length ? { role: 'court' } : null
  }
  if (leisure === 'sports_centre') {
    const sports = sportsOf(tags)
    const football =
      hasFootballSport(tags) || (sports.length === 0 && nameSaysFootball(tags, phrases))
    return { role: 'centre', football }
  }
  const hall =
    leisure === 'sports_hall' ||
    leisure === 'stadium' ||
    tags.building === 'sports_hall' ||
    tags.club === 'sport'
  if (hall && sportsOf(tags).length && namesOf(tags).length && courtSportsOf(tags).length) {
    return { role: 'centre', football: hasFootballSport(tags) }
  }
  return null
}

/** OSM yes/no values; anything else is unknown. */
export function yesNo(v: string | undefined): boolean | null {
  if (v === undefined) return null
  if (['yes', 'true', '24/7', 'automatic'].includes(v)) return true
  if (['no', 'false'].includes(v)) return false
  return null
}

/** An object mapped as no longer in use. */
export const isDisused = (tags: OsmTags) =>
  tags.disused === 'yes' || tags.abandoned === 'yes' || 'disused:leisure' in tags
