/*
 * JSON documents of the config store (ADR 0044). Pure and deterministic: no clock, no I/O, and
 * no dependence on key order (merges, diffs and canonical forms sort keys).
 *
 * Merge rule: plain objects merge key by key; arrays and scalars replace. An override is the
 * set of leaves of a document that differ from the defaults, so
 *   deepMerge(defaults, diffOverrides(defaults, d)) equals d
 * for every document d with the defaults' object keys (property-tested).
 */

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }
export type JsonObject = { [key: string]: JsonValue }

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v) as unknown
  return proto === Object.prototype || proto === null
}

/** Keys that would reach Object.prototype through a merge. Never accepted in a document. */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * Why a value is not a plain JSON document: a path and a reason, or null when it is one.
 * Non-finite numbers, undefined, functions, class instances and prototype keys are refused.
 */
export function jsonProblem(v: unknown, path = ''): { path: string; reason: string } | null {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return null
  if (typeof v === 'number') return Number.isFinite(v) ? null : { path, reason: 'not_finite' }
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      const p = jsonProblem(v[i], join(path, String(i)))
      if (p) return p
    }
    return null
  }
  if (isPlainObject(v)) {
    for (const k of Object.keys(v)) {
      if (FORBIDDEN_KEYS.has(k)) return { path: join(path, k), reason: 'forbidden_key' }
      const p = jsonProblem(v[k], join(path, k))
      if (p) return p
    }
    return null
  }
  return { path, reason: 'not_json' }
}

export const isJsonValue = (v: unknown): v is JsonValue => jsonProblem(v) === null

const join = (path: string, key: string) => (path ? `${path}.${key}` : key)

/** Structural equality of JSON values (object key order ignored). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]))
  }
  if (isPlainObject(a)) {
    if (!isPlainObject(b)) return false
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]))
  }
  return false
}

/** A deep copy with object keys sorted: the canonical form (stable to print and to hash). */
export function canonical<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => canonical(x) as unknown) as T
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v).sort()) out[k] = canonical(v[k])
    return out as T
  }
  return v
}

export const canonicalConfigJson = (v: unknown) => JSON.stringify(canonical(v))

/**
 * Defaults with an override applied: objects merge key by key, everything else replaces.
 * Neither input is modified; the result shares nothing with them.
 */
export function deepMerge(base: unknown, override: unknown): unknown {
  if (override === undefined) return canonical(structuredClone(base))
  if (isPlainObject(base) && isPlainObject(override)) {
    const out: Record<string, unknown> = {}
    for (const k of [...new Set([...Object.keys(base), ...Object.keys(override)])].sort()) {
      if (FORBIDDEN_KEYS.has(k)) continue
      out[k] = Object.hasOwn(override, k)
        ? deepMerge(base[k], override[k])
        : canonical(structuredClone(base[k]))
    }
    return out
  }
  return canonical(structuredClone(override))
}

/**
 * The smallest override that turns `base` into `doc`: object keys whose values differ (recursing
 * into objects present on both sides), whole values otherwise. An object equal to the base
 * yields `{}`. Keys of the base missing from `doc` are not expressible and are ignored.
 */
export function diffOverrides(base: unknown, doc: unknown): JsonObject {
  const d = diffValue(base, doc)
  return (d === undefined ? {} : d) as JsonObject
}

function diffValue(base: unknown, doc: unknown): unknown {
  if (isPlainObject(base) && isPlainObject(doc)) {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(doc).sort()) {
      if (FORBIDDEN_KEYS.has(k)) continue
      if (!Object.hasOwn(base, k)) {
        out[k] = canonical(structuredClone(doc[k]))
        continue
      }
      const d = diffValue(base[k], doc[k])
      if (d !== undefined) out[k] = d
    }
    return Object.keys(out).length === 0 ? undefined : out
  }
  return deepEqual(base, doc) ? undefined : canonical(structuredClone(doc))
}

export type Leaf = { path: string; value: JsonValue }

/** Every leaf (scalar, array or empty object) of a document with its dotted path, sorted. */
export function leaves(v: unknown, path = ''): Leaf[] {
  if (isPlainObject(v)) {
    const keys = Object.keys(v).sort()
    if (keys.length === 0 && path) return [{ path, value: {} }]
    return keys.flatMap((k) => leaves(v[k], join(path, k)))
  }
  return [{ path, value: v as JsonValue }]
}

export type ConfigChange = {
  path: string
  /** Undefined: the leaf did not exist on that side. */
  before?: JsonValue
  after?: JsonValue
}

/** Leaf-level changes from one effective value to another, sorted by path. */
export function diffLeaves(before: unknown, after: unknown): ConfigChange[] {
  const a = new Map(leaves(before).map((l) => [l.path, l.value]))
  const b = new Map(leaves(after).map((l) => [l.path, l.value]))
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort()
  const out: ConfigChange[] = []
  for (const p of paths) {
    const x = a.get(p)
    const y = b.get(p)
    if (a.has(p) && b.has(p) && deepEqual(x, y)) continue
    out.push({ path: p, ...(a.has(p) ? { before: x } : {}), ...(b.has(p) ? { after: y } : {}) })
  }
  return out
}
