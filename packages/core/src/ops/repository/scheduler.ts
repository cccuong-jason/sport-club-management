import type { JobName, JobRunStatus } from '@scm/contract'
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { jobRuns, scheduledJobs } from '../../db/schema-ops'
import { jobHealth, type EffectiveJob } from '../domain/jobs'
import { withOpsRole } from './tx'

/*
 * The scheduler's state in Postgres (ADR 0031). Single flight comes from the lease in
 * scheduled_jobs, not from the queue: taking it is one locked read-modify-write, so two
 * workers (or a queue retry) never run one job at the same time. A holder that dies
 * leaves its lease to expire; whoever takes the job next records that run as abandoned.
 * Every write is guarded by the run id, so a holder that lost its lease cannot clear or
 * overwrite the winner's.
 */

export class OpsError extends Error {
  constructor(readonly code: 'job_not_registered') {
    super(code)
    this.name = 'OpsError'
  }
}

/** Writes the effective definitions; keeps registered_at and every run column. */
export async function registerJobs(db: Database, jobs: readonly EffectiveJob[], now: Date) {
  await withOpsRole(db, 'scm_scheduler', async (tx) => {
    for (const j of jobs) {
      await tx
        .insert(scheduledJobs)
        .values({
          job: j.name,
          enabled: j.enabled,
          cron: j.cron,
          timezone: j.timezone,
          staleAfterSeconds: j.staleAfterSeconds,
          leaseTtlSeconds: j.leaseTtlSeconds,
          registeredAt: now,
          definitionUpdatedAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: scheduledJobs.job,
          set: {
            enabled: j.enabled,
            cron: j.cron,
            timezone: j.timezone,
            staleAfterSeconds: j.staleAfterSeconds,
            leaseTtlSeconds: j.leaseTtlSeconds,
            definitionUpdatedAt: sql`case when (${scheduledJobs.enabled}, ${scheduledJobs.cron}, ${scheduledJobs.timezone}, ${scheduledJobs.staleAfterSeconds}, ${scheduledJobs.leaseTtlSeconds})
              is distinct from (excluded.enabled, excluded.cron, excluded.timezone, excluded.stale_after_seconds, excluded.lease_ttl_seconds)
              then excluded.definition_updated_at else ${scheduledJobs.definitionUpdatedAt} end`,
            updatedAt: now,
          },
        })
    }
  })
}

export type LeaseRequest = {
  job: JobName
  holder: string
  runId: string
  now: Date
  ttlSeconds: number
}

export type AbandonedRun = { runId: string; holder: string; startedAt: Date; leaseUntil: Date }

export type LeaseResult =
  | { acquired: true; abandoned: AbandonedRun | null }
  | { acquired: false; holder: string; leaseUntil: Date }

/**
 * Takes the job's lease unless a live one exists. An expired lease is taken over and its
 * run appended to job_runs as `abandoned` (once, whoever notices first).
 */
export async function acquireJobLease(db: Database, r: LeaseRequest): Promise<LeaseResult> {
  return withOpsRole(db, 'scm_scheduler', async (tx) => {
    const [row] = await tx
      .select()
      .from(scheduledJobs)
      .where(eq(scheduledJobs.job, r.job))
      .for('update')
    if (!row) throw new OpsError('job_not_registered')
    if (row.leaseUntil && row.leaseUntil.getTime() > r.now.getTime()) {
      // A lease is all set or all null (scheduled_jobs_lease_ck).
      return { acquired: false, holder: row.leaseHolder!, leaseUntil: row.leaseUntil }
    }
    let abandoned: AbandonedRun | null = null
    if (row.leaseRunId && row.leaseHolder && row.leaseAcquiredAt && row.leaseUntil) {
      abandoned = {
        runId: row.leaseRunId,
        holder: row.leaseHolder,
        startedAt: row.leaseAcquiredAt,
        leaseUntil: row.leaseUntil,
      }
      const finishedAt = row.leaseUntil
      await tx
        .insert(jobRuns)
        .values({
          id: abandoned.runId,
          job: r.job,
          status: 'abandoned',
          holder: abandoned.holder,
          startedAt: abandoned.startedAt,
          finishedAt,
          durationMs: finishedAt.getTime() - abandoned.startedAt.getTime(),
          errorCode: 'lease_expired',
          result: {},
        })
        .onConflictDoNothing()
    }
    await tx
      .update(scheduledJobs)
      .set({
        leaseHolder: r.holder,
        leaseRunId: r.runId,
        leaseAcquiredAt: r.now,
        leaseUntil: new Date(r.now.getTime() + r.ttlSeconds * 1000),
        updatedAt: r.now,
        ...(abandoned
          ? {
              lastRunId: abandoned.runId,
              lastStatus: 'abandoned',
              lastStartedAt: abandoned.startedAt,
              lastFinishedAt: abandoned.leaseUntil,
              lastDurationMs: abandoned.leaseUntil.getTime() - abandoned.startedAt.getTime(),
              lastErrorCode: 'lease_expired',
              lastResult: {},
              consecutiveFailures: sql`${scheduledJobs.consecutiveFailures} + 1`,
            }
          : {}),
      })
      .where(eq(scheduledJobs.job, r.job))
    return { acquired: true, abandoned }
  })
}

/** Extends a held lease. False when this run no longer holds it (expired and taken over). */
export async function renewJobLease(
  db: Database,
  r: Pick<LeaseRequest, 'job' | 'runId' | 'now' | 'ttlSeconds'>,
): Promise<boolean> {
  return withOpsRole(db, 'scm_scheduler', async (tx) => {
    const rows = await tx
      .update(scheduledJobs)
      .set({ leaseUntil: new Date(r.now.getTime() + r.ttlSeconds * 1000), updatedAt: r.now })
      .where(and(eq(scheduledJobs.job, r.job), eq(scheduledJobs.leaseRunId, r.runId)))
      .returning({ job: scheduledJobs.job })
    return rows.length === 1
  })
}

export type FinishedRun = {
  job: JobName
  runId: string
  holder: string
  status: Exclude<JobRunStatus, 'abandoned'>
  startedAt: Date
  finishedAt: Date
  errorCode: string | null
  result: Record<string, number>
  /** Append to job_runs (high-frequency jobs skip runs that did nothing). */
  log: boolean
}

/**
 * Ends a run: appends it to the log (when asked; never twice) and, if this run still holds
 * the lease, releases it and records the outcome. Returns whether the lease was still held.
 */
export async function finishJobRun(db: Database, f: FinishedRun): Promise<{ held: boolean }> {
  const durationMs = Math.max(0, f.finishedAt.getTime() - f.startedAt.getTime())
  return withOpsRole(db, 'scm_scheduler', async (tx) => {
    if (f.log) {
      await tx
        .insert(jobRuns)
        .values({
          id: f.runId,
          job: f.job,
          status: f.status,
          holder: f.holder,
          startedAt: f.startedAt,
          finishedAt: new Date(f.startedAt.getTime() + durationMs),
          durationMs,
          errorCode: f.status === 'succeeded' ? null : (f.errorCode ?? 'unknown_error'),
          result: f.result,
        })
        .onConflictDoNothing()
    }
    const ok = f.status === 'succeeded'
    const rows = await tx
      .update(scheduledJobs)
      .set({
        leaseHolder: null,
        leaseRunId: null,
        leaseAcquiredAt: null,
        leaseUntil: null,
        lastRunId: f.runId,
        lastStatus: f.status,
        lastStartedAt: f.startedAt,
        lastFinishedAt: new Date(f.startedAt.getTime() + durationMs),
        lastDurationMs: durationMs,
        lastErrorCode: ok ? null : (f.errorCode ?? 'unknown_error'),
        lastResult: f.result,
        ...(ok
          ? { lastSuccessAt: f.finishedAt, consecutiveFailures: 0 }
          : { consecutiveFailures: sql`${scheduledJobs.consecutiveFailures} + 1` }),
        updatedAt: f.finishedAt,
      })
      .where(and(eq(scheduledJobs.job, f.job), eq(scheduledJobs.leaseRunId, f.runId)))
      .returning({ job: scheduledJobs.job })
    return { held: rows.length === 1 }
  })
}

/** Whether a logged run of the job that started after `since` reported this counter above zero. */
export async function jobReported(
  db: Database,
  q: { job: JobName; counter: string; since: Date },
): Promise<boolean> {
  const rows = await withOpsRole(db, 'scm_scheduler', (tx) =>
    tx
      .select({ id: jobRuns.id })
      .from(jobRuns)
      .where(
        and(
          eq(jobRuns.job, q.job),
          gt(jobRuns.startedAt, q.since),
          sql`(${jobRuns.result} ->> ${q.counter}::text)::numeric > 0`,
        ),
      )
      .limit(1),
  )
  return rows.length > 0
}

export type JobRunDto = {
  id: string
  status: JobRunStatus
  startedAt: Date
  finishedAt: Date
  durationMs: number
  errorCode: string | null
  result: Record<string, number>
}

export type JobStatusDto = {
  job: JobName
  enabled: boolean
  cron: string
  timezone: string
  staleAfterSeconds: number
  health: ReturnType<typeof jobHealth>
  running: { holder: string; since: Date; leaseUntil: Date } | null
  lastRun: JobRunDto | null
  lastSuccessAt: Date | null
  consecutiveFailures: number
  recentRuns: JobRunDto[]
}

/** Every registered job with its health at `now` and up to `runs` recent runs (scm_ops_reader). */
export async function listJobStatus(
  db: Database,
  opts: { now?: Date; runs?: number } = {},
): Promise<JobStatusDto[]> {
  const now = opts.now ?? new Date()
  const runs = Math.max(0, Math.min(50, Math.floor(opts.runs ?? 5)))
  return withOpsRole(db, 'scm_ops_reader', async (tx) => {
    const rows = await tx.select().from(scheduledJobs).orderBy(asc(scheduledJobs.job))
    const out: JobStatusDto[] = []
    for (const r of rows) {
      const recent =
        runs === 0
          ? []
          : await tx
              .select()
              .from(jobRuns)
              .where(eq(jobRuns.job, r.job))
              .orderBy(desc(jobRuns.startedAt), desc(jobRuns.id))
              .limit(runs)
      const live = r.leaseUntil !== null && r.leaseUntil.getTime() > now.getTime()
      out.push({
        job: r.job as JobName,
        enabled: r.enabled,
        cron: r.cron,
        timezone: r.timezone,
        staleAfterSeconds: r.staleAfterSeconds,
        health: jobHealth(
          {
            enabled: r.enabled,
            staleAfterSeconds: r.staleAfterSeconds,
            registeredAt: r.registeredAt,
            leaseUntil: r.leaseUntil,
            lastStatus: r.lastStatus as JobRunStatus | null,
            lastSuccessAt: r.lastSuccessAt,
          },
          now,
        ),
        running:
          live && r.leaseHolder && r.leaseAcquiredAt && r.leaseUntil
            ? { holder: r.leaseHolder, since: r.leaseAcquiredAt, leaseUntil: r.leaseUntil }
            : null,
        lastRun:
          r.lastRunId && r.lastStatus && r.lastStartedAt && r.lastFinishedAt
            ? {
                id: r.lastRunId,
                status: r.lastStatus as JobRunStatus,
                startedAt: r.lastStartedAt,
                finishedAt: r.lastFinishedAt,
                durationMs: r.lastDurationMs ?? 0,
                errorCode: r.lastErrorCode,
                result: r.lastResult ?? {},
              }
            : null,
        lastSuccessAt: r.lastSuccessAt,
        consecutiveFailures: r.consecutiveFailures,
        recentRuns: recent.map((x) => ({
          id: x.id,
          status: x.status as JobRunStatus,
          startedAt: x.startedAt,
          finishedAt: x.finishedAt,
          durationMs: x.durationMs,
          errorCode: x.errorCode,
          result: x.result,
        })),
      })
    }
    return out
  })
}
