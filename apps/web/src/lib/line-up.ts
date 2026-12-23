/*
 * Where the shirts stand on a line-up's court (ADR 0060). Pure and isomorphic. The spots only
 * share the places out over the court: they never say who plays where, and the UI says so.
 */

/** Percent of the court's length and width, from its far left corner. */
export type Spot = { x: number; y: number }

/** Formations of one half, the left one, for the usual sizes. */
const HALF: Record<number, readonly (readonly [number, number])[]> = {
  1: [[25, 55]],
  2: [
    [27, 30],
    [27, 76],
  ],
  3: [
    [40, 50],
    [22, 24],
    [22, 80],
  ],
  5: [
    [8, 52],
    [24, 24],
    [24, 82],
    [42, 36],
    [42, 72],
  ],
  6: [
    [38, 54],
    [13, 24],
    [13, 86],
    [38, 24],
    [38, 86],
    [13, 54],
  ],
}

/** Any other size: even columns, at most four shirts deep. */
function grid(n: number): [number, number][] {
  const rows = n <= 4 ? 2 : n <= 9 ? 3 : 4
  const cols = Math.ceil(n / rows)
  return Array.from({ length: n }, (_, i) => {
    const col = Math.floor(i / rows)
    const inCol = Math.min(rows, n - col * rows)
    const row = i % rows
    return [
      cols === 1 ? 25 : 9 + (col * 32) / (cols - 1),
      inCol === 1 ? 54 : 22 + (row * 66) / (inCol - 1),
    ]
  })
}

/**
 * One spot per place, left and right in turn, so both halves fill up together and the places
 * still free come last.
 */
export function lineUpSpots(capacity: number): Spot[] {
  const half = (n: number) => (n === 0 ? [] : (HALF[n] ?? grid(n)))
  const left = half(Math.ceil(capacity / 2))
  const right = half(Math.floor(capacity / 2))
  return Array.from({ length: capacity }, (_, i) => {
    const [x, y] = (i % 2 ? right : left)[Math.floor(i / 2)]!
    return { x: i % 2 ? 100 - x : x, y }
  })
}

/** Shirt size by the number on court. */
export const shirtScale = (capacity: number) =>
  capacity <= 6 ? 1 : capacity <= 12 ? 0.66 : capacity <= 22 ? 0.54 : 0.42

export type Shirt = Spot & {
  kind: 'taken' | 'you' | 'free'
  /** The first free place, the one a join takes. */
  next: boolean
  /** The far half wears the dark shirt. */
  dark: boolean
  /** An initial, only for someone in the game (they may see who else is). */
  initial: string | null
}

/**
 * The shirts of a game: `taken` places filled, the rest free. When the viewer is on court they
 * wear the last filled one (the place their join took); `initials` are the others', in order.
 */
export function shirtsOf(g: {
  capacity: number
  taken: number
  /** The viewer holds one of the taken places. */
  onCourt: boolean
  initials?: readonly string[]
}): Shirt[] {
  const taken = Math.min(g.capacity, Math.max(g.taken, g.onCourt ? 1 : 0))
  const own = g.onCourt ? taken - 1 : -1
  return lineUpSpots(g.capacity).map((spot, i) => ({
    ...spot,
    kind: i === own ? 'you' : i < taken ? 'taken' : 'free',
    next: i === taken,
    dark: i % 2 === 1,
    initial: i < taken && i !== own ? (g.initials?.[i] ?? null) : null,
  }))
}
