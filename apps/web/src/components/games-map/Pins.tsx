'use client'

import { SportIcon } from '@/components/icons/Icon'
import { pinSport, type MapPin } from '@/lib/games-map'
import { markerBox, PILE_MAX, type MarkerLook, type SportCount } from '@/lib/map-clusters'
import { sportArt } from '@/lib/sport-art'
import { cn } from '@/lib/utils'

/*
 * What the map draws (ADR 0060): one marker per place, the balls of the sports played there with
 * the number of games under them; a place with one game shows its ball and the kick-off time.
 * Markers are real buttons with full labels (place, games, next kick-off, fits, closing soon);
 * nothing but those plain words is drawn. The size is markerBox's (lib/map-clusters), the box
 * the no-overlap rule uses.
 */

/** A sport's ball cutout; a sport without its own render shows its icon. */
export function MapBall({ sport, className }: { sport: string; className?: string }) {
  const { ball } = sportArt(sport)
  return ball ? (
    // eslint-disable-next-line @next/next/no-img-element -- sized, versioned and immutable already
    <img
      src={ball.small}
      alt=""
      width={ball.width}
      height={ball.height}
      draggable={false}
      className={cn('map-ball', className)}
    />
  ) : (
    <SportIcon sport={sport} className={cn('map-ball', className)} />
  )
}

/** The balls and the label under them, drawn at exactly markerBox's size. */
export function Pile({
  sports,
  total,
  label,
  look,
}: {
  /** Most common first. */
  sports: readonly SportCount[]
  total: number
  /** "9 games", or the kick-off time of the only one. */
  label: string
  look: MarkerLook
}) {
  const box = markerBox(sports.length, total, look)
  return (
    <span
      aria-hidden
      className="map-pile"
      data-pile={box.pile.balls}
      style={{ width: box.w, height: box.h }}
    >
      <span className="map-balls" style={{ width: box.pile.w, height: box.pile.h }}>
        {sports.slice(0, PILE_MAX).map((s) => (
          <MapBall key={s.sport} sport={s.sport} />
        ))}
      </span>
      <b style={{ fontSize: box.font, lineHeight: `${box.line}px` }}>{label}</b>
    </span>
  )
}

/** The place's sports, the one its next game is in first on a tie. */
const pinSports = (pin: MapPin): SportCount[] => {
  const first = pinSport(pin)
  return [...pin.sports].sort(
    (a, b) => b.count - a.count || Number(b.sport === first) - Number(a.sport === first),
  )
}

export function VenuePin({
  pin,
  label,
  text,
  look,
  active,
  onSelect,
  onHover,
}: {
  pin: MapPin
  /** The full label, for screen readers. */
  label: string
  /** What is drawn under the balls. */
  text: string
  look: MarkerLook
  active: boolean
  onSelect: () => void
  onHover: (on: boolean) => void
}) {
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
      className="map-marker"
    >
      <Pile sports={pinSports(pin)} total={pin.count} label={text} look={look} />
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
