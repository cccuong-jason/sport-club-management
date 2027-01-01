import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'

/*
 * Conventions
 * - Every club-owned table has club_id uuid NOT NULL and an RLS policy on it
 *   (drizzle/0001_rls.sql). Repositories also filter by club_id in SQL.
 * - Child rows reference their parent through (id, club_id) so a row can never
 *   point at another club's event or request.
 * - Money is bigint VND (no minor unit), surfaced as a safe-integer number.
 */

const id = () => uuid('id').primaryKey().defaultRandom()
const clubId = () => uuid('club_id').notNull()
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())
const vnd = (name: string) => bigint(name, { mode: 'number' })

export const sportEnum = pgEnum('sport', [
  'football',
  'futsal',
  'basketball',
  'volleyball',
  'badminton',
  'tennis',
  'pickleball',
  'other',
])
export const memberRoleEnum = pgEnum('member_role', ['admin', 'member'])
export const memberStatusEnum = pgEnum('member_status', [
  'active',
  'inactive',
  'pending_approval',
  'leaving',
])
export const eventTypeEnum = pgEnum('event_type', ['training', 'match'])
export const rsvpStatusEnum = pgEnum('rsvp_status', ['yes', 'no', 'maybe'])
export const attendanceStatusEnum = pgEnum('attendance_status', ['present', 'absent', 'unexpected'])
export const matchPaymentStatusEnum = pgEnum('match_payment_status', [
  'pending',
  'paid',
  'overdue',
  'rejected',
])
export const paymentRequestTypeEnum = pgEnum('payment_request_type', [
  'monthly',
  'penalty',
  'custom',
])
export const paymentRequestStatusEnum = pgEnum('payment_request_status', ['active', 'closed'])
export const paymentRecordStatusEnum = pgEnum('payment_record_status', ['unpaid', 'paid', 'waived'])
export const fundTransactionTypeEnum = pgEnum('fund_transaction_type', ['contribution', 'expense'])
export const notificationTypeEnum = pgEnum('notification_type', ['info', 'success', 'warning'])

// ---------------------------------------------------------------------------
// Global tables (not club-owned)

/** People. Identity comes from Clerk; we keep only what the product needs (no CCCD, no password). */
export const users = pgTable(
  'users',
  {
    id: id(),
    clerkId: text('clerk_id').unique(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    position: text('position'),
    phoneNumber: text('phone_number'),
    /**
     * When phone_number was proved by an SMS code (ADR 0041). A trigger clears it whenever
     * phone_number changes, so it always refers to the current number.
     */
    phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
    dateOfBirth: date('date_of_birth', { mode: 'string' }),
    photoKey: text('photo_key'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('users_email_key').on(t.email),
    // A verified number is an E.164 Vietnamese mobile, and belongs to one account at a time.
    check(
      'users_phone_verified_ck',
      sql`${t.phoneVerifiedAt} is null or ${t.phoneNumber} ~ '^[+]84[35789][0-9]{8}$'`,
    ),
    uniqueIndex('users_verified_phone_key')
      .on(t.phoneNumber)
      .where(sql`${t.phoneVerifiedAt} is not null`),
  ],
)

/**
 * Accounts that were deleted here (ADR 0069), by their Clerk id: no person, only what is left to do. While a
 * row stands, a session of that Clerk user that is still valid cannot create the account again.
 */
export const accountDeletions = pgTable('account_deletions', {
  clerkId: text('clerk_id').primaryKey(),
  /** The profile photo, until it is removed from storage. */
  photoKey: text('photo_key'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }).notNull(),
  /** The Clerk user is gone too. */
  finishedAt: timestamp('finished_at', { withTimezone: true }),
})

/** The tenant. club_id elsewhere points here. */
export const clubs = pgTable(
  'clubs',
  {
    id: id(),
    name: text('name').notNull(),
    sport: sportEnum('sport').notNull(),
    description: text('description'),
    logoKey: text('logo_key'),
    inviteCode: text('invite_code').notNull().unique(),
    isPublic: boolean('is_public').notNull().default(true),
    /** Null once that person has deleted their account (ADR 0069). */
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('clubs_name_idx').on(t.name)],
)

// ---------------------------------------------------------------------------
// Club-owned tables

export const clubMembers = pgTable(
  'club_members',
  {
    id: id(),
    clubId: clubId().references(() => clubs.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: memberRoleEnum('role').notNull().default('member'),
    status: memberStatusEnum('status').notNull().default('pending_approval'),
    leaveRequestedAt: timestamp('leave_requested_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('club_members_club_user_key').on(t.clubId, t.userId),
    index('club_members_user_idx').on(t.userId),
  ],
)

export const seasons = pgTable(
  'seasons',
  {
    id: id(),
    clubId: clubId().references(() => clubs.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('seasons_id_club_key').on(t.id, t.clubId),
    index('seasons_club_idx').on(t.clubId, t.startDate),
    check('seasons_dates_ck', sql`${t.endDate} >= ${t.startDate}`),
  ],
)

export const events = pgTable(
  'events',
  {
    id: id(),
    clubId: clubId().references(() => clubs.id, { onDelete: 'cascade' }),
    type: eventTypeEnum('type').notNull(),
    title: text('title').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    startTime: text('start_time'),
    endTime: text('end_time'),
    location: text('location'),
    seasonId: uuid('season_id'),
    rsvpOpen: boolean('rsvp_open').notNull().default(true),
    matchFee: vnd('match_fee'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('events_id_club_key').on(t.id, t.clubId),
    index('events_club_starts_idx').on(t.clubId, t.startsAt),
    foreignKey({
      name: 'events_season_fk',
      columns: [t.seasonId, t.clubId],
      foreignColumns: [seasons.id, seasons.clubId],
    }),
    check('events_match_fee_ck', sql`${t.matchFee} is null or ${t.matchFee} > 0`),
  ],
)

export const rsvps = pgTable(
  'rsvps',
  {
    id: id(),
    clubId: clubId(),
    eventId: uuid('event_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: rsvpStatusEnum('status').notNull(),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('rsvps_event_user_key').on(t.eventId, t.userId),
    index('rsvps_club_idx').on(t.clubId),
    foreignKey({
      name: 'rsvps_event_fk',
      columns: [t.eventId, t.clubId],
      foreignColumns: [events.id, events.clubId],
    }).onDelete('cascade'),
  ],
)

export const attendance = pgTable(
  'attendance',
  {
    id: id(),
    clubId: clubId(),
    eventId: uuid('event_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: attendanceStatusEnum('status').notNull(),
    note: text('note'),
    markedBy: uuid('marked_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('attendance_event_user_key').on(t.eventId, t.userId),
    index('attendance_club_idx').on(t.clubId),
    foreignKey({
      name: 'attendance_event_fk',
      columns: [t.eventId, t.clubId],
      foreignColumns: [events.id, events.clubId],
    }).onDelete('cascade'),
  ],
)

/** MVP ballots. Selections are encrypted (AES-256-GCM); voter identity stays with the row. */
export const votes = pgTable(
  'votes',
  {
    id: id(),
    clubId: clubId(),
    matchId: uuid('match_id').notNull(),
    voterId: uuid('voter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    selectionsEnc: text('selections_enc').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('votes_match_voter_key').on(t.matchId, t.voterId),
    index('votes_club_idx').on(t.clubId),
    foreignKey({
      name: 'votes_match_fk',
      columns: [t.matchId, t.clubId],
      foreignColumns: [events.id, events.clubId],
    }).onDelete('cascade'),
  ],
)

export const fundTransactions = pgTable(
  'fund_transactions',
  {
    id: id(),
    clubId: clubId().references(() => clubs.id, { onDelete: 'cascade' }),
    type: fundTransactionTypeEnum('type').notNull(),
    amount: vnd('amount').notNull(),
    occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
    category: text('category'),
    reason: text('reason'),
    memberId: uuid('member_id').references(() => users.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('fund_transactions_id_club_key').on(t.id, t.clubId),
    index('fund_transactions_club_idx').on(t.clubId, t.occurredOn),
    check('fund_transactions_amount_ck', sql`${t.amount} > 0`),
  ],
)

export const matchPayments = pgTable(
  'match_payments',
  {
    id: id(),
    clubId: clubId(),
    matchId: uuid('match_id').notNull(),
    /** Null once that person has deleted their account: the payment stays, nameless (ADR 0069). */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    amount: vnd('amount').notNull(),
    status: matchPaymentStatusEnum('status').notNull().default('pending'),
    reference: text('reference'),
    adminNote: text('admin_note'),
    requestedAt: timestamp('requested_at', { withTimezone: true }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmedBy: uuid('confirmed_by').references(() => users.id, { onDelete: 'set null' }),
    transactionId: uuid('transaction_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('match_payments_match_user_key').on(t.matchId, t.userId),
    index('match_payments_club_idx').on(t.clubId),
    foreignKey({
      name: 'match_payments_match_fk',
      columns: [t.matchId, t.clubId],
      foreignColumns: [events.id, events.clubId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'match_payments_transaction_fk',
      columns: [t.transactionId, t.clubId],
      foreignColumns: [fundTransactions.id, fundTransactions.clubId],
    }),
    check('match_payments_amount_ck', sql`${t.amount} > 0`),
    check(
      'match_payments_paid_has_tx_ck',
      sql`(${t.status} = 'paid') = (${t.transactionId} is not null)`,
    ),
  ],
)

export const paymentRequests = pgTable(
  'payment_requests',
  {
    id: id(),
    clubId: clubId().references(() => clubs.id, { onDelete: 'cascade' }),
    type: paymentRequestTypeEnum('type').notNull(),
    title: text('title').notNull(),
    amount: vnd('amount').notNull(),
    dueDate: date('due_date', { mode: 'string' }),
    targetUserId: uuid('target_user_id').references(() => users.id, { onDelete: 'set null' }),
    status: paymentRequestStatusEnum('status').notNull().default('active'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('payment_requests_id_club_key').on(t.id, t.clubId),
    index('payment_requests_club_idx').on(t.clubId, t.type, t.createdAt),
    check('payment_requests_amount_ck', sql`${t.amount} > 0`),
  ],
)

export const paymentRecords = pgTable(
  'payment_records',
  {
    id: id(),
    clubId: clubId(),
    requestId: uuid('request_id').notNull(),
    /** Null once that person has deleted their account: the payment stays, nameless (ADR 0069). */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    amount: vnd('amount').notNull(),
    status: paymentRecordStatusEnum('status').notNull().default('unpaid'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    transactionId: uuid('transaction_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('payment_records_request_user_key').on(t.requestId, t.userId),
    index('payment_records_club_idx').on(t.clubId, t.status),
    foreignKey({
      name: 'payment_records_request_fk',
      columns: [t.requestId, t.clubId],
      foreignColumns: [paymentRequests.id, paymentRequests.clubId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'payment_records_transaction_fk',
      columns: [t.transactionId, t.clubId],
      foreignColumns: [fundTransactions.id, fundTransactions.clubId],
    }),
    check('payment_records_amount_ck', sql`${t.amount} > 0`),
    check(
      'payment_records_paid_has_tx_ck',
      sql`(${t.status} = 'paid') = (${t.transactionId} is not null)`,
    ),
  ],
)

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    /**
     * The club the notification is about, or null for a person's own notifications that no
     * club owns (games individual players join, ADR 0053): those show in every inbox of theirs.
     */
    clubId: uuid('club_id').references(() => clubs.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: notificationTypeEnum('type').notNull().default('info'),
    /** Message key under `Notifications` in the web messages files; text is rendered per locale. */
    messageKey: text('message_key').notNull(),
    /** Values for the message (`amount` is integer VND). */
    params: jsonb('params').$type<Record<string, string | number>>().notNull().default({}),
    link: text('link'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
    /** Notification category (ADR 0029); null for notifications written before it existed. */
    category: text('category'),
    /** The domain event that caused it, when one did. */
    eventId: uuid('event_id'),
    /** One notification per (club, recipient, dedupe key): replays never notify twice. */
    dedupeKey: text('dedupe_key'),
    /**
     * When the recipient's device showed it (service worker receipt, ADR 0030). Like
     * `read_at`, it makes a pending SMS fallback unnecessary.
     */
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  },
  (t) => [
    index('notifications_recipient_idx').on(t.clubId, t.recipientId, t.createdAt),
    // A person's whole inbox, with and without a club (ADR 0086).
    index('notifications_inbox_idx').on(t.recipientId, t.createdAt, t.id),
    unique('notifications_id_club_key').on(t.id, t.clubId),
    uniqueIndex('notifications_dedupe_idx')
      .on(t.clubId, t.recipientId, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
    uniqueIndex('notifications_user_dedupe_idx')
      .on(t.recipientId, t.dedupeKey)
      .where(sql`${t.clubId} is null and ${t.dedupeKey} is not null`),
    check(
      'notifications_category_ck',
      sql`${t.category} is null or ${t.category} in ('matches', 'payments', 'reminders', 'venues', 'club')`,
    ),
  ],
)

/** Club-owned tables. The RLS migration and the isolation test both iterate this list. */
export const CLUB_OWNED_TABLES = [
  'club_members',
  'seasons',
  'events',
  'rsvps',
  'attendance',
  'votes',
  'fund_transactions',
  'match_payments',
  'payment_requests',
  'payment_records',
  'notifications',
] as const
