import type { CSSProperties } from 'react'
import { BallForce } from '@/components/sport-art/BallForce'
import type { LevelId } from '@/lib/finder'
import { opens } from './Sheet'

/*
 * What was picked, as one picture (ADR 0066; CSS in styles/landing.css): the court with the sport
 * and the level on it, and the day on the paper below. The three parts are buttons that open their
 * sheet. Nothing marks them but their size: the court's upper part, its lower part with the ball,
 * and the paper.
 */

export type Part = { id: string; name: string; value: string }

/** Roughly how wide a name is, in its own size: enough to keep it off the ball without measuring. */
const wide = (name: string) =>
  [...name].reduce((w, c) => w + (/[iljtf ]/.test(c) ? 0.34 : /[mwMQ]/.test(c) ? 0.86 : 0.56), 0)
/** As large as leaves the ball alone, in units of the card. */
const nameSize = (name: string) => Math.min(50, Math.round(212 / wide(name)))
/** The day alone is giant; a weekend leaves room for its word; more days share the line. */
const dateSize = (date: string) => {
  const room = date.includes(',') ? 330 : 190
  return Math.min(
    84,
    Math.round(room / [...date].reduce((w, c) => w + (/\d/.test(c) ? 0.6 : 0.28), 0)),
  )
}

export function PickCard({
  sport,
  mates,
  level,
  parts,
  dates,
  dayLabel,
}: {
  sport: string
  mates: readonly string[]
  level: LevelId | null
  parts: Record<'sport' | 'level' | 'day', Part>
  /** The day of the month, or several; null when any day will do. */
  dates: string | null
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
      </button>
      <button type="button" className="pick-level" {...opens(parts.level.id)}>
        {named(parts.level)}
        <span>{parts.level.value}</span>
      </button>
      <button type="button" className="pick-day" {...opens(parts.day.id)}>
        {named(parts.day)}
        {dates === null ? (
          <b className="pick-any">{parts.day.value}</b>
        ) : (
          <>
            <b aria-hidden style={{ '--fit': dateSize(dates) } as CSSProperties}>
              {dates}
            </b>
            <span>{parts.day.value}</span>
            <span className="sr-only">, {dayLabel}</span>
          </>
        )}
      </button>
    </div>
  )
}
