/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable */
import { useState } from 'react'
import { DayKeys } from '@/components/play/DayKeys'
import { toggleDay } from '@/lib/finder'
import { monthGrid, shiftMonth } from '@/lib/month'
import { dayStart } from '@/lib/week'
import { ballPicture } from './art'
import type { DayView } from './view'

/*
 * The days to pick from, as the large sheet of a tear-off calendar (ADR 0090; styles/landing/days.css): the app's
 * month (`MonthSheet`, ADR 0080) for several days and without its words in the browser. Loaded when the question
 * is opened; until then, and without JavaScript, the coming week stands there as links.
 */

export type DaySheetProps = {
  locale: string
  /** Every day that can be picked, today first. */
  days: readonly DayView[]
  chosen: readonly string[]
  /** Days with a game for the other choices, and the sport of the first one. */
  busy: ReadonlyMap<string, string>
  known: (day: string) => boolean
  onDays: (days: string[]) => void
  onDone: () => void
  ui: Record<'previousMonth' | 'nextMonth' | 'dayBusy' | 'dayFree' | 'done', string>
}

const monthOf = (day: string) => day.slice(0, 7)

export default function DaySheet(props: DaySheetProps) {
  const { locale, days, chosen, busy, known, ui } = props
  const [first, last] = [monthOf(days[0]!.key), monthOf(days.at(-1)!.key)]
  const [month, setMonth] = useState(monthOf(chosen[0] ?? days[0]!.key))
  const views = new Map(days.map((d) => [d.key, d]))
  const grid = monthGrid(month)
  const weeks = Array.from({ length: grid.length / 7 }, (_, i) => grid.slice(i * 7, i * 7 + 7))
  const name = new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh',
  })
    .format(dayStart(`${month}-01`))
    .replace(/^./u, (c) => c.toLocaleUpperCase(locale))
  // Today is called so; the day a week later has the weekday's own short name.
  const weekday = (i: number) =>
    days.slice(1).find((d) => (new Date(d.key).getUTCDay() + 6) % 7 === i)?.top
  // One stop for the Tab key; the arrow keys do the rest.
  const stops = grid.filter((d) => monthOf(d) === month && views.has(d))
  const stop = chosen.find((d) => stops.includes(d)) ?? stops[0]
  const turn = (by: -1 | 1, side: 'left' | 'right', label: string) => (
    <button
      type="button"
      data-turn={side}
      disabled={month === (by < 0 ? first : last)}
      onClick={() => setMonth(shiftMonth(month, by))}
    >
      <i aria-hidden />
      <span className="sr-only">{label}</span>
    </button>
  )

  return (
    <div className="lp-month" data-month-sheet>
      <div className="lp-month-head">
        {turn(-1, 'left', ui.previousMonth)}
        <strong aria-live="polite">{name}</strong>
        {turn(1, 'right', ui.nextMonth)}
      </div>
      <DayKeys>
        <table>
          <thead>
            <tr>
              {weeks[0]!.map((d, i) => (
                <th key={d} scope="col">
                  {weekday(i)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]}>
                {week.map((day) => {
                  const view = views.get(day)
                  const number = Number(day.slice(8))
                  if (monthOf(day) !== month) return <td key={day} />
                  if (!view)
                    return (
                      <td key={day}>
                        <span>{number}</span>
                      </td>
                    )
                  const sport = busy.get(day)
                  const said = sport ? ui.dayBusy : known(day) && ui.dayFree
                  return (
                    <td key={day}>
                      <button
                        type="button"
                        data-day={day}
                        data-today={day === days[0]!.key || undefined}
                        tabIndex={day === stop ? 0 : -1}
                        aria-pressed={chosen.includes(day)}
                        aria-label={said ? `${view.label}, ${said}` : view.label}
                        onClick={() => props.onDays(toggleDay(chosen, day))}
                      >
                        {number}
                        {sport && <img src={ballPicture(sport)} width={18} height={18} alt="" />}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </DayKeys>
      <button type="button" className="lp-month-done" onClick={props.onDone}>
        {ui.done}
      </button>
    </div>
  )
}
