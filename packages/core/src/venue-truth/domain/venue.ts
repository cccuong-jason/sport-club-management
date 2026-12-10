import {
  isPreciseLocation,
  type LocationValue,
  type ObservationField,
  type VenueOperatingStatus,
  type VenueStatus,
} from '@scm/contract'
import { DEFAULT_VENUE_TRUTH_CONFIG, isVerifyingSource, type VenueTruthConfig } from './config'
import type { LatLng } from './geo'
import {
  corroborateVenue,
  corroboratedIdentityFamilies,
  venueOrganisations,
  type FieldVerdict,
} from './corroboration'
import type { OrganisationIndex } from './organisations'
import { venueConfidence } from './priority'
import { scoreField } from './scoring'
import { deriveVenueStatus, type VenueStatusReason } from './status'
import type { FieldScore, ScoredObservation } from './types'

export type VenueObservation = ScoredObservation & {
  factKey: string
  /** The stored row id, for evidence references (corroboration). */
  id?: string
  /** LLM judge observations only (ADR 0045): supported, contradicted or outdated. */
  assessment?: string | null
  /** Registry id of the crawl source that produced it (ADR 0048); null for other writers. */
  origin?: string | null
}

/** What a recompute run knows about sources beyond one venue's observations (ADR 0048). */
export type SourceContext = {
  /** Owner groups and site-phone links; without it only sites, brands and mirrors apply. */
  organisations?: OrganisationIndex
  /** Registry sources on probation: their observations neither corroborate nor publish. */
  probationOrigins?: ReadonlySet<string>
}

export type ComputedFact = FieldScore & { field: ObservationField; factKey: string }

export type VenueTruth = {
  facts: ComputedFact[]
  status: VenueStatus
  reasons: VenueStatusReason[]
  /** venueConfidence() over the key facts. */
  confidence: number
  name: string | null
  /**
   * The venue's spot for maps, distance search and check-ins: only a precise pin (ADR 0037).
   * A ward-level geocode stays a fact but never becomes the venue's location.
   */
  location: LatLng | null
  lastVerifyingAt: Date | null
  lastActivityAt: Date | null
  /** Cross-source corroboration per field (ADR 0045). */
  verdicts: FieldVerdict[]
  /**
   * Whether a source off probation witnesses the venue (ADR 0048). A venue only sources on
   * probation know is kept for operators but neither listed nor given a page.
   */
  publishable: boolean
}

/**
 * Does an observation take part in scoring? An LLM judge observation only when it supports
 * its value, and never for `status`: the judge breaks ties between sources, it never decides
 * whether a venue is open (ADR 0045).
 */
export function scoresInTruth(o: Pick<VenueObservation, 'source' | 'field' | 'assessment'>) {
  if (o.source !== 'llm_assessment') return true
  return o.assessment === 'supported' && o.field !== 'status'
}

const maxDate = (dates: Date[]) =>
  dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null

/**
 * Everything derived about one venue from all of its observations: one fact per field
 * and fact key, the venue's trust status and overall confidence, and the cached name and
 * location. Pure; the repository persists the result.
 */
export function computeVenueTruth(
  observations: readonly VenueObservation[],
  state: {
    phoneUnreachableCount: number
    ownerClaimed?: boolean
    closureHints?: boolean
    sources?: SourceContext
  },
  now: Date,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): VenueTruth {
  // Sources on probation (ADR 0048) count only while nothing else knows the venue, and then
  // the venue is not published and nothing is corroborated.
  const probation = state.sources?.probationOrigins
  const onProbation = (o: VenueObservation) =>
    probation !== undefined && o.origin != null && probation.has(o.origin)
  const trusted = observations
    .map((o, i) => ({ ...o, id: o.id ?? `#${i}` }))
    .filter((o) => !onProbation(o))
  const publishable = trusted.some((o) => !cfg.nonWitnessSources.includes(o.source))
  const used = publishable ? trusted : observations
  const orgs = venueOrganisations(used, state.sources?.organisations)

  const groups = new Map<string, VenueObservation[]>()
  for (const o of used) {
    if (!scoresInTruth(o)) continue
    const key = `${o.field}\u0000${o.factKey}`
    const g = groups.get(key)
    if (g) g.push(o)
    else groups.set(key, [o])
  }

  const facts: ComputedFact[] = []
  for (const group of groups.values()) {
    const score = scoreField(group, now, cfg, orgs.orgOf)
    if (score) facts.push({ field: group[0]!.field, factKey: group[0]!.factKey, ...score })
  }
  facts.sort((a, b) =>
    a.field === b.field ? a.factKey.localeCompare(b.factKey) : a.field.localeCompare(b.field),
  )

  const one = (field: ObservationField) => facts.find((f) => f.field === field) ?? null
  const nameFact = one('name')
  const locationFact = one('location')
  const statusFact = one('status')
  const loc = locationFact?.value as LocationValue | undefined

  const lastVerifyingAt = maxDate(
    used.filter((o) => isVerifyingSource(cfg, o.source)).map((o) => o.observedAt),
  )
  // The judge reading old snapshots is not activity at the venue.
  const lastActivityAt = maxDate(
    used.filter((o) => !cfg.nonWitnessSources.includes(o.source)).map((o) => o.observedAt),
  )
  const verdicts = publishable
    ? corroborateVenue(
        trusted,
        now,
        {
          closureFlagged: state.closureHints ?? false,
          organisations: state.sources?.organisations,
        },
        cfg,
      )
    : []
  // Does a verifying source (operator, owner, inquiry...) state the status the fact settled on?
  const verifyingStatus = used
    .filter((o) => o.field === 'status' && isVerifyingSource(cfg, o.source))
    .sort((a, b) => b.observedAt.getTime() - a.observedAt.getTime())[0]

  const { status, reasons } = deriveVenueStatus(
    {
      statusFact: statusFact
        ? {
            value: statusFact.value as VenueOperatingStatus,
            confidence: statusFact.confidence,
            verifying: verifyingStatus?.value === statusFact.value,
          }
        : null,
      closureHints: state.closureHints,
      // Independent families corroborating the name, location or phone may also lift a venue
      // to multi_source (ADR 0045); never to verified.
      identitySources: Math.max(
        (locationFact ?? nameFact)?.supportingSources ?? 0,
        corroboratedIdentityFamilies(verdicts),
      ),
      lastVerifyingAt,
      lastActivityAt,
      phoneUnreachableCount: state.phoneUnreachableCount,
      ownerClaimed: state.ownerClaimed,
    },
    now,
    cfg,
  )

  return {
    facts,
    status,
    reasons,
    confidence: venueConfidence(facts),
    name: typeof nameFact?.value === 'string' ? nameFact.value : null,
    location: loc && isPreciseLocation(loc) ? { lat: loc.lat, lng: loc.lng } : null,
    lastVerifyingAt,
    lastActivityAt,
    verdicts,
    publishable,
  }
}
