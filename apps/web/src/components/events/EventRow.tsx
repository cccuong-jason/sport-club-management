import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { GameRow } from '@/components/play/GameRow'
import { Link } from '@/i18n/routing'
import { formatDayMonth, isSport } from '@/lib/format'
import { weekdayKey } from '@/lib/week'

/** One day of the club in a list, as the row every game has. */
export function EventRow({
  href,
  sport,
  type,
  startsAt,
  startTime,
  endTime,
  title,
  place,
  status,
  locale,
  now,
  off = startsAt < now,
}: {
  href: string
  /** The club's. */
  sport: string
  type: 'match' | 'training'
  /** The real start (lib/event-start.ts). */
  startsAt: Date
  startTime: string | null
  endTime: string | null
  title: string
  place: string | null | undefined
  /** A `<Status>`. */
  status?: ReactNode
  locale: string
  now: Date
  /** Greyed as over, unless something is still asked about it. */
  off?: boolean
}) {
  const t = useTranslations('Events')
  const tSports = useTranslations('Sports')
  const tDays = useTranslations('Calendar.weekdays')
  const date = formatDayMonth(startsAt, locale)
  const weekday = tDays(weekdayKey(startsAt))
  return (
    <GameRow
      sport={sport}
      sportName={isSport(sport) ? tSports(sport) : sport}
      // Without an hour the day stands in its place.
      time={startTime ?? date}
      day={startTime ? `${weekday} ${date}` : weekday}
      title={title}
      kind={t(`type.${type}`)}
      place={[place || t('locationUnknown'), endTime && t('until', { time: endTime })]
        .filter(Boolean)
        .join(', ')}
      status={status}
      off={off}
      wrap={(row) => (
        <Link href={href} className="game-row">
          {row}
        </Link>
      )}
    />
  )
}
