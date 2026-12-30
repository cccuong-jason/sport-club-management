import { z } from 'zod'
import { Id } from './common'
import { CARD_SPORTS, CardSport } from './player-sports'

/*
 * Strengths (ADR 0074). After a game or a match, a person who played names up to two strengths of up
 * to three people they played with. Nothing low can be said, and nobody learns who said what. The six
 * skills of each sport are listed here once, in their order on the card; the ids are message keys and
 * are never reused for something else.
 */

const IsoInstant = z.iso.datetime({ offset: true })

export const SPORT_SKILLS = {
  football: ['finishing', 'pace', 'passing', 'dribbling', 'stamina', 'defending'],
  futsal: ['ball_control', 'tight_space', 'passing', 'finishing', 'stamina', 'defending'],
  basketball: ['long_shot', 'ball_handling', 'passing', 'jumping', 'stamina', 'defending'],
  volleyball: ['attack', 'jumping', 'block', 'reception', 'stamina', 'serve'],
  badminton: ['smash', 'movement', 'net_drop', 'reflexes', 'stamina', 'serve'],
  tennis: ['serve', 'forehand', 'backhand', 'movement', 'stamina', 'net_play'],
  pickleball: ['volley', 'dink', 'movement', 'serve', 'reflexes', 'smash'],
  table_tennis: ['topspin', 'serve', 'reflexes', 'spin', 'movement', 'block'],
} as const satisfies Record<CardSport, readonly [string, string, string, string, string, string]>
export type SportSkill = (typeof SPORT_SKILLS)[CardSport][number]

export const isSportSkill = (sport: CardSport, skill: string): boolean =>
  (SPORT_SKILLS[sport] as readonly string[]).includes(skill)

/** Every skill id of any sport, each once. */
export const ALL_SKILLS = [
  ...new Set(CARD_SPORTS.flatMap((s) => SPORT_SKILLS[s] as readonly SportSkill[])),
]
export const SkillId = z.enum(ALL_SKILLS as [SportSkill, ...SportSkill[]])

export const STRENGTHS_PER_PERSON = 2

/** The strengths of one person in one game; none takes the choice back. */
export const StrengthPickInput = z
  .object({
    skills: z
      .array(SkillId)
      .max(STRENGTHS_PER_PERSON)
      .refine((s) => new Set(s).size === s.length, 'Skills must be distinct'),
  })
  .strict()
export type StrengthPickInput = z.input<typeof StrengthPickInput>

export const STRENGTH_SOURCES = ['game', 'match'] as const
export const StrengthSource = z.enum(STRENGTH_SOURCES)
export type StrengthSource = z.infer<typeof StrengthSource>

/** Somebody the caller played with. `id` is their place in the game or roster entry, never an account. */
export const StrengthPerson = z.object({
  id: Id,
  displayName: z.string(),
  /** Null in a game without sides. */
  relation: z.enum(['teammate', 'opponent']).nullable(),
  /** What the caller chose for them; empty when nothing. */
  skills: z.array(SkillId),
})
export type StrengthPerson = z.infer<typeof StrengthPerson>

/** Who the caller may choose strengths for after one game or match. */
export const StrengthsToPick = z.object({
  source: StrengthSource,
  id: Id,
  sport: CardSport,
  startsAt: IsoInstant,
  /** Choices can be made or changed now. */
  open: z.boolean(),
  /** Null until it is known who was there. */
  closesAt: IsoInstant.nullable(),
  /** The caller has a player card; without one nothing can be chosen. */
  hasCard: z.boolean(),
  /** How many more people can be chosen. */
  peopleLeft: z.number().int().nonnegative(),
  /** The sport's six skills, in the card's order. */
  skills: z.array(SkillId).length(6),
  people: z.array(StrengthPerson),
})
export type StrengthsToPick = z.infer<typeof StrengthsToPick>

/** Games and matches the caller can choose strengths for now, the one that closes first on top. */
export const OpenStrengthsList = z.object({
  items: z.array(
    z.object({
      source: StrengthSource,
      id: Id,
      /** The club the caller played for; null for a game of individual players. */
      clubId: Id.nullable(),
      sport: CardSport,
      startsAt: IsoInstant,
      closesAt: IsoInstant,
      /** The caller has chosen something for somebody already. */
      started: z.boolean(),
    }),
  ),
})
export type OpenStrengthsList = z.infer<typeof OpenStrengthsList>

const Score = z.number().int().min(50).max(99)

/** The numbers of one sport, only once enough different people chose something. */
export const SportStrengths = z.object({
  sport: CardSport,
  /** The big number: the mean of the best three skills. */
  score: Score,
  skills: z
    .array(
      z.object({
        id: SkillId,
        score: Score,
        /** Nobody chose it yet: the score is where every skill starts, not an opinion. */
        chosen: z.boolean(),
      }),
    )
    .length(6),
})
export type SportStrengths = z.infer<typeof SportStrengths>
