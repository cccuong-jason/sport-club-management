import {
  ClaimDecisionReason,
  ClaimRevokeReason,
  InquiryChannel,
  InquiryStatus,
  InquiryTemplateId,
  MessageChannel,
  VenueClaimStatus,
  VenueReportHoldReason,
  VenueReportKind,
  VenueReportOutcome,
  VenueReportStatus,
  VerificationEventKind,
} from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { users } from './schema'
import { uuidv7 } from './uuidv7'
import { observations, venues, verificationTasks } from './venue-schema'

/*
 * Remote venue verification (ADR 0028). Global venue data like venue-schema.ts: no
 * club_id; only the role scm_venue_writer may touch these tables (scm_app has no grant).
 *
 * - venue_inquiries, venue_claims, venue_reports: current state of each workflow item.
 * - verification_events: append-only log of everything that happened to them (who, when,
 *   from which status to which). The state rows can be rebuilt from it.
 * - verification_evidence: which observation came from which inquiry, claim or report.
 * - reporter_reliability: projection of confirmed/refuted report outcomes per user.
 *
 * Enumerations are text + CHECK built from the contract's Zod enums (one source of truth;
 * a unit test checks parity), not Postgres enums, so adding a value is a plain migration.
 * Primary keys are UUIDv7 (time-ordered).
 */

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7())
const tstz = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => tstz('created_at').notNull().defaultNow()
const updatedAt = () =>
  tstz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

/** `column in ('a', 'b')` from a Zod enum. */
const oneOf = (col: AnyPgColumn, e: { options: readonly string[] }): SQL =>
  sql`${col} in (${sql.raw(e.options.map((o) => `'${o}'`).join(', '))})`

const E164 = `'^\\+[1-9][0-9]{7,14}$'`

/** Statuses in which an inquiry still waits for something (one per venue). */
export const ACTIVE_INQUIRY_STATUSES = ['draft', 'sent'] as const
/** Statuses in which a claim still counts (one per venue and user). */
export const ACTIVE_CLAIM_STATUSES = ['pending_code', 'verified', 'under_review'] as const

export const venueInquiries = pgTable(
  'venue_inquiries',
  {
    id: id(),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'restrict' }),
    /** The verify-queue task this inquiry works on (null for ad-hoc inquiries). */
    taskId: uuid('task_id').references(() => verificationTasks.id, { onDelete: 'set null' }),
    channel: text('channel').notNull(),
    templateId: text('template_id'),
    templateVersion: smallint('template_version'),
    /** Template params (codes, names, numbers): never rendered text. */
    params: jsonb('params').notNull().default({}),
    status: text('status').notNull().default('draft'),
    /** 1-based attempt number within the task. */
    attempt: smallint('attempt').notNull().default(1),
    recipient: text('recipient'),
    providerMessageId: text('provider_message_id'),
    createdBy: text('created_by').notNull(),
    sentAt: tstz('sent_at'),
    replyDueAt: tstz('reply_due_at'),
    repliedAt: tstz('replied_at'),
    closedAt: tstz('closed_at'),
    /** After no_reply: when the next attempt may be sent (null = no more attempts). */
    nextAttemptAt: tstz('next_attempt_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('venue_inquiries_active_key')
      .on(t.venueId)
      .where(sql`${t.status} in ('draft', 'sent')`),
    uniqueIndex('venue_inquiries_provider_message_key')
      .on(t.channel, t.providerMessageId)
      .where(sql`${t.providerMessageId} is not null`),
    index('venue_inquiries_due_idx')
      .on(t.replyDueAt)
      .where(sql`${t.status} = 'sent'`),
    index('venue_inquiries_recipient_idx').on(t.recipient, t.sentAt),
    index('venue_inquiries_venue_idx').on(t.venueId, t.createdAt),
    index('venue_inquiries_task_idx').on(t.taskId),
    index('venue_inquiries_status_idx').on(t.status, t.createdAt),
    check('venue_inquiries_channel_ck', oneOf(t.channel, InquiryChannel)),
    check('venue_inquiries_status_ck', oneOf(t.status, InquiryStatus)),
    check(
      'venue_inquiries_template_ck',
      sql`(${t.channel} = 'phone_call_log' and ${t.templateId} is null and ${t.templateVersion} is null)
        or (${t.channel} <> 'phone_call_log' and ${t.templateId} is not null and ${oneOf(t.templateId, InquiryTemplateId)}
          and ${t.templateVersion} is not null and ${t.templateVersion} >= 1)`,
    ),
    check('venue_inquiries_attempt_ck', sql`${t.attempt} between 1 and 20`),
    check(
      'venue_inquiries_recipient_ck',
      sql`${t.recipient} is null or ${t.recipient} ~ ${sql.raw(E164)}`,
    ),
    check('venue_inquiries_sent_ck', sql`${t.status} = 'draft' or ${t.sentAt} is not null`),
    check(
      'venue_inquiries_due_ck',
      sql`${t.replyDueAt} is null or (${t.sentAt} is not null and ${t.replyDueAt} > ${t.sentAt})`,
    ),
  ],
)

export const venueClaims = pgTable(
  'venue_claims',
  {
    id: id(),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'restrict' }),
    /** The claimant. Deleting the user deletes their claims (and those claims' events). */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending_code'),
    channel: text('channel').notNull(),
    /** The venue's listed contact the code went to (E.164). */
    destination: text('destination').notNull(),
    /** HMAC-SHA256 of the current code (keyed by a server secret); null once used. */
    codeHash: text('code_hash'),
    codeExpiresAt: tstz('code_expires_at'),
    /** Wrong guesses against the current code. */
    codeAttempts: smallint('code_attempts').notNull().default(0),
    /** Codes issued for this claim (initial + resends). */
    codesSent: smallint('codes_sent').notNull().default(0),
    verifiedAt: tstz('verified_at'),
    decidedBy: text('decided_by'),
    decidedAt: tstz('decided_at'),
    decisionReason: text('decision_reason'),
    revokedAt: tstz('revoked_at'),
    revokeReason: text('revoke_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('venue_claims_active_key')
      .on(t.venueId, t.userId)
      .where(sql`${t.status} in ('pending_code', 'verified', 'under_review')`),
    uniqueIndex('venue_claims_one_owner_key')
      .on(t.venueId)
      .where(sql`${t.status} = 'verified'`),
    index('venue_claims_user_idx').on(t.userId, t.createdAt),
    index('venue_claims_status_idx').on(t.status, t.createdAt),
    check('venue_claims_status_ck', oneOf(t.status, VenueClaimStatus)),
    check('venue_claims_channel_ck', oneOf(t.channel, MessageChannel)),
    check('venue_claims_destination_ck', sql`${t.destination} ~ ${sql.raw(E164)}`),
    check('venue_claims_counters_ck', sql`${t.codeAttempts} >= 0 and ${t.codesSent} >= 0`),
    check(
      'venue_claims_verified_ck',
      sql`${t.status} <> 'verified' or ${t.verifiedAt} is not null`,
    ),
    check(
      'venue_claims_decision_reason_ck',
      sql`${t.decisionReason} is null or ${oneOf(t.decisionReason, ClaimDecisionReason)}`,
    ),
    check(
      'venue_claims_revoke_reason_ck',
      sql`${t.revokeReason} is null or ${oneOf(t.revokeReason, ClaimRevokeReason)}`,
    ),
    check('venue_claims_revoked_ck', sql`${t.status} <> 'revoked' or ${t.revokedAt} is not null`),
  ],
)

export const venueReports = pgTable(
  'venue_reports',
  {
    id: id(),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'restrict' }),
    /** Null after the reporter's account is deleted (the report stays, anonymous). */
    reporterUserId: uuid('reporter_user_id').references(() => users.id, { onDelete: 'set null' }),
    kind: text('kind').notNull(),
    /** The observation field the report is about (derived from kind). */
    field: text('field').notNull(),
    /** Optional correction in the ingest shape for `field`. */
    proposed: jsonb('proposed'),
    /** The computed facts of `field` when reported: [{ factKey, value }]. */
    factSnapshot: jsonb('fact_snapshot').notNull().default([]),
    photoUrl: text('photo_url'),
    status: text('status').notNull(),
    holdReason: text('hold_reason'),
    /** Observation weight: account-age factor x reporter reliability, at report time. */
    weight: real('weight').notNull(),
    accountAgeDays: real('account_age_days').notNull(),
    reliability: real('reliability').notNull(),
    idempotencyKey: text('idempotency_key'),
    outcome: text('outcome'),
    resolvedAt: tstz('resolved_at'),
    decidedBy: text('decided_by'),
    decidedAt: tstz('decided_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('venue_reports_idempotency_key')
      .on(t.reporterUserId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('venue_reports_venue_idx').on(t.venueId, t.createdAt),
    index('venue_reports_reporter_idx').on(t.reporterUserId, t.createdAt),
    index('venue_reports_review_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'pending_review'`),
    index('venue_reports_unresolved_idx')
      .on(t.venueId, t.field)
      .where(sql`${t.outcome} is null and ${t.status} <> 'dismissed'`),
    check('venue_reports_kind_ck', oneOf(t.kind, VenueReportKind)),
    check(
      'venue_reports_field_ck',
      sql`(${t.kind}, ${t.field}) in (('closed', 'status'), ('wrong_price', 'price'), ('wrong_phone', 'phone'), ('wrong_pitch_type', 'pitch_types'))`,
    ),
    check('venue_reports_status_ck', oneOf(t.status, VenueReportStatus)),
    check(
      'venue_reports_hold_ck',
      sql`(${t.holdReason} is null or ${oneOf(t.holdReason, VenueReportHoldReason)})
        and (${t.status} <> 'pending_review' or ${t.holdReason} is not null)`,
    ),
    check(
      'venue_reports_outcome_ck',
      sql`${t.outcome} is null or ${oneOf(t.outcome, VenueReportOutcome)}`,
    ),
    check('venue_reports_weight_ck', sql`${t.weight} >= 0 and ${t.weight} <= 1`),
    check('venue_reports_reliability_ck', sql`${t.reliability} >= 0 and ${t.reliability} <= 1`),
    check('venue_reports_age_ck', sql`${t.accountAgeDays} >= 0`),
    check('venue_reports_photo_ck', sql`${t.photoUrl} is null or ${t.photoUrl} like 'https://%'`),
  ],
)

/** Projection: confirmed and refuted outcomes of a user's reports (rebuildable). */
export const reporterReliability = pgTable(
  'reporter_reliability',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    confirmed: integer('confirmed').notNull().default(0),
    refuted: integer('refuted').notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [check('reporter_reliability_counts_ck', sql`${t.confirmed} >= 0 and ${t.refuted} >= 0`)],
)

const subjectColumns = () => ({
  inquiryId: uuid('inquiry_id').references(() => venueInquiries.id, { onDelete: 'cascade' }),
  claimId: uuid('claim_id').references(() => venueClaims.id, { onDelete: 'cascade' }),
  reportId: uuid('report_id').references(() => venueReports.id, { onDelete: 'cascade' }),
})

/** Append-only: what happened to an inquiry, claim or report. Never updated or deleted. */
export const verificationEvents = pgTable(
  'verification_events',
  {
    id: id(),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'restrict' }),
    ...subjectColumns(),
    /** The user who acted (claimant, reporter), for per-user rate limits. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    kind: text('kind').notNull(),
    /** `service:<id>`, `operator:<id>` or `user:<id>`. */
    actor: text('actor').notNull(),
    statusFrom: text('status_from'),
    statusTo: text('status_to'),
    /** Codes and params; reply text for inquiry replies. Never a code or a secret. */
    payload: jsonb('payload').notNull().default({}),
    /** Replays of the same input (provider reply id...) are recorded once. */
    idempotencyKey: text('idempotency_key'),
    occurredAt: tstz('occurred_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('verification_events_idempotency_key')
      .on(t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('verification_events_inquiry_idx')
      .on(t.inquiryId, t.occurredAt)
      .where(sql`${t.inquiryId} is not null`),
    index('verification_events_claim_idx')
      .on(t.claimId, t.occurredAt)
      .where(sql`${t.claimId} is not null`),
    index('verification_events_report_idx')
      .on(t.reportId, t.occurredAt)
      .where(sql`${t.reportId} is not null`),
    index('verification_events_venue_kind_idx').on(t.venueId, t.kind, t.occurredAt),
    index('verification_events_user_kind_idx')
      .on(t.userId, t.kind, t.occurredAt)
      .where(sql`${t.userId} is not null`),
    check('verification_events_kind_ck', oneOf(t.kind, VerificationEventKind)),
    check(
      'verification_events_subject_ck',
      sql`num_nonnulls(${t.inquiryId}, ${t.claimId}, ${t.reportId}) = 1`,
    ),
  ],
)

/** Which observation came from which inquiry, claim (owner edit) or report. Append-only. */
export const verificationEvidence = pgTable(
  'verification_evidence',
  {
    observationId: uuid('observation_id')
      .primaryKey()
      .references(() => observations.id, { onDelete: 'restrict' }),
    ...subjectColumns(),
    createdAt: createdAt(),
  },
  (t) => [
    index('verification_evidence_inquiry_idx')
      .on(t.inquiryId)
      .where(sql`${t.inquiryId} is not null`),
    index('verification_evidence_claim_idx')
      .on(t.claimId)
      .where(sql`${t.claimId} is not null`),
    index('verification_evidence_report_idx')
      .on(t.reportId)
      .where(sql`${t.reportId} is not null`),
    check(
      'verification_evidence_subject_ck',
      sql`num_nonnulls(${t.inquiryId}, ${t.claimId}, ${t.reportId}) = 1`,
    ),
  ],
)

/** Global (not club-owned) tables of this domain; scm_venue_writer only. */
export const VENUE_VERIFICATION_TABLES = [
  'venue_inquiries',
  'venue_claims',
  'venue_reports',
  'reporter_reliability',
  'verification_events',
  'verification_evidence',
] as const

/** Append-only tables: INSERT and SELECT only, no UPDATE or DELETE policy. */
export const APPEND_ONLY_VERIFICATION_TABLES = [
  'verification_events',
  'verification_evidence',
] as const
