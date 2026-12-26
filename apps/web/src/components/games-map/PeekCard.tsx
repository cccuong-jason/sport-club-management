'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { CSSProperties } from 'react'
import { pinSport, type LatLng, type MapPin } from '@/lib/games-map'
import { sportColors } from '@/lib/sport-art'
import { MapBall } from './MapBall'
import { kickoffTime, weekdayDate, whenKey } from './time'

/*
 * The peeking sheet's compact card (phones, ADR 0055): one place in view, the one nearest the
 * player when they shared their position, else the one whose next game starts soonest. A small
 * card in the sport's tint: its ball, the kick-off, the place. Tapping it opens that place in
 * the list.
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
  const locale = useLocale()
  const pin = peekPin(pins, me)
  if (!pin) {
    return (
      <p className="flex h-full items-center rounded-lg bg-surface px-4 text-sm text-muted-foreground">
        {t('peek.none')}
      </p>
    )
  }
  const { next } = pin
  const w = whenKey(next.startsAt, now)
  const day = w ? t(`when.${w}`) : weekdayDate(next.startsAt, locale)
  const sport = pinSport(pin)
  return (
    <button
      type="button"
      data-peek-card
      onClick={() => onOpen(pin)}
      style={sportColors(sport) as CSSProperties}
      className="peek-card"
    >
      {/* Its words are its name, in reading order: when, where, why. */}
      <MapBall sport={next.sport} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline gap-2">
          <b>{kickoffTime(next.startsAt, locale)}</b>
          <span className="truncate text-sm font-medium">{day}</span>
        </span>
        <span className="truncate text-[0.9375rem] font-semibold leading-tight">
          {pin.venueName}
        </span>
      </span>
      <span className="shrink-0 text-sm font-semibold">
        {me ? t('peek.nearest') : t('peek.soonest')}
      </span>
      <span className="sr-only">{t('peek.open')}</span>
    </button>
  )
}
