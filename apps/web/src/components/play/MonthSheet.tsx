import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { SportBall } from '@/components/sport-art/SportArt'
import { Icon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'
import { formatFullDate, formatMonth } from '@/lib/format'
import { monthGrid } from '@/lib/month'
import { dayStart, weekdayKey } from '@/lib/week'
import { DayKeys } from './DayKeys'

/** What lies on a day: the sports of its games in their order, and the same in words. */
export type DayMark = { sports: readonly string[]; label: string }

type Turn = { href: string } | { onClick: () => void }

/** No more balls than fit a day of a phone; the day's name says how many games there are. */
const BALLS = 3

/**
 * A month as the large sheet of a tear-off calendar: a small ball for each game of a day, the chosen day
 * dark green with the fold. Days are links (`hrefOf`) or buttons (`onPick`); the arrow keys walk the days in both.
 * Without `prev` or `next` there is no way that way.
 */
export function MonthSheet({
  month,
  today,
  chosen,
  marks,
  locale,
  prev,
  next,
  hrefOf,
  onPick,
  min,
  max,
  large = false,
}: {
  /** "2027-01". */
  month: string
  today: string
  chosen: string | null
  marks: ReadonlyMap<string, DayMark>
  locale: string
  prev?: Turn
  next?: Turn
  hrefOf?: (day: string) => string
  onPick?: (day: string) => void
  /** The first and the last day that can be chosen. */
  min?: string
  max?: string
  /** Beside the day's rows on a desktop. */
  large?: boolean
}) {
  const t = useTranslations('Calendar')
  const days = monthGrid(month)
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7))
  const name = formatMonth(dayStart(`${month}-01`), locale)
  const title = t('sheetTitle', {
    month: name.charAt(0).toLocaleUpperCase() + name.slice(1),
    year: month.slice(0, 4),
  })
  const free = (day: string) => (!min || day >= min) && (!max || day <= max)
  // One stop for the Tab key where days are buttons; the arrow keys do the rest.
  const stops = days.filter((d) => d.startsWith(month) && free(d))
  const stop = [chosen, today].find((d) => d && stops.includes(d)) ?? stops[0]

  return (
    <section aria-label={title} className="month-sheet" data-large={large || undefined}>
      <div className="month-sheet-head">
        <TurnButton turn={prev} label={t('previous')} icon="left" />
        <div>
          <h2 aria-live="polite">{title}</h2>
          <svg viewBox="0 0 214 12" aria-hidden>
            {Array.from({ length: 12 }, (_, i) => (
              <circle
                key={i}
                cx={8 + 18 * i}
                cy={6}
                r={i + 1 === Number(month.slice(5)) ? 4 : 3}
                data-now={i + 1 === Number(month.slice(5)) || undefined}
              />
            ))}
          </svg>
        </div>
        <TurnButton turn={next} label={t('next')} icon="right" />
      </div>
      <DayKeys>
        <table>
          <thead>
            <tr>
              {days.slice(0, 7).map((d) => (
                <th key={d} scope="col">
                  {t(`weekdays.${weekdayKey(dayStart(d))}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]}>
                {week.map((day) => {
                  const number = Number(day.slice(8))
                  if (!day.startsWith(month))
                    return (
                      <td key={day} aria-hidden>
                        <span className="month-sheet-day">
                          <b>{number}</b>
                        </span>
                      </td>
                    )
                  const mark = marks.get(day)
                  const inside = (
                    <>
                      <b>{number}</b>
                      <span className="month-sheet-balls">
                        {mark?.sports.slice(0, BALLS).map((s, i) => (
                          <SportBall key={i} sport={s} size={large ? 26 : 18} />
                        ))}
                      </span>
                    </>
                  )
                  const full = formatFullDate(dayStart(day), locale)
                  const shared = {
                    'data-day': day,
                    'data-today': day === today || undefined,
                    'aria-label': [full, day === today && t('today'), mark?.label]
                      .filter(Boolean)
                      .join(', '),
                    className:
                      day === chosen
                        ? 'month-sheet-day month-sheet-chosen folded'
                        : 'month-sheet-day',
                  }
                  return (
                    <td key={day}>
                      {!free(day) ? (
                        <span className="month-sheet-day" data-shut="">
                          {inside}
                        </span>
                      ) : onPick ? (
                        <button
                          type="button"
                          {...shared}
                          tabIndex={day === stop ? 0 : -1}
                          aria-pressed={day === chosen}
                          onClick={() => onPick(day)}
                        >
                          {inside}
                        </button>
                      ) : (
                        <Link
                          href={hrefOf!(day)}
                          scroll={false}
                          prefetch={false}
                          {...shared}
                          aria-current={day === chosen ? 'date' : undefined}
                        >
                          {inside}
                        </Link>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </DayKeys>
    </section>
  )
}

function TurnButton({
  turn,
  label,
  icon,
}: {
  turn?: Turn
  label: string
  icon: 'left' | 'right'
}): ReactNode {
  if (!turn) return <span className="month-sheet-turn" />
  const inner = (
    <>
      <Icon name={icon} upright />
      <span className="sr-only">{label}</span>
    </>
  )
  return 'href' in turn ? (
    <Link href={turn.href} scroll={false} data-turn={icon} className="month-sheet-turn">
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={turn.onClick} data-turn={icon} className="month-sheet-turn">
      {inner}
    </button>
  )
}
