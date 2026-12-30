import { and, eq, inArray, notInArray, sql } from 'drizzle-orm'
import type { Tx } from '../db/client'
import { fundTransactions, matchPayments, paymentRecords, paymentRequests } from '../db/schema'

/*
 * What a person paid to clubs, when their account goes (ADR 0069). The money was the club's, so the amount, the
 * date and what it was for stay; everything that says who paid goes. This crosses clubs, also ones the person
 * has left, so it finds them by the person (the `*_forget_read` policies) and then writes inside each club.
 * Not exported from the package: only the deletion of an account calls it.
 */

/** Dues and match fees nobody has settled yet. */
const OPEN_MATCH_PAYMENT = ['pending', 'overdue'] as const

/** As scm_app without a user or a club: it reads the payments of this one person and nothing else. */
async function readAsForgotten(tx: Tx, userId: string) {
  await tx.execute(sql`set local role scm_app`)
  await tx.execute(
    sql`select set_config('app.user_id', '', true), set_config('app.club_id', '', true), set_config('app.forget_user', ${userId}, true)`,
  )
}

async function done(tx: Tx) {
  await tx.execute(
    sql`select set_config('app.club_id', '', true), set_config('app.forget_user', '', true)`,
  )
  await tx.execute(sql`reset role`)
}

/** What all clubs together still expect from the person, in VND. Starts and ends as the service login. */
export async function openDebts(tx: Tx, userId: string): Promise<number> {
  await readAsForgotten(tx, userId)
  const [dues] = await tx
    .select({ sum: sql<string>`coalesce(sum(${paymentRecords.amount}), 0)` })
    .from(paymentRecords)
    .where(and(eq(paymentRecords.userId, userId), eq(paymentRecords.status, 'unpaid')))
  const [fees] = await tx
    .select({ sum: sql<string>`coalesce(sum(${matchPayments.amount}), 0)` })
    .from(matchPayments)
    .where(
      and(eq(matchPayments.userId, userId), inArray(matchPayments.status, [...OPEN_MATCH_PAYMENT])),
    )
  await done(tx)
  return Number(dues!.sum) + Number(fees!.sum)
}

/** Takes the person out of every payment they made. Starts and ends as the service login. */
export async function forgetPayer(tx: Tx, userId: string): Promise<void> {
  await readAsForgotten(tx, userId)
  const clubs = new Set<string>()
  for (const [table, person] of [
    [fundTransactions, fundTransactions.memberId],
    [matchPayments, matchPayments.userId],
    [paymentRequests, paymentRequests.targetUserId],
    [paymentRecords, paymentRecords.userId],
  ] as const) {
    const rows = await tx
      .selectDistinct({ clubId: table.clubId })
      .from(table)
      .where(eq(person, userId))
    for (const r of rows) clubs.add(r.clubId)
  }
  for (const clubId of [...clubs].sort()) {
    await tx.execute(sql`select set_config('app.club_id', ${clubId}, true)`)
    await forgetInClub(tx, clubId, userId)
  }
  await done(tx)
}

async function forgetInClub(tx: Tx, clubId: string, userId: string) {
  // Open debts go with the person: nobody is left to pay them, and no money came in.
  await tx
    .delete(paymentRecords)
    .where(
      and(
        eq(paymentRecords.clubId, clubId),
        eq(paymentRecords.userId, userId),
        eq(paymentRecords.status, 'unpaid'),
      ),
    )
  await tx
    .delete(matchPayments)
    .where(
      and(
        eq(matchPayments.clubId, clubId),
        eq(matchPayments.userId, userId),
        inArray(matchPayments.status, [...OPEN_MATCH_PAYMENT]),
      ),
    )

  // The ledger's words stay only where they are the name of something for the whole club: a collection of dues
  // or a match. A fine's reason and an admin's note were written about this person.
  const shared = tx
    .select({ id: sql<string>`${paymentRecords.transactionId}` })
    .from(paymentRecords)
    .innerJoin(
      paymentRequests,
      and(
        eq(paymentRequests.id, paymentRecords.requestId),
        eq(paymentRequests.clubId, paymentRecords.clubId),
      ),
    )
    .where(
      and(
        eq(paymentRecords.clubId, clubId),
        eq(paymentRecords.userId, userId),
        eq(paymentRecords.status, 'paid'),
        eq(paymentRequests.type, 'monthly'),
      ),
    )
    .unionAll(
      tx
        .select({ id: sql<string>`${matchPayments.transactionId}` })
        .from(matchPayments)
        .where(
          and(
            eq(matchPayments.clubId, clubId),
            eq(matchPayments.userId, userId),
            eq(matchPayments.status, 'paid'),
          ),
        ),
    )
  await tx
    .update(fundTransactions)
    .set({ reason: null })
    .where(
      and(
        eq(fundTransactions.clubId, clubId),
        eq(fundTransactions.memberId, userId),
        notInArray(fundTransactions.id, shared),
      ),
    )
  await tx
    .update(fundTransactions)
    .set({ memberId: null })
    .where(and(eq(fundTransactions.clubId, clubId), eq(fundTransactions.memberId, userId)))

  await tx
    .update(paymentRequests)
    .set({ title: '', targetUserId: null })
    .where(and(eq(paymentRequests.clubId, clubId), eq(paymentRequests.targetUserId, userId)))
  await tx
    .update(paymentRecords)
    .set({ userId: null })
    .where(and(eq(paymentRecords.clubId, clubId), eq(paymentRecords.userId, userId)))
  await tx
    .update(matchPayments)
    .set({ userId: null, reference: null, adminNote: null })
    .where(and(eq(matchPayments.clubId, clubId), eq(matchPayments.userId, userId)))
}
