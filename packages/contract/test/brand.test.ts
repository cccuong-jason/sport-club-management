import { expect, test } from 'vitest'
import { BRAND } from '../src/brand'

test('brand slug is the ASCII form of the name', () => {
  const ascii = BRAND.name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, '-')
  expect(BRAND.slug).toBe(ascii)
  expect(BRAND.slug).toMatch(/^[a-z0-9-]+$/)
})
