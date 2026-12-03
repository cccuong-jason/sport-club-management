import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { decodeCursor, DiscoveryError, encodeCursor, fingerprint } from '../../src/discovery/domain'

const ID = '0190f3a2-7c1e-7d4b-9a51-0123456789ab'

function code(fn: () => unknown) {
  try {
    fn()
    return 'ok'
  } catch (e) {
    return e instanceof DiscoveryError ? e.problemCode : 'other'
  }
}

const b64 = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

describe('fingerprint', () => {
  test('ignores key order and undefined values, sees every other difference', () => {
    expect(fingerprint({ a: 1, b: [1, 'x'], c: undefined })).toBe(
      fingerprint({ b: [1, 'x'], a: 1 }),
    )
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }))
    expect(fingerprint({ d: new Date(0) })).toBe(fingerprint({ d: new Date(0) }))
    expect(fingerprint({ d: new Date(0) })).not.toBe(fingerprint({ d: new Date(1) }))
    expect(fingerprint(null)).toBe(fingerprint(undefined))
    expect(fingerprint({})).toMatch(/^[0-9a-f]{8}$/)
  })
})

describe('cursor round trip', () => {
  test('property: decode(encode(c)) = c for numeric and string keys', () => {
    fc.assert(
      fc.property(
        fc.string(),
        fc.double({ noNaN: true, noDefaultInfinity: true }),
        fc.string(),
        fc.integer({ min: 0, max: 4e12 }),
        (f, raw, s, a) => {
          const n = raw === 0 ? 0 : raw // JSON has no negative zero
          expect(decodeCursor(encodeCursor({ f, a, k: [n, ID] }), f, 'number')).toEqual({
            v: 1,
            f,
            a,
            k: [n, ID],
          })
          expect(decodeCursor(encodeCursor({ f, a, k: [s, ID] }), f, 'string')).toEqual({
            v: 1,
            f,
            a,
            k: [s, ID],
          })
        },
      ),
    )
  })

  test('cursors are URL-safe', () => {
    expect(encodeCursor({ f: 'x'.repeat(50), a: 1, k: [1.5, ID] })).toMatch(/^[A-Za-z0-9_-]+$/)
  })
})

describe('invalid cursors', () => {
  const ok = { v: 1, f: 'fp', a: 1, k: [1, ID] }
  const enc = (o: unknown) => b64(JSON.stringify(o))

  test('each malformed shape is invalid_cursor', () => {
    for (const raw of [
      '!!!',
      b64('not json'),
      b64('ÿþ'),
      enc(null),
      enc(5),
      enc({ ...ok, v: 2 }),
      enc({ ...ok, f: 3 }),
      enc({ ...ok, a: 'x' }),
      enc({ ...ok, a: null }),
      enc({ ...ok, k: [1] }),
      enc({ ...ok, k: 'x' }),
      enc({ ...ok, k: [1, 'not-a-uuid'] }),
      enc({ ...ok, k: [1, 7] }),
      enc({ ...ok, k: ['1', ID] }),
      enc({ ...ok, k: [null, ID] }),
    ]) {
      expect(code(() => decodeCursor(raw, 'fp', 'number'))).toBe('invalid_cursor')
    }
    expect(code(() => decodeCursor(enc(ok), 'fp', 'string'))).toBe('invalid_cursor')
    expect(code(() => decodeCursor(enc(ok), 'fp', 'number'))).toBe('ok')
  })

  test('a cursor for another query is refused', () => {
    expect(
      code(() => decodeCursor(encodeCursor({ f: 'a', a: 1, k: [1, ID] }), 'b', 'number')),
    ).toBe('invalid_cursor')
  })
})
