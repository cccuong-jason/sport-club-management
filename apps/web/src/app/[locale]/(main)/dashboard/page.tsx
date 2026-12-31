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
import { GroundHead, Panel } from '@/components/layout/parts'
import { Link } from '@/i18n/routing'
import { formatDate, formatDayMonth, formatVnd } from '@/lib/format'
import { eventStart } from '@/lib/event-start'
import { whenPhrase } from '@/lib/when'
import { dayStart, vnDayKey } from '@/lib/week'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

/** The club at a glance: what the viewer owes, what is next, then the fund and who came. */
export default async function DashboardPage() {
  const { session, ctx } = await requireClub()
  const db = await getDb()
  const now = new Date()
  const [t, tf, tShell, locale, summary, members, days, recent, transactions, dues] =
    await Promise.all([
      getTranslations('Dashboard'),
      getTranslations('Funds'),
      getTranslations('Shell'),
      getLocale(),
      fundSummary(db, ctx),
      listMembers(db, ctx, { statuses: ['active'] }),
      listEvents(db, ctx, { from: dayStart(vnDayKey(now)) }),
      recentEventAttendance(db, ctx, { limit: 6, now }),
      listTransactions(db, ctx, { limit: 5 }),
      myOpenDues(db, ctx),
    ])
  const tl = await getTranslations('Lead.team')
  const upcoming = days
    .map((e) => ({ ...e, startsAt: eventStart(e) }))
    .filter((e) => e.startsAt >= now)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
  const next = upcoming[0]
  const owed = dues.reduce((n, d) => n + d.amount, 0)
  const maxBar = Math.max(1, members.length, ...recent.map((r) => r.present))

  return (
    <div className="panels">
      <GroundHead
        back={{ href: '/team', label: tl('back') }}
        title={t('title')}
        lead={
          next
            ? tl('overview', {
                members: members.length,
                count: upcoming.length,
                when: next.startTime
                  ? whenPhrase(next.startsAt, locale, now)
                  : tl('onDay', { date: formatDate(next.startsAt, locale, { weekday: true }) }),
              })
            : tl('overviewQuiet', { members: members.length })
        }
      >
        <Link href="/team" className="btn btn-secondary btn-small">
          {tShell('tabs.teamsMembers')}
        </Link>
      </GroundHead>
      {dues.length > 0 && (
        <Panel
          id="owed"
          title={t('youOwe')}
          tone="attention"
          text={tl('owed', { count: dues.length })}
        >
          <p className="fund-sum mt-2">{formatVnd(owed)}</p>
          <div className="panel-act">
            <Link href="/funds" className="btn btn-primary">
              {t('openDues')}
            </Link>
          </div>
        </Panel>
      )}
      <div className="panels panels-pair">
        <Panel
          id="next"
          title={t('upcoming')}
          text={upcoming.length > 0 ? tl('upcoming') : t('noSchedule')}
          aside={
            <Link href="/events" className="btn btn-secondary btn-small">
              {tShell('tabs.teamsEvents')}
            </Link>
          }
        >
          {upcoming.length > 0 && (
            <ul className="game-rows">
              {upcoming.slice(0, 4).map((e) => (
                <EventRow
                  key={e.id}
                  href={`/events/${e.id}`}
                  sport={session.activeClub!.sport}
                  type={e.type}
                  startsAt={e.startsAt}
                  startTime={e.startTime}
                  endTime={e.endTime}
                  title={e.title}
                  place={e.location}
                  locale={locale}
                  now={now}
                />
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          id="came"
          title={t('recentAttendance')}
          text={recent.length > 0 ? tl('came') : t('noPastEvents')}
        >
          {recent.length > 0 && (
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
        text={tl('balance')}
        aside={
          <Link href="/funds" className="btn btn-secondary btn-small">
            {tShell('tabs.teamsFunds')}
          </Link>
        }
      >
        <p className="fund-sum mt-2">{formatVnd(summary.balance)}</p>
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
