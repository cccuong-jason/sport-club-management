import type { CSSProperties, ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { SportBall } from '@/components/sport-art/SportArt'
import { courtOf, seatsOf, type CourtLines, type Seat, type SeatsOf } from '@/lib/seats'
import { sportArt } from '@/lib/sport-art'

/*
 * The court of a sport in its own colour, and the shirts on it (ADR 0079). Decoration: how many places
 * are taken stands in words beside it. CSS in styles/play.css.
 */

/** The colour of a sport's court, and football's grass over it. */
export function courtStyle(sport: string): CSSProperties {
  const { key, plate } = sportArt(sport)
  return {
    '--play': `hsl(var(--play-${key === 'all' ? 'other' : key}))`,
    ...(key === 'football' && plate && { '--grass': `url(${plate.src})` }),
  } as CSSProperties
}

const LINES: Record<CourtLines, readonly string[]> = {
  pitch: ['M0 6H350M118 6a57 46 0 0 0 114 0M88 200V152H262V200'],
  net: ['M40 -4V200M310 -4V200M175 0V84M175 116V200M40 84H310M40 116H310', 'M20 100H330'],
  hoop: [
    'M120 200V120H230V200M120 120a55 40 0 0 1 110 0M36 200V150a139 124 0 0 1 278 0V200M0 6H350',
  ],
  floor: ['M24 -4V200M326 -4V200'],
}

const TEE = 'M8 4L2 8.5l3 4L7 11v10h10V11l2 1.5 3-4L16 4a4 4 0 01-8 0z'

export function CourtShirt({
  open,
  mine = false,
  ask = true,
}: {
  open: boolean
  mine?: boolean
  /** A free place wears a question mark; not where the shirts are too small to read one. */
  ask?: boolean
}) {
  return (
    <span className="court-shirt" data-open={open || undefined} data-mine={mine || undefined}>
      <svg viewBox="0 0 24 24" aria-hidden>
        <path d={TEE} />
      </svg>
      {ask && open && <i>?</i>}
    </span>
  )
}

/** The lines of a court and what stands on it, top row first. */
export function CourtFloor({
  sport,
  rows,
  crowd = false,
  children,
}: {
  sport: string
  /** How many rows stand on it: more rows, smaller shirts. */
  rows: number
  /** A plain crowd stands on it, on both sides of any net: the net is left out. */
  crowd?: boolean
  children: ReactNode
}) {
  return (
    <div className="court-floor" data-rows={rows}>
      <svg viewBox="0 0 350 196" preserveAspectRatio="none" aria-hidden className="floor-lines">
        {LINES[crowd && courtOf(sport) === 'net' ? 'floor' : courtOf(sport)].map((d, i) => (
          <path key={d} d={d} data-net={i > 0 || undefined} />
        ))}
      </svg>
      {children}
    </div>
  )
}

/** The line-up of a game: who is in and which places are free, never a name. */
export function LineUp({
  sport,
  teams,
  ...places
}: SeatsOf & {
  sport: string
  /** A match between teams: the two words under the shirts, the other team first. */
  teams?: readonly [string, string]
}) {
  const t = useTranslations('Match')
  const { kind, rows } = seatsOf(places)
  const word = (s: Seat, row: number) => {
    if (teams) return teams[row]
    if (s.mine) return t('card.you')
    if (!s.position) return t(s.open ? 'seat.open' : 'seat.taken')
    const name = t(`positions.${s.position}`)
    return s.count > 1 ? `${s.count} ${name.toLocaleLowerCase()}` : name
  }
  const all = rows.flat()
  return (
    <CourtFloor sport={sport} rows={rows.length} crowd={kind === 'plain'}>
      <div aria-hidden className="court-rows" data-kind={kind}>
        {/* Without positions the numbers are the fact, and the shirts only show them. */}
        {kind === 'plain' && (
          <p>
            {t('seat.count', {
              taken: all.filter((s) => !s.open).length,
              left: all.filter((s) => s.open).length,
            })}
          </p>
        )}
        {rows.map((row, i) => (
          <div key={i}>
            {row.map((s, j) => (
              <span key={j} className="court-seat">
                <CourtShirt open={s.open} mine={s.mine} ask={kind === 'named'} />
                {kind === 'named' && word(s, i)}
              </span>
            ))}
          </div>
        ))}
      </div>
    </CourtFloor>
  )
}

/** The small court of a row: the time and the ball. Upright: only one big time of a screen leans. */
export function CourtTile({ sport, time, day }: { sport: string; time: string; day?: string }) {
  return (
    <span className="court-tile" style={courtStyle(sport)}>
      {day && <small>{day}</small>}
      <b data-kickoff>{time}</b>
      <SportBall sport={sport} size={48} />
    </span>
  )
}
