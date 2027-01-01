import { z } from 'zod'

/*
 * Operations (ADR 0031): the worker's periodic jobs and their health. Job names are
 * stable codes, mirrored by CHECK constraints on scheduled_jobs and job_runs.
 */

export const JobName = z.enum([
  'venue_truth_recompute',
  'discovery_refresh',
  'match_sweep',
  'verification_tick',
  'notify_dispatch',
  'notify_deliver',
  'notify_sweep',
  'retention',
  'rate_limit_cleanup',
  'inquiry_agent_tick',
  'social_crawl_tick',
  'social_retention',
  'crawl_retention',
  'crawl_coverage_refresh',
  'venue_geocode',
  'venue_dedupe',
  'osm_extract_refresh',
  'overture_refresh',
  'player_stats_refresh',
  'seo_pages_refresh',
  'seo_revalidate',
  'area_outlines_refresh',
  'crawl_run_requests',
  'crawl_verification_judge',
  'source_accuracy_refresh',
  'game_sweep',
  'external_games_refresh',
])
export type JobName = z.infer<typeof JobName>

/** How a finished run ended. `abandoned`: its worker lost the lease (crash, stall). */
export const JobRunStatus = z.enum(['succeeded', 'failed', 'abandoned'])
export type JobRunStatus = z.infer<typeof JobRunStatus>

/**
 * disabled: switched off by config. never_run: enabled, no run yet, still within its first
 * stale window. running: a worker holds the lease. ok: last success within the stale window.
 * late: enabled and no success within the stale window. failing: the last run did not succeed.
 */
export const JobHealth = z.enum(['disabled', 'never_run', 'running', 'ok', 'late', 'failing'])
export type JobHealth = z.infer<typeof JobHealth>

const Instant = z.iso.datetime({ offset: true })
/** Counters a job reports, e.g. `{ venues: 120, statusChanges: 2 }`. */
const JobCounters = z.record(z.string(), z.number())

export const JobRunView = z.object({
  id: z.uuid(),
  status: JobRunStatus,
  startedAt: Instant,
  finishedAt: Instant,
  durationMs: z.number().int().nonnegative(),
  /** Stable code, never an error message. */
  errorCode: z.string().nullable(),
  result: JobCounters,
})
export type JobRunView = z.input<typeof JobRunView>

export const JobStatusView = z.object({
  job: JobName,
  enabled: z.boolean(),
  /** Five-field cron in `timezone`. */
  cron: z.string(),
  timezone: z.string(),
  staleAfterSeconds: z.number().int().positive(),
  health: JobHealth,
  running: z.object({ holder: z.string(), since: Instant, leaseUntil: Instant }).nullable(),
  lastRun: JobRunView.nullable(),
  lastSuccessAt: Instant.nullable(),
  consecutiveFailures: z.number().int().nonnegative(),
  /** Newest first; runs that did nothing are not logged for high-frequency jobs. */
  recentRuns: z.array(JobRunView),
})
export type JobStatusView = z.input<typeof JobStatusView>

export const JobStatusList = z.object({ items: z.array(JobStatusView), asOf: Instant })
export type JobStatusList = z.input<typeof JobStatusList>

/** Public summary for uptime monitors: no job names, no details. */
export const JobsHealthResponse = z.object({
  status: z.enum(['ok', 'degraded']),
  counts: z.record(JobHealth, z.number().int().nonnegative()),
  asOf: Instant,
})
export type JobsHealthResponse = z.input<typeof JobsHealthResponse>

export const JobStatusQuery = z.object({
  /** Recent runs per job, newest first. */
  runs: z.coerce.number().int().min(0).max(50).default(5),
})
export type JobStatusQuery = z.input<typeof JobStatusQuery>
