import { describe, expect, test } from 'vitest'
import { gameForVisitor, givenName, hasContact, noteForVisitor } from '../src/domain/visitor'

/* What a visitor may read of a game's host and note. */

// "Nguyen Thi Anh Thu" and "Tran Duc" with their accents, by code point (ADR 0013).
const THU = 'Nguy\u1ec5n Th\u1ecb Anh Th\u01b0'
const DUC = 'Tr\u1ea7n \u0110\u1ee9c'

test.each([
  ['Mai', 'Mai'],
  ['Tran Van Minh', 'Minh'],
  [THU, 'Th\u01b0'],
  [DUC, '\u0110\u1ee9c'],
  [DUC.normalize('NFD'), '\u0110\u1ee9c'.normalize('NFD')],
  ['  Nguyen\u00a0Van   Nam ', 'Nam'],
  ['', ''],
  ['   ', ''],
])('the given name of "%s" is "%s"', (name, given) => {
  expect(givenName(name)).toBe(given)
})

describe('a note', () => {
  test.each([
    // Phone numbers, however they are written.
    'Call 0912345678',
    '0912 345 678',
    'Ring 0912.345.678 before 18:00',
    '0912-345-678',
    '+84 912 345 678',
    '(+84) 912 345 678',
    '84912345678',
    '0 9 1 2 3 4 5 6 7 8',
    '0.9.1.2.3.4.5.6.7.8',
    '0912 - 345 - 678',
    '(0912) 345 678',
    '0912/345/678',
    '0912, 345, 678',
    '028 3812 3456',
    'O912 345 678',
    '09l2? no: o9 12 34 56 78',
    '\uff10\uff19\uff11\uff12\uff13\uff14\uff15\uff16\uff17\uff18',
    '091\u200b234\u200b5678',
    '0\ufe0f\u20e39\ufe0f\u20e31\ufe0f\u20e32\ufe0f\u20e33\ufe0f\u20e34\ufe0f\u20e35\ufe0f\u20e36\ufe0f\u20e37\ufe0f\u20e38\ufe0f\u20e3',
    // An account number.
    'Pay to 9704 3688 1234 5678',
    // Links and names of places to find somebody.
    'https://zalo.me/g/abcdef',
    'zalo.me/minh',
    'Zalo: minhfc',
    'ZALO minh',
    'za lo minh',
    'Z.a.l.o minh',
    'facebook.com/minh.nguyen',
    'fb.com/minh',
    'FB: minh.nguyen',
    'Face book Minh Nguyen',
    'm.me/minh',
    'www.minh.example',
    'My site: minh-fc.vn',
    't.me/minh',
    'Insta @minh_fc',
    '@minhfc',
    // Email.
    'minh@example.com',
    'minh @ example . com',
    'minh (at) example',
    'minh.fc gmail',
  ])('leaves out all of "%s"', (note) => {
    expect(noteForVisitor(note)).toBeNull()
  })

  test.each([
    'Friendly, 5 v 5 at 19:30',
    '18:00 - 20:00, 05/01',
    'From 18:00-20:00 on 05/01/2027',
    '50.000 - 100.000 each',
    '1.200.000 for the pitch, 14 people, 7 a side',
    'Level 2.5 to 3.5. Bring water, 2 shirts (red + white)',
    "Pitch 12, gate 3, 10 o'clock",
    'Teams of 2010 - 2012',
    'Come early.Come together',
    'S\u00e2n c\u1ecf, \u0111\u00e1 vui',
    '',
  ])('keeps "%s"', (note) => {
    expect(hasContact(note)).toBe(false)
    expect(noteForVisitor(note)).toBe(note)
  })

  test('a very long one is read at once', () => {
    const start = performance.now()
    for (const part of ['0 ', '0 - ', 'a@', 'z a l ', 'o1', 'a-a.']) hasContact(part.repeat(20_000))
    expect(performance.now() - start).toBeLessThan(2000)
  })
})

test('a game: only the two fields change, and the game itself does not', () => {
  const game = { id: 'g', organiserName: THU, note: 'Zalo 0912 345 678', capacity: 10 }
  expect(gameForVisitor(game)).toEqual({ ...game, organiserName: 'Th\u01b0', note: null })
  expect(game.organiserName).toBe(THU)
  expect(gameForVisitor({ organiserName: '', note: null })).toEqual({
    organiserName: '',
    note: null,
  })
})
