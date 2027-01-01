import { useLocale, useTranslations } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { GameCell } from '@/components/game/GameCell'
import { NumberTiles, type NumberTile } from '@/components/game/NumberTiles'
import { AgendaList, OpenItem, openHref, useAgendaWords } from '@/components/games/GameLists'
import { EmptyState } from '@/components/layout/EmptyState'
import { Icon } from '@/components/icons/Icon'
import { DayKeys } from '@/components/play/DayKeys'
import { Link } from '@/i18n/routing'
import {
  agendaGroup,
  dayOf,
  dayOrder,
  dayTone,
  idOf,
  isCancelled,
  isLive,
  isOver,
  nextItem,
  openingDay,
  sportOf,
  startOf,
} from '@/lib/agenda'
import { formatDayMonth, formatFullDate, formatMonth, formatWeekdayName } from '@/lib/format'
import { monthGrid, monthOf, shiftMonth } from '@/lib/month'
import { loadAgendaBetween, type AgendaItem } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { dayStart, shiftDay, vnDayKey, weekdayKey } from '@/lib/week'

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('mineTitle') }
}

/** How far ahead an open question still belongs on the page, whatever month it shows. */
const WAITING_DAYS = 30
/** The page turns a year either way. */
const MONTHS = 12
/** Rows under "Coming up", besides those that wait for an answer: these all stand there. */
const UPCOMING = 4

/**
 * The player's schedule across every team (DECISIONS of 1 Jan 2027): the month's grid with the ball, the
 * hour and the pitch in each day. A pressed day (`?d=`, `&g=` for one of its games) opens beside the grid,
 * under it on a phone, where the next day with a game is open from the start. `?m=` turns the month.
 */
export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ d?: string; g?: string; m?: string }>
}) {
  const [session, { d, g, m }] = await Promise.all([requireSession(), searchParams])
  const now = new Date()
  const today = vnDayKey(now)
  const asked = dayOf(d)
  const month = asked?.slice(0, 7) ?? monthOf(m) ?? today.slice(0, 7)
  const thisMonth = today.slice(0, 7)
  const [t, tEmpty, tCal, locale, items, ahead] = await Promise.all([
    getTranslations('Games'),
    getTranslations('States.empty'),
    getTranslations('Calendar'),
    getLocale(),
    loadAgendaBetween(
      session,
      dayStart(`${month}-01`),
      new Date(dayStart(`${shiftMonth(month, 1)}-01`).getTime() - 1),
    ),
    loadAgendaBetween(session, dayStart(today), dayStart(shiftDay(today, WAITING_DAYS))),
  ])
  const live = items.filter(isLive)
  const coming = ahead
    .filter((i) => isLive(i) && !isOver(i, now))
    .sort((a, b) => startOf(a).getTime() - startOf(b).getTime())
  const waits = (i: AgendaItem) => agendaGroup(i) === 'answer'
  const waiting = coming.filter(waits)

  const chosen = asked ?? openingDay(month, today, items)
  const onDay = (day: string) =>
    dayOrder(
      items.filter((i) => vnDayKey(i.startsAt) === day),
      now,
    )
  const rows = chosen ? onDay(chosen) : []
  const open = rows.find((i) => idOf(i) === g) ?? rows[0]
  // Beside this month only: another one shows its own games.
  let others = 0
  const upcoming =
    month === thisMonth
      ? coming
          .filter((i) => vnDayKey(i.startsAt) !== chosen)
          .filter((i) => waits(i) || others++ < UPCOMING)
      : []

  // A month with nothing on it, and nothing coming: no grid of empty days.
  const nothing = !asked && items.length === 0 && coming.length === 0

  const name = formatMonth(dayStart(`${month}-01`), locale)
  const title = name.charAt(0).toLocaleUpperCase() + name.slice(1)
  const year = month.slice(0, 4)
  const turn = (by: number, icon: 'left' | 'right', label: string) => {
    const to = shiftMonth(month, by)
    if (to < shiftMonth(thisMonth, -MONTHS) || to > shiftMonth(thisMonth, MONTHS)) return null
    return (
      <Link href={`/games/mine?m=${to}`} scroll={false} data-turn={icon}>
        <Icon name={icon} upright />
        <span className="sr-only">{label}</span>
      </Link>
    )
  }

  const tiles: NumberTile[] = []
  if (live.length > 0) {
    const sports = new Set(live.map(sportOf)).size
    tiles.push(
      { value: live.length, label: t('schedule.tiles.games', { count: live.length }) },
      { value: sports, label: t('schedule.tiles.sports', { count: sports }) },
    )
  }
  if (waiting[0]) {
    const first = openHref(waiting[0])
    tiles.push({
      value: waiting.length,
      label: t('schedule.tiles.waiting'),
      waiting: true,
      press: (words) => (
        <Link href={first} className="number-press">
          {words}
        </Link>
      ),
    })
  }

  return (
    <div className="schedule" data-open={asked ? '' : undefined}>
      <header className="schedule-head">
        <h1>
          <span className="sr-only">{t('mineTitle')}: </span>
          {title} {year !== today.slice(0, 4) && <small>{year}</small>}
        </h1>
        <div className="schedule-turns">
          {turn(-1, 'left', tCal('previous'))}
          {turn(1, 'right', tCal('next'))}
        </div>
        {tiles.length > 0 && <NumberTiles label={title} tiles={tiles} />}
      </header>
      {!nothing && (
        <Month
          month={month}
          title={title}
          today={today}
          now={now}
          chosen={chosen}
          asked={asked}
          next={nextItem(ahead, now)}
          onDay={onDay}
        />
      )}
      {open ? (
        <section id="day" className="schedule-day">
          <OpenItem item={open} activeClubId={session.ctx?.clubId ?? null} now={now} />
          {rows.length > 1 && (
            <AgendaList items={rows.filter((i) => i !== open)} now={now} sameDay />
          )}
        </section>
      ) : asked ? (
        <section id="day" className="schedule-day">
          <EmptyState
            size="small"
            state="day"
            kick={`${formatWeekdayName(dayStart(asked), locale)} ${formatDayMonth(dayStart(asked), locale)}`}
            title={tEmpty('day')}
          >
            {asked >= today && (
              <Link href={`/games?day=${asked}`} className="state-btn">
                {tEmpty('findGame')}
              </Link>
            )}
          </EmptyState>
        </section>
      ) : (
        live.length === 0 && (
          <EmptyState size={nothing ? 'page' : 'small'} state="day" title={tEmpty('day')}>
            <Link href="/games" className="state-btn">
              {tEmpty('findGame')}
            </Link>
          </EmptyState>
        )
      )}
      {upcoming.length > 0 && (
        <section aria-labelledby="upcoming" className="schedule-next">
          <h2 id="upcoming">{t('schedule.upcoming')}</h2>
          <AgendaList items={upcoming} now={now} />
        </section>
      )}
    </div>
  )
}

/** Every day with what is on it; a day of the month is a link that opens it, the open one closes it. */
function Month({
  month,
  title,
  today,
  now,
  chosen,
  asked,
  next,
  onDay,
}: {
  month: string
  title: string
  today: string
  now: Date
  chosen: string | null
  asked: string | null
  next: AgendaItem | null
  onDay: (day: string) => AgendaItem[]
}) {
  const t = useTranslations('Calendar')
  const tParts = useTranslations('GameParts')
  const tWeek = useTranslations('Home.week')
  const locale = useLocale()
  const words = useAgendaWords()
  const days = monthGrid(month)
  return (
    <section aria-label={title} className="panel schedule-month">
      <DayKeys>
        <div className="schedule-grid">
          {days.slice(0, 7).map((d) => (
            <span key={d} aria-hidden>
              {t(`weekdays.${weekdayKey(dayStart(d))}`)}
            </span>
          ))}
          {days.map((day) => {
            const number = Number(day.slice(8))
            if (!day.startsWith(month)) return <GameCell key={day} day={number} outside />
            const all = onDay(day)
            const first = all[0]
            return (
              <GameCell
                key={day}
                day={number}
                today={day === today}
                chosen={day === chosen}
                tone={dayTone(all, next, now)}
                game={
                  first && {
                    sport: sportOf(first),
                    time: words.time(first) || tWeek('allDay'),
                    place: words.place(first),
                    count: all.length > 1 ? tParts('several', { count: all.length }) : undefined,
                    cancelled: isCancelled(first),
                  }
                }
                say={[
                  [formatFullDate(dayStart(day), locale), day === today && t('today')]
                    .filter(Boolean)
                    .join(', '),
                  ...all.map((i) =>
                    [words.time(i), words.sportName(i), words.place(i), words.stateOf(i, now)?.text]
                      .filter(Boolean)
                      .join(', '),
                  ),
                ].join('; ')}
                press={(p) => (
                  <Link
                    href={day === asked ? `/games/mine?m=${month}` : `/games/mine?d=${day}`}
                    scroll={false}
                    prefetch={false}
                    data-day={day}
                    aria-current={day === asked ? 'date' : undefined}
                    {...p}
                  />
                )}
              />
            )
          })}
        </div>
      </DayKeys>
    </section>
  )
}
