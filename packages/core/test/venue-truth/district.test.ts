import { describe, expect, test } from 'vitest'
import { districtLabelOf } from '../../src/venue-truth/domain/district'

/** Vietnamese input built from code points: `vi('Qu{1ead}n 1')` (no Vietnamese in code). */
const vi = (s: string) =>
  s.replace(/\{([0-9a-f]+)\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
const DISTRICT_1 = vi('Qu{1ead}n 1')

describe('districtLabelOf', () => {
  test.each([
    ['12 Le Loi, P. Ben Nghe, Q.1, TP.HCM', DISTRICT_1],
    ['12 Le Loi, Q1', DISTRICT_1],
    ['12 Le Loi, District 01, Ho Chi Minh City', DISTRICT_1],
    [vi('8 L{00ea} L{1ee3}i, Qu{1ead}n 1, Th{00e0}nh ph{1ed1} H{1ed3} Ch{00ed} Minh'), DISTRICT_1],
    [vi('3 Hoa H{1ed3}ng, QU{1eac}N Ph{00fa} Nhu{1ead}n, TP.HCM'), vi('Ph{00fa} Nhu{1ead}n')],
    ['3 Hoa Hong, Quan Phu Nhuan, TP.HCM, Vietnam', 'Phu Nhuan'],
    ['5 QL13, TP. Thu Duc, TP.HCM 700000', 'Thu Duc'],
    ['Xa Tan Kien, Huyen Binh Chanh, TP.HCM', 'Binh Chanh'],
  ])('names the district: %s', (address, label) => {
    expect(districtLabelOf(address)).toBe(label)
  })

  test('without commas, abbreviations still start a part', () => {
    expect(districtLabelOf('123 Le Loi P. Ben Thanh Q.1 TP.HCM')).toBe(DISTRICT_1)
    expect(districtLabelOf('123 Le Loi P. Ben Thanh TP.HCM')).toBe('Ben Thanh')
  })

  test('the two-level form of July 2025 gives the ward', () => {
    expect(districtLabelOf('1 Nguyen Van Linh, Phuong Tan My, TP. Ho Chi Minh')).toBe('Tan My')
  })

  test('unknown stays null: nothing is guessed', () => {
    for (const a of [
      null,
      undefined,
      '',
      '12 Le Loi',
      // No marker: could be a street or an area name.
      '12 Le Loi, Phu Nhuan, TP.HCM',
      // The province is not a district.
      '12 Le Loi, Thanh pho Ho Chi Minh, Viet Nam',
      // A numbered ward repeats in every district.
      '12 Le Loi, Phuong 5, TP.HCM',
      // A highway, not a commune.
      'Xa lo Ha Noi, TP.HCM',
      // A street whose accents say it is not the district word.
      vi('Qu{00e1}n S{1ee9}, H{00e0} N{1ed9}i'),
    ]) {
      expect(districtLabelOf(a), String(a)).toBeNull()
    }
  })
})
