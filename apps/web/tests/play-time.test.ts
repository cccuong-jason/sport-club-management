import { GAME_LIMITS } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import { FINDER_SPORTS } from '@/lib/finder'
import {
  clock,
  endOf,
  fitLength,
  lengthBetween,
  lengthsOf,
  LONGEST,
  parseClock,
  parseDay,
  SHORTEST,
  STEP,
  turnEnd,
  turnStart,
  writeDay,
} from '@/lib/play-time'

test('a typed time is read as people write it, and nothing else is', () => {
  for (const raw of ['18:30', '18h30', '18g30', '18.30', '1830', ' 18:30 '])
    expect(parseClock(raw), raw).toBe(18 * 60 + 30)
  expect([parseClock('7'), parseClock('07:05'), parseClock('0:00')]).toEqual([420, 425, 0])
  for (const raw of ['24:00', '18:60', '', 'six', '18:3', '123456'])
    expect(parseClock(raw), raw).toBeNull()
  expect([clock(0), clock(1110), clock(1440 + 65)]).toEqual(['00:00', '18:30', '01:05'])
})

test('a typed day is day, month, year, and exists', () => {
  expect([parseDay('02/01/2027'), parseDay('2-1-27')]).toEqual(['2027-01-02', '2027-01-02'])
  for (const raw of ['31/02/2027', '2027-01-02', '13/13/2027', '1/2', ''])
    expect(parseDay(raw), raw).toBeNull()
  expect(writeDay('2027-01-02')).toBe('02/01/2027')
})

test('a length goes over midnight and stays within what core takes', () => {
  expect(LONGEST).toBe(GAME_LIMITS.maxDurationHours * 60)
  expect(lengthBetween(23 * 60, 30)).toBe(90)
  expect([lengthBetween(600, 600), lengthBetween(600, 500), lengthBetween(600, 615)]).toEqual([
    null,
    null,
    null,
  ])
  expect([fitLength(5), fitLength(94), fitLength(999)]).toEqual([SHORTEST, 90, LONGEST])
  for (const sport of [...FINDER_SPORTS, 'other']) {
    const { marks, usual } = lengthsOf(sport)
    expect(marks, sport).toContain(usual)
    for (const m of marks) expect([m % STEP, fitLength(m)], sport).toEqual([0, m])
  }
})

describe('the hands of the dial', () => {
  const six = { start: 18 * 60, length: 90 }
  test('go in quarters of an hour and keep the length', () => {
    expect(turnStart(six, 181)).toEqual(six)
    expect(turnStart(six, 188)).toEqual({ start: 18 * 60 + 15, length: 90 })
  })
  test('pass noon and midnight instead of jumping half a day', () => {
    expect(turnStart({ start: 11 * 60 + 45, length: 90 }, 0).start).toBe(12 * 60)
    expect(turnStart({ start: 0, length: 90 }, 352).start).toBe(23 * 60 + 45)
  })
  test('the end stops at the shortest and the longest game', () => {
    expect(endOf(turnEnd(six, 240))).toBe(20 * 60)
    expect(turnEnd(six, 170).length).toBe(SHORTEST)
    expect(turnEnd({ start: 0, length: LONGEST }, 200).length).toBe(LONGEST)
  })
})
