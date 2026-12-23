'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { HostReliability } from '@scm/contract'
import { durationText, initialOf, levelText } from '@/components/match/card-text'
import type { CardFormat } from '@/components/match/data'
import { GameAction } from '@/components/match/GameAction'
import { Figure, GameCard } from '@/components/match/GameCard'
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
  let end =
    start && draft.time && draft.endTime
      ? new Date(`${draft.date}T${draft.endTime}:00+07:00`)
      : null
  // Past midnight, as the server action reads it.
  if (start && end && end <= start) end = new Date(end.getTime() + 24 * 3_600_000)
  const length = start && durationText(start, end, t)
  const { capacity, taken, placesLeft } = draft
  const h = host.reliability
  return (
    <GameCard
      aria-label={t('label', { title, when: [day, draft.time].filter(Boolean).join(' ') })}
      sport={draft.sport}
      sportName={sportName}
      day={day}
      title={title}
      time={draft.time || '--:--'}
      // Others see the open places; one of them is the reader's.
      places={{ taken, capacity, mine: placesLeft > 0 ? 'next' : null }}
      placesLabel={t('card.places', { taken, capacity })}
      you={t('card.you')}
      host={{
        name: host.name,
        initial: initialOf(host.name),
        note: t('card.host.role'),
        side:
          h &&
          (h.kind === 'rate' ? (
            <Figure value={`${h.percent}%`} unit={t('card.host.onTime')} />
          ) : (
            <small>{t(h.kind === 'new' ? 'card.host.new' : 'card.host.neverCancelled')}</small>
          )),
      }}
      venue={{
        name: draft.venue || t('venueTbc'),
        note: length && t('card.until', { start: draft.time, end: draft.endTime }),
      }}
      facts={[
        { label: t('card.level.label'), value: levelText({ ...draft, levelGap: null }, t) },
        { label: t('card.format'), value: t(`formats.${format}`) },
        { label: t('card.length'), value: length },
      ]}
    >
      <p className="game-action">
        <GameAction count={{ taken, capacity, unit: t('card.people') }}>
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
