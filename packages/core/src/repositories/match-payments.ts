import { and, asc, eq, sql } from 'drizzle-orm'
import { withClub, type Database, type Tx } from '../db/client'
import { events, fundTransactions, matchPayments, users } from '../db/schema'
import { DomainError, type ClubContext } from '../domain/context'
import { assertId, assertVnd, notFound, requireAdmin, todayInVietnam } from './guards'

export type MatchPaymentStatus = (typeof matchPayments.$inferSelect)['status']

export type MatchPaymentView = {
  id: string
  /** Null, like the name, for a former member who deleted their account (ADR 0069). */
  userId: string | null
  name: string | null
  amount: number
  status: MatchPaymentStatus
  reference: string | null
  adminNote: string | null
  requestedAt: Date | null
  confirmedAt: Date | null
}

async function getMatch(tx: Tx, clubId: string, matchId: string) {
  const [m] = await tx
    .select({ type: events.type, title: events.title, matchFee: events.matchFee })
    .from(events)
    .where(and(eq(events.clubId, clubId), eq(events.id, matchId)))
  if (!m) throw notFound('Match')
  if (m.type !== 'match') throw new DomainError('validation_failed', 'Not a match')
  return m
}

/** The acting member reports that they paid the match fee. Pending until an admin confirms. */
export async function reportMatchPayment(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  input: { amount: number; reference?: string | null },
) {
  const id = assertId(matchId, 'Match')
  const amount = assertVnd(input.amount)
  await withClub(db, ctx, async (tx) => {
    await getMatch(tx, ctx.clubId, id)
    const reference = input.reference?.trim() || null
    const [row] = await tx
      .insert(matchPayments)
      .values({
        clubId: ctx.clubId,
        matchId: id,
        userId: ctx.userId,
        amount,
        reference,
        status: 'pending',
        requestedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [matchPayments.matchId, matchPayments.userId],
        set: { amount, reference, status: 'pending', requestedAt: new Date(), adminNote: null },
        setWhere: sql`${matchPayments.status} <> 'paid'`,
      })
      .returning({ id: matchPayments.id })
    if (!row) throw new DomainError('conflict', 'Payment already confirmed')
  })
}

/**
 * Confirms a pending payment: ledger entry and status change in one
 * transaction, with the row locked so a double click cannot pay twice.
 */
export async function confirmMatchPayment(
  db: Database,
  ctx: ClubContext,
  paymentId: string,
): Promise<{ transactionId: string }> {
  requireAdmin(ctx)
  const id = assertId(paymentId, 'Payment')
  return withClub(db, ctx, async (tx) => {
    const [p] = await tx
      .select({
        userId: matchPayments.userId,
        amount: matchPayments.amount,
        status: matchPayments.status,
        title: events.title,
      })
      .from(matchPayments)
      .innerJoin(
        events,
        and(eq(events.id, matchPayments.matchId), eq(events.clubId, matchPayments.clubId)),
      )
      .where(and(eq(matchPayments.clubId, ctx.clubId), eq(matchPayments.id, id)))
      .for('update', { of: matchPayments })
    if (!p) throw notFound('Payment')
    if (p.status !== 'pending') throw new DomainError('conflict', `Payment is ${p.status}`)
    const [t] = await tx
      .insert(fundTransactions)
      .values({
        clubId: ctx.clubId,
        type: 'contribution',
        amount: p.amount,
        occurredOn: todayInVietnam(),
        category: 'match_fee',
        reason: p.title,
        memberId: p.userId,
        createdBy: ctx.userId,
      })
      .returning({ id: fundTransactions.id })
    await tx
      .update(matchPayments)
      .set({
        status: 'paid',
        confirmedAt: new Date(),
        confirmedBy: ctx.userId,
        transactionId: t!.id,
      })
      .where(and(eq(matchPayments.clubId, ctx.clubId), eq(matchPayments.id, id)))
    return { transactionId: t!.id }
  })
}

export async function rejectMatchPayment(
  db: Database,
  ctx: ClubContext,
  paymentId: string,
  note?: string | null,
) {
  requireAdmin(ctx)
  const id = assertId(paymentId, 'Payment')
  await withClub(db, ctx, async (tx) => {
    const r = await tx
      .update(matchPayments)
      .set({ status: 'rejected', adminNote: note?.trim() || null, confirmedBy: ctx.userId })
      .where(
        and(
          eq(matchPayments.clubId, ctx.clubId),
          eq(matchPayments.id, id),
          eq(matchPayments.status, 'pending'),
        ),
      )
      .returning({ id: matchPayments.id })
    if (r.length === 0) throw notFound('Pending payment')
  })
}

export async function listMatchPayments(
  db: Database,
  ctx: ClubContext,
  matchId: string,
): Promise<{ match: { title: string; matchFee: number | null }; payments: MatchPaymentView[] }> {
  const id = assertId(matchId, 'Match')
  return withClub(db, ctx, async (tx) => {
    const m = await getMatch(tx, ctx.clubId, id)
    const payments = await tx
      .select({
        id: matchPayments.id,
        userId: matchPayments.userId,
        name: users.name,
        amount: matchPayments.amount,
        status: matchPayments.status,
        reference: matchPayments.reference,
        adminNote: matchPayments.adminNote,
        requestedAt: matchPayments.requestedAt,
        confirmedAt: matchPayments.confirmedAt,
      })
      .from(matchPayments)
      .leftJoin(users, eq(users.id, matchPayments.userId))
      .where(and(eq(matchPayments.clubId, ctx.clubId), eq(matchPayments.matchId, id)))
      .orderBy(asc(users.name), asc(matchPayments.id))
    return { match: { title: m.title, matchFee: m.matchFee }, payments }
  })
}
