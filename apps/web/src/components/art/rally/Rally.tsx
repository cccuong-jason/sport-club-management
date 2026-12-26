import { playAt, PLAYS } from './index'
import { RallyMotion } from './RallyMotion'
import { slotMarkup } from './slot'

/** Asked once, on the server, so the browser is told and never guesses. */
const anyPlay = () => Math.floor(Math.random() * PLAYS)

/** One play at its contact, filling a positioned parent. */
export function RallyStill({ turn }: { turn: number }) {
  const play = playAt(turn)
  return (
    <div
      className="rally"
      aria-hidden
      data-sport={play.sport}
      dangerouslySetInnerHTML={{
        __html: `<div class="rally-slot">${slotMarkup(play, play.contact)}</div>`,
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
