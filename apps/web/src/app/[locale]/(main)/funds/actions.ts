'use server'

import { revalidatePath } from 'next/cache'
import {
  DomainError,
  addTransaction as addTransactionRepo,
  assignPenalty as assignPenaltyRepo,
  createMonthlyFund as createMonthlyFundRepo,
  listPaymentRequests,
  markRecordPaid,
  parseVnd,
  waiveRecord,
} from '@scm/core'
import { clubAction, str } from '@/lib/server/action'
import { notify } from '@/lib/server/notify'

function amountOf(formData: FormData) {
  const n = parseVnd(str(formData, 'amount'))
  if (n === null) throw new DomainError('validation_failed', 'Invalid amount')
  return n
}

export async function addTransaction(formData: FormData) {
  const r = await clubAction(
    (db, ctx) =>
      addTransactionRepo(db, ctx, {
        type: str(formData, 'type') === 'expense' ? 'expense' : 'contribution',
        amount: amountOf(formData),
        occurredOn: str(formData, 'date') || undefined,
        category: str(formData, 'category') || null,
        reason: str(formData, 'reason') || null,
        memberId: str(formData, 'memberId') || null,
      }),
    { success: 'fundsTransactionAdded', validation_failed: 'fundsAmountInvalid' },
  )
  revalidatePath('/funds')
  return r
}

export async function createMonthlyFund(formData: FormData) {
  const r = await clubAction(
    async (db, ctx) => {
      const amount = amountOf(formData)
      const title = str(formData, 'title')
      await createMonthlyFundRepo(db, ctx, {
        title,
        amount,
        dueDate: str(formData, 'dueDate') || null,
      })
      await notify(db, ctx, {
        to: 'members',
        messageKey: 'fundsMonthlyCreated',
        params: { title, amount },
        link: '/funds',
      })
    },
    { success: 'fundsMonthlyCreated', validation_failed: 'fundsAmountInvalid' },
  )
  revalidatePath('/funds')
  return r
}

export async function assignPenalty(formData: FormData) {
  const r = await clubAction(
    async (db, ctx) => {
      const amount = amountOf(formData)
      const userId = str(formData, 'userId')
      const reason = str(formData, 'reason')
      await assignPenaltyRepo(db, ctx, {
        userId,
        amount,
        reason,
        dueDate: str(formData, 'dueDate') || null,
      })
      await notify(db, ctx, {
        to: [userId],
        type: 'warning',
        messageKey: 'fundsPenaltyAssigned',
        params: { amount, reason },
        link: '/funds',
      })
    },
    { success: 'fundsPenaltyAssigned', validation_failed: 'fundsPenaltyInvalid' },
  )
  revalidatePath('/funds')
  return r
}

/** Ledger entry and record update in one transaction (see core markRecordPaid). */
export async function markRecordAsPaid(recordId: string) {
  const r = await clubAction((db, ctx) => markRecordPaid(db, ctx, recordId), {
    success: 'fundsMarkedPaid',
    conflict: 'fundsAlreadyHandled',
  })
  revalidatePath('/funds')
  return r
}

export async function waive(recordId: string) {
  const r = await clubAction((db, ctx) => waiveRecord(db, ctx, recordId), {
    success: 'fundsWaived',
  })
  revalidatePath('/funds')
  return r
}

/** Reminds only this request's unpaid members, inside the active club. */
export async function sendReminders(requestId: string) {
  return clubAction(
    async (db, ctx) => {
      if (ctx.role !== 'admin') throw new DomainError('forbidden', 'admin only')
      const all = [
        ...(await listPaymentRequests(db, ctx, 'monthly')),
        ...(await listPaymentRequests(db, ctx, 'penalty')),
      ]
      const req = all.find((x) => x.id === requestId)
      if (!req) throw new DomainError('not_found', 'request')
      const unpaid = req.records.flatMap((r) =>
        r.status === 'unpaid' && r.userId ? [r.userId] : [],
      )
      if (unpaid.length === 0) throw new DomainError('conflict', 'nobody to remind')
      await notify(db, ctx, {
        to: unpaid,
        type: 'warning',
        messageKey: 'fundsReminder',
        params: { title: req.title, amount: req.amount },
        link: '/funds',
      })
    },
    { success: 'fundsRemindersSent', conflict: 'fundsNobodyToRemind' },
  )
}
