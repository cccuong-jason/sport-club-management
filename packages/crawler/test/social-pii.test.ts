import { describe, expect, test } from 'vitest'
import fc from 'fast-check'
import {
  contactPhones,
  filterPhones,
  isFacebookProfileHref,
  isTiktokProfileHref,
  scrubText,
} from '../src'

/* Vietnamese words built from code points (no Vietnamese letters in source files). */
const cp = (...codes: number[]) => String.fromCodePoint(...codes)
const SAN = `S${cp(0xe2)}n` // the word for "pitch"
const BONG = `b${cp(0xf3)}ng`
const LIEN_HE = `Li${cp(0xea)}n h${cp(0x1ec7)}`
const TIM_DOI = `t${cp(0xec)}m ${cp(0x111)}${cp(0x1ed1)}i` // "looking for an opponent"

describe('profile links', () => {
  test.each([
    ['https://www.facebook.com/profile.php?id=100001234567', true],
    ['/profile.php?id=1', true],
    ['https://www.facebook.com/people/Some-One/100009', true],
    ['https://www.facebook.com/groups/123/user/456', true],
    ['https://www.facebook.com/tran.thi.cuc.9', true],
    ['https://m.facebook.com/some.user?ref=x', true],
    ['https://www.facebook.com/hashtag/sanbong', false],
    ['https://www.facebook.com/groups/123/posts/456', false],
    ['https://www.facebook.com/thanhdat.pitch/posts/pfbid0abc', false],
    ['https://www.facebook.com/events/1', false],
    ['https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com', false],
    ['https://lm.facebook.com/l.php?u=x', false],
    ['https://www.facebook.com/', false],
    ['https://example.com/someone', false],
    ['http://[bad', false],
  ])('facebook %s -> %s', (href, expected) => {
    expect(isFacebookProfileHref(href)).toBe(expected)
  })

  test('tiktok account links other than the venue', () => {
    expect(isTiktokProfileHref('https://www.tiktok.com/@le.van.dung')).toBe(true)
    expect(isTiktokProfileHref('https://www.tiktok.com/@SanBongPhuMy', 'sanbongphumy')).toBe(false)
    expect(isTiktokProfileHref('https://www.tiktok.com/@other', 'sanbongphumy')).toBe(true)
    expect(isTiktokProfileHref('https://www.tiktok.com/tag/football')).toBe(false)
    expect(isTiktokProfileHref('https://example.com/@x')).toBe(false)
    expect(isTiktokProfileHref('http://[bad')).toBe(false)
  })
})

describe('scrubText', () => {
  test('removes social profile URLs, e-mails and handles; keeps venue text and zalo links', () => {
    const text = [
      'Booking at fb.com/some.person or https://www.facebook.com/profile.php?id=1',
      'mail me: person.name@example.com, IG @phumy.fc, tiktok.com/@le.van.dung',
      '',
      '   zalo.me/0905333444   ',
    ].join('\n')
    expect(scrubText(text)).toBe(
      'Booking at or\nmail me: , IG , \nzalo.me/0905333444'.replace(', \n', ',\n'),
    )
  })

  test('caps the length', () => {
    expect(scrubText('a'.repeat(20), 5)).toBe('aaaaa')
  })

  test('property: no generated profile URL, e-mail or handle survives', () => {
    const user = fc.stringMatching(/^[a-z][a-z0-9.]{2,15}$/)
    fc.assert(
      fc.property(user, user, fc.string({ maxLength: 40 }), (a, b, noise) => {
        const text = `${noise} https://www.facebook.com/${a} ${noise}\n@${b} ${a}@mail.example.com ${noise}`
        const out = scrubText(text)
        return (
          !out.includes(`facebook.com/${a}`) &&
          !out.includes(`@${b}`) &&
          !out.includes('@mail.example.com')
        )
      }),
    )
  })
})

describe('contactPhones', () => {
  const venue = { venueOwned: false, venueName: `${SAN} ${BONG} Alpha` }

  test('group post naming a venue: only lines with a contact cue', () => {
    const text = `${SAN} ${BONG} Alpha 0901 000 111\n${LIEN_HE}: 0903 111 222`
    expect([...contactPhones(text, venue)]).toEqual(['+84903111222'])
  })

  test('a bare number right after a contact line', () => {
    const text = `${SAN} ${BONG} Alpha\nHotline:\n0904 222 333`
    expect([...contactPhones(text, venue)]).toEqual(['+84904222333'])
  })

  test('a group post without a venue name keeps nothing', () => {
    expect(contactPhones('Hotline 0904 222 333', { venueOwned: false, venueName: null }).size).toBe(
      0,
    )
  })

  test('people looking for a team or an opponent keep nothing, even on a venue page', () => {
    const text = `Team ${TIM_DOI} ${SAN} 7\nHotline 0988 777 666`
    expect(contactPhones(text, venue).size).toBe(0)
    expect(contactPhones(text, { venueOwned: true, venueName: 'Alpha' }).size).toBe(0)
  })

  test('venue-owned text: contact cue, venue cue or a bare number', () => {
    const text = [
      'Hotline 0901 000 111',
      `${SAN} ${BONG} 7: 0902 000 222`,
      '0903 000 333',
      'Manager Binh 0904 000 444 is great',
    ].join('\n')
    expect([...contactPhones(text, { venueOwned: true, venueName: null })]).toEqual([
      '+84901000111',
      '+84902000222',
      '+84903000333',
    ])
  })

  test('filterPhones keeps raw strings (numbers or zalo links) whose number is allowed', () => {
    const allowed = new Set(['+84903111222'])
    expect(
      filterPhones(['0903 111 222', 'zalo.me/0903111222', '0988 777 666', 'abc'], allowed),
    ).toEqual(['0903 111 222', 'zalo.me/0903111222'])
  })

  test('property: a post with a personal cue never yields a phone', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z ]{0,20}$/), { maxLength: 5 }),
        fc.boolean(),
        (lines, owned) => {
          const text = [...lines, `${TIM_DOI} hotline 0903 111 222`].join('\n')
          return contactPhones(text, { venueOwned: owned, venueName: 'Alpha' }).size === 0
        },
      ),
    )
  })
})
