'use server'

import { revalidatePath } from 'next/cache'
import {
  DomainError,
  addTransaction as addTransactionRepo,
  assignPenalty as assignPenaltyRepo,
  createMonthlyFund as createMonthlyFundRepo,
  listPaymentRequests,
  markRecordPaid,
  notify,
  parseVnd,
  waiveRecord,
} from '@scm/core'
import { formatVnd } from '@/lib/format'
import { clubAction, str } from '@/lib/server/action'

function amountOf(formData: FormData) {
  const n = parseVnd(str(formData, 'amount'))
  if (n === null) throw new DomainError('validation_failed', 'Invalid amount')
  return n
}

const AMOUNT_MSG = 'Số tiền phải là số nguyên dương (VND)'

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
    { success: 'Đã ghi giao dịch', validation_failed: AMOUNT_MSG },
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
        message: `Quỹ mới: ${title}, ${formatVnd(amount)} mỗi người`,
        link: '/funds',
      })
    },
    { success: 'Đã tạo đợt thu quỹ cho thành viên đang hoạt động', validation_failed: AMOUNT_MSG },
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
        message: `Bạn bị phạt ${formatVnd(amount)}: ${reason}`,
        link: '/funds',
      })
    },
    { success: 'Đã ghi phạt', validation_failed: 'Cần thành viên, lý do và số tiền hợp lệ' },
  )
  revalidatePath('/funds')
  return r
}

/** Ledger entry and record update in one transaction (see core markRecordPaid). */
export async function markRecordAsPaid(recordId: string) {
  const r = await clubAction((db, ctx) => markRecordPaid(db, ctx, recordId), {
    success: 'Đã ghi nhận đã nộp',
    conflict: 'Khoản này đã được xử lý',
  })
  revalidatePath('/funds')
  return r
}

export async function waive(recordId: string) {
  const r = await clubAction((db, ctx) => waiveRecord(db, ctx, recordId), {
    success: 'Đã miễn khoản này',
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
      const unpaid = req.records.filter((r) => r.status === 'unpaid').map((r) => r.userId)
      if (unpaid.length === 0) throw new DomainError('conflict', 'nobody to remind')
      await notify(db, ctx, {
        to: unpaid,
        type: 'warning',
        message: `Nhắc nộp: ${req.title} (${formatVnd(req.amount)})`,
        link: '/funds',
      })
    },
    { success: 'Đã gửi nhắc nhở', conflict: 'Mọi người đã nộp đủ' },
  )
}
