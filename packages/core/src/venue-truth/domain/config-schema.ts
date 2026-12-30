import { z } from 'zod'
import { observationField, sourceKind } from '@scm/contract'
import { DEFAULT_VENUE_TRUTH_CONFIG, type ClosureConfig, type VenueTruthConfig } from './config'
import { CorroborationConfig } from './corroboration-config'

/*
 * Venue truth tunables as config-store modules (ADR 0044): `venue_truth` (everything except
 * the closure rule) and `venue_closure` (ADR 0040). Strict: an unknown key is an error.
 */

const unit = z.number().min(0).max(1)
const positive = z.number().positive().max(100_000)

export const ClosureConfigSchema = z.strictObject({
  windowDays: z.int().min(1).max(3650),
  minWitnessWeight: z.number().positive().max(10),
  notSeenWeight: unit,
  ruleVersion: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,39}$/),
})

export type VenueTruthTunables = Omit<VenueTruthConfig, 'closure'>

export const VenueTruthTunablesSchema = z.strictObject({
  sourcePriors: z.record(sourceKind, unit),
  sourceFieldPriors: z.partialRecord(sourceKind, z.partialRecord(observationField, unit)),
  halfLifeDays: z.record(observationField, positive),
  verifyingSources: z.array(sourceKind).max(sourceKind.options.length),
  // Sources that never count as a witness (ADR 0045): the LLM judge's assessments.
  nonWitnessSources: z.array(sourceKind).max(sourceKind.options.length),
  // Sources that only fill what no other source states (ADR 0073).
  fillOnlySources: z.array(sourceKind).max(sourceKind.options.length),
  verifiedWithinDays: z.int().min(1).max(3650),
  inactiveAfterDays: z.int().min(1).max(3650),
  unreachableLimit: z.int().min(1).max(100),
  closedStatusMinConfidence: unit,
  multiSourceMin: z.int().min(1).max(20),
  conflictRatio: unit,
  conflictFloor: unit,
  rivalPenalty: unit,
  agreement: z.strictObject({
    locationM: positive,
    nameSimilarity: unit,
    addressSimilarity: unit,
    priceRelative: unit,
    priceAbsoluteVnd: z.int().min(0).max(10_000_000),
    hoursOverlap: unit,
  }),
  resolution: z.strictObject({ searchRadiusM: positive }),
  // Cross-source corroboration (ADR 0045).
  corroboration: CorroborationConfig,
})

const { closure: DEFAULT_CLOSURE, ...truthTunables } = DEFAULT_VENUE_TRUTH_CONFIG

export const DEFAULT_VENUE_TRUTH_TUNABLES: VenueTruthTunables = truthTunables
export const DEFAULT_CLOSURE_CONFIG: ClosureConfig = DEFAULT_CLOSURE

/** The config the recompute and the closure evaluation take, from the two modules. */
export const venueTruthConfigOf = (
  tunables: VenueTruthTunables,
  closure: ClosureConfig,
): VenueTruthConfig => ({ ...tunables, closure })
