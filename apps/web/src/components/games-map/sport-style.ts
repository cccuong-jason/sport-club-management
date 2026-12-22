/*
 * Pin colours per sport, from the `--sport-*` tokens (ADR 0051), written out so Tailwind sees
 * every class. A sport without its own colour takes `other`. When `sportColours()` lands in
 * lib/sport.ts this map folds into it.
 */
const PIN_BG: Record<string, string> = {
  football: 'bg-sport-football',
  futsal: 'bg-sport-futsal',
  volleyball: 'bg-sport-volleyball',
  basketball: 'bg-sport-basketball',
  badminton: 'bg-sport-badminton',
  pickleball: 'bg-sport-pickleball',
  tennis: 'bg-sport-tennis',
  table_tennis: 'bg-sport-table-tennis',
  other: 'bg-sport-other',
}

const PIN_TEXT: Record<string, string> = {
  football: 'text-sport-football',
  futsal: 'text-sport-futsal',
  volleyball: 'text-sport-volleyball',
  basketball: 'text-sport-basketball',
  badminton: 'text-sport-badminton',
  pickleball: 'text-sport-pickleball',
  tennis: 'text-sport-tennis',
  table_tennis: 'text-sport-table-tennis',
  other: 'text-sport-other',
}

const BORDER: Record<string, string> = {
  football: 'border-sport-football',
  futsal: 'border-sport-futsal',
  volleyball: 'border-sport-volleyball',
  basketball: 'border-sport-basketball',
  badminton: 'border-sport-badminton',
  pickleball: 'border-sport-pickleball',
  tennis: 'border-sport-tennis',
  table_tennis: 'border-sport-table-tennis',
  other: 'border-sport-other',
}

export const sportBg = (sport: string) => PIN_BG[sport] ?? PIN_BG.other!
export const sportText = (sport: string) => PIN_TEXT[sport] ?? PIN_TEXT.other!
export const sportBorder = (sport: string) => BORDER[sport] ?? BORDER.other!
