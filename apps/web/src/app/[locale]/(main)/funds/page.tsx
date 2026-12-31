import { getLocale, getTranslations } from 'next-intl/server'
import {
  fundSummary,
  listMembers,
  listPaymentRequests,
  listTransactions,
  myOpenDues,
  type PaymentRequestView,
} from '@scm/core'
import { AddTransactionForm } from '@/components/funds/AddTransactionForm'
import { AssignPenaltyForm } from '@/components/funds/AssignPenaltyForm'
import { CreateMonthlyFundForm } from '@/components/funds/CreateMonthlyFundForm'
import { FundsTabs } from '@/components/funds/FundsTabs'
import { categoryLabel } from '@/components/funds/category'
import { TransactionRows } from '@/components/funds/TransactionRows'
import { RequestList } from '@/components/funds/RequestList'
import type { FundRequest } from '@/components/funds/types'
import { Panel, StatRow } from '@/components/layout/parts'
import { SheetButton } from '@/components/layout/Sheet'
import { formatDate, formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

const toView = (r: PaymentRequestView): FundRequest => ({
  id: r.id,
  title: r.title,
  amount: r.amount,
  dueDate: r.dueDate,
  records: r.records.map((x) => ({
    id: x.id,
    name: x.name,
    amount: x.amount,
    status: x.status,
  })),
})

export default async function FundsPage() {
  const { ctx } = await requireClub()
  const db = await getDb()
  const isAdmin = ctx.role === 'admin'
  const [summary, transactions, monthly, penalties, members, myDues] = await Promise.all([
    fundSummary(db, ctx),
    listTransactions(db, ctx, { limit: 30 }),
    listPaymentRequests(db, ctx, 'monthly'),
    listPaymentRequests(db, ctx, 'penalty'),
    isAdmin ? listMembers(db, ctx, { statuses: ['active'] }) : Promise.resolve([]),
    myOpenDues(db, ctx),
  ])
  const memberOptions = members.map((m) => ({ userId: m.userId, name: m.name }))
  const t = await getTranslations('Funds')
  const locale = await getLocale()

  const rows = transactions.map((tx) => ({
    id: tx.id,
    title:
      tx.reason ??
      categoryLabel(tx.category, t) ??
      (tx.type === 'expense' ? t('expense') : t('income')),
    note: [formatDate(tx.occurredOn, locale), tx.memberName].filter(Boolean).join(', '),
    expense: tx.type === 'expense',
    sum: formatVnd(tx.amount),
  }))

  const overview = (
    <div className="panels">
      {myDues.length > 0 && (
        <Panel id="dues" title={t('myDues')} tone="attention">
          <ul className="tasks">
            {myDues.map((d) => (
              <li key={d.recordId}>
                <span className="task-words">
                  <b>{d.title || t('categories.penalty')}</b>
                  {d.dueDate && <span>{t('due', { date: formatDate(d.dueDate, locale) })}</span>}
                </span>
                <span className="task-end">{formatVnd(d.amount)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Panel id="balance" title={t('balance')}>
        <p className="big-number">{formatVnd(summary.balance)}</p>
        <div className="mt-3" data-sums>
          <StatRow
            label={t('balance')}
            stats={[
              { label: t('totalIn'), value: formatVnd(summary.totalIn) },
              { label: t('totalOut'), value: formatVnd(summary.totalOut) },
            ]}
          />
        </div>
      </Panel>
      <div className="panels panels-pair">
        <Panel
          id="transactions"
          title={t('recentTitle')}
          aside={
            isAdmin && (
              <SheetButton label={t('recordTitle')} title={t('recordTitle')}>
                <AddTransactionForm members={memberOptions} />
              </SheetButton>
            )
          }
        >
          {rows.length === 0 ? (
            <p className="panel-note mt-1">{t('noTransactions')}</p>
          ) : (
            <TransactionRows rows={rows} />
          )}
        </Panel>
        <Panel id="contributors" title={t('topContributors')}>
          {summary.topContributors.length === 0 ? (
            <p className="panel-note mt-1">{t('noContributors')}</p>
          ) : (
            <ol className="tasks">
              {summary.topContributors.map((c) => (
                <li key={c.userId}>
                  <span className="min-w-0 flex-1 font-medium">{c.name}</span>
                  <span className="task-end">{formatVnd(c.total)}</span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </div>
  )

  return (
    <div className="panels">
      <div className="ground-head">
        <h1>{t('title')}</h1>
      </div>
      <FundsTabs
        overview={overview}
        monthly={
          <div className="panels">
            {isAdmin && (
              <SheetButton
                label={t('monthlyForm.open')}
                title={t('monthlyForm.open')}
                className="btn btn-secondary ground-act"
              >
                <CreateMonthlyFundForm />
              </SheetButton>
            )}
            <RequestList requests={monthly.map(toView)} isAdmin={isAdmin} empty={t('noMonthly')} />
          </div>
        }
        penalties={
          <div className="panels">
            {isAdmin && (
              <SheetButton
                label={t('penaltyForm.submit')}
                title={t('penaltyForm.submit')}
                className="btn btn-secondary ground-act"
              >
                <AssignPenaltyForm members={memberOptions} />
              </SheetButton>
            )}
            <RequestList
              requests={penalties.map(toView)}
              isAdmin={isAdmin}
              empty={t('noPenalties')}
            />
          </div>
        }
      />
    </div>
  )
}
