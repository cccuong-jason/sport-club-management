/** Opaque keyset cursor for "newest first" lists: (createdAt, id). */
export type Cursor = { createdAt: Date; id: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function encodeCursor(c: Cursor): string {
  return Buffer.from(`${c.createdAt.toISOString()}|${c.id}`, 'utf8').toString('base64url')
}

/** null for anything that is not a cursor this code made. */
export function decodeCursor(s: string): Cursor | null {
  // base64url decoding never throws; garbage decodes to garbage and fails the checks below.
  const raw = Buffer.from(s, 'base64url').toString('utf8')
  const [iso, id, extra] = raw.split('|')
  if (extra !== undefined || !iso || !id || !UUID.test(id)) return null
  const createdAt = new Date(iso)
  if (Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== iso) return null
  return { createdAt, id }
}
