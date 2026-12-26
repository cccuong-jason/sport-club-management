import type { MouseEvent } from 'react'
import { Icon } from '@/components/icons/Icon'
import { SportBall } from '@/components/sport-art/SportArt'
import {
  choicesQuery,
  firstDays,
  isRead,
  sameDays,
  toggleDay,
  type Choices,
  type CityId,
} from '@/lib/finder'
import { daysWith, weeksOf } from '@/lib/finder-calendar'
import type { AreaView, DayView, GameView, MonthView } from './view'

/*
 * The calendar of the day sheet (ADR 0066; CSS in styles/landing.css). Like the cards, the server
 * draws the first one, where every day is a link, and after that the finder loads this same code.
 *
 * The months lie side by side in a row that scrolls: the arrows are links to the next one, so they
 * work without JavaScript, a finger can swipe, and no month changes the height. A month's name takes
 * the focus when an arrow leads there, which is how a screen reader hears the change.
 */

const still = 'instant' as ScrollBehavior

/** Turns to the month of the first picked day. */
function toPicked(row: Element | null) {
  row?.scrollTo({
    left: row.querySelector<HTMLElement>('[data-first]')?.offsetLeft,
    behavior: still,
  })
}
/** For a sheet that has just opened. */
export const showMonth = (sheet: Element) => toPicked(sheet.querySelector('.cal'))

function turn(e: MouseEvent<HTMLAnchorElement>) {
  e.preventDefault()
  const name = document.getElementById(e.currentTarget.hash.slice(1))!
  const month = name.closest('section')!
  name.focus({ preventScroll: true })
  month.parentElement!.scrollTo({ left: month.offsetLeft })
}

export type DaysProps = {
  locale: string
  choices: Choices
  days: DayView[]
  months: MonthView[]
  weekdays: { short: string; name: string }[]
  games: GameView[]
  city: CityId
  areas: AreaView[]
  /** The visitor's position, which only the browser knows. */
  me: { lat: number; lng: number } | null
  until: string | null
  /** Days read by themselves. */
  read: readonly string[]
  failed: boolean
  ui: Record<
    'allDays' | 'weekend' | 'chosen' | 'done' | 'prevMonth' | 'nextMonth' | 'dayGame' | 'dayFree',
    string
  >
  /** Answers a press in place; without it the link does. */
  onPick?: (e: MouseEvent, days: string[], stay: boolean) => void
}

export function Days(props: DaysProps) {
  const { locale, choices, days, months, games, city, areas, me, until, read, ui, onPick } = props
  const today = days[0]!.key
  const suits = daysWith(games, city, { choices, me, areas })
  const known = (day: string) => !props.failed && games.length > 0 && isRead(day, until, read)
  const first = (choices.days[0] ?? today).slice(0, 7)

  const link = (next: string[], on: boolean, stay = false) => ({
    href: `/${locale}${choicesQuery({ ...choices, days: next })}`,
    'aria-current': on || undefined,
    onClick: onPick && ((e: MouseEvent) => onPick(e, next, stay)),
  })
  const mark = (on: boolean) => on && <span className="sr-only"> ({ui.chosen})</span>
  const arrow = (to: MonthView | undefined, icon: 'left' | 'right', name: string) =>
    to && (
      <a
        href={`#cal-${to.key}`}
        className={`cal-${icon}`}
        aria-label={`${name}, ${to.name}`}
        onClick={onPick && turn}
      >
        <Icon name={icon} />
      </a>
    )

  const cell = (key: string) => {
    const day = days.find((d) => d.key === key)
    const number = Number(key.slice(8))
    if (!day) return <span>{number}</span>
    const on = choices.days.includes(key)
    const sport = suits.get(key)
    const free = !sport && known(key)
    return (
      <a
        {...link(toggleDay(choices.days, key), on, true)}
        data-today={key === today || undefined}
        data-free={free || undefined}
      >
        <b aria-hidden>{number}</b>
        {sport && <SportBall sport={sport} size={14} />}
        <span className="sr-only">
          {[key === today && day.word, day.label, sport ? ui.dayGame : free && ui.dayFree]
            .filter(Boolean)
            .join(', ')}
        </span>
        {mark(on)}
      </a>
    )
  }

  return (
    <>
      <ul className="cal-quick">
        {firstDays(days.map((d) => d.key)).map((some) => {
          const on = sameDays(some, choices.days)
          return (
            <li key={some.join()}>
              <a {...link(some, on)}>
                {some.length > 1 ? ui.weekend : days.find((d) => d.key === some[0])!.word}
                {mark(on)}
              </a>
            </li>
          )
        })}
      </ul>
      {/* When this code takes over in an open sheet, it turns to the same month again. */}
      <div className="cal" data-live={onPick ? '' : undefined} ref={onPick ? toPicked : undefined}>
        {months.map((m, i) => (
          <section key={m.key} data-first={m.key === first ? '' : undefined}>
            <h3 id={`cal-${m.key}`} tabIndex={-1}>
              {m.name}
            </h3>
            {arrow(months[i - 1], 'left', ui.prevMonth)}
            {arrow(months[i + 1], 'right', ui.nextMonth)}
            <table aria-labelledby={`cal-${m.key}`}>
              <thead>
                <tr>
                  {props.weekdays.map((w) => (
                    <th key={w.short} scope="col">
                      <span aria-hidden>{w.short}</span>
                      <span className="sr-only">{w.name}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weeksOf(m.key).map((week, n) => (
                  <tr key={n}>
                    {week.map((key, at) => (
                      <td key={at}>{key && cell(key)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
      <div className="cal-foot">
        <a className="sheet-any" {...link([], choices.days.length === 0)}>
          {ui.allDays}
          {mark(choices.days.length === 0)}
        </a>
        <form method="dialog">
          <button type="submit" className="btn">
            {ui.done}
          </button>
        </form>
      </div>
    </>
  )
}
