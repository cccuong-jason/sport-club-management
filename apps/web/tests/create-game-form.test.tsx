import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { CreateGameForm } from '@/components/games/CreateGameForm'
import {
  clashOf,
  errorsOf,
  formOf,
  placesOf,
  startDraft,
  withFormat,
  withSport,
  type GameDraft,
} from '@/components/games/game-draft'

// Whole pages in a slow CI machine: waiting longer changes no result.
configure({ asyncUtilTimeout: 10_000 })
vi.setConfig({ testTimeout: 30_000 })

const createGameAction = vi.hoisted(() => vi.fn())
vi.mock('@/app/[locale]/(main)/games/actions', () => ({ createGameAction }))
vi.mock('@/app/[locale]/(main)/games/new/actions', () => ({
  venuesToPlayAction: vi.fn(async () => []),
}))

const limits = {
  capacityMin: 2,
  capacityMax: 40,
  positionMax: 11,
  cutoffMax: 72,
  cutoffDefault: 24,
  priceMax: 5_000_000,
}
const now = Date.parse('2026-12-24T03:00:00Z')
const start = (over: Partial<GameDraft> = {}): GameDraft => ({
  ...startDraft({
    sport: 'football',
    day: '2026-12-29',
    venue: null,
    address: '',
    levels: undefined,
    cutoff: 24,
  }),
  ...over,
})
const o = { now, limits, hasPositions: true, hasAccount: false }

describe('the draft', () => {
  test('counts places from positions only when a fill-in asks for them', () => {
    const d = start({ format: 'fill_in', capacity: 5, positions: { gk: 1, df: 0, mf: 0, fw: 2 } })
    expect(placesOf(d, true)).toMatchObject({ positioned: true, capacity: 3, left: 3 })
    expect(placesOf(d, false).capacity).toBe(5)
    expect(placesOf({ ...d, byPosition: false }, true).capacity).toBe(5)
    expect(placesOf({ ...d, format: 'open_session' }, true).capacity).toBe(5)
  })

  test("the organiser's own place is not one others can take", () => {
    expect(placesOf(start({ capacity: 4, organiserPlays: true }), true)).toMatchObject({
      taken: 1,
      left: 3,
    })
  })

  test('another sport brings its usual length, unless one was chosen, and only its formats', () => {
    const d = withFormat(start(), 'fill_in')
    expect(d.capacity).toBe(2)
    expect(withSport(d, 'futsal', ['open_session'])).toMatchObject({
      format: 'open_session',
      capacity: 8,
      time: { length: 60 },
    })
    const chosen = start({ time: { start: 1080, length: 75 } })
    expect(withSport(chosen, 'futsal', ['open_session']).time.length).toBe(75)
  })

  test('says what it runs into: only what overlaps, and an event without an end by its start', () => {
    const at = (h: string) => Date.parse(`2026-12-29T${h}:00+07:00`)
    const busy = (from: string, to: string | null) => [
      { day: '2026-12-29', sport: 'tennis', from: at(from), to: to && at(to) } as const,
    ]
    const d = start({ time: { start: 18 * 60, length: 90 } })
    const list = (from: string, to: string | null) =>
      busy(from, to).map((b) => ({ ...b, to: b.to || null }))
    expect(clashOf(d, list('17:00', '18:30'))).not.toBeNull()
    expect(clashOf(d, list('16:30', '18:00'))).toBeNull()
    expect(clashOf(d, list('19:30', '21:00'))).toBeNull()
    expect(clashOf(d, list('19:00', null))).not.toBeNull()
    expect(clashOf(d, list('17:59', null))).toBeNull()
  })

  test('each step says what is wrong with its own answers', () => {
    expect(errorsOf('when', start(), o)).toEqual({})
    expect(
      errorsOf('when', start({ day: '2026-12-24', time: { start: 540, length: 60 } }), o),
    ).toEqual({
      time: 'past',
    })
    expect(errorsOf('where', start({ venue: ' x ' }), o)).toEqual({ venue: 'venue' })
    const none = { gk: 0, df: 0, mf: 0, fw: 0 }
    expect(errorsOf('who', start({ format: 'fill_in', positions: none }), o)).toEqual({
      places: 'positions',
    })
    expect(errorsOf('who', start({ capacity: 41 }), o)).toEqual({ places: 'capacity' })
    expect(errorsOf('who', start({ price: '6000000' }), o)).toEqual({ price: 'price' })
    expect(errorsOf('who', start({ price: '-5' }), o)).toEqual({ price: 'price' })
    expect(errorsOf('who', start({ price: '60000' }), o)).toEqual({
      bin: 'bin',
      number: 'number',
      name: 'name',
    })
    expect(errorsOf('who', start({ price: '60000' }), { ...o, hasAccount: true })).toEqual({})
  })

  test('the form past midnight, with a listed venue and with positions', () => {
    const d = start({
      format: 'fill_in',
      time: { start: 23 * 60, length: 90 },
      venue: ' Court 9 ',
      listed: { slug: 'court-9', district: null, at: null },
      address: 'typed before',
      price: '60000',
    })
    expect(Object.fromEntries(formOf(d, { hasPositions: true, hasAccount: true }))).toMatchObject({
      startTime: '23:00',
      endTime: '00:30',
      venueName: 'Court 9',
      venueSlug: 'court-9',
      byPosition: 'on',
      pos_mf: '1',
      pricePerPerson: '60000',
    })
    const keys = [...formOf(d, { hasPositions: true, hasAccount: true }).keys()]
    expect(keys).not.toContain('bankBin')
    // The directory knows its address better.
    expect(keys).not.toContain('venueAddress')
  })
})

const show = (over: Partial<Parameters<typeof CreateGameForm>[0]> = {}) =>
  render(
    <CreateGameForm
      brand="Brand"
      sports={[
        {
          id: 'football',
          label: 'Football',
          formats: ['fill_in', 'open_session'],
          positions: true,
        },
        { id: 'tennis', label: 'Tennis', formats: ['open_session'], positions: false },
      ]}
      limits={limits}
      today="2026-12-24"
      lastDay="2027-02-21"
      defaultDate="2026-12-29"
      account={null}
      me="Lan"
      club={null}
      busy={[]}
      now={now}
      {...over}
    />,
  )
/** The page's one heading; asking for it by role reads the whole month sheet each time. */
const title = (step: string) =>
  waitFor(() => {
    const [h1, ...more] = document.querySelectorAll('h1')
    expect(more).toEqual([])
    expect(h1).toHaveTextContent(new RegExp(`^GameForm\\.title\\.${step}$`))
    return h1!
  })
const main = () => userEvent.click(document.querySelector('.dock .btn-primary')!)
const venue = () => screen.findByLabelText('GameForm.venueSearch')
/** On to the review, with only the venue written. */
async function toReview() {
  await main()
  await title('when')
  await main()
  await title('where')
  fireEvent.change(await venue(), { target: { value: 'Court 9' } })
  await main()
  await title('who')
  await main()
  await title('review')
  await screen.findByRole('region', { name: 'GameForm.preview' })
}

describe('CreateGameForm', () => {
  // The later steps are a file of their own; how long it takes to load is create-game-late.test.tsx's.
  beforeAll(() => import('@/components/games/later-steps').then(() => undefined))
  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] })
    window.scrollTo = vi.fn()
    history.replaceState(null, '', '/vi/games/new?sport=football')
    createGameAction.mockReset()
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true
    }
    HTMLDialogElement.prototype.close = function () {
      this.open = false
      this.dispatchEvent(new Event('close'))
    }
    Object.assign(globalThis.__TEST_ROUTER__, { push: vi.fn() })
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  test('five steps to a game; the server gets every answer', async () => {
    createGameAction.mockResolvedValue({ success: true, code: 'gamesCreated', gameId: 'g1' })
    show()
    await toReview()
    const card = within(screen.getByRole('region', { name: 'GameForm.preview' }))
    expect(card.getByText('18:00')).toBeInTheDocument()
    expect(card.getByText('Court 9')).toBeInTheDocument()
    expect(card.queryByRole('button')).toBeNull()
    fireEvent.change(screen.getByLabelText('GameForm.note'), { target: { value: 'Easy game' } })
    expect(card.getByRole('heading', { name: 'Easy game' })).toBeInTheDocument()
    await main()
    expect(Object.fromEntries(createGameAction.mock.calls[0]![0] as FormData)).toEqual({
      sport: 'football',
      format: 'open_session',
      date: '2026-12-29',
      startTime: '18:00',
      endTime: '19:30',
      venueName: 'Court 9',
      venueAddress: '',
      capacity: '8',
      levelMin: '1',
      levelMax: '5',
      genderMix: '',
      pricePerPerson: '0',
      note: 'Easy game',
      joinMode: 'instant',
      leaveCutoffHours: '24',
      visibility: 'public',
    })
    await waitFor(() =>
      expect(globalThis.__TEST_ROUTER__.replace).toHaveBeenCalledWith('/games/g1'),
    )
  })

  test("the browser's back button walks the steps and keeps what was said", async () => {
    show()
    await userEvent.click(screen.getByRole('radio', { name: /Tennis/ }))
    await main()
    await title('when')
    expect(location.search).toBe('?sport=football&step=2')
    act(() => history.back())
    await title('sport')
    expect(screen.getByRole('radio', { name: /Tennis/ })).toBeChecked()
  })

  test('going back past the first step asks first, and staying keeps everything', async () => {
    show()
    await userEvent.click(screen.getByRole('radio', { name: /Tennis/ }))
    act(() => history.back())
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'GameForm.leave.stay' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('radio', { name: /Tennis/ })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'GameForm.close' }))
    await userEvent.click(await screen.findByRole('button', { name: 'GameForm.leave.go' }))
    expect(globalThis.__TEST_ROUTER__).toHaveProperty('push.mock.calls', [['/games']])
  })

  test('nothing said, nothing asked', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'GameForm.close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(globalThis.__TEST_ROUTER__).toHaveProperty('push.mock.calls', [['/games']])
  })

  test('an empty venue is said at the field and holds the step', async () => {
    show()
    await main()
    await title('when')
    await main()
    await title('where')
    await main()
    expect(screen.getByRole('alert')).toHaveTextContent('GameForm.errors.venue')
    expect(await venue()).toHaveFocus()
    expect(await venue()).toHaveAccessibleDescription('GameForm.errors.venue')
  })

  test('a changed answer leads back to the review', async () => {
    show()
    await toReview()
    await userEvent.click(screen.getAllByRole('button', { name: 'GameForm.editWhat' })[2]!)
    await title('where')
    fireEvent.change(await venue(), { target: { value: 'Court 10' } })
    expect(document.querySelector('.dock .btn-primary')).toHaveTextContent('GameForm.backToReview')
    await main()
    await title('review')
    expect(screen.getAllByText('Court 10').length).toBeGreaterThan(0)
  })

  test('a priced game asks for an account, and no price reaches the card', async () => {
    show()
    await main()
    await title('when')
    await main()
    await title('where')
    fireEvent.change(await venue(), { target: { value: 'Court 9' } })
    await main()
    await title('who')
    expect(screen.queryByLabelText('GameForm.bankBin')).toBeNull()
    fireEvent.change(screen.getByLabelText(/GameForm\.price/), { target: { value: '60000' } })
    await main()
    expect(screen.getByLabelText('GameForm.bankBin')).toHaveFocus()
    fireEvent.change(screen.getByLabelText('GameForm.bankBin'), { target: { value: '970436' } })
    fireEvent.change(screen.getByLabelText('GameForm.accountNumber'), { target: { value: '0001' } })
    fireEvent.change(screen.getByLabelText('GameForm.accountName'), { target: { value: 'LAN' } })
    await main()
    await title('review')
    const card = within(screen.getByRole('region', { name: 'GameForm.preview' }))
    expect(card.queryByText(/60/)).toBeNull()
  })

  test('a refused game says why and keeps every answer', async () => {
    createGameAction.mockResolvedValue({ success: false, code: 'gamesTimeInvalid' })
    show()
    await toReview()
    await main()
    expect(await screen.findByRole('alert')).toHaveTextContent('Actions.gamesTimeInvalid')
    await userEvent.click(screen.getByRole('button', { name: 'GameForm.putRight' }))
    await title('when')
    act(() => history.back())
    await title('review')
    expect(screen.getAllByText('Court 9').length).toBeGreaterThan(0)
  })
})

test('the form starts from what somebody chose on the landing (ADR 0063)', () => {
  show({ defaultSport: 'tennis' })
  expect(screen.getByRole('radio', { name: /Tennis/ })).toBeChecked()
  const d = startDraft({
    sport: 'tennis',
    day: '2026-12-29',
    venue: null,
    address: 'District 7',
    levels: [4, 5],
    cutoff: 24,
  })
  expect(d).toMatchObject({ address: 'District 7', levels: { min: 4, max: 5 } })
})
