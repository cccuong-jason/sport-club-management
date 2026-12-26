import type { CSSProperties } from 'react'
import { BallForce } from '@/components/sport-art/BallForce'
import type { LevelId } from '@/lib/finder'
import { opens } from './Sheet'

/*
 * What was picked, as one picture (ADR 0066; CSS in styles/landing.css): the court with the sport
 * and the level on it, and the day on the paper below. The three parts are buttons that open their
 * sheet and share all of it: the court's upper part, its lower part with the ball, and the paper. A
 * small wedge ends each name on the court, cut like its letters; the paper is a calendar's page, with
 * the weekday, the month and a corner that lifts.
 */

export type Part = { id: string; name: string; value: string }

/** Roughly how wide a name is, in its own size: enough to keep it off the ball without measuring. */
const wide = (name: string) =>
  [...name].reduce((w, c) => w + (/[iljtf ]/.test(c) ? 0.34 : /[mwMQ]/.test(c) ? 0.86 : 0.56), 0)
/** As large as leaves the ball alone, in units of the card; the wedge after it counts as a letter. */
const nameSize = (name: string) => Math.min(50, Math.floor(214 / (wide(name) + 0.58)))
/** The day alone is giant; dates leave room for the words beside them, if there are any. */
const dateSize = (date: string, alone: boolean) => {
  const room = alone ? 320 : 190
  return Math.min(
    84,
    Math.round(
      room /
        [...date].reduce(
          (w, c) => w + (/[\d\u2013]/.test(c) ? 0.6 : /[ ,]/.test(c) ? 0.28 : 0.42),
          0,
        ),
    ),
  )
}

/** "There is more to choose": an open wedge, a letter in the colour, weight and slant of the word it ends. */
const Mark = () => (
  <svg className="pick-mark" viewBox="0 0 20 13" aria-hidden>
    <path d="M1.6 2H7.4L9.6 6.2L14.6 2H18.8L9.8 11.4H7.4Z" />
  </svg>
)

export function PickCard({
  sport,
  mates,
  level,
  parts,
  dates,
  month,
  dayLabel,
}: {
  sport: string
  mates: readonly string[]
  level: LevelId | null
  parts: Record<'sport' | 'level' | 'day', Part>
  /** The day of the month, or several; null when words say it. */
  dates: string | null
  /** The month all of them are in. */
  month: string | null
  /** The whole date, for a screen reader. */
  dayLabel: string
}) {
  const named = (part: Part) => <span className="sr-only">{part.name}: </span>
  return (
    <div className="pick">
      <BallForce sport={sport} level={level} mates={mates} />
      <button
        type="button"
        className="pick-sport"
        style={{ '--fit': nameSize(parts.sport.value) } as CSSProperties}
        {...opens(parts.sport.id)}
      >
        {named(parts.sport)}
        <span>{parts.sport.value}</span>
        <Mark />
      </button>
      <button type="button" className="pick-level" {...opens(parts.level.id)}>
        {named(parts.level)}
        <span>{parts.level.value}</span>
        <Mark />
      </button>
      <button type="button" className="pick-day" {...opens(parts.day.id)}>
        {named(parts.day)}
        {dates === null ? (
          <b className="pick-any">{parts.day.value}</b>
        ) : (
          <>
            <b
              aria-hidden
              style={{ '--fit': dateSize(dates, !month && !parts.day.value) } as CSSProperties}
            >
              {dates}
            </b>
            {parts.day.value && <span>{parts.day.value}</span>}
            {month && <small aria-hidden>{month}</small>}
          </>
        )}
        {dayLabel && <span className="sr-only">, {dayLabel}</span>}
      </button>
    </div>
  )
}
