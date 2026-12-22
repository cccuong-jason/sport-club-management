'use client'

import { Check, X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import type { CSSProperties } from 'react'
import { Icon, SportIcon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'
import { pinSport, type MapPin } from '@/lib/games-map'
import { Kickoff, Shield, SportLine, TrustMark, trustKeyOf } from '@/components/match/parts'
import { Surface } from '@/components/match/Surface'
import { Tag } from '@/components/match/Tag'
import { sportBar } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { sportBg } from './sport-style'
import { kickoffTime, weekdayDate, whenKey } from './time'

/*
 * What the map draws (ADR 0055): a pin per place (the sport's glyph, the number of open games),
 * clusters, the player's approximate position and the popup. Pins are real buttons with full
 * labels; the list stays the primary way through the games, the map is a second way in.
 *
 * Visual system v5 (DESIGN.md 5.1 and 9): sharp and flat. A pin is a solid block in the
 * foreground colour (ink on the light map, off-white on the dark one) with the sport's thin bar
 * on top; colour is status only: a green check square when a game fits the viewer, an amber
 * blinking square when the next one closes soon. The popup is a cut card like the match cards.
 */

/** The status marks on a pin or a cluster: fits (green check), closing soon (amber, blinking). */
export function PinMarks({ fits, closing }: { fits: boolean; closing: boolean }) {
  return (
    <>
      {fits && (
        <span
          aria-hidden
          className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center bg-success text-success-foreground"
        >
          <Check className="size-3" strokeWidth={3} />
        </span>
      )}
      {closing && (
        <span aria-hidden className="blink absolute -left-1 -top-1 size-2.5 bg-warning" />
      )}
    </>
  )
}

/** The sport's thin bar along a block's top edge (the only hue that is not a status). */
export function SportBar({ sport, className }: { sport: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('absolute inset-x-0 top-0 h-[3px]', sportBg(sport), className)}
    />
  )
}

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
      <span
        className={cn(
          'relative flex h-8 items-center gap-1 pl-1.5 pr-2 pt-[3px]',
          // The chosen place is inverted: the page colour with a foreground frame of space.
          active
            ? 'bg-background text-foreground ring-2 ring-inset ring-foreground'
            : 'bg-foreground text-background',
          'group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background',
        )}
      >
        <SportBar sport={sport} />
        <SportIcon sport={sport} className="size-4" />
        <span className="numerals min-w-[1ch] text-lg">{pin.count}</span>
        {pin.games > 0 && <Icon name="confirmation_number" className="-ml-0.5 size-3.5" />}
        <PinMarks fits={pin.fitsLevel === true} closing={closing} />
      </span>
      <span
        aria-hidden
        className="h-1.5 w-3 bg-foreground [clip-path:polygon(0_0,100%_0,50%_100%)]"
      />
    </button>
  )
}

/** The player's rounded position: a dot in a faint disc about the rounding's size (SVG). */
export function MeDot({ label }: { label: string }) {
  return (
    <svg role="img" aria-label={label} viewBox="0 0 60 60" className="block size-[60px]">
      <circle cx="30" cy="30" r="30" style={{ fill: 'hsl(var(--map-me) / 0.12)' }} />
      <circle
        cx="30"
        cy="30"
        r="9"
        style={{ fill: 'hsl(var(--map-me))', stroke: 'hsl(var(--background))', strokeWidth: 3 }}
      />
    </svg>
  )
}

/**
 * The popup: a small cut card like the match cards (v5). The sport line and close, the place
 * and its trust mark, its district; then the next game: the kick-off block and either the host
 * team's crest (a match between teams) or the places left (a game of individual players, which
 * links to its page). No money, like the cards.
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
  const locale = useLocale()
  const next = pin.next
  const w = whenKey(next.startsAt, now)
  const day = w ? t(`when.${w}`) : weekdayDate(next.startsAt, locale)
  const trust = trustKeyOf(pin.venueStatus)
  const formatKey = next.kind === 'game' ? (`formats.${next.format}` as const) : null
  const kind =
    formatKey && tMatch.has(formatKey as Parameters<typeof tMatch>[0])
      ? tMatch(formatKey as Parameters<typeof tMatch>[0])
      : null
  return (
    <div
      role="dialog"
      aria-label={pin.venueName}
      style={sportBar(next.sport) as CSSProperties}
      className="scm-popup cut-card mc-card w-[17rem] text-foreground"
    >
      {/* The sport's court behind the content, as on the match cards (#51). */}
      <Surface sport={next.sport} pitchType={next.kind === 'match' ? next.pitchType : null} />
      <div className="flex items-start gap-2 pl-3.5 pt-3">
        <div className="min-w-0 flex-1 pt-1.5">
          <SportLine sport={next.sport} label={sportLabel} kind={kind} />
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('popup.close')}
          className="mr-2 grid size-11 shrink-0 place-items-center text-muted-foreground hover:bg-surface-raised hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <X aria-hidden className="size-5" />
        </button>
      </div>
      <div className="px-3.5">
        <p className="flex min-w-0 items-center gap-1 text-base font-semibold leading-tight">
          <span className="line-clamp-2">{pin.venueName}</span>
          {trust && (
            <TrustMark trust={trust} label={tMatch(`venueTrust.${trust}`)} className="size-4" />
          )}
        </p>
        {pin.district && <p className="mt-0.5 text-sm text-muted-foreground">{pin.district}</p>}
      </div>
      <div className="flex items-center gap-3 px-3.5 py-3">
        <Kickoff time={kickoffTime(next.startsAt, locale)} day={day} />
        {next.kind === 'match' ? (
          <span className="flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
            <Shield name={next.hostName} className="w-9 text-sm" />
            <span className="caps line-clamp-2 text-sm leading-tight">{next.hostName}</span>
          </span>
        ) : (
          <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
            <span className="caps inline-flex items-center gap-1 text-sm text-muted-foreground">
              <Icon name="confirmation_number" className="size-4" />
              {t('popup.ticket')}
            </span>
            {/* Status on a solid plate: the court never shows through under it. */}
            <Tag tone={next.placesLeft > 0 ? 'ok' : 'mute'}>
              {t('popup.placesLeft', { count: next.placesLeft })}
            </Tag>
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 bg-surface-raised py-1 pl-3.5 pr-1">
        <span className="text-sm text-muted-foreground">
          {t('popup.here', { count: pin.count })}
        </span>
        {next.kind === 'game' ? (
          <Link href={`/games/${next.id}`} className="btn btn-ghost">
            {t('popup.openGame')}
          </Link>
        ) : (
          <button type="button" onClick={onView} className="btn btn-ghost">
            {t('popup.view')}
          </button>
        )}
      </div>
    </div>
  )
}
