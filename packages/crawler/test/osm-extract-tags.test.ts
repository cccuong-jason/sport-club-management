import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  classify,
  DEFAULT_NAME_PHRASES,
  hasFootballSport,
  isDisused,
  namesOf,
  nameSaysFootball,
  sportsOf,
  yesNo,
} from '../src/osm-extract/tags'

// "San bong" with Vietnamese marks (a with acute, o with circumflex), built from code points.
const SAN_BONG = `S${String.fromCodePoint(0xe2)}n b${String.fromCodePoint(0xf3)}ng`
// "bong ro" (basketball) with marks.
const BONG_RO = `b${String.fromCodePoint(0xf3)}ng r${String.fromCodePoint(0x1ed5)}`

describe('sportsOf / hasFootballSport', () => {
  test('splits ; lists, trims, lowercases, drops empties', () => {
    expect(sportsOf({ sport: ' Soccer ;; basketball ;' })).toEqual(['soccer', 'basketball'])
    expect(sportsOf({})).toEqual([])
  })
  test.each([
    ['soccer', true],
    ['futsal', true],
    ['football', true],
    ['basketball;soccer', true],
    ['american_football', false],
    ['tennis', false],
    ['', false],
  ])('%s -> %s', (sport, want) => {
    expect(hasFootballSport({ sport })).toBe(want)
  })
})

describe('namesOf', () => {
  test('most specific first, trimmed, empty dropped', () => {
    expect(
      namesOf({
        alt_name: 'Alt',
        official_name: 'Official',
        'name:en': ' En ',
        'name:vi': 'Vi',
        name: 'Main',
      }),
    ).toEqual(['Main', 'Vi', 'En', 'Official', 'Alt'])
    expect(namesOf({ name: '   ' })).toEqual([])
    expect(namesOf({})).toEqual([])
  })
})

describe('nameSaysFootball', () => {
  test('folded Vietnamese phrase matches', () => {
    expect(nameSaysFootball({ name: `${SAN_BONG} Minh` })).toBe(true)
  })
  test('matches on word boundaries only', () => {
    const phrases = { include: ['san bong'], exclude: [] }
    expect(nameSaysFootball({ name: 'xsan bong' }, phrases)).toBe(false)
    expect(nameSaysFootball({ name: 'san bongx' }, phrases)).toBe(false)
    // A later occurrence on a boundary still matches.
    expect(nameSaysFootball({ name: 'xsan bong / san bong' }, phrases)).toBe(true)
    expect(nameSaysFootball({ name: 'san bong-mini' }, phrases)).toBe(true)
  })
  test('an excluded phrase wins over an included one', () => {
    expect(nameSaysFootball({ name: `${SAN_BONG} ${BONG_RO}` })).toBe(false)
    expect(nameSaysFootball({ name: 'Football and tennis club' })).toBe(false)
  })
  test('any of the names may say it', () => {
    expect(nameSaysFootball({ name: 'Club 7', 'name:en': 'Soccer field' })).toBe(true)
    expect(nameSaysFootball({ name: 'Club 7' })).toBe(false)
    expect(nameSaysFootball({})).toBe(false)
  })
  test('default phrases come from the keywords config', () => {
    expect(DEFAULT_NAME_PHRASES.include).toContain('san bong')
    expect(DEFAULT_NAME_PHRASES.exclude).toContain('tennis')
  })
})

describe('classify', () => {
  test('pitch by sport', () => {
    expect(classify({ leisure: 'pitch', sport: 'soccer' })).toEqual({ role: 'pitch', by: 'sport' })
    expect(classify({ leisure: 'pitch', sport: 'tennis;futsal' })).toEqual({
      role: 'pitch',
      by: 'sport',
    })
  })
  test('pitch by name only without a sport tag', () => {
    expect(classify({ leisure: 'pitch', name: SAN_BONG })).toEqual({ role: 'pitch', by: 'name' })
    // Another sport is never overridden by the name.
    expect(classify({ leisure: 'pitch', sport: 'basketball', name: SAN_BONG })).toEqual({
      role: 'court',
    })
    expect(classify({ leisure: 'pitch', sport: 'golf', name: SAN_BONG })).toBeNull()
    expect(classify({ leisure: 'pitch' })).toBeNull()
  })
  test('every sports centre is kept, football or not', () => {
    expect(classify({ leisure: 'sports_centre', sport: 'soccer' })).toEqual({
      role: 'centre',
      football: true,
    })
    expect(classify({ leisure: 'sports_centre', name: SAN_BONG })).toEqual({
      role: 'centre',
      football: true,
    })
    expect(classify({ leisure: 'sports_centre', sport: 'swimming', name: SAN_BONG })).toEqual({
      role: 'centre',
      football: false,
    })
    expect(classify({ leisure: 'sports_centre' })).toEqual({ role: 'centre', football: false })
    const hall = { leisure: 'sports_hall', name: 'Hall 9', sport: 'badminton' }
    expect(classify(hall)).toEqual({ role: 'centre', football: false })
    expect(classify({ ...hall, leisure: 'stadium', sport: 'soccer;volleyball' })).toEqual({
      role: 'centre',
      football: true,
    })
    expect(classify({ club: 'sport', name: 'Club 9', sport: 'tennis' })?.role).toBe('centre')
    expect(classify({ leisure: 'sports_hall', sport: 'badminton' })).toBeNull()
    expect(classify({ leisure: 'stadium', name: 'Stadium 9', sport: 'soccer' })).toBeNull()
  })
  test('anything else is not a venue', () => {
    expect(classify({ leisure: 'park', sport: 'soccer' })).toBeNull()
    expect(classify({})).toBeNull()
  })
  test('property: a pitch with a football sport is always a pitch by sport', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('soccer', 'futsal', 'football'),
        fc.array(fc.constantFrom('tennis', 'basketball', 'golf'), { maxLength: 3 }),
        fc.string(),
        (football, others, name) => {
          const sport = [...others, football].join(';')
          expect(classify({ leisure: 'pitch', sport, name })).toEqual({
            role: 'pitch',
            by: 'sport',
          })
        },
      ),
    )
  })
})

describe('yesNo / isDisused', () => {
  test.each([
    ['yes', true],
    ['true', true],
    ['24/7', true],
    ['automatic', true],
    ['no', false],
    ['false', false],
    ['maybe', null],
    [undefined, null],
  ])('%s -> %s', (v, want) => {
    expect(yesNo(v)).toBe(want)
  })
  test('disused, abandoned or a disused: lifecycle key', () => {
    expect(isDisused({ disused: 'yes' })).toBe(true)
    expect(isDisused({ abandoned: 'yes' })).toBe(true)
    expect(isDisused({ 'disused:leisure': 'pitch' })).toBe(true)
    expect(isDisused({ disused: 'no' })).toBe(false)
    expect(isDisused({})).toBe(false)
  })
})
