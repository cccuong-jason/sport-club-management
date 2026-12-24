'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { GamePosition, HostReliability } from '@scm/contract'
import { factsOf, levelOf } from '@/components/match/card-text'
import type { CardFormat } from '@/components/match/data'
import { GameAction } from '@/components/match/GameAction'
import { GameCard } from '@/components/match/GameCard'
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
  host: { name: string; reliability: HostReliability | null }
  /** The server's clock, so both sides render the same day word. */
  now: number
}) {
  const t = useTranslations('Match')
  const locale = useLocale()
  const format = draft.format as Extract<CardFormat, 'open_session' | 'fill_in'>
  const title = draft.note || t(`titles.${format}`, { host: host.name })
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
    <GameCard
      aria-label={t('label', { title, when: [day, draft.time].filter(Boolean).join(' ') })}
      sport={draft.sport}
      sportName={sportName}
      day={day}
      title={title}
      time={draft.time || '--:--'}
      venue={{ name: draft.venue || t('venueTbc') }}
      level={{ title: t('card.level.label'), ...levelOf({ ...draft, levelGap: null }, t) }}
      facts={factsOf(
        {
          kind: t(`formats.${format}`),
          fillIn: format === 'fill_in',
          openPositions: draft.positions as GamePosition[],
          hostReliability: host.reliability,
        },
        t,
      )}
    >
      <p className="game-action">
        <GameAction
          // Others see the open places; one of them is the reader's.
          count={{ taken, capacity, mine: placesLeft > 0 ? 'next' : null, unit: t('card.people') }}
        >
          {t(
            draft.joinMode === 'request'
              ? 'cta.request'
              : placesLeft === 1
                ? 'card.last'
                : 'cta.join',
          )}
        </GameAction>
      </p>
    </GameCard>
  )
}
