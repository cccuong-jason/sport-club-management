import {
  GeneratedNameLabel,
  type PriceValue,
  type SourceKind,
  type VenueDetail,
  type VenueListQuery,
  type VenueListResponse,
  type VenueNameSource,
  type VenueStatus,
  type VenueSummary,
} from '@scm/contract'
import { asc, count, eq, or, sql, type SQL } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { venueFacts, venueSources, venues } from '../../db/venue-schema'
import { DomainError } from '../../domain/context'
import { notFound } from '../../repositories/guards'
import { sportOfPrice, venueSportInfo, venueSportsOf } from '../domain/sports'
import { venueDistricts } from './districts'
import { offersSportSql } from './sports'
import { factsOf } from './truth'
import { iso, rowsOf, withVenueReader } from './tx'

type Cursor = { k: 'near'; d: number; id: string } | { k: 'box'; s: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function encodeCursor(c: Cursor) {
  return Buffer.from(JSON.stringify(c)).toString('base64url')
}

function decodeCursor(raw: string, kind: Cursor['k']): Cursor {
  const bad = () => new DomainError('validation_failed', 'Invalid cursor')
  let c: unknown
  try {
    c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    throw bad()
  }
  if (!c || typeof c !== 'object' || (c as Cursor).k !== kind) throw bad()
  if (kind === 'near') {
    const n = c as { d?: unknown; id?: unknown }
    if (typeof n.d !== 'number' || typeof n.id !== 'string' || !UUID.test(n.id)) throw bad()
    return { k: 'near', d: n.d, id: n.id }
  }
  const b = c as { s?: unknown }
  if (typeof b.s !== 'string') throw bad()
  return { k: 'box', s: b.s }
}

type Row = {
  id: string
  slug: string
  name: string
  name_source: string
  name_label: unknown
  status: VenueStatus
  confidence: number
  last_verified_at: Date | string | null
  lat: number | null
  lng: number | null
  dist: number | null
}

/**
 * Public venue search: near a point (sorted by distance) or inside a box (sorted by slug),
 * with optional pitch type, status and price filters. Keyset pagination with an opaque
 * cursor. Venues without a known location are not listed.
 */
export async function listVenues(db: Database, q: VenueListQuery): Promise<VenueListResponse> {
  const near = q.lat !== undefined && q.lng !== undefined
  const limit = q.limit ?? 20
  const point = near
    ? sql`ST_SetSRID(ST_MakePoint(${q.lng}::float8, ${q.lat}::float8), 4326)::geography`
    : null
  const dist = point ? sql`ST_Distance(v.location, ${point})` : sql`null::float8`

  // Merged venues are shown through their canonical venue only (ADR 0037).
  const where: SQL[] = [sql`v.location is not null`, sql`v.merged_into_id is null`]
  if (point) {
    where.push(sql`ST_DWithin(v.location, ${point}, ${q.radiusM ?? 5000}::float8)`)
  } else {
    const env = sql`ST_MakeEnvelope(${q.minLng}::float8, ${q.minLat}::float8, ${q.maxLng}::float8, ${q.maxLat}::float8, 4326)`
    where.push(sql`v.location && ${env}::geography`)
    where.push(sql`ST_Intersects(v.location::geometry, ${env})`)
  }
  if (q.status) where.push(sql`v.status = ${q.status}`)
  if (q.sport) where.push(offersSportSql(sql`v.id`, q.sport))
  if (q.pitchType) {
    where.push(sql`exists (select 1 from venue_facts f where f.venue_id = v.id and (
      (f.field = 'pitch_types' and f.value @> ${JSON.stringify([q.pitchType])}::jsonb)
      or (f.field = 'price' and f.value->>'pitchType' = ${q.pitchType})))`)
  }
  if (q.priceMinVnd !== undefined || q.priceMaxVnd !== undefined) {
    const pitch = q.pitchType ? sql`and f.value->>'pitchType' = ${q.pitchType}` : sql``
    const sport = q.sport ? sql`and coalesce(f.value->>'sport', 'football') = ${q.sport}` : sql``
    where.push(sql`exists (select 1 from venue_facts f where f.venue_id = v.id and f.field = 'price'
      and (f.value->>'amountVnd')::bigint between ${q.priceMinVnd ?? 0}::bigint and ${q.priceMaxVnd ?? Number.MAX_SAFE_INTEGER}::bigint ${pitch} ${sport})`)
  }
  if (q.cursor) {
    const c = decodeCursor(q.cursor, near ? 'near' : 'box')
    where.push(
      c.k === 'near'
        ? sql`(${dist}, v.id) > (${c.d}::float8, ${c.id}::uuid)`
        : sql`v.slug > ${c.s}`,
    )
  }
  const order = near ? sql`order by dist, v.id` : sql`order by v.slug`

  return withVenueReader(db, async (tx) => {
    const rows = rowsOf<Row>(
      await tx.execute(sql`
        select v.id, v.slug, v.display_name as name, v.name_source, v.name_label, v.status,
          v.confidence, v.last_verified_at, ST_Y(v.location::geometry) as lat, ST_X(v.location::geometry) as lng, ${dist} as dist
        from venues v
        where ${sql.join(where, sql` and `)}
        ${order}
        limit ${limit + 1}`),
    )
    const page = rows.slice(0, limit)
    const facts = await factsOf(
      tx,
      page.map((r) => r.id),
      ['pitch_types', 'price', 'sport'],
    )
    const districts = await venueDistricts(
      tx,
      page.map((r) => r.id),
    )
    const items: VenueSummary[] = page.map((r) => {
      const mine = facts.filter((f) => f.venueId === r.id)
      const pitchTypes = new Set<string>()
      let priceFrom: VenueSummary['priceFrom'] = null
      for (const f of mine) {
        if (f.field === 'pitch_types' && Array.isArray(f.value)) {
          for (const p of f.value) pitchTypes.add(String(p))
        }
        if (f.field === 'price') {
          const p = f.value as PriceValue
          const sport = sportOfPrice(p)
          if (sport === 'football') pitchTypes.add(p.pitchType)
          if (q.sport && sport !== q.sport) continue
          if (!priceFrom || p.amountVnd < priceFrom.amountVnd) {
            priceFrom = { amountVnd: p.amountVnd, unit: p.unit }
          }
        }
      }
      return {
        slug: r.slug,
        ...nameOf(r),
        status: r.status,
        location:
          r.lat === null || r.lng === null ? null : { lat: Number(r.lat), lng: Number(r.lng) },
        district: districts.get(r.id) ?? null,
        distanceM: r.dist === null ? null : Math.round(Number(r.dist)),
        pitchTypes: [...pitchTypes].sort() as VenueSummary['pitchTypes'],
        sports: venueSportsOf(mine),
        priceFrom,
        confidence: Number(r.confidence),
        lastVerifiedAt: iso(r.last_verified_at),
      }
    })
    const last = page[page.length - 1]
    const nextCursor =
      rows.length > limit && last
        ? encodeCursor(
            near ? { k: 'near', d: Number(last.dist), id: last.id } : { k: 'box', s: last.slug },
          )
        : null
    return { items, nextCursor }
  })
}

/**
 * Public venue page: computed facts with confidence, last verification and conflict flag,
 * plus how many references each kind of source contributed. Never evidence keys, reporter
 * ids or source references. The slug of a merged venue answers with its canonical venue
 * (whose own slug is in the response, so a page can redirect; ADR 0037).
 */
export async function getVenueBySlug(db: Database, slug: string): Promise<VenueDetail> {
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) throw notFound('Venue')
  return withVenueReader(db, async (tx) => {
    const [v] = rowsOf<Row & { updated_at: Date | string }>(
      await tx.execute(sql`
        select v.id, v.slug, v.display_name as name, v.name_source, v.name_label, v.status,
          v.confidence, v.last_verified_at, v.updated_at, ST_Y(v.location::geometry) as lat, ST_X(v.location::geometry) as lng
        from venues v
        where v.id = (select coalesce(m.merged_into_id, m.id) from venues m where m.slug = ${slug})`),
    )
    if (!v) throw notFound('Venue')
    const facts = await tx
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
      .where(eq(venueFacts.venueId, v.id))
      .orderBy(asc(venueFacts.field), asc(venueFacts.factKey))
    const sources = await tx
      .select({ source: venueSources.source, count: count() })
      .from(venueSources)
      .innerJoin(venues, eq(venues.id, venueSources.venueId))
      .where(or(eq(venueSources.venueId, v.id), eq(venues.mergedIntoId, v.id)))
      .groupBy(venueSources.source)
      .orderBy(asc(venueSources.source))
    return {
      slug: v.slug,
      ...nameOf(v),
      status: v.status,
      location:
        v.lat === null || v.lng === null ? null : { lat: Number(v.lat), lng: Number(v.lng) },
      confidence: Number(v.confidence),
      lastVerifiedAt: iso(v.last_verified_at),
      sports: venueSportInfo(facts),
      facts: facts.map((f) => ({
        field: f.field,
        key: f.key === '' ? null : f.key,
        value: f.value,
        confidence: f.confidence,
        lastVerifiedAt: iso(f.lastVerifiedAt),
        supportingSources: f.supportingSources,
        conflicting: f.conflicting,
      })),
      sources: sources.map((s) => ({ source: s.source as SourceKind, count: Number(s.count) })),
      updatedAt: iso(v.updated_at)!,
    }
  })
}

/**
 * The public name fields (ADR 0040). A label that no longer parses (it cannot, the CHECK and
 * the ingest contract guard it) falls back to an observed, empty name rather than failing a page.
 */
function nameOf(r: Pick<Row, 'name' | 'name_source' | 'name_label'>): {
  name: string
  nameSource: VenueNameSource
  nameLabel: GeneratedNameLabel | null
} {
  const label = r.name_source === 'generated' ? GeneratedNameLabel.safeParse(r.name_label) : null
  return label?.success
    ? { name: '', nameSource: 'generated', nameLabel: label.data }
    : { name: r.name, nameSource: 'observed', nameLabel: null }
}

/** A venue's public trust status, keyed by the id a caller holds (a match post's venueId). */
export type VenueStatusById = { venueId: string; slug: string; status: VenueStatus }

/**
 * Public status of up to 100 venues by id, for trust badges beside match posts. A merged id
 * answers with its canonical venue (ADR 0037); unknown, malformed and unpublishable venues
 * (ADR 0048) are left out.
 */
export async function venueStatusesById(
  db: Database,
  ids: readonly string[],
): Promise<VenueStatusById[]> {
  const wanted = [...new Set(ids.filter((id) => UUID.test(id)))].slice(0, 100)
  if (wanted.length === 0) return []
  return withVenueReader(db, async (tx) =>
    rowsOf<{ venue_id: string; slug: string; status: VenueStatus }>(
      await tx.execute(sql`
        select m.id as venue_id, v.slug, v.status
        from venues m
        join venues v on v.id = coalesce(m.merged_into_id, m.id)
        where m.id in (${sql.join(
          wanted.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}) and v.publishable
        order by m.id`),
    ).map((r) => ({ venueId: r.venue_id, slug: r.slug, status: r.status })),
  )
}

/** The same for a venue known by its address on the site (a search result); null when it is not listed. */
export async function venueStatusBySlug(
  db: Database,
  slug: string,
): Promise<VenueStatusById | null> {
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) return null
  return withVenueReader(db, async (tx) => {
    const [v] = rowsOf<{ venue_id: string; slug: string; status: VenueStatus }>(
      await tx.execute(sql`
        select v.id as venue_id, v.slug, v.status
        from venues m
        join venues v on v.id = coalesce(m.merged_into_id, m.id)
        where m.slug = ${slug} and v.publishable`),
    )
    return v ? { venueId: v.venue_id, slug: v.slug, status: v.status } : null
  })
}
