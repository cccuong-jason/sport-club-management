import { Icon } from '@/components/icons/Icon'
import { getLocale, getTranslations } from 'next-intl/server'
import { GroundHead, Panel } from '@/components/layout/parts'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { formatFullDate, intlLocale } from '@/lib/format'
import { monthGrid, monthOf, shiftMonth } from '@/lib/month'
import { loadMonth, type MonthItem } from '@/lib/server/month'
import { requireClub } from '@/lib/server/session'
import { dayStart, shiftDay, vnDayKey } from '@/lib/week'
import { cn } from '@/lib/utils'

export async function generateMetadata() {
  const t = await getTranslations('Calendar')
  return { title: t('title') }
}

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

/** The active club's month (its events) with the player's own matches and games on it. */
export default async function CalendarPage(props: { searchParams: Promise<{ m?: string }> }) {
  const { m } = await props.searchParams
  const { session, ctx } = await requireClub()
  const today = vnDayKey(new Date())
  const month = monthOf(m) ?? today.slice(0, 7)
  const days = monthGrid(month)
  const [t, tSports, locale, items] = await Promise.all([
    getTranslations('Calendar'),
    getTranslations('Sports'),
    getLocale(),
    loadMonth(session, ctx, dayStart(days[0]!), dayStart(shiftDay(days.at(-1)!, 1))),
  ])
  const byDay = new Map<string, MonthItem[]>()
  for (const i of items) {
    const k = vnDayKey(i.startsAt)
    byDay.set(k, [...(byDay.get(k) ?? []), i])
  }
  const sportName = (id: string) =>
    tSports.has(id as Parameters<typeof tSports>[0])
      ? tSports(id as Parameters<typeof tSports>[0])
      : id
  const name = new Intl.DateTimeFormat(intlLocale(locale), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`))

  const tl = await getTranslations('Lead.team')
  const count = items.filter((i) => !i.cancelled && vnDayKey(i.startsAt).startsWith(month)).length

  const words = (i: MonthItem) => (
    <>
      <SportBall sport={i.sport} size={44} />
      <span className="month-item-text">
        {i.time && <b>{i.time}</b>}
        <span className="month-item-title">{i.title}</span>
      </span>
      <span className="sr-only">
        {/* An event says what it is; a game says its sport. */}
        {i.kind === 'event' ? t(i.eventType) : sportName(i.sport)}
        {i.cancelled && `, ${t('cancelled')}`}
      </span>
    </>
  )

  const step = (delta: 1 | -1, label: string) => (
    <Link
      href={`/calendar?m=${shiftMonth(month, delta)}`}
      aria-label={label}
      className="btn btn-secondary btn-small"
    >
      <Icon name={delta < 0 ? 'left' : 'right'} className="size-5" />
    </Link>
  )

  return (
    <div className="panels">
      <GroundHead
        back={{ href: '/team', label: tl('back') }}
        title={t('title')}
        lead={tl(count > 0 ? 'calendar' : 'calendarEmpty', { month: name, count })}
      />
      <Panel className="month-panel">
        <div className="month-head">
          {step(-1, t('previousMonth'))}
          <h2 className="panel-title">{name}</h2>
          {step(1, t('nextMonth'))}
        </div>
        <div className="month-week" aria-hidden>
          {WEEKDAYS.map((w) => (
            <span key={w}>{t(`weekdays.${w}`)}</span>
          ))}
        </div>
        <ol className="month">
          {days.map((day) => {
            const own = byDay.get(day) ?? []
            return (
              <li
                key={day}
                data-outside={!day.startsWith(month) || undefined}
                aria-current={day === today ? 'date' : undefined}
                className={cn('month-day', own.length === 0 && 'month-day-free')}
              >
                <span aria-hidden className="month-number">
                  {Number(day.slice(8))}
                </span>
                <span className="sr-only">{formatFullDate(dayStart(day), locale)}</span>
                {own.length > 0 && (
                  <ul>
                    {own.map((i) => (
                      <li
                        key={i.key}
                        style={sportStyle(i.sport)}
                        data-cancelled={i.cancelled || undefined}
                      >
                        {i.href ? (
                          <Link href={i.href} className="month-item">
                            {words(i)}
                          </Link>
                        ) : (
                          <span className="month-item">{words(i)}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ol>
      </Panel>
    </div>
  )
}
