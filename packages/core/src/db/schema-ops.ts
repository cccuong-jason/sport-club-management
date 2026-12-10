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
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { JobName, JobRunStatus } from '@scm/contract'

/*
 * Operations (ADR 0031). Global tables, no club data:
 *
 * - scheduled_jobs: one row per periodic job, the projection. Its definition as the
 *   worker last registered it (enabled, cron, stale window), the lease of the run in
 *   progress (single flight across workers) and the outcome of the last run.
 * - job_runs: append-only log, one row per finished run (insert only; retention deletes).
 * - rate_limit_buckets: sliding-window counters shared by every API instance. Keys are
 *   sha256 hashes, never an address or a user id.
 *
 * Roles (drizzle/0024): scm_scheduler (worker) writes jobs and runs, scm_ops_reader (API)
 * reads them, scm_retention deletes old runs, scm_app owns the rate-limit buckets.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true })
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ')
const JOBS = list(JobName.options)

/** A five-field cron (minute hour day month weekday); pg-boss validates the fields. */
export const CRON_PATTERN = '^\\S+( +\\S+){4}$'
/** Stable error codes: lower-case words, dots and underscores. */
export const ERROR_CODE_PATTERN = '^[a-z0-9_.]{1,64}$'

export const scheduledJobs = pgTable(
  'scheduled_jobs',
  {
    job: text('job').primaryKey(),
    enabled: boolean('enabled').notNull(),
    cron: text('cron').notNull(),
    timezone: text('timezone').notNull(),
    staleAfterSeconds: integer('stale_after_seconds').notNull(),
    leaseTtlSeconds: integer('lease_ttl_seconds').notNull(),
    /** First registration; a job that never ran is late once this is older than its window. */
    registeredAt: ts('registered_at').notNull(),
    definitionUpdatedAt: ts('definition_updated_at').notNull(),
    leaseHolder: text('lease_holder'),
    leaseRunId: uuid('lease_run_id'),
    leaseAcquiredAt: ts('lease_acquired_at'),
    leaseUntil: ts('lease_until'),
    lastRunId: uuid('last_run_id'),
    lastStatus: text('last_status'),
    lastStartedAt: ts('last_started_at'),
    lastFinishedAt: ts('last_finished_at'),
    lastDurationMs: integer('last_duration_ms'),
    lastErrorCode: text('last_error_code'),
    lastResult: jsonb('last_result').$type<Record<string, number>>(),
    lastSuccessAt: ts('last_success_at'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('scheduled_jobs_job_ck', sql.raw(`job in (${JOBS})`)),
    check('scheduled_jobs_cron_ck', sql.raw(`cron ~ '${CRON_PATTERN}'`)),
    check('scheduled_jobs_timezone_ck', sql`length(${t.timezone}) between 1 and 64`),
    check(
      'scheduled_jobs_seconds_ck',
      sql`${t.staleAfterSeconds} > 0 and ${t.leaseTtlSeconds} > 0`,
    ),
    check(
      'scheduled_jobs_lease_ck',
      sql`(${t.leaseRunId} is null) = (${t.leaseHolder} is null)
        and (${t.leaseRunId} is null) = (${t.leaseAcquiredAt} is null)
        and (${t.leaseRunId} is null) = (${t.leaseUntil} is null)
        and (${t.leaseUntil} is null or ${t.leaseUntil} > ${t.leaseAcquiredAt})`,
    ),
    check(
      'scheduled_jobs_last_ck',
      sql.raw(`(last_status is null or last_status in (${list(JobRunStatus.options)}))
        and (last_status is null) = (last_run_id is null)
        and (last_status is null) = (last_finished_at is null)
        and (last_error_code is null or last_error_code ~ '${ERROR_CODE_PATTERN}')
        and (last_duration_ms is null or last_duration_ms >= 0)`),
    ),
    check('scheduled_jobs_failures_ck', sql`${t.consecutiveFailures} >= 0`),
  ],
)

export const jobRuns = pgTable(
  'job_runs',
  {
    /** UUIDv7: the run id the lease carried. */
    id: uuid('id').primaryKey(),
    job: text('job').notNull(),
    status: text('status').notNull(),
    /** Which worker ran it (`host:pid`). */
    holder: text('holder').notNull(),
    startedAt: ts('started_at').notNull(),
    finishedAt: ts('finished_at').notNull(),
    durationMs: integer('duration_ms').notNull(),
    errorCode: text('error_code'),
    result: jsonb('result')
      .$type<Record<string, number>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [
    // Status API: recent runs of one job; retention: old runs of one job.
    index('job_runs_job_started_idx').on(t.job, t.startedAt),
    check('job_runs_job_ck', sql.raw(`job in (${JOBS})`)),
    check('job_runs_status_ck', sql.raw(`status in (${list(JobRunStatus.options)})`)),
    check('job_runs_times_ck', sql`${t.finishedAt} >= ${t.startedAt} and ${t.durationMs} >= 0`),
    check(
      'job_runs_error_ck',
      sql.raw(
        `(status = 'succeeded') = (error_code is null) and (error_code is null or error_code ~ '${ERROR_CODE_PATTERN}')`,
      ),
    ),
    check('job_runs_holder_ck', sql`length(${t.holder}) between 1 and 200`),
  ],
)

export const rateLimitBuckets = pgTable(
  'rate_limit_buckets',
  {
    /** The budget, e.g. `discovery:anonymous`. */
    scope: text('scope').notNull(),
    /** sha256 of the caller key, base64url without padding (43 characters). */
    keyHash: text('key_hash').notNull(),
    windowStart: ts('window_start').notNull(),
    count: integer('count').notNull(),
    /** After this the bucket no longer counts, even as the previous window. */
    expiresAt: ts('expires_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'rate_limit_buckets_pk', columns: [t.scope, t.keyHash, t.windowStart] }),
    // Cleanup job: expired buckets, oldest first.
    index('rate_limit_buckets_expires_idx').on(t.expiresAt),
    check('rate_limit_buckets_count_ck', sql`${t.count} >= 1`),
    check('rate_limit_buckets_expiry_ck', sql`${t.expiresAt} > ${t.windowStart}`),
    check('rate_limit_buckets_scope_ck', sql`${t.scope} ~ '^[a-z0-9_.:-]{1,64}$'`),
    check('rate_limit_buckets_key_ck', sql`${t.keyHash} ~ '^[A-Za-z0-9_-]{43}$'`),
  ],
)
