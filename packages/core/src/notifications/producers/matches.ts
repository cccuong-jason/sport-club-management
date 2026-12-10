import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { deposits, type matchPosts } from '../../db/schema-matches'
import { publishEvent } from '../repository/outbox'

/*
 * Matches -> domain events. Each function is one line at its call site in the
 * matches repository and runs in that transaction, so an event exists exactly
 * when the state change commits.
 */

type MatchRow = Pick<
  typeof matchPosts.$inferSelect,
  'id' | 'clubId' | 'guestClubId' | 'venueId' | 'venueName' | 'startsAt' | 'endsAt' | 'depositDueAt'
>

const iso = (d: Date) => d.toISOString()

function parties(m: MatchRow) {
  return {
    matchId: m.id,
    hostClubId: m.clubId,
    guestClubId: m.guestClubId!,
    venueName: m.venueName,
    startsAt: iso(m.startsAt),
    endsAt: iso(m.endsAt),
  }
}

const audience = (m: MatchRow) => [m.clubId, ...(m.guestClubId ? [m.guestClubId] : [])]

/** After a guest accepted: both clubs hear about it; deposit reminders are scheduled. */
export async function publishMatchAccepted(
  tx: Tx,
  m: MatchRow,
  payerSides: readonly ('host' | 'guest')[],
  now: Date,
) {
  await publishEvent(tx, {
    code: 'match.accepted',
    params: {
      ...parties(m),
      venueId: m.venueId,
      depositPayerClubIds: payerSides.map((s) => (s === 'host' ? m.clubId : m.guestClubId!)),
      depositDueAt: m.depositDueAt ? iso(m.depositDueAt) : null,
    },
    audienceClubIds: audience(m),
    subject: { type: 'match', id: m.id },
    dedupeKey: `match.accepted:${m.id}`,
    occurredAt: now,
  })
}

/** After a deposit was marked paid (by the payee or by bank reconciliation). */
export async function publishDepositPaid(tx: Tx, m: MatchRow, depositId: string, paidAt: Date) {
  const [d] = await tx
    .select({ payer: deposits.payerClubId, payee: deposits.payeeClubId, status: deposits.status })
    .from(deposits)
    .where(and(eq(deposits.id, depositId), eq(deposits.matchId, m.id)))
  if (!d || d.status !== 'paid') return
  await publishEvent(tx, {
    code: 'match.deposit_paid',
    params: {
      ...parties(m),
      depositId,
      payerClubId: d.payer,
      payeeClubId: d.payee,
      paidAt: iso(paidAt),
    },
    audienceClubIds: audience(m),
    subject: { type: 'match', id: m.id },
    dedupeKey: `match.deposit_paid:${depositId}`,
    occurredAt: paidAt,
  })
}

type Terminal =
  | 'played'
  | 'no_show_host'
  | 'no_show_guest'
  | 'cancelled_by_host'
  | 'cancelled_by_guest'
  | 'expired'
  | 'voided'

/** After a match reached a terminal status: cancelled, expired or result confirmed. */
export async function publishMatchClosed(
  tx: Tx,
  m: MatchRow,
  terminal: Terminal,
  lateCancel: boolean,
  now: Date,
  result?: { hostScore: number | null; guestScore: number | null },
  disputeId?: string,
) {
  const base = {
    audienceClubIds: audience(m),
    subject: { type: 'match' as const, id: m.id },
    // A match ends once; every terminal event shares one key.
    dedupeKey: `match.closed:${m.id}`,
    occurredAt: now,
  }
  switch (terminal) {
    case 'cancelled_by_host':
    case 'cancelled_by_guest':
      // A draft or open post withdrawn by its own host concerns nobody else.
      if (!m.guestClubId) return
      await publishEvent(tx, {
        ...base,
        code: 'match.cancelled',
        params: {
          ...parties(m),
          cancelledByClubId: terminal === 'cancelled_by_host' ? m.clubId : m.guestClubId!,
          lateCancel,
        },
      })
      return
    case 'expired':
      await publishEvent(tx, {
        ...base,
        code: 'match.expired',
        params: { ...parties(m), guestClubId: m.guestClubId },
      })
      return
    case 'voided':
      // Only an operator's final decision voids a match (ADR 0041).
      if (!disputeId) throw new Error('A voided match needs its dispute')
      await publishEvent(tx, {
        ...base,
        code: 'match.voided',
        params: { ...parties(m), disputeId },
      })
      return
    default:
      await publishEvent(tx, {
        ...base,
        code: 'match.result_confirmed',
        params: {
          ...parties(m),
          outcome: terminal,
          hostScore: result?.hostScore ?? null,
          guestScore: result?.guestScore ?? null,
        },
      })
  }
}

type DisputeDecisionEvent = {
  disputeId: string
  round: 1 | 2
  verdict: 'result' | 'void'
  outcome: 'played' | 'no_show_host' | 'no_show_guest' | null
  hostScore: number | null
  guestScore: number | null
  reason: string
  appealClosesAt: Date | null
}

/** An operator decided a disputed result (ADR 0041): both clubs' admins hear it. */
export async function publishResultDisputeDecided(
  tx: Tx,
  m: MatchRow,
  d: DisputeDecisionEvent,
  now: Date,
) {
  await publishEvent(tx, {
    code: 'match.result_dispute_decided',
    params: {
      ...parties(m),
      disputeId: d.disputeId,
      round: d.round,
      verdict: d.verdict,
      outcome: d.outcome,
      hostScore: d.hostScore,
      guestScore: d.guestScore,
      reason: d.reason,
      appealClosesAt: d.appealClosesAt ? iso(d.appealClosesAt) : null,
    },
    audienceClubIds: audience(m),
    subject: { type: 'match', id: m.id },
    dedupeKey: `match.result_dispute_decided:${d.disputeId}:${d.round}`,
    occurredAt: now,
  })
}

/** A club appealed the decision (ADR 0041). */
export async function publishResultDisputeAppealed(
  tx: Tx,
  m: MatchRow,
  a: { disputeId: string; appealedByClubId: string; reason: string; actorUserId: string | null },
  now: Date,
) {
  await publishEvent(tx, {
    code: 'match.result_dispute_appealed',
    params: {
      ...parties(m),
      disputeId: a.disputeId,
      appealedByClubId: a.appealedByClubId,
      reason: a.reason,
    },
    audienceClubIds: audience(m),
    subject: { type: 'match', id: m.id },
    dedupeKey: `match.result_dispute_appealed:${a.disputeId}`,
    occurredAt: now,
    actorUserId: a.actorUserId,
  })
}
