import { describe, expect, test } from 'vitest'
import type { OverturePlace } from '@scm/crawler'
import { overtureSample, overtureTable, sampleCsv, type OvertureReport } from '../src/overture'

const place = (n: number, over: Partial<OverturePlace> = {}): OverturePlace => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  name: `Lotus Court ${n}`,
  sports: ['tennis'],
  reason: 'name_place',
  category: 'tennis_court',
  confidence: 0.8,
  lat: 10.75,
  lng: 106.75,
  address: '1 Lotus Street',
  addressDropped: null,
  phones: ['+84900000001'],
  website: null,
  socialPage: null,
  sources: [{ dataset: 'meta', licence: 'CDLA-Permissive-2.0', recordId: null }],
  provinceId: 'ho-chi-minh-city',
  wardCode: '00001',
  ...over,
})

describe('the sample a person judges (ADR 0073)', () => {
  const places = Array.from({ length: 500 }, (_, i) => place(i))

  test('is random, without repeats, and the same every time', () => {
    const a = overtureSample(places)
    expect(a).toHaveLength(100)
    expect(new Set(a.map((p) => p.id)).size).toBe(100)
    // The order the places come in does not matter; the seed does.
    expect(overtureSample([...places].reverse()).map((p) => p.id)).toEqual(a.map((p) => p.id))
    expect(overtureSample(places, 100, 1).map((p) => p.id)).not.toEqual(a.map((p) => p.id))
    // Spread over the whole list, not its start.
    expect(a.filter((p) => p.id > places[249]!.id).length).toBeGreaterThan(30)
    expect(overtureSample(places.slice(0, 3))).toHaveLength(3)
  })

  test('has no phone numbers, and no cell a spreadsheet would run', () => {
    const csv = sampleCsv([
      place(1, { name: '=HYPERLINK("x")', address: 'Line one\nline "two"', lng: -1.5 }),
    ])
    expect(csv).not.toContain('900000001')
    const [head, line, end] = csv.split('\r\n')
    expect(head).toContain('"verdict (venue / not a venue / unsure)"')
    expect(line).toContain(`"'=HYPERLINK(""x"")"`)
    expect(line).toContain('"Line one line ""two"""')
    expect(line).toContain('"-1.5"')
    expect(end).toBe('')
  })
})

test('the table lists provinces by size, with drops by reason', () => {
  const r: OvertureReport = {
    release: '2026-12-16.0',
    read: { bytes: 2_000_000, rows: 10, groups: 1, files: 1 },
    kept: 3,
    withPhone: 2,
    withWebsite: 1,
    withSocialPage: 0,
    addressDropped: { phone: 1 },
    byReason: { name_place: 3 },
    bySport: { tennis: 3 },
    byDataset: { meta: 3 },
    provinces: {
      hue: { kept: 1, bySport: { tennis: 1 }, outcomes: { created: 1 }, dropped: {} },
      'ha-noi': { kept: 2, bySport: { tennis: 2 }, outcomes: { matched: 2 }, dropped: { shop: 4 } },
    },
    outcomes: { matched: 2, created: 1 },
    dropped: { shop: 4 },
    shared: 1,
    sharedPlaces: 1,
    fills: { phone: 1 },
  }
  const out = overtureTable(r)
  expect(out).toContain('3 places kept (2 with a phone, 1 with a website)')
  expect(out).toContain('phone=1 (1 places joined 1 venues another source knows)')
  expect(out.indexOf('ha-noi')).toBeLessThan(out.indexOf('hue'))
  expect(out).toContain('matched=2; dropped shop=4')
  expect(out).toContain('addresses dropped for what they held: phone=1')
})
