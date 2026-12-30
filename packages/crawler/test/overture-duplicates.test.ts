import { describe, expect, test } from 'vitest'
import { withoutAddress, withoutDuplicates } from '../src/overture/duplicates'
import { uuid, vi } from './overture-helpers'

const place = (n: number, over: object = {}) => ({
  id: uuid(n),
  name: 'Lotus Court',
  provinceId: 'ha-noi',
  address: '1 Lotus Street' as string | null,
  phones: [] as string[],
  website: null,
  socialPage: null,
  lat: 21,
  lng: 105.8,
  ...over,
})
const FAR = { lat: 21.08 }
const NEAR = { lat: 21.02 }
const A = ['+84900000001']
const B = ['+84900000002']
const kept = (...places: ReturnType<typeof place>[]) =>
  withoutDuplicates(places).places.map((p) => Number(p.id.slice(-3)))

describe('one venue with several records', () => {
  test('the same name and address is one place, wherever the pins are', () => {
    expect(kept(place(1), place(2, FAR))).toEqual([1])
    expect(
      kept(place(1), place(2, { ...FAR, name: 'LOTUS  court', address: '1, Lotus street.' })),
    ).toEqual([1])
    expect(kept(place(1, { name: vi('S{e2}n Sen') }), place(2, { name: 'San Sen' }))).toEqual([1])
  })

  test('a shared number: one place without a second address, or with pins close together', () => {
    expect(kept(place(1, { phones: A }), place(2, { ...FAR, phones: A, address: null }))).toEqual([
      1,
    ])
    expect(
      kept(place(1, { phones: A }), place(2, { ...NEAR, phones: A, address: '2 Lane' })),
    ).toEqual([1])
    // Two branches with one hotline.
    expect(
      kept(place(1, { phones: A }), place(2, { ...FAR, phones: A, address: '2 Lane' })),
    ).toEqual([1, 2])
  })

  test('a common name alone proves nothing', () => {
    expect(kept(place(1), place(2, { address: '2 Lane' }))).toEqual([1, 2])
    expect(kept(place(1, { address: null }), place(2, { address: null }))).toEqual([1, 2])
    expect(kept(place(1, { phones: A }), place(2, { phones: B, address: null }))).toEqual([1, 2])
    expect(kept(place(1), place(2, { provinceId: 'hue' }))).toEqual([1, 2])
    expect(kept(place(1), place(2, { name: 'Lotus Court 2' }))).toEqual([1, 2])
  })

  test('the record that says more is kept, then the lower id, in any order', () => {
    const bare = place(1, { address: null, phones: A })
    const full = place(2, { ...FAR, phones: A })
    expect(kept(bare, full)).toEqual([2])
    expect(kept(place(3), place(1), place(2))).toEqual([1])
    const { places, duplicates } = withoutDuplicates([full, bare])
    expect([places, duplicates]).toEqual([[full], [bare]])
  })
})

test('an address behind the name is cut when the record has it as its address', () => {
  const name = vi('S{e2}n b{f3}ng X7, {111}{1b0}{1edd}ng s{1ed1} 2 Lotus, East, North.')
  expect(withoutAddress(name, vi('{110}{1b0}{1edd}ng s{1ed1} 2, Lotus., East'))).toBe(
    vi('S{e2}n b{f3}ng X7'),
  )
  expect(withoutAddress('Lotus Court (1 Lotus Street East)', '1 Lotus Street, East')).toBe(
    'Lotus Court',
  )
  // Another place, too few words, or no address to compare with.
  expect(withoutAddress(name, '5 River Road')).toBe(name)
  expect(withoutAddress('Lotus Court, East', '1 Street, East')).toBe('Lotus Court, East')
  expect(withoutAddress(name, null)).toBe(name)
})
