import { DiscoveryError } from './errors'

/*
 * Opaque keyset cursors. A cursor carries the sort key of the last item, the clock the
 * first page used (so freshness and "open now" do not drift between pages) and a
 * fingerprint of the query, so a cursor cannot be replayed against different filters.
 * Isomorphic (no Buffer): base64url over UTF-8 JSON.
 */

export type CursorKey = [number | string, string]

export type Cursor = { v: 1; f: string; a: number; k: CursorKey }

/** FNV-1a 32-bit of a string, hex. Enough to tell queries apart; not a security boundary. */
export function fingerprint(value: unknown): string {
  const s = stableJson(value)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

function stableJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): string {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('not base64url')
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(bin, (ch) => ch.charCodeAt(0)),
  )
}

export function encodeCursor(c: Omit<Cursor, 'v'>): string {
  return toBase64Url(JSON.stringify({ v: 1, ...c }))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Decodes and checks a cursor for this query. `keyKind` says what the first key must be.
 * Anything else (garbage, another query, a key of the wrong kind) is `invalid_cursor`.
 */
export function decodeCursor(
  raw: string,
  expectedFingerprint: string,
  keyKind: 'number' | 'string',
): Cursor {
  const bad = (why: string) => new DiscoveryError('invalid_cursor', why)
  let c: unknown
  try {
    c = JSON.parse(fromBase64Url(raw))
  } catch {
    throw bad('Malformed cursor')
  }
  if (!c || typeof c !== 'object') throw bad('Malformed cursor')
  const o = c as Record<string, unknown>
  if (o.v !== 1 || typeof o.f !== 'string' || typeof o.a !== 'number' || !Number.isFinite(o.a)) {
    throw bad('Malformed cursor')
  }
  if (o.f !== expectedFingerprint) throw bad('Cursor was issued for a different query')
  const k = o.k
  if (!Array.isArray(k) || k.length !== 2 || typeof k[1] !== 'string' || !UUID.test(k[1])) {
    throw bad('Malformed cursor key')
  }
  if (
    keyKind === 'number'
      ? typeof k[0] !== 'number' || !Number.isFinite(k[0])
      : typeof k[0] !== 'string'
  ) {
    throw bad('Malformed cursor key')
  }
  return { v: 1, f: o.f, a: o.a, k: [k[0] as number | string, k[1]] }
}
