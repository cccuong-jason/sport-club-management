import { describe, expect, test } from 'vitest'
import { canRateTeammates, latestResult, outcomeOf } from '@/lib/last-match'

test('the outcome is read from the own side', () => {
  expect([outcomeOf(3, 1), outcomeOf(2, 2), outcomeOf(0, 1)]).toEqual(['won', 'drew', 'lost'])
})

test("the latest of several clubs' results", () => {
  const at = (day: number) => ({ day, startsAt: new Date(Date.UTC(2026, 11, day)) })
  expect(latestResult([at(3), null, at(9), at(5)])?.day).toBe(9)
  expect(latestResult([null])).toBeNull()
})

describe('rating teammates is offered', () => {
  const mate = { relation: 'teammate' as const }
  const open = { open: true, teammatesLeft: 2, rateable: [mate] }
  test('while the window is open and somebody can be rated', () =>
    expect(canRateTeammates(open, true)).toBe(true))
  test.each([
    ['the window is closed', { ...open, open: false }, true],
    ['every rating is given', { ...open, teammatesLeft: 0 }, true],
    [
      'only opponents can be rated',
      { ...open, rateable: [{ relation: 'opponent' as const }] },
      true,
    ],
    ['the player has no card', open, false],
    ['nothing is known', null, true],
  ])('not when %s', (_why, ratings, card) => expect(canRateTeammates(ratings, card)).toBe(false))
})
