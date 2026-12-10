import { z } from 'zod'
import { VenueStatus } from '@scm/contract'
import { DEFAULT_DISCOVERY_CONFIG, type DiscoveryConfig } from './config'

/* Discovery tunables as the config-store module `discovery` (ADR 0044). */

const unit = z.number().min(0).max(1)
const positive = z.number().positive().max(10_000_000)

/** Weights of a score's parts must add up to 1 (the score stays in 0..1). */
const weights = <K extends string>(keys: readonly K[]) =>
  z
    .strictObject(Object.fromEntries(keys.map((k) => [k, unit])) as Record<K, typeof unit>)
    .refine((w) => Math.abs((Object.values(w) as number[]).reduce((a, b) => a + b, 0) - 1) < 1e-9, {
      params: { rule: 'weights_sum_to_one' },
    })

export const DiscoveryConfigSchema = z.strictObject({
  venue: z.strictObject({
    weights: weights(['distance', 'trust', 'freshness', 'completeness'] as const),
    distanceHalfM: positive,
    statusMix: unit,
    statusWeight: z.record(VenueStatus, unit),
    freshnessHalfLifeDays: positive,
  }),
  opponent: z.strictObject({
    weights: weights(['level', 'distance', 'reliability', 'activity'] as const),
    levelGapZero: positive,
    levelMatchMaxGap: positive,
    nearbyM: positive,
    reliabilityMinMatches: z.int().min(0).max(1000),
    unknownReliability: unit,
    reliableMaxNoShowRate: unit,
    reliableMaxLateCancelRate: unit,
    excludeNoShowRate: unit,
    activityHalfLifeDays: positive,
    recentlyActiveDays: z.int().min(1).max(3650),
    inactiveDays: z.int().min(1).max(3650),
    candidatePool: z.int().min(1).max(5000),
    unpaidPenalty: z.strictObject({ base: unit, perExtra: unit, perWeek: unit, max: unit }),
  }),
  levelIntervalK: z.number().positive().max(10),
  minFactConfidence: unit,
}) satisfies z.ZodType<DiscoveryConfig>

export { DEFAULT_DISCOVERY_CONFIG }
