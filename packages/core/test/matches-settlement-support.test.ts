import { MatchProblemCode } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  addReliability,
  MatchError,
  otherSide,
  DAY_MS,
  EMPTY_RELIABILITY,
  generateReferenceCode,
  isValidReferenceCode,
  OBLIGATION_REFERENCE_PREFIX,
  reliabilityRates,
  removeReliability,
  REPUTATION,
  uuidv7,
  uuidv7Time,
  type ReliabilityKind,
} from '../src/matches/domain'

const T = new Date('2027-02-01T00:00:00Z')
const day = (n: number) => new Date(T.getTime() + n * DAY_MS)

describe('uuidv7', () => {
  const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

  test('format, version and variant bits, embedded time', () => {
    const id = uuidv7(T.getTime())
    expect(id).toMatch(V7)
    expect(uuidv7Time(id)).toBe(T.getTime())
    expect(uuidv7()).toMatch(V7)
  })

  test('boundaries: 0 and 2^48 - 1 work; outside is refused', () => {
    expect(uuidv7Time(uuidv7(0))).toBe(0)
    expect(uuidv7Time(uuidv7(2 ** 48 - 1))).toBe(2 ** 48 - 1)
    for (const bad of [-1, 2 ** 48, 1.5, Number.NaN]) expect(() => uuidv7(bad)).toThrow(RangeError)
  })

  test('deterministic with a fixed random source; all-ones random keeps the bits', () => {
    const ones = (b: Uint8Array) => b.fill(0xff)
    expect(uuidv7(0, ones)).toBe('00000000-0000-7fff-bfff-ffffffffffff')
    const zeros = (b: Uint8Array) => b.fill(0)
    expect(uuidv7(1, zeros)).toBe('00000000-0001-7000-8000-000000000000')
  })

  test('property: ids sort by time (string order = time order across milliseconds)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 47 }),
        fc.integer({ min: 1, max: 10 ** 9 }),
        (a, d) => {
          expect(uuidv7(a) < uuidv7(a + d)).toBe(true)
        },
      ),
    )
  })
})

describe('obligation reference codes', () => {
  test('RF prefix, same check symbol as deposits', () => {
    const code = generateReferenceCode(undefined, OBLIGATION_REFERENCE_PREFIX)
    expect(code).toMatch(/^RF[0-9A-HJKMNP-TV-Z]{9}$/)
    expect(isValidReferenceCode(code)).toBe(false) // deposit codes (DP) only
    expect(generateReferenceCode((n) => new Uint8Array(n))).toBe('DP000000000')
  })
})

describe('reliability: taking an observation back out', () => {
  test('removing what was added restores the rates (exact up to float noise)', () => {
    let s = EMPTY_RELIABILITY
    s = addReliability(s, 'showed', day(0))
    s = addReliability(s, 'showed', day(10))
    const before = s
    s = addReliability(s, 'late_cancel', day(20))
    s = addReliability(s, 'showed', day(40))
    const removed = removeReliability(s, 'late_cancel', day(20))
    const expected = addReliability(before, 'showed', day(40))
    expect(removed.lateCancels).toBe(0)
    expect(removed.matches).toBe(3)
    expect(removed.weightTotal).toBeCloseTo(expected.weightTotal, 12)
    expect(reliabilityRates(removed).lateCancelRate).toBe(0)
  })

  test('nothing to remove: unchanged', () => {
    expect(removeReliability(EMPTY_RELIABILITY, 'no_show', T)).toBe(EMPTY_RELIABILITY)
    const s = addReliability(EMPTY_RELIABILITY, 'showed', T)
    expect(removeReliability(s, 'no_show', T)).toBe(s)
    expect(removeReliability(s, 'late_cancel', T)).toBe(s)
  })

  test('a future time is treated as the anchor (never a weight above 1)', () => {
    const s = addReliability(EMPTY_RELIABILITY, 'no_show', T)
    const r = removeReliability(s, 'no_show', day(5))
    expect(r).toMatchObject({ noShows: 0, matches: 0, weightTotal: 0, weightNoShow: 0 })
  })

  test('property: add then remove the same observation leaves the counts and rates as before', () => {
    const arbObs = fc.record({
      kind: fc.constantFrom<ReliabilityKind>('showed', 'no_show', 'late_cancel'),
      d: fc.integer({ min: 0, max: 3 * REPUTATION.reliabilityHalfLifeDays }),
    })
    fc.assert(
      fc.property(
        fc.array(arbObs, { maxLength: 15 }),
        fc.constantFrom<'no_show' | 'late_cancel'>('no_show', 'late_cancel'),
        fc.integer({ min: 0, max: 400 }),
        (obs, kind, d) => {
          let s = EMPTY_RELIABILITY
          for (const o of [...obs].sort((a, b) => a.d - b.d))
            s = addReliability(s, o.kind, day(o.d))
          const withIt = addReliability(s, kind, day(d))
          const back = removeReliability(withIt, kind, day(d))
          expect(back.matches).toBe(s.matches)
          expect(back.noShows).toBe(s.noShows)
          expect(back.lateCancels).toBe(s.lateCancels)
          for (const k of ['weightTotal', 'weightNoShow', 'weightLateCancel'] as const) {
            expect(back[k]).toBeGreaterThanOrEqual(0)
          }
          const r0 = reliabilityRates(s)
          const r1 = reliabilityRates(back)
          if (r0.noShowRate === null || s.weightTotal < 1e-6) return
          expect(r1.noShowRate!).toBeCloseTo(r0.noShowRate, 6)
          expect(r1.lateCancelRate!).toBeCloseTo(r0.lateCancelRate!, 6)
        },
      ),
      { numRuns: 500 },
    )
  })
})

describe('match errors', () => {
  test.each(MatchProblemCode.options)('%s maps to a generic class and keeps its code', (code) => {
    const e = new MatchError(code)
    expect(e).toMatchObject({ name: 'MatchError', problemCode: code, message: code })
    expect(['not_found', 'forbidden', 'conflict', 'validation_failed']).toContain(e.code)
    expect(new MatchError(code, 'detail').message).toBe('detail')
  })

  test('the other side of a match', () => {
    expect(otherSide('host')).toBe('guest')
    expect(otherSide('guest')).toBe('host')
  })
})
