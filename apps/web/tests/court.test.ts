import { describe, expect, test } from 'vitest'
import { COURT_KINDS, COURTS, courtKindOf } from '@/lib/court'

test('a post is drawn on its own pitch', () => {
  expect(courtKindOf('football', 'five_a_side')).toBe('football_5')
  expect(courtKindOf('football', null)).toBe('football_7')
  expect(courtKindOf('futsal', null)).toBe('futsal')
  expect(courtKindOf('badminton', null)).toBe('badminton')
  expect(courtKindOf('curling', null)).toBeNull()
})

describe.each(COURT_KINDS)('%s', (kind) => {
  const { lines, bands } = COURTS[kind]
  test('draws lines and a second tone from real numbers', () => {
    expect(lines).toMatch(/^M0 0h/)
    expect(bands).toMatch(/^M/)
    expect(lines + bands).not.toMatch(/NaN|undefined|Infinity/)
  })
  test('stays small: it is repeated on every card', () => {
    expect((lines + bands).length).toBeLessThan(900)
  })
})
