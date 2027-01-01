import { act, fireEvent, render, screen } from '@testing-library/react'
import { along, clock, storyTime } from '@/components/landing/effects/journey'
import { after } from '@/components/landing/effects/showcase'
import { openAt, restOf } from '@/components/landing/effects/features'
import { lacksOne } from '@/components/landing/view'
import { Strengths } from '@/components/landing/Strengths'

vi.mock('@/components/landing/use-effects', async (original) => ({
  ...(await original<object>()),
  useEffects: () => ({ current: { current: null }, moving: false }),
}))

describe('the four doors', () => {
  test('each rests open, and the scroll hands over to the next one', () => {
    for (let door = 0; door < 4; door++) expect(openAt(restOf(door, 4), 4)).toBe(door)
    expect(openAt(-1, 4)).toBe(0)
    expect(openAt(2, 4)).toBe(3)
    // Never back while the page goes on.
    let last = 0
    for (let p = 0; p <= 1; p += 0.005) {
      const now = openAt(p, 4)
      expect(now).toBeGreaterThanOrEqual(last)
      last = now
    }
  })
  test('a rest is at least a third of the way of a door', () => {
    const steps = Array.from({ length: 1001 }, (_, i) => openAt(i / 1000, 4))
    for (const door of [0, 1, 2, 3])
      expect(steps.filter((at) => at === door).length).toBeGreaterThan(1000 / 3.55 / 3)
  })
})

describe('the game the team scene names', () => {
  const game = (id: string, left: number) => ({ id, left })
  test('the shown game when it lacks one player', () => {
    expect(lacksOne(game('shown', 1), [game('first', 1), game('shown', 1)])?.id).toBe('shown')
  })
  test('another one when the shown game has two places, and none when all have more', () => {
    expect(lacksOne(game('shown', 2), [game('shown', 2), game('other', 1)])?.id).toBe('other')
    expect(lacksOne(game('shown', 2), [game('shown', 2), game('other', 3)])).toBeNull()
  })
  test('none without games', () => expect(lacksOne(null, [])).toBeNull())
})

describe('the wall of screens', () => {
  test('a column runs up or down, faster with the scroll, and stays within one round', () => {
    expect(after(0, 24, 0, 1, 1000)).toBe(24)
    expect(after(0, 24, 100, 1, 1000)).toBe(124)
    expect(after(0, -30, 100, 1, 1000)).toBe(870)
    expect(after(990, 24, 0, 1, 1000)).toBe(14)
  })
  test('without a size yet it stands at the start', () => expect(after(5, 24, 0, 1, 0)).toBe(0))
})

describe('the clock of the story', () => {
  test('a game after six is the same evening, an earlier one the next day', () => {
    expect(clock(storyTime('19:30'))).toBe('19:30')
    expect(storyTime('19:30')).toBe(19 * 60 + 30)
    expect(storyTime('06:00')).toBe(30 * 60)
    expect(clock(storyTime('06:00'))).toBe('06:00')
    expect(clock(storyTime(null))).toBe('19:00')
  })
  test('it only goes forward between the points of the page', () => {
    const points = [
      [0, 0],
      [100, 10],
      [200, 40],
    ] as const
    expect(along(points, -50)).toBe(0)
    expect(along(points, 50)).toBe(5)
    expect(along(points, 150)).toBe(25)
    expect(along(points, 900)).toBe(40)
  })
})

describe('strengths', () => {
  const skills = ['pace', 'passing', 'finishing', 'dribbling', 'defending', 'stamina'].map(
    (id) => ({
      id,
      label: id,
    }),
  )
  const onCard = () => screen.getAllByRole('listitem').map((li) => li.textContent)
  const press = (name: string) =>
    act(() => void fireEvent.click(screen.getByRole('button', { name })))

  test('three stand on the card; a fourth takes the place of the oldest, a second press takes one off', () => {
    render(<Strengths label="Strengths" you="You" skills={skills} />)
    expect(onCard()).toEqual(['passing', 'stamina', 'pace'])
    press('finishing')
    expect(onCard()).toEqual(['finishing', 'stamina', 'pace'])
    press('dribbling')
    expect(onCard()).toEqual(['finishing', 'dribbling', 'pace'])
    press('pace')
    expect(onCard()).toEqual(['finishing', 'dribbling', ''])
    expect(screen.getByRole('button', { name: 'pace' })).toHaveAttribute('aria-pressed', 'false')
    press('defending')
    expect(onCard()).toEqual(['finishing', 'dribbling', 'defending'])
  })
})
