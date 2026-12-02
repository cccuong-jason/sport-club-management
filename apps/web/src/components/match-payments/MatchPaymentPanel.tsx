'use client'

import { useRef, useTransition } from 'react'
import { toast } from 'sonner'
import {
  confirmPayment,
  markPaid,
  rejectPayment,
} from '@/app/[locale]/(main)/match-payments/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatDateTime, formatVnd } from '@/lib/format'
import { cn } from '@/lib/utils'

export type PaymentItem = {
  id: string
  userId: string
  name: string
  amount: number
  status: 'pending' | 'paid' | 'overdue' | 'rejected'
  reference: string | null
  adminNote: string | null
  requestedAt: string | null
}

const STATUS = {
  pending: 'Chờ xác nhận',
  paid: 'Đã xác nhận',
  overdue: 'Quá hạn',
  rejected: 'Bị từ chối',
}

export function MatchPaymentPanel({
  matchId,
  fee,
  payments,
  currentUserId,
  isAdmin,
}: {
  matchId: string
  fee: number | null
  payments: PaymentItem[]
  currentUserId: string
  isAdmin: boolean
}) {
  const [pending, start] = useTransition()
  const formRef = useRef<HTMLFormElement>(null)
  const mine = payments.find((p) => p.userId === currentUserId)
  const run = (fn: () => Promise<{ success: boolean; message: string }>) =>
    start(async () => {
      const r = await fn()
      if (r.success) toast.success(r.message)
      else toast.error(r.message)
    })

  return (
    <div className="space-y-4">
      {mine?.status !== 'paid' && (
        <form
          ref={formRef}
          action={(fd) => run(() => markPaid(matchId, fd))}
          className="grid gap-3 rounded-lg border p-4 sm:grid-cols-3 sm:items-end"
        >
          <div className="space-y-1">
            <Label htmlFor="mp-amount">Số tiền đã chuyển (VND)</Label>
            <Input
              id="mp-amount"
              name="amount"
              inputMode="numeric"
              defaultValue={fee ?? mine?.amount ?? ''}
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="mp-ref">Mã/nội dung chuyển khoản</Label>
            <Input id="mp-ref" name="reference" placeholder="VD: MB 1234 Tuan tien san" />
          </div>
          <Button type="submit" disabled={pending}>
            {mine ? 'Gửi lại' : 'Tôi đã chuyển tiền'}
          </Button>
          {mine?.status === 'rejected' && mine.adminNote && (
            <p className="text-sm text-danger sm:col-span-3">Bị từ chối: {mine.adminNote}</p>
          )}
        </form>
      )}

      {payments.length === 0 ? (
        <p className="text-muted-foreground">Chưa ai báo đã nộp.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{p.name}</p>
                <p className="text-xs text-muted-foreground">
                  {formatVnd(p.amount)}
                  {p.reference ? ` · ${p.reference}` : ''}
                  {p.requestedAt ? ` · ${formatDateTime(p.requestedAt)}` : ''}
                </p>
              </div>
              <span
                className={cn(
                  'text-xs font-medium',
                  p.status === 'paid' && 'text-success',
                  p.status === 'rejected' && 'text-danger',
                )}
              >
                {STATUS[p.status]}
              </span>
              {isAdmin && p.status === 'pending' && (
                <span className="flex gap-1">
                  <Button
                    size="sm"
                    disabled={pending}
                    onClick={() => run(() => confirmPayment(matchId, p.id))}
                  >
                    Xác nhận
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => {
                      const note = prompt('Lý do từ chối?') ?? ''
                      run(() => rejectPayment(matchId, p.id, note))
                    }}
                  >
                    Từ chối
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
