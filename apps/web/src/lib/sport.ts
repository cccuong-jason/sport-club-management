const SPORT_TOKENS = new Set([
  'football',
  'futsal',
  'volleyball',
  'basketball',
  'badminton',
  'pickleball',
  'tennis',
  'table_tennis',
])

/**
 * A card's sport colours as CSS variables (styles/match.css): the thin bar on top and the playing
 * surface. A sport without its own colour (a new row in core's `sports` table) takes `other`
 * until it gets one.
 */
export function sportBar(sport: string): Record<'--bar' | '--court', string> {
  const token = SPORT_TOKENS.has(sport) ? sport.replace('_', '-') : 'other'
  return { '--bar': `var(--sport-${token})`, '--court': `var(--court-${token})` }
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
