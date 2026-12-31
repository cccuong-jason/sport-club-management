import { describe, expect, test } from 'vitest'
import { addCounts, byStart, mergeGames, type DeckGame } from '@/lib/games-deck'

const game = (id: string, sport: string, startsAt: string, over: Partial<DeckGame> = {}) =>
  ({
    id,
    sport,
    startsAt,
    left: '7',
    ...over,
  }) as DeckGame

describe('the list of games', () => {
  const games = [
    game('b', 'tennis', '2026-12-24T12:00:00Z'),
    game('a', 'tennis', '2026-12-24T11:00:00Z'),
    game('c', 'football', '2026-12-24T10:00:00Z'),
  ]

  test('soonest first; two at one time keep one order', () => {
    const twin = game('0', 'tennis', '2026-12-24T11:00:00Z')
    expect([...games, twin].sort(byStart).map((g) => g.id)).toEqual(['c', '0', 'a', 'b'])
    expect([twin, ...games].sort(byStart).map((g) => g.id)).toEqual(['c', '0', 'a', 'b'])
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
    const old = game('a', 'tennis', '2026-12-24T11:00:00Z', { left: '1' })
    expect(mergeGames(games, [old]).map((g) => [g.id, g.left])).toEqual([
      ['b', '7'],
      ['a', '7'],
      ['c', '7'],
    ])
  })
})
