import { describe, expect, test } from 'vitest'
import {
  detectPitchTypes,
  findVnPhones,
  normalizeSurface,
  normalizeVnPhone,
  parseAmount,
  parseDays,
  parseOpeningHours,
  parseOsmOpeningHours,
  parsePriceLine,
  parseTimeRange,
  toPriceValues,
} from '../src/normalize'
import cases from './fixtures/normalize-cases.json'

type Case = { id: string; input: string; expected: unknown }
const table = (name: string, list: Case[], fn: (input: string) => unknown) =>
  describe(name, () => {
    test.each(list.map((c) => [c.id, c] as const))('%s', (_id, c) => {
      expect(fn(c.input)).toEqual(c.expected)
    })
  })

table('normalizeVnPhone', cases.phone, normalizeVnPhone)
table('findVnPhones', cases.findPhones, findVnPhones)
table('parseAmount', cases.amount, parseAmount)
table('parseTimeRange', cases.timeRange, parseTimeRange)
table('parseDays', cases.days, parseDays)
table('detectPitchTypes', cases.pitch, detectPitchTypes)
table('parsePriceLine', cases.priceLine, parsePriceLine)
table('parseOpeningHours', cases.openingHours, parseOpeningHours)
table('parseOsmOpeningHours', cases.osmOpeningHours, parseOsmOpeningHours)

describe('toPriceValues', () => {
  const line = (input: string) => parsePriceLine(input)!

  test('one value per pitch type, in the contract shape', () => {
    expect(toPriceValues(line('San 5, san 7 - 17h-22h: 500k/h'), null)).toEqual([
      {
        pitchType: '5',
        dayType: 'any',
        from: '17:00',
        to: '22:00',
        amountVnd: 500000,
        unit: 'hour',
      },
      {
        pitchType: '7',
        dayType: 'any',
        from: '17:00',
        to: '22:00',
        amountVnd: 500000,
        unit: 'hour',
      },
    ])
  })

  test('monthly rates are not prices in the contract', () => {
    expect(toPriceValues(line('san 7 6tr5/thang'), 'hour')).toEqual([])
  })

  test('a line without a unit takes the board default, or none', () => {
    expect(toPriceValues(line('17h-22h 450'), 'hour')[0]).toMatchObject({
      unit: 'hour',
      pitchType: 'other',
    })
    expect(toPriceValues(line('17h-22h 450'), null)).toEqual([])
  })
})

describe('normalizeSurface', () => {
  const vi = (...cps: number[]) => String.fromCodePoint(...cps)
  // "co nhan tao" (artificial grass) and "co tu nhien" (natural grass) with Vietnamese diacritics.
  const artificial = `c${vi(0x1ecf)} nh${vi(0xe2)}n t${vi(0x1ea1)}o`
  const natural = `c${vi(0x1ecf)} t${vi(0x1ef1)} nhi${vi(0xea)}n`

  test.each([
    ['artificial_turf', 'artificial_grass'],
    ['grass', 'natural_grass'],
    ['asphalt', 'hard_court'],
    ['paving_stones', 'hard_court'],
    ['sand', 'other'],
    [artificial, 'artificial_grass'],
    [`S${vi(0xe2)}n ${artificial} 7 ng${vi(0x1b0)}${vi(0x1edd)}i`, 'artificial_grass'],
    [natural, 'natural_grass'],
    ['Artificial grass', 'artificial_grass'],
    ['grassland', 'other'],
    ['', null],
    [null, null],
  ])('%s -> %s', (raw, expected) => {
    expect(normalizeSurface(raw)).toBe(expected)
  })
})
