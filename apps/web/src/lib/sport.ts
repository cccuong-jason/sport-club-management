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
 * Match-card colours per sport (ADR 0051): the strip and court surface, and the deep stage
 * around the court. Written out so Tailwind sees every class; a sport without its own colour
 * (a new row in core's `sports` table) takes `other` until it gets one.
 */
const SPORT_TOKEN: Record<string, string> = {
  football: 'football',
  futsal: 'futsal',
  volleyball: 'volleyball',
  basketball: 'basketball',
  badminton: 'badminton',
  pickleball: 'pickleball',
  tennis: 'tennis',
  table_tennis: 'table-tennis',
}
const SPORT_CLASSES = {
  football: ['bg-sport-football', 'bg-sport-football-deep', 'text-sport-football'],
  futsal: ['bg-sport-futsal', 'bg-sport-futsal-deep', 'text-sport-futsal'],
  volleyball: ['bg-sport-volleyball', 'bg-sport-volleyball-deep', 'text-sport-volleyball'],
  basketball: ['bg-sport-basketball', 'bg-sport-basketball-deep', 'text-sport-basketball'],
  badminton: ['bg-sport-badminton', 'bg-sport-badminton-deep', 'text-sport-badminton'],
  pickleball: ['bg-sport-pickleball', 'bg-sport-pickleball-deep', 'text-sport-pickleball'],
  tennis: ['bg-sport-tennis', 'bg-sport-tennis-deep', 'text-sport-tennis'],
  'table-tennis': [
    'bg-sport-table-tennis',
    'bg-sport-table-tennis-deep',
    'text-sport-table-tennis',
  ],
  other: ['bg-sport-other', 'bg-sport-other-deep', 'text-sport-other'],
} as const

/** `strip`: header and chips; `deep`: the stage; `court`: the court surface (as text colour). */
export function sportColours(sport: string) {
  const [strip, deep, court] =
    SPORT_CLASSES[(SPORT_TOKEN[sport] ?? 'other') as keyof typeof SPORT_CLASSES]
  return { strip, deep, court }
}

/** The Floodlight card's sport pair as CSS variables: the surface's deep and lit stops. */
export function sportVars(sport: string): Record<'--fl-deep' | '--fl-lit', string> {
  const token = SPORT_TOKEN[sport] ?? 'other'
  return { '--fl-deep': `var(--sport-${token}-deep)`, '--fl-lit': `var(--sport-${token})` }
}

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
