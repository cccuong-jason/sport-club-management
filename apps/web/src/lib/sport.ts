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
 * The thin bar on top of a card, as the `--bar` CSS variable (styles/match.css). A sport without
 * its own colour (a new row in core's `sports` table) takes `other` until it gets one.
 */
export function sportBar(sport: string): Record<'--bar', string> {
  const token = SPORT_TOKENS.has(sport) ? sport.replace('_', '-') : 'other'
  return { '--bar': `var(--sport-${token})` }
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
