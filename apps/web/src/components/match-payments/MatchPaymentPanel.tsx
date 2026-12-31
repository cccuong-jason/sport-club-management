'use client'

import { useTransition } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import {
  confirmPayment,
  markPaid,
  rejectPayment,
} from '@/app/[locale]/(main)/match-payments/actions'
import { Panel } from '@/components/layout/parts'
import { Field } from '@/components/layout/Sheet'
import { fieldClass } from '@/components/team/field'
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
  const mine = payments.find((p) => p.userId === currentUserId)
  const t = useTranslations('MatchPayments')
  const tl = useTranslations('Lead.team')
  const locale = useLocale()
  const show = useActionToast()
  const run = (fn: () => Promise<ActionResult>) =>
    start(async () => {
      show(await fn())
    })

  return (
    <>
      {mine?.status !== 'paid' && (
        <Panel id="report" title={t('reportTitle')} text={tl('feeReport')}>
          <form
            action={(fd) => run(() => markPaid(matchId, fd))}
            className="sheet-form mt-3 max-w-xl"
          >
            {mine?.status === 'rejected' && mine.adminNote && (
              <p className="font-medium text-danger">
                {t('rejectedWithNote', { note: mine.adminNote })}
              </p>
            )}
            <Field label={t('amountLabel')}>
              <input
                name="amount"
                inputMode="numeric"
                defaultValue={fee ?? mine?.amount ?? ''}
                required
                className={fieldClass}
              />
            </Field>
            <Field label={t('referenceLabel')}>
              <input
                name="reference"
                placeholder={t('referencePlaceholder')}
                className={fieldClass}
              />
            </Field>
            <button
              type="submit"
              disabled={pending}
              // Reported and waiting: sending it again is no longer what the page is for.
              className={`btn ${mine?.status === 'pending' ? 'btn-secondary' : 'btn-primary'}`}
            >
              {mine ? t('resend') : t('iPaid')}
            </button>
          </form>
        </Panel>
      )}
      <Panel
        id="payments"
        title={t('listTitle')}
        text={
          payments.length === 0
            ? t('empty')
            : isAdmin && payments.some((p) => p.status === 'pending') && tl('feeConfirm')
        }
      >
        {payments.length > 0 && (
          <ul className="tasks">
            {payments.map((p) => {
              const name = p.name ?? t('formerMember')
              return (
                <li key={p.id}>
                  <span className="task-words">
                    <b>{name}</b>
                    <span>
                      {[
                        formatVnd(p.amount),
                        p.reference,
                        p.requestedAt && formatDateTime(p.requestedAt, locale),
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                  </span>
                  {isAdmin && p.status === 'pending' ? (
                    <span className="task-acts">
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        disabled={pending}
                        onClick={() => run(() => confirmPayment(matchId, p.id))}
                      >
                        {t('confirm')}
                        <span className="sr-only">: {name}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-quiet btn-small"
                        disabled={pending}
                        onClick={() => {
                          const note = prompt(t('rejectPrompt'))
                          if (note !== null) run(() => rejectPayment(matchId, p.id, note))
                        }}
                      >
                        {t('reject')}
                        <span className="sr-only">: {name}</span>
                      </button>
                    </span>
                  ) : (
                    <span
                      className={cn(
                        'info-label',
                        p.status === 'paid' && 'text-success',
                        p.status === 'rejected' && 'text-danger',
                      )}
                    >
                      {t(`status.${p.status}`)}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Panel>
    </>
  )
}
