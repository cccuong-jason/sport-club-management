import { describe, expect, test } from 'vitest'
import {
  addCounts,
  deckStacks,
  freePlaces,
  levelKind,
  mergeGames,
  railStops,
  ringSegments,
  withJoin,
  type DeckGame,
} from '@/lib/games-deck'

const game = (id: string, sport: string, startsAt: string, over: Partial<DeckGame> = {}) =>
  ({
    id,
    sport,
    startsAt,
    capacity: 10,
    taken: 7,
    waitlisted: 0,
    myPlace: null,
    ...over,
  }) as DeckGame

describe('the stack of sport cards', () => {
  const games = [
    game('b', 'tennis', '2026-12-24T12:00:00Z'),
    game('a', 'tennis', '2026-12-24T11:00:00Z'),
    game('c', 'football', '2026-12-24T10:00:00Z'),
  ]

  test('one card per sport, most games first, each soonest first', () => {
    const s = deckStacks(games, [
      { sport: 'football', count: 1 },
      { sport: 'tennis', count: 2 },
    ])
    expect(s.map((x) => [x.sport, x.count, x.games.map((g) => g.id)])).toEqual([
      ['tennis', 2, ['a', 'b']],
      ['football', 1, ['c']],
    ])
  })

  test("the count is the pins', so a sport with nothing loaded yet still has its card", () => {
    const s = deckStacks(games, [
      { sport: 'badminton', count: 9 },
      { sport: 'tennis', count: 2 },
    ])
    expect(s[0]).toMatchObject({ sport: 'badminton', count: 9, games: [] })
    // A game the pins did not count is never counted below what is listed.
    expect(s.find((x) => x.sport === 'football')?.count).toBe(1)
  })

  test('counts of places add up per sport', () => {
    expect(
      addCounts([
        [{ sport: 'tennis', count: 2 }],
        [
          { sport: 'football', count: 4 },
          { sport: 'tennis', count: 1 },
        ],
      ]),
    ).toEqual([
      { sport: 'football', count: 4 },
      { sport: 'tennis', count: 3 },
    ])
  })

  test('a later page never doubles a game, and the fresh copy wins', () => {
    const old = game('a', 'tennis', '2026-12-24T11:00:00Z', { taken: 1 })
    expect(mergeGames(games, [old]).map((g) => [g.id, g.taken])).toEqual([
      ['b', 7],
      ['a', 7],
      ['c', 7],
    ])
  })
})

describe('right after a join', () => {
  const g = game('a', 'football', '2026-12-24T11:00:00Z')
  test('a place taken is one place fewer; waiting takes none', () => {
    expect(withJoin(g, 'confirmed')).toMatchObject({ myPlace: 'confirmed', taken: 8 })
    expect(withJoin(g, 'waitlisted')).toMatchObject({ taken: 7, waitlisted: 1 })
    expect(withJoin(g, 'requested')).toMatchObject({ myPlace: 'requested', taken: 7 })
    expect(freePlaces(withJoin(g, 'confirmed'))).toBe(2)
  })
  test('once the server has drawn the place, it is not counted twice', () => {
    const drawn = { ...g, myPlace: 'confirmed' as const, taken: 8 }
    expect(withJoin(drawn, 'confirmed')).toBe(drawn)
  })
})

test("the level chip: any, the viewer's, above, below, or the plain range", () => {
  const kind = (levelMin: number, levelMax: number, levelGap: number | null) =>
    levelKind({ levelMin, levelMax, levelGap })
  expect(kind(1, 5, 0)).toBe('any')
  expect(kind(2, 3, null)).toBe('range')
  expect([0, 1, -2].map((gap) => kind(2, 3, gap))).toEqual(['fits', 'above', 'below'])
})

describe('the kick-off rail', () => {
  const at = (id: string, startsAt: string, day: string, today: boolean) =>
    game(id, 'tennis', startsAt, { time: startsAt.slice(11, 16), day, today })
  test('one stop per time; games at one time stay separate; a later day is named once', () => {
    const stops = railStops([
      at('a', '2026-12-24T11:00:00Z', 'Today', true),
      at('b', '2026-12-24T11:00:00Z', 'Today', true),
      at('c', '2026-12-25T11:00:00Z', 'Fri 25/12', false),
      at('d', '2026-12-25T12:00:00Z', 'Fri 25/12', false),
    ])
    expect(stops.map((s) => [s.games.map((g) => g.id), s.day, s.label])).toEqual([
      [['a', 'b'], null, '11:00'],
      [['c'], 'Fri 25/12', '11:00, Fri 25/12'],
      [['d'], null, '12:00, Fri 25/12'],
    ])
  })
  test('a ring has one arc per place, from 2 to 22', () => {
    for (const n of [2, 4, 10, 14, 22]) {
      const arcs = ringSegments(n)
      expect(arcs).toHaveLength(n)
      expect(new Set(arcs).size).toBe(n)
      expect(arcs.join()).not.toContain('NaN')
    }
  })
})
