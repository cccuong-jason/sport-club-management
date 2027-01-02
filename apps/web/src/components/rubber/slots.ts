/*
 * The sums behind the rubber thumb (ADR 0092). Adapted from RubberSegment of React Bits
 * (https://reactbits.dev, commit 4c1952cc), Copyright (c) 2026 David Haz, MIT + Commons Clause: LICENSE-react-bits.md.
 * Changed: two axes in place of one, so the thumb also moves in a column and a grid. No DOM here.
 */

/** From and to on one axis, in pixels inside the track. */
export type Span = readonly [number, number]
export type Slot = Record<Axis, Span>
export type Axis = 'x' | 'y'
/** When (ms) and where (px) the pointer was. */
export type Sample = readonly [number, number]

const RUBBER = 0.55
const GLIDE = 75
/** Faster than this (px/s) a release is a flick. */
export const FLICK = 110

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

const middle = ([from, to]: Span) => (from + to) / 2

/** What is left of a pull past the edge. */
export const resist = (over: number, size: number) =>
  (over * size * RUBBER) / (size + RUBBER * Math.abs(over))

/** How far a thumb let go at this speed would still glide. */
export function glide(speed: number) {
  const d = 1 - 0.1 * Math.pow(0.05, GLIDE / 100)
  return ((speed / 1000) * d) / (1 - d)
}

/** The speed (px/s) over the last tenth of a second. */
export function speedOf(samples: readonly Sample[], now: number) {
  const recent = samples.filter(([t]) => now - t <= 100)
  const first = recent[0]
  const last = recent.at(-1)
  if (!first || !last || last[0] - first[0] < 8) return 0
  return ((last[1] - first[1]) / (last[0] - first[0])) * 1000
}

/** The span the thumb first grows to: over both slots for neighbours, less of the way the farther they are. */
export function stretched(from: Span, to: Span, steps: number, both: boolean): Span {
  // Over a corner it would cover slots that are neither the old nor the new one.
  const share = (both ? 0.3 : 1) / Math.sqrt(Math.max(1, steps))
  return [
    to[0] + (Math.min(from[0], to[0]) - to[0]) * share,
    to[1] + (Math.max(from[1], to[1]) - to[1]) * share,
  ]
}

/** -1 or 1 towards the slot, 0 when it is there already on this axis. */
export const wayTo = (now: Span, slot: Span) => {
  const d = middle(slot) - middle(now)
  return Math.abs(d) < 0.5 ? 0 : Math.sign(d)
}

/** The thumb while it is held: it follows, and at the end of the track it is squeezed. */
export function held(from: number, size: number, room: Span): Span {
  const last = room[1] - size
  if (from < room[0]) return [room[0], room[0] + size - resist(room[0] - from, size)]
  if (from > last) return [last + resist(from - last, size), room[1]]
  return [from, from + size]
}

export function nearest(slots: readonly Slot[], x: number, y: number) {
  const far = (s: Slot) => Math.hypot(middle(s.x) - x, middle(s.y) - y)
  return slots.reduce((best, s, i) => (far(s) < far(slots[best]!) ? i : best), 0)
}

/** Where a released thumb goes: on with its speed, and a flick always leaves the slot it came from. */
export function landing(
  slots: readonly Slot[],
  at: number,
  now: Slot,
  speed: Record<Axis, number>,
): { to: number; flick: boolean } {
  const main: Axis = Math.abs(speed.y) > Math.abs(speed.x) ? 'y' : 'x'
  const flick = Math.abs(speed[main]) > FLICK
  const to = nearest(slots, middle(now.x) + glide(speed.x), middle(now.y) + glide(speed.y))
  if (!flick || to !== at) return { to, flick }
  // The next one that way, if there is one.
  const way = Math.sign(speed[main])
  const on = slots
    .map((s, i) => ({ i, d: (middle(s[main]) - middle(slots[at]![main])) * way, s }))
    .filter(({ d, s }) => {
      const across = main === 'x' ? 'y' : 'x'
      return d > 1 && Math.abs(middle(s[across]) - middle(slots[at]![across])) < 1
    })
    .sort((a, b) => a.d - b.d)[0]
  return { to: on?.i ?? at, flick }
}

/** One row, one column or a grid: the ways the thumb can be dragged. */
export function axesOf(slots: readonly Slot[]): Axis[] {
  const apart = (axis: Axis) =>
    slots.some((s) => Math.abs(middle(s[axis]) - middle(slots[0]![axis])) > 1)
  return (['x', 'y'] as const).filter(apart)
}
