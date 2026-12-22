import { createHash } from 'node:crypto'
import { isPreciseLocation, locationValue, type PitchType, type PriceValue } from '@scm/contract'
import { and, eq, getTableColumns, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { seoAreas, venuePages } from '../../db/seo-schema'
import { publishEvent } from '../../notifications/repository/outbox'
import { isFootball, sportOfPrice } from '../../venue-truth/domain/sports'
import { isFootballVenueSql } from '../../venue-truth/repository/sports'
import { rowsOf, withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import { aggregateAreas, type AreaVenueInput } from '../domain/areas'
import { SEO_PAGE_RULES, type SeoPageRules } from '../domain/config'
import { placementColumns, type AreaClassifier } from '../domain/placement'
import { factId, factTrust, isDisplayed } from '../domain/trust'
import { onVenueMerged, pageAreas } from './pages'

/*
 * seo_pages_refresh (ADR 0043), as scm_venue_writer:
 *   1. prune page rows of venues merged since (a merge normally does it at once);
 *   2. place venues whose address or pin changed (placement_input <> placed_input), in
 *      batches, with the worker's AreaClassifier; a new placement moves the page's change
 *      time and writes `venue.page_changed` (reason placement) for the old and new areas.
 *      A classifier with a version stores sha256(placement_input + "\n" + version) instead
 *      (ADR 0047): a new version (new outlines, a new mapping) places every venue once;
 *   3. rebuild seo_areas from every placed live venue in one transaction; an area whose
 *      digest changed gets a new change time, areas left without venues are removed.
 */

export const SEO_REFRESH_ACTOR: VenueActor = { kind: 'service', id: 'seo-pages-refresh' }

export type SeoRefreshResult = {
  pruned: number
  placed: number
  placementChanged: number
  areas: number
  areasChanged: number
  areasRemoved: number
}

export type SeoRefreshOptions = {
  classifier: AreaClassifier
  now?: Date
  rules?: SeoPageRules
  batchSize?: number
  actor?: VenueActor
}

type DueRow = {
  venue_id: string
  slug: string
  placement_input: string
  province_id: string | null
  province_basis: string | null
  ward_slug: string | null
  ward_name: string | null
  ward_basis: string | null
}

/** What placed_input holds once a venue is placed: the input, or its hash with the version. */
export function placedInputOf(placementInput: string, version: string | undefined): string {
  return version
    ? createHash('sha256').update(`${placementInput}\n${version}`, 'utf8').digest('hex')
    : placementInput
}

export async function refreshSeoPages(
  db: Database,
  o: SeoRefreshOptions,
): Promise<SeoRefreshResult> {
  const now = o.now ?? new Date()
  const rules = o.rules ?? SEO_PAGE_RULES
  const actor = o.actor ?? SEO_REFRESH_ACTOR
  const batchSize = o.batchSize ?? 500
  const result: SeoRefreshResult = {
    pruned: 0,
    placed: 0,
    placementChanged: 0,
    areas: 0,
    areasChanged: 0,
    areasRemoved: 0,
  }

  result.pruned = await withVenueWriter(db, actor, async (tx) => {
    const merged = rowsOf<{ venue_id: string; into: string }>(
      await tx.execute(sql`
        select p.venue_id, v.merged_into_id as into from venue_pages p
        join venues v on v.id = p.venue_id where v.merged_into_id is not null
        order by p.venue_id`),
    )
    for (const m of merged) await onVenueMerged(tx, m.venue_id, m.into, now)
    return merged.length
  })

  const version = o.classifier.version
  // Same formula as placedInputOf, in SQL.
  const placedNow = version
    ? sql`encode(sha256(convert_to(p.placement_input || ${`\n${version}`}, 'UTF8')), 'hex')`
    : sql`p.placement_input`
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const cursor = after
    const n = await withVenueWriter(db, actor, async (tx) => {
      const due = rowsOf<DueRow>(
        await tx.execute(sql`
          select p.venue_id, v.slug, p.placement_input, p.province_id, p.province_basis,
            p.ward_slug, p.ward_name, p.ward_basis
          from venue_pages p join venues v on v.id = p.venue_id
          where p.placed_input is distinct from ${placedNow}
            and v.merged_into_id is null and p.venue_id > ${cursor}::uuid
          order by p.venue_id
          limit ${batchSize}
          for update of p`),
      )
      if (due.length === 0) return 0
      const facts = rowsOf<{ venue_id: string; field: string; value: unknown }>(
        await tx.execute(sql`
          select venue_id, field::text as field, value from venue_facts
          where venue_id in (${sql.join(
            due.map((d) => sql`${d.venue_id}::uuid`),
            sql`, `,
          )}) and field::text in ('address', 'location')`),
      )
      for (const d of due) {
        const address = facts.find((f) => f.venue_id === d.venue_id && f.field === 'address')
        const pin = facts.find((f) => f.venue_id === d.venue_id && f.field === 'location')
        const next = placementColumns(
          o.classifier.placeOf({
            address: typeof address?.value === 'string' ? address.value : null,
            location: locationInput(pin?.value),
          }),
        )
        const changed =
          next.provinceId !== d.province_id ||
          next.provinceBasis !== d.province_basis ||
          next.wardSlug !== d.ward_slug ||
          next.wardName !== d.ward_name
        await tx
          .update(venuePages)
          .set({
            ...next,
            placedInput: placedInputOf(d.placement_input, version),
            ...(changed ? { contentChangedAt: now } : {}),
            updatedAt: now,
          })
          .where(eq(venuePages.venueId, d.venue_id))
        result.placed++
        if (!changed) continue
        result.placementChanged++
        const areas = [
          ...pageAreas(d.province_id, d.ward_slug),
          ...pageAreas(next.provinceId, next.wardSlug),
        ].filter(
          (a, i, all) =>
            all.findIndex((b) => b.provinceId === a.provinceId && b.wardSlug === a.wardSlug) === i,
        )
        await publishEvent(tx, {
          code: 'venue.page_changed',
          params: {
            venueId: d.venue_id,
            slug: d.slug,
            previousSlug: null,
            reasons: ['placement'],
            areas,
          },
          audienceClubIds: [],
          subject: { type: 'venue', id: d.venue_id },
          dedupeKey: `venue.page_changed:${d.venue_id}:${now.toISOString()}:placement`,
          occurredAt: now,
          actorUserId: null,
        })
      }
      after = due[due.length - 1]!.venue_id
      return due.length
    })
    if (n < batchSize) break
  }

  const areas = await withVenueWriter(db, actor, (tx) => rebuildAreas(tx, now, rules))
  Object.assign(result, areas)
  return result
}

/** Rebuilds seo_areas from the placed live venues, in the caller's transaction. */
export async function rebuildAreas(
  tx: Tx,
  now: Date,
  rules: SeoPageRules,
): Promise<Pick<SeoRefreshResult, 'areas' | 'areasChanged' | 'areasRemoved'>> {
  const placed = rowsOf<{
    venue_id: string
    province_id: string
    ward_slug: string | null
    ward_name: string | null
    indexable: boolean
    digest: string
    verified_facts: string[]
    lat: number | null
    lng: number | null
  }>(
    await tx.execute(sql`
      select p.venue_id, p.province_id, p.ward_slug, p.ward_name, p.indexable, p.digest,
        p.verified_facts,
        ST_Y(v.location::geometry) as lat, ST_X(v.location::geometry) as lng
      from venue_pages p join venues v on v.id = p.venue_id
      where v.merged_into_id is null and v.publishable and p.province_id is not null
        -- The area pages are about football pitches (ADR 0058).
        and ${isFootballVenueSql(sql`v.id`)}
      order by p.venue_id`),
  )
  const facts = rowsOf<{
    venue_id: string
    field: string
    fact_key: string
    value: unknown
    confidence: number
    supporting_sources: number
    conflicting: boolean
  }>(
    await tx.execute(sql`
      select f.venue_id, f.field::text as field, f.fact_key, f.value, f.confidence,
        f.supporting_sources, f.conflicting
      from venue_facts f join venue_pages p on p.venue_id = f.venue_id
      join venues v on v.id = f.venue_id
      where v.merged_into_id is null and v.publishable and p.province_id is not null
        and f.field::text in ('pitch_types', 'price') and not f.conflicting`),
  )
  const verifiedOf = new Map(placed.map((p) => [p.venue_id, new Set(p.verified_facts ?? [])]))
  const byVenue = new Map<string, { pitch: Set<PitchType>; price: AreaVenueInput['hourPrice'] }>()
  for (const f of facts) {
    const t = {
      confidence: Number(f.confidence),
      supportingSources: Number(f.supporting_sources),
      conflicting: f.conflicting,
    }
    if (!isDisplayed(t, rules)) continue
    const e = byVenue.get(f.venue_id) ?? { pitch: new Set<PitchType>(), price: null }
    if (f.field === 'pitch_types' && Array.isArray(f.value)) {
      for (const p of f.value) if (isPitch(p)) e.pitch.add(p)
    } else if (f.field === 'price' && isFootball(sportOfPrice(f.value))) {
      const p = f.value as Partial<PriceValue>
      if (isPitch(p.pitchType)) e.pitch.add(p.pitchType)
      if (
        p.unit === 'hour' &&
        typeof p.amountVnd === 'number' &&
        Number.isSafeInteger(p.amountVnd)
      ) {
        if (!e.price || p.amountVnd < e.price.amountVnd) {
          const verified = verifiedOf.get(f.venue_id)?.has(factId('price', f.fact_key)) ?? false
          e.price = { amountVnd: p.amountVnd, verified: factTrust(t, verified) === 'verified' }
        }
      }
    }
    byVenue.set(f.venue_id, e)
  }
  const aggregates = aggregateAreas(
    placed.map((p) => ({
      venueId: p.venue_id,
      provinceId: p.province_id,
      wardSlug: p.ward_slug,
      wardName: p.ward_name,
      indexable: p.indexable,
      digest: p.digest,
      location:
        p.lat === null || p.lng === null ? null : { lat: Number(p.lat), lng: Number(p.lng) },
      pitchTypes: byVenue.get(p.venue_id)?.pitch ?? new Set<PitchType>(),
      hourPrice: byVenue.get(p.venue_id)?.price ?? null,
    })),
    rules,
  )
  const existing = await tx
    .select({
      provinceId: seoAreas.provinceId,
      wardSlug: seoAreas.wardSlug,
      digest: seoAreas.digest,
      contentChangedAt: seoAreas.contentChangedAt,
    })
    .from(seoAreas)
  const before = new Map(existing.map((e) => [`${e.provinceId}/${e.wardSlug}`, e]))
  let changed = 0
  const rows = aggregates.map((a) => {
    const old = before.get(`${a.provinceId}/${a.wardSlug}`)
    before.delete(`${a.provinceId}/${a.wardSlug}`)
    const isNew = !old || old.digest !== a.digest
    if (isNew) changed++
    return { ...a, contentChangedAt: isNew ? now : old.contentChangedAt, refreshedAt: now }
  })
  for (let i = 0; i < rows.length; i += 500) {
    await tx
      .insert(seoAreas)
      .values(rows.slice(i, i + 500))
      .onConflictDoUpdate({
        target: [seoAreas.provinceId, seoAreas.wardSlug],
        set: Object.fromEntries(
          Object.entries(getTableColumns(seoAreas))
            .filter(([k]) => k !== 'provinceId' && k !== 'wardSlug')
            .map(([k, col]) => [k, sql.raw(`excluded.${col.name}`)]),
        ),
      })
  }
  for (const gone of before.values()) {
    await tx
      .delete(seoAreas)
      .where(and(eq(seoAreas.provinceId, gone.provinceId), eq(seoAreas.wardSlug, gone.wardSlug)))
  }
  return { areas: rows.length, areasChanged: changed, areasRemoved: before.size }
}

/** The location fact as the classifier reads it, with its precision (contract isPreciseLocation). */
function locationInput(value: unknown) {
  const v = value as { lat?: unknown; lng?: unknown } | undefined
  if (!v || typeof v.lat !== 'number' || typeof v.lng !== 'number') return null
  // An older or partial value: a pin without precision details places a province only.
  const full = locationValue.safeParse(value)
  if (!full.success) return { lat: v.lat, lng: v.lng, accuracyM: null, precise: false }
  return {
    lat: full.data.lat,
    lng: full.data.lng,
    accuracyM: full.data.accuracyM,
    precise: isPreciseLocation(full.data),
  }
}

const PITCHES: readonly string[] = ['5', '7', '11', 'other']
const isPitch = (p: unknown): p is PitchType => typeof p === 'string' && PITCHES.includes(p)
