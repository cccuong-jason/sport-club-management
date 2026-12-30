import { describe, expect, test } from 'vitest'
import { externalGameLabel, matchGameVenue, type KnownVenue } from '../../src/external-games'

const area = (district: string | null, ward: string | null = null) => ({
  ward,
  district,
  province: 'Ho Chi Minh',
})
const venue = (
  slug: string,
  name: string,
  district: string | null,
  sports: KnownVenue['sports'] = [],
): KnownVenue => ({
  slug,
  name,
  district,
  sports,
})
const match = (name: string | null, a: ReturnType<typeof area>, ...venues: KnownVenue[]) =>
  matchGameVenue({ venueName: name, area: a, sport: 'badminton' }, venues)

describe('externalGameLabel', () => {
  test('is the sport and the closest known place', () => {
    expect(externalGameLabel({ sport: 'badminton', area: area('Go Vap', 'Ward A') })).toBe(
      'Badminton, Go Vap',
    )
    expect(externalGameLabel({ sport: 'table_tennis', area: area(null, 'Ward A') })).toBe(
      'Table tennis, Ward A',
    )
    const nowhere = { ward: null, district: null, province: null }
    expect(externalGameLabel({ sport: 'tennis', area: nowhere })).toBe('Tennis')
  })
})

describe('matchGameVenue', () => {
  test('same name and area, whatever the sport words and the unit words', () => {
    expect(
      match(
        'San Cau Long Riverside Badminton',
        area('Quan Go Vap'),
        venue('riverside', 'Riverside', 'Go Vap'),
        venue('hilltop', 'Hilltop', 'Go Vap'),
      ),
    ).toEqual({ outcome: 'matched', match: { slug: 'riverside', confidence: 1 } })
  })

  test('the new ward also counts as the area', () => {
    const r = match('Riverside', area(null, 'Phuong Hoa Binh'), venue('r', 'Riverside', 'Hoa Binh'))
    expect(r).toMatchObject({ outcome: 'matched', match: { confidence: 1 } })
  })

  test('a different area is a different venue; an unknown one lowers the confidence', () => {
    expect(match('Riverside', area('Go Vap'), venue('r', 'Riverside', 'Quan 7')).outcome).toBe(
      'none',
    )
    expect(match('Riverside', area('Go Vap'), venue('r', 'Riverside', null))).toEqual({
      outcome: 'matched',
      match: { slug: 'r', confidence: 0.7 },
    })
    // Only similar, and nothing to back it up.
    expect(match('Riverside Green', area('Go Vap'), venue('r', 'Riverside', null)).outcome).toBe(
      'none',
    )
  })

  test('a venue known for another sport only needs the area to match', () => {
    const at = (district: string | null) =>
      venue('r', 'Riverside Pickleball', district, ['pickleball'])
    expect(match('Riverside', area('Go Vap'), at(null)).outcome).toBe('none')
    expect(match('Riverside', area('Go Vap'), at('Go Vap'))).toMatchObject({
      match: { confidence: 0.8 },
    })
  })

  test('district 7 is not ward 7', () => {
    expect(match('Riverside', area('Quan 7'), venue('r', 'Riverside', 'Phuong 7')).outcome).toBe(
      'none',
    )
  })

  test('a longer name of the same place matches with less confidence', () => {
    const r = match('Riverside Green', area('Go Vap'), venue('r', 'Riverside', 'Go Vap'))
    expect(r).toMatchObject({ outcome: 'matched', match: { slug: 'r', confidence: 0.75 } })
  })

  test('numbered siblings are not the same venue', () => {
    expect(match('Riverside 2', area('Go Vap'), venue('r', 'Riverside', 'Go Vap')).outcome).toBe(
      'none',
    )
  })

  test('two venues that fit equally well are not guessed between', () => {
    const twins = [venue('a', 'Riverside', 'Go Vap'), venue('b', 'Riverside Badminton', 'Go Vap')]
    expect(match('Riverside', area('Go Vap'), ...twins).outcome).toBe('ambiguous')
  })

  test('no name, or only generic words, matches nothing', () => {
    const generic = venue('g', 'San cau long', 'Go Vap')
    expect(match(null, area('Go Vap'), generic).outcome).toBe('none')
    expect(match('San cau long', area('Go Vap'), generic).outcome).toBe('none')
    expect(match('Riverside', area('Go Vap'), generic).outcome).toBe('none')
  })
})
