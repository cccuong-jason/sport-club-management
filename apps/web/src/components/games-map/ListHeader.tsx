'use client'

import { ArrowLeft, SlidersHorizontal } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, type ReactNode } from 'react'
import { useDistance } from '@/components/match/Distance'
import { TrustMark, trustKeyOf } from '@/components/match/parts'
import type { MapPin } from '@/lib/games-map'

/** The list's header while games are browsed one by one: the place or the sport, and "Back". */
export function PlaceHeader({
  title,
  count,
  atLeast,
  pin,
  onBack,
}: {
  title: string
  count: number
  atLeast: boolean
  /** The open place, for its trust mark and distance; null for a sport. */
  pin: MapPin | null
  onBack: () => void
}) {
  const t = useTranslations('GamesMap')
  const tMatch = useTranslations('Match')
  const km = useDistance(pin?.location ?? null)
  const trust = pin && trustKeyOf(pin.venueStatus)
  const name = useRef<HTMLHeadingElement>(null)
  // Opened from the map or the stack: say it, and put the keyboard where the games are.
  useEffect(() => name.current?.focus({ preventScroll: true }), [title])
  return (
    <div className="flex h-full items-center gap-3">
      <div className="min-w-0 flex-1">
        <h2 ref={name} tabIndex={-1} className="deck-title flex items-center gap-1.5 outline-none">
          <span className="truncate">{title}</span>
          {trust && (
            <TrustMark
              trust={trust}
              label={tMatch(`venueTrust.${trust}`)}
              className="size-[1.125rem]"
            />
          )}
        </h2>
        <p className="truncate text-[0.90625rem] text-muted-foreground max-lg:text-sm">
          {t('place.summary', { count, plus: atLeast ? '+' : '' })}
          {km && `, ${t('place.away', { distance: km })}`}
        </p>
      </div>
      <button type="button" onClick={onBack} className="btn btn-secondary min-h-11 shrink-0 px-4">
        <ArrowLeft aria-hidden className="size-4" />
        {t('place.back')}
      </button>
    </div>
  )
}

/** The header over an area, one line: how many games are in view, the filters, and "create". */
export function AreaHeader({
  inView,
  atLeast,
  activeFilters,
  status,
  create,
  onFilters,
}: {
  inView: number
  atLeast: boolean
  activeFilters: number
  status: ReactNode
  /** The "create game" link; on a desktop it is beside the ball row instead. */
  create: ReactNode
  onFilters: () => void
}) {
  const t = useTranslations('GamesMap')
  const count = { count: inView, plus: atLeast ? '+' : '' }
  return (
    <div className="flex h-full items-center gap-2">
      {/* The status line announces changes (role=status); this heading does not repeat them. */}
      <h2 tabIndex={-1} className="deck-title min-w-0 flex-1 outline-none">
        <span className="lg:hidden">{t('header.short', count)}</span>
        <span className="max-lg:hidden">{t('header.count', count)}</span>
      </h2>
      {status}
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={onFilters}
        className="btn btn-secondary min-h-11 shrink-0 px-3.5"
      >
        <SlidersHorizontal aria-hidden className="size-4" />
        <span className="max-lg:sr-only">{t('filters.open')}</span>
        {activeFilters > 0 && (
          <>
            <span
              aria-hidden
              className="numerals grid size-5 place-items-center rounded-md bg-foreground text-xs text-background"
            >
              {activeFilters}
            </span>
            <span className="sr-only">, {t('filters.active', { count: activeFilters })}</span>
          </>
        )}
      </button>
      <span className="shrink-0 lg:hidden [&>a]:min-h-11">{create}</span>
    </div>
  )
}
