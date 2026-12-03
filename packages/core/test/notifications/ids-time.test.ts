import fc from 'fast-check'
import { afterEach, describe, expect, test } from 'vitest'
import {
  formatLocalTime,
  inQuietHours,
  isValidQuietWindow,
  localMinuteOfDay,
  parseLocalTime,
  releaseAfterQuietHours,
  VN_OFFSET_MINUTES,
  type QuietWindow,
} from '../../src/notifications/domain'
import { resetUuidv7State, UUID_V7, uuidv7, uuidv7Time } from '../../src/notifications/domain/ids'

afterEach(() => resetUuidv7State())

describe('uuidv7', () => {
  test('has version 7, the RFC variant and the creation millisecond', () => {
    const ms = Date.UTC(2027, 2, 1, 3, 4, 5, 678)
    const id = uuidv7(ms)
    expect(id).toMatch(UUID_V7)
    expect(uuidv7Time(id)).toBe(ms)
  })

  test('ids from one process strictly increase, also within one millisecond', () => {
    const ms = Date.UTC(2027, 0, 1)
    const ids = Array.from({ length: 5000 }, () => uuidv7(ms))
    for (let i = 1; i < ids.length; i++) expect(ids[i]! > ids[i - 1]!).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
    // 4096 per millisecond is the counter's room: past it, the next millisecond is borrowed.
    expect(uuidv7Time(ids[ids.length - 1]!)).toBeGreaterThan(ms)
  })

  test('a clock that goes backwards never produces a smaller id', () => {
    const a = uuidv7(Date.UTC(2027, 0, 2))
    const b = uuidv7(Date.UTC(2027, 0, 1))
    expect(b > a).toBe(true)
  })

  test('negative or fractional times are clamped to whole milliseconds', () => {
    expect(uuidv7Time(uuidv7(-5))).toBe(0)
    resetUuidv7State()
    expect(uuidv7Time(uuidv7(1000.9))).toBe(1000)
  })

  test('property: sorted by string = sorted by time (any increasing clock)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 2 ** 40 }), { minLength: 2, maxLength: 50 }),
        (times) => {
          resetUuidv7State()
          const sorted = [...times].sort((a, b) => a - b)
          const ids = sorted.map((t) => uuidv7(t))
          expect([...ids].sort()).toEqual(ids)
          ids.forEach((id) => expect(id).toMatch(UUID_V7))
        },
      ),
    )
  })

  test('uses the injected randomness', () => {
    const zeros = (n: number) => new Uint8Array(n)
    expect(uuidv7(0, zeros)).toBe('00000000-0000-7000-8000-000000000000')
  })
})

describe('local time in Asia/Ho_Chi_Minh', () => {
  test('UTC+7 all year (no daylight saving)', () => {
    expect(VN_OFFSET_MINUTES).toBe(420)
    expect(localMinuteOfDay(new Date('2027-01-15T17:00:00Z'))).toBe(0) // midnight local
    expect(localMinuteOfDay(new Date('2027-07-15T16:59:59.999Z'))).toBe(23 * 60 + 59)
    expect(localMinuteOfDay(new Date('2027-03-01T03:00:00Z'))).toBe(600)
    expect(localMinuteOfDay(new Date('1969-12-31T17:00:00Z'))).toBe(0) // before the epoch
  })

  test('parse and format HH:mm, refusing anything else', () => {
    expect(parseLocalTime('00:00')).toBe(0)
    expect(parseLocalTime('23:59')).toBe(1439)
    expect(parseLocalTime('07:05')).toBe(425)
    for (const bad of ['24:00', '7:00', '07:60', '', '07:00:00', 'ab:cd']) {
      expect(() => parseLocalTime(bad)).toThrow(RangeError)
    }
    expect(formatLocalTime(0)).toBe('00:00')
    expect(formatLocalTime(1439)).toBe('23:59')
    for (const bad of [-1, 1440, 1.5]) expect(() => formatLocalTime(bad)).toThrow(RangeError)
  })

  test('property: format and parse are inverses', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1439 }), (m) => {
        expect(parseLocalTime(formatLocalTime(m))).toBe(m)
      }),
    )
  })

  test('valid windows: in range, whole minutes, start differs from end', () => {
    expect(isValidQuietWindow({ startMinute: 1320, endMinute: 420 })).toBe(true)
    expect(isValidQuietWindow({ startMinute: 60, endMinute: 60 })).toBe(false)
    expect(isValidQuietWindow({ startMinute: -1, endMinute: 60 })).toBe(false)
    expect(isValidQuietWindow({ startMinute: 0, endMinute: 1440 })).toBe(false)
    expect(isValidQuietWindow({ startMinute: 0.5, endMinute: 60 })).toBe(false)
  })
})

describe('quiet hours', () => {
  const night: QuietWindow = { startMinute: 22 * 60, endMinute: 7 * 60 } // wraps midnight
  const nap: QuietWindow = { startMinute: 13 * 60, endMinute: 14 * 60 } // same day
  const local = (iso: string) => new Date(`${iso}+07:00`)

  test('start is inclusive, end exclusive (wrapping window)', () => {
    expect(inQuietHours(local('2027-03-01T21:59:59'), night)).toBe(false)
    expect(inQuietHours(local('2027-03-01T22:00:00'), night)).toBe(true)
    expect(inQuietHours(local('2027-03-02T00:00:00'), night)).toBe(true)
    expect(inQuietHours(local('2027-03-02T06:59:59.999'), night)).toBe(true)
    expect(inQuietHours(local('2027-03-02T07:00:00'), night)).toBe(false)
  })

  test('start is inclusive, end exclusive (same-day window)', () => {
    expect(inQuietHours(local('2027-03-01T12:59:00'), nap)).toBe(false)
    expect(inQuietHours(local('2027-03-01T13:00:00'), nap)).toBe(true)
    expect(inQuietHours(local('2027-03-01T13:59:59'), nap)).toBe(true)
    expect(inQuietHours(local('2027-03-01T14:00:00'), nap)).toBe(false)
  })

  test('a message at night is released at the end of the window, local time', () => {
    expect(releaseAfterQuietHours(local('2027-03-01T23:30:15'), night)).toEqual(
      local('2027-03-02T07:00:00'),
    )
    expect(releaseAfterQuietHours(local('2027-03-02T03:00:00'), night)).toEqual(
      local('2027-03-02T07:00:00'),
    )
    expect(releaseAfterQuietHours(local('2027-03-01T22:00:00'), night)).toEqual(
      local('2027-03-02T07:00:00'),
    )
    expect(releaseAfterQuietHours(local('2027-03-01T13:20:00'), nap)).toEqual(
      local('2027-03-01T14:00:00'),
    )
  })

  test('outside quiet hours, or with none, the instant is unchanged', () => {
    const d = local('2027-03-01T10:00:00.123')
    expect(releaseAfterQuietHours(d, night)).toBe(d)
    expect(releaseAfterQuietHours(d, null)).toBe(d)
  })

  const windows = fc
    .record({
      startMinute: fc.integer({ min: 0, max: 1439 }),
      endMinute: fc.integer({ min: 0, max: 1439 }),
    })
    .filter((w) => w.startMinute !== w.endMinute)
  const instants = fc.date({
    min: new Date('2020-01-01T00:00:00Z'),
    max: new Date('2035-01-01T00:00:00Z'),
    noInvalidDate: true,
  })

  test('property: the release is never earlier, never in quiet hours, and less than 24 h away', () => {
    fc.assert(
      fc.property(windows, instants, (w, at) => {
        const r = releaseAfterQuietHours(at, w)
        expect(r.getTime()).toBeGreaterThanOrEqual(at.getTime())
        expect(r.getTime() - at.getTime()).toBeLessThan(24 * 3600_000)
        expect(inQuietHours(r, w)).toBe(false)
        if (r.getTime() !== at.getTime()) expect(localMinuteOfDay(r)).toBe(w.endMinute)
      }),
    )
  })

  test('property: releasing twice is the same as releasing once (idempotent)', () => {
    fc.assert(
      fc.property(windows, instants, (w, at) => {
        const once = releaseAfterQuietHours(at, w)
        expect(releaseAfterQuietHours(once, w)).toEqual(once)
      }),
    )
  })

  test('property: monotonic: a later message is never released earlier', () => {
    fc.assert(
      fc.property(windows, instants, fc.integer({ min: 0, max: 48 * 3600_000 }), (w, at, delta) => {
        const later = new Date(at.getTime() + delta)
        expect(releaseAfterQuietHours(later, w).getTime()).toBeGreaterThanOrEqual(
          releaseAfterQuietHours(at, w).getTime(),
        )
      }),
    )
  })
})
