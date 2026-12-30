import { JobHealth, JobName } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  effectiveJobs,
  errorCodeOf,
  isFiveFieldCron,
  isNoop,
  JOB_NAMES,
  JobConfigError,
  jobHealth,
  OPS_JOBS,
  parseJobCrons,
  parseJobList,
  SCHEDULE_TIMEZONE,
  summarizeHealth,
  type JobState,
} from '../../src/ops/domain'

const NOW = new Date('2026-12-04T20:00:00Z') // 03:00 next day in Asia/Ho_Chi_Minh
const S = 1000

describe('job definitions', () => {
  test('one definition per contract job name, keyed by its own name', () => {
    expect(Object.keys(OPS_JOBS).sort()).toEqual([...JobName.options].sort())
    for (const name of JOB_NAMES) expect(OPS_JOBS[name].name).toBe(name)
  })

  test('every default cron has five fields; windows and leases are positive', () => {
    for (const d of Object.values(OPS_JOBS)) {
      expect(isFiveFieldCron(d.cron), d.name).toBe(true)
      expect(d.staleAfterSeconds).toBeGreaterThan(0)
      expect(d.leaseTtlSeconds).toBeGreaterThan(0)
    }
  })

  test('a job is late only after more than one missed occurrence', () => {
    // The stale window must exceed the cron period, or a healthy job flaps to late.
    const period: Record<string, number> = {
      // The longest month between two runs.
      '0 3 25 * *': 31 * 24 * 3600,
      '* * * * *': 60,
      '*/5 * * * *': 300,
      '*/10 * * * *': 600,
      '*/15 * * * *': 900,
      '*/20 * * * *': 1_200,
      '*/30 * * * *': 1_800,
      '20 * * * *': 3_600,
      '0 3 * * *': 86_400,
      '30 3 * * *': 86_400,
      '45 3 * * *': 86_400,
      '15 4 * * *': 86_400,
      '30 5 * * *': 86_400,
      '30 2 * * 1': 7 * 86_400,
      '30 4 * * *': 86_400,
      '0 5 * * 1': 7 * 86_400,
    }
    for (const d of Object.values(OPS_JOBS)) {
      expect(d.staleAfterSeconds, d.name).toBeGreaterThan(period[d.cron]!)
    }
  })

  test('daily jobs catch up a missed occurrence and log every run; frequent ones do not', () => {
    expect(OPS_JOBS.venue_truth_recompute).toMatchObject({ catchUp: true, logNoop: true })
    expect(OPS_JOBS.retention).toMatchObject({ catchUp: true, logNoop: true })
    expect(OPS_JOBS.crawl_coverage_refresh).toMatchObject({ catchUp: true, logNoop: true })
    expect(OPS_JOBS.crawl_retention).toMatchObject({ catchUp: true, logNoop: true })
    expect(OPS_JOBS.notify_dispatch).toMatchObject({ catchUp: false, logNoop: false })
    expect(OPS_JOBS.social_retention).toMatchObject({ catchUp: true, logNoop: true })
    expect(OPS_JOBS.overture_refresh).toMatchObject({ catchUp: true, logNoop: true })
    expect(OPS_JOBS.osm_extract_refresh).toMatchObject({ catchUp: true, logNoop: true })
    expect(OPS_JOBS.crawl_verification_judge).toMatchObject({ catchUp: true, logNoop: true })
    expect(OPS_JOBS.source_accuracy_refresh).toMatchObject({ catchUp: true, logNoop: true })
    // A missed social tick is not caught up (the next one comes in 20 minutes), and idle
    // ticks are not logged; failed ones always are.
    expect(OPS_JOBS.social_crawl_tick).toMatchObject({ catchUp: false, logNoop: false })
  })
})

describe('isFiveFieldCron', () => {
  test.each([
    ['* * * * *', true],
    ['0 3 * * *', true],
    ['*/15 0-6 1,15 * 1-5', true],
    ['0  3 * * *', true],
    ['* * * *', false],
    ['* * * * * *', false],
    ['', false],
    [' * * * * *', false],
  ])('%j -> %s', (cron, ok) => expect(isFiveFieldCron(cron)).toBe(ok))
})

describe('parseJobList', () => {
  test('empty or missing: nothing disabled', () => {
    expect(parseJobList(undefined)).toEqual([])
    expect(parseJobList('')).toEqual([])
    expect(parseJobList(' , ,')).toEqual([])
  })

  test('trims, keeps order, drops duplicates', () => {
    expect(parseJobList(' retention, match_sweep ,retention')).toEqual(['retention', 'match_sweep'])
  })

  test('an unknown name is a config error naming it', () => {
    expect(() => parseJobList('retention,nightly')).toThrow(JobConfigError)
    try {
      parseJobList('nightly')
    } catch (e) {
      expect(e).toMatchObject({ code: 'unknown_job', detail: 'nightly', name: 'JobConfigError' })
    }
  })
})

describe('parseJobCrons', () => {
  test('empty: no overrides', () => {
    expect(parseJobCrons(undefined)).toEqual({})
    expect(parseJobCrons(' ; ')).toEqual({})
  })

  test('name=cron pairs separated by semicolons; spaces normalized', () => {
    expect(parseJobCrons('discovery_refresh=*/5 * * * *; retention = 0  4 * * 1,3 ;')).toEqual({
      discovery_refresh: '*/5 * * * *',
      retention: '0 4 * * 1,3',
    })
  })

  test.each([
    ['nightly=* * * * *', 'unknown_job'],
    ['retention', 'invalid_cron'],
    ['retention=', 'invalid_cron'],
    ['retention=* * *', 'invalid_cron'],
    ['retention=* * * * *;retention=0 * * * *', 'duplicate_job'],
  ])('%j -> %s', (raw, code) => {
    expect(() => parseJobCrons(raw)).toThrow(expect.objectContaining({ code }))
  })
})

describe('effectiveJobs', () => {
  test('defaults: every job enabled with its default cron in local time', () => {
    const jobs = effectiveJobs({ scheduler: true, disabled: [], crons: {} })
    expect(jobs.map((j) => j.name)).toEqual([...JOB_NAMES])
    for (const j of jobs) {
      expect(j).toMatchObject({
        enabled: true,
        cron: OPS_JOBS[j.name].cron,
        timezone: SCHEDULE_TIMEZONE,
      })
    }
    expect(SCHEDULE_TIMEZONE).toBe('Asia/Ho_Chi_Minh')
  })

  test('disabled names and cron overrides apply per job', () => {
    const jobs = effectiveJobs({
      scheduler: true,
      disabled: ['retention'],
      crons: { match_sweep: '*/2 * * * *' },
    })
    const by = Object.fromEntries(jobs.map((j) => [j.name, j]))
    expect(by.retention!.enabled).toBe(false)
    expect(by.match_sweep).toMatchObject({ enabled: true, cron: '*/2 * * * *' })
    expect(by.notify_dispatch!.enabled).toBe(true)
  })

  test('the master switch disables everything', () => {
    expect(
      effectiveJobs({ scheduler: false, disabled: [], crons: {} }).every((j) => !j.enabled),
    ).toBe(true)
  })
})

describe('jobHealth', () => {
  const base: JobState = {
    enabled: true,
    staleAfterSeconds: 300,
    registeredAt: new Date(NOW.getTime() - 3600 * S),
    leaseUntil: null,
    lastStatus: 'succeeded',
    lastSuccessAt: new Date(NOW.getTime() - 60 * S),
  }
  const h = (over: Partial<JobState>) => jobHealth({ ...base, ...over }, NOW)

  test('disabled wins over everything', () => {
    expect(
      h({ enabled: false, lastStatus: 'failed', leaseUntil: new Date(NOW.getTime() + S) }),
    ).toBe('disabled')
  })

  test('a live lease is running, even if the last run failed; an expired lease is not', () => {
    expect(h({ leaseUntil: new Date(NOW.getTime() + 1), lastStatus: 'failed' })).toBe('running')
    expect(h({ leaseUntil: NOW })).toBe('ok')
  })

  test('the last run failed or was abandoned: failing', () => {
    expect(h({ lastStatus: 'failed' })).toBe('failing')
    expect(h({ lastStatus: 'abandoned' })).toBe('failing')
  })

  test('ok up to the stale boundary, late one millisecond after', () => {
    expect(h({ lastSuccessAt: new Date(NOW.getTime() - 300 * S) })).toBe('ok')
    expect(h({ lastSuccessAt: new Date(NOW.getTime() - 300 * S - 1) })).toBe('late')
  })

  test('never ran: never_run within its first window from registration, then late', () => {
    const fresh = { lastStatus: null, lastSuccessAt: null } as const
    expect(h({ ...fresh, registeredAt: new Date(NOW.getTime() - 300 * S) })).toBe('never_run')
    expect(h({ ...fresh, registeredAt: new Date(NOW.getTime() - 300 * S - 1) })).toBe('late')
  })

  test('succeeded once long ago: late, not never_run', () => {
    expect(h({ lastSuccessAt: new Date(NOW.getTime() - 86_400 * S) })).toBe('late')
  })

  test('property: always one of the documented states', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.integer({ min: 1, max: 100_000 }),
        fc.option(fc.integer({ min: -100_000, max: 100_000 }), { nil: null }),
        fc.constantFrom(null, 'succeeded', 'failed', 'abandoned' as const),
        fc.option(fc.integer({ min: 0, max: 200_000 }), { nil: null }),
        (enabled, stale, lease, status, success) => {
          const out = jobHealth(
            {
              enabled,
              staleAfterSeconds: stale,
              registeredAt: new Date(NOW.getTime() - 50_000 * S),
              leaseUntil: lease === null ? null : new Date(NOW.getTime() + lease * S),
              lastStatus: status,
              lastSuccessAt: success === null ? null : new Date(NOW.getTime() - success * S),
            },
            NOW,
          )
          expect(JobHealth.options).toContain(out)
          if (!enabled) expect(out).toBe('disabled')
        },
      ),
    )
  })
})

describe('summarizeHealth', () => {
  test('ok when nothing is late or failing', () => {
    expect(summarizeHealth(['ok', 'running', 'never_run', 'disabled'])).toEqual({
      status: 'ok',
      counts: { disabled: 1, never_run: 1, running: 1, ok: 1, late: 0, failing: 0 },
    })
    expect(summarizeHealth([]).status).toBe('ok')
  })

  test.each([['late'], ['failing']] as const)('degraded with one %s job', (bad) => {
    expect(summarizeHealth(['ok', bad]).status).toBe('degraded')
  })
})

describe('isNoop', () => {
  test('all zero or empty is a no-op; any non-zero counter is work', () => {
    expect(isNoop({})).toBe(true)
    expect(isNoop({ a: 0, b: 0 })).toBe(true)
    expect(isNoop({ a: 0, b: 1 })).toBe(false)
    expect(isNoop({ a: -1 })).toBe(false)
  })
})

describe('errorCodeOf', () => {
  class DomainProblem extends Error {
    problemCode = 'match_not_open'
  }
  class NetworkTimeoutError extends Error {
    override name = 'NetworkTimeoutError'
  }

  test.each([
    [new DomainProblem('x'), 'match_not_open'],
    [
      Object.assign(new Error('boom'), { code: 'channel_not_configured' }),
      'channel_not_configured',
    ],
    [Object.assign(new Error('boom'), { code: 'ECONNRESET' }), 'unknown_error'],
    [new NetworkTimeoutError('slow'), 'network_timeout_error'],
    [new TypeError('bad'), 'type_error'],
    [new Error('plain message with data 0912345678'), 'unknown_error'],
    [{ name: 'Weird Name!' }, 'weird_name_'],
    [{ name: '' }, 'unknown_error'],
    ['a string', 'unknown_error'],
    [null, 'unknown_error'],
    [undefined, 'unknown_error'],
    [{ problemCode: 'Not A Code' }, 'unknown_error'],
  ])('%o -> %s', (err, code) => expect(errorCodeOf(err)).toBe(code))

  test('property: always a storable code, never the message', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (name, message) => {
        const e = Object.assign(new Error(message), { name })
        const code = errorCodeOf(e)
        expect(code).toMatch(/^[a-z0-9_.]{1,64}$/)
      }),
    )
  })
})
