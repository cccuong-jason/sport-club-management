import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

/*
 * WCAG AA for visual system v5, on the token values themselves, in both themes. Text pairs need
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

/** `h s% l% / alpha`, laid over an opaque colour. */
function laidOver(value: string, under: Rgb): Rgb {
  const [triplet, alpha] = value.split(' / ')
  return over(rgb(triplet!), under, Number(alpha))
}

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
  const c = (name: string) => rgb(tokens[name]!)
  const surfaces = ['background', 'surface', 'surface-raised', 'surface-strong']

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

  const courts = Object.keys(tokens).filter(
    (k) => k.startsWith('court-') && !['court-band', 'court-line', 'court-other'].includes(k),
  )
  test('eight playing surfaces', () => expect(courts).toHaveLength(8))
  test.each(courts)('text and marks on %s, its bands and its lines', (court) => {
    const base = c(court)
    const band = laidOver(tokens['court-band']!, base)
    const line = laidOver(tokens['court-line']!, band)
    for (const on of [base, band, line])
      for (const text of ['foreground', 'muted-foreground'])
        expect(contrast(c(text), on), text).toBeGreaterThanOrEqual(4.5)
    // A line is 1.5px wide: status text and marks are held to the areas.
    for (const on of [base, band]) {
      // Tags are opaque plates over `surface` (above); bare status text sits on the court.
      for (const tone of ['success', 'warning', 'danger'])
        expect(contrast(c(tone), on), tone).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c('faint'), on), 'faint').toBeGreaterThanOrEqual(3)
    }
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

  test('marks and focus rings', () => {
    expect(contrast(c('faint'), c('surface'))).toBeGreaterThanOrEqual(3)
    expect(contrast(c('input'), c('surface'))).toBeGreaterThanOrEqual(3)
    expect(contrast(c('ring'), c('background'))).toBeGreaterThanOrEqual(3)
  })
})
