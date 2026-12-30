import { describe, expect, test } from 'vitest'
import {
  clampPlace,
  coloursOf,
  contrast,
  FACE,
  firstPlace,
  fitName,
  FRAME,
  LARGE,
  makeColours,
  MAX_ZOOM,
  placeOf,
  positionOf,
  READY_COLOURS,
  widthOf,
  WORDS,
  zoomPlace,
  type CardColours,
  type Design,
  type Place,
  type Size,
} from '../src/index'

function weakest(c: CardColours) {
  return {
    words: Math.min(
      contrast(c.base, c.ink),
      contrast(c.tint, c.ink),
      contrast(c.field, c.fieldInk),
    ),
    accents: Math.min(contrast(c.base, c.accent), contrast(c.field, c.best)),
  }
}

describe('colours', () => {
  test('every hue at every depth can be read: words 4.5:1, accents 3:1', () => {
    let count = 0
    const worst = { words: 99, accents: 99, parts: 99 }
    for (let hue = 0; hue < 360; hue++)
      for (let depth = 26; depth <= 88; depth++) {
        const c = makeColours(hue, depth)
        const w = weakest(c)
        worst.words = Math.min(worst.words, w.words)
        worst.accents = Math.min(worst.accents, w.accents)
        worst.parts = Math.min(worst.parts, contrast(c.base, c.field))
        count++
      }
    expect(count).toBe(360 * 63)
    expect(worst.words).toBeGreaterThanOrEqual(WORDS)
    expect(worst.accents).toBeGreaterThanOrEqual(LARGE)
    // The two parts of the card are never one.
    expect(worst.parts).toBeGreaterThanOrEqual(1.25)
  })

  const designs: Design[] = [
    'home_ground',
    'floodlights',
    'afternoon_sun',
    'rainy_season',
    'around_town',
    'hundred',
  ]
  const sports = [
    'football',
    'futsal',
    'basketball',
    'volleyball',
    'badminton',
    'tennis',
    'pickleball',
    'table_tennis',
  ]
  test.each(designs)('%s in its own colours can be read, in every sport', (design) => {
    for (const sport of sports) {
      const w = weakest(coloursOf(design, sport, null))
      expect(w.words, sport).toBeGreaterThanOrEqual(WORDS)
      expect(w.accents, sport).toBeGreaterThanOrEqual(LARGE)
    }
  })

  test('a picked colour is the same on every design; the ready ones can be picked', () => {
    for (const c of READY_COLOURS) {
      expect(c.depth).toBeGreaterThanOrEqual(26)
      expect(c.depth).toBeLessThanOrEqual(88)
      for (const d of designs)
        expect(coloursOf(d, 'tennis', c)).toEqual(makeColours(c.hue, c.depth))
    }
  })
})

describe('the frame', () => {
  const sizes: Size[] = [
    { width: 480, height: 640 },
    { width: 760, height: 480 },
    { width: 4000, height: 300 },
    { width: 200, height: 3000 },
    { width: 222, height: 300 },
  ]
  const filled = (p: Size, at: Place) => {
    expect(at.x).toBeLessThanOrEqual(FRAME.x + 1e-6)
    expect(at.y).toBeLessThanOrEqual(FRAME.y + 1e-6)
    expect(at.x + p.width * at.scale).toBeGreaterThanOrEqual(FRAME.x + FRAME.width - 1e-6)
    expect(at.y + p.height * at.scale).toBeGreaterThanOrEqual(FRAME.y + FRAME.height - 1e-6)
  }

  test('is always filled: any size, wherever it is dragged, however it is zoomed', () => {
    for (const p of sizes) {
      filled(p, firstPlace(p, null))
      for (const face of [0.1, 0.5, 0.95])
        filled(p, firstPlace(p, { x: p.width * face, y: p.height * face, height: p.height * 0.2 }))
      for (const [x, y, scale] of [
        [-9999, 9999, 0],
        [9999, -9999, 99],
      ] as const)
        filled(p, clampPlace(p, { x, y, scale }))
      filled(p, zoomPlace(p, firstPlace(p, null), 1000))
    }
  })

  test('a face from afar, in a wide picture and close up comes to the same place', () => {
    for (const [p, face] of [
      [sizes[0]!, { x: 171, y: 366, height: 52 }],
      [sizes[1]!, { x: 500, y: 200, height: 85 }],
      [
        { width: 960, height: 1280 },
        { x: 480, y: 620, height: 260 },
      ],
    ] as const) {
      const at = firstPlace(p, face)
      expect(face.x * at.scale + at.x).toBeCloseTo(FACE.x, 0)
      expect(face.y * at.scale + at.y).toBeCloseTo(FACE.y, 0)
    }
  })

  test('a position without units gives the place back', () => {
    for (const p of sizes) {
      const at = clampPlace(p, { scale: 2.2, x: 20, y: -90 })
      const back = placeOf(p, positionOf(p, at))
      expect(back.scale).toBeCloseTo(at.scale, 4)
      expect(back.x).toBeCloseTo(at.x, 3)
      expect(back.y).toBeCloseTo(at.y, 3)
      expect(positionOf(p, at).zoom).toBeLessThanOrEqual(MAX_ZOOM)
    }
  })
})

describe('names', () => {
  const ROOM = 264
  test.each([
    'An',
    'Minh Khoa',
    'Nguy\u1ec5n Ho\u00e0ng Ph\u01b0\u01a1ng Uy\u00ean',
    'Wolfeschlegelsteinhausenbergerdorff',
    'Maximilian Alexander Wolfeschlegelstein-Hausenbergerdorff the Third',
    'Anne-Marie',
  ])('%s fits', (name) => {
    const { lines, size } = fitName(name, ROOM)
    expect(size).toBeGreaterThanOrEqual(15)
    expect(lines.length).toBeLessThanOrEqual(2)
    for (const l of lines) expect(widthOf(l) * size).toBeLessThanOrEqual(ROOM)
  })
  test('a short name is one large line, a long one two without losing a word', () => {
    expect(fitName('Minh Khoa', ROOM)).toEqual({ lines: ['Minh Khoa'], size: 31 })
    const long = 'Nguy\u1ec5n Ho\u00e0ng Ph\u01b0\u01a1ng Uy\u00ean'
    expect(fitName(long, ROOM).lines.join(' ')).toBe(long)
  })
})
