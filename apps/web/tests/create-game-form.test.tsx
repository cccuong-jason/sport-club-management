import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { CreateGameForm } from '@/components/games/CreateGameForm'
import { readDraft } from '@/components/games/game-draft'

const createGameAction = vi.hoisted(() => vi.fn())
vi.mock('@/app/[locale]/(main)/games/actions', () => ({ createGameAction }))

const form = (values: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}

describe('readDraft', () => {
  test('counts places from positions only when a fill-in asks for them', () => {
    const base = { format: 'fill_in', capacity: '5', pos_gk: '1', pos_fw: '2' }
    expect(readDraft(form({ ...base, byPosition: 'on' }), ['gk', 'fw']).placesLeft).toBe(3)
    expect(readDraft(form(base), ['gk', 'fw']).placesLeft).toBe(5)
    expect(
      readDraft(form({ ...base, format: 'open_session', byPosition: 'on' }), ['gk', 'fw'])
        .placesLeft,
    ).toBe(5)
  })

  test("the organiser's own place is not one others can take", () => {
    const f = { format: 'open_session', capacity: '4', organiserPlays: 'on' }
    expect(readDraft(form(f), [])).toMatchObject({ capacity: 4, taken: 1, placesLeft: 3 })
    expect(readDraft(form({ ...f, capacity: '' }), [])).toMatchObject({ taken: 0, placesLeft: 0 })
  })

  test('empty and broken numbers fall back, never NaN', () => {
    const d = readDraft(form({ capacity: 'x', pricePerPerson: '' }), [])
    expect(d).toMatchObject({ placesLeft: 0, price: 0, levelMin: 1, levelMax: 5 })
  })
})

const show = (over: Partial<Parameters<typeof CreateGameForm>[0]> = {}) =>
  render(
    <CreateGameForm
      sports={[
        {
          id: 'football',
          label: 'Football',
          formats: ['open_session', 'fill_in'],
          positions: true,
        },
        { id: 'tennis', label: 'Tennis', formats: ['open_session'], positions: false },
      ]}
      formats={[
        { id: 'open_session', label: 'Open', hint: 'open hint' },
        { id: 'fill_in', label: 'Fill in', hint: 'fill hint' },
      ]}
      stages={{}}
      positions={[
        { id: 'gk', label: 'Keepers' },
        { id: 'fw', label: 'Forwards' },
      ]}
      limits={{
        capacityMin: 2,
        capacityMax: 40,
        positionMax: 11,
        cutoffMax: 72,
        cutoffDefault: 24,
        priceMax: 5_000_000,
      }}
      defaultDate="2026-12-29"
      hasAccount={false}
      me={{ name: 'Lan', reliability: { kind: 'new' } }}
      club={null}
      level={null}
      now={Date.parse('2026-12-24T03:00:00Z')}
      {...over}
    />,
  )
const preview = () => within(screen.getByRole('region', { name: 'GameForm.preview' }))

describe('CreateGameForm', () => {
  // The first form and the first query by role load and compile a lot. Done here, so that no test
  // pays for it on a slow machine.
  beforeAll(() => {
    show()
    preview()
    cleanup()
  })
  beforeEach(() => createGameAction.mockReset())

  test('the preview follows the sport and the time', async () => {
    show()
    const card = preview()
    expect(card.getByText('18:00')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: 'Tennis' }))
    expect(card.getByText(/, tennis$/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('GameForm.startTime'), { target: { value: '07:15' } })
    expect(card.getByText('07:15')).toBeInTheDocument()
  })

  test('the preview follows the venue and the note', () => {
    show()
    const card = preview()
    fireEvent.change(screen.getByLabelText('GameForm.venueName'), { target: { value: 'Court 9' } })
    expect(card.getByText('Court 9')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('GameForm.note'), { target: { value: 'Easy game' } })
    expect(card.getByRole('heading', { name: 'Easy game' })).toBeInTheDocument()
  })

  test('the preview has a shirt per place, one of them the organiser when they play', async () => {
    show()
    const shirts = (kind: string) =>
      screen
        .getByRole('region', { name: 'GameForm.preview' })
        .querySelectorAll(`[data-shirt="${kind}"]`).length
    expect([shirts('taken'), shirts('next'), shirts('open')]).toEqual([0, 1, 7])
    await userEvent.click(screen.getByLabelText('GameForm.organiserPlays'))
    expect([shirts('taken'), shirts('next'), shirts('open')]).toEqual([1, 1, 6])
    expect(preview().queryByRole('button')).toBeNull()
  })

  test('no price reaches the card, and a priced game asks for an account', async () => {
    show()
    expect(screen.queryByLabelText('GameForm.bankBin')).toBeNull()
    fireEvent.change(screen.getByLabelText('GameForm.price'), { target: { value: '60000' } })
    expect(screen.getByLabelText('GameForm.bankBin')).toBeRequired()
    expect(preview().queryByText(/60/)).toBeNull()
  })

  test('the host is on the card only by a record worth showing', () => {
    show({ me: { name: 'Lan', reliability: { kind: 'never_cancelled', hosted: 4 } } })
    expect(preview().getByText('Match.card.host.neverCancelled')).toBeInTheDocument()
    expect(preview().queryByText(/Lan/)).toBeNull()
    cleanup()
    show()
    expect(preview().queryByText(/card\.host/)).toBeNull()
  })

  test('"my level" shows only for a sport the level is about', async () => {
    show({ level: { band: 4, sports: ['football'] } })
    await userEvent.click(screen.getByRole('radio', { name: /levels\.mine/ }))
    await userEvent.click(screen.getByRole('radio', { name: 'Tennis' }))
    expect(screen.queryByRole('radio', { name: /levels\.mine/ })).toBeNull()
    expect(screen.getByRole('radio', { name: /levels\.any/ })).toBeChecked()
  })

  test('a refused game keeps what was typed', async () => {
    createGameAction.mockResolvedValue({ success: false, code: 'gamesTimeInvalid' })
    show()
    const venue = screen.getByLabelText('GameForm.venueName')
    await userEvent.type(venue, 'Court 9')
    await userEvent.click(screen.getByRole('button', { name: 'GameForm.submit' }))
    expect(createGameAction).toHaveBeenCalledOnce()
    const sent = createGameAction.mock.calls[0]![0] as FormData
    expect(Object.fromEntries(sent)).toMatchObject({
      sport: 'football',
      format: 'open_session',
      venueName: 'Court 9',
      capacity: '8',
      levelMin: '1',
      levelMax: '5',
      joinMode: 'instant',
      visibility: 'public',
      leaveCutoffHours: '24',
    })
    expect(venue).toHaveValue('Court 9')
  })
})

test('the form starts from what somebody chose on the landing (ADR 0063)', () => {
  show({ defaultSport: 'tennis', defaultAddress: 'District 7', defaultBands: [4, 5] })
  expect(screen.getByRole('radio', { name: 'Tennis' })).toBeChecked()
  const sent = new FormData(document.querySelector('form')!)
  expect(Object.fromEntries(sent)).toMatchObject({
    sport: 'tennis',
    date: '2026-12-29',
    venueAddress: 'District 7',
    levelMin: '4',
    levelMax: '5',
  })
})
