import { cn } from '@/lib/utils'
import { figureMarkup, shadowMarkup } from './figure-markup'
import { VIEWER_LOOK, kitOf, type Kit, type Look } from './look'
import type { Moment, Move } from './moves'
import { PlayerWake } from './PlayerWake'

/*
 * The invisible player (ADR 0061): a kit in a real pose with nobody in it and "?" on the chest,
 * until somebody joins. This is one still picture as inline SVG, there with the first paint and
 * without client code; PlayerWake later loads the rig (rig.ts) that moves its parts.
 */

/** Room for a standing player; a jump, a racket and a ball may reach outside it. */
const VIEW = '-95 -232 190 240'

/** Always decoration: the words beside it say what it means. The class gives its height. */
export function Player({
  sport,
  move = 'play',
  worn = false,
  kit = kitOf(sport),
  look = VIEWER_LOOK,
  name,
  joins = false,
  shift = 0,
  still = false,
  moment,
  className,
}: {
  /** A sport id from core; null or a sport without an action stands and looks. */
  sport: string | null
  move?: Move
  /** Somebody is in the kit. */
  worn?: boolean
  kit?: Kit
  look?: Look
  /** The viewer's own name on the chest, never anybody else's. */
  name?: string
  /** It plays the moment the viewer's place is confirmed on this page (`celebrateJoin`). */
  joins?: boolean
  /** Seconds it waits, so a line does not move as one. */
  shift?: number
  /** Never moves. */
  still?: boolean
  /** Another moment of the sport's action, so two games do not look alike. */
  moment?: Moment
  className?: string
}) {
  const html =
    shadowMarkup(move, sport, moment) +
    figureMarkup({ move, sport, tail: look.tail, number: look.number, name, moment })
  return (
    <span aria-hidden className={cn('player', className)}>
      <svg
        viewBox={VIEW}
        width={190}
        height={240}
        data-player={move}
        data-sport={sport ?? undefined}
        data-kit={kit}
        data-skin={look.skin}
        data-wear={worn ? 1 : 0}
        data-joins={joins || undefined}
        data-shift={shift || undefined}
        data-moment={moment || undefined}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {!still && <PlayerWake />}
    </span>
  )
}
