import { z } from 'zod'

/*
 * Tunables of the SEO data layer (ADR 0043), as a Zod schema plus defaults, so the config
 * registry (round 7, task W) can plug them in. Thresholds are starting values (open question
 * in the ADR).
 */

const Fraction = z.number().min(0).max(1)

export const SeoPageRulesSchema = z.object({
  slug: z.object({
    /** A real name may replace a real name's slug only after the slug is this old. */
    renameCooldownDays: z.number().int().min(0).max(3650),
    /** Characters of the name part of a slug (the whole slug stays <= 120). */
    nameMaxLength: z.number().int().min(10).max(80),
  }),
  venue: z.object({
    /** A generated-label venue needs this many independent source families to be indexed. */
    generatedMinSources: z.number().int().min(1).max(10),
  }),
  area: z.object({
    /** An area page is indexed only with at least this many indexable venues. */
    minIndexableVenues: z.number().int().min(1).max(100),
    pageSize: z.number().int().min(5).max(100),
    nearbyLimit: z.number().int().min(0).max(30),
  }),
  nearby: z.object({
    radiusM: z.number().int().min(100).max(50_000),
    limit: z.number().int().min(0).max(30),
  }),
  trust: z.object({
    /** Facts under this confidence are left out of page payloads. */
    displayMinConfidence: Fraction,
    /** Identity facts (name, address, geo) in JSON-LD need this confidence at least. */
    jsonLdMinConfidence: Fraction,
    /** Days a verification keeps a fact `verified` (venue truth's window, ADR 0014). */
    verifiedWithinDays: z.number().int().min(1).max(3650),
  }),
  sitemap: z.object({
    /** <url> entries per file (each venue has one per locale); the protocol allows 50,000. */
    maxUrlsPerFile: z.number().int().min(2).max(50_000),
  }),
})
export type SeoPageRules = z.infer<typeof SeoPageRulesSchema>

export const SEO_PAGE_RULES: SeoPageRules = SeoPageRulesSchema.parse({
  slug: { renameCooldownDays: 7, nameMaxLength: 60 },
  venue: { generatedMinSources: 2 },
  area: { minIndexableVenues: 3, pageSize: 30, nearbyLimit: 8 },
  nearby: { radiusM: 10_000, limit: 8 },
  trust: { displayMinConfidence: 0.2, jsonLdMinConfidence: 0.4, verifiedWithinDays: 90 },
  sitemap: { maxUrlsPerFile: 50_000 },
})
