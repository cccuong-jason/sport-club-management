import type { Tx } from '../../db/client'
import type { settlementObligations } from '../../db/schema-settlement'
import { publishEvent } from '../repository/outbox'

/*
 * Settlement -> domain events (ADR 0031). Runs in the transaction that records
 * the transition, as the match's host club (scm_app): both clubs are the
 * audience, so the RLS insert check holds.
 */

type ObligationRow = Pick<
  typeof settlementObligations.$inferSelect,
  | 'id'
  | 'matchId'
  | 'hostClubId'
  | 'guestClubId'
  | 'debtorClubId'
  | 'creditorClubId'
  | 'amount'
  | 'dueAt'
>

/** An obligation became overdue. It happens once per obligation (overdue_at is never cleared). */
export async function publishObligationOverdue(tx: Tx, o: ObligationRow, overdueAt: Date) {
  await publishEvent(tx, {
    code: 'settlement.obligation_overdue',
    params: {
      obligationId: o.id,
      matchId: o.matchId,
      hostClubId: o.hostClubId,
      guestClubId: o.guestClubId,
      debtorClubId: o.debtorClubId,
      creditorClubId: o.creditorClubId,
      amount: o.amount,
      dueAt: o.dueAt.toISOString(),
      overdueAt: overdueAt.toISOString(),
    },
    audienceClubIds: [o.hostClubId, o.guestClubId],
    subject: { type: 'obligation', id: o.id },
    dedupeKey: `settlement.obligation_overdue:${o.id}`,
    occurredAt: overdueAt,
    actorUserId: null,
  })
}
