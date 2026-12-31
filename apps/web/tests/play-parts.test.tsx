import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { Choice } from '@/components/play/Choice'
import { DayField } from '@/components/play/DayField'
import { LevelPick } from '@/components/play/LevelPick'
import { LEVEL_BANDS, Levels } from '@/components/play/LevelPicture'
import { MonthSheet } from '@/components/play/MonthSheet'
import { Steps } from '@/components/play/Steps'
import { TimeDial } from '@/components/play/TimeDial'
import type { PlayTime } from '@/lib/play-time'

/* What answers to a hand also answers to a key and to typing (ADR 0079). Copy is `Namespace.key`. */

afterEach(cleanup)

function Dial({ onChange }: { onChange: (v: PlayTime) => void }) {
  const [value, set] = useState<PlayTime>({ start: 18 * 60, length: 90 })
  return (
    <TimeDial
      sport="football"
      value={value}
      onChange={(v) => {
        set(v)
        onChange(v)
      }}
    />
  )
}

test('the dial by keys, by typing, by its half and by its marks', () => {
  const changed = vi.fn()
  render(<Dial onChange={changed} />)
  const [end, start] = screen.getAllByRole('slider') as [HTMLElement, HTMLElement]
  expect(start.getAttribute('aria-valuetext')).toBe('18:00')
  fireEvent.keyDown(start, { key: 'ArrowRight' })
  expect(changed).toHaveBeenLastCalledWith({ start: 1095, length: 90 })
  fireEvent.keyDown(end, { key: 'PageUp' })
  expect(changed).toHaveBeenLastCalledWith({ start: 1095, length: 150 })

  const [from, to] = screen.getAllByRole('textbox') as [HTMLInputElement, HTMLInputElement]
  fireEvent.change(from, { target: { value: '7h30' } })
  fireEvent.blur(from)
  expect(changed).toHaveBeenLastCalledWith({ start: 450, length: 150 })
  fireEvent.change(to, { target: { value: '07:35' } })
  fireEvent.keyDown(to, { key: 'Enter' })
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(to.getAttribute('aria-invalid')).toBe('true')
  // What is wrong changes nothing.
  expect(changed).toHaveBeenLastCalledWith({ start: 450, length: 150 })

  fireEvent.click(screen.getAllByRole('radio')[1]!)
  expect(changed).toHaveBeenLastCalledWith({ start: 450 + 720, length: 150 })
  fireEvent.click(screen.getAllByRole('button')[0]!)
  expect(changed).toHaveBeenLastCalledWith({ start: 1170, length: 60 })
})

test('a level is a word: five names, no number', () => {
  const { container } = render(<Levels sport="football" min={1} max={5} />)
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(
    LEVEL_BANDS.map((b) => `Match.levels.${b}`),
  )
  expect(container.querySelectorAll('image')).toHaveLength(5)
  for (const lang of ['vi', 'en']) {
    const m = JSON.parse(readFileSync(`src/messages/${lang}.json`, 'utf8'))
    expect(Object.values(m.Match.levels).join('')).not.toMatch(/\d/)
    // The landing and the map ask for the same levels by the same names.
    for (const k of ['1', '2', '3', '4'])
      expect([m.Landing.levels[k], m.GamesMap.level[k]]).toEqual([
        m.Match.levels[k],
        m.Match.levels[k],
      ])
  }
})

test('the levels wanted move by keys, and one end takes the other along', () => {
  const changed = vi.fn()
  render(<LevelPick sport="tennis" value={{ min: 2, max: 4 }} onChange={changed} />)
  const [min, max] = screen.getAllByRole('slider') as [HTMLElement, HTMLElement]
  expect(min.getAttribute('aria-valuetext')).toBe('Match.levels.2')
  fireEvent.change(min, { target: { value: '5' } })
  expect(changed).toHaveBeenLastCalledWith({ min: 5, max: 5 })
  fireEvent.change(max, { target: { value: '3' } })
  expect(changed).toHaveBeenLastCalledWith({ min: 2, max: 3 })
})

test('the month: one stop for Tab, the arrows walk, a day out of reach is no button', () => {
  const pick = vi.fn()
  const turn = vi.fn()
  render(
    <MonthSheet
      month="2027-01"
      today="2027-01-02"
      chosen="2027-01-09"
      min="2027-01-02"
      max="2027-02-20"
      marks={new Map([['2027-01-10', { sports: ['tennis'], label: 'One game' }]])}
      locale="en"
      next={{ onClick: turn }}
      onPick={pick}
    />,
  )
  const day = (n: string) => document.querySelector<HTMLElement>(`[data-day='2027-01-${n}']`)
  expect(day('01')).toBeNull()
  expect(document.querySelectorAll('[data-day][tabindex="0"]')).toHaveLength(1)
  expect(day('09')!.getAttribute('aria-pressed')).toBe('true')
  expect(day('10')!.getAttribute('aria-label')).toMatch(/10 January 2027.*One game/)
  day('09')!.focus()
  fireEvent.keyDown(day('09')!, { key: 'ArrowRight' })
  expect(document.activeElement).toBe(day('10'))
  fireEvent.keyDown(day('10')!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(day('17'))
  fireEvent.keyDown(day('17')!, { key: 'PageDown' })
  expect(turn).toHaveBeenCalledOnce()
  fireEvent.click(day('17')!)
  expect(pick).toHaveBeenCalledWith('2027-01-17')
})

test('a typed day is taken when it can be chosen, and refused in words when not', () => {
  const change = vi.fn()
  render(<DayField value="2027-01-02" min="2027-01-02" max="2027-02-20" onChange={change} />)
  const field = screen.getByRole('textbox') as HTMLInputElement
  expect(field.value).toBe('02/01/2027')
  for (const [typed, taken] of [
    ['40/01/2027', false],
    ['01/01/2027', false],
    ['3/2/2027', true],
  ] as const) {
    fireEvent.change(field, { target: { value: typed } })
    fireEvent.blur(field)
    expect(screen.queryByRole('alert') === null, typed).toBe(taken)
  }
  expect(change).toHaveBeenCalledExactlyOnceWith('2027-02-03')
})

test('finished steps lead back, the ones ahead cannot be pressed', () => {
  const go = vi.fn()
  render(<Steps names={['a', 'b', 'c']} current={1} sport="football" onGo={go} />)
  expect(screen.getAllByRole('button')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button'))
  expect(go).toHaveBeenCalledWith(0)
  expect(document.querySelector('[aria-current="step"]')!.textContent).toBe('b')
})

test('a choice is native radio buttons; more than four are tiles', () => {
  const pick = vi.fn()
  const options = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, label: id }))
  const { container, rerender } = render(
    <Choice name="x" label="X" options={options.slice(0, 3)} value="a" onPick={pick} />,
  )
  fireEvent.click(screen.getByRole('radio', { name: 'b' }))
  expect(pick).toHaveBeenCalledWith('b')
  expect(container.querySelector('.choice')).toBeTruthy()
  rerender(<Choice name="x" label="X" options={options} initial="c" />)
  expect(container.querySelector('.choice-tiles')).toBeTruthy()
})
