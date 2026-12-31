import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NewEventForm } from '@/components/events/NewEventForm'
import { DateInput, SheetForm } from '@/components/layout/Sheet'

const { createEvent } = vi.hoisted(() => ({ createEvent: vi.fn() }))
vi.mock('@/app/[locale]/(main)/events/actions', () => ({ createEvent }))

beforeEach(() =>
  createEvent.mockReset().mockResolvedValue({ success: true, code: 'eventsCreated' }),
)

const show = () =>
  render(
    <NewEventForm
      sport="football"
      today="2027-01-02"
      busy={[{ day: '2027-01-09', what: '18:00 Fitness' }]}
      seasons={[]}
    />,
  )

test('what is missing is said at its field and nothing is sent', async () => {
  const user = userEvent.setup()
  show()
  await user.click(screen.getByRole('button', { name: 'Events.form.submit' }))
  expect(screen.getByText('Events.form.needTitle')).toBeInTheDocument()
  expect(screen.getByText('Events.form.needPlace')).toBeInTheDocument()
  expect(screen.getByLabelText('Events.form.eventTitle')).toHaveFocus()
  expect(createEvent).not.toHaveBeenCalled()
})

test('a typed day and the time of the dial reach the action; a taken day is told', async () => {
  const push = vi.fn()
  Object.assign(globalThis.__TEST_ROUTER__, { push })
  const user = userEvent.setup()
  show()
  await user.click(screen.getByRole('radio', { name: 'Events.type.match' }))
  await user.type(screen.getByLabelText('Events.form.eventTitle'), 'Friendly')
  await user.type(screen.getByLabelText('Events.form.location'), 'Pitch 1')
  await user.type(screen.getByRole('textbox', { name: 'Events.form.fee' }), '100.000')
  const day = screen.getByLabelText('Calendar.typeLabel')
  await user.clear(day)
  await user.type(day, '9/1/2027')
  await user.tab()
  expect(screen.getByText(/Lead.team.dayTaken/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Events.form.submit' }))
  expect(Object.fromEntries(createEvent.mock.calls[0]![0] as FormData)).toMatchObject({
    type: 'match',
    title: 'Friendly',
    location: 'Pitch 1',
    matchFee: '100.000',
    date: '2027-01-09',
    startTime: '18:00',
    endTime: '19:30',
  })
  await waitFor(() => expect(push).toHaveBeenCalledWith('/events'))
})

test('a sheet sends its day as a key or empty, and never a day that cannot be read', async () => {
  const user = userEvent.setup()
  const action = vi.fn().mockResolvedValue({ success: false, code: 'unexpected' })
  render(
    <SheetForm action={action} submit="send">
      <DateInput name="due" label="Due" />
    </SheetForm>,
  )
  const sent = () => (action.mock.lastCall![0] as FormData).get('due')
  const day = screen.getByLabelText('Due')
  await user.type(day, '32/1/2027')
  await user.click(screen.getByRole('button', { name: 'send' }))
  expect(screen.getByText('Calendar.typeError')).toBeInTheDocument()
  expect(action).not.toHaveBeenCalled()

  await user.clear(day)
  await user.type(day, '5/2/2027')
  await user.click(screen.getByRole('button', { name: 'send' }))
  expect(sent()).toBe('2027-02-05')

  await user.clear(day)
  fireEvent.blur(day)
  await user.click(screen.getByRole('button', { name: 'send' }))
  expect(sent()).toBe('')
})
