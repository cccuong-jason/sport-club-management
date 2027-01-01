import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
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
import { jsonb } from './json'
import {
  DeliveryErrorCode,
  DeliveryStatus,
  DeviceLocale,
  DevicePlatform,
  ExternalChannelKind,
  NotificationCategory,
  SMS_CATEGORIES,
  StoredDeliveryChannel,
} from '@scm/contract'
import { clubs, notifications, users } from './schema'
import { venues } from './venue-schema'
import { domainEvents } from './outbox-schema'

/*
 * Notification delivery (ADR 0029). Values that look like enums are text with
 * CHECK constraints generated from the contract's Zod enums (parity test).
 *
 * - User-owned (RLS user_id = app_user_id()): notification_preferences,
 *   notification_settings, push_subscriptions, mobile_devices.
 * - Club-owned (RLS club_id = app_club_id()): venue_follows.
 * - Worker-owned (scm_notifier only): notification_deliveries,
 *   notification_delivery_attempts (append-only), scheduled_reminders,
 *   notification_rate_windows.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true })
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ')
const CHANNELS = list(ExternalChannelKind.options)
/** Delivery rows keep `zalo` (retired, ADR 0030) so history stays valid. */
const STORED_CHANNELS = list(StoredDeliveryChannel.options)
const CATEGORIES = list(NotificationCategory.options)

/** When an SMS fallback is still needed (ADR 0030). */
export const FALLBACK_WHEN = ['unacknowledged', 'undelivered'] as const
export type FallbackWhen = (typeof FALLBACK_WHEN)[number]

export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    channel: text('channel').notNull(),
    enabled: boolean('enabled').notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'notification_preferences_pk', columns: [t.userId, t.category, t.channel] }),
    check('notification_preferences_category_ck', sql.raw(`category in (${CATEGORIES})`)),
    check('notification_preferences_channel_ck', sql.raw(`channel in (${CHANNELS})`)),
    // SMS exists only for the categories that carry critical messages.
    check(
      'notification_preferences_sms_ck',
      sql.raw(`channel <> 'sms' or category in (${list(SMS_CATEGORIES)})`),
    ),
  ],
)

export const notificationSettings = pgTable(
  'notification_settings',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Quiet hours as local (Asia/Ho_Chi_Minh) minutes after midnight; both null = off. */
    quietStartMinute: smallint('quiet_start_minute'),
    quietEndMinute: smallint('quiet_end_minute'),
    digest: boolean('digest').notNull().default(true),
    /** Optimistic concurrency for PUT; 0 = defaults, never changed. */
    version: integer('version').notNull().default(0),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'notification_settings_quiet_ck',
      sql`(${t.quietStartMinute} is null and ${t.quietEndMinute} is null) or (${t.quietStartMinute} between 0 and 1439 and ${t.quietEndMinute} between 0 and 1439 and ${t.quietStartMinute} <> ${t.quietEndMinute})`,
    ),
    check('notification_settings_version_ck', sql`${t.version} >= 0`),
  ],
)

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /**
     * The push service URL. One browser profile can be registered by two accounts in turn;
     * the worker sends only to the latest registration of an endpoint and removes the others.
     */
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    expiresAt: ts('expires_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSuccessAt: ts('last_success_at'),
  },
  (t) => [
    unique('push_subscriptions_user_endpoint_key').on(t.userId, t.endpoint),
    // Latest owner of an endpoint (send time) and lookup on unregister.
    index('push_subscriptions_endpoint_idx').on(t.endpoint, t.createdAt),
    check('push_subscriptions_endpoint_ck', sql`${t.endpoint} like 'https://%'`),
  ],
)

/** Installed apps that get push messages (ADR 0082). */
export const mobileDevices = pgTable(
  'mobile_devices',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    platform: text('platform').$type<DevicePlatform>().notNull(),
    /** The FCM registration token. Secret: whoever has it can take the device over. */
    token: text('token').notNull(),
    locale: text('locale').$type<DeviceLocale>().notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    /** The app registers at every start; a device not seen for 60 days is deleted. */
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    lastSuccessAt: ts('last_success_at'),
  },
  (t) => [
    // One owner per device, whoever registered it last.
    unique('mobile_devices_token_key').on(t.token),
    index('mobile_devices_user_idx').on(t.userId, t.lastSeenAt),
    index('mobile_devices_seen_idx').on(t.lastSeenAt),
    check('mobile_devices_platform_ck', sql.raw(`platform in (${list(DevicePlatform.options)})`)),
    check('mobile_devices_locale_ck', sql.raw(`locale in (${list(DeviceLocale.options)})`)),
    check('mobile_devices_token_ck', sql`char_length(${t.token}) between 20 and 1024`),
  ],
)

export const venueFollows = pgTable(
  'venue_follows',
  {
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'venue_follows_pk', columns: [t.clubId, t.venueId] }),
    // Fan-out: which clubs follow this venue.
    index('venue_follows_venue_idx').on(t.venueId),
  ],
)

/** One external copy of a notification (current state; attempts are the history). */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: uuid('id').primaryKey(),
    /** Null for a person's own notifications (ADR 0053), like the notification itself. */
    clubId: uuid('club_id'),
    notificationId: uuid('notification_id').notNull(),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    category: text('category').notNull(),
    status: text('status').notNull().default('pending'),
    timeCritical: boolean('time_critical').notNull().default(false),
    digestible: boolean('digestible').notNull().default(false),
    notBefore: ts('not_before').notNull(),
    nextAttemptAt: ts('next_attempt_at').notNull(),
    expiresAt: ts('expires_at'),
    /** A claimed delivery is someone else's until then (crash recovery). */
    leaseUntil: ts('lease_until'),
    attempts: smallint('attempts').notNull().default(0),
    lastErrorCode: text('last_error_code'),
    /** The delivery that carried this one inside a summary. */
    digestedInto: uuid('digested_into'),
    /**
     * Set on an SMS fallback (ADR 0030): sent only if, when it is due, the notification is
     * still unacknowledged (not read, no push receipt) or its primary deliveries undelivered.
     */
    fallbackWhen: text('fallback_when'),
    providerMessageId: text('provider_message_id'),
    sentAt: ts('sent_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('notification_deliveries_channel_key').on(t.notificationId, t.channel),
    foreignKey({
      name: 'notification_deliveries_notification_fk',
      columns: [t.notificationId, t.clubId],
      foreignColumns: [notifications.id, notifications.clubId],
    }).onDelete('cascade'),
    // The sweeper: due pending work, oldest first.
    index('notification_deliveries_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'pending'`),
    // Crash recovery: claims whose lease ran out.
    index('notification_deliveries_lease_idx')
      .on(t.leaseUntil)
      .where(sql`${t.status} = 'sending'`),
    // Digest grouping: a person's pending updates on one channel.
    index('notification_deliveries_digest_idx')
      .on(t.recipientId, t.channel, t.clubId)
      .where(sql`${t.status} = 'pending' and ${t.digestible}`),
    check('notification_deliveries_channel_ck', sql.raw(`channel in (${STORED_CHANNELS})`)),
    check(
      'notification_deliveries_fallback_ck',
      sql.raw(
        `fallback_when is null or (channel = 'sms' and fallback_when in (${list(FALLBACK_WHEN)}))`,
      ),
    ),
    check('notification_deliveries_category_ck', sql.raw(`category in (${CATEGORIES})`)),
    check(
      'notification_deliveries_status_ck',
      sql.raw(`status in (${list(DeliveryStatus.options)})`),
    ),
    check(
      'notification_deliveries_error_ck',
      sql.raw(`last_error_code is null or last_error_code in (${list(DeliveryErrorCode.options)})`),
    ),
    check('notification_deliveries_attempts_ck', sql`${t.attempts} >= 0`),
    check(
      'notification_deliveries_lease_ck',
      sql`${t.status} <> 'sending' or ${t.leaseUntil} is not null`,
    ),
    check(
      'notification_deliveries_digested_ck',
      sql`(${t.status} = 'digested') = (${t.digestedInto} is not null)`,
    ),
  ],
)

/** Every send attempt, append-only (no UPDATE or DELETE grants). */
export const notificationDeliveryAttempts = pgTable(
  'notification_delivery_attempts',
  {
    id: uuid('id').primaryKey(),
    deliveryId: uuid('delivery_id').notNull(),
    attempt: smallint('attempt').notNull(),
    channel: text('channel').notNull(),
    outcome: text('outcome').notNull(),
    errorCode: text('error_code'),
    providerMessageId: text('provider_message_id'),
    /** Deliveries this attempt carried (more than one for a summary). */
    itemCount: smallint('item_count').notNull().default(1),
    startedAt: ts('started_at').notNull(),
    durationMs: integer('duration_ms').notNull(),
  },
  (t) => [
    unique('notification_delivery_attempts_key').on(t.deliveryId, t.attempt),
    // Named explicitly: the generated name is longer than Postgres's 63 characters.
    foreignKey({
      name: 'notification_delivery_attempts_delivery_fk',
      columns: [t.deliveryId],
      foreignColumns: [notificationDeliveries.id],
    }).onDelete('cascade'),
    index('notification_delivery_attempts_started_idx').on(t.startedAt),
    check(
      'notification_delivery_attempts_outcome_ck',
      sql`${t.outcome} in ('sent', 'retry', 'failed')`,
    ),
    check(
      'notification_delivery_attempts_error_ck',
      sql.raw(`error_code is null or error_code in (${list(DeliveryErrorCode.options)})`),
    ),
    check('notification_delivery_attempts_attempt_ck', sql`${t.attempt} >= 1`),
    check('notification_delivery_attempts_duration_ck', sql`${t.durationMs} >= 0`),
  ],
)

/** Delayed events ("deposit due in 2 h"). The pg-boss job is the trigger; this row is the truth. */
export const scheduledReminders = pgTable(
  'scheduled_reminders',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    subjectId: uuid('subject_id').notNull(),
    clubId: uuid('club_id'),
    dedupeKey: text('dedupe_key').notNull().unique('scheduled_reminders_dedupe_key'),
    eventCode: text('event_code').notNull(),
    params: jsonb('params').$type<Record<string, unknown>>().notNull(),
    audienceClubIds: uuid('audience_club_ids').array().notNull(),
    fireAt: ts('fire_at').notNull(),
    dueAt: ts('due_at').notNull(),
    status: text('status').notNull().default('scheduled'),
    /** The event that scheduled it, and the one it published when it fired. */
    sourceEventId: uuid('source_event_id').references(() => domainEvents.id, {
      onDelete: 'set null',
    }),
    firedEventId: uuid('fired_event_id'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('scheduled_reminders_due_idx')
      .on(t.fireAt)
      .where(sql`${t.status} = 'scheduled'`),
    index('scheduled_reminders_subject_idx')
      .on(t.subjectId)
      .where(sql`${t.status} = 'scheduled'`),
    check(
      'scheduled_reminders_kind_ck',
      sql`${t.kind} in ('deposit_due', 'match_starting', 'result_confirmation', 'attendance_24h', 'attendance_3h')`,
    ),
    check(
      'scheduled_reminders_status_ck',
      sql`${t.status} in ('scheduled', 'fired', 'cancelled', 'skipped')`,
    ),
    check('scheduled_reminders_times_ck', sql`${t.dueAt} > ${t.fireAt}`),
    check(
      'scheduled_reminders_fired_ck',
      sql`(${t.status} = 'fired') = (${t.firedEventId} is not null)`,
    ),
  ],
)

/** Fixed-window send counters per channel, shared by all workers. */
export const notificationRateWindows = pgTable(
  'notification_rate_windows',
  {
    channel: text('channel').notNull(),
    windowStart: ts('window_start').notNull(),
    used: integer('used').notNull().default(0),
  },
  (t) => [
    primaryKey({ name: 'notification_rate_windows_pk', columns: [t.channel, t.windowStart] }),
    check('notification_rate_windows_channel_ck', sql.raw(`channel in (${CHANNELS})`)),
    check('notification_rate_windows_used_ck', sql`${t.used} >= 0`),
  ],
)
