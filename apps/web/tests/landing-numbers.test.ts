import { describe, expect, test } from 'vitest'
import { FINDER_SPORTS } from '@/lib/finder'
import { GAMES_FROM, landingNumbers } from '@/lib/landing-numbers'

/* The landing's three numbers (ADR 0085): what is said from which counts. */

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
