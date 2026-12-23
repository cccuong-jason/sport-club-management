import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { CourtLineUp } from '@/components/sport-art/CourtLineUp'
import { lineUpSpots, shirtsOf } from '@/lib/line-up'

describe('lineUpSpots', () => {
  test('every capacity from 1 to 40 gets one spot each, on the court, none shared', () => {
    for (let n = 1; n <= 40; n++) {
      const spots = lineUpSpots(n)
      expect(spots).toHaveLength(n)
      expect(new Set(spots.map((s) => `${s.x},${s.y}`)).size, `${n} places`).toBe(n)
      for (const { x, y } of spots) {
        expect(x).toBeGreaterThan(3)
        expect(x).toBeLessThan(97)
        expect(y).toBeGreaterThan(15)
        expect(y).toBeLessThan(95)
      }
    }
  })
})

describe('shirtsOf', () => {
  const kinds = (g: Parameters<typeof shirtsOf>[0]) => shirtsOf(g).map((s) => s.kind)

  test('a filled shirt per taken place, a free one per place left, the first free one next', () => {
    const s = shirtsOf({ capacity: 4, taken: 3, onCourt: false })
    expect(s.map((x) => x.kind)).toEqual(['taken', 'taken', 'taken', 'free'])
    expect(s.map((x) => x.next)).toEqual([false, false, false, true])
  })
  test('the viewer wears the last taken place', () => {
    expect(kinds({ capacity: 4, taken: 2, onCourt: true })).toEqual([
      'taken',
      'you',
      'free',
      'free',
    ])
  })
  test('no initials unless the caller has them', () => {
    expect(shirtsOf({ capacity: 4, taken: 3, onCourt: false }).every((s) => !s.initial)).toBe(true)
    expect(
      shirtsOf({ capacity: 4, taken: 3, onCourt: true, initials: ['A', 'B'] }).map(
        (s) => s.initial,
      ),
    ).toEqual(['A', 'B', null, null])
  })
  test('more taken than places (a lowered limit) never draws too many', () => {
    expect(kinds({ capacity: 2, taken: 5, onCourt: false })).toEqual(['taken', 'taken'])
  })
})

describe('CourtLineUp', () => {
  const line = (props: Partial<Parameters<typeof CourtLineUp>[0]> = {}) =>
    render(
      <CourtLineUp
        sport="tennis"
        capacity={4}
        taken={3}
        youLabel="You"
        label="3 of 4"
        {...props}
      />,
    )
  test('is one picture with the count as its name', () => {
    line()
    expect(screen.getByRole('img', { name: '3 of 4' }).dataset.lineUp).toBe('3/4')
  })
  test('the next free shirt has a plus until the viewer is in', () => {
    expect(line().container.querySelector('.court-shirt-next')?.textContent).toBe('+')
    const { container } = line({ taken: 4, you: 'in' })
    expect(container.querySelector('.court-shirt-next')).toBeNull()
    expect(container.querySelector('.court-shirt-you')?.textContent).toBe('You')
  })
  test('someone waiting stands beside the taken places, not in one', () => {
    const { container } = line({ taken: 4, you: 'waiting' })
    expect(container.querySelectorAll('.court-shirt')).toHaveLength(5)
  })
})
