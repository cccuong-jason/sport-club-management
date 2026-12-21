'use client'

import { ArrowRight, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { Icon, SportIcon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'
import { pinSport, type MapPin } from '@/lib/games-map'
import { Led, Shield, Slot, TrustMark, trustKeyOf } from '@/components/match/parts'
import { relativeDay } from '@/lib/kickoff'
import { formatVnd, formatVndCompact } from '@/lib/money'
import { cn } from '@/lib/utils'
import { sportBg } from './sport-style'
import { kickoffTime, weekdayDate } from './time'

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
  const sport = pinSport(pin)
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
          className="scm-pin-pulse pointer-events-none absolute -top-2.5 left-1/2 -ml-6 size-12 rounded-full ring-2 ring-sticker-sun"
        />
      )}
      <span
        className={cn(
          // No outline (calm): the lamp glow lifts the pin; fit and the open pin are lit rings
          // (box shadows in games-map.css).
          'scm-pin-lit relative flex h-8 items-center gap-1 rounded-md bg-night-raised py-0.5 pl-0.5 pr-1.5 text-night-text',
          pin.fitsLevel && 'scm-pin-fit',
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
      <span aria-hidden className="relative -mt-[5px] size-2.5 rotate-45 bg-night-raised" />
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
        className="absolute -inset-5 rounded-full"
        style={{ background: 'hsl(var(--map-me) / 0.12)' }}
      />
      <span
        aria-hidden
        className="absolute inset-0 rounded-full shadow-float ring-[3px] ring-inset ring-white"
        style={{ background: 'hsl(var(--map-me))' }}
      />
    </span>
  )
}

/**
 * The scoreboard popup, calm like the cards (DESIGN.md 5.1, no outlines): the sport line, the
 * place's name with its trust mark, then its next game. A team match shows the host's shield
 * against the open slot; a game paid per player shows its ticket against the places left and
 * links to the game's page. Money is compact (the full amount for screen readers), with the
 * card's "per team" / "per player" caption.
 */
export function PinPopup({
  pin,
  sportLabel,
  now,
  onClose,
  onView,
}: {
  pin: MapPin
  sportLabel: string
  now: Date
  onClose: () => void
  onView: () => void
}) {
  const t = useTranslations('GamesMap')
  const tMatch = useTranslations('Match')
  const tMoney = useTranslations('Money')
  const locale = useLocale()
  const next = pin.next
  const rel = relativeDay(next.startsAt, now)
  const caption = rel ? tMatch(`ledDay.${rel}`) : weekdayDate(next.startsAt, locale)
  const trust = trustKeyOf(pin.venueStatus)
  const units = {
    thousands: (amount: string) => tMoney('thousands', { amount }),
    millions: (amount: string) => tMoney('millions', { amount }),
  }
  const person = next.kind === 'game'
  // A zero team share (the host pays the pitch) reads as no fee; a free game says free.
  const amount = person ? next.pricePerPerson : next.fee || null
  const noPrice = person ? tMatch('price.free') : tMatch('price.none')
  return (
    <div
      role="dialog"
      aria-label={pin.venueName}
      // A small night card: its LED housing is card art, like the match card's (DESIGN.md 5.1).
      data-card-art
      className="scm-popup w-[17rem] overflow-hidden rounded-xl bg-night text-night-text"
    >
      <div className="flex items-start gap-2 px-3 pt-2.5">
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <span className="fl-caps inline-flex h-[1.375rem] max-w-full items-center gap-1.5 rounded-full bg-night-raised pl-0.5 pr-2 text-[0.6875rem] tracking-[0.08em]">
            <span
              aria-hidden
              className={cn(
                'grid size-[1.125rem] shrink-0 place-items-center rounded-full text-white',
                sportBg(next.sport),
              )}
            >
              <SportIcon sport={next.sport} className="size-3" />
            </span>
            <span className="truncate">{sportLabel}</span>
          </span>
          <span className="flex min-w-0 max-w-full items-center gap-1 text-sm font-semibold leading-tight">
            <span className="line-clamp-2">{pin.venueName}</span>
            {trust && (
              <TrustMark trust={trust} label={tMatch(`venueTrust.${trust}`)} className="size-3.5" />
            )}
          </span>
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('popup.close')}
          className="-mr-1.5 grid size-7 shrink-0 place-items-center rounded-full text-night-muted hover:bg-night-raised hover:text-night-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-beam"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      <div className="scm-popup-stage flex items-center justify-around gap-2 px-3 py-3">
        {next.kind === 'match' ? (
          <Shield name={next.hostName} className="w-10" />
        ) : (
          <span className="grid h-11 w-10 place-items-center rounded-lg bg-night-raised">
            <Icon name="confirmation_number" className="size-6 text-night-text" />
            <span className="sr-only">{t('popup.ticket')}</span>
          </span>
        )}
        <Led time={kickoffTime(next.startsAt, locale)} sub={{ date: caption, end: '' }} />
        {next.kind === 'match' ? (
          <Slot className="w-10" />
        ) : (
          <span
            aria-hidden
            className="fl-slot grid h-11 w-10 place-items-center rounded-lg bg-signal/10"
          >
            <span className="fl-slot-mark text-xl">{next.placesLeft}</span>
          </span>
        )}
      </div>
      <div className="flex items-end justify-between gap-2 px-3 pb-2.5 text-xs text-night-muted">
        <span className="flex min-w-0 flex-col">
          {next.kind === 'match' ? (
            <span className="fl-caps truncate tracking-[0.06em]">{next.hostName}</span>
          ) : (
            <>
              <span className="fl-caps truncate tracking-[0.06em]">
                {tMatch.has(`formats.${next.format}` as Parameters<typeof tMatch>[0])
                  ? tMatch(`formats.${next.format}` as Parameters<typeof tMatch>[0])
                  : next.format}
              </span>
              <span className="text-night-text">
                {t('popup.placesLeft', { count: next.placesLeft })}
              </span>
            </>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end">
          {amount ? (
            <span className="font-heading text-lg leading-none text-night-text">
              <span aria-hidden>{formatVndCompact(amount, units)}</span>
              <span className="sr-only">{formatVnd(amount)}</span>
            </span>
          ) : (
            <span className="fl-caps text-[0.6875rem] leading-tight text-night-text">
              {noPrice}
            </span>
          )}
          <span className="fl-caps mt-1 text-[0.625rem] leading-tight">
            {person ? tMatch('price.person') : tMatch('price.team')}
          </span>
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 bg-night-raised/70 px-3 py-1.5 text-xs">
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
