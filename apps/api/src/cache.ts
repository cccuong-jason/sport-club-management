import { createHash } from 'node:crypto'
import type { Context } from 'hono'
import type { z } from 'zod'

const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T

/** A weak ETag of a response body. */
export const weakEtag = (body: string) =>
  `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`

/** Does If-None-Match name this ETag (or `*`)? */
export function notModified(c: Context, etag: string): boolean {
  const match = c.req.header('if-none-match')
  if (!match) return false
  return match
    .split(',')
    .map((s) => s.trim())
    .some((m) => m === etag || m === '*')
}

/**
 * Sends a body through its schema with a weak ETag; answers 304 when the client already
 * has it (If-None-Match), which keeps repeated reads cheap on mobile data and for caches.
 */
export function sendCached<S extends z.ZodType>(
  c: Context,
  schema: S,
  value: unknown,
  cache: string,
  status: 200 | 301 = 200,
) {
  const body = JSON.stringify(schema.parse(json<z.input<S>>(value)))
  const etag = weakEtag(body)
  c.header('cache-control', cache)
  c.header('etag', etag)
  c.header('vary', cache.startsWith('private') ? 'authorization' : 'accept-encoding')
  if (status === 200 && notModified(c, etag)) return c.body(null, 304)
  return c.body(body, status, { 'content-type': 'application/json' })
}
