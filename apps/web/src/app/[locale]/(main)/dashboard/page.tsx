import { getLocale, getTranslations } from 'next-intl/server'
import {
  fundSummary,
  listEvents,
  listMembers,
  listTransactions,
  myOpenDues,
  recentEventAttendance,
} from '@scm/core'
import { EventRow } from '@/components/events/EventRow'
import { categoryLabel } from '@/components/funds/category'
import { TransactionRows } from '@/components/funds/TransactionRows'
import { Panel, StatRow } from '@/components/layout/parts'
import { Link } from '@/i18n/routing'
import { formatDate, formatDayMonth, formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

/** The club at a glance: what the viewer owes, what is next, then the fund and who came. */
export default async function DashboardPage() {
  const { ctx } = await requireClub()
  const db = await getDb()
  const now = new Date()
  const [t, tf, tShell, locale, summary, members, upcoming, recent, transactions, dues] =
    await Promise.all([
      getTranslations('Dashboard'),
      getTranslations('Funds'),
      getTranslations('Shell'),
      getLocale(),
      fundSummary(db, ctx),
      listMembers(db, ctx, { statuses: ['active'] }),
      listEvents(db, ctx, { from: now }),
      recentEventAttendance(db, ctx, { limit: 6, now }),
      listTransactions(db, ctx, { limit: 5 }),
      myOpenDues(db, ctx),
    ])
  const owed = dues.reduce((n, d) => n + d.amount, 0)
  const maxBar = Math.max(1, members.length, ...recent.map((r) => r.present))

  return (
    <div className="panels">
      <div className="ground-head">
        <h1>{t('title')}</h1>
        <Link href="/team" className="btn btn-secondary btn-small">
          {tShell('tabs.teamsMembers')}
        </Link>
      </div>
      {dues.length > 0 && (
        <Panel
          id="owed"
          title={t('youOwe')}
          tone="attention"
          aside={<b className="panel-key">{t('dueCount', { count: dues.length })}</b>}
        >
          <p className="fund-sum">{formatVnd(owed)}</p>
          <div className="panel-act">
            <Link href="/funds" className="btn btn-primary">
              {t('openDues')}
            </Link>
          </div>
        </Panel>
      )}
      <Panel>
        <StatRow
          label={t('title')}
          stats={[
            { label: t('activeMembers'), value: members.length },
            { label: t('upcomingEvents'), value: upcoming.length },
          ]}
        />
      </Panel>
      <div className="panels panels-pair">
        <Panel
          id="next"
          title={t('upcoming')}
          aside={
            <Link href="/events" className="btn btn-secondary btn-small">
              {tShell('tabs.teamsEvents')}
            </Link>
          }
        >
          {upcoming.length === 0 ? (
            <p className="panel-note mt-1">{t('noSchedule')}</p>
          ) : (
            <ul className="agenda">
              {upcoming.slice(0, 4).map((e) => (
                <li key={e.id}>
                  <EventRow
                    href={`/events/${e.id}`}
                    startsAt={e.startsAt}
                    time={e.startTime}
                    title={e.title}
                    place={e.location}
                    locale={locale}
                  />
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel id="came" title={t('recentAttendance')}>
          {recent.length === 0 ? (
            <p className="panel-note mt-1">{t('noPastEvents')}</p>
          ) : (
            <ul className="bars" aria-label={t('attendanceChartLabel')}>
              {recent.map((r) => (
                <li key={r.eventId} className="info-label">
                  <span title={r.title}>{formatDayMonth(r.startsAt, locale)}</span>
                  <span className="bar" aria-hidden>
                    <span style={{ width: `${(r.present / maxBar) * 100}%` }} />
                  </span>
                  <span className="info-value text-right">{r.present}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <Panel
        id="fund"
        title={t('balance')}
        aside={
          <Link href="/funds" className="btn btn-secondary btn-small">
            {tShell('tabs.teamsFunds')}
          </Link>
        }
      >
        <p className="fund-sum">{formatVnd(summary.balance)}</p>
        {transactions.length === 0 ? (
          <p className="panel-note mt-0">{t('noTransactions')}</p>
        ) : (
          <TransactionRows
            rows={transactions.map((tx) => ({
              id: tx.id,
              title:
                tx.reason ??
                categoryLabel(tx.category, tf) ??
                (tx.type === 'expense' ? t('expense') : t('income')),
              note: [formatDate(tx.occurredOn, locale), tx.memberName].filter(Boolean).join(', '),
              expense: tx.type === 'expense',
              sum: formatVnd(tx.amount),
            }))}
          />
        )}
      </Panel>
    </div>
  )
}
