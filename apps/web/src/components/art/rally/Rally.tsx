import { playAt, PLAYS } from './index'
import { RallyMotion } from './RallyMotion'
import type { Shape } from './play'
import { slotClass, slotMarkup } from './slot'

/** Asked once, on the server, so the browser is told and never guesses. */
const anyPlay = () => Math.floor(Math.random() * PLAYS)

const still = (turn: number, shape: Shape) => {
  const play = playAt(turn, shape)
  return `<div class="${slotClass(shape)}">${slotMarkup(play, play.contact)}</div>`
}

/** One sport at its contact, filling a positioned parent: a desktop's play and a phone's, of which the
 * page shows one. */
export function RallyStill({ turn }: { turn: number }) {
  return (
    <div
      className="rally"
      aria-hidden
      data-sport={playAt(turn).sport}
      dangerouslySetInnerHTML={{
        __html: still(turn, 'panel') + still(turn, 'strip'),
      }}
    />
  )
}

/**
 * The sign-in banner (ADR 0068): one ball through every sport. The server draws one contact of it,
 * another sport each visit; the browser plays on from there (RallyMotion). Decoration, but for its
 * button.
 */
export function Rally({ first = anyPlay() }: { first?: number }) {
  return (
    <>
      <RallyStill turn={first} />
      <RallyMotion first={first} />
    </>
  )
}
