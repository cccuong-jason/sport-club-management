import { JobName, type JobHealth, type JobRunStatus } from '@scm/contract'

/*
 * Periodic jobs (ADR 0031): one definition per job, pure data. The worker's scheduler
 * applies config (switches, cron overrides) and registers the effective definitions in
 * scheduled_jobs, where the API reads them to compute health.
 */

export const SCHEDULE_TIMEZONE = 'Asia/Ho_Chi_Minh'

const MINUTE = 60
const HOUR = 60 * MINUTE

export type OpsJobDefinition = {
  name: JobName
  /** Five-field cron in Asia/Ho_Chi_Minh. */
  cron: string
  /** No success for this long (or since registration, before the first run) = late. */
  staleAfterSeconds: number
  /** Lease length; the holder renews it every third of this while it runs. */
  leaseTtlSeconds: number
  /** Log runs that did nothing (all counters zero). Off for high-frequency jobs. */
  logNoop: boolean
  /** A missed occurrence (worker down at that time) still runs once when it comes back. */
  catchUp: boolean
}

export const OPS_JOBS: Record<JobName, OpsJobDefinition> = {
  venue_truth_recompute: {
    name: 'venue_truth_recompute',
    cron: '0 3 * * *',
    staleAfterSeconds: 26 * HOUR,
    leaseTtlSeconds: 10 * MINUTE,
    logNoop: true,
    catchUp: true,
  },
  discovery_refresh: {
    name: 'discovery_refresh',
    cron: '*/15 * * * *',
    staleAfterSeconds: 45 * MINUTE,
    leaseTtlSeconds: 5 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  match_sweep: {
    name: 'match_sweep',
    cron: '* * * * *',
    staleAfterSeconds: 5 * MINUTE,
    leaseTtlSeconds: 2 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  verification_tick: {
    name: 'verification_tick',
    cron: '*/10 * * * *',
    staleAfterSeconds: 30 * MINUTE,
    leaseTtlSeconds: 15 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  notify_dispatch: {
    name: 'notify_dispatch',
    cron: '* * * * *',
    staleAfterSeconds: 5 * MINUTE,
    leaseTtlSeconds: 5 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  notify_deliver: {
    name: 'notify_deliver',
    cron: '* * * * *',
    staleAfterSeconds: 5 * MINUTE,
    leaseTtlSeconds: 10 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  notify_sweep: {
    name: 'notify_sweep',
    cron: '*/5 * * * *',
    staleAfterSeconds: 15 * MINUTE,
    leaseTtlSeconds: 5 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  retention: {
    name: 'retention',
    cron: '30 3 * * *',
    staleAfterSeconds: 26 * HOUR,
    leaseTtlSeconds: 10 * MINUTE,
    logNoop: true,
    catchUp: true,
  },
  rate_limit_cleanup: {
    name: 'rate_limit_cleanup',
    cron: '*/15 * * * *',
    staleAfterSeconds: 45 * MINUTE,
    leaseTtlSeconds: 5 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  // The inquiry agent (ADR 0032): one worker only; off unless INQUIRY_AGENT is set.
  inquiry_agent_tick: {
    name: 'inquiry_agent_tick',
    cron: '* * * * *',
    staleAfterSeconds: 5 * MINUTE,
    leaseTtlSeconds: 10 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  // Social sources (ADR 0033): one worker with the browser; off unless SOCIAL_CRAWL is set.
  // A halted platform fails every run (social_source_halted) so /health/jobs alerts.
  social_crawl_tick: {
    name: 'social_crawl_tick',
    cron: '*/20 * * * *',
    staleAfterSeconds: 90 * MINUTE,
    leaseTtlSeconds: 15 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  // Deletes social snapshots (raw pages) after SOCIAL_SNAPSHOT_RETENTION_DAYS.
  social_retention: {
    name: 'social_retention',
    cron: '45 3 * * *',
    staleAfterSeconds: 26 * HOUR,
    leaseTtlSeconds: 10 * MINUTE,
    logNoop: true,
    catchUp: true,
  },
  // Crawl data at scale (ADR 0034): snapshot retention, blob collection, job keys.
  crawl_retention: {
    name: 'crawl_retention',
    cron: '15 4 * * *',
    staleAfterSeconds: 26 * HOUR,
    leaseTtlSeconds: 30 * MINUTE,
    logNoop: true,
    catchUp: true,
  },
  // Coverage projection (ADR 0036): after the nightly recompute; reports read its aggregates.
  crawl_coverage_refresh: {
    name: 'crawl_coverage_refresh',
    cron: '30 5 * * *',
    staleAfterSeconds: 26 * HOUR,
    leaseTtlSeconds: 30 * MINUTE,
    logNoop: true,
    catchUp: true,
  },
  // Geocoding (ADR 0037): a few addresses per tick, paced by the provider's usage policy
  // (the public Nominatim: one request per 15 s for scheduled scripts). Off unless GEOCODER.
  venue_geocode: {
    name: 'venue_geocode',
    cron: '*/5 * * * *',
    staleAfterSeconds: 30 * MINUTE,
    leaseTtlSeconds: 10 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  // Entity resolution (ADR 0037): score blocked venue pairs, auto-merge, queue reviews. After
  // the nightly recompute so facts are fresh.
  venue_dedupe: {
    name: 'venue_dedupe',
    cron: '30 3 * * *',
    staleAfterSeconds: 26 * HOUR,
    leaseTtlSeconds: 30 * MINUTE,
    logNoop: true,
    catchUp: true,
  },
  // OSM extract (ADR 0038): download and parse the week's extract when its md5 changed, then
  // start one osm_extract run per province. Off without CRAWL_CACHE_DIR.
  osm_extract_refresh: {
    name: 'osm_extract_refresh',
    cron: '30 2 * * 1',
    staleAfterSeconds: 8 * 24 * HOUR,
    leaseTtlSeconds: 30 * MINUTE,
    logNoop: true,
    catchUp: true,
  },
  // Overture Places (ADR 0073): releases come out in the third week of a month. Does nothing
  // while the source is switched off, which it is until the owner turns it on.
  overture_refresh: {
    name: 'overture_refresh',
    cron: '0 3 25 * *',
    staleAfterSeconds: 33 * 24 * HOUR,
    leaseTtlSeconds: 30 * MINUTE,
    logNoop: true,
    catchUp: true,
  },
  // Player card (ADR 0039): auto-confirm due rosters, drain the stats queue (reputations,
  // skills, peer-rating aggregation), refresh province percentiles.
  player_stats_refresh: {
    name: 'player_stats_refresh',
    cron: '*/5 * * * *',
    staleAfterSeconds: 30 * MINUTE,
    leaseTtlSeconds: 10 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  // SEO pages (ADR 0043): place venues whose address or pin changed, rebuild area pages.
  seo_pages_refresh: {
    name: 'seo_pages_refresh',
    cron: '*/30 * * * *',
    staleAfterSeconds: 3 * HOUR,
    leaseTtlSeconds: 20 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  // Outlines of the map's areas (ADR 0067): rebuilt when the cached extract is another one.
  area_outlines_refresh: {
    name: 'area_outlines_refresh',
    cron: '20 * * * *',
    staleAfterSeconds: 6 * HOUR,
    leaseTtlSeconds: 20 * MINUTE,
    logNoop: false,
    catchUp: true,
  },
  // SEO pages: turn venue.page_changed / venue.merged outbox events into cache revalidation.
  seo_revalidate: {
    name: 'seo_revalidate',
    cron: '* * * * *',
    staleAfterSeconds: 15 * MINUTE,
    leaseTtlSeconds: 5 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  // Ops portal (ADR 0044): start the crawl runs operators requested (crawl_run_requests).
  crawl_run_requests: {
    name: 'crawl_run_requests',
    cron: '* * * * *',
    staleAfterSeconds: 10 * MINUTE,
    leaseTtlSeconds: 5 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  // Crawl-only verification (ADR 0045): the LLM judge over conflicting, stale and
  // single-source facts, after the nightly recompute; a run without a key logs
  // `not_configured` and changes nothing.
  crawl_verification_judge: {
    name: 'crawl_verification_judge',
    cron: '30 4 * * *',
    staleAfterSeconds: 26 * HOUR,
    leaseTtlSeconds: 30 * MINUTE,
    logNoop: true,
    catchUp: true,
  },
  // Per-source accuracy and prior proposals (ADR 0045), weekly.
  source_accuracy_refresh: {
    name: 'source_accuracy_refresh',
    cron: '0 5 * * 1',
    staleAfterSeconds: 8 * 24 * HOUR,
    leaseTtlSeconds: 30 * MINUTE,
    logNoop: true,
    catchUp: true,
  },
  // Games (ADR 0053): lapse move-up offers past their confirm deadline and pass the place on,
  // remind unpaid players before kick-off, mark finished games played.
  game_sweep: {
    name: 'game_sweep',
    cron: '* * * * *',
    staleAfterSeconds: 5 * MINUTE,
    leaseTtlSeconds: 2 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
  // Open games from other sites (ADR 0074): deletes the ones that are over, then reads the
  // sources while the switch (config module external_games) is on.
  external_games_refresh: {
    name: 'external_games_refresh',
    cron: '*/30 * * * *',
    staleAfterSeconds: 2 * HOUR,
    leaseTtlSeconds: 10 * MINUTE,
    logNoop: false,
    catchUp: false,
  },
}

export const JOB_NAMES = JobName.options

const CRON_RE = /^\S+( +\S+){4}$/

/** Five whitespace-separated fields (pg-boss validates the field values). */
export function isFiveFieldCron(cron: string): boolean {
  return CRON_RE.test(cron)
}

export class JobConfigError extends Error {
  constructor(
    readonly code: 'unknown_job' | 'invalid_cron' | 'duplicate_job',
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`)
    this.name = 'JobConfigError'
  }
}

const isJobName = (s: string): s is JobName => (JOB_NAMES as readonly string[]).includes(s)

/** `JOBS_DISABLED`: comma-separated job names. Unknown names are a config error. */
export function parseJobList(raw: string | undefined): JobName[] {
  const out: JobName[] = []
  for (const part of (raw ?? '').split(',')) {
    const name = part.trim()
    if (name === '') continue
    if (!isJobName(name)) throw new JobConfigError('unknown_job', name)
    if (!out.includes(name)) out.push(name)
  }
  return out
}

/** `JOB_CRONS`: `name=cron;name=cron` (cron fields contain spaces and commas, never `;`). */
export function parseJobCrons(raw: string | undefined): Partial<Record<JobName, string>> {
  const out: Partial<Record<JobName, string>> = {}
  for (const part of (raw ?? '').split(';')) {
    if (part.trim() === '') continue
    const at = part.indexOf('=')
    const name = (at < 0 ? part : part.slice(0, at)).trim()
    const cron = (at < 0 ? '' : part.slice(at + 1)).trim().replace(/\s+/g, ' ')
    if (!isJobName(name)) throw new JobConfigError('unknown_job', name)
    if (name in out) throw new JobConfigError('duplicate_job', name)
    if (!isFiveFieldCron(cron)) throw new JobConfigError('invalid_cron', name)
    out[name] = cron
  }
  return out
}

export type JobSwitches = {
  /** Master switch: false disables every job. */
  scheduler: boolean
  disabled: readonly JobName[]
  crons: Partial<Record<JobName, string>>
}

export type EffectiveJob = OpsJobDefinition & { enabled: boolean; timezone: string }

/** Definitions with config applied, in JOB_NAMES order. */
export function effectiveJobs(s: JobSwitches): EffectiveJob[] {
  return JOB_NAMES.map((name) => ({
    ...OPS_JOBS[name],
    cron: s.crons[name] ?? OPS_JOBS[name].cron,
    enabled: s.scheduler && !s.disabled.includes(name),
    timezone: SCHEDULE_TIMEZONE,
  }))
}

export type JobState = {
  enabled: boolean
  staleAfterSeconds: number
  registeredAt: Date
  leaseUntil: Date | null
  lastStatus: JobRunStatus | null
  lastSuccessAt: Date | null
}

/**
 * Health of one job at `now` (ADR 0031), first match wins: disabled, running (a live
 * lease), failing (the last run did not succeed), ok (a success within the stale window),
 * never_run (no run yet, registered within the window), late.
 */
export function jobHealth(s: JobState, now: Date): JobHealth {
  if (!s.enabled) return 'disabled'
  const t = now.getTime()
  if (s.leaseUntil && s.leaseUntil.getTime() > t) return 'running'
  if (s.lastStatus === 'failed' || s.lastStatus === 'abandoned') return 'failing'
  const window = s.staleAfterSeconds * 1000
  if (s.lastSuccessAt && t - s.lastSuccessAt.getTime() <= window) return 'ok'
  if (!s.lastSuccessAt && s.lastStatus === null && t - s.registeredAt.getTime() <= window) {
    return 'never_run'
  }
  return 'late'
}

export const DEGRADED_HEALTH: readonly JobHealth[] = ['late', 'failing']

/** Counts per health and the overall status for monitors. */
export function summarizeHealth(healths: readonly JobHealth[]) {
  const counts: Record<JobHealth, number> = {
    disabled: 0,
    never_run: 0,
    running: 0,
    ok: 0,
    late: 0,
    failing: 0,
  }
  for (const h of healths) counts[h]++
  const degraded = DEGRADED_HEALTH.some((h) => counts[h] > 0)
  return { status: degraded ? ('degraded' as const) : ('ok' as const), counts }
}

/** A run that did nothing: every counter is zero (or there are none). */
export function isNoop(result: Readonly<Record<string, number>>): boolean {
  return Object.values(result).every((v) => v === 0)
}

const CODE_RE = /^[a-z0-9_.]{1,64}$/

/**
 * A stable code for an error, safe to store and show: a domain `problemCode`, a string
 * `code` (when it already looks like one), or the class name in snake case. Never the
 * message, which may hold data.
 */
export function errorCodeOf(err: unknown): string {
  if (err && typeof err === 'object') {
    for (const key of ['problemCode', 'code'] as const) {
      const v = (err as Record<string, unknown>)[key]
      if (typeof v === 'string' && CODE_RE.test(v)) return v
    }
    const name = (err as { name?: unknown }).name
    if (typeof name === 'string' && name !== '' && name !== 'Error') {
      const snake = name
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/[^A-Za-z0-9_.]+/g, '_')
        .toLowerCase()
        .slice(0, 64)
      if (CODE_RE.test(snake)) return snake
    }
  }
  return 'unknown_error'
}
