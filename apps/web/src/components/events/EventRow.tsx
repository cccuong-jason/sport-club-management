import type { ReactNode } from 'react'
import { DateBlock } from '@/components/layout/parts'
import { Link } from '@/i18n/routing'
import { formatDayMonth } from '@/lib/format'

/** One day of the club in a list: the day, the hour, the title, then the date and the place. */
export function EventRow({
  href,
  startsAt,
  time,
  title,
  place,
  note,
  locale,
  now,
}: {
  href: string
  startsAt: Date
  time: string | null
  title: string
  place: string | null
  /** One more word: what kind of day it is. */
  note?: ReactNode
  locale: string
  now: Date
}) {
  return (
    <Link href={href} className="agenda-row">
      <DateBlock
        date={startsAt}
        locale={locale}
        now={now}
        state={startsAt < now ? 'past' : undefined}
      />
      <span className="agenda-text">
        {time && <span className="agenda-time">{time}</span>}
        <span className="agenda-title">{title}</span>
        <span className="agenda-place">
          {[formatDayMonth(startsAt, locale), place].filter(Boolean).join(', ')}
        </span>
        {note && <span className="agenda-state">{note}</span>}
      </span>
    </Link>
  )
}
