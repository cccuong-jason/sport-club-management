'use client'

import { useLocale, useTranslations } from 'next-intl'
import { markRecordAsPaid, sendReminders, waive } from '@/app/[locale]/(main)/funds/actions'
import { Icon } from '@/components/icons/Icon'
import { Panel } from '@/components/layout/parts'
import { Status } from '@/components/play/Status'
import { useAction } from '@/hooks/use-action'
import { formatDate, formatVnd } from '@/lib/format'
import type { FundRequest } from './types'

/** Monthly dues or fines: a panel per request, one row per member. */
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
  const tl = useTranslations('Lead.team')
  const locale = useLocale()
  if (requests.length === 0)
    return (
      <Panel>
        <p className="panel-note mt-0">{empty}</p>
      </Panel>
    )
  return requests.map((req) => {
    const paid = req.records.filter((r) => r.status === 'paid').length
    const open = req.records.filter((r) => r.status === 'unpaid').length
    // A former member's fine keeps no words of its own.
    const title = req.title || tf('categories.penalty')
    const pct = req.records.length ? Math.round((paid / req.records.length) * 100) : 0
    return (
      <Panel
        key={req.id}
        id={`fund-${req.id}`}
        title={title}
        aside={<b className="info-value">{formatVnd(req.amount)}</b>}
        text={tl(req.dueDate ? 'paidBy' : 'paid', {
          paid,
          total: req.records.length,
          date: req.dueDate ? formatDate(req.dueDate, locale) : '',
        })}
      >
        <span
          className="bar mt-3"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={t('progress', { title })}
        >
          <span style={{ width: `${pct}%` }} />
        </span>
        <ul className="tasks">
          {req.records.map((rec) => {
            const name = rec.name ?? tf('formerMember')
            return (
              <li key={rec.id}>
                <span className="min-w-0 flex-1 font-medium">{name}</span>
                {isAdmin && rec.status === 'unpaid' ? (
                  <span className="task-acts">
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      disabled={pending}
                      onClick={() => run(() => markRecordAsPaid(rec.id))}
                    >
                      {t('markPaid')}
                      <span className="sr-only">: {name}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-quiet btn-small"
                      disabled={pending}
                      onClick={() => run(() => waive(rec.id))}
                    >
                      {t('waive')}
                      <span className="sr-only">: {name}</span>
                    </button>
                  </span>
                ) : (
                  <Status
                    tone={rec.status === 'unpaid' ? 'todo' : rec.status === 'paid' ? 'ok' : 'off'}
                    icon={rec.status === 'unpaid' ? 'wallet' : undefined}
                  >
                    {t(`status.${rec.status}`)}
                  </Status>
                )}
              </li>
            )
          })}
        </ul>
        {isAdmin && open > 0 && (
          <div className="panel-act">
            <button
              type="button"
              className="btn btn-secondary btn-small"
              disabled={pending}
              onClick={() => run(() => sendReminders(req.id))}
            >
              <Icon name="bell" className="size-[1.1875rem]" />
              {t('remind', { count: open })}
            </button>
          </div>
        )}
      </Panel>
    )
  })
}
