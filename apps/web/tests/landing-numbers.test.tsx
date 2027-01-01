import { afterEach, describe, expect, test, vi } from 'vitest'
import { COUNT, shownAt, startNumbers, STEP } from '@/components/landing/effects/numbers'
import { FINDER_SPORTS } from '@/lib/finder'
import { GAMES_FROM, landingNumbers } from '@/lib/landing-numbers'

/* The landing's three numbers (ADR 0085): what is said from which counts, and how they come in. */

const stats = (over = {}) => ({ gamesFinished: 128, venues: 2768, provinces: 34, ...over })
const said = (s: Parameters<typeof landingNumbers>[0]) =>
  landingNumbers(s).map((n) => [n.id, n.value])

describe('what is said', () => {
  test('finished games from 50 on, the provinces below', () => {
    expect(GAMES_FROM).toBe(50)
    expect(said(stats({ gamesFinished: 49 }))[0]).toEqual(['provinces', 34])
    expect(said(stats({ gamesFinished: 50 }))[0]).toEqual(['games', 50])
  })
  test('sports are counted from the list, venues as they are', () => {
    expect(said(stats()).slice(1)).toEqual([
      ['sports', FINDER_SPORTS.length],
      ['venues', 2768],
    ])
  })
  test('without the counts: what is known without them', () => {
    expect(said(null)).toEqual([
      ['provinces', 34],
      ['sports', FINDER_SPORTS.length],
    ])
  })
  test('never a zero', () => {
    expect(said({ gamesFinished: 0, venues: 0, provinces: 0 })).toEqual(said(null))
  })
})

describe('how they come in', () => {
  test('each from four fifths to itself, once, one after the other', () => {
    expect(shownAt(1000, 0, 0)).toBe(800)
    expect(shownAt(1000, 1, STEP)).toBe(800)
    for (const i of [0, 1, 2]) {
      let last = 0
      for (let t = 0; t < 2; t += 0.05) {
        const n = shownAt(2768, i, t)
        expect(n).toBeGreaterThanOrEqual(last)
        last = n
      }
      expect(shownAt(2768, i, COUNT + i * STEP + 0.001)).toBe(2768)
      expect(last).toBe(2768)
    }
  })
  test('a small number does not count', () => {
    expect(shownAt(8, 1, 0)).toBe(8)
  })

  afterEach(() => vi.unstubAllGlobals())
  const section = (top: number) => {
    const el = document.createElement('section')
    el.innerHTML = '<b data-value="2768">2.768</b>'
    el.getBoundingClientRect = () => ({ top, bottom: top + 500 }) as DOMRect
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
    return el
  }
  test('with less motion, or when it is in view already, nothing is hidden', () => {
    const calm = section(5000)
    startNumbers(calm, true)
    expect(calm.dataset.move).toBeUndefined()
    const seen = section(100)
    startNumbers(seen, false)
    expect(seen.dataset.move).toBeUndefined()
  })
  test('stopped on the way, it stands finished', () => {
    const el = section(5000)
    const run = startNumbers(el, false)
    expect(el.dataset.move).toBe('wait')
    run.stop()
    expect(el.dataset.move).toBeUndefined()
    expect(el.textContent).toBe('2.768')
  })
})
