import { hostname } from 'node:os'
import { type PgBoss } from 'pg-boss'
import type { JobName } from '@scm/contract'
import {
  acquireJobLease,
  errorCodeOf,
  finishJobRun,
  isNoop,
  monotonicUuidv7,
  registerJobs,
  renewJobLease,
  type Database,
  type EffectiveJob,
} from '@scm/core'

/*
 * The one scheduler for every periodic job (ADR 0031).
 *
 * Each job is a pg-boss queue (policy `stately`: at most one queued and one active job)
 * fed by one `boss.schedule` entry keyed by the job name, in Asia/Ho_Chi_Minh. A job's
 * handler never runs bare: execute() first takes the job's lease in scheduled_jobs (one
 * locked upsert in core), so two workers, a pg-boss retry or a manual kick never overlap.
 * The lease is renewed every third of its TTL while the handler runs; a run that loses it
 * is told through its AbortSignal. Every run ends in finishJobRun: the run log (runs that
 * did nothing are skipped for high-frequency jobs) and the job's last outcome.
 *
 * Handlers return counters (`{ venues: 120 }`); errors become stable codes, never
 * messages. Correctness of the work itself never depends on the scheduler: every job is
 * idempotent on its own rows.
 */

export const JOB_QUEUES: Record<JobName, string> = {
  venue_truth_recompute: 'venue-truth-recompute',
  discovery_refresh: 'discovery-refresh',
  match_sweep: 'match-sweep-scan',
  verification_tick: 'venue-verification-tick',
  notify_dispatch: 'notify-dispatch',
  notify_deliver: 'notify-deliver',
  notify_sweep: 'notify-sweep',
  retention: 'ops-retention',
  rate_limit_cleanup: 'rate-limit-cleanup',
  inquiry_agent_tick: 'inquiry-agent-tick',
  social_crawl_tick: 'social-crawl-tick',
  social_retention: 'social-retention',
  crawl_retention: 'crawl-retention',
  crawl_coverage_refresh: 'crawl-coverage-refresh',
  venue_geocode: 'venue-geocode',
  venue_dedupe: 'venue-dedupe',
  osm_extract_refresh: 'osm-extract-refresh',
  overture_refresh: 'overture-refresh',
  player_stats_refresh: 'player-stats-refresh',
  seo_pages_refresh: 'seo-pages-refresh',
  seo_revalidate: 'seo-revalidate',
  area_outlines_refresh: 'area-outlines-refresh',
  crawl_run_requests: 'crawl-run-requests',
  crawl_verification_judge: 'crawl-verification-judge',
  source_accuracy_refresh: 'source-accuracy-refresh',
  game_sweep: 'game-sweep',
  external_games_refresh: 'external-games-refresh',
}

/** Schedules earlier versions wrote under other keys; removed on start so nothing fires twice. */
export const LEGACY_SCHEDULES: readonly { name: string; key: string }[] = [
  { name: 'match-sweep-scan', key: 'match-sweep' },
  { name: 'notify-dispatch', key: '' },
  { name: 'notify-deliver', key: '' },
  { name: 'notify-sweep', key: '' },
  { name: 'venue-verification-tick', key: '' },
]

export type JobContext = {
  now: () => Date
  /** Aborted when this run lost its lease; long handlers should stop between batches. */
  signal: AbortSignal
  log: (event: Record<string, unknown>) => void
}

export type JobHandler = (ctx: JobContext) => Promise<Record<string, number>>

export type RunOutcome =
  | { job: JobName; status: 'disabled' }
  | { job: JobName; status: 'skipped'; holder: string }
  | {
      job: JobName
      status: 'succeeded' | 'failed'
      runId: string
      durationMs: number
      result: Record<string, number>
      errorCode: string | null
      /** False when the lease was lost before the run finished (its outcome is not recorded). */
      held: boolean
    }

export type SchedulerDeps = {
  db: Database
  /** null: execute() only (tests, one-off runs); no queues. */
  boss: PgBoss | null
  jobs: readonly EffectiveJob[]
  handlers: Partial<Record<JobName, JobHandler>>
  /** Which worker holds leases (`host:pid` by default). */
  holder?: string
  now?: () => Date
  log?: (event: Record<string, unknown>) => void
  /** Renewal period override (tests); default a third of the lease TTL. */
  renewEveryMs?: (job: EffectiveJob) => number
}

/** Counters only: numbers from a nested result, keys joined with dots. */
export function counters(value: unknown, prefix = ''): Record<string, number> {
  const out: Record<string, number> = {}
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (prefix) out[prefix] = value
    return out
  }
  if (Array.isArray(value)) {
    if (prefix) out[prefix] = value.length
    return out
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      Object.assign(out, counters(v, prefix ? `${prefix}.${k}` : k))
    }
  }
  return out
}

/** A handler's failure with a stable code (e.g. some steps of a tick failed). */
export class JobError extends Error {
  constructor(
    readonly code: string,
    readonly result: Record<string, number> = {},
  ) {
    super(code)
    this.name = 'JobError'
  }
}

export function createScheduler(deps: SchedulerDeps) {
  const log = deps.log ?? (() => {})
  const now = deps.now ?? (() => new Date())
  const holder = (deps.holder ?? `${hostname()}:${process.pid}`).slice(0, 200)
  // A job without a handler in this process cannot run here: registered as disabled.
  const jobs = deps.jobs.map((j) => ({
    ...j,
    enabled: j.enabled && Boolean(deps.handlers[j.name]),
  }))
  const byName = new Map(jobs.map((j) => [j.name, j]))
  let scheduled = false

  async function execute(name: JobName): Promise<RunOutcome> {
    const job = byName.get(name)
    const handler = deps.handlers[name]
    if (!job || !job.enabled || !handler) return { job: name, status: 'disabled' }
    const startedAt = now()
    const runId = monotonicUuidv7(startedAt.getTime())
    const lease = await acquireJobLease(deps.db, {
      job: name,
      holder,
      runId,
      now: startedAt,
      ttlSeconds: job.leaseTtlSeconds,
    })
    if (!lease.acquired) {
      log({ event: 'job_skipped', job: name, reason: 'lease_held' })
      return { job: name, status: 'skipped', holder: lease.holder }
    }
    if (lease.abandoned) {
      log({ event: 'job_abandoned', job: name, runId: lease.abandoned.runId })
    }
    const abort = new AbortController()
    const period = deps.renewEveryMs?.(job) ?? (job.leaseTtlSeconds * 1000) / 3
    const timer = setInterval(() => {
      renewJobLease(deps.db, { job: name, runId, now: now(), ttlSeconds: job.leaseTtlSeconds })
        .then((held) => {
          if (!held && !abort.signal.aborted) {
            log({ event: 'job_lease_lost', job: name, runId })
            abort.abort()
          }
        })
        .catch((e: unknown) =>
          log({ event: 'job_lease_renew_error', job: name, code: errorCodeOf(e) }),
        )
    }, period)
    timer.unref()

    let status: 'succeeded' | 'failed' = 'succeeded'
    let result: Record<string, number> = {}
    let errorCode: string | null = null
    try {
      result = counters(await handler({ now, signal: abort.signal, log }))
    } catch (e) {
      status = 'failed'
      errorCode = abort.signal.aborted ? 'lease_lost' : errorCodeOf(e)
      if (e instanceof JobError) result = counters(e.result)
    } finally {
      clearInterval(timer)
    }
    const finishedAt = now()
    const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime())
    let held = false
    try {
      const f = await finishJobRun(deps.db, {
        job: name,
        runId,
        holder,
        status,
        startedAt,
        finishedAt,
        errorCode,
        result,
        log: job.logNoop || status === 'failed' || !isNoop(result),
      })
      held = f.held
    } catch (e) {
      // The lease expires on its own; the next run records this one as abandoned.
      log({ event: 'job_finish_error', job: name, code: errorCodeOf(e) })
    }
    if (status === 'failed' || !isNoop(result) || job.logNoop) {
      log({ event: 'job_finished', job: name, status, durationMs, errorCode, held, ...result })
    }
    return { job: name, status, runId, durationMs, result, errorCode, held }
  }

  return {
    holder,
    jobs,
    execute,

    /**
     * New crons from the config store (ADR 0044), without a restart: the job definitions are
     * registered again and, when this process installed the schedules, the cron entries
     * replaced. Returns the jobs whose cron changed.
     */
    async applyCrons(crons: Partial<Record<JobName, string>>): Promise<JobName[]> {
      const changed: JobName[] = []
      for (const [name, cron] of Object.entries(crons) as [JobName, string][]) {
        const job = byName.get(name)
        if (!job || job.cron === cron) continue
        job.cron = cron
        changed.push(name)
      }
      if (changed.length === 0) return changed
      await registerJobs(deps.db, jobs, now())
      if (scheduled && deps.boss) {
        for (const name of changed) {
          const job = byName.get(name)!
          if (!job.enabled) continue
          await deps.boss.schedule(
            JOB_QUEUES[name],
            job.cron,
            {},
            { key: job.name, tz: job.timezone, missed: job.catchUp ? 'once' : 'skip' },
          )
        }
      }
      log({ event: 'scheduler_crons_changed', jobs: changed })
      return changed
    },

    /** Queues one run now (no-op for a disabled job, or when one is already queued). */
    async kick(name: JobName): Promise<boolean> {
      if (!deps.boss || !byName.get(name)?.enabled) return false
      return (await deps.boss.send(JOB_QUEUES[name], {})) !== null
    },

    /**
     * Registers the definitions, creates the queues and their workers, and (when
     * `schedule`) installs the cron entries; disabled jobs are unscheduled.
     */
    async start(opts: { schedule: boolean; pollingIntervalSeconds?: number }) {
      await registerJobs(deps.db, jobs, now())
      const boss = deps.boss
      if (!boss) return
      for (const job of jobs) {
        const queue = JOB_QUEUES[job.name]
        const options = {
          retryLimit: job.catchUp ? 2 : 0,
          retryDelay: 300,
          retryBackoff: true,
          // Generous: the lease, not the queue, keeps runs apart.
          expireInSeconds: job.catchUp ? 6 * 3600 : 3600,
        }
        if (await boss.getQueue(queue)) await boss.updateQueue(queue, options)
        else await boss.createQueue(queue, { policy: 'stately', ...options })
        if (!job.enabled) continue
        await boss.work(
          queue,
          { batchSize: 1, pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2 },
          async () => {
            const out = await execute(job.name)
            // Daily jobs are retried by the queue; frequent ones simply run again soon.
            if (out.status === 'failed' && job.catchUp)
              throw new JobError(out.errorCode ?? 'failed')
          },
        )
      }
      if (!opts.schedule) return
      scheduled = true
      for (const legacy of LEGACY_SCHEDULES) await boss.unschedule(legacy.name, legacy.key)
      for (const job of jobs) {
        const queue = JOB_QUEUES[job.name]
        if (!job.enabled) {
          await boss.unschedule(queue, job.name)
          continue
        }
        await boss.schedule(
          queue,
          job.cron,
          {},
          { key: job.name, tz: job.timezone, missed: job.catchUp ? 'once' : 'skip' },
        )
      }
      log({
        event: 'scheduler_started',
        enabled: jobs.filter((j) => j.enabled).map((j) => j.name),
        disabled: jobs.filter((j) => !j.enabled).map((j) => j.name),
      })
    },
  }
}

export type Scheduler = ReturnType<typeof createScheduler>
