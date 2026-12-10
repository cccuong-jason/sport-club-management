import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  canonical,
  canonicalConfigJson,
  deepEqual,
  deepMerge,
  diffLeaves,
  diffOverrides,
  isJsonValue,
  isPlainObject,
  jsonProblem,
  leaves,
} from '../../src/config-store/domain/json'

/* JSON documents of the config store (ADR 0044): merge, minimal overrides, diffs. */

const key = fc.constantFrom('a', 'b', 'c', 'd', 'weights', 'steps', 'x_y')
const scalar = fc.oneof(
  fc.integer(),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.boolean(),
  fc.constant(null),
  fc.string({ maxLength: 5 }),
)
const { json } = fc.letrec((tie) => ({
  json: fc.oneof({ depthSize: 'small', withCrossShrink: true }, scalar, tie('arr'), tie('obj')),
  arr: fc.array(tie('json'), { maxLength: 3 }),
  obj: fc.dictionary(key, tie('json'), { maxKeys: 4 }),
}))
const obj = fc.dictionary(key, json, { maxKeys: 5 })

/** A document with the defaults' object keys (what a full config document is). */
function sameShape(base: unknown): fc.Arbitrary<unknown> {
  if (isPlainObject(base)) {
    const entries = Object.entries(base).map(([k, v]) => sameShape(v).map((x) => [k, x] as const))
    return fc.tuple(fc.tuple(...entries), obj).map(([kv, extra]) => ({
      ...Object.fromEntries(Object.entries(extra).filter(([k]) => !(k in base))),
      ...Object.fromEntries(kv),
    }))
  }
  return fc.oneof(fc.constant(base), json)
}

describe('jsonProblem', () => {
  test.each([
    [{ a: 1, b: [true, null, 'x'] }, null],
    [{ a: Number.NaN }, { path: 'a', reason: 'not_finite' }],
    [[1, Infinity], { path: '1', reason: 'not_finite' }],
    [{ a: { b: undefined } }, { path: 'a.b', reason: 'not_json' }],
    [{ a: new Date(0) }, { path: 'a', reason: 'not_json' }],
    [{ a: () => 1 }, { path: 'a', reason: 'not_json' }],
    [JSON.parse('{"__proto__": {"x": 1}}'), { path: '__proto__', reason: 'forbidden_key' }],
    [{ nested: { constructor: 1 } }, { path: 'nested.constructor', reason: 'forbidden_key' }],
  ])('%j -> %j', (v, expected) => {
    expect(jsonProblem(v)).toEqual(expected)
    expect(isJsonValue(v)).toBe(expected === null)
  })

  test('null-prototype objects are plain', () => {
    const o = Object.create(null) as Record<string, unknown>
    o.a = 1
    expect(isPlainObject(o)).toBe(true)
    expect(isPlainObject([])).toBe(false)
    expect(isPlainObject(null)).toBe(false)
  })
})

describe('deepEqual and canonical', () => {
  test('key order is ignored; arrays are ordered', () => {
    expect(deepEqual({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true)
    expect(deepEqual([1, 2], [2, 1])).toBe(false)
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false)
    expect(deepEqual({ a: 1 }, [1])).toBe(false)
    expect(deepEqual(1, '1')).toBe(false)
    expect(canonicalConfigJson({ b: 1, a: { d: 2, c: [{ f: 1, e: 2 }] } })).toBe(
      '{"a":{"c":[{"e":2,"f":1}],"d":2},"b":1}',
    )
  })

  test('canonical is idempotent and preserves equality', () => {
    fc.assert(
      fc.property(json, (v) => {
        const c = canonical(v)
        expect(deepEqual(c, v)).toBe(true)
        expect(canonicalConfigJson(canonical(c))).toBe(canonicalConfigJson(c))
      }),
    )
  })
})

describe('deepMerge', () => {
  test('objects merge, everything else replaces; inputs untouched', () => {
    const base = { a: 1, b: { c: 2, d: [1, 2] }, e: 'x' }
    const over = { b: { d: [3] }, f: true }
    const before = structuredClone(base)
    expect(deepMerge(base, over)).toEqual({ a: 1, b: { c: 2, d: [3] }, e: 'x', f: true })
    expect(base).toEqual(before)
    expect(deepMerge(base, undefined)).toEqual(base)
    expect(deepMerge({ a: { b: 1 } }, { a: null })).toEqual({ a: null })
    expect(deepMerge(1, { a: 1 })).toEqual({ a: 1 })
  })

  test('prototype keys never get through', () => {
    const evil = JSON.parse('{"__proto__": {"polluted": true}}') as unknown
    const merged = deepMerge({}, evil) as Record<string, unknown>
    expect(Object.keys(merged)).toEqual([])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(diffOverrides({}, evil)).toEqual({})
  })

  test('the result shares nothing with its inputs', () => {
    const base = { a: { b: [1] } }
    const merged = deepMerge(base, {}) as { a: { b: number[] } }
    merged.a.b.push(2)
    expect(base.a.b).toEqual([1])
  })

  test('deterministic: the same inputs give the same canonical result whatever the key order', () => {
    fc.assert(
      fc.property(obj, obj, (base, over) => {
        const reversed = Object.fromEntries(Object.entries(over).reverse())
        expect(canonicalConfigJson(deepMerge(base, over))).toBe(
          canonicalConfigJson(deepMerge(base, reversed)),
        )
      }),
    )
  })

  test('merging an empty override is the identity', () => {
    fc.assert(fc.property(obj, (base) => deepEqual(deepMerge(base, {}), base)))
  })
})

describe('diffOverrides', () => {
  test('the minimal override', () => {
    const base = { a: 1, b: { c: 2, d: 3 }, e: [1] }
    expect(diffOverrides(base, base)).toEqual({})
    expect(diffOverrides(base, { a: 1, b: { c: 2, d: 4 }, e: [1] })).toEqual({ b: { d: 4 } })
    expect(diffOverrides(base, { a: 1, b: { c: 2, d: 3 }, e: [1, 2], z: 0 })).toEqual({
      e: [1, 2],
      z: 0,
    })
    // Keys missing from the document are not expressible: ignored.
    expect(diffOverrides(base, { a: 2 })).toEqual({ a: 2 })
    expect(diffOverrides(1, 2)).toEqual(2)
  })

  test('roundtrip: merge(base, diff(base, d)) equals d for documents of the same shape', () => {
    fc.assert(
      fc.property(
        obj.chain((base) => fc.tuple(fc.constant(base), sameShape(base))),
        ([base, doc]) => {
          expect(deepEqual(deepMerge(base, diffOverrides(base, doc)), doc)).toBe(true)
        },
      ),
      { numRuns: 300 },
    )
  })

  test('minimality: diffing a merge of a minimal override gives that override back', () => {
    fc.assert(
      fc.property(
        obj.chain((base) => fc.tuple(fc.constant(base), sameShape(base))),
        ([base, doc]) => {
          const o = diffOverrides(base, doc)
          expect(diffOverrides(base, deepMerge(base, o))).toEqual(o)
        },
      ),
      { numRuns: 300 },
    )
  })
})

describe('leaves and diffLeaves', () => {
  test('leaves are sorted dotted paths; empty objects are leaves', () => {
    expect(leaves({ b: { d: 1, c: {} }, a: [1] })).toEqual([
      { path: 'a', value: [1] },
      { path: 'b.c', value: {} },
      { path: 'b.d', value: 1 },
    ])
    expect(leaves(3)).toEqual([{ path: '', value: 3 }])
  })

  test('changes name the path with before and after; added and removed leaves', () => {
    expect(diffLeaves({ a: 1, b: { c: 2 } }, { a: 1, b: { c: 3 }, d: true })).toEqual([
      { path: 'b.c', before: 2, after: 3 },
      { path: 'd', after: true },
    ])
    expect(diffLeaves({ a: 1 }, {})).toEqual([{ path: 'a', before: 1 }])
  })

  test('no change between equal values; symmetric paths', () => {
    fc.assert(
      fc.property(obj, obj, (a, b) => {
        expect(diffLeaves(a, structuredClone(a))).toEqual([])
        expect(diffLeaves(a, b).map((c) => c.path)).toEqual(diffLeaves(b, a).map((c) => c.path))
      }),
    )
  })
})
