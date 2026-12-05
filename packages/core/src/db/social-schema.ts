import {
  SocialActor,
  SocialHaltReason,
  SocialPlatform,
  SocialSourceEventKind,
  SocialSourceStatus,
} from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import {
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { crawlRuns } from './crawler-schema'
import { uuidv7 } from './uuidv7'

/*
 * Social sources through a headless browser (ADR 0033). Global crawler bookkeeping like
 * crawler-schema.ts: no club_id and no personal data (no account names, no posters, no URLs
 * of people). The worker writes as scm_crawler; the API's owner controls act as
 * scm_social_operator (drizzle 0028).
 *
 * - social_sources: state per platform (active / halted / paused), a projection of
 * - social_source_events: append-only log of halts, pauses and resumes.
 * - social_account_usage: the daily navigation budget per platform account and local day.
 * - social_target_visits: when each configured target was last visited and is next due.
 */

const tstz = (name: string) => timestamp(name, { withTimezone: true })

const oneOf = (col: AnyPgColumn, e: { options: readonly string[] }): SQL =>
  sql`${col} in (${sql.raw(e.options.map((o) => `'${o}'`).join(', '))})`

export const socialSources = pgTable(
  'social_sources',
  {
    platform: text('platform').primaryKey(),
    status: text('status').notNull().default('active'),
    /** Halt reason or `owner_paused`; null when active. */
    reason: text('reason'),
    /** When the current status began. */
    since: tstz('since').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('social_sources_platform_ck', oneOf(t.platform, SocialPlatform)),
    check('social_sources_status_ck', oneOf(t.status, SocialSourceStatus)),
    check(
      'social_sources_reason_ck',
      // coalesce: a null reason makes `in (...)` null, which a CHECK would let through.
      sql`coalesce((${t.status} = 'active' and ${t.reason} is null)
        or (${t.status} = 'halted' and ${oneOf(t.reason, SocialHaltReason)})
        or (${t.status} = 'paused' and ${t.reason} = 'owner_paused'), false)`,
    ),
  ],
)

export const socialSourceEvents = pgTable(
  'social_source_events',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    platform: text('platform').notNull(),
    kind: text('kind').notNull(),
    reason: text('reason'),
    actor: text('actor').notNull(),
    /** The crawl run whose page showed the stop signal. */
    runId: uuid('run_id').references(() => crawlRuns.id, { onDelete: 'set null' }),
    occurredAt: tstz('occurred_at').notNull().defaultNow(),
  },
  (t) => [
    index('social_source_events_platform_idx').on(t.platform, t.occurredAt),
    check('social_source_events_platform_ck', oneOf(t.platform, SocialPlatform)),
    check('social_source_events_kind_ck', oneOf(t.kind, SocialSourceEventKind)),
    check('social_source_events_actor_ck', oneOf(t.actor, SocialActor)),
    check(
      'social_source_events_reason_ck',
      sql`coalesce((${t.kind} = 'resumed' and ${t.reason} is null)
        or (${t.kind} = 'halted' and ${oneOf(t.reason, SocialHaltReason)} and ${t.actor} = 'system')
        or (${t.kind} = 'paused' and ${t.reason} = 'owner_paused' and ${t.actor} = 'operator'), false)`,
    ),
  ],
)

export const socialAccountUsage = pgTable(
  'social_account_usage',
  {
    platform: text('platform').notNull(),
    /** Calendar day in Asia/Ho_Chi_Minh. */
    localDay: date('local_day').notNull(),
    navigations: integer('navigations').notNull().default(0),
    scrolls: integer('scrolls').notNull().default(0),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.platform, t.localDay] }),
    check('social_account_usage_platform_ck', oneOf(t.platform, SocialPlatform)),
    check('social_account_usage_counters_ck', sql`${t.navigations} >= 0 and ${t.scrolls} >= 0`),
  ],
)

export const socialTargetVisits = pgTable(
  'social_target_visits',
  {
    targetId: text('target_id').primaryKey(),
    platform: text('platform').notNull(),
    lastVisitedAt: tstz('last_visited_at').notNull(),
    /** A short outcome code (`visited`, `social_parse_empty`, `not_found`...). */
    lastOutcome: text('last_outcome').notNull(),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    nextDueAt: tstz('next_due_at').notNull(),
    lastRunId: uuid('last_run_id').references(() => crawlRuns.id, { onDelete: 'set null' }),
  },
  (t) => [
    check('social_target_visits_id_ck', sql`${t.targetId} ~ '^[a-z0-9][a-z0-9-]{0,63}$'`),
    check('social_target_visits_platform_ck', oneOf(t.platform, SocialPlatform)),
    check('social_target_visits_outcome_ck', sql`${t.lastOutcome} ~ '^[a-z][a-z0-9_]{0,63}$'`),
    check('social_target_visits_failures_ck', sql`${t.consecutiveFailures} >= 0`),
    check('social_target_visits_due_ck', sql`${t.nextDueAt} >= ${t.lastVisitedAt}`),
  ],
)

export const SOCIAL_TABLES = [
  'social_sources',
  'social_source_events',
  'social_account_usage',
  'social_target_visits',
] as const
