import { z } from 'zod'

/** Opaque identifier (UUID in Postgres). */
export const Id = z.uuid()
export type Id = z.infer<typeof Id>

/**
 * Money is always an integer number of Vietnamese dong (VND has no minor unit).
 * Stored as bigint in Postgres; carried as a safe integer over the wire.
 */
export const MoneyVnd = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
export type MoneyVnd = z.infer<typeof MoneyVnd>

/** Positive amount, used for anything that moves money. */
export const PositiveMoneyVnd = MoneyVnd.refine((n) => n > 0, 'Amount must be greater than 0')

/** ISO date (YYYY-MM-DD). */
export const IsoDate = z.iso.date()

/** HH:mm, 24h clock. */
export const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm')

/**
 * RFC 9457 problem details. Every API error carries a stable machine `code`
 * that clients switch on; `title`/`detail` are for humans.
 */
export const Problem = z.object({
  type: z.string().default('about:blank'),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  detail: z.string().optional(),
  instance: z.string().optional(),
  errors: z
    .array(
      z.object({
        path: z.string(),
        message: z.string(),
        /** A machine code for the field error (config issues, ADR 0044), with its params. */
        code: z.string().optional(),
        params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
      }),
    )
    .optional()
    .describe('Field-level validation errors'),
})
export type Problem = z.infer<typeof Problem>

export const ErrorCode = z.enum([
  'bad_request',
  'validation_failed',
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'too_many_requests',
  'internal',
  'unavailable',
])
export type ErrorCode = z.infer<typeof ErrorCode>

/**
 * Short district or ward label of a place ("Phu Nhuan"), read from its address or from the
 * venue directory (ADR 0057); null wherever it is unknown.
 */
export const District = z.string().min(1).max(200)
