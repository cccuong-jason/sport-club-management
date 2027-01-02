import type { ReactNode } from 'react'
import { RUBBER_SLOT, RubberTrack } from '@/components/rubber/Rubber'
import { Link } from '@/i18n/routing'

export type StripDay = {
  id: string
  /** "Sat", "Today", "All". */
  top: ReactNode
  /** "02", "14 days". */
  bottom: ReactNode
  /** The day in full, for screen readers. */
  say: string
  href?: string
  /** One that a narrow strip has no room for (under 26rem); the filters must offer it there. */
  wide?: boolean
}

/**
 * One day, or all of them, in a row that always fits its width. Links by default, with `nav` as their
 * `data-nav`; in a client part give `onPick` and it is a row of toggle buttons.
 */
export function DayStrip({
  label,
  days,
  current,
  nav,
  onPick,
}: {
  label: string
  days: readonly StripDay[]
  current: string
  nav?: string
  onPick?: (id: string) => void
}) {
  const inner = days.map((d) => {
    const words = (
      <>
        <span className="sr-only">{d.say}</span>
        <small aria-hidden>{d.top}</small>
        <b aria-hidden>{d.bottom}</b>
      </>
    )
    const rest = { className: RUBBER_SLOT, 'data-wide': d.wide || undefined }
    return onPick ? (
      <button
        key={d.id}
        type="button"
        aria-pressed={d.id === current}
        onClick={() => onPick(d.id)}
        {...rest}
      >
        {words}
      </button>
    ) : (
      <Link
        key={d.id}
        href={d.href!}
        data-nav={nav}
        aria-current={d.id === current ? 'true' : undefined}
        {...rest}
      >
        {words}
      </Link>
    )
  })
  return (
    <div className="day-strip-box">
      <RubberTrack
        as={onPick ? 'div' : 'nav'}
        role={onPick && 'group'}
        aria-label={label}
        touch="x"
        className="rubber-bar day-strip"
      >
        {inner}
      </RubberTrack>
    </div>
  )
}
