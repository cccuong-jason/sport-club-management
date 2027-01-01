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
import { EmptyState } from '@/components/layout/EmptyState'
import { GroundHead, Panel } from '@/components/layout/parts'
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

  const tl = await getTranslations('Lead.team')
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

  const tEmpty = await getTranslations('States.empty')
  const noEntry = rows.length === 0
  const none = (size: 'page' | 'small') => (
    <EmptyState size={size} state="fund" title={tEmpty('fund')}>
      {isAdmin && (
        <SheetButton
          label={tEmpty(size === 'page' ? 'addFirst' : 'addEntry')}
          title={t('recordTitle')}
          text={tl('addTransaction')}
          className="state-btn"
        >
          <AddTransactionForm members={memberOptions} />
        </SheetButton>
      )}
    </EmptyState>
  )
  const nothing = noEntry && myDues.length === 0
  const overview = nothing ? (
    none('page')
  ) : (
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
      <Panel id="balance" title={t('balance')} text={tl('balance')}>
        <p className="fund-sum mt-2">{formatVnd(summary.balance)}</p>
        <dl className="facts">
          <div>
            <dt>{t('totalIn')}</dt>
            <dd>{formatVnd(summary.totalIn)}</dd>
          </div>
          <div>
            <dt>{t('totalOut')}</dt>
            <dd>{formatVnd(summary.totalOut)}</dd>
          </div>
        </dl>
      </Panel>
      <div className="panels panels-pair">
        {noEntry ? (
          none('small')
        ) : (
          <Panel
            id="transactions"
            title={t('recentTitle')}
            text={tl('transactions')}
            aside={
              isAdmin && (
                <SheetButton
                  label={t('recordTitle')}
                  title={t('recordTitle')}
                  text={tl('addTransaction')}
                >
                  <AddTransactionForm members={memberOptions} />
                </SheetButton>
              )
            }
          >
            <TransactionRows rows={rows} />
          </Panel>
        )}
        <Panel
          id="contributors"
          title={t('topContributors')}
          text={summary.topContributors.length > 0 ? tl('contributors') : t('noContributors')}
        >
          {summary.topContributors.length > 0 && (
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
      <GroundHead
        back={{ href: '/team', label: tl('back') }}
        title={t('title')}
        lead={!nothing && (myDues.length > 0 ? tl('owed', { count: myDues.length }) : tl('funds'))}
      />
      <FundsTabs
        overview={overview}
        monthly={
          <div className="panels">
            {isAdmin && (
              <SheetButton
                label={t('monthlyForm.open')}
                title={t('monthlyForm.open')}
                text={tl('createMonthly')}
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
                text={tl('penalty')}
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
