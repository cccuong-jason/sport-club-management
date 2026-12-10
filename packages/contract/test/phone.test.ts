import { describe, expect, test } from 'vitest'
import { findVnPhones, VN_MOBILE_NETWORKS, vnMobileNetwork, vnReachableMobileOrNull } from '../src'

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

describe('Vietnamese mobile networks (ADR 0041)', () => {
  test('every prefix belongs to exactly one network', () => {
    const all = Object.values(VN_MOBILE_NETWORKS).flat()
    expect(new Set(all).size).toBe(all.length)
    for (const p of all) expect(p).toMatch(/^[35789]\d$/)
  })

  test.each([
    ['+84961234567', 'viettel'],
    ['+84321234567', 'viettel'],
    ['+84861234567', 'viettel'],
    ['+84911234567', 'vinaphone'],
    ['+84881234567', 'vinaphone'],
    ['+84901234567', 'mobifone'],
    ['+84701234567', 'mobifone'],
    ['+84921234567', 'vietnamobile'],
    ['+84561234567', 'vietnamobile'],
    ['+84991234567', 'gmobile'],
    ['+84871234567', 'itelecom'],
    ['+84551234567', 'wintel'],
  ] as const)('%s is %s', (e164, network) => {
    expect(vnMobileNetwork(e164)).toBe(network)
  })

  test('unassigned prefixes and non-mobiles have no network', () => {
    expect(vnMobileNetwork('+84951234567')).toBeNull()
    expect(vnMobileNetwork('+84531234567')).toBeNull()
    expect(vnMobileNetwork('+842838221234')).toBeNull()
    expect(vnMobileNetwork('0961234567')).toBeNull()
  })

  test('reachable: any accepted spelling of a mobile on a network, in E.164', () => {
    expect(vnReachableMobileOrNull('0961 234 567')).toBe('+84961234567')
    expect(vnReachableMobileOrNull('+84 96 123 4567')).toBe('+84961234567')
    expect(vnReachableMobileOrNull('84961234567')).toBe('+84961234567')
    expect(vnReachableMobileOrNull('0951234567')).toBeNull()
    expect(vnReachableMobileOrNull('028 3822 1234')).toBeNull()
    expect(vnReachableMobileOrNull('')).toBeNull()
    expect(vnReachableMobileOrNull(null)).toBeNull()
    expect(vnReachableMobileOrNull(undefined)).toBeNull()
  })
})
