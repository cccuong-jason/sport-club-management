import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { withClub, type Database } from '../db/client'
import { fundTransactions, paymentRecords, paymentRequests, users } from '../db/schema'
import { DomainError, type ClubContext } from '../domain/context'
import { assertId, assertVnd, notFound, requireAdmin, todayInVietnam } from './guards'
import { activeMemberIds, assertActiveMembers } from './members'

export type FundTransactionType = (typeof fundTransactions.$inferSelect)['type']
export type PaymentRequestType = (typeof paymentRequests.$inferSelect)['type']
export type PaymentRecordStatus = (typeof paymentRecords.$inferSelect)['status']

export type FundTransaction = {
  id: string
  type: FundTransactionType
  amount: number
  occurredOn: string
  category: string | null
  reason: string | null
  memberId: string | null
  memberName: string | null
}

export type FundSummary = {
  balance: number
  totalIn: number
  totalOut: number
  topContributors: Array<{ userId: string; name: string; total: number }>
}

export type PaymentRecordView = {
  id: string
  /** Null, like the name, for a former member who deleted their account (ADR 0069). */
  userId: string | null
  name: string | null
  amount: number
  status: PaymentRecordStatus
  paidAt: Date | null
}

export type PaymentRequestView = {
  id: string
  type: PaymentRequestType
  /** Empty for a fine of somebody who deleted their account: the reason was about them. */
  title: string
  amount: number
  dueDate: string | null
  status: 'active' | 'closed'
  createdAt: Date
  records: PaymentRecordView[]
}

/** bigint sums come back as strings; convert with a safe-integer guard. */
const toVnd = (v: string | number | null | undefined) => {
  const n = Number(v ?? 0)
  if (!Number.isSafeInteger(n)) throw new RangeError('VND amount exceeds safe integer range')
  return n
}

// ---- Ledger ------------------------------------------------------------------

export async function addTransaction(
  db: Database,
  ctx: ClubContext,
  input: {
    type: FundTransactionType
    amount: number
    occurredOn?: string
    category?: string | null
    reason?: string | null
    memberId?: string | null
  },
): Promise<{ id: string }> {
  requireAdmin(ctx)
  const amount = assertVnd(input.amount)
  const memberId = input.memberId ? assertId(input.memberId, 'Member') : null
  return withClub(db, ctx, async (tx) => {
    if (memberId) await assertActiveMembers(tx, ctx.clubId, [memberId])
    const [row] = await tx
      .insert(fundTransactions)
      .values({
        clubId: ctx.clubId,
        type: input.type,
        amount,
        occurredOn: input.occurredOn ?? todayInVietnam(),
        category: input.category?.trim() || null,
        reason: input.reason?.trim() || null,
        memberId,
        createdBy: ctx.userId,
      })
      .returning({ id: fundTransactions.id })
    return row!
  })
}

export async function listTransactions(
  db: Database,
  ctx: ClubContext,
  opts: { limit?: number } = {},
): Promise<FundTransaction[]> {
  return withClub(db, ctx, (tx) =>
    tx
      .select({
        id: fundTransactions.id,
        type: fundTransactions.type,
        amount: fundTransactions.amount,
        occurredOn: fundTransactions.occurredOn,
        category: fundTransactions.category,
        reason: fundTransactions.reason,
        memberId: fundTransactions.memberId,
        memberName: users.name,
      })
      .from(fundTransactions)
      .leftJoin(users, eq(users.id, fundTransactions.memberId))
      .where(eq(fundTransactions.clubId, ctx.clubId))
      .orderBy(desc(fundTransactions.occurredOn), desc(fundTransactions.createdAt))
      .limit(Math.min(opts.limit ?? 50, 500)),
  )
}

export async function fundSummary(db: Database, ctx: ClubContext): Promise<FundSummary> {
  return withClub(db, ctx, async (tx) => {
    const [totals] = await tx
      .select({
        totalIn: sql<string>`coalesce(sum(${fundTransactions.amount}) filter (where ${fundTransactions.type} = 'contribution'), 0)`,
        totalOut: sql<string>`coalesce(sum(${fundTransactions.amount}) filter (where ${fundTransactions.type} = 'expense'), 0)`,
      })
      .from(fundTransactions)
      .where(eq(fundTransactions.clubId, ctx.clubId))
    const top = await tx
      .select({
        userId: fundTransactions.memberId,
        name: users.name,
        total: sql<string>`sum(${fundTransactions.amount})`,
      })
      .from(fundTransactions)
      .innerJoin(users, eq(users.id, fundTransactions.memberId))
      .where(
        and(eq(fundTransactions.clubId, ctx.clubId), eq(fundTransactions.type, 'contribution')),
      )
      .groupBy(fundTransactions.memberId, users.name)
      .orderBy(desc(sql`sum(${fundTransactions.amount})`))
      .limit(5)
    const totalIn = toVnd(totals?.totalIn)
    const totalOut = toVnd(totals?.totalOut)
    return {
      balance: totalIn - totalOut,
      totalIn,
      totalOut,
      topContributors: top.map((t) => ({ userId: t.userId!, name: t.name, total: toVnd(t.total) })),
    }
  })
}

// ---- Dues and fines ------------------------------------------------------------

/** Monthly dues: one request and one unpaid record per active member, in one transaction. */
export async function createMonthlyFund(
  db: Database,
  ctx: ClubContext,
  input: { title: string; amount: number; dueDate?: string | null },
): Promise<{ requestId: string; members: number }> {
  requireAdmin(ctx)
  const amount = assertVnd(input.amount)
  const title = input.title.trim()
  if (!title) throw new DomainError('validation_failed', 'Title is required')
  return withClub(db, ctx, async (tx) => {
    const members = await activeMemberIds(tx, ctx.clubId)
    const [req] = await tx
      .insert(paymentRequests)
      .values({
        clubId: ctx.clubId,
        type: 'monthly',
        title,
        amount,
        dueDate: input.dueDate ?? null,
        createdBy: ctx.userId,
      })
      .returning({ id: paymentRequests.id })
    if (members.length > 0) {
      await tx
        .insert(paymentRecords)
        .values(
          members.map((userId) => ({ clubId: ctx.clubId, requestId: req!.id, userId, amount })),
        )
    }
    return { requestId: req!.id, members: members.length }
  })
}

/** A fine for one member. Due in 7 days unless a date is given. */
export async function assignPenalty(
  db: Database,
  ctx: ClubContext,
  input: { userId: string; amount: number; reason: string; dueDate?: string | null },
): Promise<{ requestId: string; recordId: string }> {
  requireAdmin(ctx)
  const amount = assertVnd(input.amount)
  const userId = assertId(input.userId, 'Member')
  const reason = input.reason.trim()
  if (!reason) throw new DomainError('validation_failed', 'Reason is required')
  const due = input.dueDate ?? todayInVietnam(new Date(Date.now() + 7 * 86_400_000))
  return withClub(db, ctx, async (tx) => {
    await assertActiveMembers(tx, ctx.clubId, [userId])
    const [req] = await tx
      .insert(paymentRequests)
      .values({
        clubId: ctx.clubId,
        type: 'penalty',
        title: reason,
        amount,
        dueDate: due,
        targetUserId: userId,
        createdBy: ctx.userId,
      })
      .returning({ id: paymentRequests.id })
    const [rec] = await tx
      .insert(paymentRecords)
      .values({ clubId: ctx.clubId, requestId: req!.id, userId, amount })
      .returning({ id: paymentRecords.id })
    return { requestId: req!.id, recordId: rec!.id }
  })
}

/**
 * Marks a due or fine as paid: writes the ledger entry and settles the record
 * in one transaction. A record can be settled once.
 */
export async function markRecordPaid(
  db: Database,
  ctx: ClubContext,
  recordId: string,
): Promise<{ transactionId: string }> {
  requireAdmin(ctx)
  const id = assertId(recordId, 'Payment record')
  return withClub(db, ctx, async (tx) => {
    const [rec] = await tx
      .select({
        userId: paymentRecords.userId,
        amount: paymentRecords.amount,
        status: paymentRecords.status,
        type: paymentRequests.type,
        title: paymentRequests.title,
      })
      .from(paymentRecords)
      .innerJoin(
        paymentRequests,
        and(
          eq(paymentRequests.id, paymentRecords.requestId),
          eq(paymentRequests.clubId, paymentRecords.clubId),
        ),
      )
      .where(and(eq(paymentRecords.clubId, ctx.clubId), eq(paymentRecords.id, id)))
      .for('update', { of: paymentRecords })
    if (!rec) throw notFound('Payment record')
    if (rec.status !== 'unpaid')
      throw new DomainError('conflict', `Record is already ${rec.status}`)
    const [t] = await tx
      .insert(fundTransactions)
      .values({
        clubId: ctx.clubId,
        type: 'contribution',
        amount: rec.amount,
        occurredOn: todayInVietnam(),
        category: rec.type,
        reason: rec.title,
        memberId: rec.userId,
        createdBy: ctx.userId,
      })
      .returning({ id: fundTransactions.id })
    await tx
      .update(paymentRecords)
      .set({ status: 'paid', paidAt: new Date(), transactionId: t!.id })
      .where(and(eq(paymentRecords.clubId, ctx.clubId), eq(paymentRecords.id, id)))
    return { transactionId: t!.id }
  })
}

export async function waiveRecord(db: Database, ctx: ClubContext, recordId: string) {
  requireAdmin(ctx)
  const id = assertId(recordId, 'Payment record')
  await withClub(db, ctx, async (tx) => {
    const r = await tx
      .update(paymentRecords)
      .set({ status: 'waived' })
      .where(
        and(
          eq(paymentRecords.clubId, ctx.clubId),
          eq(paymentRecords.id, id),
          eq(paymentRecords.status, 'unpaid'),
        ),
      )
      .returning({ id: paymentRecords.id })
    if (r.length === 0) throw notFound('Unpaid payment record')
  })
}

/** Requests of one type with their records, in two queries (no N+1). */
export async function listPaymentRequests(
  db: Database,
  ctx: ClubContext,
  type: PaymentRequestType,
  opts: { limit?: number } = {},
): Promise<PaymentRequestView[]> {
  return withClub(db, ctx, async (tx) => {
    const reqs = await tx
      .select({
        id: paymentRequests.id,
        type: paymentRequests.type,
        title: paymentRequests.title,
        amount: paymentRequests.amount,
        dueDate: paymentRequests.dueDate,
        status: paymentRequests.status,
        createdAt: paymentRequests.createdAt,
      })
      .from(paymentRequests)
      .where(and(eq(paymentRequests.clubId, ctx.clubId), eq(paymentRequests.type, type)))
      .orderBy(desc(paymentRequests.createdAt))
      .limit(Math.min(opts.limit ?? 50, 200))
    if (reqs.length === 0) return []
    const recs = await tx
      .select({
        id: paymentRecords.id,
        requestId: paymentRecords.requestId,
        userId: paymentRecords.userId,
        name: users.name,
        amount: paymentRecords.amount,
        status: paymentRecords.status,
        paidAt: paymentRecords.paidAt,
      })
      .from(paymentRecords)
      .leftJoin(users, eq(users.id, paymentRecords.userId))
      .where(
        and(
          eq(paymentRecords.clubId, ctx.clubId),
          inArray(
            paymentRecords.requestId,
            reqs.map((r) => r.id),
          ),
        ),
      )
      .orderBy(asc(users.name), asc(paymentRecords.id))
    const byReq = new Map<string, PaymentRecordView[]>()
    for (const { requestId, ...r } of recs) {
      byReq.set(requestId, [...(byReq.get(requestId) ?? []), r])
    }
    return reqs.map((r) => ({ ...r, records: byReq.get(r.id) ?? [] }))
  })
}

/** The acting member's unpaid dues and fines in this club. */
export async function myOpenDues(db: Database, ctx: ClubContext) {
  return withClub(db, ctx, (tx) =>
    tx
      .select({
        recordId: paymentRecords.id,
        type: paymentRequests.type,
        title: paymentRequests.title,
        amount: paymentRecords.amount,
        dueDate: paymentRequests.dueDate,
      })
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
          eq(paymentRecords.clubId, ctx.clubId),
          eq(paymentRecords.userId, ctx.userId),
          eq(paymentRecords.status, 'unpaid'),
        ),
      )
      .orderBy(asc(paymentRequests.dueDate)),
  )
}
