import { describe, expect, test } from 'vitest'
import { loadAreas } from '../src/area'
import { loadWards, wardIndex, type WardUnit } from '../src/wards'
import wardsJson from '../config/wards.json'
import { readFileSync } from 'node:fs'

/* The official ward list (ADR 0046). Vietnamese spellings are built from code points. */

const vi = (s: string) =>
  s.replace(/\{([0-9a-f]{2,4})\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))

const { source, units } = loadWards()
const index = wardIndex(units)

describe('config/wards.json', () => {
  test('3,321 units in the 34 provinces, unique codes, every province id known', () => {
    expect(units).toHaveLength(3321)
    expect(new Set(units.map((u) => u.code)).size).toBe(units.length)
    const provinces = loadAreas().filter((a) => a.kind !== 'district')
    const ids = new Set(provinces.map((a) => a.id))
    expect(new Set(units.map((u) => u.provinceId))).toEqual(ids)
    const kinds = new Map<string, number>()
    for (const u of units) kinds.set(u.kind, (kinds.get(u.kind) ?? 0) + 1)
    expect(Object.fromEntries(kinds)).toEqual({ ward: 709, commune: 2599, special_zone: 13 })
  })

  test('records its source and licence', () => {
    expect(source).toMatchObject({
      resolution: '388/NQ-UBTVQH16',
      asOf: '2026-09-20',
      licence: expect.stringContaining('Art. 15'),
    })
    expect(source.via).toContain('(MIT)')
  })

  test('holds names as escapes only: the file itself is ASCII', () => {
    const text = readFileSync(new URL('../config/wards.json', import.meta.url), 'utf8')
    expect([...text].every((c) => c.charCodeAt(0) < 128)).toBe(true)
    expect(units.find((u) => u.code === '00004')?.name).toBe(vi('Ba {110}{ec}nh'))
  })

  test('rejects a malformed list', () => {
    const bad = structuredClone(wardsJson) as { units: unknown[][] }
    bad.units.push([...bad.units[0]!])
    expect(() => loadWards(bad)).toThrow(/unique/)
    expect(() => loadWards({ ...wardsJson, units: [['1', 'ha-noi', 'ward', 'X']] })).toThrow()
  })
})

describe('wardIndex', () => {
  const unit = (code: string) => units.find((u) => u.code === code)!

  test('matches with or without accents, inside the province', () => {
    expect(index.match('ho-chi-minh-city', vi('T{e2}n M{1ef9}'))).toEqual(unit('27487'))
    expect(index.match('ho-chi-minh-city', 'tan  my')).toEqual(unit('27487'))
    expect(index.match('ha-noi', 'Tan My')).toBeNull()
    expect(index.match('ha-noi', 'Nowhere')).toBeNull()
  })

  test('without a province: only a name unique in the country', () => {
    expect(index.match(null, 'Ben Thanh')).toEqual(unit('26743'))
    expect(index.match(null, 'Tan My')).toBeNull() // three provinces have one
  })

  test('names that fold alike: an accented spelling decides, a bare one does not', () => {
    // Ho Chi Minh City has both "Thanh An" and "Th{1ea1}nh An".
    expect(index.match('ho-chi-minh-city', vi('Th{1ea1}nh An'))).toEqual(unit('27676'))
    expect(index.match('ho-chi-minh-city', 'Thanh An')).toBeNull()
    expect(index.match('ho-chi-minh-city', vi('Th{e0}nh An'))).toBeNull()
    expect(index.ambiguous(unit('27676'))).toBe(true)
    expect(index.ambiguous(unit('25807'))).toBe(true)
    expect(index.ambiguous(unit('27487'))).toBe(false)
  })

  test('a small list behaves the same', () => {
    const small: WardUnit[] = [
      { code: '00001', provinceId: 'hue', kind: 'ward', name: 'A' },
      { code: '00002', provinceId: 'hue', kind: 'commune', name: 'A' },
    ]
    const i = wardIndex(small)
    expect(i.size).toBe(2)
    expect(i.match('hue', 'A')).toBeNull()
    expect(i.match('hue', 'B')).toBeNull()
  })
})
