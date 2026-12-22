import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { getApiUsage } from '@scm/core/crawler'
import { main, type Report } from '../src/cli'
import { loadEnv } from '../src/env'
import { runUntilFinished } from '../src/run'
import { createRuntime, memoryContentStore, type Runtime } from '../src/runtime'

const KEY = 'exa-secret-value-not-real'
const env = { EXA_API_KEY: KEY, EXA_MAX_REQUESTS_PER_RUN: '3', EXA_DAILY_COST_MICROS: '40000' }
const calls: string[] = []
const fetchFake = async (url: string) => {
  calls.push(url)
  return url.startsWith('https://api.exa.ai/')
    ? Response.json({ requestId: 'r', results: [], costDollars: { total: 0.005 } })
    : new Response('', { status: 404 })
}

describe('Exa in the worker', () => {
  let rt: Runtime
  const events: unknown[] = []
  beforeAll(async () => {
    rt = await createRuntime(loadEnv({ DATABASE_URL: 'pglite://memory', ...env }), {
      fetch: fetchFake,
      blobs: memoryContentStore(),
      limits: { finalizeEverySeconds: 1 },
      pollingIntervalSeconds: 0.5,
      rawEnv: env,
      log: (e) => events.push(e),
    })
  })
  afterAll(() => rt.stop())

  const run = async () => {
    const r = await rt.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'exa',
      trigger: 'cli',
      dryRun: false,
      force: true,
    })
    return runUntilFinished(rt, r.id, { timeoutMs: 60_000 })
  }

  test('caps hold in the database and the run log carries the spending', async () => {
    const first = await run()
    expect(first).toMatchObject({ status: 'stopped', stopReason: 'budget_requests' })
    expect(first.reasons).toMatchObject({ exa_requests: 3, exa_cost_micros: 15_000 })
    expect(await getApiUsage(rt.db, 'exa', { runId: first.id })).toEqual({
      requests: 3,
      costMicros: 15_000,
    })
    await run()
    // 30000 spent today; a call is reserved at 7000, so one more fits under 40000.
    const third = await run()
    expect(third).toMatchObject({ status: 'stopped', stopReason: 'budget_cost' })
    expect(calls.filter((c) => c.includes('api.exa.ai')).length).toBeGreaterThanOrEqual(7)
    expect(third.reasons.exa_cost_micros).toBeLessThanOrEqual(10_000)
    expect(JSON.stringify(events)).not.toContain(KEY)
  })
})

test('a dry run prints the plan and its cost, with or without a key, and calls nothing', async () => {
  for (const e of [{}, env]) {
    calls.length = 0
    const out: string[] = []
    const err: string[] = []
    const code = await main(
      ['--area', 'hcmc-district-7', '--source', 'exa', '--dry-run'],
      e,
      { out: (s) => void out.push(s), err: (s) => void err.push(s) },
      { fetch: fetchFake },
    )
    expect(code).toBe(0)
    expect(calls).toEqual([])
    const report = JSON.parse(out.join('')) as Report
    expect(report.runs).toEqual([])
    expect(report.plans!.exa).toMatchObject({ units: 1, requests: 24, costMicros: 168_000 })
    expect(report.plans!.exa!.capped.requests).toBe('EXA_API_KEY' in e ? 3 : 24)
    expect(err.join('')).toContain('nothing was called')
    expect(err.join('') + out.join('')).not.toContain(KEY)
  }
})

test('without --area Exa covers Ho Chi Minh City and Ha Noi, and both share the daily cap', async () => {
  const out: string[] = []
  const err: string[] = []
  const io = { out: (s: string) => void out.push(s), err: (s: string) => void err.push(s) }
  calls.length = 0
  expect(await main(['--source', 'exa', '--dry-run'], {}, io, { fetch: fetchFake })).toBe(0)
  expect(calls).toEqual([])
  const plans = (JSON.parse(out.join('')) as Report).plans!
  expect(Object.keys(plans)).toEqual(['ho-chi-minh-city:exa', 'ha-noi:exa'])
  const capped = Object.values(plans).map((p) => p.capped)
  expect(capped[0]!.requests).toBe(200)
  expect(capped[0]!.costMicros + capped[1]!.costMicros).toBeLessThanOrEqual(2_000_000)
  expect(err.join('')).toContain('all areas: ')
  // A source without a default scope still needs --area.
  expect(await main(['--source', 'osm', '--dry-run'], {}, io, { fetch: fetchFake })).toBe(2)
})
