import { z } from 'zod'
import { venueSport } from './venue-ingest'
import { SocialPlatform, SocialTargetKind } from './social'

/*
 * Crawl coverage, change events and social targets (ADR 0036): operator views over the
 * crawler's projections. Counts are integers; a share is a count divided by `venues`.
 */

const Instant = z.iso.datetime({ offset: true })
const Count = z.number().int().nonnegative()
/** A registry source id, or a source kind for sources outside the crawler (owner, operator). */
const SourceLabel = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)
/** An area id of a province, or `unknown` for venues neither the address nor the pin places. */
const ProvinceKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)

/** Typed changes between two observations of one source reference. */
export const CrawlChangeKind = z.enum([
  'price_changed',
  'hours_changed',
  'phone_changed',
  'zalo_changed',
  'closure_hint',
  'opening_hint',
])
export type CrawlChangeKind = z.infer<typeof CrawlChangeKind>

export const CoverageCounts = z.object({
  venues: Count,
  withPrice: Count,
  withPhone: Count,
  withZalo: Count,
  /** Venues with a map pin, split by its stated accuracy. */
  withLocation: Count,
  /** Within 100 m. */
  locationPrecise: Count,
  /** Within 1 km. */
  locationApproximate: Count,
  /** Beyond 1 km. */
  locationCoarse: Count,
  /** No accuracy stated. */
  locationUnknown: Count,
  withHours: Count,
  withPhotos: Count,
  verified: Count,
  /** Known to more than one source. */
  multiSource: Count,
  /** Totals: known to exactly one source. Per source: known to this source only. */
  uniqueVenues: Count,
  /** Placed in their province by the address, or by the pin. */
  placedByAddress: Count,
  placedByLocation: Count,
  /**
   * Venues no source named, shown under a generated label (ADR 0040). Per source: the venues
   * this source knows that still have no name.
   */
  generatedNames: Count.default(0),
})
export type CoverageCounts = z.input<typeof CoverageCounts>

/** Venues of one sport in one province, and how many have each fact for that sport (ADR 0058). */
export const SportCoverage = z.object({
  /** A province, or '*' for the whole country. */
  provinceId: z.union([ProvinceKey, z.literal('*')]),
  sport: venueSport,
  venues: Count,
  /** Shown to players: known to more than sources on probation. */
  publishable: Count,
  withPrice: Count,
  withCourts: Count,
  withSurface: Count,
  withCover: Count,
  withContact: Count,
})
export type SportCoverage = z.input<typeof SportCoverage>

export const CoverageReport = z.object({
  /** When the projection was refreshed; null before the first refresh. */
  asOf: Instant.nullable(),
  /** The province asked for; null for the nationwide report. */
  provinceId: ProvinceKey.nullable(),
  totals: CoverageCounts,
  /** Per source: what that source gave (its prices, its phones...), largest first. */
  sources: z.array(CoverageCounts.extend({ sourceLabel: SourceLabel })),
  /** Nationwide report only: every province with all sources. */
  provinces: z.array(CoverageCounts.extend({ provinceId: ProvinceKey })),
  /**
   * Per sport (ADR 0058), every sport present even at zero, so gaps show. The nationwide
   * report has the country ('*') and every province; a province's report only its own rows.
   */
  sports: z.array(SportCoverage).default([]),
  /** Venues two sources both know; each pair once, largest first. */
  overlap: z.array(z.object({ sourceA: SourceLabel, sourceB: SourceLabel, venues: Count })),
})
export type CoverageReport = z.input<typeof CoverageReport>

export const CoverageQuery = z.object({ province: ProvinceKey.optional() })
export type CoverageQuery = z.input<typeof CoverageQuery>

export const CrawlChangeView = z.object({
  id: z.uuid(),
  kind: CrawlChangeKind,
  source: z.string(),
  sourceRef: z.string(),
  sourceId: SourceLabel,
  areaId: z.string().nullable(),
  /** Tracked values before and after (price slots, hours, phone numbers, a status). */
  before: z.unknown(),
  after: z.unknown(),
  observedAt: Instant,
  detectedAt: Instant,
})
export type CrawlChangeView = z.input<typeof CrawlChangeView>

export const CrawlChangeQuery = z.object({
  source: SourceLabel.optional(),
  kind: CrawlChangeKind.optional(),
  /** The `next` of the previous page. */
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type CrawlChangeQuery = z.input<typeof CrawlChangeQuery>

export const CrawlChangeList = z.object({
  items: z.array(CrawlChangeView),
  next: z.uuid().nullable(),
})
export type CrawlChangeList = z.input<typeof CrawlChangeList>

export const SocialTargetView = z.object({
  id: z.string(),
  platform: SocialPlatform,
  kind: SocialTargetKind,
  ref: z.string(),
  areaId: z.string(),
  revisitHours: z.number().int().positive().nullable(),
  enabled: z.boolean(),
  /** The registry source's switch (facebook_page or tiktok); both must be on to crawl. */
  sourceEnabled: z.boolean(),
  updatedAt: Instant,
})
export type SocialTargetView = z.input<typeof SocialTargetView>

export const SocialTargetList = z.object({ items: z.array(SocialTargetView) })
export type SocialTargetList = z.input<typeof SocialTargetList>

export const SocialTargetParams = z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/) })
export type SocialTargetParams = z.input<typeof SocialTargetParams>
