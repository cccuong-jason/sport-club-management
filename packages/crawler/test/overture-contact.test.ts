import { describe, expect, test } from 'vitest'
import { loadOvertureConfig } from '../src/overture/classify'
import { textGuard } from '../src/overture/contact'
import { vi } from './overture-helpers'

// Invented people and numbers only.
const guard = textGuard(loadOvertureConfig().text)

describe('contacts and people in the texts of a place', () => {
  test.each([
    ['1 Lotus Street 0900 000 001', 'phone'],
    ['1 Lotus Street, (+84) 900.000.001', 'phone'],
    ['1 Lotus Street 0900-000-001 / 2', 'phone'],
    ['Lotus Street 1900 0001', 'phone'],
    // Eight digits that are no valid number are still somebody's number, mistyped.
    ['Lotus Street 09000001', 'phone'],
    ['Lotus Street 0900 0000.01', 'phone'],
    ['Lotus Street 900 000 001', 'phone'],
    ['someone@example.test', 'email'],
    ['see https://lotus.example/map', 'link'],
    ['lotus-courts.com, Lane 2', 'link'],
    ['Zalo Lotus, Lane 2', 'contact'],
    ['Li{ea}n h{1ec7} Lotus, Lane 2', 'contact'],
    ['HLV Sen Lotus, Lane 2', 'person'],
    ['Coach Lotus, Lane 2', 'person'],
    ['Mr. Lotus, Lane 2', 'person'],
    ['Nh{1ead}n d{1ea1}y tennis, Lane 2', 'advert'],
  ])('%s: %s', (text, kind) => {
    expect(guard.contactIn(vi(text))).toBe(kind)
    expect(guard.contactIn(vi(text).normalize('NFD'))).toBe(kind)
  })

  test.each([
    '123/45/67 Lotus Street, P.12, Q.7, TP.HCM 700000',
    'L{f4} 12-14, {110}T 743, KP. 3',
    'Lotus @ East City',
    '23 24-25-26, Lotus',
    '513 514-515, Lotus',
    '21.055848, 105.528744, Lotus',
    'Km 1900 QL1A, X{e3} Lotus',
    // Words that only look like a contact without their accents.
    'Ch{f9}a Th{1ea7}y, G{f2} G{f4}i, Lotus',
    'S{1ed1} 28, {110}{1b0}{1edd}ng 11, 12 Lotus, 2025',
  ])('an ordinary address stays: %s', (text) => {
    expect(guard.contactIn(vi(text))).toBeNull()
  })

  test('only a title or an offer of lessons makes a text about a person', () => {
    expect(guard.aboutPerson('HLV Lotus 0900000001')).toBe(true)
    expect(guard.aboutPerson(vi('0900000001 d{1ea1}y tennis'))).toBe(true)
    expect(guard.aboutPerson('Lane 2, 0900000001')).toBe(false)
  })

  test('an address that says its own map is wrong', () => {
    expect(guard.saysPinIsWrong(vi('Lane 2 ( map tr{ea}n b{1ecb} sai )'))).toBe(true)
    expect(
      guard.saysPinIsWrong(vi('V{1ecb} tr{ed} tr{ea}n b{1ea3}n {111}{1ed3} kh{f4}ng {111}{fa}ng')),
    ).toBe(true)
    expect(guard.saysPinIsWrong('Lane 2, wrong location')).toBe(true)
    expect(guard.saysPinIsWrong(vi('S{e0}i G{f2}n, see map'))).toBe(false)
    expect(guard.saysPinIsWrong('Lane 2, Lotus')).toBe(false)
  })

  test('a web address with a phone number, an e-mail address or a person in it', () => {
    for (const url of [
      'https://lotus.example/0900000001',
      'https://lotus.example/?tel=%2B84900000001',
      'https://lotus.example/?to=someone%40example.test',
      'https://www.facebook.com/hlv.lotus',
      'https://www.facebook.com/lotus.0900000001',
    ]) {
      expect(guard.contactInUrl(url), url).toBe(true)
    }
    for (const url of [
      'https://lotus.example/san-7',
      'https://www.facebook.com/lotuscourts',
      // A page's own number is no phone number.
      'https://www.facebook.com/Lotus-Courts-100900000001234',
    ]) {
      expect(guard.contactInUrl(url), url).toBe(false)
    }
  })
})
