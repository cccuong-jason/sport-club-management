'use client'

import { ChevronUp } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import type { CSSProperties } from 'react'
import { Icon, SportIcon } from '@/components/icons/Icon'
import { Surface } from '@/components/match/Surface'
import { pinSport, type LatLng, type MapPin } from '@/lib/games-map'
import { sportBar } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { kickoffTime, weekdayDate, whenKey } from './time'

/*
 * The peeking sheet's compact card (phones, ADR 0055): one place in view, the one nearest the
 * player when they shared their position, else the one whose next game starts soonest. A small
 * cut card like the match cards (v5): the sport's bar, the kick-off block. Tapping it opens the
 * list at that place's first game.
 * Its own lazy chunk: it costs the page's first load nothing.
 */

/** Squared distance on a small patch of the earth (longitude shrinks with latitude). */
const dist2 = (a: LatLng, b: LatLng) => {
  const k = Math.cos((a.lat * Math.PI) / 180)
  return (a.lat - b.lat) ** 2 + ((a.lng - b.lng) * k) ** 2
}

/** The place the peek card shows: nearest to `me` when known, else the soonest next game. */
export function peekPin(pins: MapPin[], me: LatLng | null): MapPin | null {
  let best: MapPin | null = null
  for (const p of pins) {
    if (!best) best = p
    else if (
      me ? dist2(p.location, me) < dist2(best.location, me) : p.next.startsAt < best.next.startsAt
    )
      best = p
  }
  return best
}

export default function PeekCard({
  pins,
  me,
  now,
  onOpen,
}: {
  /** The places in view. */
  pins: MapPin[]
  me: LatLng | null
  now: Date
  onOpen: (pin: MapPin) => void
}) {
  const t = useTranslations('GamesMap')
  const tMatch = useTranslations('Match')
  const tSports = useTranslations('Sports')
  const locale = useLocale()
  const pin = peekPin(pins, me)
  if (!pin) {
    return (
      <p className="flex h-full items-center bg-surface px-3 text-sm text-muted-foreground">
        {t('peek.none')}
      </p>
    )
  }
  const next = pin.next
  const sport = pinSport(pin)
  const w = whenKey(next.startsAt, now)
  const day = w ? t(`when.${w}`) : weekdayDate(next.startsAt, locale)
  const time = kickoffTime(next.startsAt, locale)
  const sportName = tSports.has(next.sport as Parameters<typeof tSports>[0])
    ? tSports(next.sport as Parameters<typeof tSports>[0])
    : next.sport
  const detail =
    next.kind === 'match'
      ? next.hostName
      : tMatch.has(`formats.${next.format}` as Parameters<typeof tMatch>[0])
        ? tMatch(`formats.${next.format}` as Parameters<typeof tMatch>[0])
        : next.format
  const reason = me ? t('peek.nearest') : t('peek.soonest')
  return (
    <button
      type="button"
      data-peek-card
      onClick={() => onOpen(pin)}
      style={sportBar(sport) as CSSProperties}
      className="cut-card mc-card flex h-[4.5rem] w-full items-stretch text-left text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {/* The sport's court behind the content, as on the match cards (#51). */}
      <Surface sport={next.sport} pitchType={next.kind === 'match' ? next.pitchType : null} />
      {/* Its words are its name, in reading order: why, where, what, when. */}
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 pl-3 pt-[3px]">
        <span className="caps flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <SportIcon sport={sport} className="size-3.5 shrink-0" />
          <span className="truncate">
            {reason} · {sportName}
            {pin.count > 1 && ` · ${t('popup.here', { count: pin.count })}`}
          </span>
        </span>
        <span className="truncate text-sm font-semibold leading-tight">{pin.venueName}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          {next.kind === 'game' && (
            <Icon name="confirmation_number" className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{detail}</span>
          {next.kind === 'game' && (
            // Status on a solid plate: the court never shows through under it.
            <span
              className={cn(
                'shrink-0 px-1 font-semibold',
                next.placesLeft > 0 ? 'plate-ok text-success' : 'bg-surface-strong text-foreground',
              )}
            >
              {t('popup.placesLeft', { count: next.placesLeft })}
            </span>
          )}
        </span>
      </span>
      <span className="my-2.5 ml-2 flex shrink-0 flex-col items-center justify-center bg-board px-2 text-board-foreground">
        <span className="numerals text-lg">{time}</span>
        <span className="caps mt-0.5 text-[0.6875rem] leading-none text-board-muted">{day}</span>
      </span>
      <span className="sr-only">{t('peek.open')}</span>
      <span className="grid w-8 shrink-0 place-items-center text-muted-foreground">
        <ChevronUp aria-hidden className="size-4" />
      </span>
    </button>
  )
}
