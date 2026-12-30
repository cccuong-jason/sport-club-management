'use client'

import { Icon } from '@/components/icons/Icon'
import { useLocale, useTranslations } from 'next-intl'
import { markRecordAsPaid, sendReminders, waive } from '@/app/[locale]/(main)/funds/actions'
import { Button } from '@/components/ui/button'
import { formatDate, formatVnd } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { FundRequest } from './types'
import { useAction } from '@/hooks/use-action'

/** Monthly dues or fines: one block per request, one row per member. */
export function RequestList({
  requests,
  isAdmin,
  empty,
}: {
  requests: FundRequest[]
  isAdmin: boolean
  empty: string
}) {
  const { pending, run } = useAction()
  const t = useTranslations('Funds.requests')
  const tf = useTranslations('Funds')
  const locale = useLocale()
  if (requests.length === 0)
    return <p className="py-6 text-center text-muted-foreground">{empty}</p>
  return (
    <div className="space-y-4">
      {requests.map((req) => {
        const paid = req.records.filter((r) => r.status === 'paid').length
        const open = req.records.filter((r) => r.status === 'unpaid').length
        // A former member's fine keeps no words of its own.
        const title = req.title || tf('categories.penalty')
        const pct = req.records.length ? Math.round((paid / req.records.length) * 100) : 0
        return (
          <section key={req.id} className="rounded-lg border bg-card p-4" aria-label={title}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold">{title}</h3>
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span className="tabular-nums">{formatVnd(req.amount)}</span>
                  {req.dueDate && (
                    <>
                      <Icon name="day" className="h-3 w-3" />{' '}
                      {tf('due', { date: formatDate(req.dueDate, locale) })}
                    </>
                  )}
                </p>
              </div>
              <div className="text-right text-sm">
                <p className="font-medium">{t('paidCount', { paid, total: req.records.length })}</p>
                <div
                  className="mt-1 h-2 w-32 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={t('progress', { title })}
                >
                  <div className="h-full bg-success" style={{ width: `${pct}%` }} />
                </div>
              </div>
            </div>
            {isAdmin && open > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                disabled={pending}
                onClick={() => run(() => sendReminders(req.id))}
              >
                <Icon name="bell" className="mr-2 h-3 w-3" /> {t('remind', { count: open })}
              </Button>
            )}
            <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {req.records.map((rec) => (
                <li
                  key={rec.id}
                  className="flex items-center justify-between gap-2 rounded-md border bg-background p-2 text-sm"
                >
                  <span className={cn(rec.status !== 'unpaid' && 'text-muted-foreground')}>
                    {rec.name ?? tf('formerMember')}
                  </span>
                  {isAdmin && rec.status === 'unpaid' ? (
                    <span className="flex gap-1">
                      <Button
                        size="sm"
                        className="h-8"
                        disabled={pending}
                        onClick={() => run(() => markRecordAsPaid(rec.id))}
                      >
                        <Icon name="check" className="mr-1 h-3 w-3" /> {t('markPaid')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8"
                        disabled={pending}
                        onClick={() => run(() => waive(rec.id))}
                      >
                        {t('waive')}
                      </Button>
                    </span>
                  ) : (
                    <span
                      className={cn(
                        'text-xs font-medium',
                        rec.status === 'unpaid' ? 'text-danger' : 'text-muted-foreground',
                      )}
                    >
                      {t(`status.${rec.status}`)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
