import { describe, expect, test } from 'vitest'
import { hasPlaceToTake } from '@/components/match/data'
import { homeRow } from '@/lib/home-row'

const g = (id: string, day: string, state: 'open' | 'full' | 'held') => ({
  id,
  day,
  open: state === 'open',
  held: state === 'held',
})
const ids = (row: { list: { id: string }[] }) => row.list.map((x) => x.id)

describe("Home's row of games", () => {
  test('is filled only with games that have a place, the next days first', () => {
    const games = [
      g('before', '24', 'open'),
      g('own', '25', 'open'),
      g('full', '26', 'full'),
      g('mine', '26', 'held'),
      g('next', '26', 'open'),
      g('later', '28', 'open'),
    ]
    const row = homeRow(games, '25')
    expect(ids(row)).toEqual(['own', 'before', 'next', 'later'])
    expect(row.heading).toBe('week')
  })

  test('shows fewer than four when fewer have a place', () => {
    const row = homeRow(
      [g('own', '25', 'open'), g('full', '26', 'full'), g('b', '27', 'open')],
      '25',
    )
    expect(ids(row)).toEqual(['own', 'b'])
  })

  test("leaves the day's own full games out, and keeps the ones the viewer is in", () => {
    const row = homeRow([g('full', '25', 'full'), g('mine', '25', 'held')], '25')
    expect(ids(row)).toEqual(['mine'])
    // Nothing to take: the heading must not promise a place.
    expect(row).toMatchObject({ heading: 'day', full: false })
  })

  test('a day with only full games says so and shows where there is a place', () => {
    const row = homeRow([g('full', '25', 'full'), g('next', '26', 'open')], '25')
    expect(ids(row)).toEqual(['next'])
    expect(row).toMatchObject({ heading: 'week', full: true })
    expect(homeRow([g('full', '25', 'full')], '25')).toMatchObject({
      list: [],
      heading: 'day',
      full: true,
    })
  })

  test('a day with four or more is not filled, and an empty day stays empty', () => {
    const four = ['a', 'b', 'c', 'd'].map((id) => g(id, '25', 'open'))
    const row = homeRow([...four, g('next', '26', 'open')], '25')
    expect(ids(row)).toEqual(['a', 'b', 'c', 'd'])
    expect(row.heading).toBe('open')
    expect(homeRow(four, '27')).toEqual({ list: [], heading: 'day', full: false })
  })
})

test('a place to take: not in a full, waiting, locked or already joined game', () => {
  const d = { slotState: 'open', capacity: 4, slotsFilled: 3, myPlace: null } as const
  expect(hasPlaceToTake(d)).toBe(true)
  expect(hasPlaceToTake({ ...d, slotState: 'almost_full' })).toBe(true)
  expect(hasPlaceToTake({ ...d, capacity: null })).toBe(true)
  expect(hasPlaceToTake({ ...d, slotsFilled: 4 })).toBe(false)
  for (const slotState of ['full', 'waitlist', 'locked', 'cancelled'] as const)
    expect(hasPlaceToTake({ ...d, slotState })).toBe(false)
  expect(hasPlaceToTake({ ...d, myPlace: 'confirmed' })).toBe(false)
})
