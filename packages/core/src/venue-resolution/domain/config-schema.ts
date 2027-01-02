import { z } from 'zod'
import { DEFAULT_MATCHER_CONFIG, type DistanceStep, type MatcherConfig } from './config'

/*
 * The venue matcher's numbers (ADR 0037) as the config-store module `entity_resolution`
 * (ADR 0044). JSON has no Infinity, so the open-ended last distance step is `maxM: null` in the
 * stored form and Infinity in the code's.
 */

const logOdds = z.number().min(-50).max(50)
const metres = z.number().min(0).max(1_000_000)

const stepsSchema = z
  .array(z.strictObject({ maxM: metres.nullable(), logOdds }))
  .min(1)
  .max(20)
  .refine(
    (steps) =>
      steps.every((s, i) => (i === steps.length - 1 ? s.maxM === null : s.maxM !== null)) &&
      steps.every((s, i) => i === 0 || s.maxM === null || s.maxM > steps[i - 1]!.maxM!),
    { params: { rule: 'steps_ascending_open_ended' } },
  )

export const MatcherConfigSchema = z
  .strictObject({
    version: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,39}$/),
    bias: logOdds,
    name: z.strictObject({
      pivot: z.number().min(0).max(1),
      scale: z.number().min(0).max(50),
      floor: logOdds,
      floorWithPhoneNearby: logOdds,
      phoneNearbyM: metres,
      exactBonus: logOdds,
      containedBonus: logOdds,
      numberConflict: logOdds,
      // Added with ADR 0048: versions stored before it take the defaults.
      coarseStrong: z.number().min(0).max(1).default(DEFAULT_MATCHER_CONFIG.name.coarseStrong),
    }),
    phone: z.strictObject({ shared: logOdds, differ: logOdds }),
    website: z.strictObject({ shared: logOdds, differ: logOdds }),
    distance: stepsSchema,
    coarseDistance: stepsSchema,
    pitchTypes: z.strictObject({ disjoint: logOdds, equal: logOdds }),
    ward: z.strictObject({ same: logOdds, different: logOdds }),
    sameStreetAddress: logOdds,
    sameSourceFamily: logOdds,
    pitchCount: z
      .strictObject({ same: logOdds, different: logOdds })
      .default(DEFAULT_MATCHER_CONFIG.pitchCount),
    bands: z.strictObject({ autoMerge: logOdds, review: logOdds, ingestHold: logOdds }),
    vetoes: z.strictObject({
      maxAutoMergeDistanceM: metres,
      requireGeographyOrContact: z
        .boolean()
        .default(DEFAULT_MATCHER_CONFIG.vetoes.requireGeographyOrContact),
      differentSportsMaxM: metres.default(DEFAULT_MATCHER_CONFIG.vetoes.differentSportsMaxM),
    }),
    blocking: z.strictObject({
      cellPrecision: z.int().min(1).max(12),
      coarseCellPrecision: z.int().min(1).max(12),
      maxPhoneBlock: z.int().min(1).max(10_000),
      maxNameBlock: z.int().min(1).max(10_000),
      nameBlockMaxDistanceM: metres,
    }),
  })
  .refine((c) => c.bands.autoMerge > c.bands.review, {
    params: { rule: 'auto_merge_above_review' },
  })

export type MatcherConfigJson = z.infer<typeof MatcherConfigSchema>

const toJsonSteps = (steps: DistanceStep[]) =>
  steps.map((s) => ({ maxM: Number.isFinite(s.maxM) ? s.maxM : null, logOdds: s.logOdds }))
const toRuntimeSteps = (steps: MatcherConfigJson['distance']): DistanceStep[] =>
  steps.map((s) => ({ maxM: s.maxM ?? Number.POSITIVE_INFINITY, logOdds: s.logOdds }))

export function matcherConfigToJson(c: MatcherConfig): MatcherConfigJson {
  return { ...c, distance: toJsonSteps(c.distance), coarseDistance: toJsonSteps(c.coarseDistance) }
}

export function matcherConfigFromJson(c: MatcherConfigJson): MatcherConfig {
  return {
    ...c,
    distance: toRuntimeSteps(c.distance),
    coarseDistance: toRuntimeSteps(c.coarseDistance),
  }
}

export const DEFAULT_MATCHER_CONFIG_JSON: MatcherConfigJson =
  matcherConfigToJson(DEFAULT_MATCHER_CONFIG)
