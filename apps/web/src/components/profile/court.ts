import { SPORT_POSITIONS, type CardSport } from '@scm/contract'

/*
 * Where each position stands on the picker's court (ADR 0070), in percent, and that court's lines
 * in a box of 100 by 60. Read by the server; the picker gets only what it draws.
 */

type Spot = readonly [x: number, y: number]
const across = (n: number, y = 50): Spot[] =>
  Array.from({ length: n }, (_, i) => [((2 * i + 1) / (2 * n)) * 100, y] as const)

/** In the order of the contract's positions. */
const SPOTS: Partial<Record<CardSport, readonly Spot[]>> = {
  // At the net: outside, middle, opposite; behind them the setter and the libero.
  volleyball: [
    [17, 27],
    [50, 27],
    [83, 27],
    [70, 74],
    [30, 74],
  ],
}

const NET = 'M50 3V57'
const LINES: Record<CardSport, string> = {
  football: 'M3 3H97V57H3ZM50 3V16M50 44V57M3 11H23V49H3M97 11H77V49H97',
  futsal:
    'M3 3H97V57H3ZM50 3V16M50 44V57M3 11C16 11 24 19 24 30S16 49 3 49M97 11C84 11 76 19 76 30S84 49 97 49',
  basketball:
    'M3 3H97V57H3ZM97 9H88C70 9 64 19 64 30S70 51 88 51H97M3 18C12 18 17 24 17 30S12 42 3 42',
  volleyball: 'M3 3H97V57H3ZM3 29.500H97',
  badminton: `M3 3H97V57H3ZM3 8H97M3 52H97${NET}`,
  tennis: `M3 3H97V57H3ZM3 9H97M3 51H97${NET}`,
  pickleball: `M3 3H97V57H3Z${NET}M35 3V57M65 3V57`,
  table_tennis: `M3 3H97V57H3Z${NET}`,
}

export type CourtPlace = { id: string; x: number; y: number }

export function courtOf(sport: CardSport): { places: CourtPlace[]; lines: string; rows: 1 | 2 } {
  const ids = SPORT_POSITIONS[sport]
  const spots = SPOTS[sport] ?? across(ids.length)
  return {
    places: ids.map((id, i) => ({ id, x: spots[i]![0], y: spots[i]![1] })),
    lines: LINES[sport],
    rows: SPOTS[sport] ? 2 : 1,
  }
}
