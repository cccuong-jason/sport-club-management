import { describe, expect, test } from 'vitest'
import {
  impliedFootball,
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

describe('impliedFootball', () => {
  const at = (source: string, sourceRef: string, field: string, value: unknown) => ({
    source,
    sourceRef,
    field,
    value,
    factKey: '',
  })
  const badminton = { sport: 'badminton', attr: 'offered', value: true }

  test('nobody names a sport: nothing to add', () => {
    expect(impliedFootball([at('osm', 'way/1', 'name', 'Old Pitch')])).toEqual([])
  })

  test('a listing without a sport says football once another listing names one', () => {
    const out = impliedFootball([
      at('osm', 'way/1', 'name', 'Old Pitch'),
      at('directory_site', 'https://example.vn/a', 'name', 'Old Pitch Badminton'),
      at('directory_site', 'https://example.vn/a', 'sport', badminton),
    ])
    expect(out).toEqual([
      {
        source: 'osm',
        sourceRef: 'way/1',
        field: 'sport',
        factKey: 'football|offered',
        value: { sport: 'football', attr: 'offered', value: true },
      },
    ])
  })

  test('a badminton hall never becomes a football venue through a geocoder or a player', () => {
    expect(
      impliedFootball([
        at('directory_site', 'https://example.vn/a', 'name', 'Shuttle Hall'),
        at('directory_site', 'https://example.vn/a', 'sport', badminton),
        at('geocoder', 'g1', 'name', 'Shuttle Hall'),
      ]),
    ).toEqual([])
  })

  test('a price for another sport names that sport', () => {
    expect(
      impliedFootball([
        at('osm', 'way/1', 'sport', badminton),
        at('web_page', 'https://example.vn/b', 'name', 'Court B'),
        at('web_page', 'https://example.vn/b', 'price', { sport: 'tennis' }),
      ]),
    ).toEqual([])
  })
})
