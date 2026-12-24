import { render, screen } from '@testing-library/react'
import { ClosingBand, LastMatchBand } from '@/components/home/HomeBands'

const last = {
  outcome: 'lost' as const,
  score: '1:2',
  teams: 'A against B',
  rateHref: null,
}

test('no result and no streak: no band', async () => {
  expect(await LastMatchBand({ last: null, streak: null, sport: 'football' })).toBeNull()
})

test('a result alone says its outcome, and offers no rating once that is over', async () => {
  render(await LastMatchBand({ last, streak: null, sport: 'football' }))
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Home.band.lost')
  expect(screen.getByText('1:2')).toBeInTheDocument()
  expect(screen.queryByRole('link')).toBeNull()
  expect(document.querySelector('.band-streak')).toBeNull()
  // A lost match: the player stands, no kick.
  expect(document.querySelector('[data-player]')).toHaveAttribute('data-player', 'stand')
})

test('the rating action leads to its page', async () => {
  render(
    await LastMatchBand({
      last: { ...last, rateHref: '/games/rate/x' },
      streak: null,
      sport: null,
    }),
  )
  expect(screen.getByRole('link', { name: 'Home.band.rate' })).toHaveAttribute(
    'href',
    '/games/rate/x',
  )
})

test.each([
  [2, 2],
  [12, 4],
])('a streak of %i shows %i balls and the next one, five spots at most', async (count, balls) => {
  render(await LastMatchBand({ last: null, streak: { count, line: 'next' }, sport: 'football' }))
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Home.band.streak')
  expect(document.querySelectorAll('.band-balls img')).toHaveLength(balls)
  expect(document.querySelectorAll('[data-next-ball]')).toHaveLength(1)
})

test('the closing band asks for the one missing player; its drawings are hidden decoration', async () => {
  render(await ClosingBand())
  expect(screen.getByRole('link', { name: 'Home.closing.post' })).toHaveAttribute(
    'href',
    '/games/new',
  )
  expect(document.querySelectorAll('.band-line [data-wear="0"]')).toHaveLength(1)
  for (const svg of document.querySelectorAll('svg'))
    expect(svg.closest('[aria-hidden=true]')).not.toBeNull()
})
