import { CrawlChangeKind, venueSport } from '@scm/contract'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { crawlSources } from './crawl-registry-schema'
import { LOCATION_PRECISIONS, PROVINCE_BASES } from '../crawl-coverage/domain/coverage'
import { uuidv7 } from './uuidv7'
import { venues } from './venue-schema'

/*
 * Coverage, change detection and social targets (ADR 0036). Global data: no club_id, no
 * personal data (phone numbers appear only as venue facts inside change events, which are
 * the venue's public contact, never a person's).
 *
 *   crawl_social_targets   social targets in the registry (one row per Page, group, TikTok
 *                          profile or search), seeded from SOCIAL_TARGETS_FILE like
 *                          crawl_sources from sources.json; the operator's `enabled` wins.
 *   crawl_ref_state        projection: what each source reference said last about the tracked
 *                          fields (price, hours, phone, Zalo, status). Written by the worker.
 *   crawl_change_events    append-only log of typed changes between two observations of one
 *                          reference (price_changed, closure_hint...).
 *   venue_coverage         projection: one row per venue (province, which facts it has, how
 *                          precise its pin is, how many sources).
 *   venue_coverage_sources projection: one row per (venue, source label) with what the source
 *                          contributed.
 *   coverage_stats         pre-aggregated counts per (province, source label), '*' = all.
 *   coverage_sport_stats   pre-aggregated venues per (province, sport), ADR 0058.
 *   coverage_overlap       pre-aggregated venues shared by two source labels per province.
 *
 * Roles (drizzle 0034): scm_crawler writes targets, ref state and events; scm_venue_writer
 * (the coverage job) writes the coverage tables; scm_ops_reader (API) reads coverage and
 * events; scm_social_operator (API) reads targets and flips `enabled`.
 */

const tstz = (name: string) => timestamp(name, { withTimezone: true })

/** Coverage source label: a registry id, or a source kind for sources outside the crawler. */
const LABEL = `'^[a-z][a-z0-9_]{1,40}$'`
/** Province key: an area id, 'unknown' (not placed) or '*' (all provinces). */
const PROVINCE = `'^([a-z0-9][a-z0-9-]{0,63}|\\*)$'`

const CRAWL_SOURCES = `'google_places','osm','web_page','facebook_page','tiktok','directory_site','overture'`

export const crawlSocialTargets = pgTable(
  'crawl_social_targets',
  {
    id: text('id').primaryKey(),
    /** The registry row whose switch also gates this target (facebook_page or tiktok). */
    sourceId: text('source_id')
      .notNull()
      .references(() => crawlSources.id),
    platform: text('platform').notNull(),
    kind: text('kind').notNull(),
    /** Page vanity name or id, group id, TikTok handle, or a TikTok search (one line). */
    ref: text('ref').notNull(),
    areaId: text('area_id').notNull(),
    /** Hours between successful visits; null: the kind's default. */
    revisitHours: integer('revisit_hours'),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    // One target per platform object: two ids for one group would visit it twice.
    uniqueIndex('crawl_social_targets_ref_key').on(t.kind, sql`lower(${t.ref})`),
    check('crawl_social_targets_id_ck', sql`${t.id} ~ '^[a-z0-9][a-z0-9-]{0,63}$'`),
    check('crawl_social_targets_platform_ck', sql`${t.platform} in ('facebook', 'tiktok')`),
    check(
      'crawl_social_targets_kind_ck',
      sql`coalesce((${t.platform} = 'facebook' and ${t.kind} in ('fb_page', 'fb_group'))
        or (${t.platform} = 'tiktok' and ${t.kind} in ('tiktok_profile', 'tiktok_search')), false)`,
    ),
    check(
      'crawl_social_targets_ref_ck',
      sql`char_length(${t.ref}) between 2 and 100 and ${t.ref} !~ '[\\r\\n]'`,
    ),
    check('crawl_social_targets_area_ck', sql`char_length(${t.areaId}) between 1 and 64`),
    check(
      'crawl_social_targets_revisit_ck',
      sql`${t.revisitHours} is null or ${t.revisitHours} between 6 and 2160`,
    ),
  ],
)

export const crawlRefState = pgTable(
  'crawl_ref_state',
  {
    source: text('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    /** Registry source that read it last. */
    sourceId: text('source_id').notNull(),
    /** Tracked values (TrackedState), compared with the next observation. */
    tracked: jsonb('tracked').notNull(),
    lastObservedAt: tstz('last_observed_at').notNull(),
    lastRunId: uuid('last_run_id').notNull(),
    lastSnapshotSha256: text('last_snapshot_sha256').notNull(),
    /** Observations of this reference that changed a tracked field. */
    changeCount: integer('change_count').notNull().default(0),
    lastChangedAt: tstz('last_changed_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    // recordRefStates looks rows up (and locks them) by reference.
    primaryKey({ name: 'crawl_ref_state_pk', columns: [t.source, t.sourceRef] }),
    check('crawl_ref_state_source_ck', sql.raw(`source in (${CRAWL_SOURCES})`)),
    check('crawl_ref_state_source_id_ck', sql.raw(`source_id ~ ${LABEL}`)),
    check('crawl_ref_state_sha_ck', sql`${t.lastSnapshotSha256} ~ '^[0-9a-f]{64}$'`),
    check('crawl_ref_state_count_ck', sql`${t.changeCount} >= 0`),
  ],
)

export const crawlChangeEvents = pgTable(
  'crawl_change_events',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    /** sha256 of (source, ref, kind, run, snapshot): a retried job adds nothing. */
    dedupeKey: text('dedupe_key').notNull(),
    source: text('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    sourceId: text('source_id').notNull(),
    areaId: text('area_id'),
    unitKey: text('unit_key'),
    /** The frontier entry of the page (a token, not a reference). */
    frontierId: uuid('frontier_id'),
    runId: uuid('run_id').notNull(),
    kind: text('kind').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    observedAt: tstz('observed_at').notNull(),
    snapshotSha256: text('snapshot_sha256').notNull(),
    detectedAt: tstz('detected_at').notNull().defaultNow(),
    /**
     * sha256 of the text that stated a status (ADR 0040), when the source gave one (a social
     * post): two copies of one text in two groups are one witness. Null otherwise.
     */
    evidenceHash: text('evidence_hash'),
  },
  (t) => [
    uniqueIndex('crawl_change_events_dedupe_key').on(t.dedupeKey),
    // listCrawlChanges per source, newest first (ids are UUIDv7); unfiltered it uses the PK.
    index('crawl_change_events_source_idx').on(t.sourceId, t.id),
    // The closure rule reads the status hints of its window (ADR 0040).
    index('crawl_change_events_hint_idx')
      .on(t.observedAt)
      .where(sql`${t.kind} in ('closure_hint', 'opening_hint')`),
    check(
      'crawl_change_events_evidence_ck',
      sql`${t.evidenceHash} is null or ${t.evidenceHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'crawl_change_events_kind_ck',
      sql.raw(`kind in (${CrawlChangeKind.options.map((k) => `'${k}'`).join(', ')})`),
    ),
    check('crawl_change_events_source_ck', sql.raw(`source in (${CRAWL_SOURCES})`)),
    check('crawl_change_events_source_id_ck', sql.raw(`source_id ~ ${LABEL}`)),
    check('crawl_change_events_sha_ck', sql`${t.snapshotSha256} ~ '^[0-9a-f]{64}$'`),
  ],
)

export const venueCoverage = pgTable(
  'venue_coverage',
  {
    venueId: uuid('venue_id')
      .primaryKey()
      .references(() => venues.id, { onDelete: 'cascade' }),
    /** Area id of the province, 'unknown' when neither the address nor the pin places it. */
    provinceId: text('province_id').notNull(),
    provinceBasis: text('province_basis').notNull(),
    hasPrice: boolean('has_price').notNull(),
    hasPhone: boolean('has_phone').notNull(),
    hasZalo: boolean('has_zalo').notNull(),
    locationPrecision: text('location_precision').notNull(),
    hasHours: boolean('has_hours').notNull(),
    photoCount: integer('photo_count').notNull(),
    venueStatus: text('venue_status').notNull(),
    sourceCount: integer('source_count').notNull(),
    /** `generated`: no source named the venue, it shows a generated label (ADR 0040). */
    nameSource: text('name_source').notNull().default('observed'),
    /** sha256 of the computed row: an unchanged venue is not rewritten. */
    rowHash: text('row_hash').notNull(),
    refreshedAt: tstz('refreshed_at').notNull(),
  },
  (t) => [
    check(
      'venue_coverage_province_ck',
      sql.raw(`province_id ~ ${PROVINCE} and province_id <> '*'`),
    ),
    check(
      'venue_coverage_basis_ck',
      sql.raw(`province_basis in (${PROVINCE_BASES.map((b) => `'${b}'`).join(', ')})`),
    ),
    check(
      'venue_coverage_basis_none_ck',
      sql`(${t.provinceBasis} = 'none') = (${t.provinceId} = 'unknown')`,
    ),
    check(
      'venue_coverage_precision_ck',
      sql.raw(`location_precision in (${LOCATION_PRECISIONS.map((p) => `'${p}'`).join(', ')})`),
    ),
    check('venue_coverage_counts_ck', sql`${t.photoCount} >= 0 and ${t.sourceCount} >= 0`),
    check('venue_coverage_name_source_ck', sql`${t.nameSource} in ('observed', 'generated')`),
  ],
)

export const venueCoverageSources = pgTable(
  'venue_coverage_sources',
  {
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venueCoverage.venueId, { onDelete: 'cascade' }),
    sourceLabel: text('source_label').notNull(),
    /** What this source observed for the venue. */
    gavePrice: boolean('gave_price').notNull(),
    gavePhone: boolean('gave_phone').notNull(),
    gaveZalo: boolean('gave_zalo').notNull(),
    gaveLocation: boolean('gave_location').notNull(),
    gaveHours: boolean('gave_hours').notNull(),
    gavePhoto: boolean('gave_photo').notNull(),
  },
  (t) => [
    // Replaced per venue by the refresh; the overlap self-join reads it by venue.
    primaryKey({ name: 'venue_coverage_sources_pk', columns: [t.venueId, t.sourceLabel] }),
    check('venue_coverage_sources_label_ck', sql.raw(`source_label ~ ${LABEL}`)),
  ],
)

export const coverageStats = pgTable(
  'coverage_stats',
  {
    provinceId: text('province_id').notNull(),
    sourceLabel: text('source_label').notNull(),
    venues: integer('venues').notNull(),
    withPrice: integer('with_price').notNull(),
    withPhone: integer('with_phone').notNull(),
    withZalo: integer('with_zalo').notNull(),
    withLocation: integer('with_location').notNull(),
    locationPrecise: integer('location_precise').notNull(),
    locationApproximate: integer('location_approximate').notNull(),
    locationCoarse: integer('location_coarse').notNull(),
    locationUnknown: integer('location_unknown').notNull(),
    withHours: integer('with_hours').notNull(),
    withPhotos: integer('with_photos').notNull(),
    verified: integer('verified').notNull(),
    multiSource: integer('multi_source').notNull(),
    /** '*' rows: venues exactly one source knows. Source rows: venues only this source knows. */
    uniqueVenues: integer('unique_venues').notNull(),
    placedByAddress: integer('placed_by_address').notNull(),
    placedByLocation: integer('placed_by_location').notNull(),
    /** Venues without a name from any source, shown under a generated label (ADR 0040). */
    generatedNames: integer('generated_names').notNull().default(0),
    refreshedAt: tstz('refreshed_at').notNull(),
  },
  (t) => [
    // The report reads one province (or '*') with every label: the primary key's prefix.
    primaryKey({ name: 'coverage_stats_pk', columns: [t.provinceId, t.sourceLabel] }),
    check('coverage_stats_province_ck', sql.raw(`province_id ~ ${PROVINCE}`)),
    check('coverage_stats_label_ck', sql.raw(`source_label = '*' or source_label ~ ${LABEL}`)),
    check(
      'coverage_stats_counts_ck',
      sql`${t.venues} >= 0 and ${t.withPrice} between 0 and ${t.venues}
        and ${t.withPhone} between 0 and ${t.venues} and ${t.withZalo} between 0 and ${t.venues}
        and ${t.withLocation} between 0 and ${t.venues} and ${t.withHours} between 0 and ${t.venues}
        and ${t.withPhotos} between 0 and ${t.venues} and ${t.verified} between 0 and ${t.venues}
        and ${t.multiSource} between 0 and ${t.venues} and ${t.uniqueVenues} between 0 and ${t.venues}
        and ${t.locationPrecise} + ${t.locationApproximate} + ${t.locationCoarse} + ${t.locationUnknown} = ${t.withLocation}
        and ${t.placedByAddress} + ${t.placedByLocation} <= ${t.venues}`,
    ),
    check('coverage_stats_generated_ck', sql`${t.generatedNames} between 0 and ${t.venues}`),
  ],
)

export const coverageOverlap = pgTable(
  'coverage_overlap',
  {
    provinceId: text('province_id').notNull(),
    /** sourceA < sourceB: each pair once. */
    sourceA: text('source_a').notNull(),
    sourceB: text('source_b').notNull(),
    venues: integer('venues').notNull(),
    refreshedAt: tstz('refreshed_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'coverage_overlap_pk', columns: [t.provinceId, t.sourceA, t.sourceB] }),
    check('coverage_overlap_province_ck', sql.raw(`province_id ~ ${PROVINCE}`)),
    // Byte order (collate "C"), as the refresh and the domain sort them.
    check('coverage_overlap_pair_ck', sql`${t.sourceA} collate "C" < ${t.sourceB} collate "C"`),
    check('coverage_overlap_venues_ck', sql`${t.venues} > 0`),
  ],
)

/** Venues per sport and province ('*': nationwide), with what is known for that sport (ADR 0058). */
export const coverageSportStats = pgTable(
  'coverage_sport_stats',
  {
    provinceId: text('province_id').notNull(),
    sport: text('sport').notNull(),
    venues: integer('venues').notNull(),
    publishable: integer('publishable').notNull(),
    withPrice: integer('with_price').notNull(),
    withCourts: integer('with_courts').notNull(),
    withSurface: integer('with_surface').notNull(),
    withCover: integer('with_cover').notNull(),
    withContact: integer('with_contact').notNull(),
    refreshedAt: tstz('refreshed_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'coverage_sport_stats_pk', columns: [t.provinceId, t.sport] }),
    check('coverage_sport_stats_province_ck', sql.raw(`province_id ~ ${PROVINCE}`)),
    check(
      'coverage_sport_stats_sport_ck',
      sql.raw(`sport in (${venueSport.options.map((s) => `'${s}'`).join(', ')})`),
    ),
    check(
      'coverage_sport_stats_counts_ck',
      sql`${t.venues} > 0 and ${t.publishable} between 0 and ${t.venues}
        and ${t.withPrice} between 0 and ${t.venues} and ${t.withCourts} between 0 and ${t.venues}
        and ${t.withSurface} between 0 and ${t.venues} and ${t.withCover} between 0 and ${t.venues}
        and ${t.withContact} between 0 and ${t.venues}`,
    ),
  ],
)

export const CRAWL_COVERAGE_TABLES = [
  'crawl_social_targets',
  'crawl_ref_state',
  'crawl_change_events',
  'venue_coverage',
  'venue_coverage_sources',
  'coverage_stats',
  'coverage_sport_stats',
  'coverage_overlap',
] as const
