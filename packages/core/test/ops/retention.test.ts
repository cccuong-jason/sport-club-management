import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  archiveKey,
  DEFAULT_RETENTION,
  RETENTION_TABLES,
  retentionCutoffs,
  uuidv7Floor,
  validateRetention,
} from '../../src/ops/domain'

/** A UUIDv7 for exactly `ms` (the shared generator is monotonic within a process). */
const v7At = (ms: number, rand: string) => {
  const hex = ms.toString(16).padStart(12, '0')
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7${rand.slice(0, 3)}-8${rand.slice(3, 6)}-${rand.slice(6, 18)}`
}

const NOW = new Date('2026-12-04T17:00:00Z') // midnight in Asia/Ho_Chi_Minh
const DAY = 86_400_000

describe('retention config', () => {
  test('defaults: 13 months of events, 90 days of attempts and deliveries, 30 of runs', () => {
    expect(DEFAULT_RETENTION).toEqual({
      eventsDays: 395,
      attemptsDays: 90,
      deliveriesDays: 90,
      jobRunsDays: 30,
      batchSize: 1000,
      maxBatches: 100,
    })
    expect(validateRetention(DEFAULT_RETENTION)).toBe(DEFAULT_RETENTION)
  })

  test.each([
    { eventsDays: 0 },
    { attemptsDays: -1 },
    { deliveriesDays: 1.5 },
    { jobRunsDays: Number.NaN },
    { batchSize: 0 },
    { batchSize: 10_001 },
    { batchSize: 2.5 },
    { maxBatches: 0 },
  ])('%o is refused', (over) => {
    expect(() => validateRetention({ ...DEFAULT_RETENTION, ...over })).toThrow(RangeError)
  })

  test('boundaries are accepted', () => {
    expect(() =>
      validateRetention({
        eventsDays: 1,
        attemptsDays: 1,
        deliveriesDays: 1,
        jobRunsDays: 1,
        batchSize: 10_000,
        maxBatches: 1,
      }),
    ).not.toThrow()
  })
})

describe('retentionCutoffs', () => {
  test('one cutoff per table, whole days before now', () => {
    const c = retentionCutoffs(NOW, DEFAULT_RETENTION)
    expect(Object.keys(c)).toEqual([...RETENTION_TABLES])
    expect(c.domain_events.getTime()).toBe(NOW.getTime() - 395 * DAY)
    expect(c.notification_delivery_attempts.getTime()).toBe(NOW.getTime() - 90 * DAY)
    expect(c.notification_deliveries.getTime()).toBe(NOW.getTime() - 90 * DAY)
    expect(c.job_runs.getTime()).toBe(NOW.getTime() - 30 * DAY)
  })
})

describe('uuidv7Floor', () => {
  test('the epoch and a known instant', () => {
    expect(uuidv7Floor(new Date(0))).toBe('00000000-0000-0000-0000-000000000000')
    expect(uuidv7Floor(new Date(0x0189abcdef01))).toBe('0189abcd-ef01-0000-0000-000000000000')
  })

  test('negative instants clamp to the epoch', () => {
    expect(uuidv7Floor(new Date(-5))).toBe('00000000-0000-0000-0000-000000000000')
  })

  test('property: ids made before the instant sort below the floor, at or after it do not', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1_600_000_000_000, max: 2_000_000_000_000 }),
        fc.integer({ min: -100_000, max: 100_000 }),
        fc.stringMatching(/^[0-9a-f]{18}$/),
        (cutMs, delta, rand) => {
          const id = v7At(cutMs + delta, rand)
          const floor = uuidv7Floor(new Date(cutMs))
          // Byte order equals hex string order for lower-case canonical UUIDs.
          expect(id < floor).toBe(delta < 0)
        },
      ),
    )
  })
})

describe('archiveKey', () => {
  test('depends only on the table and the first and last ids', () => {
    expect(archiveKey('job_runs', 'a', 'b')).toBe('retention/job_runs/a_b.jsonl.gz')
    expect(archiveKey('domain_events', 'x', 'x')).toBe('retention/domain_events/x_x.jsonl.gz')
  })
})
