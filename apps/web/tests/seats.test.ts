import { describe, expect, test } from 'vitest'
import { seatsOf, type PositionPlaces } from '@/lib/seats'

const p = (position: PositionPlaces['position'], taken: number, capacity: number) => ({
  position,
  taken,
  capacity,
})
/** Each row as text: x taken, ? open, a number for a group. */
const drawn = (o: Parameters<typeof seatsOf>[0]) =>
  seatsOf(o).rows.map((r) =>
    r.map((s) => `${s.count > 1 ? s.count : ''}${s.open ? '?' : 'x'}`).join(''),
  )

describe('the shirts on a court', () => {
  test('a fill-in stands by position, the keeper at the back', () => {
    const positions = [p('gk', 1, 1), p('df', 2, 2), p('mf', 0, 1), p('fw', 0, 1)]
    const o = { format: 'fill_in', capacity: 5, taken: 3, positions }
    expect(drawn(o)).toEqual(['??', 'xx', 'x'])
    expect(seatsOf(o).rows[0]!.map((s) => s.position)).toEqual(['mf', 'fw'])
  })
  test('a position with many places is told in groups, and none is lost', () => {
    const positions = [p('gk', 1, 1), p('df', 2, 6), p('mf', 4, 4)]
    const o = { format: 'fill_in', capacity: 11, taken: 7, positions }
    expect(drawn(o)).toEqual(['4x', '2x4?', 'x'])
    expect(
      seatsOf(o)
        .rows.flat()
        .reduce((n, s) => n + s.count, 0),
    ).toBe(11)
  })
  test('singles and doubles stand on their sides', () => {
    const sides = [
      { taken: 1, capacity: 2 },
      { taken: 2, capacity: 2 },
    ]
    expect(drawn({ format: 'doubles', capacity: 4, taken: 3, sides })).toEqual(['x?', 'xx'])
    expect(drawn({ format: 'singles', capacity: 2, taken: 1 })).toEqual(['x', '?'])
  })
  test('a match has two teams', () => {
    expect(drawn({ format: 'team_match', capacity: null, taken: 0 })).toEqual(['?', 'x'])
    expect(drawn({ format: 'team_match', capacity: null, taken: 2 })).toEqual(['x', 'x'])
  })
  test.each([
    [5, 1],
    [14, 2],
    [21, 3],
    [40, 4],
  ])('an open session of %i has a plain shirt for each, in %i rows', (capacity, rows) => {
    const seats = seatsOf({ format: 'open_session', capacity, taken: 3 })
    expect([seats.kind, seats.rows.length, seats.rows.flat().length]).toEqual([
      'plain',
      rows,
      capacity,
    ])
  })
})
