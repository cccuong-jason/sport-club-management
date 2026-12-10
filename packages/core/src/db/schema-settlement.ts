import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { uuidv7 } from '../matches/domain/uuidv7'
import { clubs, users } from './schema'
import { matchPosts } from './schema-matches'

/*
 * Settlement of match hold deposits (ADR 0026). Shared match rows: each row
 * carries host_club_id and guest_club_id, references its match through
 * (match_id, host_club_id, guest_club_id), and is visible to those two clubs
 * only (drizzle/0012_settlement_rls.sql).
 *
 * - match_events: append-only log of the match's deadline sweeps and settlement
 *   transitions. Never updated (trigger + no UPDATE grant).
 * - settlement_obligations: current state of each obligation, a projection of
 *   its events (rebuildable with foldObligation).
 * - settlement_waivers: the current penalty-waiver proposal of a match.
 *
 * New tables use UUIDv7 keys generated in code, text + CHECK instead of
 * Postgres enums (mirrored by Zod enums in the contract; a test keeps them in
 * step), integer VND as bigint, timestamptz in UTC.
 */

const v7 = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7())
const ts = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => ts('created_at').notNull().defaultNow()
const updatedAt = () =>
  ts('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

/** SQL list literal of allowed values, for CHECK constraints. */
const oneOf = (values: readonly string[]) =>
  sql.raw(`(${values.map((v) => `'${v.replace(/'/g, "''")}'`).join(', ')})`)

export const OBLIGATION_KINDS = ['refund', 'double_refund'] as const
export const OBLIGATION_STATUSES = ['pending', 'paid_confirmed', 'disputed', 'written_off'] as const
export const SETTLEMENT_REASONS = [
  'match_played',
  'cancelled_in_time',
  'expired',
  'host_no_show',
  'host_late_cancel',
  'guest_no_show',
  'guest_late_cancel',
  'penalty_waived',
  'result_voided',
] as const
export const DISPUTE_REASONS = [
  'not_received',
  'already_paid',
  'amount_incorrect',
  'outcome_contested',
  'other',
] as const
export const DISPUTE_RESOLUTIONS = ['paid', 'unpaid', 'written_off'] as const
export const OBLIGATION_ROLES = ['debtor', 'creditor'] as const
export const OBLIGATION_RESOLVERS = ['debtor', 'creditor', 'operator', 'system'] as const
export const WAIVER_REASONS = ['mutual_agreement', 'weather', 'venue_closed'] as const
export const WAIVER_STATUSES = ['proposed', 'accepted', 'declined'] as const
export const MATCH_SIDES = ['host', 'guest'] as const
export const MATCH_EVENT_CODES = [
  'match_acceptance_closed',
  'match_deposit_expired',
  'match_result_auto_confirmed',
  'settlement_obligation_overdue',
  'settlement_obligation_created',
  'settlement_obligation_marked_paid',
  'settlement_receipt_confirmed',
  'settlement_dispute_opened',
  'settlement_dispute_resolved',
  'settlement_obligation_written_off',
  'settlement_waiver_proposed',
  'settlement_waiver_accepted',
  'settlement_waiver_declined',
  'result_dispute_opened',
  'result_dispute_claim_updated',
  'result_dispute_settled',
  'result_dispute_decided',
  'result_dispute_appealed',
  'result_dispute_finalized',
] as const
export const MATCH_EVENT_ACTORS = ['host', 'guest', 'system', 'operator'] as const

export const settlementObligations = pgTable(
  'settlement_obligations',
  {
    id: v7(),
    matchId: uuid('match_id').notNull(),
    hostClubId: uuid('host_club_id').notNull(),
    guestClubId: uuid('guest_club_id').notNull(),
    debtorClubId: uuid('debtor_club_id').notNull(),
    creditorClubId: uuid('creditor_club_id').notNull(),
    kind: text('kind', { enum: OBLIGATION_KINDS }).notNull(),
    reason: text('reason', { enum: SETTLEMENT_REASONS }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    /** Quoted in the transfer content; unique like deposit references. */
    referenceCode: text('reference_code').notNull().unique(),
    dueAt: ts('due_at').notNull(),
    status: text('status', { enum: OBLIGATION_STATUSES }).notNull().default('pending'),
    markedPaidAt: ts('marked_paid_at'),
    bankReference: text('bank_reference'),
    confirmedAt: ts('confirmed_at'),
    settledLate: boolean('settled_late').notNull().default(false),
    /** Recorded by the deadline sweeper; kept after payment as history. */
    overdueAt: ts('overdue_at'),
    disputeReason: text('dispute_reason', { enum: DISPUTE_REASONS }),
    disputeOpenedBy: text('dispute_opened_by', { enum: OBLIGATION_ROLES }),
    disputedAt: ts('disputed_at'),
    resolution: text('resolution', { enum: DISPUTE_RESOLUTIONS }),
    resolvedBy: text('resolved_by', { enum: OBLIGATION_RESOLVERS }),
    resolvedAt: ts('resolved_at'),
    /** Optimistic concurrency and replay detection: +1 per transition. */
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: 'settlement_obligations_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    // One open (pending or disputed) obligation per match.
    uniqueIndex('settlement_obligations_open_key')
      .on(t.matchId)
      .where(sql`${t.status} in ('pending', 'disputed')`),
    // "What do we owe", "what are we owed" (club screens, reputation checks).
    index('settlement_obligations_debtor_idx').on(t.debtorClubId, t.status, t.dueAt),
    index('settlement_obligations_creditor_idx').on(t.creditorClubId, t.status),
    // Deadline sweeper: pending, unreported, not yet recorded overdue.
    index('settlement_obligations_overdue_sweep_idx')
      .on(t.dueAt)
      .where(sql`${t.status} = 'pending' and ${t.overdueAt} is null and ${t.markedPaidAt} is null`),
    check('settlement_obligations_kind_ck', sql`${t.kind} in ${oneOf(OBLIGATION_KINDS)}`),
    check('settlement_obligations_reason_ck', sql`${t.reason} in ${oneOf(SETTLEMENT_REASONS)}`),
    check('settlement_obligations_status_ck', sql`${t.status} in ${oneOf(OBLIGATION_STATUSES)}`),
    check('settlement_obligations_amount_ck', sql`${t.amount} > 0`),
    check(
      'settlement_obligations_parties_ck',
      sql`${t.debtorClubId} <> ${t.creditorClubId}
        and ${t.debtorClubId} in (${t.hostClubId}, ${t.guestClubId})
        and ${t.creditorClubId} in (${t.hostClubId}, ${t.guestClubId})`,
    ),
    check(
      'settlement_obligations_dispute_ck',
      sql`(${t.status} = 'disputed') = (${t.disputeReason} is not null)
        and (${t.disputeReason} is null) = (${t.disputeOpenedBy} is null)
        and (${t.disputeReason} is null) = (${t.disputedAt} is null)
        and (${t.disputeReason} is null or ${t.disputeReason} in ${oneOf(DISPUTE_REASONS)})
        and (${t.disputeOpenedBy} is null or ${t.disputeOpenedBy} in ${oneOf(OBLIGATION_ROLES)})`,
    ),
    check(
      'settlement_obligations_paid_ck',
      sql`(${t.status} = 'paid_confirmed') = (${t.confirmedAt} is not null)
        and (not ${t.settledLate} or ${t.status} = 'paid_confirmed')
        and (${t.bankReference} is null or ${t.markedPaidAt} is not null)`,
    ),
    check(
      'settlement_obligations_resolution_ck',
      sql`(${t.resolution} is null or ${t.resolution} in ${oneOf(DISPUTE_RESOLUTIONS)})
        and (${t.resolvedBy} is null or ${t.resolvedBy} in ${oneOf(OBLIGATION_RESOLVERS)})
        and (${t.resolvedBy} is null) = (${t.resolvedAt} is null)
        and (${t.resolution} is null or ${t.resolvedBy} is not null)`,
    ),
    check(
      'settlement_obligations_bank_reference_ck',
      sql`${t.bankReference} is null or char_length(${t.bankReference}) between 1 and 64`,
    ),
    check('settlement_obligations_version_ck', sql`${t.version} >= 1`),
  ],
)

/** Append-only. One row per domain event of a match (sweeps and settlement). */
export const matchEvents = pgTable(
  'match_events',
  {
    id: v7(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matchPosts.id, { onDelete: 'cascade' }),
    hostClubId: uuid('host_club_id').notNull(),
    /** Null for events before a guest accepted (acceptance closed). */
    guestClubId: uuid('guest_club_id'),
    obligationId: uuid('obligation_id').references(() => settlementObligations.id, {
      onDelete: 'cascade',
    }),
    code: text('code', { enum: MATCH_EVENT_CODES }).notNull(),
    actor: text('actor', { enum: MATCH_EVENT_ACTORS }).notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Internal operator id (no user account) for operator decisions. */
    operatorId: text('operator_id'),
    at: ts('at').notNull(),
    /** Code-specific values (reason codes, amounts); never filtered on. */
    params: jsonb('params')
      .$type<Record<string, string | number | boolean | null>>()
      .notNull()
      .default({}),
  },
  (t) => [
    // The match timeline, oldest first.
    index('match_events_match_idx').on(t.matchId, t.at),
    // Rebuilding one obligation from its log.
    index('match_events_obligation_idx')
      .on(t.obligationId, t.at)
      .where(sql`${t.obligationId} is not null`),
    check('match_events_code_ck', sql`${t.code} in ${oneOf(MATCH_EVENT_CODES)}`),
    check('match_events_actor_ck', sql`${t.actor} in ${oneOf(MATCH_EVENT_ACTORS)}`),
    check(
      'match_events_operator_ck',
      sql`(${t.actor} = 'operator') = (${t.operatorId} is not null)`,
    ),
    check('match_events_params_ck', sql`jsonb_typeof(${t.params}) = 'object'`),
  ],
)

/** The penalty-waiver proposal of a match (one row; its history is in match_events). */
export const settlementWaivers = pgTable(
  'settlement_waivers',
  {
    id: v7(),
    matchId: uuid('match_id').notNull().unique(),
    hostClubId: uuid('host_club_id').notNull(),
    guestClubId: uuid('guest_club_id').notNull(),
    status: text('status', { enum: WAIVER_STATUSES }).notNull(),
    proposedBy: text('proposed_by', { enum: MATCH_SIDES }).notNull(),
    reason: text('reason', { enum: WAIVER_REASONS }).notNull(),
    proposedAt: ts('proposed_at').notNull(),
    answeredAt: ts('answered_at'),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: 'settlement_waivers_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check('settlement_waivers_status_ck', sql`${t.status} in ${oneOf(WAIVER_STATUSES)}`),
    check('settlement_waivers_side_ck', sql`${t.proposedBy} in ${oneOf(MATCH_SIDES)}`),
    check('settlement_waivers_reason_ck', sql`${t.reason} in ${oneOf(WAIVER_REASONS)}`),
    check(
      'settlement_waivers_answer_ck',
      sql`(${t.status} = 'proposed') = (${t.answeredAt} is null)`,
    ),
    check('settlement_waivers_version_ck', sql`${t.version} >= 1`),
  ],
)

/** Rows shared by exactly the two clubs of a match (RLS: host or guest). */
export const SETTLEMENT_SHARED_TABLES = [
  'settlement_obligations',
  'match_events',
  'settlement_waivers',
] as const

/**
 * Projection of flagged obligations (ADR 0031): one row while an obligation counts against
 * its debtor (recorded overdue, still pending, not reported paid). It exists because a
 * debtor's obligations from matches with other clubs are invisible under RLS in the
 * transaction that changes one of them; team_reputations.obligations_overdue and
 * oldest_overdue_at are recomputed from it. Public read (reputation); written only by a
 * party of the obligation.
 */
export const teamUnpaidObligations = pgTable(
  'team_unpaid_obligations',
  {
    obligationId: uuid('obligation_id').primaryKey(),
    /** The debtor club. */
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    overdueAt: ts('overdue_at').notNull(),
  },
  (t) => [
    // Named explicitly: the generated name is longer than Postgres's 63 characters.
    foreignKey({
      name: 'team_unpaid_obligations_obligation_fk',
      columns: [t.obligationId],
      foreignColumns: [settlementObligations.id],
    }).onDelete('cascade'),
    // Count and oldest per debtor, under the reputation row lock.
    index('team_unpaid_obligations_club_idx').on(t.clubId, t.overdueAt),
  ],
)
