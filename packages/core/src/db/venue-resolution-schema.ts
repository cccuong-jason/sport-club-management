import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { uuidv7 } from './uuidv7'
import { observations, venues } from './venue-schema'

/*
 * Venue entity resolution and geocoding (ADR 0037). Global venue data like venue-schema.ts:
 * no club data, written only as scm_venue_writer (service jobs and operators), never readable
 * by scm_app (drizzle RLS migration). Kinds are text with a CHECK, keys UUIDv7, times
 * timestamptz in UTC.
 *
 *   venue_match_pairs   one row per scored venue pair (a < b): score, band, features, status.
 *                       The review queue is its open review-band rows.
 *   venue_merge_events  append-only merge/split log; venues.merged_into_id is its projection.
 *   venue_match_labels  append-only operator decisions with a snapshot of both venues as the
 *                       matcher saw them: the labels that recalibrate the matcher.
 *   geocode_cache       every geocoder answer, kept permanently (Nominatim usage policy).
 *   venue_geocodes      geocoding state per venue: which address was geocoded, how it went.
 */

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7())
const tstz = (name: string) => timestamp(name, { withTimezone: true })

export const venueMatchPairs = pgTable(
  'venue_match_pairs',
  {
    id: id(),
    venueAId: uuid('venue_a_id')
      .notNull()
      .references(() => venues.id),
    venueBId: uuid('venue_b_id')
      .notNull()
      .references(() => venues.id),
    score: real('score').notNull(),
    probability: real('probability').notNull(),
    band: text('band').notNull(),
    status: text('status').notNull().default('open'),
    /** VenueMatchFeatures (contract). */
    features: jsonb('features').notNull(),
    contributions: jsonb('contributions').$type<Record<string, number>>().notNull(),
    vetoes: text('vetoes').array().notNull().default([]),
    matcherVersion: text('matcher_version').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: tstz('decided_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('venue_match_pairs_pair_key').on(t.venueAId, t.venueBId),
    // The review queue: open pairs of one band, best score first (keyset on score, id).
    index('venue_match_pairs_queue_idx').on(t.status, t.band, t.score, t.id),
    // Pairs of one venue (stale pairs after a merge, cannot-links on rescoring).
    index('venue_match_pairs_b_idx').on(t.venueBId),
    check('venue_match_pairs_order_ck', sql`${t.venueAId} < ${t.venueBId}`),
    check('venue_match_pairs_band_ck', sql`${t.band} in ('auto_merge', 'review', 'distinct')`),
    check(
      'venue_match_pairs_status_ck',
      sql`${t.status} in ('open', 'merged', 'kept_separate', 'superseded')`,
    ),
    check('venue_match_pairs_probability_ck', sql`${t.probability} between 0 and 1`),
    check(
      'venue_match_pairs_decided_ck',
      sql`(${t.status} in ('merged', 'kept_separate')) = (${t.decidedAt} is not null and ${t.decidedBy} is not null)`,
    ),
  ],
)

export const venueMergeEvents = pgTable(
  'venue_merge_events',
  {
    id: id(),
    kind: text('kind').notNull(),
    fromVenueId: uuid('from_venue_id')
      .notNull()
      .references(() => venues.id),
    intoVenueId: uuid('into_venue_id')
      .notNull()
      .references(() => venues.id),
    /** For a split: the merge it undoes (each merge at most once). */
    undoesEventId: uuid('undoes_event_id').references((): AnyPgColumn => venueMergeEvents.id),
    pairId: uuid('pair_id').references(() => venueMatchPairs.id),
    reason: text('reason').notNull(),
    actor: text('actor').notNull(),
    note: text('note'),
    score: real('score'),
    matcherVersion: text('matcher_version'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('venue_merge_events_undoes_key')
      .on(t.undoesEventId)
      .where(sql`${t.undoesEventId} is not null`),
    check('venue_merge_events_kind_ck', sql`${t.kind} in ('merge', 'split')`),
    check('venue_merge_events_reason_ck', sql`${t.reason} in ('auto_merge', 'operator', 'split')`),
    check(
      'venue_merge_events_split_ck',
      sql`(${t.kind} = 'split') = (${t.undoesEventId} is not null) and (${t.kind} = 'split') = (${t.reason} = 'split')`,
    ),
    check('venue_merge_events_distinct_ck', sql`${t.fromVenueId} <> ${t.intoVenueId}`),
    check('venue_merge_events_note_ck', sql`${t.note} is null or length(${t.note}) <= 500`),
  ],
)

export const venueMatchLabels = pgTable(
  'venue_match_labels',
  {
    id: id(),
    venueAId: uuid('venue_a_id')
      .notNull()
      .references(() => venues.id),
    venueBId: uuid('venue_b_id')
      .notNull()
      .references(() => venues.id),
    label: text('label').notNull(),
    source: text('source').notNull(),
    actor: text('actor').notNull(),
    pairId: uuid('pair_id').references(() => venueMatchPairs.id),
    mergeEventId: uuid('merge_event_id').references(() => venueMergeEvents.id),
    matcherVersion: text('matcher_version').notNull(),
    score: real('score'),
    features: jsonb('features'),
    /** The operator's note with the decision. */
    note: text('note'),
    /** MatchEntity snapshots, so the label replays as an evaluation pair later. */
    entityA: jsonb('entity_a').notNull(),
    entityB: jsonb('entity_b').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('venue_match_labels_order_ck', sql`${t.venueAId} < ${t.venueBId}`),
    check('venue_match_labels_label_ck', sql`${t.label} in ('same', 'different')`),
    check('venue_match_labels_note_ck', sql`${t.note} is null or length(${t.note}) <= 500`),
    check(
      'venue_match_labels_source_ck',
      sql`${t.source} in ('operator_merge', 'operator_keep_separate', 'operator_split')`,
    ),
  ],
)

export const geocodeCache = pgTable(
  'geocode_cache',
  {
    /** sha256 of provider, request version and the normalized query. */
    cacheKey: text('cache_key').primaryKey(),
    provider: text('provider').notNull(),
    query: text('query').notNull(),
    status: text('status').notNull(),
    /** The provider's hits, reduced to what classification needs (GeocodeHit[]). */
    hits: jsonb('hits').notNull(),
    /** Licence text the provider sent (ODbL for OSM data). */
    attribution: text('attribution'),
    fetchedAt: tstz('fetched_at').notNull(),
  },
  (t) => [
    check('geocode_cache_key_ck', sql`${t.cacheKey} ~ '^[0-9a-f]{64}$'`),
    check('geocode_cache_provider_ck', sql`${t.provider} ~ '^[a-z][a-z0-9_]{1,30}$'`),
    check('geocode_cache_status_ck', sql`${t.status} in ('found', 'not_found')`),
    check('geocode_cache_query_ck', sql`length(${t.query}) between 1 and 500`),
  ],
)

export const venueGeocodes = pgTable(
  'venue_geocodes',
  {
    venueId: uuid('venue_id')
      .primaryKey()
      .references(() => venues.id, { onDelete: 'cascade' }),
    /** The address fact that was geocoded; a different address is geocoded again. */
    address: text('address').notNull(),
    status: text('status').notNull(),
    level: text('level'),
    confidence: real('confidence'),
    provider: text('provider'),
    cacheKey: text('cache_key').references(() => geocodeCache.cacheKey),
    requests: integer('requests').notNull().default(0),
    attempts: integer('attempts').notNull().default(1),
    lastErrorCode: text('last_error_code'),
    nextAttemptAt: tstz('next_attempt_at'),
    /** The rules this outcome was judged by, and the queries that were asked (ADR 0098). */
    judgeVersion: integer('judge_version').notNull().default(1),
    queryVersion: integer('query_version').notNull().default(1),
    /**
     * The geocoder observation in effect. Observations are never deleted, so an earlier pin that
     * is judged wrong stays in the log and no longer counts (recomputeVenue).
     */
    observationId: uuid('observation_id').references(() => observations.id, {
      onDelete: 'set null',
    }),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('venue_geocodes_judge_idx').on(t.judgeVersion),
    check('venue_geocodes_status_ck', sql`${t.status} in ('geocoded', 'no_match', 'failed')`),
    check(
      'venue_geocodes_level_ck',
      sql`coalesce(${t.level} in ('house', 'street', 'ward', 'district', 'province'), ${t.level} is null)`,
    ),
    check(
      'venue_geocodes_confidence_ck',
      sql`${t.confidence} is null or ${t.confidence} between 0 and 1`,
    ),
    check('venue_geocodes_counts_ck', sql`${t.requests} >= 0 and ${t.attempts} >= 1`),
    check(
      'venue_geocodes_geocoded_ck',
      sql`(${t.status} = 'geocoded') = (${t.level} is not null and ${t.confidence} is not null and ${t.cacheKey} is not null)`,
    ),
    check(
      'venue_geocodes_retry_ck',
      sql`(${t.status} = 'failed') = (${t.nextAttemptAt} is not null and ${t.lastErrorCode} is not null)`,
    ),
  ],
)

/** Internal venue tables of ADR 0037 (no scm_app access). */
export const VENUE_RESOLUTION_TABLES = [
  'venue_match_pairs',
  'venue_merge_events',
  'venue_match_labels',
  'geocode_cache',
  'venue_geocodes',
] as const
