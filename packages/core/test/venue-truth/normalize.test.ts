import { describe, expect, test } from 'vitest'
import {
  addressSimilarity,
  canonicalJson,
  foldAccents,
  nameSimilarity,
  namesHaveConflictingNumbers,
  normalizeVenueName,
  normalizeWebsite,
  shortHash,
  slugify,
  toE164,
  trigramSimilarity,
} from '../../src/venue-truth/domain'

// Accented inputs are built from code points so source files stay ASCII (project rule).
const cp = (...points: number[]) => String.fromCodePoint(...points)
const PITCH_WORDS_ACCENTED = `S${cp(0xe2)}n b${cp(0xf3)}ng` // "pitch" with diacritics
const NAME_ACCENTED = `${cp(0x110)}${cp(0x1ee9)}c` // capital D with stroke + u with horn and acute

describe('foldAccents', () => {
  test('strips diacritics and the d with stroke', () => {
    expect(foldAccents(`${PITCH_WORDS_ACCENTED} ${NAME_ACCENTED} Huy`)).toBe('san bong duc huy')
  })
})

describe('normalizeVenueName', () => {
  test('drops generic pitch words, punctuation and district names', () => {
    expect(normalizeVenueName(`${PITCH_WORDS_ACCENTED} Hoa Mai - Q.7`)).toBe('hoa mai')
    expect(normalizeVenueName('San co nhan tao Hoa Mai Binh Thanh')).toBe('hoa mai')
    expect(normalizeVenueName('SAN BONG DA MINI HOA MAI (Quan 12)')).toBe('hoa mai')
    expect(normalizeVenueName('Hoa Mai Football Pitch, District 1')).toBe('hoa mai')
  })
  test('keeps distinguishing numbers', () => {
    expect(normalizeVenueName('San bong Hoa Mai 2')).toBe('hoa mai 2')
  })
  test('a name made only of generic words normalizes to empty', () => {
    expect(normalizeVenueName('San bong Quan 7')).toBe('')
  })
})

describe('name similarity', () => {
  test('is accent and generic-word insensitive', () => {
    expect(
      nameSimilarity(`${PITCH_WORDS_ACCENTED} ${NAME_ACCENTED} Huy`, 'San co nhan tao Duc Huy'),
    ).toBe(1)
  })
  test('is low for different names', () => {
    expect(nameSimilarity('San bong Hoa Mai', 'San bong Phuong Nam')).toBeLessThan(0.2)
  })
  test('tolerates small spelling differences', () => {
    expect(nameSimilarity('Thanh Cong Arena', 'Thanh Cong')).toBe(1)
    expect(nameSimilarity('Hoang Long', 'Hoang Longg')).toBeGreaterThan(0.6)
  })
  test('empty keys are not similar', () => {
    expect(trigramSimilarity('', 'abc')).toBe(0)
    expect(nameSimilarity('San bong', 'San bong')).toBe(0)
  })
  test('detects sibling venues by their numbers', () => {
    expect(namesHaveConflictingNumbers('Hoa Mai 1', 'Hoa Mai 2')).toBe(true)
    expect(namesHaveConflictingNumbers('Hoa Mai 1', 'Hoa Mai')).toBe(true)
    expect(namesHaveConflictingNumbers('Hoa Mai', 'Hoa Mai')).toBe(false)
    expect(namesHaveConflictingNumbers('Hoa Mai 1', 'Hoa Mai 1')).toBe(false)
    expect(namesHaveConflictingNumbers('Hoa Mai 1 2', 'Hoa Mai 1')).toBe(true)
  })
})

describe('addresses', () => {
  test('ignore street and district words', () => {
    expect(
      addressSimilarity(
        '12 Duong Nguyen Van Linh, Phuong Tan Phong, Quan 7, TP HCM',
        '12 Nguyen Van Linh, Tan Phong, Q7',
      ),
    ).toBeGreaterThanOrEqual(0.6)
    expect(addressSimilarity('12 Nguyen Van Linh', '88 Le Loi')).toBeLessThan(0.3)
    expect(addressSimilarity('Quan', '12 Le Loi')).toBe(0)
  })
})

describe('toE164', () => {
  test.each([
    ['0901 234 567', '+84901234567'],
    ['+84 901 234 567', '+84901234567'],
    ['0084901234567', '+84901234567'],
    ['84901234567', '+84901234567'],
    ['901234567', '+84901234567'],
    ['(028) 3823 4567', '+842838234567'],
  ])('%s -> %s', (raw, e164) => {
    expect(toE164(raw)).toBe(e164)
  })
  test('rejects things that are not phone numbers', () => {
    expect(toE164('')).toBeNull()
    expect(toE164('call us')).toBeNull()
    expect(toE164('+1234')).toBeNull()
    expect(toE164('+01234567890')).toBeNull()
  })
})

describe('misc normalizers', () => {
  test('website identity ignores scheme, www, query and trailing slash', () => {
    expect(normalizeWebsite('https://www.Example.com/San/?ref=1')).toBe('example.com/san')
    expect(normalizeWebsite('example.com/san')).toBe('example.com/san')
    expect(normalizeWebsite('http://[bad')).toBe('http://[bad')
  })
  test('slugify folds accents and falls back to "venue"', () => {
    expect(slugify(`${PITCH_WORDS_ACCENTED} ${NAME_ACCENTED} Huy!`)).toBe('san-bong-duc-huy')
    expect(slugify('!!!')).toBe('venue')
    expect(slugify('a'.repeat(100), 10)).toBe('aaaaaaaaaa')
  })
  test('canonicalJson sorts keys and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: undefined, c: 'x' }] })).toBe(
      '{"a":[2,{"c":"x"}],"b":1}',
    )
    expect(canonicalJson(undefined)).toBe('null')
  })
  test('shortHash is stable and spreads', () => {
    expect(shortHash('abc')).toBe(shortHash('abc'))
    expect(shortHash('abc')).not.toBe(shortHash('abd'))
    expect(shortHash('abc')).toMatch(/^[0-9a-f]{14}$/)
  })
})
