import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import type { ObservationInput, PriceValue } from '@scm/contract'
import {
  CHANGE_KINDS,
  diffTracked,
  mergeTracked,
  readTracked,
  trackedState,
  type TrackedState,
} from '../../src/crawl-coverage/domain/changes'

const meta = {
  source: 'directory_site' as const,
  sourceRef: 'https://x.vn/a',
  observedAt: '2026-12-08T00:00:00.000Z',
  fetchedAt: '2026-12-08T00:00:00.000Z',
  evidenceKey: null,
  extractor: 'rules-v2',
  extractorConfidence: 0.6,
}
const price = (amountVnd: number, over: Partial<PriceValue> = {}): PriceValue => ({
  pitchType: '7',
  dayType: 'weekday',
  from: '17:00',
  to: '22:00',
  amountVnd,
  unit: 'hour',
  ...over,
})
const o = (field: ObservationInput['field'], value: unknown, conf = 0.6) =>
  ({ ...meta, field, value, extractorConfidence: conf }) as ObservationInput

const EMPTY: TrackedState = { price: null, hours: null, phone: null, zalo: null, status: null }

describe('trackedState', () => {
  test('nothing tracked', () => {
    expect(trackedState([o('name', 'San A'), o('address', '1 Le Loi')])).toEqual(EMPTY)
  })
  test('sets are canonical: key order, duplicates and order do not matter', () => {
    const a = trackedState([
      o('price', price(300_000)),
      o('price', price(200_000, { dayType: 'weekend' })),
      o('phone', '+84900100002'),
      o('phone', '+84900100001'),
      o('phone', '+84900100001'),
      o('zalo', '+84900100003'),
    ])
    const b = trackedState([
      o('phone', '+84900100001'),
      o('price', {
        unit: 'hour',
        amountVnd: 200_000,
        to: '22:00',
        from: '17:00',
        dayType: 'weekend',
        pitchType: '7',
      }),
      o('zalo', '+84900100003'),
      o('price', price(300_000)),
      o('phone', '+84900100002'),
    ])
    expect(a).toEqual(b)
    expect(a.phone).toEqual(['"+84900100001"', '"+84900100002"'])
    expect(a.price).toHaveLength(2)
  })
  test('opening hours: days and ranges are normalized', () => {
    const a = trackedState([
      o('opening_hours', [
        { days: [3, 1, 2, 1], open: '06:00', close: '12:00' },
        { days: [0], open: '07:00', close: '22:00' },
      ]),
    ])
    const b = trackedState([
      o('opening_hours', [
        { days: [0], open: '07:00', close: '22:00' },
        { days: [1, 2, 3], open: '06:00', close: '12:00' },
      ]),
    ])
    expect(a.hours).toEqual(b.hours)
  })
  test('status: the strongest claim, then the most confident', () => {
    expect(trackedState([o('status', 'open'), o('status', 'closed', 0.3)]).status).toEqual({
      value: 'closed',
      confidence: 0.3,
    })
    expect(
      trackedState([o('status', 'temporarily_closed'), o('status', 'open', 0.9)]).status!.value,
    ).toBe('temporarily_closed')
    expect(trackedState([o('status', 'open', 0.3), o('status', 'open', 0.9)]).status).toEqual({
      value: 'open',
      confidence: 0.9,
    })
    expect(
      trackedState([o('status', 'open', 0.9), o('status', 'open', 0.3)]).status!.confidence,
    ).toBe(0.9)
    expect(
      trackedState([
        { ...o('status', 'open'), extractorConfidence: null },
        o('status', 'open', 0.5),
      ]).status!.confidence,
    ).toBeNull()
  })
})

describe('diffTracked', () => {
  const s = (over: Partial<TrackedState>): TrackedState => ({ ...EMPTY, ...over })

  test('first sight: only status hints', () => {
    expect(diffTracked(null, s({ price: ['1'], phone: ['"a"'] }))).toEqual([])
    expect(diffTracked(null, s({ status: { value: 'closed', confidence: 0.6 } }))).toEqual([
      { kind: 'closure_hint', before: null, after: 'closed' },
    ])
    expect(
      diffTracked(null, s({ status: { value: 'temporarily_closed', confidence: 0.3 } })),
    ).toEqual([{ kind: 'closure_hint', before: null, after: 'temporarily_closed' }])
    expect(diffTracked(null, s({ status: { value: 'open', confidence: 0.3 } }))).toEqual([
      { kind: 'opening_hint', before: null, after: 'open' },
    ])
    expect(diffTracked(null, s({ status: { value: 'open', confidence: 0.6 } }))).toEqual([])
    expect(diffTracked(null, s({ status: { value: 'open', confidence: null } }))).toEqual([])
  })

  test('each tracked field, in a fixed order, with parsed values', () => {
    const prev = s({ price: ['1'], hours: ['[2]'], phone: ['"a"'], zalo: ['"z"'] })
    const next = s({ price: ['3'], hours: ['[4]'], phone: ['"b"'], zalo: ['"y"'] })
    expect(diffTracked(prev, next)).toEqual([
      { kind: 'price_changed', before: [1], after: [3] },
      { kind: 'hours_changed', before: [[2]], after: [[4]] },
      { kind: 'phone_changed', before: ['a'], after: ['b'] },
      { kind: 'zalo_changed', before: ['z'], after: ['y'] },
    ])
  })

  test('a set that grows or shrinks is a change; silence is not', () => {
    expect(diffTracked(s({ price: ['1'] }), s({ price: ['1', '2'] }))).toHaveLength(1)
    expect(diffTracked(s({ price: ['1', '2'] }), s({ price: ['1'] }))).toHaveLength(1)
    expect(diffTracked(s({ price: ['1'] }), s({}))).toEqual([])
    expect(diffTracked(s({}), s({ price: ['1'] }))).toEqual([])
  })

  test('status transitions', () => {
    const st = (value: 'open' | 'closed' | 'temporarily_closed', confidence: number | null = 0.6) =>
      s({ status: { value, confidence } })
    expect(diffTracked(st('open'), st('closed'))).toEqual([
      { kind: 'closure_hint', before: 'open', after: 'closed' },
    ])
    expect(diffTracked(st('temporarily_closed'), st('closed'))).toEqual([
      { kind: 'closure_hint', before: 'temporarily_closed', after: 'closed' },
    ])
    expect(diffTracked(st('closed'), st('closed'))).toEqual([])
    expect(diffTracked(st('closed'), st('open'))).toEqual([
      { kind: 'opening_hint', before: 'closed', after: 'open' },
    ])
    expect(diffTracked(st('temporarily_closed'), st('open', 0.9))).toEqual([
      { kind: 'opening_hint', before: 'temporarily_closed', after: 'open' },
    ])
    expect(diffTracked(st('open'), st('open', 0.3))).toEqual([])
    // A reference that never stated a status now carries opening news: a hint.
    expect(diffTracked(s({}), st('open', 0.3))).toEqual([
      { kind: 'opening_hint', before: null, after: 'open' },
    ])
    expect(diffTracked(s({}), st('open', 0.6))).toEqual([])
    expect(diffTracked(st('closed'), s({}))).toEqual([])
  })
})

describe('mergeTracked and readTracked', () => {
  test('silence keeps the stored value', () => {
    const prev: TrackedState = {
      price: ['1'],
      hours: ['h'],
      phone: ['"a"'],
      zalo: ['"z"'],
      status: { value: 'open', confidence: 0.6 },
    }
    expect(mergeTracked(prev, EMPTY)).toEqual(prev)
    expect(mergeTracked(null, EMPTY)).toEqual(EMPTY)
    expect(mergeTracked(prev, { ...EMPTY, price: ['2'] }).price).toEqual(['2'])
  })
  test('malformed stored state reads as no baseline or as silence', () => {
    expect(readTracked(null)).toBeNull()
    expect(readTracked('x')).toBeNull()
    expect(readTracked({ price: [1], phone: 'a', status: { value: 'gone' } })).toEqual(EMPTY)
    expect(readTracked({ status: { value: 'closed' } })!.status).toEqual({
      value: 'closed',
      confidence: null,
    })
    expect(readTracked({ status: 'closed' })!.status).toBeNull()
  })
})

// ---- properties ------------------------------------------------------------------------

const priceArb = fc
  .record({
    pitchType: fc.constantFrom('5', '7', '11'),
    dayType: fc.constantFrom('weekday', 'weekend', 'any'),
    from: fc.constantFrom('06:00', '17:00'),
    to: fc.constantFrom('17:00', '22:00'),
    amountVnd: fc.integer({ min: 0, max: 2_000_000 }),
    unit: fc.constantFrom('hour', 'match'),
  })
  .map((p) => o('price', p))
const phoneArb = fc
  .integer({ min: 100_000_000, max: 999_999_999 })
  .map((n) => o('phone', `+84${n}`))
const statusArb = fc
  .tuple(fc.constantFrom('open', 'closed', 'temporarily_closed'), fc.constantFrom(0.3, 0.6, null))
  .map(([v, c]) => ({ ...o('status', v), extractorConfidence: c }) as ObservationInput)
const obsArb = fc.array(fc.oneof(priceArb, phoneArb, statusArb), { maxLength: 8 })

describe('properties', () => {
  test('no change against itself; order of observations does not matter', () => {
    fc.assert(
      fc.property(obsArb, (obs) => {
        const a = trackedState(obs)
        expect(trackedState([...obs].reverse())).toEqual(a)
        expect(diffTracked(a, a).filter((e) => !e.kind.endsWith('_hint'))).toEqual([])
        expect(diffTracked(mergeTracked(null, a), a)).toEqual([])
      }),
    )
  })
  test('events are known kinds, at most one per kind, and survive a JSON round trip', () => {
    fc.assert(
      fc.property(obsArb, obsArb, (x, y) => {
        const prev = readTracked(JSON.parse(JSON.stringify(trackedState(x))))
        const events = diffTracked(prev, trackedState(y))
        const kinds = events.map((e) => e.kind)
        expect(new Set(kinds).size).toBe(kinds.length)
        for (const k of kinds) expect(CHANGE_KINDS).toContain(k)
        expect(kinds.includes('closure_hint') && kinds.includes('opening_hint')).toBe(false)
      }),
    )
  })
  test('a merged state never forgets a field once stated', () => {
    fc.assert(
      fc.property(fc.array(obsArb, { maxLength: 5 }), (seq) => {
        let state: TrackedState | null = null
        for (const obs of seq) {
          const next = mergeTracked(state, trackedState(obs))
          if (state)
            for (const f of ['price', 'phone'] as const)
              if (state[f]) expect(next[f]).not.toBeNull()
          state = next
        }
      }),
    )
  })
})
