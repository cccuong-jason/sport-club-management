import { z } from 'zod'
import { PLAYER_CARD_RULES, type PlayerCardRules } from './rules'

/*
 * Player card rules (ADR 0039) as the config-store module `player_card` (ADR 0044). The
 * repository entry points take `rules: PlayerCardRules` and pass its slices to every domain
 * call; callers pass the config store's value (`playerCardRulesFromJson`). PLAYER_CARD_RULES
 * is only the default of those parameters, for callers that do not pass one.
 */

const count = z.int().min(0).max(1000)
const unit = z.number().min(0).max(1)
const positive = z.number().positive().max(100_000)
const formats = <T extends z.ZodType>(t: T) =>
  z.strictObject({ five_a_side: t, futsal: t, seven_a_side: t, eleven_a_side: t })

export const PlayerCardRulesSchema = z.strictObject({
  roster: z.strictObject({
    formatSize: formats(z.int().min(1).max(30)),
    minPlayed: formats(z.int().min(1).max(30)),
    maxPlayed: formats(z.int().min(1).max(60)),
    // Defaults: rules stored before ADR 0074 do not have these.
    otherSports: z
      .strictObject({ minPlayed: z.int().min(1).max(30), maxPlayed: z.int().min(1).max(60) })
      .default({ ...PLAYER_CARD_RULES.roster.otherSports }),
    maxAbsent: count,
    submitWindowDays: z.int().min(1).max(365),
    autoConfirmHours: z.int().min(1).max(8760).nullable(),
  }),
  reputation: z.strictObject({
    lowSampleCommitments: count,
    punctualGraceMinutes: z.int().min(0).max(240),
  }),
  skill: z.strictObject({
    mu: positive,
    sigma: positive,
    beta: positive,
    tau: z.number().min(0).max(100),
    kappa: z.number().positive().max(1),
    bandEdges: z
      .array(z.number())
      .min(1)
      .max(20)
      .refine((e) => e.every((x, i) => i === 0 || x > e[i - 1]!), {
        params: { rule: 'ascending' },
      }),
    maxSigmaForBand: positive,
    activeDays: z.int().min(1).max(3650),
    publicPercentile: unit,
    minProvincePopulation: count,
  }),
  ratings: z.strictObject({
    windowHours: z.int().min(1).max(8760),
    maxOpponents: z.int().min(0).max(30),
    maxTeammates: z.int().min(0).max(30),
    weights: z.strictObject({ opponent: unit, teammate: unit }),
    newRaterMatches: count,
    newRaterFactor: unit,
    highScore: z.number().min(1).max(5),
    reciprocalMinMatches: count,
    reciprocalPenalty: unit,
    reciprocalFloor: unit,
    groupShare: unit,
    groupMinPartners: count,
    groupPenalty: unit,
    credibilityPriorDeviation: positive,
    credibilityPriorWeight: positive,
    credibilityTolerance: positive,
    credibilityScale: positive,
    credibilityMin: unit,
    priorWeight: positive,
    defaultPrior: z.number().min(1).max(5),
    establishedWeight: positive,
    establishedTeams: count,
    strengthThreshold: z.number().min(1).max(5),
    strengthMargin: z.number().min(0).max(4),
    maxPublicStrengths: z.int().min(0).max(6),
    ownViewMinRaters: count,
  }),
  strengths: z
    .strictObject({
      windowHours: z.int().min(1).max(8760),
      maxPeople: z.int().min(1).max(30),
      // Never below three: with fewer people a number would tell whose choice it was.
      minRaters: z.int().min(3).max(100),
      raterMinPlayed: count,
      batchHour: z.int().min(0).max(23),
      half: positive,
      bigFrom: z.int().min(1).max(6),
    })
    .default({ ...PLAYER_CARD_RULES.strengths }),
  conduct: z.strictObject({ reportWindowDays: z.int().min(1).max(365) }),
})

/** The rules as plain JSON (readonly arrays copied). */
export const PLAYER_CARD_RULES_JSON = JSON.parse(JSON.stringify(PLAYER_CARD_RULES)) as z.infer<
  typeof PlayerCardRulesSchema
>

export type PlayerCardRulesJson = z.infer<typeof PlayerCardRulesSchema>
export const playerCardRulesFromJson = (r: PlayerCardRulesJson): PlayerCardRules => r
