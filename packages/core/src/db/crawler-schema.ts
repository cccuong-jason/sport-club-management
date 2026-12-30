import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'

/*
 * Crawler bookkeeping (Phase 1). Global, not club-owned: these tables hold no
 * club data and no personal data. They are written only by the worker, which
 * runs its queries as the role scm_crawler (drizzle/0008_crawler_rls.sql).
 * The application role scm_app has no grants on them, and RLS is forced with a
 * policy for scm_crawler only, so web and api code cannot read or write them.
 *
 * Source kinds are stored as text with a check, not a Postgres enum, so the
 * venue tables can own their own enum without a name clash.
 */

const SOURCES = `'google_places','osm','web_page','facebook_page','tiktok','directory_site','overture'`

/** One crawl of one area from one source. Counters are updated atomically by job handlers. */
export const crawlRuns = pgTable(
  'crawl_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    areaId: text('area_id').notNull(),
    source: text('source').notNull(),
    /** Registry id of the source (crawl_sources.id); null for runs before the registry. */
    sourceId: text('source_id'),
    trigger: text('trigger').notNull(),
    dryRun: boolean('dry_run').notNull().default(false),
    status: text('status').notNull().default('running'),
    /** Why a run ended early: budget_pages, budget_tokens, deadline, error code. */
    stopReason: text('stop_reason'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    deadlineAt: timestamp('deadline_at', { withTimezone: true }).notNull(),
    /** Jobs enqueued for this run and not yet in a terminal state. */
    jobsPending: integer('jobs_pending').notNull().default(0),
    discovered: integer('discovered').notNull().default(0),
    pagesFetched: integer('pages_fetched').notNull().default(0),
    snapshots: integer('snapshots').notNull().default(0),
    extracted: integer('extracted').notNull().default(0),
    candidates: integer('candidates').notNull().default(0),
    emitted: integer('emitted').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    errors: integer('errors').notNull().default(0),
    llmCalls: integer('llm_calls').notNull().default(0),
    llmInputTokens: integer('llm_input_tokens').notNull().default(0),
    llmOutputTokens: integer('llm_output_tokens').notNull().default(0),
    /** Tokens reserved by LLM calls in flight (settled to actual usage afterwards). */
    llmTokensReserved: integer('llm_tokens_reserved').notNull().default(0),
    maxPages: integer('max_pages').notNull(),
    maxLlmTokens: integer('max_llm_tokens').notNull(),
    /** Ingest outcomes by name, e.g. {"created": 3, "updated": 10}. */
    outcomes: jsonb('outcomes').$type<Record<string, number>>().notNull().default({}),
    /** Skip and error reasons by code, e.g. {"robots_disallowed": 2}. */
    reasons: jsonb('reasons').$type<Record<string, number>>().notNull().default({}),
    lastErrorCode: text('last_error_code'),
  },
  (t) => [
    index('crawl_runs_area_source_idx').on(t.areaId, t.source, t.startedAt),
    check(
      'crawl_runs_source_id_chk',
      sql`${t.sourceId} is null or ${t.sourceId} ~ '^[a-z][a-z0-9_]{1,40}$'`,
    ),
    check('crawl_runs_source_chk', sql.raw(`source in (${SOURCES})`)),
    check('crawl_runs_trigger_chk', sql`${t.trigger} in ('cli', 'schedule', 'api')`),
    check(
      'crawl_runs_status_chk',
      sql`${t.status} in ('running', 'succeeded', 'failed', 'stopped')`,
    ),
    check('crawl_runs_counters_chk', sql`${t.jobsPending} >= 0 and ${t.pagesFetched} >= 0`),
  ],
)

/**
 * Raw documents the crawler fetched. The bytes live in Storage under `key`
 * (content-addressed: crawl/<source>/<sha256>.<ext>); this row is the index.
 */
export const crawlSnapshots = pgTable(
  'crawl_snapshots',
  {
    key: text('key').primaryKey(),
    runId: uuid('run_id').references(() => crawlRuns.id, { onDelete: 'set null' }),
    source: text('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    url: text('url'),
    /** What the document is, so extract() knows how to read it: osm-overpass, places-details, html, image. */
    kind: text('kind').notNull(),
    contentType: text('content_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    httpStatus: integer('http_status'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    /** Publication date the document states about itself, when detectable. */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    /** Storage keys of related snapshots (e.g. price-board images found on a page). */
    related: jsonb('related').$type<string[]>().notNull().default([]),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crawl_snapshots_ref_idx').on(t.source, t.sourceRef),
    // A run's documents in the ops portal (ADR 0044).
    index('crawl_snapshots_run_idx').on(t.runId),
    check('crawl_snapshots_source_chk', sql.raw(`source in (${SOURCES})`)),
  ],
)

/** Idempotency: a job whose key is here has already had its effect. */
export const crawlJobKeys = pgTable('crawl_job_keys', {
  key: text('key').primaryKey(),
  queue: text('queue').notNull(),
  runId: uuid('run_id').references(() => crawlRuns.id, { onDelete: 'set null' }),
  outcome: text('outcome'),
  completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow(),
})

/** Per-host rate limit shared by every worker process: the next free request slot. */
export const crawlHostSlots = pgTable('crawl_host_slots', {
  host: text('host').primaryKey(),
  nextSlotAt: timestamp('next_slot_at', { withTimezone: true }).notNull(),
})

/**
 * What paid discovery APIs (Exa, ADR 0058) used, per local day and per run: the two caps are
 * checked and reserved here before a call. Cost is in micro-dollars.
 */
export const crawlApiUsage = pgTable(
  'crawl_api_usage',
  {
    provider: text('provider').notNull(),
    /** `day:2026-12-23` (Asia/Ho_Chi_Minh) or `run:<run id>`. */
    scope: text('scope').notNull(),
    requests: integer('requests').notNull().default(0),
    /** Settled cost plus what calls in flight reserved. */
    costMicros: bigint('cost_micros', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'crawl_api_usage_pk', columns: [t.provider, t.scope] }),
    check('crawl_api_usage_provider_ck', sql`${t.provider} ~ '^[a-z][a-z0-9_]{1,40}$'`),
    check(
      'crawl_api_usage_scope_ck',
      sql`${t.scope} ~ '^(day:[0-9]{4}-[0-9]{2}-[0-9]{2}|run:[0-9a-f-]{36})$'`,
    ),
    check('crawl_api_usage_counts_ck', sql`${t.requests} >= 0 and ${t.costMicros} >= 0`),
  ],
)

export const CRAWLER_TABLES = [
  'crawl_runs',
  'crawl_snapshots',
  'crawl_job_keys',
  'crawl_host_slots',
  'crawl_api_usage',
] as const
