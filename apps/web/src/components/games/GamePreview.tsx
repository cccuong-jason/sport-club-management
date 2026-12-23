'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { HostReliability } from '@scm/contract'
import { hostText, levelText } from '@/components/match/card-text'
import type { CardFormat } from '@/components/match/data'
import { MatchCardFace } from '@/components/match/MatchCardFace'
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
  const kind = t(`formats.${format}`)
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
  return (
    <MatchCardFace
      // A new sport is a new ball: it drops in.
      key={draft.sport}
      data-in=""
      aria-label={t('label', { title, when: [day, draft.time].filter(Boolean).join(' ') })}
      sport={draft.sport}
      sportName={sportName}
      kind={kind}
      time={draft.time || '--:--'}
      day={day}
      title={title}
      venue={<span className="truncate">{draft.venue || t('venueTbc')}</span>}
      host={
        host.reliability && (
          <span className="truncate">{hostText(host.name, host.reliability, t)}</span>
        )
      }
      level={<span className="truncate">{levelText({ ...draft, format, levelGap: null }, t)}</span>}
    >
      <p className="btn btn-tone pointer-events-none">
        <span>{t(draft.joinMode === 'request' ? 'cta.request' : 'cta.join')}</span>
        {draft.placesLeft > 0 && (
          <small>{t('status.placesLeft', { count: draft.placesLeft })}</small>
        )}
      </p>
    </MatchCardFace>
  )
}
