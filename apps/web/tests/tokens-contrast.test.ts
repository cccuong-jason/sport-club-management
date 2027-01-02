import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { playAt, PLAYS } from '@/components/art/rally'

/*
 * WCAG AA for the visual system, on the token values themselves, in both themes. Text pairs need
 * 4.5:1; marks (an empty seat, a field's border) 3:1.
 */

type Rgb = [number, number, number]

const css = readFileSync('src/styles/tokens.css', 'utf8')

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  const body = css.slice(start, css.indexOf('\n}', start))
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!]),
  )
}
const light = block('.light')
const themes = { light, dark: { ...light, ...block('.dark') } }

function rgb(value: string): Rgb {
  const m = /^([\d.]+) ([\d.]+)% ([\d.]+)%$/.exec(value)
  if (!m) throw new Error(`not a triplet: ${value}`)
  const [h, s, l] = [Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100]
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [f(0), f(8), f(4)]
}
const WHITE: Rgb = [1, 1, 1]
const over = (top: Rgb, under: Rgb, alpha: number): Rgb =>
  top.map((c, i) => c * alpha + under[i]! * (1 - alpha)) as Rgb
function luminance(c: Rgb) {
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: Rgb, b: Rgb) {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

describe.each(Object.entries(themes))('%s theme', (_name, tokens) => {
  const c = (name: string): Rgb => {
    const alias = /^var\(--([\w-]+)\)$/.exec(tokens[name]!)
    return alias ? c(alias[1]!) : rgb(tokens[name]!)
  }
  const surfaces = ['background', 'surface', 'surface-raised', 'surface-strong']

  test('the logo on every wall of the sign-in banner, in its light too', () => {
    for (let i = 0; i < PLAYS; i++) {
      const { sport, wall } = playAt(i)
      // As in styles/rally.css.
      const painted = over(c(wall.slice(2)), c('brand-ink'), 0.82)
      // Large and bold: AA asks for 3.
      expect(contrast(WHITE, over(WHITE, painted, 0.06)), sport).toBeGreaterThanOrEqual(3)
    }
  })

  test("the button of a phone's sign-in banner on every wall, and its sign on it", () => {
    for (let i = 0; i < PLAYS; i++) {
      const { sport, wall } = playAt(i, 'strip')
      const lit = over(WHITE, over(c(wall.slice(2)), c('brand-ink'), 0.82), 0.06)
      expect(contrast(c('brand-cream'), lit), sport).toBeGreaterThanOrEqual(3)
    }
    expect(contrast(c('brand-ink'), c('brand-cream'))).toBeGreaterThanOrEqual(4.5)
  })

  test.each(['foreground', 'muted-foreground'])('%s on every surface', (text) => {
    for (const s of surfaces) expect(contrast(c(text), c(s)), s).toBeGreaterThanOrEqual(4.5)
  })

  test.each(['success', 'warning', 'danger'])('%s as text and as a tag', (tone) => {
    // Never on `surface-strong` (DESIGN.md section 2): the owner's red does not reach AA there.
    for (const s of ['background', 'surface', 'surface-raised'])
      expect(contrast(c(tone), c(s)), s).toBeGreaterThanOrEqual(4.5)
    // Tags and the to-do bar are a 10% tint of the tone on a card.
    const tint = over(c(tone), c('surface'), 0.1)
    expect(contrast(c(tone), tint)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('foreground'), tint)).toBeGreaterThanOrEqual(4.5)
  })

  const sports = Object.keys(tokens)
    .filter((k) => k.startsWith('tint-'))
    .map((k) => k.slice('tint-'.length))
  test('eight sports and one for the rest', () => expect(sports).toHaveLength(9))
  test.each(sports)('a card in the colours of %s', (sport) => {
    const [tint, deep, tone] = ['tint', 'deep', 'tone'].map((k) => c(`${k}-${sport}`)) as [
      Rgb,
      Rgb,
      Rgb,
    ]
    for (const text of ['foreground', 'muted-foreground', 'danger'])
      expect(contrast(c(text), tint), text).toBeGreaterThanOrEqual(4.5)
    expect(contrast(tone, tint), 'time and icons').toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('tone-foreground'), tone), 'button').toBeGreaterThanOrEqual(4.5)
    // The words at the top of the court lie on at least 82% deep, even over a white line.
    expect(contrast(WHITE, over(deep, WHITE, 0.82)), 'top of the court').toBeGreaterThanOrEqual(4.5)
  })

  test.each(Object.keys(tokens).filter((k) => k.startsWith('play-')))(
    'white words on the court %s, over its grass or a line',
    (court) => {
      // As in styles/play.css: the court lies on at least 72% of its colour over the picture's mid green.
      expect(contrast(WHITE, c(court))).toBeGreaterThanOrEqual(4.5)
      if (court === 'play-football')
        expect(contrast(WHITE, over(c(court), c('court-football'), 0.72))).toBeGreaterThanOrEqual(
          4.5,
        )
    },
  )
  test('what is chosen, a focused field, a shirt that asks, a pale day of the month sheet', () => {
    expect(contrast(c('chosen-foreground'), c('chosen'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('support-foreground'), c('field-focus'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('seat-ask'), c('seat-open'))).toBeGreaterThanOrEqual(3)
    expect(contrast(c('sheet-muted'), c('sheet'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('sheet-foreground'), c('sheet'))).toBeGreaterThanOrEqual(4.5)
    for (const on of ['surface', 'surface-raised', 'background'])
      expect(contrast(c('lead'), c(on)), on).toBeGreaterThanOrEqual(4.5)
  })

  const grounds = Object.keys(tokens)
    .filter((k) => k.startsWith('ground-'))
    .map((k) => k.slice('ground-'.length))
  test('eight sports have a ground', () => expect(grounds).toHaveLength(8))
  test.each(grounds)('a profile page in the colours of %s', (sport) => {
    const ground = c(`ground-${sport}`)
    // As in components/profile/ground.ts: futsal's ground is light.
    const light = sport === 'futsal'
    expect(contrast(c(light ? 'brand-ink' : 'brand-cream'), ground)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c(light ? 'brand-ink' : 'brand-sun'), ground)).toBeGreaterThanOrEqual(4.5)
    for (const on of [c('background'), c('surface')])
      expect(contrast(c(`number-${sport}`), on), 'number').toBeGreaterThanOrEqual(4.5)
  })
  test('words on the page of a profile, its accent, and the picker', () => {
    const page = c('background')
    for (const text of ['foreground', 'muted-foreground', 'danger'])
      expect(contrast(c(text), page), text).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('brand-ink'), c('brand-sun'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('brand-sun'), c('field-football'))).toBeGreaterThanOrEqual(4.5)
  })

  test('one meaning per colour: buttons, panels, the dock and the navigation', () => {
    for (const [text, on] of [
      ['main-foreground', 'main'],
      ['support-foreground', 'support'],
      ['attention-foreground', 'attention'],
      ['attention-foreground', 'attention-well'],
      ['art-button-foreground', 'art-button'],
      ['past-foreground', 'past'],
      ['date-foreground', 'past-date'],
      ['date-foreground', 'date'],
      ['date-foreground', 'nav'],
      ['sheet-foreground', 'sheet'],
      ['past-number', 'past-sheet'],
      ['lead', 'surface'],
      ['lead', 'background'],
      ['foreground', 'field'],
      ['muted-foreground', 'field'],
      ['attention-support-foreground', 'attention-support'],
      ['urgent', 'attention'],
      ['attention-foreground', 'card-stage'],
      ['attention-foreground', 'card-light'],
      ['nav-foreground', 'nav'],
      ['thumb-foreground', 'thumb'],
      ['thumb-idle', 'thumb-track'],
      ['thumb-idle', 'surface'],
      ['current', 'stadium'],
      // The urgent fact and the big numbers stand on a panel or the dock only.
      ['urgent', 'surface'],
      ['urgent', 'dock'],
      ['stat', 'surface'],
      ['foreground', 'dock'],
      ['muted-foreground', 'dock'],
      // The parts for games: a dark tile, the green field of the next game and its calendar page.
      ['strong-foreground', 'strong'],
      ['on-art', 'next-field'],
      ['on-art', 'next-grass'],
      ['on-art', 'next-band'],
      ['sheet-foreground', 'next-page'],
      ['sheet-muted', 'next-page'],
      ['attention-foreground', 'attention'],
    ] as const)
      expect(contrast(c(text), c(on)), `${text} on ${on}`).toBeGreaterThanOrEqual(4.5)
  })

  test('buttons, the top bar and the kick-off block', () => {
    for (const [text, on] of [
      ['action-foreground', 'action'],
      ['danger-foreground', 'danger'],
      ['stadium-foreground', 'stadium'],
      ['stadium-muted', 'stadium'],
      ['stadium-foreground', 'stadium-raised'],
      ['stadium-muted', 'stadium-raised'],
      ['board-foreground', 'board'],
      ['board-muted', 'board'],
      ['crest-ink', 'crest-lo'],
      ['crest-ink', 'crest-away-lo'],
    ] as const)
      expect(contrast(c(text), c(on)), `${text} on ${on}`).toBeGreaterThanOrEqual(4.5)
  })

  test('the game card: words and shirts on the sport, the button in both states', () => {
    for (const [text, on] of [
      ['shirt-dark', 'you'],
      ...sports.flatMap((s) => [
        ['on-art', `deep-${s}`],
        [`deep-${s}`, 'art-button'],
        ['tone-foreground', `tone-${s}`],
        [`tone-${s}`, `tint-${s}`],
        ['muted-foreground', `tint-${s}`],
      ]),
    ] as [string, string][])
      expect(contrast(c(text), c(on)), `${text} on ${on}`).toBeGreaterThanOrEqual(4.5)
  })

  test('a hero: words on the wall, under its light, and on the floor of every court', () => {
    for (const s of sports) {
      const [scrim, deep] = [c(`scrim-${s}`), c(`deep-${s}`)]
      const wall = over(scrim, deep, 0.72)
      for (const [name, ground] of [
        ['wall', wall],
        ['light', over(c('on-art'), wall, 0.05)],
        ['floor', deep],
        ['lit floor', over(c('on-art'), deep, 0.05)],
      ] as const) {
        expect(contrast(c('on-art'), ground), `${s} ${name}`).toBeGreaterThanOrEqual(4.5)
        expect(contrast(c('you'), ground), `${s} ${name}, the answer`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test('the brand bands: ink on tomato, cream and ink on green, cream; the giant score 3:1', () => {
    for (const [text, on] of [
      ['brand-ink', 'brand-tomato'],
      ['brand-cream', 'brand-pitch'],
      ['brand-cream', 'brand-ink'],
      ['brand-ink', 'brand-sun'],
    ] as const)
      expect(contrast(c(text), c(on)), `${text} on ${on}`).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('brand-cream'), c('brand-tomato'))).toBeGreaterThanOrEqual(3)
  })

  test('the maps of wards: a count on its ward, words on the ground, a name on every shirt', () => {
    // A count is large and bold: AA asks for 3.
    for (const n of [3, 4])
      expect(contrast(c('wards-count'), c(`wards-${n}`))).toBeGreaterThanOrEqual(3)
    for (const n of [1, 2])
      expect(contrast(c('wards-count-pale'), c(`wards-${n}`))).toBeGreaterThanOrEqual(3)
    for (const on of ['wards-ground', 'wards-land'])
      expect(contrast(c('foreground'), c(on)), on).toBeGreaterThanOrEqual(4.5)
    for (const n of [1, 2, 3, 4])
      expect(contrast(c(`on-person-${n}`), c(`person-${n}`)), `${n}`).toBeGreaterThanOrEqual(4.5)
    expect(contrast(c('brand-sun'), c('board'))).toBeGreaterThanOrEqual(4.5)
  })

  test('the common flat style of the landing (ADR 0081)', () => {
    for (const [text, on] of [
      ['on-art', 'flat-ink'],
      ['on-art', 'flat-bar'],
      ['on-art', 'flat-bar-hover'],
      ['on-art', 'flat-pitch'],
      ['on-art', 'flat-pitch-deep'],
      ['on-art', 'flat-blue'],
      ['on-art', 'flat-night'],
      ['on-art', 'main'],
      ['on-art', 'flat-main-deep'],
      ['flat-ink', 'flat-paper'],
      ['flat-ink', 'flat-sun'],
      ['flat-ink', 'flat-sand'],
      ['flat-slate', 'flat-paper'],
    ] as const)
      expect(contrast(c(text), c(on)), `${text} on ${on}`).toBeGreaterThanOrEqual(4.5)
    // The name of a sport on its panel and the number of games are large and bold.
    expect(contrast(c('flat-ink'), c('flat-tomato'))).toBeGreaterThanOrEqual(3)
    expect(contrast(c('flat-sun'), c('flat-pitch'))).toBeGreaterThanOrEqual(3)
  })

  test('marks and focus rings', () => {
    expect(contrast(c('faint'), c('surface'))).toBeGreaterThanOrEqual(3)
    for (const on of ['surface', 'field'])
      expect(contrast(c('input'), c(on)), `a field's line on ${on}`).toBeGreaterThanOrEqual(3)
    expect(contrast(c('ring'), c('background'))).toBeGreaterThanOrEqual(3)
  })

  test('the empty states read on both of their tones (ADR 0083)', () => {
    const paper = ['flat-pitch', 'flat-turf', 'flat-blue', 'flat-blue-light', 'flat-violet']
    for (const on of [...paper, 'flat-violet-light', 'flat-sea', 'flat-sea-light'])
      expect(contrast(c('flat-paper'), c(on)), on).toBeGreaterThanOrEqual(4.5)
    for (const on of ['flat-teal', 'flat-teal-deep', 'flat-sun', 'flat-sun-deep', 'flat-paper'])
      expect(contrast(c('flat-ink'), c(on)), on).toBeGreaterThanOrEqual(4.5)
    // Large letters only.
    for (const on of ['flat-tomato', 'flat-tomato-deep'])
      expect(contrast(c('flat-paper'), c(on)), on).toBeGreaterThanOrEqual(3)
  })
})
