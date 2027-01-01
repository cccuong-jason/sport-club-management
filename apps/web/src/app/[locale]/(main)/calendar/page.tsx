import { getLocale, getTranslations } from 'next-intl/server'
import { EmptyState } from '@/components/layout/EmptyState'
import { GroundHead, Panel } from '@/components/layout/parts'
import { GameRow } from '@/components/play/GameRow'
import { MonthSheet, type DayMark } from '@/components/play/MonthSheet'
import { Status } from '@/components/play/Status'
import { Link } from '@/i18n/routing'
import { dayOf } from '@/lib/agenda'
import { formatWeekdayName } from '@/lib/format'
import { monthOf, shiftMonth } from '@/lib/month'
import { loadMonth } from '@/lib/server/month'
import { requireClub } from '@/lib/server/session'
import { dayStart, vnDayKey } from '@/lib/week'

export async function generateMetadata() {
  const t = await getTranslations('Calendar')
  return { title: t('title') }
}

/**
 * The active club's month with the player's own matches and games on it, as one calendar sheet, and
 * the rows of the chosen day beside it (ADR 0079): `?d=` is the day, `?m=` turns the month.
 */
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ d?: string; m?: string }>
}) {
  const [{ session, ctx }, { d, m }] = await Promise.all([requireClub(), searchParams])
  const today = vnDayKey(new Date())
  const asked = dayOf(d)
  const month = asked?.slice(0, 7) ?? monthOf(m) ?? today.slice(0, 7)
  const [t, tEmpty, tLead, tTeam, tGames, tSports, locale, items] = await Promise.all([
    getTranslations('Calendar'),
    getTranslations('States.empty'),
    getTranslations('Lead.calendar'),
    getTranslations('Lead.team'),
    getTranslations('Games.schedule'),
    getTranslations('Sports'),
    getLocale(),
    loadMonth(session, ctx, month),
  ])
  const sportName = (id: string) => (tSports.has(id as 'football') ? tSports(id as 'football') : id)

  const onDay = (day: string) => items.filter((i) => vnDayKey(i.startsAt) === day)
  const days = [...new Set(items.map((i) => vnDayKey(i.startsAt)))]
  const marks = new Map<string, DayMark>(
    days.map((day) => {
      const all = onDay(day)
      return [
        day,
        {
          sports: all.filter((i) => !i.cancelled).map((i) => i.sport),
          label: t('count', { count: all.length }),
        },
      ]
    }),
  )
  // In this month today or the next day with something on, in another its first such day.
  const chosen =
    asked ??
    (today.startsWith(month) ? (days.find((day) => day >= today) ?? today) : (days[0] ?? null))
  const rows = chosen ? onDay(chosen) : []
  const club = session.memberships.find((x) => x.clubId === ctx.clubId)?.clubName ?? ''

  return (
    <div className="team-calendar">
      <GroundHead
        back={{ href: '/team', label: tTeam('back') }}
        title={t('title')}
        lead={tLead('lead', { club })}
      />
      <MonthSheet
        large
        month={month}
        today={today}
        chosen={chosen}
        marks={marks}
        locale={locale}
        prev={{ href: `/calendar?m=${shiftMonth(month, -1)}` }}
        next={{ href: `/calendar?m=${shiftMonth(month, 1)}` }}
        hrefOf={(day) => `/calendar?d=${day}`}
      />
      {items.length === 0 || !chosen ? (
        <div className="team-calendar-day">
          <EmptyState size="small" state="day" title={tEmpty('day')}>
            <Link href="/games" className="state-btn">
              {tEmpty('findGame')}
            </Link>
          </EmptyState>
        </div>
      ) : (
        <Panel
          id="day"
          className="team-calendar-day"
          title={tGames('dayTitle', {
            weekday: formatWeekdayName(dayStart(chosen), locale),
            day: Number(chosen.slice(8)),
          })}
          text={tLead('day', {
            when: chosen === today ? 'today' : chosen < today ? 'past' : 'next',
            count: rows.filter((i) => !i.cancelled).length,
          })}
        >
          {rows.length > 0 && (
            <ul className="game-rows">
              {rows.map((i) => (
                <GameRow
                  key={i.key}
                  sport={i.sport}
                  sportName={sportName(i.sport)}
                  time={i.time}
                  title={i.title}
                  kind={i.kind}
                  place={i.place}
                  status={i.status && <Status tone={i.status.tone}>{i.status.label}</Status>}
                  off={i.cancelled}
                  wrap={(row) =>
                    i.href ? (
                      <Link href={i.href} className="game-row">
                        {row}
                      </Link>
                    ) : (
                      <div className="game-row">{row}</div>
                    )
                  }
                />
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  )
}
