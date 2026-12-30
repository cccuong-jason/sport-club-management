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
import { crawlRuns } from './crawler-schema'
import { uuidv7 } from './uuidv7'

/*
 * Crawl registry, per-unit state and URL frontier (ADR 0035). Global crawler bookkeeping like
 * crawler-schema.ts: no club data, no personal data, written only by the worker as
 * scm_crawler (drizzle/0032_crawl_registry_rls.sql). Kinds are text with a CHECK, times are
 * timestamptz in UTC, sizes are integers in metres and milliseconds.
 *
 *   crawl_sources   one row per source (config/sources.json copied in at worker start; an
 *                   operator's `enabled` switch survives the copy). last_* columns are a
 *                   projection of the source's last finished run (crawl_runs stays the log).
 *   crawl_cells     discovery state per (area, source, unit): lease, cursor, due time. Makes a
 *                   nationwide crawl resumable and incremental.
 *   crawl_frontier  every URL discovery found, once per canonical URL: who fetches it,
 *                   priority, lease, retries with backoff, validators for conditional requests.
 *   crawl_source_items  (ADR 0038) what a dataset source (an OSM extract) listed for an area
 *                   on its last run, per item: present or not_seen. A projection of...
 *   crawl_item_events   ...this append-only log of transitions (first_seen, not_seen,
 *                   seen_again). Objects that leave the dataset are never deleted anywhere.
 */

const ADAPTERS = `'osm','google_places','web_page','web_search','directory','osm_extract','commoncrawl','overture','exa','stub'`
const SOURCES = `'google_places','osm','web_page','facebook_page','tiktok','directory_site','overture'`

export const crawlSources = pgTable(
  'crawl_sources',
  {
    id: text('id').primaryKey(),
    adapter: text('adapter').notNull(),
    candidateSource: text('candidate_source').notNull(),
    description: text('description').notNull().default(''),
    baseUrl: text('base_url'),
    /** robots.txt-style path patterns this source may fetch on its host; empty: all. */
    allowedPaths: jsonb('allowed_paths').$type<string[]>().notNull().default([]),
    rateLimitMs: integer('rate_limit_ms').notNull(),
    robotsPolicy: text('robots_policy').notNull().default('respect'),
    enabled: boolean('enabled').notNull().default(true),
    granularity: text('granularity').notNull().default('area'),
    /** Grid cell size for cell sources, in metres; null uses the area's. */
    cellSizeM: integer('cell_size_m'),
    recrawlDays: integer('recrawl_days').notNull().default(30),
    priority: integer('priority').notNull().default(50),
    /** Adapter settings (engine, parser...), validated by the crawler, never secrets. */
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    /**
     * trusted, or probation (ADR 0048): a source whose precision on the golden set is below
     * the gate. Its observations are kept but neither corroborate nor publish a venue.
     */
    trust: text('trust').notNull().default('trusted'),
    lastRunId: uuid('last_run_id').references(() => crawlRuns.id, { onDelete: 'set null' }),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastStatus: text('last_status'),
    /** Counters of the last finished run (fetched, candidates, emitted...). */
    lastStats: jsonb('last_stats').$type<Record<string, number>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('crawl_sources_id_chk', sql`${t.id} ~ '^[a-z][a-z0-9_]{1,40}$'`),
    check('crawl_sources_adapter_chk', sql.raw(`adapter in (${ADAPTERS})`)),
    check('crawl_sources_candidate_source_chk', sql.raw(`candidate_source in (${SOURCES})`)),
    check(
      'crawl_sources_robots_chk',
      sql`${t.robotsPolicy} in ('respect', 'own_service', 'dataset_download')`,
    ),
    check('crawl_sources_granularity_chk', sql`${t.granularity} in ('area', 'cell', 'locality')`),
    check('crawl_sources_trust_chk', sql`${t.trust} in ('trusted', 'probation')`),
    check('crawl_sources_rate_chk', sql`${t.rateLimitMs} between 100 and 600000`),
    check(
      'crawl_sources_cell_chk',
      sql`${t.cellSizeM} is null or ${t.cellSizeM} between 200 and 100000`,
    ),
    check('crawl_sources_recrawl_chk', sql`${t.recrawlDays} between 1 and 3650`),
    check('crawl_sources_priority_chk', sql`${t.priority} between 0 and 100`),
    check(
      'crawl_sources_last_status_chk',
      sql`${t.lastStatus} is null or ${t.lastStatus} in ('succeeded', 'failed', 'stopped')`,
    ),
    check(
      'crawl_sources_directory_chk',
      sql`${t.adapter} <> 'directory' or ${t.baseUrl} is not null`,
    ),
  ],
)

export const crawlCells = pgTable(
  'crawl_cells',
  {
    areaId: text('area_id').notNull(),
    sourceId: text('source_id')
      .notNull()
      .references(() => crawlSources.id, { onDelete: 'cascade' }),
    /** g<sizeKm>:<index> for grid cells, l:<slug> for localities, area for the whole area. */
    cellKey: text('cell_key').notNull(),
    status: text('status').notNull().default('pending'),
    /** Where an interrupted discovery stopped (adapter-defined, small). */
    cursor: jsonb('cursor'),
    attempts: integer('attempts').notNull().default(0),
    dueAt: timestamp('due_at', { withTimezone: true }),
    /** The run holding the lease: a token, not a reference (it must not change under a lease). */
    leaseRunId: uuid('lease_run_id'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    lastRunId: uuid('last_run_id').references(() => crawlRuns.id, { onDelete: 'set null' }),
    lastErrorCode: text('last_error_code'),
    found: integer('found').notNull().default(0),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /**
     * Adaptive recrawl (ADR 0036): the current interval in hours (null: the source's
     * recrawl days), and what the last run that adapted it saw. A run adapts a row once:
     * adapted_run_id and adapt_base_hours make a retried or repeated outcome a no-op.
     */
    recrawlHours: integer('recrawl_hours'),
    unchangedStreak: integer('unchanged_streak').notNull().default(0),
    changeCount: integer('change_count').notNull().default(0),
    lastChangedAt: timestamp('last_changed_at', { withTimezone: true }),
    adaptedRunId: uuid('adapted_run_id'),
    adaptBaseHours: integer('adapt_base_hours'),
    adaptChanged: boolean('adapt_changed').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Claims look rows up by (area, source, key): the primary key is the index they need.
    primaryKey({ name: 'crawl_cells_pk', columns: [t.areaId, t.sourceId, t.cellKey] }),
    check('crawl_cells_status_chk', sql`${t.status} in ('pending', 'running', 'done', 'failed')`),
    check('crawl_cells_key_chk', sql`${t.cellKey} ~ '^(area|g[0-9.]+:[0-9]+|l:[a-z0-9-]{1,60})$'`),
    check(
      'crawl_cells_adapt_chk',
      sql`(${t.recrawlHours} is null or ${t.recrawlHours} between 1 and 87600) and ${t.unchangedStreak} >= 0 and ${t.changeCount} >= 0`,
    ),
    check('crawl_cells_counts_chk', sql`${t.attempts} >= 0 and ${t.found} >= 0`),
    check(
      'crawl_cells_lease_chk',
      sql`(${t.status} = 'running') = (${t.leaseRunId} is not null and ${t.leaseUntil} is not null)`,
    ),
  ],
)

export const crawlFrontier = pgTable(
  'crawl_frontier',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    url: text('url').notNull(),
    canonicalUrl: text('canonical_url').notNull(),
    host: text('host').notNull(),
    /** Source that fetches it, source that found it, and the area it was found for. */
    sourceId: text('source_id')
      .notNull()
      .references(() => crawlSources.id, { onDelete: 'cascade' }),
    originSourceId: text('origin_source_id')
      .notNull()
      .references(() => crawlSources.id, { onDelete: 'cascade' }),
    areaId: text('area_id'),
    priority: integer('priority').notNull().default(50),
    status: text('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    dueAt: timestamp('due_at', { withTimezone: true }),
    /** The run holding the lease: a token, not a reference (it must not change under a lease). */
    leaseRunId: uuid('lease_run_id'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    etag: text('etag'),
    lastModified: text('last_modified'),
    contentSha256: text('content_sha256'),
    lastErrorCode: text('last_error_code'),
    lastFetchedAt: timestamp('last_fetched_at', { withTimezone: true }),
    /**
     * Adaptive recrawl (ADR 0036): the current interval in hours (null: the source's
     * recrawl days), and what the last run that adapted it saw. A run adapts a row once:
     * adapted_run_id and adapt_base_hours make a retried or repeated outcome a no-op.
     */
    recrawlHours: integer('recrawl_hours'),
    unchangedStreak: integer('unchanged_streak').notNull().default(0),
    changeCount: integer('change_count').notNull().default(0),
    lastChangedAt: timestamp('last_changed_at', { withTimezone: true }),
    adaptedRunId: uuid('adapted_run_id'),
    adaptBaseHours: integer('adapt_base_hours'),
    adaptChanged: boolean('adapt_changed').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // De-duplication: one row per canonical URL, enforced by the database.
    uniqueIndex('crawl_frontier_canonical_url_key').on(t.canonicalUrl),
    // claimDue: leftovers of one origin source and area, oldest due first.
    index('crawl_frontier_origin_due_idx').on(t.originSourceId, t.areaId, t.dueAt),
    check('crawl_frontier_status_chk', sql`${t.status} in ('queued', 'claimed', 'done', 'failed')`),
    check('crawl_frontier_priority_chk', sql`${t.priority} between 0 and 100`),
    check(
      'crawl_frontier_adapt_chk',
      sql`(${t.recrawlHours} is null or ${t.recrawlHours} between 1 and 87600) and ${t.unchangedStreak} >= 0 and ${t.changeCount} >= 0`,
    ),
    check('crawl_frontier_attempts_chk', sql`${t.attempts} >= 0`),
    check('crawl_frontier_url_chk', sql`${t.canonicalUrl} ~ '^https://'`),
    check(
      'crawl_frontier_lease_chk',
      sql`(${t.status} = 'claimed') = (${t.leaseRunId} is not null and ${t.leaseUntil} is not null)`,
    ),
  ],
)

export const crawlSourceItems = pgTable(
  'crawl_source_items',
  {
    sourceId: text('source_id')
      .notNull()
      .references(() => crawlSources.id, { onDelete: 'cascade' }),
    areaId: text('area_id').notNull(),
    /** The item's id in the dataset (`way/123`), the candidates' sourceRef. */
    itemRef: text('item_ref').notNull(),
    status: text('status').notNull().default('present'),
    /** Dataset version (the extract's replication time) of the last run that listed or missed it. */
    version: timestamp('version', { withTimezone: true }).notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    notSeenSince: timestamp('not_seen_since', { withTimezone: true }),
    /** A token, not a reference (dry-run and old runs may be gone). */
    lastRunId: uuid('last_run_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Every reconcile reads and writes one (source, area): the primary key's prefix.
    primaryKey({ name: 'crawl_source_items_pk', columns: [t.sourceId, t.areaId, t.itemRef] }),
    check('crawl_source_items_status_chk', sql`${t.status} in ('present', 'not_seen')`),
    check('crawl_source_items_ref_chk', sql`char_length(${t.itemRef}) between 1 and 200`),
    check(
      'crawl_source_items_not_seen_chk',
      sql`(${t.status} = 'not_seen') = (${t.notSeenSince} is not null)`,
    ),
  ],
)

export const crawlItemEvents = pgTable(
  'crawl_item_events',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    sourceId: text('source_id')
      .notNull()
      .references(() => crawlSources.id, { onDelete: 'cascade' }),
    areaId: text('area_id').notNull(),
    itemRef: text('item_ref').notNull(),
    event: text('event').notNull(),
    version: timestamp('version', { withTimezone: true }).notNull(),
    runId: uuid('run_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'crawl_item_events_event_chk',
      sql`${t.event} in ('first_seen', 'not_seen', 'seen_again')`,
    ),
    check('crawl_item_events_ref_chk', sql`char_length(${t.itemRef}) between 1 and 200`),
    // The closure rule reads the not_seen events of its window (ADR 0040).
    index('crawl_item_events_not_seen_idx')
      .on(t.version)
      .where(sql`${t.event} = 'not_seen'`),
  ],
)

export const CRAWL_REGISTRY_TABLES = [
  'crawl_sources',
  'crawl_cells',
  'crawl_frontier',
  'crawl_source_items',
  'crawl_item_events',
] as const
