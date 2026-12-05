import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  crawlCutoffs,
  CrawlRetentionConfigError,
  DEFAULT_CRAWL_RETENTION,
  validateCrawlRetention,
  type CrawlRetentionConfig,
} from '../src/crawl-retention/domain'

const NOW = new Date('2027-06-01T00:00:00.000Z')

describe('crawl retention settings', () => {
  it('the defaults are valid', () => {
    expect(validateCrawlRetention(DEFAULT_CRAWL_RETENTION)).toBe(DEFAULT_CRAWL_RETENTION)
  })

  it.each(Object.keys(DEFAULT_CRAWL_RETENTION) as (keyof CrawlRetentionConfig)[])(
    '%s must be a whole number in range',
    (field) => {
      const bad = (v: number) => () =>
        validateCrawlRetention({ ...DEFAULT_CRAWL_RETENTION, [field]: v })
      for (const v of [-1, 1.5, Number.NaN, 100_001, Number.POSITIVE_INFINITY]) {
        expect(bad(v)).toThrow(CrawlRetentionConfigError)
      }
      expect(bad(100_000)).not.toThrow()
      if (field === 'batchSize') expect(bad(0)).toThrow(/batchSize/)
      else expect(bad(0)).not.toThrow()
    },
  )
})

describe('crawlCutoffs', () => {
  it('counts whole days and hours back from now; 0 days means never', () => {
    expect(crawlCutoffs(NOW, DEFAULT_CRAWL_RETENTION)).toEqual({
      snapshots: new Date('2026-12-03T00:00:00.000Z'),
      jobKeys: new Date('2027-05-02T00:00:00.000Z'),
      blobMarks: new Date('2027-05-31T00:00:00.000Z'),
    })
    const off = crawlCutoffs(NOW, {
      ...DEFAULT_CRAWL_RETENTION,
      snapshotDays: 0,
      jobKeyDays: 0,
      blobGraceHours: 0,
    })
    expect(off).toEqual({ snapshots: null, jobKeys: null, blobMarks: NOW })
  })

  it('days are 24h of UTC, unaffected by Asia/Ho_Chi_Minh local midnight', () => {
    const local = new Date('2027-06-01T00:00:00+07:00')
    const c = crawlCutoffs(local, { ...DEFAULT_CRAWL_RETENTION, snapshotDays: 1 })
    expect(c.snapshots!.toISOString()).toBe('2027-05-30T17:00:00.000Z')
  })

  it('cutoffs never lie after now and grow with the setting (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        (a, b, h) => {
          const [lo, hi] = a <= b ? [a, b] : [b, a]
          const c1 = crawlCutoffs(NOW, {
            ...DEFAULT_CRAWL_RETENTION,
            snapshotDays: lo,
            blobGraceHours: h,
          })
          const c2 = crawlCutoffs(NOW, { ...DEFAULT_CRAWL_RETENTION, snapshotDays: hi })
          expect(c1.snapshots!.getTime()).toBeLessThan(NOW.getTime())
          expect(c2.snapshots!.getTime()).toBeLessThanOrEqual(c1.snapshots!.getTime())
          expect(c1.blobMarks.getTime()).toBeLessThanOrEqual(NOW.getTime())
        },
      ),
    )
  })

  it('the error names the field, never a value', () => {
    const e = new CrawlRetentionConfigError('jobKeyDays')
    expect(e).toMatchObject({ name: 'CrawlRetentionConfigError', field: 'jobKeyDays' })
    expect(e.message).toBe('invalid crawl retention setting: jobKeyDays')
  })
})
