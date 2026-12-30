import { SPORT_POSITIONS, type CardSport } from '@scm/contract'

/*
 * Where each position stands on the picker's court (ADR 0070), in percent, and that court's lines
 * in a box of 100 by 60. Read by the server; the picker gets only what it draws.
 */

type Spot = readonly [x: number, y: number]
const across = (n: number, y = 50): Spot[] =>
  Array.from({ length: n }, (_, i) => [((2 * i + 1) / (2 * n)) * 100, y] as const)

/** Both in the order of the contract's positions. The keeper and the forward keep off the lines. */
const PITCH: readonly Spot[] = [
  [15.5, 50],
  [40.5, 50],
  [64, 50],
  [87, 50],
]
const SPOTS: Partial<Record<CardSport, readonly Spot[]>> = {
  football: PITCH,
  futsal: PITCH,
  // At the net: outside, middle, opposite; behind them the setter and the libero.
  volleyball: [
    [17, 27],
    [50, 27],
    [83, 27],
    [70, 74],
    [30, 74],
  ],
}

/*
 * No line runs through a name or a drawing: on a court with one row every line that would cross the
 * row stops above it and goes on below (18 to 45), and the names keep off the outer line.
 */
const OUT = 'M1.500 2.500H98.500V57.500H1.500Z'
const NET = 'M50 2.500V17M50 46V57.500'
const LINES: Record<CardSport, string> = {
  football: `${OUT}${NET}M1.500 10H24V17M24 46V50H1.500M98.500 10H76V17M76 46V50H98.500`,
  futsal: `${OUT}${NET}M1.500 9C11 9 18 12 21.500 17M21.500 46C18 49 11 51 1.500 51M98.500 9C89 9 82 12 78.500 17M78.500 46C82 49 89 51 98.500 51`,
  basketball: `${OUT}M98.500 8H88C78 8 71 12 67.500 17M67.500 46C71 49 78 52 88 52H98.500M1.500 10H20V17M20 46V50H1.500`,
  volleyball: `${OUT}M1.500 29.500H98.500`,
  badminton: `${OUT}M1.500 7H98.500M1.500 53H98.500${NET}`,
  tennis: `${OUT}M1.500 8H98.500M1.500 52H98.500${NET}`,
  pickleball: `${OUT}${NET}M35 2.500V17M35 46V57.500M65 2.500V17M65 46V57.500`,
  table_tennis: `${OUT}${NET}`,
}

export type CourtPlace = { id: string; x: number; y: number }

export function courtOf(sport: CardSport): { places: CourtPlace[]; lines: string; rows: 1 | 2 } {
  const ids = SPORT_POSITIONS[sport]
  const spots = SPOTS[sport] ?? across(ids.length)
  return {
    places: ids.map((id, i) => ({ id, x: spots[i]![0], y: spots[i]![1] })),
    lines: LINES[sport],
    rows: sport === 'volleyball' ? 2 : 1,
  }
}
