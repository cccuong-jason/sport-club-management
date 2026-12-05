import { describe, expect, test } from 'vitest'
import { findVnPhones } from '../src'

describe('findVnPhones across lines', () => {
  test('a number at the end of a line does not take digits from the next line', () => {
    expect(findVnPhones('Booking: 0905 333 444\n12 Example Street')).toEqual(['+84905333444'])
    expect(findVnPhones('Hotline 0904 222 333\r\n7 pitches')).toEqual(['+84904222333'])
  })

  test('separators inside one line still work', () => {
    expect(findVnPhones('call 0912.345.678 or +84 903 111 222 or 0906\t555\t666')).toEqual([
      '+84912345678',
      '+84903111222',
      '+84906555666',
    ])
  })
})
