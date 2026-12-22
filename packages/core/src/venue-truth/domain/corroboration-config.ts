import { z } from 'zod'

/*
 * Tunables of cross-source corroboration (ADR 0045), as a Zod schema plus defaults so the
 * configuration registry can validate overrides. Kept apart from corroboration.ts because
 * VenueTruthConfig (config.ts) embeds it.
 */

export const VERIFIED_FIELDS = [
  'existence',
  'status',
  'name',
  'location',
  'phone',
  'pitch_types',
  'price',
  'opening_hours',
  'sport',
] as const
export type VerifiedField = (typeof VERIFIED_FIELDS)[number]

export const FIELD_VERDICTS = ['corroborated', 'single_source', 'conflicting', 'stale'] as const
export type FieldVerdictKind = (typeof FIELD_VERDICTS)[number]

export const JUDGE_ASSESSMENTS = [
  'supported',
  'contradicted',
  'outdated',
  'not_enough_evidence',
] as const
export type JudgeAssessment = (typeof JUDGE_ASSESSMENTS)[number]

const days = z.number().int().min(1).max(3650)

export const CorroborationConfig = z.object({
  /** A witness whose newest statement is older than this no longer counts as current. */
  staleAfterDays: z.object({
    existence: days,
    status: days,
    name: days,
    location: days,
    phone: days,
    pitch_types: days,
    price: days,
    opening_hours: days,
    sport: days,
  }),
  /** Independent families needed for `corroborated`. */
  minFamilies: z.number().int().min(2).max(10),
  /** Sources derived from other sources' evidence: never a witness. */
  derivedSources: z.array(z.string()).max(20),
  /** Evidence entries kept per verdict. */
  maxEvidence: z.number().int().min(1).max(100),
  ruleVersion: z.string().min(1).max(40),
  /** Sites one organisation runs count as one witness (ADR 0048, organisations.ts). */
  organisations: z.object({
    /** Hosts an operator knows one owner runs (WHOIS, about pages); one group per owner. */
    groups: z
      .array(
        z
          .array(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/))
          .min(2)
          .max(50),
      )
      .max(500),
    /** A site phone is printed for at least this many of the host's venues... */
    sitePhoneMinVenues: z.number().int().min(2).max(1000),
    /** ...and at least this share of them. */
    sitePhoneMinShare: z.number().min(0).max(1),
  }),
})
export type CorroborationConfig = z.infer<typeof CorroborationConfig>

export const DEFAULT_CORROBORATION_CONFIG: CorroborationConfig = {
  staleAfterDays: {
    // Inactivity window of venue truth (owner, ADR 0014).
    existence: 365,
    status: 90,
    name: 730,
    location: 1825,
    phone: 365,
    pitch_types: 730,
    // Prices change every season (price half-life is 90 days).
    price: 180,
    opening_hours: 365,
    sport: 730,
  },
  minFamilies: 2,
  derivedSources: ['geocoder', 'llm_assessment'],
  maxEvidence: 12,
  ruleVersion: 'corroboration-v2',
  organisations: { groups: [], sitePhoneMinVenues: 2, sitePhoneMinShare: 0.5 },
}
