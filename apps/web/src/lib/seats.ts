import type { GamePosition } from '@scm/contract'

/*
 * Who stands where on a card's court: places only, never a name (the players are for those who joined,
 * ADR 0053). Pure, so the server's card and the create form's preview draw the same.
 */

export type PositionPlaces = { position: GamePosition; taken: number; capacity: number }

export type SeatsOf = {
  format: string
  capacity: number | null
  taken: number
  positions?: readonly PositionPlaces[] | null
  sides?: readonly { taken: number; capacity: number }[] | null
  /** The viewer's own place, when they hold one: its shirt is theirs. `side` counts from 1. */
  mine?: { position?: GamePosition | null; side?: number | null } | null
}

/** One shirt; `count` above 1 is a group of the same kind, where single shirts would not fit. */
export type Seat = { open: boolean; count: number; position?: GamePosition; mine?: true }

export type Seats = {
  /** `named`: every shirt has its word under it. `plain`: too many or all alike, so one line says it. */
  kind: 'named' | 'plain'
  /** Top to bottom. */
  rows: Seat[][]
}

const LINES: readonly GamePosition[] = ['fw', 'mf', 'df', 'gk']
const each = (count: number, open: boolean, position?: GamePosition): Seat[] =>
  Array.from({ length: Math.max(0, count) }, () => ({ open, count: 1, position }))

function line({ position, taken, capacity }: PositionPlaces, grouped: boolean): Seat[] {
  const left = Math.max(0, capacity - taken)
  if (!grouped) return [...each(taken, false, position), ...each(left, true, position)]
  return [
    { open: false, count: taken, position },
    { open: true, count: left, position },
  ].filter((s) => s.count > 0)
}

const chunks = <T>(list: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, (i + 1) * size),
  )

const lastWhere = <T>(list: readonly T[], is: (x: T, i: number) => boolean) =>
  list.reduce((found, x, i) => (is(x, i) ? i : found), -1)

/** The viewer's shirt: a taken one in their own row, else the last one taken. */
function withMine(seats: Seats, mine: SeatsOf['mine']): Seats {
  if (!mine) return seats
  const fits = (s: Seat, row: number) =>
    !s.open &&
    (!mine.position || s.position === mine.position) &&
    (!mine.side || seats.rows.length !== 2 || row === mine.side - 1)
  const row = lastWhere(seats.rows, (r, i) => r.some((s) => fits(s, i)))
  if (row === -1) return seats
  const at = lastWhere(seats.rows[row]!, (s) => fits(s, row))
  const rows = seats.rows.map((r, i) =>
    i !== row
      ? r
      : r.flatMap((s, j): Seat[] => {
          if (j !== at) return [s]
          const own: Seat = { ...s, count: 1, mine: true }
          return s.count > 1 ? [{ ...s, count: s.count - 1 }, own] : [own]
        }),
  )
  return { ...seats, rows }
}

export const seatsOf = ({ mine, ...places }: SeatsOf): Seats => withMine(seats(places), mine)

function seats({ format, capacity, taken, positions, sides }: Omit<SeatsOf, 'mine'>): Seats {
  if (positions?.length) {
    const lines = LINES.flatMap((p) => positions.filter((x) => x.position === p))
    const grouped = lines.some((l) => l.capacity > 4)
    const rows = lines.map((l) => line(l, grouped))
    // Four lines are too many for the court: the two in front share one when there is room.
    if (rows.length === 4 && rows[0]!.length + rows[1]!.length <= 4)
      rows.splice(0, 2, [...rows[1]!, ...rows[0]!])
    return { kind: 'named', rows }
  }
  if (format === 'team_match') return { kind: 'named', rows: [each(1, taken < 2), each(1, false)] }
  if (format === 'singles' || format === 'doubles') {
    const size = format === 'singles' ? 1 : 2
    const both = sides?.length
      ? sides
      : [
          { taken: Math.min(size, taken), capacity: size },
          { taken: Math.max(0, taken - size), capacity: size },
        ]
    return {
      kind: 'named',
      rows: both.map((s) => [...each(s.taken, false), ...each(s.capacity - s.taken, true)]),
    }
  }
  const size = Math.max(capacity ?? 0, taken)
  const all = [...each(taken, false), ...each(size - taken, true)]
  // As even as they go: eight stand four and four, not seven and one.
  const lines = Math.ceil(size / (size <= 5 ? 5 : size <= 21 ? 7 : 10))
  return { kind: 'plain', rows: chunks(all, Math.ceil(size / Math.max(1, lines))) }
}

export type CourtLines = 'pitch' | 'net' | 'hoop' | 'floor'
const COURTS: Record<string, CourtLines> = {
  football: 'pitch',
  futsal: 'pitch',
  basketball: 'hoop',
  volleyball: 'net',
  badminton: 'net',
  tennis: 'net',
  pickleball: 'net',
  table_tennis: 'net',
}
export const courtOf = (sport: string): CourtLines => COURTS[sport] ?? 'floor'
