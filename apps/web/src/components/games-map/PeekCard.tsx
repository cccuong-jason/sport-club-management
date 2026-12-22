'use client'

import { ChevronUp } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { Icon, SportIcon } from '@/components/icons/Icon'
import { pinSport, type LatLng, type MapPin } from '@/lib/games-map'
import { cn } from '@/lib/utils'
import { sportBg } from './sport-style'
import { kickoffTime, weekdayDate, whenKey } from './time'

/*
 * The peeking sheet's compact card (phones, ADR 0055): one place in view, the one nearest the
 * player when they shared their position, else the one whose next game starts soonest. A night
 * object like the pins and the popup. Tapping it opens the list at that place's first game.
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
      <p className="flex h-full items-center rounded-xl bg-surface px-3 text-sm text-muted-foreground">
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
      : [
          tMatch.has(`formats.${next.format}` as Parameters<typeof tMatch>[0])
            ? tMatch(`formats.${next.format}` as Parameters<typeof tMatch>[0])
            : next.format,
          t('popup.placesLeft', { count: next.placesLeft }),
        ].join(' · ')
  const reason = me ? t('peek.nearest') : t('peek.soonest')
  return (
    <button
      type="button"
      data-peek-card
      // A small night card: its LED housing is card art, like the popup's (DESIGN.md 5.1).
      data-card-art
      onClick={() => onOpen(pin)}
      className="flex h-[4.5rem] w-full items-center gap-3 rounded-xl bg-night px-3 text-left text-night-text shadow-float focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-beam focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <span
        aria-hidden
        className={cn(
          'grid size-10 shrink-0 place-items-center rounded-full text-white',
          sportBg(sport),
        )}
      >
        <SportIcon sport={sport} className="size-5" />
      </span>
      {/* Its words are its name, in reading order: why, where, what, when. */}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="fl-caps truncate text-[0.625rem] tracking-[0.08em] text-night-muted">
          {reason} · {sportName}
          {pin.count > 1 && ` · ${t('popup.here', { count: pin.count })}`}
        </span>
        <span className="truncate text-sm font-semibold leading-tight">{pin.venueName}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-night-muted">
          {next.kind === 'game' && (
            <Icon name="confirmation_number" className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{detail}</span>
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-center gap-1">
        <span className="fl-led px-1.5 py-0.5">
          <span className="fl-led-digits relative text-base">{time}</span>
        </span>
        <span className="fl-caps text-[0.625rem] leading-none tracking-[0.06em] text-night-muted">
          {day}
        </span>
      </span>
      <span className="sr-only">{t('peek.open')}</span>
      <ChevronUp aria-hidden className="size-4 shrink-0 text-night-muted" />
    </button>
  )
}
