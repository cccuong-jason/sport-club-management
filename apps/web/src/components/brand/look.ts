/*
 * Which kit a sport wears and who is in it (ADR 0061). People differ in a drawn group, the same way
 * every time for the same seed; a seed is a place in a line, never somebody's name or profile.
 */

export type Kit = 'tomato' | 'cream' | 'sun' | 'lime' | 'sky'

/** Never the colour of the sport's own court. */
const KITS: Partial<Record<string, Kit>> = {
  football: 'tomato',
  futsal: 'lime',
  volleyball: 'sky',
  basketball: 'sun',
  badminton: 'cream',
  pickleball: 'tomato',
  tennis: 'cream',
  table_tennis: 'tomato',
}
export const kitOf = (sport: string | null): Kit => (sport && KITS[sport]) || 'tomato'

export type Look = { skin: 0 | 1 | 2 | 3; tail: boolean; number: number }

/** For the viewer: one neutral default, inferred from nothing. */
export const VIEWER_LOOK: Look = { skin: 0, tail: false, number: 7 }

/** None that a colour of ours would turn into a star's own shirt. */
const NUMBERS = [16, 2, 64, 5, 9, 4, 11, 58]
/** Neighbouring seeds always differ. */
export function lookOf(seed: number): Look {
  return {
    skin: ((seed * 3 + 1) % 4) as Look['skin'],
    tail: seed % 2 === 1,
    number: NUMBERS[seed % NUMBERS.length]!,
  }
}
