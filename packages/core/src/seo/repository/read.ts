import {
  GeneratedNameLabel,
  type AreaPage,
  type AreaVenue,
  type Breadcrumb,
  type NearbyArea,
  type NearbyVenue,
  type NoindexReason,
  type PitchType,
  type PriceValue,
  type ProvinceId,
  type SeoLocale,
  type VenueNameSource,
  type VenuePage,
  type VenuePageRedirect,
  type VenueStatus,
} from '@scm/contract'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { seoAreas } from '../../db/seo-schema'
import { venueFacts } from '../../db/venue-schema'
import { isFootball, sportOfPrice, venueSportsOf } from '../../venue-truth/domain/sports'
import { isFootballVenueSql } from '../../venue-truth/repository/sports'
import { iso, rowsOf, withVenueReader } from '../../venue-truth/repository/tx'
import { SEO_PAGE_RULES, type SeoPageRules } from '../domain/config'
import { buildAreaJsonLd, buildVenueJsonLd } from '../domain/jsonld'
import { areaMessages, attributionOf, SOURCE_LICENCES, venueMessages } from '../domain/page-parts'
import { absoluteUrl, alternatesFor, areaPath, venuePath, withPage } from '../domain/paths'
import { haversineKm } from '../domain/placement'
import { areaTags, venuePageTags } from '../domain/tags'
import {
  areaNoindexReasons,
  factId,
  factTrust,
  isDisplayed,
  robotsFor,
  venueNoindexReasons,
} from '../domain/trust'
import { independentReferences, loadFacts, loadReferences } from './pages'
import { resolveVenueSlug } from './slugs'

/*
 * Page payloads (ADR 0043), read as scm_app (public venue tables and the SEO projections).
 * The web's server components and the API's public routes call these directly.
 */

export type PageOptions = {
  locale: SeoLocale
  /** Site origin for absolute URLs (NEXT_PUBLIC_APP_URL). */
  siteUrl: string
  now?: Date
  rules?: SeoPageRules
}

export type VenuePageResult =
  | { kind: 'page'; page: VenuePage }
  | { kind: 'redirect'; redirect: VenuePageRedirect }
  | { kind: 'not_found' }

type VenueRow = {
  id: string
  slug: string
  name: string
  name_source: string
  name_label: unknown
  status: VenueStatus
  last_verified_at: Date | string | null
  updated_at: Date | string
  lat: number | null
  lng: number | null
  indexable: boolean | null
  noindex_reasons: string[] | null
  verified_facts: string[] | null
  alternative_names: unknown
  independent_sources: number | null
  content_changed_at: Date | string | null
  province_id: string | null
  ward_slug: string | null
  ward_name: string | null
}

/** The public name fields (ADR 0040); a label that does not parse falls back to the name. */
export function nameFields(r: { name: string; name_source: string; name_label: unknown }): {
  name: string
  nameSource: VenueNameSource
  nameLabel: GeneratedNameLabel | null
} {
  const label = r.name_source === 'generated' ? GeneratedNameLabel.safeParse(r.name_label) : null
  return label?.success
    ? { name: '', nameSource: 'generated', nameLabel: label.data }
    : { name: r.name, nameSource: 'observed', nameLabel: null }
}

function breadcrumbsOf(
  locale: SeoLocale,
  provinceId: string | null,
  wardSlug: string | null,
  wardName: string | null,
): Breadcrumb[] {
  if (!provinceId) return []
  const p = provinceId as ProvinceId
  const out: Breadcrumb[] = [
    {
      kind: 'province',
      provinceId: p,
      slug: p,
      name: null,
      nameKey: `SeoPages.provinces.${p}`,
      path: areaPath(locale, p),
    },
  ]
  if (wardSlug && wardName) {
    out.push({
      kind: 'ward',
      provinceId: p,
      slug: wardSlug,
      name: wardName,
      nameKey: null,
      path: areaPath(locale, p, wardSlug),
    })
  }
  return out
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

/**
 * A venue page by slug: the page for the venue's current slug, a redirect for a former slug
 * or a merged venue, or not_found.
 */
export async function getVenuePage(
  db: Database,
  slug: string,
  opts: PageOptions,
): Promise<VenuePageResult> {
  const now = opts.now ?? new Date()
  const rules = opts.rules ?? SEO_PAGE_RULES
  return withVenueReader(db, async (tx) => {
    const resolved = await resolveVenueSlug(tx, slug)
    if (resolved.kind === 'not_found') return { kind: 'not_found' }
    if (resolved.kind === 'redirect') {
      return {
        kind: 'redirect',
        redirect: {
          slug: resolved.slug,
          reason: resolved.reason,
          path: venuePath(opts.locale, resolved.slug),
        },
      }
    }
    const [v] = rowsOf<VenueRow>(
      await tx.execute(sql`
        select v.id, v.slug, v.display_name as name, v.name_source, v.name_label, v.status,
          v.last_verified_at, v.updated_at,
          ST_Y(v.location::geometry) as lat, ST_X(v.location::geometry) as lng,
          p.indexable, p.noindex_reasons, p.verified_facts, p.alternative_names, p.independent_sources,
          p.content_changed_at, p.province_id, p.ward_slug, p.ward_name
        from venues v left join venue_pages p on p.venue_id = v.id
        -- A venue only sources on probation know is not published (ADR 0048).
        where v.id = ${resolved.venueId} and v.publishable`),
    )
    if (!v) return { kind: 'not_found' }
    const page = await venuePage(tx, v, opts.locale, opts.siteUrl, now, rules)
    return { kind: 'page', page }
  })
}

async function venuePage(
  tx: Tx,
  v: VenueRow,
  locale: SeoLocale,
  siteUrl: string,
  now: Date,
  rules: SeoPageRules,
): Promise<VenuePage> {
  const names = nameFields(v)
  const location =
    v.lat === null || v.lng === null ? null : { lat: Number(v.lat), lng: Number(v.lng) }
  const verified = new Set(v.verified_facts ?? [])
  const facts = (await loadFacts(tx, v.id))
    .filter((f) => isDisplayed(f, rules))
    .map((f) => ({
      field: f.field,
      key: f.key === '' ? null : f.key,
      value: f.value,
      confidence: f.confidence,
      lastVerifiedAt: iso(f.lastVerifiedAt),
      supportingSources: f.supportingSources,
      conflicting: f.conflicting,
      trust: factTrust(f, verified.has(factId(f.field, f.key))),
    }))
    .sort((a, b) =>
      a.field < b.field ? -1 : a.field > b.field ? 1 : (a.key ?? '') < (b.key ?? '') ? -1 : 1,
    )
  const refs = await loadReferences(tx, v.id)
  const sources = attributionOf(refs.map((r) => ({ source: r.source, sourceRef: r.source_ref })))

  // A venue recomputed before migration 0046 has no page row yet: decide on the fly.
  const reasons: NoindexReason[] =
    v.indexable === null
      ? venueNoindexReasons(
          {
            status: v.status,
            nameSource: names.nameSource,
            independentSources: independentReferences(refs),
            hasLocation: location !== null || facts.some((f) => f.field === 'location'),
            hasAddress: facts.some((f) => f.field === 'address'),
          },
          rules,
        )
      : ((v.noindex_reasons ?? []) as NoindexReason[])
  const alternativeNames = strings(v.alternative_names)
  const canonical = absoluteUrl(siteUrl, venuePath(locale, v.slug))
  const areas = v.province_id ? [{ provinceId: v.province_id, wardSlug: v.ward_slug }] : []
  const messages = venueMessages(
    { name: names.name, nameLabel: names.nameLabel },
    refs.length,
    venueSportsOf(facts).some(isFootball),
  )
  return {
    id: v.id,
    slug: v.slug,
    ...names,
    status: v.status,
    location,
    lastVerifiedAt: iso(v.last_verified_at),
    facts,
    alternativeNames,
    sources,
    nearby: location ? await nearbyVenues(tx, v.id, locale, rules) : [],
    breadcrumbs: breadcrumbsOf(locale, v.province_id, v.ward_slug, v.ward_name),
    seo: {
      robots: robotsFor(reasons),
      canonical,
      alternates: alternatesFor(siteUrl, (l) => venuePath(l, v.slug)),
      title: messages.title,
      description: messages.description,
      lastModified: iso(v.content_changed_at ?? v.updated_at)!,
      cacheTags: venuePageTags(v.id, areas),
    },
    jsonLd: buildVenueJsonLd(
      {
        url: canonical,
        name: names.nameSource === 'observed' && names.name ? names.name : null,
        alternativeNames,
        facts,
      },
      rules,
    ),
  }
}

async function nearbyVenues(
  tx: Tx,
  venueId: string,
  locale: SeoLocale,
  rules: SeoPageRules,
): Promise<NearbyVenue[]> {
  if (rules.nearby.limit === 0) return []
  const rows = rowsOf<{
    slug: string
    name: string
    name_source: string
    name_label: unknown
    status: VenueStatus
    dist: number
    indexable: boolean | null
  }>(
    await tx.execute(sql`
      select v.slug, v.display_name as name, v.name_source, v.name_label, v.status,
        ST_Distance(v.location, c.location) as dist, p.indexable
      from venues c
      join venues v on v.id <> c.id and v.merged_into_id is null and v.publishable
        and v.location is not null
        and ST_DWithin(v.location, c.location, ${rules.nearby.radiusM}::float8)
      left join venue_pages p on p.venue_id = v.id
      where c.id = ${venueId}
      order by dist, v.id
      limit ${rules.nearby.limit}`),
  )
  return rows.map((r) => ({
    slug: r.slug,
    ...nameFields(r),
    status: r.status,
    distanceM: Math.round(Number(r.dist)),
    indexable: r.indexable === true,
    path: venuePath(locale, r.slug),
  }))
}

export type AreaPageOptions = PageOptions & {
  provinceId: ProvinceId
  /** Null for the province page. */
  wardSlug: string | null
  page: number
}

type AreaRow = typeof seoAreas.$inferSelect

const EMPTY_PROVINCE = (provinceId: string, now: Date): AreaRow => ({
  provinceId,
  wardSlug: '',
  kind: 'province',
  wardName: '',
  venueCount: 0,
  indexableVenueCount: 0,
  pitches5: 0,
  pitches7: 0,
  pitches11: 0,
  pitchesOther: 0,
  priceMinVnd: null,
  priceMaxVnd: null,
  priceVenues: 0,
  priceVerifiedVenues: 0,
  centroidLat: null,
  centroidLng: null,
  indexable: false,
  digest: '0'.repeat(64),
  contentChangedAt: now,
  refreshedAt: now,
})

const centroidOf = (a: AreaRow) =>
  a.centroidLat === null || a.centroidLng === null
    ? null
    : { lat: a.centroidLat, lng: a.centroidLng }

/**
 * An area page: a province (always answers, empty before its first venue) or a ward (null
 * when no venue is placed in it). Null too for a page number past the end.
 */
export async function getAreaPage(db: Database, o: AreaPageOptions): Promise<AreaPage | null> {
  const now = o.now ?? new Date()
  const rules = o.rules ?? SEO_PAGE_RULES
  return withVenueReader(db, async (tx) => {
    const [found] = await tx
      .select()
      .from(seoAreas)
      .where(and(eq(seoAreas.provinceId, o.provinceId), eq(seoAreas.wardSlug, o.wardSlug ?? '')))
    if (!found && o.wardSlug) return null
    const area = found ?? EMPTY_PROVINCE(o.provinceId, now)

    const ward = o.wardSlug ? sql`and p.ward_slug = ${o.wardSlug}` : sql``
    // The area pages are about football pitches (ADR 0058), as refreshSeoPages counts them.
    const football = isFootballVenueSql(sql`v.id`)
    const [{ total, boundary } = { total: 0, boundary: 0 }] = rowsOf<{
      total: number
      boundary: number
    }>(
      await tx.execute(sql`
        select count(*)::int as total,
          (count(*) filter (where p.ward_basis = 'boundary'))::int as boundary
        from venue_pages p join venues v on v.id = p.venue_id
        where v.merged_into_id is null and v.publishable and p.province_id = ${o.provinceId}
          and ${football} ${ward}`),
    )
    const size = rules.area.pageSize
    const totalPages = Math.ceil(Number(total) / size)
    if (o.page > 1 && o.page > totalPages) return null
    const rows = rowsOf<{
      id: string
      slug: string
      name: string
      name_source: string
      name_label: unknown
      status: VenueStatus
      indexable: boolean
      verified_facts: string[]
      lat: number | null
      lng: number | null
    }>(
      await tx.execute(sql`
        select v.id, v.slug, v.display_name as name, v.name_source, v.name_label, v.status,
          p.indexable, p.verified_facts, ST_Y(v.location::geometry) as lat, ST_X(v.location::geometry) as lng
        from venue_pages p join venues v on v.id = p.venue_id
        where v.merged_into_id is null and v.publishable and p.province_id = ${o.provinceId}
          and ${football} ${ward}
        order by p.indexable desc, v.slug
        limit ${size} offset ${(o.page - 1) * size}`),
    )
    const items = await areaVenues(tx, rows, o.locale, rules)
    const nearby = await nearbyAreas(tx, area, o.locale, rules)
    const path = withPage(areaPath(o.locale, o.provinceId, o.wardSlug), o.page)
    const canonical = absoluteUrl(o.siteUrl, path)
    const kind = o.wardSlug ? 'ward' : 'province'
    const wardName = o.wardSlug ? area.wardName : null
    const messages = areaMessages(kind, wardName, Number(total), o.page)
    const reasons = areaNoindexReasons({ indexableVenues: area.indexableVenueCount }, rules)
    return {
      area: {
        kind,
        provinceId: o.provinceId,
        slug: o.wardSlug ?? o.provinceId,
        wardName,
        centroid: centroidOf(area),
      },
      breadcrumbs: breadcrumbsOf(o.locale, o.provinceId, o.wardSlug, wardName),
      counts: {
        venues: area.venueCount,
        indexableVenues: area.indexableVenueCount,
        byPitchType: {
          '5': area.pitches5,
          '7': area.pitches7,
          '11': area.pitches11,
          other: area.pitchesOther,
        },
      },
      priceRange:
        area.priceMinVnd === null || area.priceMaxVnd === null || area.priceVenues === 0
          ? null
          : {
              minVnd: Number(area.priceMinVnd),
              maxVnd: Number(area.priceMaxVnd),
              unit: 'hour',
              venues: area.priceVenues,
              verifiedVenues: area.priceVerifiedVenues,
            },
      venues: { items, page: o.page, pageSize: size, totalItems: Number(total), totalPages },
      nearbyAreas: nearby,
      // OSM outlines placed some of this ward's venues (ADR 0047): ODbL asks for the notice.
      boundaries:
        o.wardSlug && Number(boundary) > 0
          ? {
              venues: Number(boundary),
              notice: SOURCE_LICENCES.osm.notice!,
              license: SOURCE_LICENCES.osm.license!,
              licenseUrl: SOURCE_LICENCES.osm.licenseUrl!,
            }
          : null,
      seo: {
        robots: robotsFor(reasons),
        canonical,
        alternates: alternatesFor(o.siteUrl, (l) =>
          withPage(areaPath(l, o.provinceId, o.wardSlug), o.page),
        ),
        title: messages.title,
        description: messages.description,
        lastModified: iso(area.contentChangedAt)!,
        cacheTags: areaTags({ provinceId: o.provinceId, wardSlug: o.wardSlug }),
      },
      jsonLd: buildAreaJsonLd({
        url: canonical,
        name: wardName,
        centroid: centroidOf(area),
        totalVenues: Number(total),
        venueUrls: items
          .filter((i) => i.indexable)
          .map((i) => absoluteUrl(o.siteUrl, venuePath(o.locale, i.slug))),
        firstPosition: (o.page - 1) * size + 1,
      }),
    }
  })
}

async function areaVenues(
  tx: Tx,
  rows: {
    id: string
    slug: string
    name: string
    name_source: string
    name_label: unknown
    status: VenueStatus
    indexable: boolean
    verified_facts: string[]
    lat: number | null
    lng: number | null
  }[],
  locale: SeoLocale,
  rules: SeoPageRules,
): Promise<AreaVenue[]> {
  const facts = rows.length
    ? await tx
        .select({
          venueId: venueFacts.venueId,
          field: venueFacts.field,
          key: venueFacts.factKey,
          value: venueFacts.value,
          confidence: venueFacts.confidence,
          lastVerifiedAt: venueFacts.lastVerifiedAt,
          supportingSources: venueFacts.supportingSources,
          conflicting: venueFacts.conflicting,
        })
        .from(venueFacts)
        .where(
          and(
            inArray(
              venueFacts.venueId,
              rows.map((r) => r.id),
            ),
            inArray(venueFacts.field, ['pitch_types', 'price']),
          ),
        )
    : []
  return rows.map((r) => {
    const verified = new Set(r.verified_facts ?? [])
    const pitchTypes = new Set<PitchType>()
    let priceFrom: AreaVenue['priceFrom'] = null
    for (const f of facts) {
      if (f.venueId !== r.id || !isDisplayed(f, rules) || f.conflicting) continue
      if (f.field === 'pitch_types' && Array.isArray(f.value)) {
        for (const p of f.value) pitchTypes.add(String(p) as PitchType)
      }
      if (f.field === 'price' && isFootball(sportOfPrice(f.value))) {
        const p = f.value as PriceValue
        pitchTypes.add(p.pitchType)
        if (!priceFrom || p.amountVnd < priceFrom.amountVnd) {
          priceFrom = {
            amountVnd: p.amountVnd,
            unit: p.unit,
            verified: factTrust(f, verified.has(factId(f.field, f.key))) === 'verified',
          }
        }
      }
    }
    return {
      slug: r.slug,
      ...nameFields(r),
      status: r.status,
      pitchTypes: [...pitchTypes].filter((p) => ['5', '7', '11', 'other'].includes(p)).sort(),
      priceFrom,
      location:
        r.lat === null || r.lng === null ? null : { lat: Number(r.lat), lng: Number(r.lng) },
      indexable: r.indexable,
      path: venuePath(locale, r.slug),
    }
  })
}

/** Provinces near a province, or wards of the same province near a ward, by centroid. */
async function nearbyAreas(
  tx: Tx,
  area: AreaRow,
  locale: SeoLocale,
  rules: SeoPageRules,
): Promise<NearbyArea[]> {
  const here = centroidOf(area)
  if (!here || rules.area.nearbyLimit === 0) return []
  const others = await tx
    .select()
    .from(seoAreas)
    .where(
      area.kind === 'ward'
        ? and(eq(seoAreas.provinceId, area.provinceId), eq(seoAreas.kind, 'ward'))
        : eq(seoAreas.kind, 'province'),
    )
  return others
    .filter((a) => !(a.provinceId === area.provinceId && a.wardSlug === area.wardSlug))
    .flatMap((a) => {
      const c = centroidOf(a)
      return c ? [{ a, d: haversineKm(here, c) }] : []
    })
    .sort((x, y) => x.d - y.d || (x.a.wardSlug < y.a.wardSlug ? -1 : 1))
    .slice(0, rules.area.nearbyLimit)
    .map(({ a, d }) => ({
      kind: a.kind === 'ward' ? 'ward' : 'province',
      provinceId: a.provinceId as ProvinceId,
      slug: a.kind === 'ward' ? a.wardSlug : a.provinceId,
      wardName: a.kind === 'ward' ? a.wardName : null,
      venueCount: a.venueCount,
      indexable: a.indexable,
      distanceKm: Math.round(d * 10) / 10,
      path: areaPath(locale, a.provinceId, a.kind === 'ward' ? a.wardSlug : null),
    }))
}
