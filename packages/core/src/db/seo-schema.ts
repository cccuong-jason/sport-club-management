import { NoindexReason } from '@scm/contract'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { venues } from './venue-schema'

/*
 * SEO page data (ADR 0043). Global venue data: no club_id, no personal data.
 *
 *   venue_slugs   append-only: every slug a venue ever had. A trigger on venues writes it
 *                 (0044) and refuses a slug that belongs to another venue, so a URL never
 *                 changes owner and former slugs redirect.
 *   venue_pages   projection: one row per recomputed venue. The page digest and its change
 *                 time (sitemap lastmod), the indexing decision, alternative names, and the
 *                 venue's province and ward (placed by the worker's seo_pages_refresh).
 *   seo_areas     projection: one row per province and per ward with placed venues. Counts,
 *                 price range, centroid, indexing decision, digest and change time.
 *
 * Roles (0044): scm_venue_writer writes all three (venue_slugs: INSERT only, through the
 * trigger); scm_app reads them for public pages.
 */

const tstz = (name: string) => timestamp(name, { withTimezone: true })
const SLUG = `'^[a-z0-9]+(-[a-z0-9]+)*$'`
const HEX64 = `'^[0-9a-f]{64}$'`
const PROVINCE = `'^[a-z0-9][a-z0-9-]{0,63}$'`

export const VENUE_SLUG_REASONS = ['created', 'renamed', 'backfill'] as const

export const venueSlugs = pgTable(
  'venue_slugs',
  {
    slug: text('slug').primaryKey(),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    // A venue's current and former slugs (redirect targets, rename cooldown).
    index('venue_slugs_venue_idx').on(t.venueId, t.createdAt),
    check('venue_slugs_slug_ck', sql.raw(`slug ~ ${SLUG} and length(slug) <= 120`)),
    check(
      'venue_slugs_reason_ck',
      sql.raw(`reason in (${VENUE_SLUG_REASONS.map((r) => `'${r}'`).join(', ')})`),
    ),
  ],
)

export const PROVINCE_BASES_SEO = ['address', 'location'] as const
const REASONS = NoindexReason.options.map((r) => `'${r}'`).join(', ')

export const venuePages = pgTable(
  'venue_pages',
  {
    venueId: uuid('venue_id')
      .primaryKey()
      .references(() => venues.id, { onDelete: 'cascade' }),
    /** sha256 of what the page shows (seo/domain/digest.ts); confidence numbers left out. */
    digest: text('digest').notNull(),
    /** When digest, indexing decision or placement last changed: the sitemap lastmod. */
    contentChangedAt: tstz('content_changed_at').notNull(),
    indexable: boolean('indexable').notNull(),
    noindexReasons: text('noindex_reasons')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Other names sources used (strings, most frequent first, at most 5). */
    alternativeNames: jsonb('alternative_names')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /**
     * Facts a verifying source confirmed within the window (`field` or `field:key`), decided at
     * recompute: venue_facts alone cannot tell (its last_verified_at is any source's last word).
     */
    verifiedFacts: text('verified_facts')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Distinct source families behind the venue (merged members included). */
    independentSources: integer('independent_sources').notNull(),
    /** sha256 of the address and pin facts now; placement is due when it differs from placed_input. */
    placementInput: text('placement_input').notNull(),
    placedInput: text('placed_input'),
    provinceId: text('province_id'),
    provinceBasis: text('province_basis'),
    wardSlug: text('ward_slug'),
    wardName: text('ward_name'),
    /** How the ward was found (ADR 0047): 'address', 'boundary' (an OSM outline) or 'mapping'. */
    wardBasis: text('ward_basis'),
    updatedAt: tstz('updated_at').notNull(),
  },
  (t) => [
    // seo_pages_refresh's work list: venues whose address or pin changed since placement.
    index('venue_pages_placement_due_idx')
      .on(t.venueId)
      .where(sql`${t.placedInput} is distinct from ${t.placementInput}`),
    // Area venue lists.
    index('venue_pages_area_idx').on(t.provinceId, t.wardSlug),
    // Sitemap chunks: indexable venues of a province in id order.
    index('venue_pages_sitemap_idx')
      .on(t.provinceId, t.venueId)
      .where(sql`${t.indexable}`),
    check('venue_pages_digest_ck', sql.raw(`digest ~ ${HEX64}`)),
    check(
      'venue_pages_placement_input_ck',
      sql.raw(`placement_input ~ ${HEX64} and (placed_input is null or placed_input ~ ${HEX64})`),
    ),
    check(
      'venue_pages_reasons_ck',
      sql.raw(
        `noindex_reasons <@ array[${REASONS}]::text[] and indexable = (cardinality(noindex_reasons) = 0)`,
      ),
    ),
    check(
      'venue_pages_alt_names_ck',
      sql`jsonb_typeof(${t.alternativeNames}) = 'array' and jsonb_array_length(${t.alternativeNames}) <= 5`,
    ),
    check('venue_pages_sources_ck', sql`${t.independentSources} >= 0`),
    check(
      'venue_pages_province_ck',
      sql.raw(
        `(province_id is null) = (province_basis is null) and (province_id is null or province_id ~ ${PROVINCE}) and coalesce(province_basis in ('address', 'location'), true)`,
      ),
    ),
    check(
      'venue_pages_ward_ck',
      sql.raw(
        `(ward_slug is null) = (ward_name is null) and (ward_slug is null or (province_id is not null and ward_slug ~ ${SLUG} and length(ward_slug) <= 80 and length(ward_name) between 1 and 200))`,
      ),
    ),
    check(
      'venue_pages_ward_basis_ck',
      sql`(${t.wardSlug} is null) = (${t.wardBasis} is null) and coalesce(${t.wardBasis} in ('address', 'boundary', 'mapping'), true)`,
    ),
  ],
)

export const seoAreas = pgTable(
  'seo_areas',
  {
    provinceId: text('province_id').notNull(),
    /** '' for the province itself. */
    wardSlug: text('ward_slug').notNull(),
    kind: text('kind').notNull(),
    /** '' for a province (its name is a message key). */
    wardName: text('ward_name').notNull(),
    venueCount: integer('venue_count').notNull(),
    indexableVenueCount: integer('indexable_venue_count').notNull(),
    pitches5: integer('pitches_5').notNull(),
    pitches7: integer('pitches_7').notNull(),
    pitches11: integer('pitches_11').notNull(),
    pitchesOther: integer('pitches_other').notNull(),
    /** Per-hour price range, integer VND. */
    priceMinVnd: bigint('price_min_vnd', { mode: 'number' }),
    priceMaxVnd: bigint('price_max_vnd', { mode: 'number' }),
    priceVenues: integer('price_venues').notNull(),
    priceVerifiedVenues: integer('price_verified_venues').notNull(),
    centroidLat: doublePrecision('centroid_lat'),
    centroidLng: doublePrecision('centroid_lng'),
    indexable: boolean('indexable').notNull(),
    digest: text('digest').notNull(),
    contentChangedAt: tstz('content_changed_at').notNull(),
    refreshedAt: tstz('refreshed_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'seo_areas_pk', columns: [t.provinceId, t.wardSlug] }),
    check('seo_areas_province_ck', sql.raw(`province_id ~ ${PROVINCE}`)),
    check(
      'seo_areas_kind_ck',
      sql.raw(
        `coalesce((kind = 'province' and ward_slug = '' and ward_name = '') or (kind = 'ward' and ward_slug ~ ${SLUG} and length(ward_slug) <= 80 and length(ward_name) between 1 and 200), false)`,
      ),
    ),
    check(
      'seo_areas_counts_ck',
      sql`${t.venueCount} >= 0 and ${t.indexableVenueCount} between 0 and ${t.venueCount}
        and ${t.pitches5} >= 0 and ${t.pitches7} >= 0 and ${t.pitches11} >= 0 and ${t.pitchesOther} >= 0`,
    ),
    check(
      'seo_areas_price_ck',
      sql`(${t.priceMinVnd} is null) = (${t.priceMaxVnd} is null)
        and (${t.priceMinVnd} is null or (${t.priceMinVnd} >= 0 and ${t.priceMinVnd} <= ${t.priceMaxVnd}))
        and ((${t.priceMinVnd} is null) = (${t.priceVenues} = 0))
        and ${t.priceVerifiedVenues} between 0 and ${t.priceVenues}`,
    ),
    check(
      'seo_areas_centroid_ck',
      sql`(${t.centroidLat} is null) = (${t.centroidLng} is null)
        and (${t.centroidLat} is null or (${t.centroidLat} between -90 and 90 and ${t.centroidLng} between -180 and 180))`,
    ),
    check('seo_areas_digest_ck', sql.raw(`digest ~ ${HEX64}`)),
  ],
)

export const SEO_TABLES = ['venue_slugs', 'venue_pages', 'seo_areas'] as const
