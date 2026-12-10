import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import {
  MatchOutcome,
  ResultAppealReason,
  ResultDecisionReason,
  ResultDisputeStatus,
  ResultDisputeVerdict,
} from '@scm/contract'
import { uuidv7 } from '../matches/domain/uuidv7'
import { matchPosts } from './schema-matches'

/*
 * Disputed match results (ADR 0041). Shared match rows: each carries host_club_id and
 * guest_club_id, references its match through (match_id, host_club_id, guest_club_id) and
 * is visible to those two clubs only (drizzle/0044_result_disputes_rls.sql).
 *
 * - result_disputes: the current state of a match's dispute (one per match), a projection
 *   of its `result_dispute_*` events in match_events (rebuildable with foldResultDispute).
 * - result_dispute_decisions: append-only log of operator decisions, with the operator id
 *   and an internal note the clubs never see. A trigger refuses UPDATE even from the owner.
 *
 * UUIDv7 keys generated in code, text + CHECK built from the contract's Zod enums (parity
 * test), timestamptz in UTC.
 */

const v7 = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7())
const ts = (name: string) => timestamp(name, { withTimezone: true })
const list = (values: readonly string[]) => sql.raw(`(${values.map((v) => `'${v}'`).join(', ')})`)

/** A Zod enum's values as the non-empty tuple Drizzle's text enums want. */
const values = <T extends string>(e: { options: readonly T[] }) => e.options as [T, ...T[]]

export const RESULT_DISPUTE_STATUSES = values(ResultDisputeStatus)
export const RESULT_DISPUTE_VERDICTS = values(ResultDisputeVerdict)
export const RESULT_DECISION_REASONS_ALL = values(ResultDecisionReason)
export const RESULT_APPEAL_REASONS = values(ResultAppealReason)
const OUTCOMES = values(MatchOutcome)
const SIDES = ['host', 'guest'] as const

/** A claim: outcome, scores (only for played, both or neither) and when it was made. */
const claimCheck = (
  outcome: AnyPgColumn,
  hostScore: AnyPgColumn,
  guestScore: AnyPgColumn,
  at: AnyPgColumn,
) =>
  sql`(${outcome} is null) = (${at} is null)
    and coalesce(${outcome} in ${list(OUTCOMES)}, true)
    and (coalesce(${outcome}, '') = 'played' or (${hostScore} is null and ${guestScore} is null))
    and (${hostScore} is null) = (${guestScore} is null)
    and coalesce(${hostScore} between 0 and 99, true)
    and coalesce(${guestScore} between 0 and 99, true)`

export const resultDisputes = pgTable(
  'result_disputes',
  {
    id: v7(),
    matchId: uuid('match_id').notNull(),
    hostClubId: uuid('host_club_id').notNull(),
    guestClubId: uuid('guest_club_id').notNull(),
    status: text('status', { enum: RESULT_DISPUTE_STATUSES }).notNull(),
    openedAt: ts('opened_at').notNull(),
    hostClaimOutcome: text('host_claim_outcome', { enum: OUTCOMES }),
    hostClaimHostScore: smallint('host_claim_host_score'),
    hostClaimGuestScore: smallint('host_claim_guest_score'),
    hostClaimedAt: ts('host_claimed_at'),
    guestClaimOutcome: text('guest_claim_outcome', { enum: OUTCOMES }),
    guestClaimHostScore: smallint('guest_claim_host_score'),
    guestClaimGuestScore: smallint('guest_claim_guest_score'),
    guestClaimedAt: ts('guest_claimed_at'),
    /** The current decision (latest round); null while open or settled. */
    decisionRound: smallint('decision_round'),
    decisionVerdict: text('decision_verdict', { enum: RESULT_DISPUTE_VERDICTS }),
    decisionOutcome: text('decision_outcome', { enum: OUTCOMES }),
    decisionHostScore: smallint('decision_host_score'),
    decisionGuestScore: smallint('decision_guest_score'),
    decisionReason: text('decision_reason', { enum: RESULT_DECISION_REASONS_ALL }),
    decidedAt: ts('decided_at'),
    /** Round 1 only: the last moment to appeal. */
    appealClosesAt: ts('appeal_closes_at'),
    appealedBy: text('appealed_by', { enum: SIDES }),
    appealReason: text('appeal_reason', { enum: RESULT_APPEAL_REASONS }),
    appealedAt: ts('appealed_at'),
    settledAt: ts('settled_at'),
    finalizedAt: ts('finalized_at'),
    /** +1 per transition: equals the number of events of this dispute. */
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('result_disputes_match_key').on(t.matchId),
    foreignKey({
      name: 'result_disputes_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    // The operator queue: open and appealed disputes, oldest first.
    index('result_disputes_queue_idx')
      .on(t.status, t.openedAt)
      .where(sql`${t.status} in ('open', 'appealed')`),
    // The deadline sweeper: round-1 decisions whose appeal window passed.
    index('result_disputes_finalize_sweep_idx')
      .on(t.appealClosesAt)
      .where(sql`${t.status} = 'decided'`),
    check('result_disputes_status_ck', sql`${t.status} in ${list(RESULT_DISPUTE_STATUSES)}`),
    check(
      'result_disputes_host_claim_ck',
      claimCheck(t.hostClaimOutcome, t.hostClaimHostScore, t.hostClaimGuestScore, t.hostClaimedAt),
    ),
    check(
      'result_disputes_guest_claim_ck',
      claimCheck(
        t.guestClaimOutcome,
        t.guestClaimHostScore,
        t.guestClaimGuestScore,
        t.guestClaimedAt,
      ),
    ),
    check(
      'result_disputes_decision_ck',
      sql`(${t.decisionRound} is null) = (${t.decidedAt} is null)
        and (${t.decisionRound} is null) = (${t.decisionVerdict} is null)
        and (${t.decisionRound} is null) = (${t.decisionReason} is null)
        and coalesce(${t.decisionRound} in (1, 2), true)
        and coalesce(${t.decisionVerdict} in ${list(RESULT_DISPUTE_VERDICTS)}, true)
        and coalesce(${t.decisionReason} in ${list(RESULT_DECISION_REASONS_ALL)}, true)
        and (coalesce(${t.decisionVerdict}, '') = 'result') = (${t.decisionOutcome} is not null)
        and coalesce(${t.decisionOutcome} in ${list(OUTCOMES)}, true)
        and (coalesce(${t.decisionOutcome}, '') = 'played'
          or (${t.decisionHostScore} is null and ${t.decisionGuestScore} is null))
        and (${t.decisionHostScore} is null) = (${t.decisionGuestScore} is null)
        and coalesce(${t.decisionHostScore} between 0 and 99, true)
        and coalesce(${t.decisionGuestScore} between 0 and 99, true)`,
    ),
    check(
      'result_disputes_appeal_ck',
      sql`(${t.appealedBy} is null) = (${t.appealedAt} is null)
        and (${t.appealedBy} is null) = (${t.appealReason} is null)
        and coalesce(${t.appealedBy} in ${list(SIDES)}, true)
        and coalesce(${t.appealReason} in ${list(RESULT_APPEAL_REASONS)}, true)`,
    ),
    // The state machine, as far as columns can tell (ADR 0041).
    check(
      'result_disputes_state_ck',
      sql`case ${t.status}
        when 'open' then ${t.decisionRound} is null and ${t.appealedBy} is null
          and ${t.settledAt} is null and ${t.finalizedAt} is null
        when 'settled' then ${t.decisionRound} is null and ${t.settledAt} is not null
          and ${t.finalizedAt} is null
        when 'decided' then ${t.finalizedAt} is null and (
          (${t.decisionRound} = 1 and ${t.appealClosesAt} is not null and ${t.appealedBy} is null)
          or (${t.decisionRound} = 2 and ${t.appealedBy} is not null))
        when 'appealed' then ${t.decisionRound} = 1 and ${t.appealedBy} is not null
          and ${t.finalizedAt} is null
        when 'final' then ${t.decisionRound} is not null and ${t.finalizedAt} is not null
          and ${t.settledAt} is null
        else false end`,
    ),
    check(
      'result_disputes_appeal_window_ck',
      sql`(${t.appealClosesAt} is not null)
        = (${t.status} in ('decided', 'appealed') and coalesce(${t.decisionRound} = 1, false))`,
    ),
    check('result_disputes_version_ck', sql`${t.version} >= 1`),
  ],
)

/** Append-only. One row per operator decision (round 1, and round 2 after an appeal). */
export const resultDisputeDecisions = pgTable(
  'result_dispute_decisions',
  {
    id: v7(),
    disputeId: uuid('dispute_id').notNull(),
    matchId: uuid('match_id').notNull(),
    hostClubId: uuid('host_club_id').notNull(),
    guestClubId: uuid('guest_club_id').notNull(),
    round: smallint('round').notNull(),
    verdict: text('verdict', { enum: RESULT_DISPUTE_VERDICTS }).notNull(),
    outcome: text('outcome', { enum: OUTCOMES }),
    hostScore: smallint('host_score'),
    guestScore: smallint('guest_score'),
    reason: text('reason', { enum: RESULT_DECISION_REASONS_ALL }).notNull(),
    /** Internal; never shown to the clubs. */
    note: text('note'),
    operatorId: text('operator_id').notNull(),
    decidedAt: ts('decided_at').notNull(),
  },
  (t) => [
    unique('result_dispute_decisions_round_key').on(t.disputeId, t.round),
    foreignKey({
      name: 'result_dispute_decisions_dispute_fk',
      columns: [t.disputeId],
      foreignColumns: [resultDisputes.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'result_dispute_decisions_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check('result_dispute_decisions_round_ck', sql`${t.round} in (1, 2)`),
    check(
      'result_dispute_decisions_verdict_ck',
      sql`${t.verdict} in ${list(RESULT_DISPUTE_VERDICTS)}
        and (${t.verdict} = 'result') = (${t.outcome} is not null)
        and coalesce(${t.outcome} in ${list(OUTCOMES)}, true)
        and (coalesce(${t.outcome}, '') = 'played' or (${t.hostScore} is null and ${t.guestScore} is null))
        and (${t.hostScore} is null) = (${t.guestScore} is null)
        and coalesce(${t.hostScore} between 0 and 99, true)
        and coalesce(${t.guestScore} between 0 and 99, true)`,
    ),
    check(
      'result_dispute_decisions_reason_ck',
      sql`${t.reason} in ${list(RESULT_DECISION_REASONS_ALL)}`,
    ),
    check(
      'result_dispute_decisions_note_ck',
      sql`${t.note} is null or char_length(${t.note}) between 1 and 1000`,
    ),
    check(
      'result_dispute_decisions_operator_ck',
      sql`char_length(${t.operatorId}) between 1 and 100`,
    ),
  ],
)

/** Rows shared by exactly the two clubs of a match (RLS: host or guest). */
export const RESULT_DISPUTE_SHARED_TABLES = ['result_disputes', 'result_dispute_decisions'] as const
