import { sql } from 'drizzle-orm'
import {
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { SmsProviderId, SmsPurpose, SmsReportStatus, SmsStatus } from '@scm/contract'
import { notificationDeliveries } from './notification-schema'
import { phoneVerifications } from './phone-verification-schema'
import { users } from './schema'
import { venueClaims } from './venue-verification-schema'

/*
 * SMS (ADR 0030): every SMS handed to the provider, the provider's delivery reports, and the
 * per-day counters behind the cost guards. Not club-owned. Access by role:
 *   scm_notifier       critical notifications (sms_messages, sms_daily_usage)
 *   scm_venue_writer   owner-claim codes (sms_messages, sms_daily_usage)
 *   scm_phone_verifier phone verification codes (sms_messages, sms_daily_usage; ADR 0041)
 *   scm_sms_reporter   the delivery report webhook (reports; status columns of sms_messages)
 * Enum-like columns are text + CHECK built from the contract's Zod enums (parity test).
 */

const ts = (name: string) => timestamp(name, { withTimezone: true })
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ')

/** One SMS accepted by the provider (state; reports are the history). */
export const smsMessages = pgTable(
  'sms_messages',
  {
    /** UUIDv7, also the request id sent to the provider. */
    id: uuid('id').primaryKey(),
    purpose: text('purpose').notNull(),
    /** The template's message key (never the rendered text: it may hold a claim code). */
    messageKey: text('message_key').notNull(),
    provider: text('provider').notNull(),
    providerMessageId: text('provider_message_id'),
    /** "+84*******678": enough for support, not a contact list. */
    destinationMasked: text('destination_masked').notNull(),
    recipientUserId: uuid('recipient_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    deliveryId: uuid('delivery_id').references(() => notificationDeliveries.id, {
      onDelete: 'set null',
    }),
    claimId: uuid('claim_id').references(() => venueClaims.id, { onDelete: 'set null' }),
    /** The phone verification a code was sent for (ADR 0041). */
    phoneVerificationId: uuid('phone_verification_id').references(() => phoneVerifications.id, {
      onDelete: 'set null',
    }),
    segments: smallint('segments').notNull(),
    /** Local (Asia/Ho_Chi_Minh) day the SMS counted against. */
    localDay: date('local_day').notNull(),
    status: text('status').notNull().default('accepted'),
    statusCode: text('status_code'),
    statusAt: ts('status_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    // Delivery reports find their message by the provider's id.
    unique('sms_messages_provider_message_key').on(t.provider, t.providerMessageId),
    // Daily cost report and retention.
    index('sms_messages_local_day_idx').on(t.localDay),
    check('sms_messages_purpose_ck', sql.raw(`purpose in (${list(SmsPurpose.options)})`)),
    check('sms_messages_provider_ck', sql.raw(`provider in (${list(SmsProviderId.options)})`)),
    check('sms_messages_status_ck', sql.raw(`status in (${list(SmsStatus.options)})`)),
    check('sms_messages_segments_ck', sql`${t.segments} between 1 and 10`),
    check(
      'sms_messages_subject_ck',
      sql`num_nonnulls(${t.deliveryId}, ${t.claimId}, ${t.phoneVerificationId}) <= 1`,
    ),
    check('sms_messages_status_at_ck', sql`(${t.status} = 'accepted') = (${t.statusAt} is null)`),
    check('sms_messages_status_code_ck', sql`char_length(${t.statusCode}) <= 40`),
  ],
)

/** Every delivery report received, append-only; the unique key makes a replay a no-op. */
export const smsDeliveryReports = pgTable(
  'sms_delivery_reports',
  {
    id: uuid('id').primaryKey(),
    provider: text('provider').notNull(),
    providerMessageId: text('provider_message_id').notNull(),
    status: text('status').notNull(),
    providerStatus: text('provider_status').notNull(),
    /** Null when no SMS of ours has this provider id (kept for operators). */
    smsMessageId: uuid('sms_message_id').references(() => smsMessages.id, {
      onDelete: 'set null',
    }),
    receivedAt: ts('received_at').notNull().defaultNow(),
  },
  (t) => [
    unique('sms_delivery_reports_key').on(t.provider, t.providerMessageId, t.providerStatus),
    check(
      'sms_delivery_reports_provider_ck',
      sql.raw(`provider in (${list(SmsProviderId.options)})`),
    ),
    check(
      'sms_delivery_reports_status_ck',
      sql.raw(`status in (${list(SmsReportStatus.options)})`),
    ),
    check(
      'sms_delivery_reports_provider_status_ck',
      sql`char_length(${t.providerStatus}) between 1 and 40`,
    ),
  ],
)

/** SMS counted per local day: one row for everyone (`global`) and one per recipient user. */
export const smsDailyUsage = pgTable(
  'sms_daily_usage',
  {
    localDay: date('local_day').notNull(),
    /** `global`, or a user id. */
    scope: text('scope').notNull(),
    used: integer('used').notNull().default(0),
  },
  (t) => [
    primaryKey({ name: 'sms_daily_usage_pk', columns: [t.localDay, t.scope] }),
    check(
      'sms_daily_usage_scope_ck',
      sql`${t.scope} = 'global' or ${t.scope} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`,
    ),
    check('sms_daily_usage_used_ck', sql`${t.used} >= 0`),
  ],
)
