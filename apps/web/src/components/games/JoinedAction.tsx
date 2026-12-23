import { GameAction, type GameCount } from '@/components/match/GameAction'
import { Link } from '@/i18n/routing'

/*
 * The card's action once the viewer holds a place (owner decision, 23 Dec 2026): the place in
 * words ("You're in"), one link to the game page, where leaving is (ADR 0053). Plain markup with its words passed in, so the server card and the client join
 * button (right after a quick join) draw the same thing.
 */

export type HeldState = 'confirmed' | 'offered' | 'waitlisted' | 'requested'

/** Each held state's words, under `Match.status`. */
export const HELD_STATUS = {
  confirmed: 'joined',
  offered: 'offered',
  waitlisted: 'waitlisted',
  requested: 'requested',
} as const satisfies Record<HeldState, string>

/** The held place as a card's action: one link to the game page, with the count. */
export function HeldLink({
  href,
  state,
  status,
  name,
  count,
}: {
  href: string
  state: HeldState
  /** The place in words: "You're in", "On the waitlist". */
  status: string
  /** What the link does and for which game, for screen readers. */
  name: string
  count?: GameCount
}) {
  return (
    <Link href={href} data-joined={state} className="game-action">
      <GameAction count={count}>{status}</GameAction>
      <span className="sr-only">. {name}</span>
    </Link>
  )
}
