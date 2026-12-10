import { sql } from 'drizzle-orm'
import {
  check,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { PhoneNetwork } from '@scm/contract'
import { users } from './schema'

/*
 * Phone verification (ADR 0041). One row per verification attempt of a user: the number,
 * an HMAC of the current code (never the code), its expiry, the wrong guesses on that
 * code, and how many codes were sent. Rows are the user's own; the role
 * scm_phone_verifier reads and writes them under RLS (user_id = app_user_id()).
 *
 *   pending --right code--> verified
 *   pending --new number / new request after expiry--> superseded
 * Expiry and exhausted attempts are read from the columns, not stored as states, so the
 * clock never needs a writer.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true })
const list = (values: readonly string[]) => sql.raw(`(${values.map((v) => `'${v}'`).join(', ')})`)

export const PHONE_VERIFICATION_STATUSES = ['pending', 'verified', 'superseded'] as const
export type PhoneVerificationStatus = (typeof PHONE_VERIFICATION_STATUSES)[number]

export const phoneVerifications = pgTable(
  'phone_verifications',
  {
    /** UUIDv7 generated in code; also part of the code's HMAC input. */
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    phoneE164: text('phone_e164').notNull(),
    /** The network that issued the number (by prefix; ported numbers keep it). */
    network: text('network').notNull(),
    status: text('status', { enum: PHONE_VERIFICATION_STATUSES }).notNull().default('pending'),
    /** HMAC-SHA256 (hex) of the current code, keyed by PHONE_VERIFICATION_SECRET. */
    codeHash: text('code_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    /** Wrong guesses on the current code; a resend starts a new code at 0. */
    attempts: smallint('attempts').notNull().default(0),
    /** Codes sent for this row (the first one included). */
    sends: smallint('sends').notNull().default(1),
    lastSentAt: ts('last_sent_at').notNull(),
    verifiedAt: ts('verified_at'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    // At most one pending verification per user (the last wall behind the row lock).
    uniqueIndex('phone_verifications_pending_key')
      .on(t.userId)
      .where(sql`${t.status} = 'pending'`),
    // A user's codes in the last day (budget checks) and history.
    index('phone_verifications_user_idx').on(t.userId, t.createdAt),
    check('phone_verifications_phone_ck', sql`${t.phoneE164} ~ '^[+]84[35789][0-9]{8}$'`),
    check('phone_verifications_network_ck', sql`${t.network} in ${list(PhoneNetwork.options)}`),
    check(
      'phone_verifications_status_ck',
      sql`${t.status} in ${list(PHONE_VERIFICATION_STATUSES)}`,
    ),
    check(
      'phone_verifications_verified_ck',
      sql`(${t.status} = 'verified') = (${t.verifiedAt} is not null)`,
    ),
    check('phone_verifications_hash_ck', sql`${t.codeHash} ~ '^[0-9a-f]{64}$'`),
    check('phone_verifications_attempts_ck', sql`${t.attempts} between 0 and 20`),
    check('phone_verifications_sends_ck', sql`${t.sends} between 1 and 20`),
    check(
      'phone_verifications_times_ck',
      sql`${t.expiresAt} > ${t.lastSentAt} and ${t.lastSentAt} >= ${t.createdAt}`,
    ),
  ],
)
