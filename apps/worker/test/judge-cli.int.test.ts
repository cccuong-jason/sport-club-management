import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import {
  acquireJobLease,
  effectiveJobs,
  monotonicUuidv7,
  registerJobs,
  type Database,
  type JudgeModel,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { openPglite } from '@scm/core/pglite'
import { judgeMain, judgeMode } from '../src/judge-cli'
import { memoryContentStore } from '../src/runtime'

/*
 * The operator's judge command on PGlite: a real run under the scheduled job's lease, logged
 * with trigger `cli`; refused while the job holds the lease; usage errors before any database.
 */

const ENV = { DATABASE_URL: 'pglite://memory' }

let db: Database
let client: Awaited<ReturnType<typeof openPglite>>['client']

beforeAll(async () => {
  const opened = await openPglite('pglite://memory')
  db = opened.db
  client = opened.client
  await migratePglite(db)
}, 120_000)

afterAll(async () => {
  await client.close()
})

beforeEach(async () => {
  await client.query('delete from job_runs')
  await client.query('delete from scheduled_jobs')
})

function io() {
  const out: string[] = []
  const err: string[] = []
  return { out, err, io: { out: (s: string) => out.push(s), err: (s: string) => err.push(s) } }
}

const open = async () => ({ db, blobs: memoryContentStore(), close: async () => {} })

function model(): JudgeModel & { calls: number } {
  const m = {
    provider: 'openai_compatible',
    model: 'nvidia/nemotron-3.5-super-vl:free',
    calls: 0,
    availability: () => ({ enabled: true as const }),
    async judge() {
      m.calls++
      return { output: { answers: [] }, usage: { inputTokens: 1, outputTokens: 1 } }
    },
  }
  return m
}

const register = () =>
  registerJobs(db, effectiveJobs({ scheduler: true, disabled: [], crons: {} }), new Date())

async function judgeRuns() {
  const r = await client.query<{ trigger: string; status: string }>(
    'select trigger, status from llm_judge_runs order by id',
  )
  return r.rows
}

describe('judge command', () => {
  test('usage errors exit 2 before touching the database', async () => {
    let opened = 0
    const deps = { open: async () => (opened++, open()) }
    for (const argv of [
      [],
      ['--limit', '0'],
      ['--limit', 'x'],
      ['--limit', '5', '--area', 'nowhere'],
      ['--limit', '5', '--area', 'ha-noi,nowhere'],
      ['--limit', '5', '--top', '5'],
      ['--golden', '--top', '5'],
      ['--golden', '--area', 'ha-noi'],
    ]) {
      const o = io()
      expect(await judgeMain(argv, ENV, o.io, deps)).toBe(2)
      expect(o.err.join('')).toContain('Usage: judge')
    }
    const help = io()
    expect(await judgeMain(['--help'], ENV, help.io, deps)).toBe(0)
    const areas = io()
    expect(await judgeMain(['--list-areas'], ENV, areas.io, deps)).toBe(0)
    expect(areas.out.join('').split('\n')).toEqual(
      expect.arrayContaining(['ha-noi', 'ho-chi-minh-city']),
    )
    expect(opened).toBe(0)
  })

  test('modes: urgent, top (Ha Noi and Ho Chi Minh City by default), golden', () => {
    expect(judgeMode({ limit: '50' })).toEqual({
      kind: 'run',
      selection: 'urgent',
      limit: 50,
      areaIds: undefined,
    })
    expect(judgeMode({ top: '20' })).toEqual({
      kind: 'run',
      selection: 'top',
      limit: 20,
      areaIds: ['ha-noi', 'ho-chi-minh-city'],
    })
    expect(judgeMode({ top: '20', area: 'da-nang, da-nang' })).toMatchObject({
      areaIds: ['da-nang'],
    })
    expect(judgeMode({ golden: true })).toEqual({ kind: 'golden', limit: 20 })
    expect(judgeMode({ golden: true, limit: '5' })).toEqual({ kind: 'golden', limit: 5 })
  })

  test('golden: reads the set, evaluates what the database holds, prints the table', async () => {
    await register()
    const m = model()
    const o = io()
    expect(await judgeMain(['--golden', '--limit', '3'], ENV, o.io, { open, model: m })).toBe(0)
    const report = JSON.parse(o.out.join('')) as {
      goldenVenues: number
      found: number
      evaluated: number
      notFound: string[]
      run: { status: string; calls: number }
    }
    // The real set (100 venues); none of them is in this empty database.
    expect(report.goldenVenues).toBe(100)
    expect(report).toMatchObject({ found: 0, evaluated: 0, run: { status: 'succeeded', calls: 0 } })
    expect(report.notFound).toHaveLength(100)
    expect(o.err.join('')).toContain('golden: 0 of 100 venues found')
    expect((await judgeRuns()).at(-1)).toEqual({ trigger: 'golden', status: 'succeeded' })
  })

  test('top: a real run with trigger cli', async () => {
    await register()
    const o = io()
    expect(await judgeMain(['--top', '10'], ENV, o.io, { open, model: model() })).toBe(0)
    expect((await judgeRuns()).at(-1)).toEqual({ trigger: 'cli', status: 'succeeded' })
  })

  test('a real run under the job lease, logged with trigger cli', async () => {
    await register()
    const m = model()
    const o = io()
    const code = await judgeMain(['--limit', '5', '--area', 'ha-noi'], ENV, o.io, {
      open,
      model: m,
    })
    expect(code).toBe(0)
    const result = JSON.parse(o.out.join('')) as { status: string; venuesConsidered: number }
    expect(result).toMatchObject({ status: 'succeeded', venuesConsidered: 0 })
    expect((await judgeRuns()).at(-1)).toEqual({ trigger: 'cli', status: 'succeeded' })
    // Recorded as a run of the job, and the lease released.
    const job = await client.query(
      "select last_status, lease_holder from scheduled_jobs where job = 'crawl_verification_judge'",
    )
    expect(job.rows[0]).toEqual({
      last_status: 'succeeded',
      lease_holder: null,
    })
  })

  test('while the scheduled job holds the lease: exit 3, no run, no call', async () => {
    await register()
    const now = new Date()
    const lease = await acquireJobLease(db, {
      job: 'crawl_verification_judge',
      holder: 'worker-host:1',
      runId: monotonicUuidv7(now.getTime()),
      now,
      ttlSeconds: 1_800,
    })
    expect(lease.acquired).toBe(true)
    const before = (await judgeRuns()).length
    const m = model()
    const o = io()
    expect(await judgeMain(['--limit', '5'], ENV, o.io, { open, model: m })).toBe(3)
    expect(o.err.join('')).toContain('lease_held')
    expect(m.calls).toBe(0)
    expect(await judgeRuns()).toHaveLength(before)
  })

  test('without a configured model the run is not_configured (exit 1)', async () => {
    await register()
    const o = io()
    expect(await judgeMain(['--limit', '1'], ENV, o.io, { open, model: null })).toBe(1)
    expect((await judgeRuns()).at(-1)).toEqual({ trigger: 'cli', status: 'not_configured' })
  })

  test('before the worker registered its jobs: exit 2', async () => {
    const o = io()
    expect(await judgeMain(['--limit', '1'], ENV, o.io, { open, model: model() })).toBe(2)
    expect(o.err.join('')).toContain('job_not_registered')
  })
})
