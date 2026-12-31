import React from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EventsList } from '@/components/events/EventsList'

const events = [
  {
    id: '1',
    title: 'Morning Training',
    type: 'training' as const,
    date: '2026-03-21T00:00:00.000Z',
    startTime: '07:00',
    endTime: '09:00',
    location: 'Pitch A',
  },
  {
    id: '2',
    title: 'Cup Match',
    type: 'match' as const,
    date: '2026-03-18T00:00:00.000Z',
    startTime: '19:00',
    endTime: '21:00',
    location: 'Stadium',
  },
]

const now = '2026-03-20T00:00:00.000Z'

test('what is coming up stands before what is over; words and kind narrow both', async () => {
  const user = userEvent.setup()
  render(<EventsList events={events} sport="football" now={now} />)

  const upcoming = screen.getByRole('region', { name: 'Events.list.upcoming' })
  expect(within(upcoming).getByText('Morning Training')).toBeInTheDocument()
  const past = screen.getByRole('region', { name: 'Events.list.past' })
  expect(within(past).getByText('Cup Match')).toBeInTheDocument()

  await user.type(screen.getByLabelText('Events.list.search'), 'cup')
  expect(screen.queryByText('Morning Training')).not.toBeInTheDocument()
  expect(screen.getByText('Cup Match')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Events.type.training' }))
  expect(screen.getByText('Events.list.empty')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Events.list.allTypes' }))
  expect(screen.getByText('Cup Match')).toBeInTheDocument()
})

test('a row opens its event and says when the place is not known', () => {
  render(
    <EventsList events={[{ ...events[1]!, location: undefined }]} sport="football" now={now} />,
  )
  expect(screen.getByRole('link', { name: /Cup Match/ })).toHaveAttribute('href', '/events/2')
  expect(screen.getByText(/Events.locationUnknown/)).toBeInTheDocument()
})

test('a long past is shown in part until asked for', async () => {
  const user = userEvent.setup()
  const many = Array.from({ length: 12 }, (_, i) => ({ ...events[1]!, id: String(i) }))
  render(<EventsList events={many} sport="football" now={now} />)
  expect(screen.getAllByRole('link')).toHaveLength(8)
  await user.click(screen.getByRole('button', { name: 'Events.list.morePast' }))
  expect(screen.getAllByRole('link')).toHaveLength(12)
})
