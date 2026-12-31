import { expect, test } from 'vitest'
import { latestResult, outcomeOf } from '@/lib/last-match'

test('the outcome is read from the own side', () => {
  expect([outcomeOf(3, 1), outcomeOf(2, 2), outcomeOf(0, 1)]).toEqual(['won', 'drew', 'lost'])
})

test("the latest of several clubs' results", () => {
  const at = (day: number) => ({ day, startsAt: new Date(Date.UTC(2026, 11, day)) })
  expect(latestResult([at(3), null, at(9), at(5)])?.day).toBe(9)
  expect(latestResult([null])).toBeNull()
})
