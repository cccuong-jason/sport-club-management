import { findAreas, indexAreas } from '@/lib/area-search'
import former from '@/lib/server/former-names.json'

const unit = (code: string, name: string, was: string[] = []) => ({
  area: { code, kind: 'ward' as const, name, provinceId: 'ho-chi-minh-city' as const },
  names: [name, `Ward ${name}`],
  former: was,
})
const index = indexAreas([
  unit('00001', 'North Hill', ['District 1', 'Mill']),
  unit('00002', 'Mill', ['District 10']),
  unit('00003', 'Old Mill'),
  unit('00004', 'L\u00e0ng \u0110\u00f4ng', ['District 1']),
])
const codes = (q: string) => findAreas(index, q, 10).map((a) => a.code)

describe('finding an area by name', () => {
  test('without accents, in any case, with its kind or without', () => {
    expect(codes('lang dong')).toEqual(['00004'])
    expect(codes('WARD lang')).toEqual(['00004'])
  })
  test('a name of today comes before the same one of before, and a part of a name after both', () => {
    expect(codes('mill')).toEqual(['00002', '00001', '00003'])
    expect(findAreas(index, 'mill', 10).map((a) => a.former)).toEqual([null, 'Mill', null])
  })
  test('a former district gives all its wards, and its number is whole', () => {
    expect(codes('district 1')).toEqual(['00001', '00004'])
    expect(codes('district')).toEqual(['00001', '00002', '00004'])
  })
  test('areas with games first, then the province looked at, then the others', () => {
    const far = (code: string, name: string) => ({
      ...unit(code, name),
      area: { ...unit(code, name).area, provinceId: 'thai-nguyen' as const },
    })
    const all = indexAreas([far('00001', 'Mill'), unit('00002', 'Mill'), far('00003', 'Mill Hill')])
    const likely = (games: string[], province: string | null) =>
      findAreas(all, 'mill', 10, { games: new Set(games), province }).map((a) => a.code)
    expect(likely([], null)).toEqual(['00001', '00002', '00003'])
    expect(likely([], 'ho-chi-minh-city')).toEqual(['00002', '00001', '00003'])
    expect(likely(['00003'], 'ho-chi-minh-city')).toEqual(['00003', '00002', '00001'])
  })
  test('nothing for nothing', () => {
    expect(codes(' ')).toEqual([])
    expect(codes('xyz')).toEqual([])
  })
})

test('the former districts of Ho Chi Minh City are complete where it counts', () => {
  const units = Object.entries(former.units as Record<string, string[]>).map(([code, was]) =>
    unit(code, code, was),
  )
  const all = indexAreas(units)
  // The four wards that were District 7, the five of Binh Thanh, the twelve of Thu Duc.
  expect(findAreas(all, 'quan 7', 50)).toHaveLength(4)
  expect(findAreas(all, 'quan binh thanh', 50)).toHaveLength(5)
  expect(findAreas(all, 'thanh pho thu duc', 50)).toHaveLength(12)
})
