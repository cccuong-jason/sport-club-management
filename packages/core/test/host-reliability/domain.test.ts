import { HostReliability } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { hostReliability, hostedCount, onTimeRate } from '../../src/host-reliability/domain'

const rec = (kept: number, cancelled = 0, noShows = 0, lateCancelled = 0) => ({
  kept,
  cancelled,
  noShows,
  lateCancelled,
})

describe('hostReliability', () => {
  test('fewer than 3 hosted is new, whatever happened to them', () => {
    expect(hostReliability(rec(0))).toEqual({ kind: 'new' })
    expect(hostReliability(rec(2))).toEqual({ kind: 'new' })
    expect(hostReliability(rec(0, 2))).toEqual({ kind: 'new' })
  })

  test('never_cancelled needs every one kept: a no-show ends it too', () => {
    expect(hostReliability(rec(3))).toEqual({ kind: 'never_cancelled', hosted: 3 })
    expect(hostReliability(rec(3, 0, 1))).toEqual({ kind: 'rate', percent: 75, hosted: 4 })
  })

  test('the rate rounds down, so it never claims 100', () => {
    expect(hostReliability(rec(2, 1))).toEqual({ kind: 'rate', percent: 66, hosted: 3 })
    expect(hostReliability(rec(299, 1))).toEqual({ kind: 'rate', percent: 99, hosted: 300 })
    expect(hostReliability(rec(0, 3))).toEqual({ kind: 'rate', percent: 0, hosted: 3 })
  })

  test('on-time rate is null before the first one', () => {
    expect(onTimeRate(rec(0))).toBeNull()
    expect(onTimeRate(rec(3, 1))).toBe(0.75)
  })

  test('always a valid contract value', () => {
    const n = fc.nat({ max: 5000 })
    fc.assert(
      fc.property(n, n, n, (k, c, s) => {
        const r = rec(k, c, s)
        const v = HostReliability.parse(hostReliability(r))
        expect(v.kind === 'new' || v.hosted === hostedCount(r)).toBe(true)
        expect(v.kind === 'never_cancelled').toBe(k >= 3 && c + s === 0)
      }),
    )
  })
})
