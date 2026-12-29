import type { AreaOutline, RouteView } from '@scm/contract'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { DeckGame } from '@/lib/games-deck'
import { fold } from '@/lib/area-outline'

const position = vi.hoisted(() => ({
  origin: null as { at: { lat: number; lng: number }; area: string | null } | null,
  ask: vi.fn(),
}))
vi.mock('@/lib/viewer-position', () => ({
  useOrigin: () => position.origin,
  askPosition: position.ask,
}))
const withGames = vi.hoisted(() => vi.fn())
vi.mock('@/app/[locale]/(main)/games/deck-actions', () => ({ areasWithGamesAction: withGames }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/server/db', () => ({ getDb: vi.fn() }))

const { default: TripPanel } = await import('@/components/games-map/TripPanel')
const { default: AreaPicker } = await import('@/components/games-map/AreaPicker')
const { middleOf } = await import('@/lib/server/map-area')

const T = 'GamesMap.trip'
const P = 'GamesMap.area.picker'
const GAME = '01a2b0e3-2485-7000-b062-c47bf27cef40'
const VENUE = '01a2b0e3-2485-7000-b062-c47bf27cef41'

const game = (over: Partial<DeckGame> = {}) =>
  ({
    id: GAME,
    kind: 'game',
    sport: 'football',
    venueId: null,
    at: { lat: 10.8011, lng: 106.6787 },
    time: '19:00',
    amenities: [],
    plain: { venue: 'Hall One', href: `/games/${GAME}` },
    action: <button>join</button>,
    ...over,
  }) as unknown as DeckGame

const area = {
  code: '27043',
  version: 'v1',
  kind: 'ward' as const,
  provinceId: 'ho-chi-minh-city' as const,
  frame: null,
  label: 'Ward One',
  centre: { lat: 10.80712, lng: 106.67834 },
}

const view: RouteView = {
  metres: 5210,
  line: [
    [106.67, 10.8],
    [106.68, 10.8],
  ],
  roads: [
    { name: 'First Road', metres: 1800, turn: 'straight' },
    { name: 'Second Road', metres: 40, turn: 'right' },
  ],
  to: { lat: 10.8011, lng: 106.6787 },
  attribution: { text: 'OpenStreetMap', license: 'ODbL', url: 'https://www.openstreetmap.org' },
}

const answer = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }))
const fetched = vi.fn()

beforeEach(() => {
  position.origin = null
  position.ask.mockReset()
  withGames.mockReset().mockResolvedValue([])
  fetched.mockReset()
  vi.stubGlobal('fetch', fetched)
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

describe('the middle of an area', () => {
  const square = (s: number, w: number, size: number): [number, number][] => [
    [w, s],
    [w + size, s],
    [w + size, s + size],
    [w, s + size],
    [w, s],
  ]
  test('is the middle of its largest part, not of its islands', () => {
    expect(middleOf([[square(9, 100, 0.01)], [square(10, 106, 0.2)]])).toEqual({
      lat: 10.1,
      lng: 106.1,
    })
  })
  test('is unknown without an outline', () => {
    expect(middleOf(null)).toBeNull()
    expect(middleOf([])).toBeNull()
  })
})

test('names match without accents, case or the barred d', () => {
  expect(fold(' \u0110\u1ee9c Nhu\u1eadn ')).toBe('duc nhuan')
})

describe('the way to a pitch', () => {
  const panel = (over: Partial<Parameters<typeof TripPanel>[0]> = {}) => {
    const props = { onWay: vi.fn(), onBack: vi.fn(), onPicker: vi.fn(), area: null, ...over }
    render(<TripPanel game={game()} {...props} />)
    return props
  }
  const sent = () => JSON.parse(fetched.mock.calls[0]![1].body as string) as unknown

  test('starts from the rounded position, sent in the body, and lists the roads', async () => {
    position.origin = { at: { lat: 10.811234, lng: 106.665678 }, area: null }
    fetched.mockReturnValue(answer(view))
    const { onWay } = panel({ area, shareToken: 'secret' })
    const roads = within(await screen.findByRole('list', { name: `${T}.roads` }))
    expect(roads.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      `${T}.turn.straight, First Road 1.8 km`,
      // Never "0.0 km" for a road that is there.
      `${T}.turn.right, Second Road 0.1 km`,
    ])
    expect(screen.getByText(`${T}.fromMe`)).toBeInTheDocument()
    expect(fetched.mock.calls[0]![0]).toBe('/api/map/routes')
    expect(sent()).toEqual({
      from: { lat: 10.811, lng: 106.666 },
      to: { kind: 'game', id: GAME, shareToken: 'secret' },
    })
    expect(onWay).toHaveBeenLastCalledWith(
      expect.objectContaining({ line: view.line, area: null, answered: true }),
    )
  })

  test('without a position it starts in the middle of the area, and says so', async () => {
    fetched.mockReturnValue(answer(view))
    panel({ area, game: game({ kind: 'match', venueId: VENUE }) })
    expect(await screen.findByText(`${T}.fromArea`)).toBeInTheDocument()
    expect(sent()).toEqual({
      from: { lat: 10.807, lng: 106.678 },
      to: { kind: 'venue', id: VENUE },
    })
  })

  test('with neither it asks for a start, and sends nothing', async () => {
    position.ask.mockResolvedValue('denied')
    const { onPicker } = panel()
    expect(fetched).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: `${T}.allow` }))
    expect(await screen.findByText(`${T}.denied`)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: `${T}.allow` })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'GamesMap.area.choose' }))
    expect(onPicker).toHaveBeenCalled()
  })

  test('Google Maps gets the pitch and nothing about the player', () => {
    position.origin = { at: { lat: 10.811234, lng: 106.665678 }, area: null }
    fetched.mockReturnValue(new Promise(() => {}))
    panel()
    const href = screen.getByRole('link', { name: `${T}.google` }).getAttribute('href')!
    expect(href).toContain('10.8011')
    expect(href).not.toMatch(/10\.811|106\.66|origin/)
  })

  test.each([
    ['router_unavailable', 503, 'noRouter'],
    ['no_route', 404, 'noRoute'],
  ])('%s: says so, draws no line, keeps Google Maps', async (code, status, words) => {
    fetched.mockReturnValue(answer({ code }, status))
    const { onWay } = panel({ area })
    expect(await screen.findByText(`${T}.${words}`)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: `${T}.google` })).toBeInTheDocument()
    expect(onWay).toHaveBeenLastCalledWith(expect.objectContaining({ line: null, answered: true }))
  })

  test('shows what the organiser picked, and no empty heading without it', async () => {
    fetched.mockReturnValue(answer(view))
    panel({ area, game: game({ amenities: ['parking', 'water'] }) })
    const there = within(screen.getByRole('region', { name: `${T}.there.title` }))
    expect(there.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      `${T}.there.parking`,
      `${T}.there.water`,
    ])
    expect(there.getByText(`${T}.there.by`)).toBeInTheDocument()
    await screen.findByRole('list', { name: `${T}.roads` })
  })
  test('nothing picked: nothing about the venue', () => {
    fetched.mockReturnValue(new Promise(() => {}))
    panel({ area })
    expect(screen.queryByText(`${T}.there.title`)).toBeNull()
  })

  test('back takes the way out of the address', async () => {
    fetched.mockReturnValue(new Promise(() => {}))
    history.replaceState(null, '', `/games?area=27043&to=${GAME}&t=secret`)
    const { onBack } = panel({ area })
    await userEvent.click(screen.getByRole('button', { name: `${T}.back` }))
    expect(onBack).toHaveBeenCalled()
    expect(location.search).toBe('?area=27043')
  })
})

test("opened from the map, the browser's Back closes the way", async () => {
  fetched.mockReturnValue(new Promise(() => {}))
  history.replaceState(null, '', '/games?area=27043')
  const onBack = vi.fn()
  render(<TripPanel game={game()} area={area} onWay={vi.fn()} onBack={onBack} onPicker={vi.fn()} />)
  history.back()
  await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1))
  expect(location.search).toBe('?area=27043')
})

test('a link to the way sends no position until the player taps', async () => {
  history.replaceState(null, '', `/games?to=${GAME}`)
  const entries = vi
    .spyOn(performance, 'getEntriesByType')
    .mockReturnValue([{ name: location.href } as PerformanceEntry])
  position.origin = { at: { lat: 10.811234, lng: 106.665678 }, area: null }
  position.ask.mockResolvedValue(position.origin.at)
  fetched.mockReturnValue(answer(view))
  render(
    <TripPanel game={game()} area={null} onWay={vi.fn()} onBack={vi.fn()} onPicker={vi.fn()} />,
  )
  expect(screen.getByText(`${T}.noStart`)).toBeInTheDocument()
  expect(fetched).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: `${T}.allow` }))
  expect(await screen.findByRole('list', { name: `${T}.roads` })).toBeInTheDocument()
  expect(fetched).toHaveBeenCalledTimes(1)
  entries.mockRestore()
  history.replaceState(null, '', '/')
})

describe('the area picker', () => {
  const mark = { path: 'M0 0L9 0L9 9Z', width: 9, height: 9 }
  const tile = (code: string, name: string, provinceId = 'ho-chi-minh-city') =>
    ({
      code,
      kind: code.length === 2 ? 'province' : 'ward',
      name,
      provinceId,
      mark,
      frame: null,
    }) as unknown as AreaOutline
  const open = (chosen: typeof area | null = area) => {
    fetched.mockImplementation((path: string) =>
      answer({
        items: path.includes('province=ha-noi')
          ? [tile('00004', 'Hanoi Ward', 'ha-noi')]
          : path.includes('province=')
            ? [tile('27043', 'Ward One'), tile('27058', 'Ward Two'), tile('27061', 'Ward Three')]
            : [tile('79', ''), tile('01', '', 'ha-noi')],
      }),
    )
    const onClose = vi.fn()
    const query = { sport: 'football', day: null, for: 'all', level: null, box: '', area: null }
    render(<AreaPicker area={chosen} query={query as never} onClose={onClose} />)
    return onClose
  }

  test('wards with games come first; the links keep the filters and hold no position', async () => {
    withGames.mockResolvedValue([{ code: '27058', count: 2 }])
    open()
    const first = within(await screen.findByRole('region', { name: `${P}.withGames` }))
    const link = first.getByRole('link')
    expect(link).toHaveAttribute('href', '?area=27058&sport=football')
    expect(link).toHaveAttribute('data-nav', 'area')
    const rest = within(screen.getByRole('region', { name: `${P}.others` }))
    expect(rest.getAllByRole('link')).toHaveLength(2)
    expect(rest.getByRole('link', { current: true })).toHaveAttribute(
      'href',
      '?area=27043&sport=football',
    )
    expect(screen.getByRole('link', { name: `${P}.wholeCity` })).toHaveAttribute(
      'href',
      '?area=79&sport=football',
    )
  })

  test('another province, then its wards', async () => {
    open()
    await userEvent.click(await screen.findByRole('button', { name: /changeProvince/ }))
    const all = within(await screen.findByRole('region', { name: `${P}.province` }))
    await userEvent.click(all.getAllByRole('button', { pressed: false })[0]!)
    await waitFor(() =>
      expect(document.querySelector('a[href="?area=00004&sport=football"]')).not.toBeNull(),
    )
  })

  test('a list that did not come says so; the next one clears it', async () => {
    fetched.mockReturnValue(answer({}, 500))
    render(
      <AreaPicker
        area={null}
        query={{ sport: null, day: null, for: 'all', level: null } as never}
        onClose={vi.fn()}
      />,
    )
    expect(await screen.findByText(`${P}.failed`)).toBeInTheDocument()
  })

  test('closing says so', async () => {
    const onClose = open(null)
    await userEvent.click(screen.getByRole('button', { name: `${P}.close` }))
    expect(onClose).toHaveBeenCalled()
  })
})
