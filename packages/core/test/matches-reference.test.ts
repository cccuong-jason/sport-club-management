import { describe, expect, test } from 'vitest'
import {
  extractReferenceCodes,
  generateReferenceCode,
  isValidReferenceCode,
  REFERENCE_LENGTH,
} from '../src/matches/domain'

const fixed = (bytes: number[]) => () => Uint8Array.from(bytes)

describe('reference codes', () => {
  test('format: DP + 8 random + check, ASCII, short', () => {
    const code = generateReferenceCode()
    expect(code).toMatch(/^DP[0-9A-HJKMNP-TV-Z]{9}$/)
    expect(code).toHaveLength(REFERENCE_LENGTH)
    expect(REFERENCE_LENGTH).toBeLessThanOrEqual(19)
    expect(isValidReferenceCode(code)).toBe(true)
  })

  test('deterministic for given random bytes', () => {
    expect(generateReferenceCode(fixed([0, 1, 2, 3, 4, 5, 6, 7]))).toBe(
      generateReferenceCode(fixed([32, 33, 34, 35, 36, 37, 38, 39])),
    )
  })

  test('no collisions in a large sample', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 20_000; i++) seen.add(generateReferenceCode())
    expect(seen.size).toBe(20_000)
  })

  test('check symbol catches every single-character typo', () => {
    const code = generateReferenceCode(fixed([1, 2, 3, 4, 5, 6, 7, 8]))
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
    for (let i = 2; i < code.length; i++) {
      for (const c of alphabet) {
        if (c === code[i]) continue
        expect(isValidReferenceCode(code.slice(0, i) + c + code.slice(i + 1))).toBe(false)
      }
    }
  })

  test('rejects wrong prefix, length or alphabet', () => {
    const code = generateReferenceCode()
    expect(isValidReferenceCode('XX' + code.slice(2))).toBe(false)
    expect(isValidReferenceCode(code + '0')).toBe(false)
    expect(isValidReferenceCode(code.slice(0, 5) + 'U' + code.slice(6))).toBe(false)
  })
})

describe('extractReferenceCodes', () => {
  const code = generateReferenceCode(fixed([9, 8, 7, 6, 5, 4, 3, 2]))
  const spaced = `${code.slice(0, 4)} ${code.slice(4, 8)}-${code.slice(8)}`

  test.each([
    [code],
    [`NGUYEN VAN A transfer ${code} deposit`],
    [`${code.toLowerCase()}`],
    [`MBVCB.123456.${code}.CT tu 0011223344`],
    [`TRANSFER ${spaced} match`],
    [`abc${code}xyz`],
  ])('finds the code in %s', (content) => {
    expect(extractReferenceCodes(content)).toEqual([code])
  })

  test('reads look-alike letters as digits', () => {
    const withZero = generateReferenceCode(fixed([0, 1, 0, 1, 0, 1, 0, 1]))
    expect(withZero).toContain('0')
    expect(extractReferenceCodes(withZero.replace(/0/g, 'O').replace(/1/g, 'l'))).toEqual([
      withZero,
    ])
  })

  test('accented text around the code', () => {
    // Accented words around the code, built from code points.
    const accented = `${String.fromCodePoint(0x110, 0x1eb7)}t c${String.fromCodePoint(0x1ecd)}c`
    expect(extractReferenceCodes(`${accented} ${code}`)).toEqual([code])
  })

  test('nothing, or an invalid check symbol, gives no code', () => {
    expect(extractReferenceCodes('lunch money')).toEqual([])
    const broken = code.slice(0, -1) + (code.endsWith('0') ? '1' : '0')
    expect(extractReferenceCodes(broken)).toEqual([])
  })

  test('several codes are all returned once', () => {
    const other = generateReferenceCode(fixed([1, 1, 1, 1, 2, 2, 2, 2]))
    expect(extractReferenceCodes(`${code} ${other} ${code}`).sort()).toEqual([code, other].sort())
  })
})
