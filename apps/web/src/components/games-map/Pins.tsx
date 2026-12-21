'use client'

import type { OpenMatchPin, VenueStatus } from '@scm/contract'
import { ArrowRight, BadgeCheck, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { SportIcon } from '@/components/icons/Icon'
import type { SportCount } from '@/lib/map-clusters'
import { formatVnd } from '@/lib/money'
import { monogram } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { sportBg, sportBorder } from './sport-style'
import { kickoffParts, weekdayDate } from './time'

/*
 * What the map draws (ADR 0055): a pin per place ("a mini card": the sport's colour and filled
 * icon, the number of open games), clusters at low zoom, the player's approximate position and
 * the scoreboard popup. Pins are real buttons with full labels; the list stays the primary way
 * through the games, the map is a second way in.
 */

type PinProps = {
  pin: OpenMatchPin
  label: string
  active: boolean
  closing: boolean
  onSelect: () => void
  onHover: (on: boolean) => void
}

export function VenuePin({ pin, label, active, closing, onSelect, onHover }: PinProps) {
  const sport = pin.sports[0]!.sport
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      data-pin={pin.key}
      onClick={(e) => {
        e.stopPropagation()
        onSelect()
      }}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onFocus={() => onHover(true)}
      onBlur={() => onHover(false)}
      className={cn(
        'group relative flex flex-col items-center outline-none transition-transform duration-fast ease-out',
        active ? 'z-10 scale-125' : 'hover:scale-110',
      )}
    >
      {closing && (
        <span
          aria-hidden
          className={cn(
            'scm-pin-pulse pointer-events-none absolute -top-2 left-1/2 -ml-[22px] size-11 rounded-full border-2',
            sportBorder(sport),
          )}
        />
      )}
      <span
        className={cn(
          'flex h-7 min-w-11 items-center justify-center gap-1 rounded-md border-2 px-1.5 text-sm font-bold tabular-nums text-white shadow-float',
          sportBg(sport),
          pin.fitsLevel ? 'border-action' : 'border-background',
          'group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background',
        )}
      >
        <SportIcon sport={sport} className="size-4" />
        {pin.count}
      </span>
      <span
        aria-hidden
        className={cn(
          '-mt-1.5 size-2.5 rotate-45 border-b-2 border-r-2',
          sportBg(sport),
          pin.fitsLevel ? 'border-action' : 'border-background',
        )}
      />
    </button>
  )
}

export function ClusterPin({
  total,
  sports,
  label,
  onZoom,
}: {
  total: number
  sports: SportCount[]
  label: string
  onZoom: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        onZoom()
      }}
      className="flex size-14 flex-col items-center justify-center rounded-full bg-foreground text-background shadow-float outline-none ring-4 ring-foreground/20 transition-transform duration-fast hover:scale-105 focus-visible:ring-ring"
    >
      <span className="text-base font-bold leading-none tabular-nums">{total}</span>
      <span aria-hidden className="mt-1 flex gap-0.5">
        {sports.slice(0, 4).map((s) => (
          <span key={s.sport} className={cn('size-1.5 rounded-full', sportBg(s.sport))} />
        ))}
      </span>
    </button>
  )
}

/** The player's rounded position: a dot and a soft ring (about the rounding's size). */
export function MeDot({ label }: { label: string }) {
  return (
    <span role="img" aria-label={label} className="relative block size-5">
      <span
        aria-hidden
        className="absolute -inset-5 rounded-full border border-dashed opacity-60"
        style={{ borderColor: 'hsl(var(--map-me))', background: 'hsl(var(--map-me) / 0.08)' }}
      />
      <span
        aria-hidden
        className="absolute inset-0 rounded-full border-[3px] border-white shadow-float"
        style={{ background: 'hsl(var(--map-me))' }}
      />
    </span>
  )
}

/** The scoreboard popup: the place's next game and how many games are there. */
export function PinPopup({
  pin,
  sportLabel,
  statusLabel,
  now,
  onClose,
  onView,
}: {
  pin: OpenMatchPin
  sportLabel: string
  statusLabel: (s: VenueStatus) => string
  now: Date
  onClose: () => void
  onView: () => void
}) {
  const t = useTranslations('GamesMap')
  const locale = useLocale()
  const next = pin.next
  const when = kickoffParts(next.startsAt, now, locale)
  const day = when.when ? t(`when.${when.when}`) : weekdayDate(next.startsAt, locale)
  const verified = pin.venueStatus === 'verified' || pin.venueStatus === 'owner_claimed'
  return (
    <div
      role="dialog"
      aria-label={pin.venueName}
      className="w-[17rem] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-float"
    >
      <div
        className={cn(
          'flex items-start gap-1.5 px-2 py-1.5 text-xs font-bold text-white',
          sportBg(next.sport),
        )}
      >
        <SportIcon sport={next.sport} className="mt-px size-4 shrink-0" />
        <span className="sr-only">{sportLabel}</span>
        {/* The name gets the width (two lines at most); the venue's trust sits under it. */}
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <span className="line-clamp-2">{pin.venueName}</span>
          {pin.venueStatus && (
            <span className="inline-flex items-center gap-0.5 rounded bg-black/25 px-1 py-0.5 font-semibold">
              {verified && <BadgeCheck aria-hidden className="size-3" />}
              {statusLabel(pin.venueStatus)}
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('popup.close')}
          className="-mr-1 grid size-6 shrink-0 place-items-center rounded hover:bg-black/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      <div className="flex items-center justify-around gap-2 px-3 py-3">
        <span
          aria-hidden
          className="grid size-9 place-items-center rounded-md bg-foreground text-xs font-bold text-background"
        >
          {monogram(next.hostClubName)}
        </span>
        <span className="rounded bg-stadium px-2 py-0.5 text-center text-stadium-foreground">
          <span className="block font-heading text-2xl leading-[1.1] tracking-wide tabular-nums">
            {when.time}
          </span>
          <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] opacity-80">
            {day}
          </span>
        </span>
        <span
          aria-hidden
          className="grid size-9 place-items-center rounded-md border-2 border-dashed border-foreground/70 text-sm font-bold"
        >
          ?
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-2 px-3 pb-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">{next.hostClubName}</span>
        <span className="shrink-0 text-sm font-bold text-foreground tabular-nums">
          {next.guestFee === null || next.guestFee === 0
            ? t('popup.noFee')
            : t('popup.perTeam', { amount: formatVnd(next.guestFee) })}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 border-t px-3 py-1.5 text-xs">
        <span className="text-muted-foreground">{t('popup.here', { count: pin.count })}</span>
        <button
          type="button"
          onClick={onView}
          className="inline-flex min-h-8 items-center gap-1 rounded font-bold text-action-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('popup.view')}
          <ArrowRight aria-hidden className="size-3.5" />
        </button>
      </div>
    </div>
  )
}
