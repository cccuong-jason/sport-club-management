import { clamp } from '../pose'
import { HOLD } from './play'

/*
 * The rally's clock: which play is on and at what second, and when it has to stand still. Pure, so
 * the rules can be read and tested without a page.
 */

/** Whose turn it is (it only counts up), the second of it, and how fast time goes (0 to 1). */
export type Beat = { turn: number; c: number; rate: number }
export type Times = { arrive: number; contact: number }

/** Reasons to stand still. */
export type Stops = {
  /** The button. */
  paused: boolean
  /** Somebody types in the form. */
  typing: boolean
  /** The tab is hidden, or the banner is off the screen. */
  unseen: boolean
  /** The viewer asked for less motion. */
  reduced: boolean
}

/** While the next court opens, as parts of the ball's way to it. */
export const OPENS = [0.16, 0.74] as const
/** Seconds to come to rest, and to be back at full speed. */
const REST = 0.4
const WAKE = 0.3

export const mayMove = (s: Stops) => !(s.paused || s.typing || s.unseen || s.reduced)
/** The first picture and the one of reduced motion: the ball is struck. */
export const still = (turn: number, { contact }: Times): Beat => ({ turn, c: contact, rate: 0 })
export const lasts = (t: Times) => t.contact + HOLD

/**
 * The next moment. Unseen, time stops where it is. Paused or typing, it slows down and rests, but
 * never with two courts half open, and never starts another change.
 */
export function step(b: Beat, dt: number, stops: Stops, times: (turn: number) => Times): Beat {
  const now = times(b.turn)
  if (stops.reduced) return still(b.turn, now)
  if (stops.unseen) return { ...b, rate: 0 }
  const go = mayMove(stops)
  const opening = b.c < now.arrive * OPENS[1]
  // At rest before the change began: it stays there.
  if (!go && b.rate === 0) return b
  const rate = go ? clamp(b.rate + dt / WAKE) : opening ? b.rate : clamp(b.rate - dt / REST)
  const c = b.c + dt * rate
  if (c < lasts(now)) return { turn: b.turn, c, rate }
  if (!go) return { turn: b.turn, c: lasts(now), rate: 0 }
  return { turn: b.turn + 1, c: c - lasts(now), rate }
}
