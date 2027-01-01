import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { DayStrip } from '@/components/game/DayStrip'
import { GameCell } from '@/components/game/GameCell'
import { GameRow } from '@/components/game/GameRow'
import { NumberTiles } from '@/components/game/NumberTiles'
import { OpenGame } from '@/components/game/OpenGame'
import { SportPhoto } from '@/components/game/PhotoHead'
import { PlayerShirts } from '@/components/game/PlayerShirts'
import { ART_KEYS } from '@/lib/sport-art'
import { partOfWeek } from '@/lib/week'

afterEach(cleanup)

const row = { sport: 'football', sportName: 'Football', time: '19:30', date: 'Friday 01/01' }

test('a row is one target with its hour, date, sport and title in its name', () => {
  const pick = vi.fn()
  render(
    <ul>
      <GameRow
        {...row}
        title="Five a side"
        place="Phu Tho 7"
        distance="4.1 km"
        left="2 places left"
        press={(words) => (
          <button type="button" className="game-press" onClick={pick}>
            {words}
          </button>
        )}
      />
    </ul>,
  )
  const press = screen.getByRole('button', {
    name: /^19:30 Friday 01\/01 ?, Football, Five a side$/,
  })
  fireEvent.click(press)
  expect(pick).toHaveBeenCalledOnce()
  expect(screen.getByText('2 places left')).toBeTruthy()
  expect(screen.getByText('4.1 km')).toBeTruthy()
})

test('a waiting row says so in words, and its button stands where the count would', () => {
  render(
    <ul>
      <GameRow
        {...row}
        waiting="Waiting for you"
        left="2 places left"
        distance="4.1 km"
        action={<button type="button">Confirm</button>}
      />
    </ul>,
  )
  const item = screen.getByRole('listitem')
  expect(item.dataset.tone).toBe('attention')
  expect(item.textContent).toContain('Waiting for you')
  expect(within(item).getByRole('button', { name: 'Confirm' })).toBeTruthy()
  // Each fact once: the button takes the room of the count and the distance.
  expect(screen.queryByText('2 places left')).toBeNull()
  expect(screen.queryByText('4.1 km')).toBeNull()
})

test('without an hour the date is the large word, said once', () => {
  render(
    <ul>
      <GameRow {...row} time="" />
    </ul>,
  )
  expect(screen.getAllByText('Friday 01/01')).toHaveLength(1)
})

test('a cell says everything in words; several games give their count, not a pitch', () => {
  const { container } = render(
    <GameCell
      tone="waiting"
      say="Friday: 2 games, waiting for you"
      game={{ sport: 'tennis', time: '07:00', place: 'Ky Dong', count: '2 games' }}
      press={(p) => <a href="/games/1" {...p} />}
    />,
  )
  expect(screen.getByRole('link', { name: 'Friday: 2 games, waiting for you' })).toBeTruthy()
  expect(container.querySelector('[data-game="waiting"]')).toBeTruthy()
  expect(screen.getByText('2 games')).toBeTruthy()
  expect(screen.queryByText('Ky Dong')).toBeNull()
})

test('an empty cell cannot be pressed unless it is told how', () => {
  const { container } = render(<GameCell day={4} today />)
  expect(container.querySelector('a, button')).toBeNull()
  expect(container.querySelector('[data-today]')?.textContent).toBe('4')
})

const days = [
  { id: 'all', top: 'All', bottom: '14 days', say: 'All 14 days', href: '/games' },
  { id: '2027-01-02', top: 'Sat', bottom: '02', say: 'Saturday 2 January', href: '/games?day=2' },
]
test('the days are links, or buttons in a client part', () => {
  const { unmount } = render(<DayStrip label="Day" days={days} current="all" nav="day" />)
  const chosen = screen.getByRole('link', { name: 'All 14 days' })
  expect(chosen.getAttribute('aria-current')).toBe('true')
  expect(chosen.dataset.nav).toBe('day')
  unmount()
  const pick = vi.fn()
  render(<DayStrip label="Day" days={days} current="all" onPick={pick} />)
  fireEvent.click(screen.getByRole('button', { name: 'Saturday 2 January', pressed: false }))
  expect(pick).toHaveBeenCalledWith('2027-01-02')
})

test('the numbers read as a list; only what waits is marked', () => {
  render(
    <NumberTiles
      label="January"
      tiles={[
        { value: 8, label: 'games' },
        { value: 1, label: 'waiting', waiting: true },
      ]}
    />,
  )
  const [games, waiting] = within(screen.getByRole('list', { name: 'January' })).getAllByRole(
    'listitem',
  )
  expect(games!.textContent).toBe('8 games')
  expect(games!.dataset.tone).toBeUndefined()
  expect(waiting!.dataset.tone).toBe('attention')
})

test('a shirt per place, the viewer in their own colour, nobody named', () => {
  const { container } = render(
    <PlayerShirts taken={3} capacity={5} mine="in" label="3 of 5 places taken" />,
  )
  expect(screen.getByRole('img', { name: '3 of 5 places taken' })).toBeTruthy()
  expect([...container.querySelectorAll('svg')].map((s) => s.dataset.shirt)).toEqual([
    'taken',
    'taken',
    'in',
    'open',
    'open',
  ])
})

test('an open game holds hour and date as one line, then its facts and buttons', () => {
  render(
    <OpenGame {...row} title="Five a side" place="Phu Tho 7" distance=", 4.1 km" count="3/5">
      <button type="button">Join</button>
    </OpenGame>,
  )
  expect(screen.getByText('19:30').parentElement!.textContent).toContain('Friday 01/01')
  expect(screen.getByRole('heading', { name: 'Five a side' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Join' })).toBeTruthy()
})

test.each([...ART_KEYS])('the photo of %s covers all of its frame', (sport) => {
  const { container } = render(<SportPhoto sport={sport} />)
  const [court, ball] = [...container.querySelectorAll('img')]
  expect(court!.getAttribute('src')).toContain(`${sport}-plate`)
  expect(ball!.getAttribute('src')).toContain(`${sport}-ball`)
  // The scene is at least 1.3 times as wide as the frame is high, its ball in the middle of the frame:
  // above and below it there must be half a frame of court.
  const y = parseFloat(
    container.querySelector<HTMLElement>('.photo-art')!.style.getPropertyValue('--ball-y'),
  )
  const height = (1.3 * court!.height) / court!.width
  expect((height * y) / 100).toBeGreaterThanOrEqual(0.5)
  expect(height * (1 - y / 100)).toBeGreaterThanOrEqual(0.5)
})

test('morning to noon, afternoon to 18:00, then evening, in Vietnam', () => {
  const at = (hm: string) => partOfWeek(new Date(`2027-01-01T${hm}:00+07:00`))
  expect(['00:00', '07:00', '11:59'].map(at)).toEqual(['morning', 'morning', 'morning'])
  expect(['12:00', '17:00', '17:59'].map(at)).toEqual(['afternoon', 'afternoon', 'afternoon'])
  expect(['18:00', '23:30'].map(at)).toEqual(['evening', 'evening'])
})
