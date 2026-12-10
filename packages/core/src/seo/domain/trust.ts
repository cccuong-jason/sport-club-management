import type {
  FactTrust,
  NoindexReason,
  ObservationField,
  PageRobots,
  VenueStatus,
} from '@scm/contract'
import type { SeoPageRules } from './config'

/*
 * Trust bar and indexing policy (ADR 0043). Pure functions over computed facts; thresholds
 * come from SEO_PAGE_RULES.
 */

const DAY = 86_400_000

export type TrustInput = {
  confidence: number
  supportingSources: number
  conflicting: boolean
}

export const FACT_TRUST_RANK: Record<FactTrust, number> = {
  conflicting: 0,
  single_source: 1,
  corroborated: 2,
  verified: 3,
}

/** The id of a fact in `venue_pages.verified_facts`: `field` or `field:key`. */
export const factId = (field: string, key: string | null) => (key ? `${field}:${key}` : field)

/**
 * The public trust status of one fact. Conflicts win over everything; `verified` means a
 * verifying source (operator, owner, check-in, inquiry) stated this value within the window
 * (decided at recompute, verifiedFactIds).
 */
export function factTrust(f: TrustInput, verified: boolean): FactTrust {
  if (f.conflicting) return 'conflicting'
  if (verified) return 'verified'
  return f.supportingSources >= 2 ? 'corroborated' : 'single_source'
}

export type VerifyingInput = {
  field: ObservationField
  factKey: string
  value: unknown
  observedAt: Date
  /** Is the source a verifying one (venue truth config)? */
  verifying: boolean
}

/**
 * Facts a verifying source confirmed within `verifiedWithinDays`: an observation of that
 * source on the same field and key whose value agrees with the fact (venue truth's
 * tolerance). Sorted ids.
 */
export function verifiedFactIds(
  facts: readonly { field: ObservationField; key: string; value: unknown }[],
  observations: readonly VerifyingInput[],
  now: Date,
  rules: SeoPageRules,
  agree: (field: ObservationField, a: unknown, b: unknown) => boolean,
): string[] {
  const since = now.getTime() - rules.trust.verifiedWithinDays * DAY
  const out = facts
    .filter((f) =>
      observations.some(
        (o) =>
          o.verifying &&
          o.field === f.field &&
          o.factKey === f.key &&
          o.observedAt.getTime() >= since &&
          o.observedAt.getTime() <= now.getTime() &&
          agree(f.field, o.value, f.value),
      ),
    )
    .map((f) => factId(f.field, f.key))
  return [...new Set(out)].sort()
}

/** Facts under the display floor are not part of any payload. */
export const isDisplayed = (f: { confidence: number }, rules: SeoPageRules) =>
  f.confidence >= rules.trust.displayMinConfidence

/**
 * The lowest trust a field needs to appear in JSON-LD; fields not listed never do. Prices
 * need a verification: an unverified price is never stated as a fact to search engines.
 */
export const JSON_LD_MIN_TRUST: Partial<Record<ObservationField, FactTrust>> = {
  name: 'single_source',
  address: 'single_source',
  location: 'single_source',
  phone: 'corroborated',
  website: 'corroborated',
  opening_hours: 'corroborated',
  price: 'verified',
}

/** Identity facts also need a minimum confidence (they are stated without a source). */
const IDENTITY: readonly ObservationField[] = ['name', 'address', 'location']

export function passesJsonLdBar(
  field: ObservationField,
  trust: FactTrust,
  confidence: number,
  rules: SeoPageRules,
): boolean {
  const min = JSON_LD_MIN_TRUST[field]
  if (!min || trust === 'conflicting') return false
  if (FACT_TRUST_RANK[trust] < FACT_TRUST_RANK[min]) return false
  return !IDENTITY.includes(field) || confidence >= rules.trust.jsonLdMinConfidence
}

export type VenueIndexInput = {
  status: VenueStatus
  nameSource: 'observed' | 'generated'
  /** Distinct source families behind the venue, merged members included. */
  independentSources: number
  hasLocation: boolean
  hasAddress: boolean
}

/** Why a venue page is noindex; empty means indexable. Order is stable (contract order). */
export function venueNoindexReasons(v: VenueIndexInput, rules: SeoPageRules): NoindexReason[] {
  const out: NoindexReason[] = []
  if (v.status === 'possibly_closed') out.push('possibly_closed')
  if (v.nameSource === 'generated' && v.independentSources < rules.venue.generatedMinSources) {
    out.push('generated_single_source')
  }
  if (!v.hasLocation && !v.hasAddress) out.push('thin')
  return out
}

export function areaNoindexReasons(
  a: { indexableVenues: number },
  rules: SeoPageRules,
): NoindexReason[] {
  return a.indexableVenues < rules.area.minIndexableVenues ? ['too_few_venues'] : []
}

/** `noindex,follow` for any reason: links on a thin page still help crawlers find the rest. */
export function robotsFor(reasons: readonly NoindexReason[]): PageRobots {
  const index = reasons.length === 0
  return {
    index,
    follow: true,
    content: index ? 'index,follow' : 'noindex,follow',
    reasons: [...reasons],
  }
}
