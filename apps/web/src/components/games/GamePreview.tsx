'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { GamePosition } from '@scm/contract'
import { DateBlock } from '@/components/layout/parts'
import { CalmCard } from '@/components/match/CalmCard'
import { sayOf } from '@/components/match/card-text'
import type { CardFormat } from '@/components/match/data'
import { formatDayMonth, formatWeekday } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { dayStart } from '@/lib/week'
import type { GameDraft } from './game-draft'

/** The game being opened as the card other players will see. Nothing on it can be pressed. */
export function GamePreview({
  draft,
  sportName,
  host,
  now,
}: {
  draft: GameDraft
  sportName: string
  /** Who opens it: the person, or the club it is posted for. */
  host: string
  /** The server's clock, so both sides render the same day word. */
  now: number
}) {
  const t = useTranslations('Match')
  const tLead = useTranslations('Lead.game')
  const locale = useLocale()
  const format = draft.format as Extract<CardFormat, 'open_session' | 'fill_in'>
  const title = draft.note || t(`titles.${format}`, { host })
  const midnight = /^\d{4}-\d{2}-\d{2}$/.test(draft.date) ? dayStart(draft.date) : null
  const start =
    midnight && !Number.isNaN(midnight.getTime())
      ? draft.time
        ? new Date(`${draft.date}T${draft.time}:00+07:00`)
        : midnight
      : null
  const word = start && dayWord(start, new Date(now))
  const day =
    start &&
    (word ? t(`day.${word}`) : `${formatWeekday(start, locale)} ${formatDayMonth(start, locale)}`)
  const { capacity, taken, placesLeft } = draft
  return (
    <CalmCard
      aria-label={t('label', { title, when: [day, draft.time].filter(Boolean).join(' ') })}
      day={start && <DateBlock date={start} locale={locale} now={new Date(now)} />}
      title={title}
      time={draft.time || '--:--'}
      place={draft.venue || t('venueTbc')}
      say={sayOf(
        {
          ...draft,
          levelGap: null,
          sport: sportName.toLocaleLowerCase(),
          wanted: (draft.positions as GamePosition[]).map((p) =>
            t(`positions.${p}`).toLocaleLowerCase(),
          ),
        },
        tLead,
        locale,
      )}
      // Others see the open places; one of them is the reader's.
      count={{ taken, capacity, mine: placesLeft > 0 ? 'next' : null, unit: t('card.people') }}
      countLabel={t('card.places', { taken, capacity })}
      you={t('card.you')}
    />
  )
}
