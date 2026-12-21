'use client'

import type { VenueStatus } from '@scm/contract'
import { ArrowRight, BadgeCheck, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { Icon, SportIcon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'
import type { MapPin } from '@/lib/games-map'
import type { SportCount } from '@/lib/map-clusters'
import { formatVnd } from '@/lib/money'
import { monogram } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { sportBg } from './sport-style'
import { kickoffParts, weekdayDate } from './time'

/*
 * What the map draws (ADR 0055): a pin per place ("a mini card": the sport's colour and filled
 * icon, the number of open games), clusters at low zoom, the player's approximate position and
 * the scoreboard popup. Pins are real buttons with full labels; the list stays the primary way
 * through the games, the map is a second way in.
 *
 * Floodlight (DESIGN.md section 9): pins, clusters and the popup are night objects lit from
 * above in both themes, like the match cards; only the basemap follows the theme. The sport
 * keeps its colour on the icon tile; lime means "fits you" (the ring) and actions only. A place
 * with games paid per player (ADR 0053) carries a small ticket mark after its count.
 */

type PinProps = {
  pin: MapPin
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
          className="scm-pin-pulse pointer-events-none absolute -top-2.5 left-1/2 -ml-6 size-12 rounded-full border-2 border-sticker-sun"
        />
      )}
      <span
        className={cn(
          'scm-pin-lit relative flex h-8 items-center gap-1 rounded-md border bg-night-raised py-0.5 pl-0.5 pr-1.5 text-night-text',
          pin.fitsLevel
            ? 'scm-pin-fit border-signal'
            : active
              ? 'border-beam'
              : 'border-night-muted/30',
          active && 'scm-pin-active',
          'group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background',
        )}
      >
        <span className={cn('grid size-6 place-items-center rounded text-white', sportBg(sport))}>
          <SportIcon sport={sport} className="size-4" />
        </span>
        <span className="min-w-[1ch] font-led text-base leading-none tabular-nums">
          {pin.count}
        </span>
        {pin.games > 0 && (
          <Icon name="confirmation_number" className="-ml-0.5 size-3.5 text-night-muted" />
        )}
      </span>
      <span
        aria-hidden
        className={cn(
          'relative -mt-[5px] size-2.5 rotate-45 border-b border-r bg-night-raised',
          pin.fitsLevel ? 'border-signal' : active ? 'border-beam' : 'border-night-muted/30',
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
      className="scm-cluster flex size-14 flex-col items-center justify-center outline-none transition-transform duration-fast hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <span className="fl-led-digits text-2xl">{total}</span>
      <span aria-hidden className="mt-1 flex gap-0.5">
        {sports.slice(0, 4).map((s) => (
          <span
            key={s.sport}
            className={cn('size-1.5 rounded-full ring-1 ring-night-text/50', sportBg(s.sport))}
          />
        ))}
      </span>
    </button>
  )
}

const POPUP_ACTION =
  'inline-flex min-h-8 items-center gap-1 rounded font-bold text-action hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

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

/**
 * The scoreboard popup: the place's next game and how many games are there. A team match shows
 * the host's crest against the open slot; a game paid per player shows its ticket mark against
 * the places left, and links to the game's page.
 */
export function PinPopup({
  pin,
  sportLabel,
  statusLabel,
  now,
  onClose,
  onView,
}: {
  pin: MapPin
  sportLabel: string
  statusLabel: (s: VenueStatus) => string
  now: Date
  onClose: () => void
  onView: () => void
}) {
  const t = useTranslations('GamesMap')
  const tMatch = useTranslations('Match')
  const locale = useLocale()
  const next = pin.next
  const when = kickoffParts(next.startsAt, now, locale)
  const day = when.when ? t(`when.${when.when}`) : weekdayDate(next.startsAt, locale)
  const verified = pin.venueStatus === 'verified' || pin.venueStatus === 'owner_claimed'
  return (
    <div
      role="dialog"
      aria-label={pin.venueName}
      className="scm-popup w-[17rem] overflow-hidden rounded-md border border-night-muted/25 bg-night text-night-text"
    >
      <div
        className={cn(
          'flex items-start gap-1.5 px-2 py-1.5 text-xs text-white',
          sportBg(next.sport),
        )}
      >
        <SportIcon sport={next.sport} className="mt-px size-4 shrink-0" />
        <span className="sr-only">{sportLabel}</span>
        {/* The name gets the width (two lines at most); the venue's trust sits under it. */}
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <span className="fl-caps line-clamp-2 tracking-[0.06em]">{pin.venueName}</span>
          {pin.venueStatus && (
            <span className="inline-flex items-center gap-0.5 rounded bg-night/50 px-1 py-0.5 font-semibold">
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
      <div className="scm-popup-stage flex items-center justify-around gap-2 px-3 py-3">
        {next.kind === 'match' ? (
          <span className="fl-shield w-10" aria-hidden>
            <span className="fl-shield-metal" />
            <span className="fl-shield-face" />
            <span className="fl-shield-mark text-sm">{monogram(next.hostName)}</span>
          </span>
        ) : (
          <span className="grid h-11 w-10 place-items-center rounded-md border border-night-muted/30 bg-night-raised">
            <Icon name="confirmation_number" className="size-6 text-night-text" />
            <span className="sr-only">{t('popup.ticket')}</span>
          </span>
        )}
        <span className="fl-led flex flex-col items-center px-2.5 pb-1 pt-1.5">
          <span className="fl-led-digits relative text-[2rem]">{when.time}</span>
          <span className="fl-caps relative mt-1 whitespace-nowrap text-[0.6875rem] leading-tight tracking-[0.1em] text-led-dim">
            {day}
          </span>
        </span>
        <span
          aria-hidden
          className="fl-slot grid h-11 w-10 place-items-center rounded-md border-2 border-dashed border-signal bg-signal/[0.06]"
        >
          <span className={cn('fl-slot-mark text-xl', next.kind === 'match' && 'fl-pulse')}>
            {next.kind === 'match' ? '?' : next.placesLeft}
          </span>
        </span>
      </div>
      {next.kind === 'match' ? (
        <div className="flex items-baseline justify-between gap-2 px-3 pb-2 text-xs text-night-muted">
          <span className="fl-caps min-w-0 truncate tracking-[0.06em]">{next.hostName}</span>
          <span className="shrink-0 text-sm font-bold text-night-text tabular-nums">
            {next.fee === null || next.fee === 0
              ? t('popup.noFee')
              : t('popup.perTeam', { amount: formatVnd(next.fee) })}
          </span>
        </div>
      ) : (
        <div className="flex items-end justify-between gap-2 px-3 pb-2 text-xs text-night-muted">
          <span className="flex min-w-0 flex-col">
            <span className="fl-caps truncate tracking-[0.06em]">
              {tMatch.has(`formats.${next.format}` as Parameters<typeof tMatch>[0])
                ? tMatch(`formats.${next.format}` as Parameters<typeof tMatch>[0])
                : next.format}
            </span>
            <span className="text-night-text">
              {t('popup.placesLeft', { count: next.placesLeft })}
            </span>
          </span>
          <span className="shrink-0 text-sm font-bold text-night-text tabular-nums">
            {next.pricePerPerson === 0
              ? t('popup.free')
              : t('popup.perPlayer', { amount: formatVnd(next.pricePerPerson) })}
          </span>
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-night-muted/20 px-3 py-1.5 text-xs">
        <span className="text-night-muted">{t('popup.here', { count: pin.count })}</span>
        {next.kind === 'game' ? (
          <Link href={`/games/${next.id}`} className={POPUP_ACTION}>
            {t('popup.openGame')}
            <ArrowRight aria-hidden className="size-3.5" />
          </Link>
        ) : (
          <button type="button" onClick={onView} className={POPUP_ACTION}>
            {t('popup.view')}
            <ArrowRight aria-hidden className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  )
}
