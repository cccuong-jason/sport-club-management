import { getLocale, getTranslations } from 'next-intl/server'
import { AgendaList } from '@/components/games/GameLists'
import { Icon } from '@/components/icons/Icon'
import { GroundHead, Panel } from '@/components/layout/parts'
import { MonthSheet, type DayMark } from '@/components/play/MonthSheet'
import { Link } from '@/i18n/routing'
import { agendaGroup, dayOf, daySay, isLive, openingDay } from '@/lib/agenda'
import { formatDayMonth, formatMonth, formatTime, formatWeekdayName } from '@/lib/format'
import { monthOf, shiftMonth } from '@/lib/month'
import { loadAgendaBetween, type AgendaItem } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { dayStart, shiftDay, vnDayKey } from '@/lib/week'
import { partOfDay } from '@/lib/when'

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('mineTitle') }
}

/** How far ahead an open question still belongs on the page, whatever month it shows. */
const WAITING_DAYS = 30
/** The sheet turns a year either way. */
const MONTHS = 12

const sportOf = (i: AgendaItem) => (i.kind === 'match' ? i.matchSport : i.sport)

/**
 * The player's schedule across every team (ADR 0079): a month as a calendar sheet with a ball for each
 * game, and the rows of the chosen day (`?d=`, `?m=` turns the month). What waits for an answer stands
 * beside it on every day and month, never behind one.
 */
export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ d?: string; m?: string }>
}) {
  const [session, { d, m }] = await Promise.all([requireSession(), searchParams])
  const now = new Date()
  const today = vnDayKey(now)
  const asked = dayOf(d)
  const month = asked?.slice(0, 7) ?? monthOf(m) ?? today.slice(0, 7)
  const [t, tLead, tShell, locale, items, ahead] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Lead.schedule'),
    getTranslations('Shell'),
    getLocale(),
    loadAgendaBetween(
      session,
      dayStart(`${month}-01`),
      new Date(dayStart(`${shiftMonth(month, 1)}-01`).getTime() - 1),
    ),
    loadAgendaBetween(session, dayStart(today), dayStart(shiftDay(today, WAITING_DAYS))),
  ])
  const list = { now, activeClubId: session.ctx?.clubId ?? null }
  const waiting = ahead.filter((i) => agendaGroup(i) === 'answer')
  const live = items.filter(isLive)

  const chosen = asked ?? openingDay(month, today, items)
  const onDay = (day: string) => items.filter((i) => vnDayKey(i.startsAt) === day)
  const marks = new Map<string, DayMark>()
  for (const day of new Set(items.map((i) => vnDayKey(i.startsAt)))) {
    const all = onDay(day)
    marks.set(day, {
      sports: all.filter(isLive).map(sportOf),
      label: t('count', { count: all.length }),
    })
  }

  const thisMonth = today.slice(0, 7)
  const when = month === thisMonth ? 'this' : month < thisMonth ? 'past' : 'next'
  const turn = (by: number) => {
    const to = shiftMonth(month, by)
    const free = to >= shiftMonth(thisMonth, -MONTHS) && to <= shiftMonth(thisMonth, MONTHS)
    return free ? { href: `/games/mine?m=${to}` } : undefined
  }
  const name = formatMonth(dayStart(`${month}-01`), locale)

  /** What the day holds, in a sentence. */
  const say = (day: string, all: AgendaItem[]) => {
    const [a, b] = all.filter(isLive)
    const key = daySay(all)
    const tense = day === today ? 'today' : day < today ? 'past' : 'next'
    const play = (i: AgendaItem | undefined) =>
      i ? tLead(`play.${sportOf(i)}` as 'play.other') : ''
    const part = (i: AgendaItem | undefined) => (i ? tLead(`part.${partOfDay(startOf(i))}`) : '')
    return tLead(`day.${key}`, {
      when: tense,
      count: all.filter(isLive).length,
      time: a ? formatTime(startOf(a), locale) : '',
      play: play(a),
      part: part(a),
      play2: play(b),
      part2: part(b),
    })
  }
  const rows = chosen ? onDay(chosen) : []
  const find = chosen && chosen >= today && daySay(rows) === 'free'

  return (
    <div className="schedule" data-waiting={waiting.length > 0 || undefined}>
      <GroundHead
        title={t('mineTitle')}
        lead={tLead(live.length ? 'month' : 'monthEmpty', {
          when,
          month: name.charAt(0).toLocaleUpperCase() + name.slice(1),
          count: live.length,
        })}
      />
      {waiting.length > 0 && (
        <Panel
          id="answer"
          tone="attention"
          className="schedule-waiting"
          title={t('groups.answer')}
          text={tLead('waiting')}
        >
          <AgendaList {...list} items={waiting.slice(0, 1)} answer />
          {/* The month comes first on a phone: the others are one line that always says how many. */}
          {waiting.length > 1 && (
            <details className="schedule-more">
              <summary>
                {t('schedule.more', { count: waiting.length - 1 })}
                <Icon name="down" upright />
              </summary>
              <AgendaList {...list} items={waiting.slice(1)} answer main={false} />
            </details>
          )}
        </Panel>
      )}
      <MonthSheet
        large
        month={month}
        today={today}
        chosen={chosen}
        marks={marks}
        locale={locale}
        prev={turn(-1)}
        next={turn(1)}
        hrefOf={(day) => `/games/mine?d=${day}`}
      />
      {chosen ? (
        <Panel
          id="day"
          className="schedule-day"
          title={t('schedule.dayTitle', {
            weekday: formatWeekdayName(dayStart(chosen), locale),
            day: Number(chosen.slice(8)),
          })}
          text={say(chosen, rows)}
        >
          {rows.length > 0 && <AgendaList {...list} items={rows} />}
          {find && (
            <Link
              href={`/games?day=${chosen}`}
              className={waiting.length ? 'btn btn-secondary' : 'btn btn-primary'}
            >
              {t('schedule.findOn', { date: formatDayMonth(dayStart(chosen), locale) })}
            </Link>
          )}
        </Panel>
      ) : (
        when === 'next' && (
          <Panel className="schedule-day" text={tLead('emptyNext')}>
            <Link
              href="/games"
              className={waiting.length ? 'btn btn-secondary' : 'btn btn-primary'}
            >
              {tShell('actions.findGame')}
            </Link>
          </Panel>
        )
      )}
    </div>
  )
}

/** An event's own time; its date is stored at midnight. */
function startOf(i: AgendaItem): Date {
  if (i.kind !== 'event' || !i.startTime) return i.startsAt
  return new Date(`${vnDayKey(i.startsAt)}T${i.startTime.slice(0, 5)}:00+07:00`)
}
