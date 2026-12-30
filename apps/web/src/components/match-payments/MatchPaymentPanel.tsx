'use client'

import { useRef, useTransition } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import {
  confirmPayment,
  markPaid,
  rejectPayment,
} from '@/app/[locale]/(main)/match-payments/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useActionToast } from '@/hooks/use-action'
import type { ActionResult } from '@/lib/action-result'
import { formatDateTime, formatVnd } from '@/lib/format'
import { cn } from '@/lib/utils'

export type PaymentItem = {
  id: string
  /** Null, like the name, for a former member who deleted their account. */
  userId: string | null
  name: string | null
  amount: number
  status: 'pending' | 'paid' | 'overdue' | 'rejected'
  reference: string | null
  adminNote: string | null
  requestedAt: string | null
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
  const t = useTranslations('MatchPayments')
  const locale = useLocale()
  const show = useActionToast()
  const run = (fn: () => Promise<ActionResult>) =>
    start(async () => {
      show(await fn())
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
            <Label htmlFor="mp-amount">{t('amountLabel')}</Label>
            <Input
              id="mp-amount"
              name="amount"
              inputMode="numeric"
              defaultValue={fee ?? mine?.amount ?? ''}
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="mp-ref">{t('referenceLabel')}</Label>
            <Input id="mp-ref" name="reference" placeholder={t('referencePlaceholder')} />
          </div>
          <Button type="submit" disabled={pending}>
            {mine ? t('resend') : t('iPaid')}
          </Button>
          {mine?.status === 'rejected' && mine.adminNote && (
            <p className="text-sm text-danger sm:col-span-3">
              {t('rejectedWithNote', { note: mine.adminNote })}
            </p>
          )}
        </form>
      )}

      {payments.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{p.name ?? t('formerMember')}</p>
                <p className="text-xs text-muted-foreground">
                  {formatVnd(p.amount)}
                  {p.reference ? ` · ${p.reference}` : ''}
                  {p.requestedAt ? ` · ${formatDateTime(p.requestedAt, locale)}` : ''}
                </p>
              </div>
              <span
                className={cn(
                  'text-xs font-medium',
                  p.status === 'paid' && 'text-success',
                  p.status === 'rejected' && 'text-danger',
                )}
              >
                {t(`status.${p.status}`)}
              </span>
              {isAdmin && p.status === 'pending' && (
                <span className="flex gap-1">
                  <Button
                    size="sm"
                    disabled={pending}
                    onClick={() => run(() => confirmPayment(matchId, p.id))}
                  >
                    {t('confirm')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => {
                      const note = prompt(t('rejectPrompt')) ?? ''
                      run(() => rejectPayment(matchId, p.id, note))
                    }}
                  >
                    {t('reject')}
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
