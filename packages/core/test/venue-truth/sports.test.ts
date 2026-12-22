import { describe, expect, test } from 'vitest'
import {
  isFootball,
  sportOfPrice,
  venueSportInfo,
  venueSportsOf,
} from '../../src/venue-truth/domain'

const sport = (sport: string, attr: string, value: unknown) => ({
  field: 'sport',
  value: { sport, attr, value },
})

describe('venueSportsOf', () => {
  test('no statement about any sport: football', () => {
    expect(venueSportsOf([])).toEqual(['football'])
    expect(venueSportsOf([{ field: 'phone', value: '+84912345678' }])).toEqual(['football'])
  })

  test('sport facts, prices and pitch sizes, in the order of the contract', () => {
    expect(
      venueSportsOf([
        sport('tennis', 'courts', 2),
        sport('badminton', 'offered', true),
        { field: 'price', value: { sport: 'futsal' } },
        { field: 'pitch_types', value: ['5'] },
      ]),
    ).toEqual(['football', 'futsal', 'badminton', 'tennis'])
  })

  test('a malformed sport fact says nothing', () => {
    expect(venueSportsOf([sport('chess', 'offered', true)])).toEqual(['football'])
  })
})

test('sportOfPrice: absent or unknown means football', () => {
  expect(sportOfPrice({ amountVnd: 1 })).toBe('football')
  expect(sportOfPrice({ sport: 'pickleball' })).toBe('pickleball')
  expect(sportOfPrice(null)).toBe('football')
  expect(isFootball('futsal')).toBe(true)
  expect(isFootball('tennis')).toBe(false)
})

test('venueSportInfo: one entry per sport, null for what nobody says', () => {
  const hours = [{ days: [1], open: '05:00', close: '22:00' }]
  expect(
    venueSportInfo([
      sport('pickleball', 'courts', 4),
      sport('pickleball', 'cover', 'covered'),
      sport('pickleball', 'hours', hours),
      sport('tennis', 'surface', 'clay'),
    ]),
  ).toEqual([
    { sport: 'pickleball', courts: 4, surface: null, cover: 'covered', hours },
    { sport: 'tennis', courts: null, surface: 'clay', cover: null, hours: null },
  ])
})
