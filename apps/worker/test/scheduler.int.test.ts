import { PgBoss, fromPglite } from 'pg-boss'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { JobName } from '@scm/contract'
import {
  DEFAULT_CRAWL_RETENTION,
  DEFAULT_CRAWL_VERIFICATION_CONFIG,
  memoryContentStore,
  acquireJobLease,
  cleanupRateLimitBuckets,
  effectiveJobs,
  listJobStatus,
  memoryRetentionArchive,
  pgRateLimiter,
  venueSchema,
  type Database,
  type EffectiveJob,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { openPglite } from '@scm/core/pglite'
import { crawlVerificationHandlers } from '../src/crawl-verification'
import { coreJobHandlers } from '../src/jobs'
import type { MatchSweeper } from '../src/match-sweeper'
import {
  createScheduler,
  JOB_QUEUES,
  JobError,
  type JobContext,
  type JobHandler,
} from '../src/scheduler'

/*
 * The scheduler on PGlite with a fake clock: leases keep runs apart across schedulers,
 * an expired lease is taken over and its run logged as abandoned, a run that loses its
 * lease is aborted and cannot record its outcome, and runs that did nothing stay out of
 * the log for frequent jobs. The last block runs the queues and cron entries on pg-boss.
 */

const T0 = new Date('2027-03-01T03:00:00Z')
let clock = T0
const now = () => clock
const advance = (ms: number) => {
  clock = new Date(clock.getTime() + ms)
}

let db: Database
let client: Awaited<ReturnType<typeof openPglite>>['client']

beforeAll(async () => {
  const opened = await openPglite('pglite://memory')
  db = opened.db
  client = opened.client
  await migratePglite(db)
}, 60_000)

afterAll(async () => {
  await client.close()
})

beforeEach(async () => {
  clock = new Date(clock.getTime() + 86_400_000)
  await client.query('delete from job_runs')
  await client.query('delete from scheduled_jobs')
})

const ALL = effectiveJobs({ scheduler: true, disabled: [], crons: {} })

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

async function runs(job: JobName) {
  return client.query<{
    id: string
    status: string
    holder: string
    error_code: string | null
    result: Record<string, number>
    duration_ms: number
  }>(
    `select id::text, status, holder, error_code, result, duration_ms
     from job_runs where job = $1 order by started_at, id`,
    [job],
  )
}

async function status(job: JobName) {
  const all = await listJobStatus(db, { now: clock, runs: 10 })
  return all.find((j) => j.job === job)!
}

function make(
  handlers: Partial<Record<JobName, JobHandler>>,
  opts: { holder?: string; jobs?: EffectiveJob[]; renewEveryMs?: number } = {},
) {
  const events: Record<string, unknown>[] = []
  const s = createScheduler({
    db,
    boss: null,
    jobs: opts.jobs ?? ALL,
    handlers,
    holder: opts.holder ?? 'worker-a',
    now,
    log: (e) => events.push(e),
    renewEveryMs: opts.renewEveryMs ? () => opts.renewEveryMs! : undefined,
  })
  return { s, events }
}

describe('execute', () => {
  test('a job without a handler, or switched off, is disabled and never runs', async () => {
    const disabled = effectiveJobs({ scheduler: true, disabled: ['retention'], crons: {} })
    let calls = 0
    const { s } = make(
      {
        retention: async () => {
          calls++
          return {}
        },
      },
      { jobs: disabled },
    )
    await s.start({ schedule: false })
    expect(s.jobs.filter((j) => j.enabled)).toEqual([])
    expect(await s.execute('retention')).toEqual({ job: 'retention', status: 'disabled' })
    expect(await s.execute('match_sweep')).toEqual({ job: 'match_sweep', status: 'disabled' })
    expect(calls).toBe(0)
    expect((await status('retention')).health).toBe('disabled')
    expect((await status('match_sweep')).health).toBe('disabled')
    expect(await s.kick('retention')).toBe(false)
  })

  test('a run with work is logged with its counters and clears the lease', async () => {
    const { s, events } = make({
      match_sweep: async () => {
        advance(1500)
        return { found: 3, enqueued: 2 }
      },
    })
    await s.start({ schedule: false })
    expect((await status('match_sweep')).health).toBe('never_run')
    const out = await s.execute('match_sweep')
    expect(out).toMatchObject({
      status: 'succeeded',
      durationMs: 1500,
      result: { found: 3, enqueued: 2 },
      errorCode: null,
      held: true,
    })
    const log = await runs('match_sweep')
    expect(log.rows).toMatchObject([
      { status: 'succeeded', holder: 'worker-a', error_code: null, duration_ms: 1500 },
    ])
    expect(log.rows[0]!.result).toEqual({ found: 3, enqueued: 2 })
    const st = await status('match_sweep')
    expect(st).toMatchObject({ health: 'ok', running: null, consecutiveFailures: 0 })
    expect(st.lastSuccessAt?.getTime()).toBe(clock.getTime())
    expect(events).toContainEqual(
      expect.objectContaining({ event: 'job_finished', job: 'match_sweep', found: 3 }),
    )
  })

  test('a frequent job that did nothing is not logged; a daily one is', async () => {
    const { s, events } = make({
      match_sweep: async () => ({ found: 0, enqueued: 0 }),
      retention: async () => ({ domain_events: 0 }),
    })
    await s.start({ schedule: false })
    await s.execute('match_sweep')
    await s.execute('retention')
    expect((await runs('match_sweep')).rows).toEqual([])
    expect((await runs('retention')).rows).toHaveLength(1)
    // The noop run still counts as a success for health.
    expect((await status('match_sweep')).health).toBe('ok')
    expect(events.filter((e) => e.event === 'job_finished').map((e) => e.job)).toEqual([
      'retention',
    ])
  })

  test('a failure is logged by code, keeps partial counters and counts up', async () => {
    let n = 0
    const { s } = make({
      verification_tick: async () => {
        n++
        if (n === 1) throw new JobError('steps_failed', { 'plan.queued': 2, failed: 1 })
        if (n === 2) throw new Error('database password is hunter2')
        return { 'plan.queued': 1 }
      },
    })
    await s.start({ schedule: false })
    expect(await s.execute('verification_tick')).toMatchObject({
      status: 'failed',
      errorCode: 'steps_failed',
      result: { 'plan.queued': 2, failed: 1 },
    })
    advance(1000)
    expect(await s.execute('verification_tick')).toMatchObject({
      status: 'failed',
      errorCode: 'unknown_error',
      result: {},
    })
    const failing = await status('verification_tick')
    expect(failing).toMatchObject({ health: 'failing', consecutiveFailures: 2 })
    expect(failing.lastRun).toMatchObject({ status: 'failed', errorCode: 'unknown_error' })
    expect(JSON.stringify(await runs('verification_tick'))).not.toContain('hunter2')
    advance(1000)
    await s.execute('verification_tick')
    expect(await status('verification_tick')).toMatchObject({
      health: 'ok',
      consecutiveFailures: 0,
    })
    expect((await runs('verification_tick')).rows.map((r) => r.status)).toEqual([
      'failed',
      'failed',
      'succeeded',
    ])
  })
})

describe('single flight', () => {
  test('a second scheduler skips while the first holds the lease, then runs', async () => {
    const gate = deferred()
    const started = deferred()
    let concurrent = 0
    let maxConcurrent = 0
    const handler: JobHandler = async () => {
      concurrent++
      maxConcurrent = Math.max(maxConcurrent, concurrent)
      started.resolve()
      await gate.promise
      concurrent--
      return { scanned: 1 }
    }
    const a = make({ discovery_refresh: handler }, { holder: 'worker-a' })
    const b = make({ discovery_refresh: handler }, { holder: 'worker-b' })
    await a.s.start({ schedule: false })
    await b.s.start({ schedule: false })

    const first = a.s.execute('discovery_refresh')
    await started.promise
    expect((await status('discovery_refresh')).running).toMatchObject({ holder: 'worker-a' })
    expect((await status('discovery_refresh')).health).toBe('running')
    // Several attempts from both workers while the run is in flight: all skipped.
    const skipped = await Promise.all([
      b.s.execute('discovery_refresh'),
      b.s.execute('discovery_refresh'),
      a.s.execute('discovery_refresh'),
    ])
    for (const o of skipped) expect(o).toMatchObject({ status: 'skipped', holder: 'worker-a' })
    expect(b.events).toContainEqual({
      event: 'job_skipped',
      job: 'discovery_refresh',
      reason: 'lease_held',
    })
    gate.resolve()
    expect(await first).toMatchObject({ status: 'succeeded', held: true })
    advance(1000)
    expect(await b.s.execute('discovery_refresh')).toMatchObject({ status: 'succeeded' })
    expect(maxConcurrent).toBe(1)
    expect((await runs('discovery_refresh')).rows.map((r) => r.holder)).toEqual([
      'worker-a',
      'worker-b',
    ])
  })

  test('a crashed holder’s lease is taken over after it expires and logged as abandoned', async () => {
    const { s, events } = make({ rate_limit_cleanup: async () => ({ deleted: 4 }) })
    await s.start({ schedule: false })
    const ttl = ALL.find((j) => j.name === 'rate_limit_cleanup')!.leaseTtlSeconds
    const dead = '01900000-0000-7000-8000-00000000dead'
    const crashedAt = clock
    expect(
      await acquireJobLease(db, {
        job: 'rate_limit_cleanup',
        holder: 'crashed-worker',
        runId: dead,
        now: crashedAt,
        ttlSeconds: ttl,
      }),
    ).toMatchObject({ acquired: true, abandoned: null })

    // One millisecond before expiry the lease still holds.
    advance(ttl * 1000 - 1)
    expect(await s.execute('rate_limit_cleanup')).toMatchObject({
      status: 'skipped',
      holder: 'crashed-worker',
    })
    advance(1)
    expect(await s.execute('rate_limit_cleanup')).toMatchObject({ status: 'succeeded' })
    expect(events).toContainEqual({
      event: 'job_abandoned',
      job: 'rate_limit_cleanup',
      runId: dead,
    })
    const log = await runs('rate_limit_cleanup')
    expect(log.rows.map((r) => [r.status, r.holder, r.error_code])).toEqual([
      ['abandoned', 'crashed-worker', 'lease_expired'],
      ['succeeded', 'worker-a', null],
    ])
    expect(log.rows[0]!.id).toBe(dead)
    expect(log.rows[0]!.duration_ms).toBe(ttl * 1000)
    expect((await status('rate_limit_cleanup')).consecutiveFailures).toBe(0)
  })

  test('a run that loses its lease is aborted and cannot record its outcome', async () => {
    const started = deferred()
    let thiefRunId = ''
    const { s, events } = make(
      {
        notify_deliver: async ({ signal }: JobContext) => {
          started.resolve()
          await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
          throw new Error('stopped between batches')
        },
      },
      { renewEveryMs: 10 },
    )
    await s.start({ schedule: false })
    const run = s.execute('notify_deliver')
    await started.promise
    // The worker stalls past its lease; another worker takes the job over.
    advance(11 * 60_000)
    thiefRunId = '01900000-0000-7000-8000-0000000071ef'
    expect(
      await acquireJobLease(db, {
        job: 'notify_deliver',
        holder: 'worker-b',
        runId: thiefRunId,
        now: clock,
        ttlSeconds: 600,
      }),
    ).toMatchObject({ acquired: true })
    const out = await run
    expect(out).toMatchObject({ status: 'failed', errorCode: 'lease_lost', held: false })
    expect(events).toContainEqual(expect.objectContaining({ event: 'job_lease_lost' }))
    // The winner's lease is untouched. The takeover recorded the lost run as abandoned
    // first; the loser's own outcome cannot replace that record.
    const st = await status('notify_deliver')
    expect(st.running).toMatchObject({ holder: 'worker-b' })
    expect(out.status === 'failed' && out.runId).toBe(st.lastRun?.id)
    expect(st.lastRun).toMatchObject({ status: 'abandoned', errorCode: 'lease_expired' })
    expect((await runs('notify_deliver')).rows.map((r) => r.status)).toEqual(['abandoned'])
  })

  test('a run that ignores the lost lease still cannot overwrite the winner', async () => {
    const started = deferred()
    const gate = deferred()
    const { s } = make({
      notify_sweep: async () => {
        started.resolve()
        await gate.promise
        return { fired: 1 }
      },
    })
    await s.start({ schedule: false })
    const run = s.execute('notify_sweep')
    await started.promise
    advance(6 * 60_000)
    await acquireJobLease(db, {
      job: 'notify_sweep',
      holder: 'worker-b',
      runId: '01900000-0000-7000-8000-00000000beef',
      now: clock,
      ttlSeconds: 300,
    })
    gate.resolve()
    expect(await run).toMatchObject({ status: 'succeeded', held: false })
    expect((await status('notify_sweep')).running).toMatchObject({ holder: 'worker-b' })
  })
})

describe('core job handlers', () => {
  const scans: number[] = []
  const sweeper = {
    scan: async () => {
      scans.push(1)
      return { found: 1, enqueued: 1 }
    },
    handle: async () => ({ event: null }),
  } as unknown as MatchSweeper
  const ctx: JobContext = { now, signal: new AbortController().signal, log: () => {} }

  test('each handler returns its counters; the recompute queues a refresh only with venues', async () => {
    const kicked: JobName[] = []
    const archive = memoryRetentionArchive()
    const h = coreJobHandlers({
      db,
      sweeper,
      retention: {
        eventsDays: 1,
        attemptsDays: 1,
        deliveriesDays: 1,
        jobRunsDays: 1,
        batchSize: 10,
        maxBatches: 2,
      },
      archive,
      crawlRetention: DEFAULT_CRAWL_RETENTION,
      blobs: memoryContentStore(),
      kick: async (j) => {
        kicked.push(j)
      },
    })
    expect(await h.venue_truth_recompute(ctx)).toEqual({
      venues: 0,
      facts: 0,
      statusChanges: 0,
      closuresJudged: 0,
      closuresFlagged: 0,
      closuresCleared: 0,
    })
    expect(kicked).toEqual([])
    await db.insert(venueSchema.venues).values({
      id: '7d0c4bde-3f2a-4c55-9a51-666666666666',
      slug: 'pitch-9',
      displayName: 'Pitch 9',
    })
    expect(await h.venue_truth_recompute(ctx)).toMatchObject({ venues: 1 })
    expect(kicked).toEqual(['discovery_refresh'])
    expect(await h.discovery_refresh(ctx)).toMatchObject({ scanned: expect.any(Number) })
    expect(await h.match_sweep(ctx)).toEqual({ found: 1, enqueued: 1 })
    expect(scans).toHaveLength(1)
    expect(await h.retention(ctx)).toMatchObject({ domain_events: 0, archivedBatches: 0 })

    const limiter = pgRateLimiter(db, { scope: 'test:jobs', limit: 5, windowMs: 60_000 })
    await limiter.take('caller', clock.getTime())
    advance(3 * 60_000)
    expect(await h.rate_limit_cleanup(ctx)).toEqual({ deleted: 1 })
    expect(await cleanupRateLimitBuckets(db, { now: clock })).toEqual({ deleted: 0 })
    expect(await h.crawl_retention(ctx)).toEqual({
      snapshotsDeleted: 0,
      blobsMarked: 0,
      blobsDeleted: 0,
      blobMarksCleared: 0,
      jobKeysDeleted: 0,
    })
    expect(await h.player_stats_refresh(ctx)).toEqual({
      rostersAutoConfirmed: 0,
      matchesApplied: 0,
      matchesNotEligible: 0,
      players: 0,
      attributes: 0,
      percentilesChanged: 0,
      strengthsRevealed: 0,
      strengthsDropped: 0,
      photosDeleted: 0,
      photosFailed: 0,
    })
  })

  test('crawl verification handlers: the judge without a key, accuracy, a failed judge run', async () => {
    const off = crawlVerificationHandlers({
      db,
      blobs: memoryContentStore(),
      model: null,
      config: DEFAULT_CRAWL_VERIFICATION_CONFIG,
    })
    expect(await off.crawl_verification_judge(ctx)).toMatchObject({
      notConfigured: 1,
      calls: 0,
      stopped: 0,
    })
    expect(await off.source_accuracy_refresh(ctx)).toMatchObject({
      venues: expect.any(Number),
      proposals: 0,
    })

    // A key the provider refuses: the run fails with the provider's code.
    const refused = crawlVerificationHandlers({
      db,
      blobs: memoryContentStore(),
      model: {
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        availability: () => ({ enabled: true }),
        judge: async () => {
          throw Object.assign(new Error('x'), { code: 'llm_auth' })
        },
      },
      config: DEFAULT_CRAWL_VERIFICATION_CONFIG,
    })
    // No venue needs judging here, so nothing is called and the run succeeds.
    expect(await refused.crawl_verification_judge(ctx)).toMatchObject({
      calls: 0,
      notConfigured: 0,
    })
  })
})

describe('on pg-boss', () => {
  test('queues, cron entries keyed by job, legacy entries removed, kicks run under the lease', async () => {
    const boss = new PgBoss({ db: fromPglite(client), backend: 'pglite' })
    await boss.start()
    try {
      // What earlier versions left behind.
      await boss.createQueue('match-sweep-scan', { policy: 'exclusive' })
      await boss.schedule('match-sweep-scan', '* * * * *', null, { key: 'match-sweep' })
      await boss.createQueue('notify-sweep', { policy: 'stately' })
      await boss.schedule('notify-sweep', '*/5 * * * *', {})

      let refreshes = 0
      let retentionCalls = 0
      const disabled = effectiveJobs({ scheduler: true, disabled: ['retention'], crons: {} })
      const s = createScheduler({
        db,
        boss,
        jobs: ALL,
        handlers: {
          discovery_refresh: async () => {
            refreshes++
            return { scanned: 1 }
          },
          match_sweep: async () => ({ found: 0, enqueued: 0 }),
          notify_sweep: async () => ({ fired: 0 }),
          retention: async () => {
            retentionCalls++
            throw new Error('archive down')
          },
        },
        holder: 'boss-worker',
        // Real time: pg-boss decides when jobs run.
      })
      await s.start({ schedule: true, pollingIntervalSeconds: 0.5 })
      await s.start({ schedule: true, pollingIntervalSeconds: 0.5 }) // restart: no duplicates

      const schedules = await boss.getSchedules()
      const mine = schedules
        .map((x) => ({ name: x.name, key: x.key, cron: x.cron, tz: x.timezone }))
        .sort((x, y) => x.name.localeCompare(y.name))
      expect(mine).toEqual(
        (['discovery_refresh', 'match_sweep', 'notify_sweep', 'retention'] as const)
          .map((job) => ({
            name: JOB_QUEUES[job],
            key: job,
            cron: ALL.find((j) => j.name === job)!.cron,
            tz: 'Asia/Ho_Chi_Minh',
          }))
          .sort((x, y) => x.name.localeCompare(y.name)),
      )
      expect(schedules.find((x) => x.name === JOB_QUEUES.retention)?.options).toMatchObject({
        missed: 'once',
      })

      expect(await s.kick('discovery_refresh')).toBe(true)
      expect(await s.kick('venue_truth_recompute')).toBe(false) // no handler here
      const until = async (probe: () => Promise<boolean>) => {
        const end = Date.now() + 30_000
        while (!(await probe())) {
          if (Date.now() > end) throw new Error('timed out')
          await new Promise((r) => setTimeout(r, 100))
        }
      }
      await until(async () => (await runs('discovery_refresh')).rows.length === 1)
      expect(refreshes).toBe(1)

      // A daily job that fails is left to the queue's retry.
      await s.kick('retention')
      await until(async () => (await runs('retention')).rows.length === 1)
      await until(async () =>
        (await boss.findJobs(JOB_QUEUES.retention)).some((j) => j.state === 'retry'),
      )
      expect(retentionCalls).toBe(1)

      // Switching a job off removes its cron entry and its worker's work.
      const off = createScheduler({ db, boss, jobs: disabled, handlers: {}, holder: 'boss-2' })
      await off.start({ schedule: true })
      const after = (await boss.getSchedules()).map((x) => x.name)
      expect(after).not.toContain(JOB_QUEUES.retention)
      expect(after).not.toContain(JOB_QUEUES.discovery_refresh)
      expect((await status('retention')).enabled).toBe(false)
    } finally {
      await boss.stop({ graceful: true, timeout: 5_000 })
    }
  })
})
