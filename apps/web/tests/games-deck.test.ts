import { describe, expect, test } from 'vitest'
import { hasPlace } from '@/components/match/data'
import { addCounts, byStart, mergeGames, openAtStart, type DeckGame } from '@/lib/games-deck'

const game = (id: string, sport: string, startsAt: string, over: Partial<DeckGame> = {}) =>
  ({
    id,
    sport,
    startsAt,
    left: '7',
    free: true,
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

  test('the open one at the start is the soonest with a place; all full, the soonest', () => {
    const at = (...free: boolean[]) =>
      free.map((f, i) => game(`${i}`, 'tennis', `2026-12-24T1${i}:00:00Z`, { free: f }))
    expect(openAtStart(at(true, true))?.id).toBe('0')
    expect(openAtStart(at(false, false, true, true))?.id).toBe('2')
    expect(openAtStart(at(false, false))?.id).toBe('0')
    expect(openAtStart([])).toBeUndefined()
    // The list itself keeps its order.
    const list = at(false, true)
    openAtStart(list)
    expect(list.map((g) => g.id)).toEqual(['0', '1'])
  })

  test('a place is left while the game is open and not every place is taken', () => {
    const d = { slotState: 'open', capacity: 10, slotsFilled: 9 } as const
    expect(hasPlace(d)).toBe(true)
    expect(hasPlace({ ...d, slotState: 'almost_full' })).toBe(true)
    // A match between teams has no count.
    expect(hasPlace({ ...d, capacity: null })).toBe(true)
    expect(hasPlace({ ...d, slotsFilled: 10 })).toBe(false)
    for (const slotState of ['full', 'locked', 'cancelled'] as const)
      expect(hasPlace({ ...d, slotState }), slotState).toBe(false)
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
