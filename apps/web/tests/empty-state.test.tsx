import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { EmptyState, STATES, type StateId } from '@/components/layout/EmptyState'

const PUBLIC = join(__dirname, '..', 'public')

test('every state has its picture in both sizes', () => {
  for (const state of Object.keys(STATES) as StateId[]) {
    const { container, unmount } = render(<EmptyState state={state} title="line" />)
    const files = container
      .querySelector('img')!
      .srcset.split(', ')
      .map((s) => s.split(' ')[0]!)
    expect(files).toHaveLength(2)
    for (const f of files) expect(existsSync(join(PUBLIC, f)), f).toBe(true)
    unmount()
  }
})

test('the two sizes: the picture is decoration, the line a heading, no action unless given', () => {
  const { container, rerender } = render(<EmptyState heading="h1" state="lost" title="line" />)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('line')
  expect(screen.queryByRole('img')).toBeNull()
  expect(container.querySelector('a, button')).toBeNull()
  expect(container.querySelector('img')!.getAttribute('loading')).toBe('eager')
  rerender(
    <EmptyState size="small" heading="p" state="day" kick="a day" title="line">
      <button className="state-btn">act</button>
    </EmptyState>,
  )
  expect(screen.queryByRole('heading')).toBeNull()
  expect(container.querySelector('img')!.getAttribute('loading')).toBe('lazy')
  expect(screen.getByRole('button', { name: 'act' })).toBeTruthy()
})
