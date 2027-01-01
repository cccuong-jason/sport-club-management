import { expect, test } from 'vitest'
import { wholeName } from '@/lib/venue-name'

test("a pitch's closing number keeps to the word before it", () => {
  expect(wholeName('Phu Tho pitch 7')).toBe('Phu Tho pitch\u00a07')
  expect(wholeName('Court  12')).toBe('Court\u00a012')
  expect(wholeName('District 7 tennis courts')).toBe('District 7 tennis courts')
  expect(wholeName('7')).toBe('7')
})
