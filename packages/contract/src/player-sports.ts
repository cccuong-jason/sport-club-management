import { z } from 'zod'
import { SportId } from './matches'

/*
 * A player's sports (ADR 0070): the position or way of playing they gave for each, and what the
 * confirmed matches of that sport say about them. One source for the information page and the card.
 * A skill rating and a level exist for football alone (ADR 0039) and are never part of this.
 */

/** The sports a card can show, in their fixed order. */
export const CARD_SPORTS = [
  'football',
  'futsal',
  'basketball',
  'volleyball',
  'badminton',
  'tennis',
  'pickleball',
  'table_tennis',
] as const
export const CardSport = z.enum(CARD_SPORTS)
export type CardSport = z.infer<typeof CardSport>

const PITCH = ['GK', 'DEF', 'MID', 'FWD'] as const
const RACKET = ['singles', 'doubles', 'mixed_doubles'] as const

/** What can be saved for each sport; the codes are message keys. */
export const SPORT_POSITIONS = {
  football: PITCH,
  futsal: PITCH,
  basketball: ['guard', 'forward', 'center'],
  volleyball: ['outside_hitter', 'middle_blocker', 'opposite', 'setter', 'libero'],
  badminton: RACKET,
  tennis: RACKET,
  pickleball: RACKET,
  table_tennis: RACKET,
} as const satisfies Record<CardSport, readonly string[]>
export type SportPosition = (typeof SPORT_POSITIONS)[CardSport][number]

export const isCardSport = (sport: string): sport is CardSport =>
  (CARD_SPORTS as readonly string[]).includes(sport)

/** One sport's position; an empty list takes it back. */
export const SportPositionInput = z
  .object({ sport: CardSport, positions: z.array(z.string()).max(5) })
  .strict()
  .refine(
    (p) =>
      new Set(p.positions).size === p.positions.length &&
      p.positions.every((id) => (SPORT_POSITIONS[p.sport] as readonly string[]).includes(id)),
    'Positions must be distinct and belong to the sport',
  )
export type SportPositionInput = z.input<typeof SportPositionInput>

export const PlayerSportView = z.object({
  sport: CardSport,
  positions: z.array(z.string()),
  /** Teammates see it: the player saved it as theirs, it was not copied from a private card. */
  positionShared: z.boolean(),
  /** In the player's own list of sports. */
  listed: z.boolean(),
  matchesPlayed: z.number().int().nonnegative(),
  noShows: z.number().int().nonnegative(),
  lateCancels: z.number().int().nonnegative(),
  /** played / (played + no-shows + late cancels); null without any commitment. */
  showUpRate: z.number().min(0).max(1).nullable(),
  showUpStreak: z.number().int().nonnegative(),
  /** Badge ids earned in this sport alone. */
  badges: z.array(z.string()),
})
export type PlayerSportView = z.infer<typeof PlayerSportView>

export const PlayerSportsView = z.object({
  /** The sport with most played matches; else the first of the player's own list; else football. */
  main: CardSport,
  /** Never empty; the main one first. */
  sports: z.array(PlayerSportView).min(1),
})
export type PlayerSportsView = z.infer<typeof PlayerSportsView>

/** What the data export holds about it. */
export const PlayerSportExport = PlayerSportView.omit({ listed: true }).extend({ sport: SportId })
