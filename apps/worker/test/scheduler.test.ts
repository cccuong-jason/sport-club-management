import { describe, expect, test } from 'vitest'
import { errorCodeOf, JOB_NAMES } from '@scm/core'
import { counters, JOB_QUEUES, JobError, LEGACY_SCHEDULES } from '../src/scheduler'

describe('counters', () => {
  test('keeps finite numbers, flattens objects with dots, counts arrays', () => {
    expect(
      counters({
        venues: 3,
        statusChanges: [{ a: 1 }, { b: 2 }],
        plan: { queued: 2, skipped: { quiet: 1 } },
        failed: [],
        skipped: 'messenger_not_configured',
        ok: true,
        missing: null,
        nan: Number.NaN,
        inf: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({ venues: 3, statusChanges: 2, 'plan.queued': 2, 'plan.skipped.quiet': 1, failed: 0 })
  })

  test('a bare value without a key has no counter', () => {
    expect(counters(5)).toEqual({})
    expect(counters([1, 2])).toEqual({})
    expect(counters('x')).toEqual({})
    expect(counters(null)).toEqual({})
    expect(counters(undefined)).toEqual({})
  })
})

describe('JobError', () => {
  test('carries a stable code and the counters so far', () => {
    const e = new JobError('steps_failed', { failed: 2 })
    expect(e).toBeInstanceOf(Error)
    expect(e.name).toBe('JobError')
    expect(e.message).toBe('steps_failed')
    expect(e.result).toEqual({ failed: 2 })
    expect(errorCodeOf(e)).toBe('steps_failed')
    expect(new JobError('x').result).toEqual({})
  })
})

describe('queues', () => {
  test('one distinct queue per job; the older queues keep their names', () => {
    expect(Object.keys(JOB_QUEUES).sort()).toEqual([...JOB_NAMES].sort())
    expect(new Set(Object.values(JOB_QUEUES)).size).toBe(JOB_NAMES.length)
    expect(JOB_QUEUES).toMatchObject({
      match_sweep: 'match-sweep-scan',
      verification_tick: 'venue-verification-tick',
      notify_dispatch: 'notify-dispatch',
      notify_deliver: 'notify-deliver',
      notify_sweep: 'notify-sweep',
    })
    // Every legacy schedule is on a queue the scheduler now owns.
    const queues = new Set(Object.values(JOB_QUEUES))
    for (const l of LEGACY_SCHEDULES) expect(queues.has(l.name)).toBe(true)
  })
})
