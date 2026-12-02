import { expect, test } from 'vitest'
import {
  SCORING,
  attendancePoint,
  placementPoints,
  sortWithTiebreakers,
  tallyVotes,
  type Placement,
} from '../src/domain/scoring'

test('placement points', () => {
  expect(placementPoints(1)).toBe(3)
  expect(placementPoints(2)).toBe(2)
  expect(placementPoints(3)).toBe(1)
})

test('tally and sort', () => {
  const votes: Array<{ playerId: string; placement: Placement }> = [
    { playerId: 'A', placement: 1 },
    { playerId: 'A', placement: 2 },
    { playerId: 'B', placement: 1 },
    { playerId: 'B', placement: 3 },
    { playerId: 'C', placement: 3 },
  ]
  const sorted = sortWithTiebreakers(tallyVotes(votes))
  expect(sorted.map((e) => e.playerId)).toEqual(['A', 'B', 'C'])
  expect(sorted[0]).toEqual({ playerId: 'A', total: 5, firsts: 1, seconds: 1, thirds: 0 })
})

test('sortWithTiebreakers falls back to firsts, seconds, thirds, then player id', () => {
  const input = [
    { playerId: 'delta', total: 4, firsts: 0, seconds: 2, thirds: 0 },
    { playerId: 'charlie', total: 4, firsts: 1, seconds: 0, thirds: 1 },
    { playerId: 'echo', total: 4, firsts: 1, seconds: 0, thirds: 2 },
    { playerId: 'bravo', total: 4, firsts: 1, seconds: 1, thirds: 0 },
    { playerId: 'alpha', total: 4, firsts: 1, seconds: 1, thirds: 0 },
    { playerId: 'zulu', total: 9, firsts: 0, seconds: 0, thirds: 0 },
  ]
  const sorted = sortWithTiebreakers(input)
  expect(sorted.map((e) => e.playerId)).toEqual([
    'zulu',
    'alpha',
    'bravo',
    'echo',
    'charlie',
    'delta',
  ])
  expect(input[0]?.playerId).toBe('delta')
})

test('attendance points reward present members only', () => {
  expect(attendancePoint('present')).toBe(2)
  expect(attendancePoint('absent')).toBe(0)
  expect(attendancePoint('unexpected')).toBe(0)
  expect(SCORING.seasonAttendanceDivisor).toBe(4)
})
