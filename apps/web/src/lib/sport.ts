import type { Sport } from './format'

/**
 * Sport families colour the trading cards (ADR 0051). A family groups sports that share a
 * playing surface; the card body takes the family's gradient, never a score. A new sport is
 * one entry here and one `Sports.<id>` label in the messages files.
 */
export const SPORT_FAMILIES = ['field', 'court', 'hoop', 'other'] as const
export type SportFamily = (typeof SPORT_FAMILIES)[number]

export const SPORT_FAMILY: Record<Sport, SportFamily> = {
  football: 'field',
  futsal: 'field',
  badminton: 'court',
  tennis: 'court',
  pickleball: 'court',
  volleyball: 'court',
  basketball: 'hoop',
  other: 'other',
}

export function familyOf(sport: string): SportFamily {
  return (SPORT_FAMILY as Record<string, SportFamily>)[sport] ?? 'other'
}

/** Card gradients per family, written out so Tailwind sees every class. */
export const FAMILY_GRADIENT: Record<SportFamily, string> = {
  field: 'from-family-field to-family-field-deep',
  court: 'from-family-court to-family-court-deep',
  hoop: 'from-family-hoop to-family-hoop-deep',
  other: 'from-family-other to-family-other-deep',
}

/** Solid family colours: the fixture card's header band (deep) and its chips and crest. */
export const FAMILY_DEEP: Record<SportFamily, string> = {
  field: 'bg-family-field-deep',
  court: 'bg-family-court-deep',
  hoop: 'bg-family-hoop-deep',
  other: 'bg-family-other-deep',
}
export const FAMILY_SOLID: Record<SportFamily, string> = {
  field: 'bg-family-field',
  court: 'bg-family-court',
  hoop: 'bg-family-hoop',
  other: 'bg-family-other',
}

/**
 * Match posts carry a pitch type but no sport yet (ADR 0051, data gap 1); every pitch type is
 * football's, so open games take the football family until posts carry a sport.
 */
export const MATCH_POST_SPORT = 'football'

/** Level band fills for the segmented level scale. */
export const BAND_BG: Record<number, string> = {
  1: 'bg-band-1',
  2: 'bg-band-2',
  3: 'bg-band-3',
  4: 'bg-band-4',
  5: 'bg-band-5',
}

/** Level band chip colours (1 common .. 5 legendary), written out for Tailwind. */
export const BAND_CHIP: Record<number, string> = {
  1: 'bg-band-1 text-band-1-foreground',
  2: 'bg-band-2 text-band-2-foreground',
  3: 'bg-band-3 text-band-3-foreground',
  4: 'bg-band-4 text-band-4-foreground',
  5: 'bg-band-5 text-band-5-foreground',
}

/** Two letters for a crest: initials of the first and last word ("FC Ben Nghe" -> "BN"). */
export function monogram(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => !/^(fc|cf|sc|club|team)$/i.test(w))
  const pick = words.length ? words : name.trim().split(/\s+/)
  const first = pick[0]?.[0] ?? '?'
  const last = pick.length > 1 ? (pick[pick.length - 1]?.[0] ?? '') : (pick[0]?.[1] ?? '')
  return (first + last).toUpperCase()
}
