import type { Kit } from './body'
import { PEOPLE, type PersonId } from './people'

/*
 * The figures a player can choose for themselves (ADR 0065), by the number the account keeps.
 * People with a job (organiser, referee, the late one) are not among them. A number never changes
 * its figure: somebody chose it. The words for a choice are its shirt and what it holds, nothing
 * about a body or where anybody is from.
 */
const CHOICES = [
  'striker',
  'veteran',
  'winger',
  'setter',
  'back',
  'student',
  'centre',
  'guard',
  'keeper',
  'smasher',
  'runner',
  'friend',
] as const satisfies readonly PersonId[]

/** What each has with them when they stand there (portrait.ts). */
const WITH: Partial<Record<PersonId, 'ball' | 'racket' | 'paddle' | 'tea'>> = {
  striker: 'ball',
  veteran: 'racket',
  setter: 'ball',
  student: 'paddle',
  centre: 'ball',
  smasher: 'racket',
  friend: 'tea',
}

/** The chosen figure's person; null for the neutral one, or a number this version does not know. */
export const figureOf = (figure: number | null | undefined): PersonId | null =>
  (figure && CHOICES[figure - 1]) || null

export type FigureChoice = {
  figure: number
  who: PersonId
  kit: Kit
  thing: 'ball' | 'racket' | 'paddle' | 'tea' | 'none'
}
export const FIGURE_CHOICES: readonly FigureChoice[] = CHOICES.map((who, i) => ({
  figure: i + 1,
  who,
  kit: PEOPLE[who].kit,
  thing: WITH[who] ?? 'none',
}))
