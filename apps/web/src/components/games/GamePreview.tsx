'use client'

import type { GamePosition } from '@scm/contract'
import { useLocale, useTranslations } from 'next-intl'
import { CourtCard } from '@/components/play/CourtCard'
import { formatDayMonth, formatWeekday } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { clock } from '@/lib/play-time'
import { placesOf, startOf, type GameDraft } from './game-draft'

/** The game being opened as the card other players will see. Nothing on it can be pressed. */
export function GamePreview({
  draft,
  sportName,
  hasPositions,
  host,
  now,
}: {
  draft: GameDraft
  sportName: string
  hasPositions: boolean
  /** Who opens it: the person, or the club it is posted for. */
  host: string
  /** The server's clock, so both sides render the same day word. */
  now: number
}) {
  const t = useTranslations('Match')
  const locale = useLocale()
  const { positioned, capacity, taken, left } = placesOf(draft, hasPositions)
  const format = draft.format as 'open_session' | 'fill_in'
  const title = draft.note.trim() || t(`titles.${format}`, { host })
  const start = startOf(draft)
  const word = dayWord(start, new Date(now))
  const day = word
    ? t(`day.${word}`)
    : `${formatWeekday(start, locale)} ${formatDayMonth(start, locale)}`
  const time = clock(draft.time.start)
  // As core seats them: an organiser who plays takes the first position asked for.
  const positions = positioned
    ? (Object.entries(draft.positions) as [GamePosition, number][])
        .filter(([, n]) => n > 0)
        .map(([position, n], i) => ({ position, capacity: n, taken: i === 0 ? taken : 0 }))
    : null
  const wanted = positions
    ?.filter((p) => p.taken < p.capacity)
    .map((p) =>
      t('card.positionCount', {
        count: p.capacity - p.taken,
        position: t(`positions.${p.position}`).toLocaleLowerCase(),
      }),
    )
  return (
    <CourtCard
      alone
      aria-label={t('label', { title, when: `${day} ${time}` })}
      sport={draft.sport}
      sportName={sportName}
      time={time}
      when={t('card.when', { day, minutes: draft.time.length })}
      title={title}
      left={left > 0 ? t('status.placesLeft', { count: left }) : undefined}
      say={
        left === 0
          ? t('card.say.full')
          : wanted?.length
            ? t('card.say.fill_in', {
                joined: taken,
                wanted: new Intl.ListFormat(locale, { type: 'conjunction' }).format(wanted),
              })
            : t('card.say.open', { joined: taken, left })
      }
      venue={{ name: draft.venue.trim() || t('venueTbc'), note: draft.listed?.district }}
      levels={draft.levels}
      places={{ format, capacity, taken, positions }}
    />
  )
}
