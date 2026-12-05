/**
 * Scheduler state on PGlite (ADR 0031): job registration, single-flight leases (two
 * workers, retries, crashes), the append-only run log, health for the status API, and
 * the role grants and constraints behind them.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { uuidv7 } from '../src/db/uuidv7'
import { jobRuns, scheduledJobs } from '../src/db/schema-ops'
import {
  acquireJobLease,
  effectiveJobs,
  finishJobRun,
  listJobStatus,
  OpsError,
  registerJobs,
  renewJobLease,
  withOpsRole,
} from '../src/ops'
import { createTestDb, type TestDb } from './helpers/db'

let t: TestDb
const T0 = new Date('2027-01-10T20:00:00Z') // 03:00 local
const S = 1000
const at = (s: number) => new Date(T0.getTime() + s * S)
const JOBS = effectiveJobs({ scheduler: true, disabled: ['retention'], crons: {} })

const lease = (
  job: 'match_sweep' | 'venue_truth_recompute',
  holder: string,
  now: Date,
  ttl = 120,
) => acquireJobLease(t.db, { job, holder, runId: uuidv7(now.getTime()), now, ttlSeconds: ttl })

async function row(job: string) {
  const [r] = await t.raw
    .select()
    .from(scheduledJobs)
    .where(sql`${scheduledJobs.job} = ${job}`)
  return r!
}
const runsOf = (job: string) =>
  t.raw
    .select()
    .from(jobRuns)
    .where(sql`${jobRuns.job} = ${job}`)
    .orderBy(jobRuns.startedAt)

beforeAll(async () => {
  t = await createTestDb()
})

afterAll(async () => {
  await t?.close()
})

beforeEach(async () => {
  await t.raw.execute(sql`delete from job_runs`)
  await t.raw.execute(sql`delete from scheduled_jobs`)
  await registerJobs(t.db, JOBS, T0)
})

describe('registration', () => {
  test('every job gets a row with its effective definition', async () => {
    const rows = await t.raw.select().from(scheduledJobs)
    expect(rows).toHaveLength(12)
    const r = await row('retention')
    expect(r).toMatchObject({ enabled: false, cron: '30 3 * * *', timezone: 'Asia/Ho_Chi_Minh' })
    expect(r.registeredAt.toISOString()).toBe(T0.toISOString())
  })

  test('re-registering keeps registered_at and run state; definition_updated_at moves only on change', async () => {
    const run = uuidv7(T0.getTime())
    await acquireJobLease(t.db, {
      job: 'match_sweep',
      holder: 'w1',
      runId: run,
      now: at(1),
      ttlSeconds: 60,
    })
    await finishJobRun(t.db, {
      job: 'match_sweep',
      runId: run,
      holder: 'w1',
      status: 'succeeded',
      startedAt: at(1),
      finishedAt: at(2),
      errorCode: null,
      result: { found: 1 },
      log: true,
    })
    await registerJobs(t.db, JOBS, at(100))
    let r = await row('match_sweep')
    expect(r.registeredAt.toISOString()).toBe(T0.toISOString())
    expect(r.definitionUpdatedAt.toISOString()).toBe(T0.toISOString())
    expect(r.lastSuccessAt?.toISOString()).toBe(at(2).toISOString())

    const changed = effectiveJobs({
      scheduler: true,
      disabled: [],
      crons: { match_sweep: '*/2 * * * *' },
    })
    await registerJobs(t.db, changed, at(200))
    r = await row('match_sweep')
    expect(r.cron).toBe('*/2 * * * *')
    expect(r.definitionUpdatedAt.toISOString()).toBe(at(200).toISOString())
    expect((await row('retention')).enabled).toBe(true)
  })
})

describe('leases', () => {
  test('the first worker gets the lease; a second is refused while it lives', async () => {
    expect(await lease('match_sweep', 'w1', at(0))).toEqual({ acquired: true, abandoned: null })
    const second = await lease('match_sweep', 'w2', at(119))
    expect(second).toEqual({ acquired: false, holder: 'w1', leaseUntil: at(120) })
    // A different job is independent.
    expect((await lease('venue_truth_recompute', 'w2', at(1))).acquired).toBe(true)
  })

  test('ten workers at once: exactly one runs', async () => {
    const out = await Promise.all(
      Array.from({ length: 10 }, (_, i) => lease('match_sweep', `w${i}`, at(0))),
    )
    expect(out.filter((o) => o.acquired)).toHaveLength(1)
  })

  test('an unregistered job cannot be leased', async () => {
    await t.raw.execute(sql`delete from scheduled_jobs where job = 'match_sweep'`)
    await expect(lease('match_sweep', 'w1', at(0))).rejects.toBeInstanceOf(OpsError)
    await expect(lease('match_sweep', 'w1', at(0))).rejects.toMatchObject({
      code: 'job_not_registered',
    })
  })

  test('renewal extends a held lease and fails for a run that lost it', async () => {
    const run = uuidv7(T0.getTime())
    await acquireJobLease(t.db, {
      job: 'match_sweep',
      holder: 'w1',
      runId: run,
      now: at(0),
      ttlSeconds: 60,
    })
    expect(
      await renewJobLease(t.db, { job: 'match_sweep', runId: run, now: at(50), ttlSeconds: 60 }),
    ).toBe(true)
    expect((await row('match_sweep')).leaseUntil?.toISOString()).toBe(at(110).toISOString())
    // Still live at 109: nobody else gets it.
    expect((await lease('match_sweep', 'w2', at(109))).acquired).toBe(false)
    expect(
      await renewJobLease(t.db, {
        job: 'match_sweep',
        runId: uuidv7(),
        now: at(60),
        ttlSeconds: 60,
      }),
    ).toBe(false)
  })

  test('a crashed holder: its lease expires, the next run takes over and logs it abandoned once', async () => {
    const dead = uuidv7(T0.getTime())
    await acquireJobLease(t.db, {
      job: 'match_sweep',
      holder: 'w1',
      runId: dead,
      now: at(0),
      ttlSeconds: 60,
    })
    // Exactly at expiry the lease is free.
    const next = await lease('match_sweep', 'w2', at(60))
    expect(next).toEqual({
      acquired: true,
      abandoned: { runId: dead, holder: 'w1', startedAt: at(0), leaseUntil: at(60) },
    })
    const runs = await runsOf('match_sweep')
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      id: dead,
      status: 'abandoned',
      holder: 'w1',
      errorCode: 'lease_expired',
      durationMs: 60_000,
    })
    const r = await row('match_sweep')
    expect(r).toMatchObject({ lastStatus: 'abandoned', consecutiveFailures: 1, leaseHolder: 'w2' })

    // The dead worker wakes up and finishes: its late result neither clears w2's lease
    // nor rewrites the log.
    const late = await finishJobRun(t.db, {
      job: 'match_sweep',
      runId: dead,
      holder: 'w1',
      status: 'succeeded',
      startedAt: at(0),
      finishedAt: at(70),
      errorCode: null,
      result: { found: 3 },
      log: true,
    })
    expect(late).toEqual({ held: false })
    expect((await row('match_sweep')).leaseHolder).toBe('w2')
    expect(await runsOf('match_sweep')).toHaveLength(1)
  })
})

describe('finishing runs', () => {
  async function run(
    status: 'succeeded' | 'failed',
    s: number,
    opts: { log?: boolean; result?: Record<string, number> } = {},
  ) {
    const id = uuidv7(at(s).getTime())
    const l = await acquireJobLease(t.db, {
      job: 'match_sweep',
      holder: 'w1',
      runId: id,
      now: at(s),
      ttlSeconds: 60,
    })
    expect(l.acquired).toBe(true)
    const f = await finishJobRun(t.db, {
      job: 'match_sweep',
      runId: id,
      holder: 'w1',
      status,
      startedAt: at(s),
      finishedAt: at(s + 2),
      errorCode: status === 'failed' ? 'match_not_open' : null,
      result: opts.result ?? { found: 1 },
      log: opts.log ?? true,
    })
    expect(f).toEqual({ held: true })
    return id
  }

  test('success releases the lease and records the outcome; failures count up and reset', async () => {
    await run('failed', 0)
    await run('failed', 10)
    let r = await row('match_sweep')
    expect(r).toMatchObject({
      leaseHolder: null,
      leaseRunId: null,
      lastStatus: 'failed',
      lastErrorCode: 'match_not_open',
      consecutiveFailures: 2,
      lastSuccessAt: null,
    })
    const ok = await run('succeeded', 20, { result: { found: 4, enqueued: 4 } })
    r = await row('match_sweep')
    expect(r).toMatchObject({
      lastRunId: ok,
      lastStatus: 'succeeded',
      lastErrorCode: null,
      consecutiveFailures: 0,
      lastDurationMs: 2000,
      lastResult: { found: 4, enqueued: 4 },
    })
    expect(r.lastSuccessAt?.toISOString()).toBe(at(22).toISOString())
    const runs = await runsOf('match_sweep')
    expect(runs.map((x) => x.status)).toEqual(['failed', 'failed', 'succeeded'])
    expect(runs[0]!.errorCode).toBe('match_not_open')
  })

  test('a run that is not logged still updates the projection', async () => {
    await run('succeeded', 0, { log: false, result: { found: 0 } })
    expect(await runsOf('match_sweep')).toHaveLength(0)
    expect((await row('match_sweep')).lastStatus).toBe('succeeded')
  })

  test('finishing twice (a retried call) logs once', async () => {
    const id = uuidv7(at(0).getTime())
    await acquireJobLease(t.db, {
      job: 'match_sweep',
      holder: 'w1',
      runId: id,
      now: at(0),
      ttlSeconds: 60,
    })
    const f = {
      job: 'match_sweep' as const,
      runId: id,
      holder: 'w1',
      status: 'succeeded' as const,
      startedAt: at(0),
      finishedAt: at(1),
      errorCode: null,
      result: {},
      log: true,
    }
    expect(await finishJobRun(t.db, f)).toEqual({ held: true })
    expect(await finishJobRun(t.db, f)).toEqual({ held: false })
    expect(await runsOf('match_sweep')).toHaveLength(1)
  })

  test('a failure without a code is stored as unknown_error', async () => {
    const id = uuidv7(at(0).getTime())
    await acquireJobLease(t.db, {
      job: 'match_sweep',
      holder: 'w1',
      runId: id,
      now: at(0),
      ttlSeconds: 60,
    })
    await finishJobRun(t.db, {
      job: 'match_sweep',
      runId: id,
      holder: 'w1',
      status: 'failed',
      startedAt: at(0),
      finishedAt: at(1),
      errorCode: null,
      result: {},
      log: true,
    })
    expect((await runsOf('match_sweep'))[0]!.errorCode).toBe('unknown_error')
  })
})

describe('listJobStatus', () => {
  test('health per job, the running lease, the last run and recent runs newest first', async () => {
    for (const s of [0, 100, 200]) {
      const id = uuidv7(at(s).getTime())
      await acquireJobLease(t.db, {
        job: 'match_sweep',
        holder: 'w1',
        runId: id,
        now: at(s),
        ttlSeconds: 60,
      })
      await finishJobRun(t.db, {
        job: 'match_sweep',
        runId: id,
        holder: 'w1',
        status: s === 100 ? 'failed' : 'succeeded',
        startedAt: at(s),
        finishedAt: at(s + 1),
        errorCode: s === 100 ? 'boom' : null,
        result: { found: s },
        log: true,
      })
    }
    await lease('venue_truth_recompute', 'w9', at(250), 600)
    const list = await listJobStatus(t.db, { now: at(260), runs: 2 })
    const by = Object.fromEntries(list.map((j) => [j.job, j]))
    expect(list).toHaveLength(12)
    expect(by.match_sweep).toMatchObject({
      health: 'ok',
      running: null,
      consecutiveFailures: 0,
      lastRun: { status: 'succeeded', durationMs: 1000, result: { found: 200 } },
    })
    expect(by.match_sweep!.recentRuns.map((r) => r.status)).toEqual(['succeeded', 'failed'])
    expect(by.venue_truth_recompute).toMatchObject({
      health: 'running',
      running: { holder: 'w9' },
      lastRun: null,
    })
    expect(by.retention!.health).toBe('disabled')
    expect(by.notify_dispatch!.health).toBe('never_run')
    // Five minutes after registration a never-run every-minute job is late.
    const later = await listJobStatus(t.db, { now: at(301), runs: 0 })
    expect(later.find((j) => j.job === 'notify_dispatch')!.health).toBe('late')
    expect(later.find((j) => j.job === 'match_sweep')!.recentRuns).toEqual([])
  })

  test('defaults: the current time and five recent runs; a missing duration reads as 0', async () => {
    await registerJobs(t.db, JOBS, at(0))
    for (let i = 0; i < 7; i++) {
      const id = uuidv7(at(i * 10).getTime())
      await acquireJobLease(t.db, {
        job: 'match_sweep',
        holder: 'w',
        runId: id,
        now: at(i * 10),
        ttlSeconds: 120,
      })
      await finishJobRun(t.db, {
        job: 'match_sweep',
        runId: id,
        holder: 'w',
        status: 'succeeded',
        startedAt: at(i * 10),
        finishedAt: at(i * 10 + 1),
        errorCode: null,
        result: { found: i },
        log: true,
      })
    }
    // Written by an older version or by hand: allowed by the CHECK, read defensively.
    await t.raw.execute(
      sql`update scheduled_jobs set last_duration_ms = null where job = 'match_sweep'`,
    )
    const sweep = (await listJobStatus(t.db)).find((j) => j.job === 'match_sweep')!
    expect(sweep.recentRuns).toHaveLength(5)
    expect(sweep.recentRuns[0]!.result).toEqual({ found: 6 })
    expect(sweep.lastRun?.durationMs).toBe(0)
    // T0 is in 2027: from today's clock the last success lies in the future, so it is not late.
    expect(sweep.health).toBe('ok')
  })

  test('the runs option is clamped to 0..50', async () => {
    await expect(listJobStatus(t.db, { now: at(0), runs: -3 })).resolves.toHaveLength(12)
    await expect(listJobStatus(t.db, { now: at(0), runs: 500 })).resolves.toHaveLength(12)
  })
})

describe('grants and constraints', () => {
  const as = (role: Parameters<typeof withOpsRole>[1], q: ReturnType<typeof sql>) =>
    withOpsRole(t.db, role, (tx) => tx.execute(q))

  test('scm_app sees and writes no job data', async () => {
    await expect(as('scm_app', sql`select * from scheduled_jobs`)).rejects.toThrow()
    await expect(as('scm_app', sql`select * from job_runs`)).rejects.toThrow()
  })

  test('scm_ops_reader reads only', async () => {
    await expect(
      as('scm_ops_reader', sql`select count(*) from scheduled_jobs`),
    ).resolves.toBeTruthy()
    await expect(
      as('scm_ops_reader', sql`update scheduled_jobs set enabled = false`),
    ).rejects.toThrow()
    await expect(as('scm_ops_reader', sql`delete from job_runs`)).rejects.toThrow()
  })

  test('the run log is append-only for the scheduler', async () => {
    await lease('match_sweep', 'w1', at(0), 1)
    await lease('match_sweep', 'w2', at(5)) // logs w1's run as abandoned
    await expect(
      as('scm_scheduler', sql`update job_runs set status = 'succeeded'`),
    ).rejects.toThrow()
    await expect(as('scm_scheduler', sql`delete from job_runs`)).rejects.toThrow()
    await expect(as('scm_scheduler', sql`delete from scheduled_jobs`)).rejects.toThrow()
  })

  test('constraints refuse unknown jobs, bad crons, half leases and free-text error codes', async () => {
    const bad = [
      sql`insert into scheduled_jobs (job, enabled, cron, timezone, stale_after_seconds, lease_ttl_seconds, registered_at, definition_updated_at) values ('nightly', true, '* * * * *', 'UTC', 1, 1, now(), now())`,
      sql`update scheduled_jobs set cron = 'every minute' where job = 'match_sweep'`,
      sql`update scheduled_jobs set lease_holder = 'w1' where job = 'match_sweep'`,
      sql`update scheduled_jobs set stale_after_seconds = 0 where job = 'match_sweep'`,
      sql`insert into job_runs (id, job, status, holder, started_at, finished_at, duration_ms, error_code) values (${uuidv7()}, 'match_sweep', 'failed', 'w', now(), now(), 0, 'Something broke: 0912345678')`,
      sql`insert into job_runs (id, job, status, holder, started_at, finished_at, duration_ms, error_code) values (${uuidv7()}, 'match_sweep', 'succeeded', 'w', now(), now(), 0, 'boom')`,
      sql`insert into job_runs (id, job, status, holder, started_at, finished_at, duration_ms) values (${uuidv7()}, 'match_sweep', 'succeeded', 'w', now(), now() - interval '1 second', 0)`,
    ]
    for (const q of bad) await expect(t.raw.execute(q)).rejects.toThrow()
  })
})
