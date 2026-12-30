import { Icon } from '@/components/icons/Icon'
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
import { RequestList } from '@/components/funds/RequestList'
import type { FundRequest } from '@/components/funds/types'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDate, formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'
import { cn } from '@/lib/utils'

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

  const overview = (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="bg-pitch text-pitch-foreground">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="info-label text-[0.9375rem] tracking-normal">
              {t('balance')}
            </CardTitle>
            <Icon upright name="wallet" className="h-4 w-4" />
          </CardHeader>
          <CardContent>
            <p className="info-value text-3xl">{formatVnd(summary.balance)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="info-label text-[0.9375rem] tracking-normal">
              {t('totalIn')}
            </CardTitle>
            <Icon upright name="in" className="h-4 w-4 text-success" />
          </CardHeader>
          <CardContent>
            <p className="info-value text-2xl">{formatVnd(summary.totalIn)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="info-label text-[0.9375rem] tracking-normal">
              {t('totalOut')}
            </CardTitle>
            <Icon upright name="out" className="h-4 w-4 text-danger" />
          </CardHeader>
          <CardContent>
            <p className="info-value text-2xl">{formatVnd(summary.totalOut)}</p>
          </CardContent>
        </Card>
      </div>

      {myDues.length > 0 && (
        <Card className="border-danger/40">
          <CardHeader>
            <CardTitle className="text-lg">{t('myDues')}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="info-label divide-y">
              {myDues.map((d) => (
                <li key={d.recordId} className="flex justify-between py-2">
                  <span>
                    {d.title}
                    {d.dueDate && (
                      <span className="text-muted-foreground">
                        {' · '}
                        {t('due', { date: formatDate(d.dueDate, locale) })}
                      </span>
                    )}
                  </span>
                  <span className="info-value">{formatVnd(d.amount)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{t('recordTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <AddTransactionForm members={memberOptions} />
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg">{t('recentTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            {transactions.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noTransactions')}</p>
            ) : (
              <ul className="info-label divide-y">
                {transactions.map((tx) => (
                  <li key={tx.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {tx.reason ??
                          categoryLabel(tx.category, t) ??
                          (tx.type === 'expense' ? t('expense') : t('income'))}
                      </p>
                      <p className="text-muted-foreground">
                        {formatDate(tx.occurredOn, locale)}
                        {tx.memberName ? ` · ${tx.memberName}` : ''}
                      </p>
                    </div>
                    <span
                      className={cn(
                        'info-value shrink-0',
                        tx.type === 'expense' ? 'text-danger' : 'text-success',
                      )}
                    >
                      {tx.type === 'expense' ? '−' : '+'}
                      {formatVnd(tx.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{t('topContributors')}</CardTitle>
          </CardHeader>
          <CardContent>
            {summary.topContributors.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noContributors')}</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {summary.topContributors.map((c) => (
                  <li key={c.userId} className="flex justify-between">
                    <span>{c.name}</span>
                    <span className="info-value">{formatVnd(c.total)}</span>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold leading-tight tracking-tight">{t('title')}</h1>
      <FundsTabs
        overview={overview}
        monthly={
          <div className="space-y-4">
            {isAdmin && <CreateMonthlyFundForm />}
            <RequestList requests={monthly.map(toView)} isAdmin={isAdmin} empty={t('noMonthly')} />
          </div>
        }
        penalties={
          <div className="space-y-4">
            {isAdmin && <AssignPenaltyForm members={memberOptions} />}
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
