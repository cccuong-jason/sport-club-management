import { ArtWake } from './ArtWake'
import { Drawn } from './Drawn'
import { pictureOf } from './picture'
import { isOne, type Shown } from './shown'

/**
 * A picture of the art pack (ADR 0065), drawn by the server and there with the first paint. Always
 * decoration: the words beside it say what it means. One person fills the box of a `player`, a scene
 * the width it is given.
 */
export function Art({
  still = false,
  after,
  className,
  ...shown
}: Shown & {
  /** Never moves, and loads nothing. */
  still?: boolean
  /** Seconds it waits, so a line does not move as one. */
  after?: number
  className?: string
}) {
  return (
    <Drawn
      pic={pictureOf(shown)}
      one={isOne(shown)}
      sport={('sport' in shown && shown.sport) || undefined}
      className={className}
    >
      {!still && <ArtWake shown={shown} after={after} />}
    </Drawn>
  )
}
