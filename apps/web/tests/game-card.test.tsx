import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import { durationText, levelText, type MatchT } from '@/components/match/card-text'
import { GameAction } from '@/components/match/GameAction'
import { GameCard } from '@/components/match/GameCard'
import { Shirts, shirtsOf, sideLayout } from '@/components/match/Shirts'

const count = (shirts: string[], kind: string) => shirts.filter((s) => s === kind).length
const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${Object.values(values).join('-')}` : key) as unknown as MatchT

describe('a shirt per place', () => {
  test('exactly the real numbers: taken, the viewer, open', () => {
    const open = shirtsOf({ taken: 3, capacity: 10, mine: 'next' })
    expect([count(open, 'taken'), count(open, 'next'), count(open, 'open')]).toEqual([3, 1, 6])
    // The viewer's own place is one of the taken ones, never one more.
    const joined = shirtsOf({ taken: 3, capacity: 4, mine: 'in' })
    expect([count(joined, 'taken'), count(joined, 'in'), count(joined, 'open')]).toEqual([2, 1, 1])
    expect(shirtsOf({ taken: 4, capacity: 4, mine: null })).toEqual(Array(4).fill('taken'))
    // Unknown capacity: nobody is said to be missing.
    expect(count(shirtsOf({ taken: 6, capacity: null, mine: null }), 'open')).toBe(0)
  })

  test('every game core allows fits its half of the card', () => {
    for (let capacity = 2; capacity <= 40; capacity++) {
      const side = Math.ceil(capacity / 2)
      const { cols, size } = sideLayout(side)
      expect(cols * (size + 3), `${capacity} wide`).toBeLessThanOrEqual(125)
      expect(Math.ceil(side / cols) * size, `${capacity} high`).toBeLessThanOrEqual(100)
      expect(size, `${capacity} size`).toBeGreaterThanOrEqual(20)
    }
  })

  test('the row is one picture with the numbers in words', () => {
    render(<Shirts places={{ taken: 3, capacity: 5, mine: 'next' }} label="3 of 5" you="You" />)
    const row = screen.getByRole('img', { name: '3 of 5' })
    expect(row.querySelectorAll('[data-shirt]')).toHaveLength(5)
    expect(row.querySelectorAll('[data-shirt=next]')).toHaveLength(1)
  })
})

describe('the game card', () => {
  const card = (over = {}) => (
    <GameCard
      aria-label="A game"
      sport="futsal"
      sportName="Futsal"
      title="Friendly"
      time="19:30"
      places={{ taken: 0, capacity: 10, mine: null }}
      placesLabel="0 of 10"
      you="You"
      host={{ name: 'Minh', initial: 'M' }}
      venue={{ name: 'To be agreed' }}
      facts={[
        { label: 'Level', value: 'Everyone' },
        { label: 'Length', value: null },
      ]}
      {...over}
    >
      <p className="game-action">
        <GameAction count={{ taken: 0, capacity: 10, unit: 'players' }}>Join</GameAction>
      </p>
    </GameCard>
  )

  test('leaves out what is missing, and has no control of its own', () => {
    const { container } = render(card())
    expect(screen.getByRole('article', { name: 'A game' })).toHaveTextContent('0/10 players')
    expect(container.querySelector('[data-trust], .game-card-side')).toBeNull()
    expect(screen.queryByText('Length')).toBeNull()
    expect(container.querySelectorAll('a, button, [tabindex]')).toHaveLength(0)
  })

  test('the bar has a segment per place, the viewer in their own colour', () => {
    const { container } = render(
      <GameAction count={{ taken: 3, capacity: 4, mine: true, unit: 'players' }}>In</GameAction>,
    )
    const places = [...container.querySelectorAll('i')].map((i) => i.getAttribute('data-place'))
    expect(places).toEqual(['taken', 'taken', 'in', null])
  })

  test('the drawing has no client, server or translation code', () => {
    for (const file of ['GameCard', 'GameAction', 'Shirts']) {
      const code = readFileSync(`src/components/match/${file}.tsx`, 'utf8')
      expect(code).not.toMatch(/^['"]use client/)
      expect(code).not.toMatch(/from '(next-intl|@\/i18n|@scm\/core)|use(State|Effect|Context)\(/)
    }
  })
})

test('levels and length in words', () => {
  const level = (levelMin: number, levelMax: number, levelGap: number | null) =>
    levelText({ levelMin, levelMax, levelGap }, t)
  expect(level(2, 3, 0)).toBe('card.level.fits')
  expect(level(1, 5, null)).toBe('card.level.any')
  expect(level(3, 4, 1)).toBe('card.level.bitAbove')
  expect(level(1, 2, -2)).toBe('card.level.below')
  expect(level(2, 4, null)).toBe('card.level.range 2-4')
  expect(level(3, 3, null)).toBe('3')
  const at = new Date('2026-12-24T12:00:00Z')
  expect(durationText(at, new Date('2026-12-24T13:30:00Z'), t)).toBe('duration.minutes 90')
  expect(durationText(at, null, t)).toBeNull()
})
