import { z } from 'zod'
import { Id } from './common'
import { ProvinceId } from './player-card'
import { GeneratedNameLabel, pitchType, sourceKind, VenueNameSource } from './venue-ingest'
import { JsonValue, LatLng, VenueFact, VenueSlug, VenueStatus } from './venues'

/*
 * SEO page payloads (ADR 0043): everything a venue page or an area page ("football pitches in
 * <ward>") needs except its component. Public, cacheable, no personal data. Titles and
 * descriptions are message keys with params (rendered by the web), like notifications.
 */

const Instant = z.iso.datetime({ offset: true })

/** Locales with public pages; `vi` is the default (and `x-default`). */
export const SeoLocale = z.enum(['vi', 'en'])
export type SeoLocale = z.infer<typeof SeoLocale>
export const DEFAULT_SEO_LOCALE: SeoLocale = 'vi'

/** A ward slug (accent-folded ward name) or a province slug (its id). */
export const AreaSlug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .max(80)

/**
 * Public trust of one fact (ADR 0043):
 * - verified: a verifying source confirmed it within venue truth's window (90 days);
 * - corroborated: two or more supporting sources, not conflicting;
 * - single_source: one source, not conflicting;
 * - conflicting: sources disagree.
 */
export const FactTrust = z.enum(['verified', 'corroborated', 'single_source', 'conflicting'])
export type FactTrust = z.infer<typeof FactTrust>

/** Why a page is `noindex` (the indexing policy is data: SEO_PAGE_RULES in core). */
export const NoindexReason = z.enum([
  'possibly_closed',
  'generated_single_source',
  'thin',
  'too_few_venues',
])
export type NoindexReason = z.infer<typeof NoindexReason>

/** A message key (under `SeoPages` in the web messages files) with its ICU params. */
export const MessageRef = z.object({
  key: z.string().regex(/^[A-Za-z][A-Za-z0-9.]{0,120}$/),
  params: z.record(z.string(), z.union([z.string(), z.number()])),
})
export type MessageRef = z.infer<typeof MessageRef>

export const PageRobots = z.object({
  index: z.boolean(),
  follow: z.boolean(),
  /** Ready for `<meta name="robots">`: `index,follow` or `noindex,follow`. */
  content: z.enum(['index,follow', 'noindex,follow']),
  reasons: z.array(NoindexReason),
})
export type PageRobots = z.infer<typeof PageRobots>

export const Hreflang = z.enum(['vi', 'en', 'x-default'])
export const HreflangAlternate = z.object({ hreflang: Hreflang, href: z.url() })
export type HreflangAlternate = z.infer<typeof HreflangAlternate>

export const PageSeo = z.object({
  robots: PageRobots,
  /** Absolute self-canonical URL in the requested locale. */
  canonical: z.url(),
  alternates: z.array(HreflangAlternate),
  title: MessageRef,
  description: MessageRef,
  /** When the page's content last changed (sitemap lastmod). */
  lastModified: Instant,
  /** Next cache tags the page should be fetched under (on-demand revalidation). */
  cacheTags: z.array(z.string()),
})
export type PageSeo = z.infer<typeof PageSeo>

/** Province > ward. Province names are message keys; ward names are data from addresses. */
export const Breadcrumb = z.object({
  kind: z.enum(['province', 'ward']),
  provinceId: ProvinceId,
  slug: AreaSlug,
  /** The ward's name as addresses write it; null for a province (render `nameKey`). */
  name: z.string().nullable(),
  /** `SeoPages.provinces.<id>` for a province; null for a ward. */
  nameKey: z.string().nullable(),
  path: z.string().startsWith('/'),
})
export type Breadcrumb = z.infer<typeof Breadcrumb>

const nameFields = {
  name: z.string(),
  nameSource: VenueNameSource,
  nameLabel: GeneratedNameLabel.nullable(),
}

export const VenuePageFact = VenueFact.extend({ trust: FactTrust })
export type VenuePageFact = z.infer<typeof VenuePageFact>

/** Who said it, with the licence notice a page must show (ODbL for OpenStreetMap). */
export const SourceAttribution = z.object({
  source: sourceKind,
  /** References of this kind behind the venue (merged venues included). */
  count: z.number().int().positive(),
  /** Message key of the source's public name (`SeoPages.sources.<kind>`). */
  labelKey: z.string(),
  /** Notice to print, e.g. "(c) OpenStreetMap contributors"; null when none is required. */
  notice: z.string().nullable(),
  license: z.string().nullable(),
  licenseUrl: z.url().nullable(),
  /** Web hosts of directory and web page sources (no paths, no social profiles). */
  hosts: z.array(z.string()),
})
export type SourceAttribution = z.infer<typeof SourceAttribution>

export const NearbyVenue = z.object({
  slug: VenueSlug,
  ...nameFields,
  status: VenueStatus,
  distanceM: z.number().int().nonnegative(),
  indexable: z.boolean(),
  path: z.string().startsWith('/'),
})
export type NearbyVenue = z.infer<typeof NearbyVenue>

export const VenuePage = z.object({
  id: Id,
  slug: VenueSlug,
  ...nameFields,
  status: VenueStatus,
  location: LatLng.nullable(),
  lastVerifiedAt: Instant.nullable(),
  /** Facts at or above the display floor, each with its trust status. */
  facts: z.array(VenuePageFact),
  /** Other names sources used for this venue (merged venues included), most frequent first. */
  alternativeNames: z.array(z.string()),
  sources: z.array(SourceAttribution),
  nearby: z.array(NearbyVenue),
  breadcrumbs: z.array(Breadcrumb),
  seo: PageSeo,
  /** schema.org JSON-LD with trusted facts only. A generated-label venue has no `name` here. */
  jsonLd: JsonValue,
})
export type VenuePage = z.infer<typeof VenuePage>

export const VenueRedirectReason = z.enum(['renamed', 'merged'])
export type VenueRedirectReason = z.infer<typeof VenueRedirectReason>

/** Body of the 301 for a former slug or a merged venue; `Location` carries the same path. */
export const VenuePageRedirect = z.object({
  slug: VenueSlug,
  reason: VenueRedirectReason,
  path: z.string().startsWith('/'),
})
export type VenuePageRedirect = z.infer<typeof VenuePageRedirect>

export const PitchTypeCounts = z.object({
  '5': z.number().int().nonnegative(),
  '7': z.number().int().nonnegative(),
  '11': z.number().int().nonnegative(),
  other: z.number().int().nonnegative(),
})
export type PitchTypeCounts = z.infer<typeof PitchTypeCounts>

/** Per-hour price range from the area's price facts, integer VND. */
export const AreaPriceRange = z.object({
  minVnd: z.number().int().nonnegative(),
  maxVnd: z.number().int().nonnegative(),
  unit: z.literal('hour'),
  /** Venues with a usable per-hour price. */
  venues: z.number().int().positive(),
  /** Of those, venues whose price is verified. */
  verifiedVenues: z.number().int().nonnegative(),
})
export type AreaPriceRange = z.infer<typeof AreaPriceRange>

export const AreaVenue = z.object({
  slug: VenueSlug,
  ...nameFields,
  status: VenueStatus,
  pitchTypes: z.array(pitchType),
  /** Lowest per-hour or per-match price at or above the display floor. */
  priceFrom: z
    .object({
      amountVnd: z.number().int().nonnegative(),
      unit: z.enum(['hour', 'match']),
      verified: z.boolean(),
    })
    .nullable(),
  location: LatLng.nullable(),
  indexable: z.boolean(),
  path: z.string().startsWith('/'),
})
export type AreaVenue = z.infer<typeof AreaVenue>

export const AreaKind = z.enum(['province', 'ward'])
export type AreaKind = z.infer<typeof AreaKind>

export const NearbyArea = z.object({
  kind: AreaKind,
  provinceId: ProvinceId,
  slug: AreaSlug,
  wardName: z.string().nullable(),
  venueCount: z.number().int().nonnegative(),
  indexable: z.boolean(),
  distanceKm: z.number().nonnegative(),
  path: z.string().startsWith('/'),
})
export type NearbyArea = z.infer<typeof NearbyArea>

/**
 * A ward page whose venues were placed in the ward by an OpenStreetMap outline (ADR 0047):
 * the page prints the OSM notice (ODbL).
 */
export const BoundaryAttribution = z.object({
  /** Venues of this ward placed by the outline (the others by their address). */
  venues: z.number().int().positive(),
  notice: z.string(),
  license: z.string(),
  licenseUrl: z.url(),
})
export type BoundaryAttribution = z.infer<typeof BoundaryAttribution>

export const AreaPage = z.object({
  area: z.object({
    kind: AreaKind,
    provinceId: ProvinceId,
    slug: AreaSlug,
    /** Null for a province (render `SeoPages.provinces.<id>`). */
    wardName: z.string().nullable(),
    centroid: LatLng.nullable(),
  }),
  breadcrumbs: z.array(Breadcrumb),
  counts: z.object({
    venues: z.number().int().nonnegative(),
    indexableVenues: z.number().int().nonnegative(),
    /** Venues offering each pitch size (a venue may count under several). */
    byPitchType: PitchTypeCounts,
  }),
  priceRange: AreaPriceRange.nullable(),
  venues: z.object({
    items: z.array(AreaVenue),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    totalItems: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
  nearbyAreas: z.array(NearbyArea),
  /** Null on province pages and on wards whose venues all name the ward in their address. */
  boundaries: BoundaryAttribution.nullable(),
  seo: PageSeo,
  jsonLd: JsonValue,
})
export type AreaPage = z.infer<typeof AreaPage>

export const VenuePageQuery = z.object({ locale: SeoLocale.default(DEFAULT_SEO_LOCALE) })
export type VenuePageQuery = z.infer<typeof VenuePageQuery>

export const AreaPageQuery = z.object({
  locale: SeoLocale.default(DEFAULT_SEO_LOCALE),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
})
export type AreaPageQuery = z.infer<typeof AreaPageQuery>

export const ProvincePageParams = z.object({ province: ProvinceId })
export const WardPageParams = z.object({ province: ProvinceId, ward: AreaSlug })

/** A cache tag the revalidation consumer may send (ADR 0043). */
export const CacheTag = z
  .string()
  .regex(/^(venue:[0-9a-f-]{36}|area:[a-z0-9-]+(:[a-z0-9-]+)?|sitemap)$/)

/** Body of the web's secret-protected `POST /api/revalidate`. */
export const RevalidateRequest = z
  .object({
    tags: z.array(CacheTag).max(500).default([]),
    paths: z
      .array(
        z
          .string()
          .regex(/^\/[a-z0-9/-]*$/)
          .max(200),
      )
      .max(500)
      .default([]),
  })
  .refine((r) => r.tags.length + r.paths.length > 0, { message: 'Nothing to revalidate' })
export type RevalidateRequest = z.infer<typeof RevalidateRequest>

export const RevalidateResponse = z.object({
  revalidated: z.object({
    tags: z.number().int().nonnegative(),
    paths: z.number().int().nonnegative(),
  }),
})
export type RevalidateResponse = z.infer<typeof RevalidateResponse>
