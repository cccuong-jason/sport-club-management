import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { Finder } from '@/components/landing/Finder'
import type { GameView } from '@/components/landing/view'
import { AREAS } from '@/lib/cities'
import { CITY_SHAPES } from '@/lib/city-shapes'
import { FINDER_SPORTS, LEVELS, NO_CHOICES } from '@/lib/finder'
import en from '@/messages/en.json'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))

const { copy, ui, areas, levels, cities } = en.Landing
const DAYS = ['2026-12-25', '2026-12-26']

const game = (id: string, over: Partial<GameView> = {}): GameView => ({
  id,
  sport: 'football',
  sportName: 'Football',
  startsAt: '2026-12-25T12:00:00.000Z',
  day: DAYS[0]!,
  levelMin: 2,
  levelMax: 3,
  at: { lat: 10.8, lng: 106.68 },
  area: 'phu-nhuan',
  city: 'ho-chi-minh-city',
  time: '19:00',
  when: 'Tonight',
  whenInside: 'tonight',
  title: `Title ${id}`,
  venue: `Pitch ${id}`,
  district: 'Phu Nhuan',
  taken: 3,
  capacity: 10,
  asks: false,
  level: { kind: 'range', label: '2-3', say: 'Levels 2 to 3' },
  facts: [],
  label: `Game ${id}`,
  ...over,
})

type Props = ComponentProps<typeof Finder>
const { box, width, height } = CITY_SHAPES['ho-chi-minh-city']
const props = (over: Partial<Props> = {}): Props => ({
  locale: 'en',
  title: 'Title',
  lead: 'Lead',
  choices: NO_CHOICES,
  city: 'ho-chi-minh-city',
  drawn: { box, width, height, drawing: <path data-shape="quan-7" />, label: 'HCMC' },
  cities: [
    { id: 'ho-chi-minh-city', label: cities['ho-chi-minh-city'] },
    { id: 'ha-noi', label: cities['ha-noi'] },
    { id: 'elsewhere', label: cities.elsewhere },
  ],
  boxes: [{ id: 'ho-chi-minh-city', box }],
  games: [
    game('a'),
    game('b', {
      sport: 'tennis',
      sportName: 'Tennis',
      day: DAYS[1],
      asks: true,
      when: 'Tomorrow',
      whenInside: 'tomorrow',
    }),
  ],
  until: null,
  cutAt: null,
  failed: false,
  sports: FINDER_SPORTS.map((id) => ({ id, label: en.Sports[id] })),
  days: DAYS.map((key) => ({ key, label: key, short: key })),
  levels: LEVELS.map(({ id }) => ({ id, label: levels[id], figure: null })),
  areas: AREAS.map((a) => ({ ...a, label: areas[a.id as keyof typeof areas] })),
  copy,
  ui,
  kit: { stand: null, run: null },
  line: null,
  opener: null,
  children: <p>first cards</p>,
  ...over,
})
const answer = () => screen.getByRole('region', { name: ui.answer })
const link = (name: string | RegExp) => screen.getAllByRole('link', { name })[0]!

// The cards are a chunk of their own: import it first, so no test waits for a slow machine to.
beforeAll(async () => void (await import('@/components/landing/Answers')))
beforeEach(() => {
  replace.mockReset()
  history.replaceState(null, '', '/en')
})

test('every choice is a link that says the whole choice, so it works without JavaScript', () => {
  render(<Finder {...props({ choices: { ...NO_CHOICES, sport: 'tennis', level: 2 } })} />)
  expect(link('Football')).toHaveAttribute('href', '/en?sport=football&level=2')
  // Pressing a choice again takes it off.
  expect(link(/^Tennis/)).toHaveAttribute('href', '/en?level=2')
  expect(link(/^Tennis/)).toHaveAttribute('aria-current', 'true')
  expect(link('District 7')).toHaveAttribute('href', '/en?sport=tennis&area=quan-7&level=2')
})

test('a choice answers in place: the game, the address, the cards and the way to join', async () => {
  render(<Finder {...props()} />)
  expect(answer()).toHaveAttribute('data-answer', 'a')
  await act(async () => void fireEvent.click(link('Tennis')))
  expect(answer()).toHaveAttribute('data-answer', 'b')
  expect(location.search).toBe('?sport=tennis')
  expect(replace).not.toHaveBeenCalled()
  const join = within(answer()).getByRole('link')
  // This host answers requests, and what was chosen goes along.
  expect(join).toHaveTextContent(copy.joinAsk)
  expect(join).toHaveAttribute(
    'href',
    `/en/sign-up?redirect_url=${encodeURIComponent('/en/games/b?sport=tennis')}`,
  )
  await waitFor(() => expect(screen.queryByText('first cards')).toBeNull())
  expect(screen.getByRole('heading', { name: copy.fitOne })).toBeInTheDocument()
})

test('nothing suits: the nearest one, and what differs, in words', async () => {
  render(<Finder {...props()} />)
  await act(async () => void fireEvent.click(link('Tennis')))
  await act(async () => void fireEvent.click(link(new RegExp(DAYS[0]!))))
  expect(answer()).toHaveAttribute('data-answer', 'b')
  expect(answer()).toHaveTextContent('Another day: tomorrow')
  expect(await screen.findByRole('heading', { name: copy.none })).toBeInTheDocument()
})

test('each question offers a few answers, and the rest behind one word', async () => {
  const days = ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'].map((key) => ({
    key,
    label: `Full ${key}`,
    short: key,
  }))
  render(<Finder {...props({ days })} />)
  const sports = screen.getByRole('navigation', { name: ui.sports })
  const more = sports.querySelector('details')!
  expect(sports.querySelectorAll(':scope > ul a')).toHaveLength(4)
  expect(more.querySelectorAll('a')).toHaveLength(4)
  more.open = true
  await act(async () => void fireEvent.click(within(more).getByText('Tennis')))
  // The chosen one comes out of the list, which closes.
  expect(more.open).toBe(false)
  expect(sports.querySelector(':scope > ul [aria-current]')).toHaveTextContent('Tennis')

  const when = screen.getByRole('navigation', { name: ui.days })
  await act(async () => void fireEvent.click(within(when).getByText(ui.weekend)))
  expect(location.search).toBe('?sport=tennis&days=2026-12-26,2026-12-27')
  // A day without games says so, but not on the screen.
  const free = [...when.querySelectorAll('details a[data-free]')].at(-1)!
  expect(free).toHaveAccessibleName(`2026-12-28 , Full 2026-12-28, ${ui.dayFree}`)
  await act(async () => void fireEvent.click(free))
  expect(location.search).toBe('?sport=tennis&days=2026-12-28')
  expect(when.querySelector('summary')).toHaveTextContent('2026-12-28')
})

test('a list that was cut never says "none", and asks the server for the sport', async () => {
  const until = '2026-12-25T16:00:00.000Z'
  render(<Finder {...props({ until, cutAt: until, games: [game('a')] })} />)
  expect(link(new RegExp(DAYS[1]!))).not.toHaveTextContent(ui.dayFree)
  await act(async () => void fireEvent.click(link('Tennis')))
  expect(replace).toHaveBeenCalledWith('/en?sport=tennis', { scroll: false })
  expect(await screen.findByRole('heading', { name: copy.nonePartial })).toBeInTheDocument()
})

test('no games: the question on the map, and a first game filled in from the choices', () => {
  render(
    <Finder
      {...props({ games: [], choices: { ...NO_CHOICES, sport: 'tennis', days: [DAYS[1]!] } })}
    />,
  )
  expect(document.querySelector('.map-ask')).toHaveTextContent(ui.askWhere)
  expect(within(answer()).getByRole('link', { name: copy.openFirst })).toHaveAttribute(
    'href',
    `/en/sign-up?redirect_url=${encodeURIComponent('/en/games/new?sport=tennis&date=2026-12-26')}`,
  )
  expect(screen.queryByText(ui.knowTitle)).toBeNull()
})

test('a place we have no drawing of has cards and no map', () => {
  const { container } = render(<Finder {...props({ city: 'elsewhere', drawn: null })} />)
  expect(container.querySelector('.city-map')).toBeNull()
  expect(link(areas['da-nang'])).toHaveAttribute('href', '/en?area=da-nang')
  expect(screen.queryByText(ui.credit)).toBeNull()
})

test('the position is asked for on a press, and never goes into the address', async () => {
  const getCurrentPosition = vi.fn((ok: PositionCallback) =>
    ok({ coords: { latitude: 10.80123, longitude: 106.68123 } } as GeolocationPosition),
  )
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition },
  })
  render(<Finder {...props()} />)
  expect(getCurrentPosition).not.toHaveBeenCalled()
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: ui.nearMe })))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: ui.nearMe })).toHaveAttribute('aria-pressed', 'true'),
  )
  expect(location.search).toBe('')
  expect(replace).not.toHaveBeenCalled()
  expect(document.body.innerHTML).not.toContain('10.801')
})
