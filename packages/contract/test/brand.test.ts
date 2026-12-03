import { expect, test } from 'vitest'
import { BRAND } from '../src/brand'

test('brand id is an ASCII slug', () => {
  expect(BRAND.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
})
