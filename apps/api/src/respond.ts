import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { z } from 'zod'

/**
 * Every response body goes through its contract schema. A handler that
 * produces a body the contract does not allow fails loudly instead of
 * leaking extra fields to clients.
 */
export function reply<S extends z.ZodType>(
  c: Context,
  schema: S,
  body: z.input<S>,
  status: ContentfulStatusCode = 200,
) {
  return c.json(schema.parse(body) as object, status)
}
