import { Icon, type IconId } from '@/components/icons/Icon'
import { getLocale, getTranslations } from 'next-intl/server'
import {
  fundSummary,
  listEvents,
  listMembers,
  listTransactions,
  myOpenDues,
  recentEventAttendance,
} from '@scm/core'
import { categoryLabel } from '@/components/funds/category'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from '@/i18n/routing'
import { formatDate, formatDayMonth, formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'
import { cn } from '@/lib/utils'

function Kpi({
  title,
  value,
  hint,
  icon,
  href,
}: {
  title: string
  value: string
  hint?: string
  icon: IconId
  href: string
}) {
  return (
    <Link
      href={href}
      className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Card className="h-full transition-colors duration-fast hover:bg-muted/40">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="info-label text-[0.9375rem] tracking-normal">{title}</CardTitle>
          <Icon upright name={icon} className="size-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <p className="info-value text-2xl">{value}</p>
          {hint && <p className="info-label text-muted-foreground">{hint}</p>}
        </CardContent>
      </Card>
    </Link>
  )
}

export default async function DashboardPage() {
  const { session, ctx } = await requireClub()
  const db = await getDb()
  const t = await getTranslations('Dashboard')
  const tf = await getTranslations('Funds')
  const locale = await getLocale()
  const now = new Date()
  const [summary, members, upcoming, recent, transactions, dues] = await Promise.all([
    fundSummary(db, ctx),
    listMembers(db, ctx, { statuses: ['active'] }),
    listEvents(db, ctx, { from: now, limit: 5 }),
    recentEventAttendance(db, ctx, { limit: 6, now }),
    listTransactions(db, ctx, { limit: 5 }),
    myOpenDues(db, ctx),
  ])
  const owed = dues.reduce((n, d) => n + d.amount, 0)
  const maxBar = Math.max(1, members.length, ...recent.map((r) => r.present))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold leading-tight tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('greeting', { name: session.name })}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi title={t('balance')} value={formatVnd(summary.balance)} icon="wallet" href="/funds" />
        <Kpi title={t('activeMembers')} value={String(members.length)} icon="people" href="/team" />
        <Kpi
          title={t('upcomingEvents')}
          value={String(upcoming.length)}
          hint={
            upcoming[0]
              ? t('nextEvent', {
                  date: formatDate(upcoming[0].startsAt, locale, { weekday: true }),
                })
              : undefined
          }
          icon="day"
          href="/events"
        />
        <Kpi
          title={t('youOwe')}
          value={formatVnd(owed)}
          hint={dues.length ? t('dueCount', { count: dues.length }) : t('noDues')}
          icon="receipt"
          href="/funds"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-7">
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle className="text-lg">{t('recentAttendance')}</CardTitle>
          </CardHeader>
          <CardContent>
            {recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noPastEvents')}</p>
            ) : (
              <ul className="space-y-2" aria-label={t('attendanceChartLabel')}>
                {recent.map((r) => (
                  <li
                    key={r.eventId}
                    className="grid grid-cols-[6rem_1fr_2.5rem] info-label items-center gap-2"
                  >
                    <span className="truncate text-muted-foreground" title={r.title}>
                      {formatDayMonth(r.startsAt, locale)}
                    </span>
                    <span className="h-3 overflow-hidden rounded-full bg-muted">
                      <span
                        className="block h-full rounded-full bg-pitch-ink"
                        style={{ width: `${(r.present / maxBar) * 100}%` }}
                      />
                    </span>
                    <span className="text-right font-semibold">{r.present}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-lg">{t('upcoming')}</CardTitle>
          </CardHeader>
          <CardContent>
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t('noSchedule')}{' '}
                {ctx.role === 'admin' && (
                  <Link href="/events" className="text-action-ink underline">
                    {t('createEvent')}
                  </Link>
                )}
              </p>
            ) : (
              <ul className="divide-y text-sm">
                {upcoming.map((e) => (
                  <li key={e.id}>
                    <Link
                      href={`/events/${e.id}`}
                      className="flex justify-between gap-2 py-2 hover:underline"
                    >
                      <span className="truncate font-medium">{e.title}</span>
                      <span className="info-label shrink-0 text-muted-foreground">
                        {formatDate(e.startsAt, locale, { weekday: true })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{t('recentTransactions')}</CardTitle>
        </CardHeader>
        <CardContent>
          {transactions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noTransactions')}</p>
          ) : (
            <ul className="divide-y text-sm">
              {transactions.map((tx) => (
                <li key={tx.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0 truncate">
                    {tx.reason ??
                      categoryLabel(tx.category, tf) ??
                      (tx.type === 'expense' ? t('expense') : t('income'))}
                    {tx.memberName ? (
                      <span className="text-muted-foreground"> · {tx.memberName}</span>
                    ) : null}
                  </span>
                  <span
                    className={cn(
                      'shrink-0 font-semibold tabular-nums',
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
    </div>
  )
}
