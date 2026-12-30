import type { PlayerAttribute } from '@scm/contract'

/*
 * Every tunable of the player card (ADR 0039). Thresholds the owner may want to change live
 * here, not in the code that applies them; badges live in config/player-badges.json.
 */

export type MatchFormat = 'five_a_side' | 'seven_a_side' | 'eleven_a_side' | 'futsal'

export const HOUR_MS = 3_600_000
export const DAY_MS = 24 * HOUR_MS

export const PLAYER_CARD_RULES = {
  roster: {
    /** Players on the pitch per side, by format: the team-size reference for skill. */
    formatSize: { five_a_side: 5, futsal: 5, seven_a_side: 7, eleven_a_side: 11 } as Record<
      MatchFormat,
      number
    >,
    /** Fewest `played` entries a roster may list (a side may play short, not with two). */
    minPlayed: { five_a_side: 4, futsal: 4, seven_a_side: 5, eleven_a_side: 8 } as Record<
      MatchFormat,
      number
    >,
    /** Most `played` entries (squad with substitutes): no padding. */
    maxPlayed: { five_a_side: 12, futsal: 12, seven_a_side: 16, eleven_a_side: 25 } as Record<
      MatchFormat,
      number
    >,
    /** The same for a match of any other sport, which has no pitch size: a pair to a squad. */
    otherSports: { minPlayed: 1, maxPlayed: 25 },
    /** Extra entries for no-shows and late cancels. */
    maxAbsent: 10,
    /** A roster may be submitted until this long after the match ends. */
    submitWindowDays: 7,
    /** An undisputed roster confirms itself this long after submission (null: never). */
    autoConfirmHours: 48 as number | null,
  },
  reputation: {
    /** Below this many commitments the show-up rate is marked low sample. */
    lowSampleCommitments: 5,
    /** A check-in at most this long after kick-off is punctual. */
    punctualGraceMinutes: 5,
  },
  skill: {
    mu: 25,
    sigma: 25 / 3,
    beta: 25 / 6,
    tau: 25 / 300,
    /** Floor of the variance shrink factor (Weng-Lin kappa). */
    kappa: 0.0001,
    /** Band edges on mu: below 20 is band 1, from 32 band 5. */
    bandEdges: [20, 24, 28, 32] as readonly number[],
    /** The band is provisional (and never public) above this sigma. */
    maxSigmaForBand: 5,
    /** Active: rated within this many days. */
    activeDays: 180,
    /** The band is public at or above this percentile of the province's active players. */
    publicPercentile: 0.6,
    /** ... and only when the province has at least this many active, established players. */
    minProvincePopulation: 10,
  },
  ratings: {
    windowHours: 72,
    maxOpponents: 3,
    maxTeammates: 3,
    weights: { opponent: 1, teammate: 0.4 },
    /** Raters with fewer confirmed matches than this count `newRaterFactor`. */
    newRaterMatches: 3,
    newRaterFactor: 0.5,
    /** A score of at least this (mean of a rating) counts as "high" for reciprocity. */
    highScore: 4,
    /** From this many mutual high matches on, a pair is down-weighted. */
    reciprocalMinMatches: 2,
    reciprocalPenalty: 0.5,
    reciprocalFloor: 0.1,
    /** A rater whose high ratings mostly go to people who rate them high back. */
    groupShare: 0.6,
    groupMinPartners: 3,
    groupPenalty: 0.5,
    /** Credibility: prior deviation worth `credibilityPriorWeight` scores, mapped to [min, 1]. */
    credibilityPriorDeviation: 0.75,
    credibilityPriorWeight: 4,
    credibilityTolerance: 0.75,
    credibilityScale: 1.5,
    credibilityMin: 0.25,
    /** Shrinkage towards the population mean, worth this many ratings. */
    priorWeight: 5,
    /** Prior mean when there are no ratings at all. */
    defaultPrior: 3,
    /** Established: at least this much weight from at least this many rater teams. */
    establishedWeight: 8,
    establishedTeams: 3,
    /** A public strength: shrunk mean at least this, and this far above the population mean. */
    strengthThreshold: 3.5,
    strengthMargin: 0.25,
    maxPublicStrengths: 3,
    /** The player sees an attribute's value once this many distinct people rated it. */
    ownViewMinRaters: 3,
  },
  /** Strengths (ADR 0074). */
  strengths: {
    /** Choices are open this long after a game, or after both rosters are confirmed. */
    windowHours: 72,
    /** People one player may choose strengths for after one game. */
    maxPeople: 3,
    /** Different people it takes to show a number, and to reveal waiting choices. */
    minRaters: 3,
    /** Choices count once their author has played this often: a throwaway account has not. */
    raterMinPlayed: 2,
    /** Waiting choices are taken in once a day, at this hour in Vietnam. */
    batchHour: 6,
    /** This many different people are half the way from 50 to 99. */
    half: 8,
    /** The big number is the mean of this many best skills. */
    bigFrom: 3,
  },
  conduct: {
    reportWindowDays: 7,
  },
} as const

/** Literal types widened, so tests and callers may pass other values. */
type Widen<T> = T extends number
  ? number
  : T extends string
    ? string
    : T extends boolean
      ? boolean
      : T extends readonly (infer U)[]
        ? readonly Widen<U>[]
        : { readonly [K in keyof T]: Widen<T[K]> }

export type PlayerCardRules = Widen<typeof PLAYER_CARD_RULES>
export type RatingRules = PlayerCardRules['ratings']
export type SkillRules = PlayerCardRules['skill']

export type AttributeScores = Partial<Record<PlayerAttribute, number>>
