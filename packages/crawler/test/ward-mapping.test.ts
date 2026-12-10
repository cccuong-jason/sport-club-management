import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { loadAreas } from '../src/area'
import { districtKey, loadWardMapping, wardMapping, type WardMappingRow } from '../src/ward-mapping'
import { loadWards } from '../src/wards'

/*
 * Former wards to current units (ADR 0047), parsed from the 2025 resolutions. Vietnamese
 * spellings are built from code points.
 */

const vi = (s: string) =>
  s.replace(/\{([0-9a-f]{2,4})\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))

const data = loadWardMapping()
const { units } = loadWards()
const mapping = wardMapping(data, units)
const nameOf = (r: ReturnType<typeof mapping.lookup>) => r?.unit.name ?? null

describe('config/ward-mapping.json', () => {
  test('one resolution per province, each with its gazette page', () => {
    const provinces = loadAreas().filter((a) => a.kind !== 'district')
    expect(Object.keys(data.counts).sort()).toEqual(provinces.map((a) => a.id).sort())
    expect(Object.keys(data.source.resolutions)).toHaveLength(34)
    for (const url of Object.values(data.source.resolutions)) {
      expect(url).toMatch(/^https:\/\/congbao\.chinhphu\.vn\//)
    }
    expect(data.source.licence).toContain('Art. 15')
  })

  test('every province reconciles: units the resolution states = parsed = official list', () => {
    for (const [province, c] of Object.entries(data.counts)) {
      expect({ province, ...c }).toEqual({
        province,
        stated: c.official,
        parsed: c.official,
        official: units.filter((u) => u.provinceId === province).length,
      })
    }
  })

  test('every row names a current unit of its own province, with its resolution', () => {
    const byCode = new Map(units.map((u) => [u.code, u]))
    const resolutions = new Set(
      Object.keys(data.source.resolutions).map((k) => k.replace('-', '/')),
    )
    expect(data.rows.length).toBeGreaterThan(10_000)
    for (const r of data.rows) {
      expect(byCode.get(r.code)?.provinceId).toBe(r.provinceId)
      expect(resolutions.has(r.resolution)).toBe(true)
    }
    // Every current unit comes from at least one former unit.
    expect(new Set(data.rows.map((r) => r.code)).size).toBe(units.length)
  })

  test('split former units are on the review list with every candidate', () => {
    const ward4 = data.review.filter((r) => r.provinceId === 'ho-chi-minh-city' && r.name === '4')
    expect(ward4.map((r) => [districtKey(r.district ?? ''), r.codes])).toEqual([
      ['3', ['27139', '27154']],
      ['4', ['27265', '27286']],
    ])
    for (const r of data.review) {
      const rows = data.rows.filter(
        (x: WardMappingRow) =>
          x.provinceId === r.provinceId && x.kind === r.kind && x.name === r.name,
      )
      expect(rows.some((x) => x.share === 'part') || r.codes.length > 1).toBe(true)
    }
  })

  test('holds names as escapes only: the file itself is ASCII', () => {
    const text = readFileSync(new URL('../config/ward-mapping.json', import.meta.url), 'utf8')
    expect([...text].every((c) => c.charCodeAt(0) < 128)).toBe(true)
  })
})

describe('wardMapping().lookup', () => {
  test('a numbered ward needs its former district, written in any common form', () => {
    const banCo = vi('B{e0}n C{1edd}')
    expect(nameOf(mapping.lookup('ho-chi-minh-city', '1', 'Quan 3'))).toBe(banCo)
    expect(nameOf(mapping.lookup('ho-chi-minh-city', '01', 'Q.03'))).toBe(banCo)
    expect(nameOf(mapping.lookup('ho-chi-minh-city', '9', '3'))).toBe(vi('Nhi{ea}u L{1ed9}c'))
    expect(mapping.lookup('ho-chi-minh-city', '1', null)).toBeNull()
    expect(mapping.lookup('ho-chi-minh-city', '1', 'Quan 99')).toBeNull()
  })

  test('a named former ward, accented or not; the resolution comes with it', () => {
    const saiGon = vi('S{e0}i G{f2}n')
    expect(mapping.lookup('ho-chi-minh-city', 'Ben Nghe', null)).toMatchObject({
      unit: { code: '26740', name: saiGon },
      resolution: '1685/NQ-UBTVQH15',
    })
    expect(nameOf(mapping.lookup('ho-chi-minh-city', vi('B{1ebf}n Ngh{e9}'), '1'))).toBe(saiGon)
    expect(nameOf(mapping.lookup('ha-noi', 'Hang Bac', null))).toBe(vi('Ho{e0}n Ki{1ebf}m'))
  })

  test('a renamed commune maps to its new name', () => {
    expect(nameOf(mapping.lookup('dak-lak', 'Krong Na', null))).toBe(vi('Bu{f4}n {110}{f4}n'))
  })

  test('a split former ward, an unknown name or another province answer null', () => {
    expect(mapping.lookup('ho-chi-minh-city', '4', 'Quan 3')).toBeNull()
    expect(mapping.lookup('ho-chi-minh-city', 'Nowhere', null)).toBeNull()
    expect(mapping.lookup('ha-noi', 'Ben Nghe', null)).toBeNull()
  })

  test('a name in two districts: the address district picks one, else nothing', () => {
    const rows: WardMappingRow[] = [
      row('Tan Thanh', 'huyen A', '00001'),
      row('Tan Thanh', 'huyen B', '00002'),
      row('Tan Thanh', null, '00003'),
    ]
    const m = wardMapping(
      { ...data, rows, review: [] },
      ['00001', '00002', '00003'].map((code) => ({
        code,
        provinceId: 'an-giang',
        kind: 'commune' as const,
        name: `Unit ${code}`,
      })),
    )
    expect(m.lookup('an-giang', 'Tan Thanh', 'Huyen B')?.unit.code).toBe('00002')
    // A district that is neither qualified one: the one unqualified unit.
    expect(m.lookup('an-giang', 'Tan Thanh', 'Huyen C')?.unit.code).toBe('00003')
    expect(m.lookup('an-giang', 'Tan Thanh', null)).toBeNull()
  })
})

function row(name: string, district: string | null, code: string): WardMappingRow {
  return {
    resolution: '1654/NQ-UBTVQH15',
    provinceId: 'an-giang',
    kind: 'commune',
    name,
    district,
    share: 'whole',
    code,
  }
}
