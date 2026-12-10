/*
 * Keyset cursors of the ops portal lists (ADR 0044): an opaque base64url of the last row's sort
 * key. A cursor that does not decode is treated as the end of the list (never an error page).
 */

export type CursorKey = (string | number)[]

export function encodeCursor(key: CursorKey): string {
  return Buffer.from(JSON.stringify(key), 'utf8').toString('base64url')
}

export function decodeCursor(cursor: string | undefined | null, arity: number): CursorKey | null {
  if (!cursor) return null
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (!Array.isArray(v) || v.length !== arity) return null
    if (!v.every((x) => typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x))))
      return null
    return v as CursorKey
  } catch {
    return null
  }
}

export const clampLimit = (limit: number | undefined, fallback = 50, max = 100) =>
  Math.max(1, Math.min(max, Math.floor(limit ?? fallback)))
