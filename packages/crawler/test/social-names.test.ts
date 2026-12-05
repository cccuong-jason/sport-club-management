import { describe, expect, test } from 'vitest'
import { looksLikeVenueAccount, venueNameHint } from '../src'

const cp = (...codes: number[]) => String.fromCodePoint(...codes)
const SAN = `S${cp(0xe2)}n`
const san = `s${cp(0xe2)}n`
const BONG = `b${cp(0xf3)}ng`
const DA = `${cp(0x111)}${cp(0xe1)}`
const HOANG = `Ho${cp(0xe0)}ng`
const DAT = `${cp(0x110)}${cp(0x1ea1)}t`
const CHO_THUE = `cho thu${cp(0xea)}`
const QUAN = `Qu${cp(0x1ead)}n`

describe('venueNameHint', () => {
  test('a venue prefix followed by capitalised words', () => {
    expect(venueNameHint(`${SAN} ${BONG} ${HOANG} Gia ${CHO_THUE} ${san} 7`)).toBe(
      `${SAN} ${BONG} ${HOANG} Gia`,
    )
    expect(venueNameHint(`Khai tr${cp(0x1b0)}${cp(0x1a1)}ng ${SAN} ${BONG} Thanh ${DAT}!`)).toBe(
      `${SAN} ${BONG} Thanh ${DAT}`,
    )
  })

  test('the longest prefix wins ("football pitch" over "pitch")', () => {
    expect(venueNameHint(`${san} ${BONG} ${DA} Alpha`)).toBe(`${san} ${BONG} ${DA} Alpha`)
  })

  test('stops at punctuation, lowercase words, stop words and after five words', () => {
    expect(venueNameHint(`${SAN} Alpha, ${QUAN} 7`)).toBe(`${SAN} Alpha`)
    expect(venueNameHint(`${SAN} Alpha ${QUAN} 7`)).toBe(`${SAN} Alpha`)
    expect(venueNameHint(`${SAN} A B C D E F G`)).toBe(`${SAN} A B C D E`)
    expect(venueNameHint(`(${SAN} ${BONG} Beta) is open`)).toBe(`${SAN} ${BONG} Beta`)
  })

  test('no name: digits, lowercase, a prefix at the end, punctuation inside the prefix', () => {
    expect(venueNameHint(`${san} 7 ${QUAN} 7`)).toBeNull()
    expect(venueNameHint(`${san} ${BONG} gia re`)).toBeNull()
    expect(venueNameHint(`ok ${san} ${BONG}`)).toBeNull()
    expect(venueNameHint(`${san}, ${BONG}`)).toBeNull()
    expect(venueNameHint('nothing here')).toBeNull()
  })

  test('looks on every line', () => {
    expect(venueNameHint(`hello\n${SAN} Gamma`)).toBe(`${SAN} Gamma`)
  })
})

describe('looksLikeVenueAccount', () => {
  test('handle cues, nickname or bio cues', () => {
    expect(looksLikeVenueAccount({ handle: 'sanbong.alpha', nickname: null, bio: null })).toBe(true)
    expect(
      looksLikeVenueAccount({ handle: 'alpha_fc', nickname: `${SAN} ${BONG} Alpha`, bio: null }),
    ).toBe(true)
    expect(
      looksLikeVenueAccount({
        handle: 'alpha',
        nickname: 'Alpha',
        bio: `${SAN} ${BONG} 5v5\nHotline 0903 111 222`,
      }),
    ).toBe(true)
    expect(
      looksLikeVenueAccount({
        handle: 'alpha',
        nickname: 'Alpha',
        bio: `${SAN} ${BONG} 5v5, no phone`,
      }),
    ).toBe(false)
    expect(
      looksLikeVenueAccount({
        handle: 'pham.minh.duc',
        nickname: 'Pham Minh Duc',
        bio: 'likes football, 0977 888 999',
      }),
    ).toBe(false)
    expect(
      looksLikeVenueAccount({ handle: 'pham.minh.duc', nickname: 'Pham Minh Duc', bio: null }),
    ).toBe(false)
  })
})
