import {
  GeneratedNameLabel,
  ProvinceId,
  type ObservationField,
  type SourceKind,
  type VenuePageChangeReason,
  type VenueStatus,
} from '@scm/contract'
import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { venuePages } from '../../db/seo-schema'
import { venueFacts } from '../../db/venue-schema'
import { publishEvent } from '../../notifications/repository/outbox'
import { rowsOf } from '../../venue-truth/repository/tx'
import { SEO_PAGE_RULES, type SeoPageRules } from '../domain/config'
import { placementInputDigest, venuePageDigest } from '../domain/digest'
import { alternativeNames, attributionOf } from '../domain/page-parts'
import {
  factId,
  factTrust,
  isDisplayed,
  venueNoindexReasons,
  verifiedFactIds,
} from '../domain/trust'
import { valuesAgree } from '../../venue-truth/domain/agreement'
import { isVerifyingSource, type VenueTruthConfig } from '../../venue-truth/domain/config'
import { groupIndependent } from '../../venue-truth/domain/independence'
import { syncVenueSlug } from './slugs'

/*
 * The venue_pages row of one venue (ADR 0043), kept in step at the end of every recompute,
 * inside the writer transaction that changed the venue. A change of what the page shows,
 * of its indexing decision or of its slug moves content_changed_at and writes a
 * `venue.page_changed` event to the outbox in the same transaction.
 */

export type VenuePageSyncInput = {
  /** Naming after the recompute (venues columns). */
  name: string
  nameSource: 'observed' | 'generated'
  nameLabel: unknown
  /** Name source before the recompute (the slug was made from it). */
  previousNameSource: string
  status: VenueStatus
  location: { lat: number; lng: number } | null
  /** Every observation of the venue and its merged members (the recompute loaded them). */
  observations: readonly {
    field: ObservationField
    factKey: string
    value: unknown
    source: SourceKind
    observedAt: Date
  }[]
  /** Venue truth's config: which sources verify, and when two values agree. */
  truthConfig: VenueTruthConfig
}

export type VenuePageSync = {
  slug: string
  previousSlug: string | null
  digest: string
  indexable: boolean
  reasons: VenuePageChangeReason[]
}

type FactRow = {
  field: ObservationField
  key: string
  value: unknown
  confidence: number
  lastVerifiedAt: Date | null
  supportingSources: number
  conflicting: boolean
}

/** Facts of a venue as stored (the recompute has just written them). */
export async function loadFacts(tx: Tx, venueId: string): Promise<FactRow[]> {
  return tx
    .select({
      field: venueFacts.field,
      key: venueFacts.factKey,
      value: venueFacts.value,
      confidence: venueFacts.confidence,
      lastVerifiedAt: venueFacts.lastVerifiedAt,
      supportingSources: venueFacts.supportingSources,
      conflicting: venueFacts.conflicting,
    })
    .from(venueFacts)
    .where(eq(venueFacts.venueId, venueId))
}

/**
 * References of a venue and of the venues merged into it. A kind of source that is on probation
 * altogether (Overture, ADR 0073) adds nothing to the page, so it is neither credited nor counted.
 */
export async function loadReferences(tx: Tx, venueId: string) {
  return rowsOf<{ source: SourceKind; source_ref: string; source_family: string }>(
    await tx.execute(sql`
      select s.source::text as source, s.source_ref, s.source_family
      from venue_sources s join venues v on v.id = s.venue_id
      where (v.id = ${venueId} or v.merged_into_id = ${venueId})
        and not (
          exists (select 1 from crawl_sources c
            where c.candidate_source = s.source::text and c.trust = 'probation')
          and not exists (select 1 from crawl_sources c
            where c.candidate_source = s.source::text and c.trust <> 'probation'))
      order by s.source, s.source_ref`),
  )
}

/** How many references are independent of each other (an Overture record of a Facebook page is not). */
export const independentReferences = (
  refs: readonly { source: SourceKind; source_ref: string }[],
) => groupIndependent(refs.map((r) => ({ source: r.source, sourceRef: r.source_ref }))).length

export async function syncVenuePage(
  tx: Tx,
  venueId: string,
  input: VenuePageSyncInput,
  now: Date,
  rules: SeoPageRules = SEO_PAGE_RULES,
): Promise<VenuePageSync> {
  const { slug, previousSlug } = await syncVenueSlug(
    tx,
    venueId,
    {
      name: input.name,
      nameSource: input.nameSource,
      previousNameSource: input.previousNameSource,
    },
    now,
    rules,
  )
  const facts = await loadFacts(tx, venueId)
  const refs = await loadReferences(tx, venueId)
  const verifiedFacts = verifiedFactIds(
    facts,
    input.observations.map((o) => ({
      field: o.field,
      factKey: o.factKey,
      value: o.value,
      observedAt: o.observedAt,
      verifying: isVerifyingSource(input.truthConfig, o.source),
    })),
    now,
    rules,
    (field, a, b) => valuesAgree(field, a, b, input.truthConfig),
  )
  const verified = new Set(verifiedFacts)
  const shown = facts
    .filter((f) => isDisplayed(f, rules))
    .map((f) => ({ ...f, trust: factTrust(f, verified.has(factId(f.field, f.key))) }))
  const sources = attributionOf(refs.map((r) => ({ source: r.source, sourceRef: r.source_ref })))
  const alt =
    input.nameSource === 'observed'
      ? alternativeNames(
          input.name,
          input.observations.filter((o) => o.field === 'name').map((o) => o.value),
        )
      : []
  const label = GeneratedNameLabel.safeParse(input.nameLabel)
  const digest = venuePageDigest({
    slug,
    name: input.name,
    nameSource: input.nameSource,
    nameLabel: input.nameSource === 'generated' && label.success ? label.data : null,
    status: input.status,
    location: input.location,
    facts: shown.map((f) => ({
      field: f.field,
      key: f.key,
      value: f.value,
      trust: f.trust,
      lastVerifiedAt: f.lastVerifiedAt,
    })),
    sources: sources.map((s) => ({ source: s.source, count: s.count })),
    alternativeNames: alt,
  })
  const independentSources = independentReferences(refs)
  const address = facts.find((f) => f.field === 'address')?.value
  const location = facts.find((f) => f.field === 'location')?.value
  const noindex = venueNoindexReasons(
    {
      status: input.status,
      nameSource: input.nameSource,
      independentSources,
      hasLocation: input.location !== null || location !== undefined,
      hasAddress: typeof address === 'string' && address.trim().length > 0,
    },
    rules,
  )
  const indexable = noindex.length === 0
  const placementInput = placementInputDigest(address, location)

  const [before] = await tx
    .select({
      digest: venuePages.digest,
      indexable: venuePages.indexable,
      reasons: venuePages.noindexReasons,
      contentChangedAt: venuePages.contentChangedAt,
      provinceId: venuePages.provinceId,
      wardSlug: venuePages.wardSlug,
    })
    .from(venuePages)
    .where(eq(venuePages.venueId, venueId))
    .for('update')

  const reasons: VenuePageChangeReason[] = []
  if (!before) reasons.push('created')
  else {
    if (previousSlug) reasons.push('slug')
    if (before.digest !== digest) reasons.push('content')
    if (before.indexable !== indexable || before.reasons.join(',') !== noindex.join(',')) {
      reasons.push('indexing')
    }
  }
  const changedAt = reasons.length > 0 ? now : before!.contentChangedAt
  const row = {
    digest,
    contentChangedAt: changedAt,
    indexable,
    noindexReasons: noindex,
    alternativeNames: alt,
    verifiedFacts,
    independentSources,
    placementInput,
    updatedAt: now,
  }
  await tx
    .insert(venuePages)
    .values({ venueId, ...row })
    .onConflictDoUpdate({ target: venuePages.venueId, set: row })

  if (reasons.length > 0) {
    await publishEvent(tx, {
      code: 'venue.page_changed',
      params: {
        venueId,
        slug,
        previousSlug,
        reasons,
        areas: before ? pageAreas(before.provinceId, before.wardSlug) : [],
      },
      audienceClubIds: [],
      subject: { type: 'venue', id: venueId },
      dedupeKey: `venue.page_changed:${venueId}:${now.toISOString()}:${digest.slice(0, 16)}`,
      occurredAt: now,
      actorUserId: null,
    })
  }
  return { slug, previousSlug, digest, indexable, reasons }
}

/** The area of a page event, when the stored province id is a current one. */
export function pageAreas(provinceId: string | null, wardSlug: string | null) {
  const p = ProvinceId.safeParse(provinceId)
  return p.success ? [{ provinceId: p.data, wardSlug }] : []
}

/**
 * A venue was merged into another one: its page row goes (the survivor's recompute rewrites
 * the survivor's), and a `venue.merged` event tells the consumer to revalidate the old URL.
 * Members of the member lost their rows when they were merged themselves.
 */
export async function onVenueMerged(
  tx: Tx,
  memberId: string,
  intoVenueId: string,
  now: Date,
): Promise<void> {
  const rows = rowsOf<{
    slug: string
    into_slug: string
    province_id: string | null
    ward_slug: string | null
  }>(
    await tx.execute(sql`
      select m.slug, i.slug as into_slug, p.province_id, p.ward_slug
      from venues m join venues i on i.id = ${intoVenueId}
      left join venue_pages p on p.venue_id = m.id
      where m.id = ${memberId}`),
  )
  const r = rows[0]
  if (!r) return
  await tx.delete(venuePages).where(eq(venuePages.venueId, memberId))
  await publishEvent(tx, {
    code: 'venue.merged',
    params: {
      venueId: memberId,
      slug: r.slug,
      intoVenueId,
      intoSlug: r.into_slug,
      areas: pageAreas(r.province_id, r.ward_slug),
    },
    audienceClubIds: [],
    subject: { type: 'venue', id: memberId },
    dedupeKey: `venue.merged:${memberId}:${intoVenueId}:${now.toISOString()}`,
    occurredAt: now,
    actorUserId: null,
  })
}
