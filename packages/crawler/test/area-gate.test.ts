import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import type { VenueCandidate } from '@scm/contract'
import { Area, findArea, loadAreas } from '../src/area'
import { AREA_GATE, areaGate } from '../src/area-gate'

const all = loadAreas()
const district = findArea(all, 'hcmc-district-7')!
const city = findArea(all, 'ho-chi-minh-city')!
const areaOf = (k: string) => (k === 'district' ? district : city)

const AT = '2026-12-05T00:00:00.000Z'
const obs = (field: string, value: unknown) => ({
  field,
  value,
  source: 'directory_site',
  sourceRef: 'https://example.vn/a',
  observedAt: AT,
  confidence: 0.5,
})
const candidate = (...observations: ReturnType<typeof obs>[]) =>
  ({
    source: 'directory_site',
    sourceRef: 'https://example.vn/a',
    fetchedAt: AT,
    observations: [obs('name', 'Pitch'), ...observations],
  }) as unknown as VenueCandidate

const pin = (lat: number, lng: number) => obs('location', { lat, lng })
const address = (a: string) => obs('address', a)

describe('areaGate: addresses', () => {
  test.each([
    [
      'district: urban district number with marker',
      'district',
      '\u0110\u01b0\u1eddng s\u1ed1 17, Ph\u01b0\u1eddng T\u00e2n Thu\u1eadn T\u00e2y, Qu\u1eadn 7, Th\u00e0nh ph\u1ed1 H\u1ed3 Ch\u00ed Minh',
      true,
    ],
    [
      'district: abbreviated marker and city',
      'district',
      '12 L\u00ea V\u0103n L\u01b0\u01a1ng, Q.7, HCM',
      true,
    ],
    [
      'district: no district written',
      'district',
      'Hu\u1ef3nh T\u1ea5n Ph\u00e1t, Nh\u00e0 B\u00e8, TP H\u1ed3 Ch\u00ed Minh',
      true,
    ],
    [
      'district: another district',
      'district',
      '25 C\u1ed9ng H\u00f2a, Qu\u1eadn T\u00e2n B\u00ecnh, TP.HCM',
      false,
    ],
    [
      'district: a merged former province',
      'district',
      'KDC Thu\u1eadn Giao, Thu\u1eadn An, B\u00ecnh D\u01b0\u01a1ng',
      false,
    ],
    [
      'district: Vung Tau, now the same province',
      'district',
      'S\u1ed1 2 \u0111\u01b0\u1eddng 3 Th\u00e1ng 2, Ph\u01b0\u1eddng 8, TP. V\u0169ng T\u00e0u, B\u00e0 R\u1ecba - V\u0169ng T\u00e0u',
      false,
    ],
    [
      'district: another province',
      'district',
      'V\u0169ng \u0110\u1ee5c, C\u1ea9m Ph\u1ea3, Qu\u1ea3ng Ninh',
      false,
    ],
    [
      'province: a merged former province',
      'city',
      'KDC Thu\u1eadn Giao, Thu\u1eadn An, B\u00ecnh D\u01b0\u01a1ng',
      true,
    ],
    [
      'province: another district of it',
      'city',
      '25 C\u1ed9ng H\u00f2a, Qu\u1eadn T\u00e2n B\u00ecnh, TP.HCM',
      true,
    ],
    [
      'province: another province',
      'city',
      'V\u0169ng \u0110\u1ee5c, C\u1ea9m Ph\u1ea3, Qu\u1ea3ng Ninh',
      false,
    ],
    ['no province named', 'district', 'S\u1ed1 5 \u0111\u01b0\u1eddng ABC', true],
  ])('%s', (_name, kind, a, ok) => {
    expect(areaGate(candidate(address(a)), areaOf(kind)).ok).toBe(ok)
  })

  test('a district written without its marker is matched against the province', () => {
    const binhTan = address(
      '330/8/19A Qu\u1ed1c l\u1ed9 1A, B\u00ecnh H\u01b0ng H\u00f2a B, B\u00ecnh T\u00e2n, H\u1ed3 Ch\u00ed Minh, Vi\u1ec7t Nam',
    )
    expect(areaGate(candidate(binhTan), district, { province: city })).toEqual({
      ok: false,
      reason: 'outside_area',
    })
    // Without the province's district list the gate cannot tell, and keeps it.
    expect(areaGate(candidate(binhTan), district).ok).toBe(true)
    // A ward that shares its name with another district: the district written wins.
    const ward = address(
      '123 Nguy\u1ec5n Th\u1ecb Th\u1eadp, T\u00e2n Ph\u00fa, Qu\u1eadn 7, TP.HCM',
    )
    expect(areaGate(candidate(ward), district, { province: city }).ok).toBe(true)
    // One address placed here is enough even when another one is elsewhere.
    expect(areaGate(candidate(binhTan, ward), district, { province: city }).ok).toBe(true)
  })

  test('a candidate that cannot be placed is kept', () => {
    expect(areaGate(candidate(), district)).toEqual({ ok: true })
  })

  test('one address in the area is enough', () => {
    const c = candidate(
      address('V\u0169ng \u0110\u1ee5c, C\u1ea9m Ph\u1ea3, Qu\u1ea3ng Ninh'),
      address('Qu\u1eadn 7, TP.HCM'),
    )
    expect(areaGate(c, district)).toEqual({ ok: true })
  })

  test('an area without a province takes any address', () => {
    const loose = Area.parse({ ...district, id: 'loose', province: null })
    expect(
      areaGate(
        candidate(address('V\u0169ng \u0110\u1ee5c, C\u1ea9m Ph\u1ea3, Qu\u1ea3ng Ninh')),
        loose,
      ).ok,
    ).toBe(true)
  })
})

describe('areaGate: map pins', () => {
  const { south, west, north, east } = district.bbox
  const marginDeg = AREA_GATE.marginKm / 111.32

  test.each([
    ['the centre', (south + north) / 2, (west + east) / 2, true],
    ['just past the north edge, inside the margin', north + marginDeg / 2, west, true],
    ['two margins past the south edge', south - 2 * marginDeg, west, false],
    ['Hanoi', 21.0285, 105.8542, false],
  ])('%s', (_name, lat, lng, ok) => {
    expect(areaGate(candidate(pin(lat, lng)), district).ok).toBe(ok)
  })

  test('the pin decides over the address', () => {
    const c = candidate(pin(21.0285, 105.8542), address('Qu\u1eadn 7, TP.HCM'))
    expect(areaGate(c, district)).toEqual({ ok: false, reason: 'outside_area' })
  })

  test('property: a pin inside the box always passes, one far outside never does', () => {
    fc.assert(
      fc.property(
        fc.double({ min: south, max: north, noNaN: true }),
        fc.double({ min: west, max: east, noNaN: true }),
        fc.double({ min: 0.5, max: 5, noNaN: true }),
        (lat, lng, away) => {
          expect(areaGate(candidate(pin(lat, lng)), district).ok).toBe(true)
          expect(areaGate(candidate(pin(north + away, lng)), district).ok).toBe(false)
        },
      ),
    )
  })
})
