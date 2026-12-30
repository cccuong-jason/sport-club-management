import { describe, expect, test } from 'vitest'
import {
  cardBack,
  cardFront,
  clampPlace,
  coloursOf,
  contrast,
  FACE,
  firstPlace,
  fitName,
  FRAME,
  HEADROOM,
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
  type CardInput,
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

  test('a head at the very top comes down when its background is gone, and only then', () => {
    const p = { width: 820, height: 1024 }
    const face = { x: 410, y: 200, height: 260 }
    const y = (at: Place) => face.y * at.scale + at.y
    expect(y(firstPlace(p, face))).toBeLessThan(FACE.y - 40)
    const at = firstPlace(p, face, HEADROOM)
    expect(y(at)).toBeCloseTo(FACE.y, 0)
    // The sides and the lower edge stay filled.
    for (const place of [at, clampPlace(p, { scale: 0, x: 999, y: 999 }, HEADROOM)]) {
      expect(place.x).toBeLessThanOrEqual(FRAME.x)
      expect(place.y).toBeLessThanOrEqual(FRAME.y + HEADROOM)
      expect(place.x + p.width * place.scale).toBeGreaterThanOrEqual(FRAME.x + FRAME.width - 1e-6)
      expect(place.y + p.height * place.scale).toBeGreaterThanOrEqual(FRAME.y + FRAME.height - 1e-6)
    }
    filled(p, clampPlace(p, at))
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

describe('the room between the lines of a card', () => {
  const LONG = 'Nguy\u1ec5n Ho\u00e0ng Ph\u01b0\u01a1ng Uy\u00ean'
  const input = (name: string, scores: (number | null)[]): CardInput => ({
    id: 'c',
    design: 'home_ground',
    sport: 'football',
    colour: null,
    name,
    position: 'Midfielder',
    score: scores.some((s) => s !== null) ? 80 : null,
    skills: scores.map((score, i) => ({ label: `Skill ${i}`, score })),
    photo: null,
    figure: '',
    hint: 'Fellow players choose the scores after a game.',
    facts: [
      { value: '24', label: 'Football matches' },
      { value: '96%', label: 'Showed up' },
      { value: '12/2026', label: 'Joined' },
    ],
    others: [{ sport: 'tennis', count: '3' }],
    lines: ['Midfielder', 'Hanoi'],
    note: null,
    art: { mark: (sport) => `<i>${sport}</i>`, city: '', logo: '<b/>' },
  })
  type Line = { y: number; x: number; size: number; text: string }
  const linesOf = (svg: string): Line[] =>
    [...svg.matchAll(/<text ([^>]*)>([^<]*)</g)].map(([, attrs, text]) => {
      const at = (key: string) => Number(new RegExp(` ${key}="([^"]+)"`).exec(` ${attrs}`)![1])
      return { y: at('y'), x: at('x'), size: at('font-size'), text: text! }
    })
  /** Capitals and figures are about 0.72 of the size tall. */
  const top = (l: Line) => l.y - l.size * 0.72
  const six = [88, 84, 81, 79, 76, 72]

  test.each(['An', 'Minh Khoa', LONG])(
    'half a name is free under %s; the rows are apart',
    (name) => {
      const all = linesOf(cardFront(input(name, six)))
      const names = all.filter((l) => l.y > 300 && l.y < 346)
      const last = names.at(-1)!
      const numbers = all.filter((l) => six.includes(Number(l.text)))
      const labels = all.filter((l) => l.text.startsWith('Skill'))
      expect(numbers).toHaveLength(6)
      expect(top(numbers[0]!) - last.y).toBeGreaterThanOrEqual((last.size * 0.72) / 2)
      const inside = top(labels[0]!) - numbers[0]!.y
      const between = top(numbers[3]!) - labels[0]!.y
      expect(inside).toBeLessThan(8)
      expect(between).toBeGreaterThan(inside * 2)
    },
  )

  test.each([1, 2, 3, 4, 5])('%i known skills stand evenly, and no other is named', (count) => {
    const all = linesOf(
      cardFront(
        input(
          'An',
          six.map((s, i) => (i < count ? s : null)),
        ),
      ),
    )
    const labels = all.filter((l) => l.text.startsWith('Skill'))
    expect(labels).toHaveLength(count)
    const row = labels.filter((l) => l.y === labels[0]!.y).map((l) => l.x)
    const steps = row.slice(1).map((x, i) => Math.round(x - row[i]!))
    expect(new Set(steps).size).toBeLessThanOrEqual(1)
  })

  test('without a number there is one calm sentence instead', () => {
    const svg = cardFront(
      input(
        'An',
        six.map(() => null),
      ),
    )
    expect(svg).not.toContain('Skill')
    expect(svg).toContain('Fellow players')
  })

  test('the back has the facts, the other sports and no box under the logo', () => {
    const svg = cardBack(input('An', six))
    for (const word of ['24', '96%', '12/2026', 'Hanoi', '<i>tennis</i>'])
      expect(svg).toContain(word)
    expect(svg).not.toContain('#fbf6e6"/><svg')
    // The orange shirt of the logo takes the colour of the words on an orange card.
    const sun = cardBack({ ...input('An', six), design: 'afternoon_sun' })
    expect(sun).toContain('--shirt:')
    const night = cardBack({ ...input('An', six), design: 'floodlights' })
    expect(night).not.toContain('--shirt:')
  })
})
