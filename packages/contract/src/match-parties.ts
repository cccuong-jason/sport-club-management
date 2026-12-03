import { z } from 'zod'

/*
 * Small shapes shared by the matches and settlement contracts (kept apart so
 * neither module imports the other at load time).
 */

export const MatchSide = z.enum(['host', 'guest'])
export type MatchSide = z.infer<typeof MatchSide>

/**
 * A receiving bank account. bankBin is the 6-digit NAPAS acquirer id; the
 * account name is ASCII uppercase as banks print it (no accents).
 */
export const BankAccount = z.object({
  bankBin: z.string().regex(/^\d{6}$/, 'Expected a 6-digit bank BIN'),
  accountNumber: z.string().regex(/^[0-9A-Za-z]{4,19}$/, 'Expected 4-19 letters or digits'),
  accountName: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .regex(/^[A-Z0-9 .-]+$/, 'Uppercase ASCII letters, digits, spaces'),
})
export type BankAccount = z.infer<typeof BankAccount>
