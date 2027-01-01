import { beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { JobsHealthResponse, JobStatusList, Problem } from '@scm/contract'
import {
  acquireJobLease,
  effectiveJobs,
  finishJobRun,
  monotonicUuidv7,
  registerJobs,
  type Database,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import { internalAuthFromTokens, MIN_TOKEN_LENGTH } from '../src/internal-auth'

/* Job status routes (ADR 0031) on PGlite: health for monitors, details for operators. */

const T0 = new Date('2027-01-10T03:00:00Z')
let clock = T0
const OPERATOR = 'o'.repeat(MIN_TOKEN_LENGTH)
const SERVICE = 's'.repeat(MIN_TOKEN_LENGTH)
const internalAuth = internalAuthFromTokens([
  { token: OPERATOR, principal: { kind: 'operator', id: 'alice' } },
  { token: SERVICE, principal: { kind: 'service', id: 'ingest' } },
])

let db: Database
let app: ReturnType<typeof createApp>

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } })

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  app = createApp({ db, internalAuth, now: () => clock })
}, 180_000)

beforeEach(() => {
  clock = new Date(clock.getTime() + 7 * 86_400_000)
})

/** Registers two enabled jobs (the rest disabled) and runs both successfully at `at`. */
async function healthyAt(at: Date) {
  const jobs = effectiveJobs({
    scheduler: true,
    disabled: [
      'venue_truth_recompute',
      'discovery_refresh',
      'verification_tick',
      'notify_dispatch',
      'notify_deliver',
      'notify_sweep',
      'rate_limit_cleanup',
      'inquiry_agent_tick',
      'social_crawl_tick',
      'social_retention',
      'game_sweep',
      'external_games_refresh',
    ],
    crons: {},
  })
  await registerJobs(db, jobs, at)
  for (const job of ['match_sweep', 'retention'] as const) await succeed(job, at)
}

async function succeed(job: 'match_sweep' | 'retention', at: Date, result = { found: 2 }) {
  const runId = monotonicUuidv7(at.getTime())
  await acquireJobLease(db, { job, holder: 'w1', runId, now: at, ttlSeconds: 60 })
  await finishJobRun(db, {
    job,
    runId,
    holder: 'w1',
    status: 'succeeded',
    startedAt: at,
    finishedAt: new Date(at.getTime() + 250),
    errorCode: null,
    result,
    log: true,
  })
}

describe('GET /health/jobs', () => {
  test('500 internal without a database', async () => {
    const bare = createApp({ internalAuth })
    await problem(await bare.request('/health/jobs'), 500, 'internal')
  })

  test('503 degraded while no job is registered (the worker never started)', async () => {
    // Runs first: nothing is registered yet in this file's database.
    const res = await app.request('/health/jobs')
    expect(res.status).toBe(503)
    const body = JobsHealthResponse.parse(await res.json())
    expect(body.status).toBe('degraded')
    expect(Object.values(body.counts).every((n) => n === 0)).toBe(true)
  })

  test('200 when every enabled job ran on time; 503 once one is late or failing', async () => {
    await healthyAt(clock)
    const ok = await app.request('/health/jobs')
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('no-store')
    const body = JobsHealthResponse.parse(await ok.json())
    expect(body).toMatchObject({ status: 'ok', asOf: clock.toISOString() })
    expect(body.counts).toMatchObject({ ok: 2, disabled: 12, late: 0, failing: 0 })
    // No job names or details in the public answer.
    expect(JSON.stringify(body)).not.toContain('match_sweep')

    // match_sweep goes stale 5 minutes after its last success finished (250 ms after it
    // started); retention (26 hours) is still fresh. At the boundary it is still on time.
    clock = new Date(clock.getTime() + 250 + 5 * 60_000)
    expect((await app.request('/health/jobs')).status).toBe(200)
    clock = new Date(clock.getTime() + 1)
    const late = await app.request('/health/jobs')
    expect(late.status).toBe(503)
    expect(JobsHealthResponse.parse(await late.json())).toMatchObject({
      status: 'degraded',
      counts: { late: 1, ok: 1 },
    })

    await succeed('match_sweep', clock)
    const runId = monotonicUuidv7(clock.getTime())
    await acquireJobLease(db, {
      job: 'retention',
      holder: 'w1',
      runId,
      now: clock,
      ttlSeconds: 60,
    })
    await finishJobRun(db, {
      job: 'retention',
      runId,
      holder: 'w1',
      status: 'failed',
      startedAt: clock,
      finishedAt: clock,
      errorCode: 'archive_unavailable',
      result: {},
      log: true,
    })
    const failing = await app.request('/health/jobs')
    expect(failing.status).toBe(503)
    expect(JobsHealthResponse.parse(await failing.json()).counts).toMatchObject({
      failing: 1,
      ok: 1,
    })
  })
})

describe('GET /internal/jobs', () => {
  test('401 without a token, 403 for a service token', async () => {
    await problem(await app.request('/internal/jobs'), 401, 'unauthenticated')
    await problem(
      await app.request('/internal/jobs', bearer('x'.repeat(40))),
      401,
      'unauthenticated',
    )
    await problem(await app.request('/internal/jobs', bearer(SERVICE)), 403, 'forbidden')
  })

  test('400 validation_failed for a bad runs value', async () => {
    for (const runs of ['51', '-1', 'many', '1.5']) {
      await problem(
        await app.request(`/internal/jobs?runs=${runs}`, bearer(OPERATOR)),
        400,
        'validation_failed',
      )
    }
  })

  test('500 internal without a database (after the token check)', async () => {
    const bare = createApp({ internalAuth })
    await problem(await bare.request('/internal/jobs'), 401, 'unauthenticated')
    await problem(await bare.request('/internal/jobs', bearer(OPERATOR)), 500, 'internal')
  })

  test('every job with its health, last run and recent runs, newest first', async () => {
    await healthyAt(clock)
    const second = new Date(clock.getTime() + 60_000)
    await succeed('match_sweep', second, { found: 5 })
    clock = new Date(second.getTime() + 1000)
    // A run in flight shows its lease.
    await acquireJobLease(db, {
      job: 'retention',
      holder: 'w2',
      runId: monotonicUuidv7(clock.getTime()),
      now: clock,
      ttlSeconds: 600,
    })

    const res = await app.request('/internal/jobs?runs=1', bearer(OPERATOR))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = JobStatusList.parse(await res.json())
    expect(body.asOf).toBe(clock.toISOString())
    expect(body.items).toHaveLength(27)
    const sweep = body.items.find((j) => j.job === 'match_sweep')!
    expect(sweep).toMatchObject({
      enabled: true,
      cron: '* * * * *',
      timezone: 'Asia/Ho_Chi_Minh',
      health: 'ok',
      running: null,
      consecutiveFailures: 0,
      lastRun: { status: 'succeeded', durationMs: 250, errorCode: null, result: { found: 5 } },
    })
    expect(sweep.recentRuns).toHaveLength(1)
    expect(sweep.recentRuns[0]!.result).toEqual({ found: 5 })
    const retention = body.items.find((j) => j.job === 'retention')!
    expect(retention).toMatchObject({ health: 'running', running: { holder: 'w2' } })
    expect(body.items.find((j) => j.job === 'notify_deliver')).toMatchObject({
      enabled: false,
      health: 'disabled',
      lastRun: null,
    })

    const none = JobStatusList.parse(
      await (await app.request('/internal/jobs?runs=0', bearer(OPERATOR))).json(),
    )
    expect(none.items.every((j) => j.recentRuns.length === 0)).toBe(true)
    const def = JobStatusList.parse(
      await (await app.request('/internal/jobs', bearer(OPERATOR))).json(),
    )
    expect(def.items.find((j) => j.job === 'match_sweep')!.recentRuns.length).toBeGreaterThan(1)
  })
})

test('the OpenAPI document lists both job routes with their problems', async () => {
  const doc = (await (await app.request('/openapi.json')).json()) as {
    paths: Record<string, Record<string, { responses: Record<string, unknown> }>>
  }
  expect(Object.keys(doc.paths['/health/jobs']!.get!.responses).sort()).toEqual([
    '200',
    '500',
    '503',
  ])
  expect(Object.keys(doc.paths['/internal/jobs']!.get!.responses).sort()).toEqual([
    '200',
    '400',
    '401',
    '403',
    '500',
  ])
})
