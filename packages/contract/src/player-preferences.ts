import { z } from 'zod'
import { SportId } from './matches'

/*
 * What a player told us suits them (ADR 0064): the sports they play and the level of game they look
 * for. It only orders and filters what they are shown. It is not their level (ADR 0039: a level is
 * earned) and nobody else ever reads it. A position or an area is never part of it (ADR 0062).
 */

/** From a first game (1) to a hard one (4): the four answers of the finder. */
export const SuitLevel = z.number().int().min(1).max(4)

/** How the first questions ended; null while they were neither finished nor put off. */
export const OnboardingOutcome = z.enum(['finished', 'skipped'])
export type OnboardingOutcome = z.infer<typeof OnboardingOutcome>

export const PLAYER_SPORTS_MAX = 12

/** Only what is given changes. */
export const PlayerPreferencesInput = z
  .object({
    sports: z
      .array(SportId)
      .max(PLAYER_SPORTS_MAX)
      .transform((ids) => [...new Set(ids)])
      .optional(),
    suitLevel: SuitLevel.nullable().optional(),
    onboarding: OnboardingOutcome.optional(),
  })
  .strict()
export type PlayerPreferencesInput = z.input<typeof PlayerPreferencesInput>

export const PlayerPreferencesView = z.object({
  sports: z.array(SportId),
  suitLevel: SuitLevel.nullable(),
  onboarding: OnboardingOutcome.nullable(),
  onboardedAt: z.iso.datetime({ offset: true }).nullable(),
})
export type PlayerPreferencesView = z.infer<typeof PlayerPreferencesView>
