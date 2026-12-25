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

const { copy, ui, areas, levels, levelHints, cities } = en.Landing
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
  days: DAYS.map((key) => ({ key, label: key, short: key, word: key })),
  levels: LEVELS.map(({ id }) => ({ id, label: levels[id], hint: levelHints[id] })),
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
/** Opens the sheet a part of the card leads to, by the part's name. */
const open = (part: string) => {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${part}(: |$)`) }))
  return screen.getByRole('dialog')
}
const pick = async (part: string, name: string | RegExp) => {
  const link = within(open(part)).getByRole('link', { name })
  await act(async () => void fireEvent.click(link))
}

// The cards are a chunk of their own: import it first, so no test waits for a slow machine to.
beforeAll(async () => void (await import('@/components/landing/Answers')))
beforeEach(() => {
  // jsdom has the element without its methods.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false
  }
  replace.mockReset()
  history.replaceState(null, '', '/en')
})

test('every choice is a link that says the whole choice, so it works without JavaScript', () => {
  render(<Finder {...props({ choices: { ...NO_CHOICES, sport: 'tennis', level: 2 } })} />)
  const sports = open(ui.partSport)
  const link = (name: string | RegExp) => within(sports).getByRole('link', { name })
  expect(link('Football')).toHaveAttribute('href', '/en?sport=football&level=2')
  expect(link(/^Tennis/)).toHaveAttribute('aria-current', 'true')
  // Every answer can be taken back.
  expect(link(ui.allSports)).toHaveAttribute('href', '/en?level=2')
  sports.removeAttribute('open')
  fireEvent.click(screen.getByRole('button', { name: ui.where }))
  expect(
    within(screen.getByRole('dialog')).getByRole('link', { name: 'District 7' }),
  ).toHaveAttribute('href', '/en?sport=tennis&area=quan-7&level=2')
})

test('a choice answers in place: the game, the address, the cards and the way to join', async () => {
  render(<Finder {...props()} />)
  expect(answer()).toHaveAttribute('data-answer', 'a')
  await pick(ui.partSport, 'Tennis')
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
  await pick(ui.partSport, 'Tennis')
  await pick(ui.partDay, new RegExp(DAYS[0]!))
  expect(answer()).toHaveAttribute('data-answer', 'b')
  // The day once, the venue, and that it is not the day they asked for.
  expect(answer()).toHaveTextContent('Tomorrow')
  expect(answer().textContent!.match(/tomorrow/gi)).toHaveLength(1)
  expect(answer()).toHaveTextContent('Pitch b')
  expect(answer()).toHaveTextContent(copy.notDayHere)
  expect(await screen.findByRole('heading', { name: copy.none })).toBeInTheDocument()
})

test('the answer names an area once: after the venue, or in what differs', async () => {
  const far = { at: null, area: 'phu-nhuan', district: areas['phu-nhuan'] }
  render(<Finder {...props({ games: [game('a', far)] })} />)
  const times = () => answer().textContent!.split(areas['phu-nhuan']).length - 1
  expect(times()).toBe(1)
  await pick(ui.where, areas['quan-7'])
  expect(answer()).toHaveTextContent(copy.notArea.replace('{area}', areas['phu-nhuan']))
  expect(times()).toBe(1)
})

test('on a Saturday the weekend is one answer beside today and tomorrow', async () => {
  const days = ['2026-12-26', '2026-12-27', '2026-12-28'].map((key) => ({
    key,
    label: `Full ${key}`,
    short: key,
    word: `Word ${key}`,
  }))
  render(<Finder {...props({ days })} />)
  await pick(ui.partDay, new RegExp(`^${ui.weekend}`))
  expect(location.search).toBe('?days=2026-12-26,2026-12-27')
  expect(
    screen.getByRole('button', { name: new RegExp(`^${ui.partDay}: ${ui.weekend}`) }),
  ).toHaveTextContent('26\u201327')
})

test('the card says what was chosen, and its three parts open their sheets', async () => {
  const days = ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29'].map(
    (key) => ({ key, label: `Full ${key}`, short: key, word: `Word ${key}` }),
  )
  const { container } = render(<Finder {...props({ days })} />)
  const part = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}: `) })
  const force = () => container.querySelector<HTMLElement>('.pick .force')!
  expect(part(ui.partSport)).toHaveAccessibleName(`${ui.partSport}: ${ui.allSports}`)
  expect(part(ui.partLevel)).toHaveAccessibleName(`${ui.partLevel}: ${ui.allLevels}`)
  expect(part(ui.partDay)).toHaveAccessibleName(`${ui.partDay}: ${ui.allDays}`)
  // Three balls when any sport will do, and no level drawn.
  expect(force().querySelectorAll('.force-pic')).toHaveLength(3)
  expect(force()).toHaveAttribute('data-level', '0')

  const sheet = open(ui.partSport)
  expect(within(sheet).getAllByRole('link')).toHaveLength(9)
  await act(async () => void fireEvent.click(within(sheet).getByRole('link', { name: 'Tennis' })))
  expect(sheet).not.toHaveAttribute('open')
  expect(part(ui.partSport)).toHaveAccessibleName(`${ui.partSport}: Tennis`)
  expect(force().querySelectorAll('.force-pic')).toHaveLength(1)

  await pick(ui.partLevel, new RegExp(`^${levels[4]}.*${levelHints[4]}$`))
  expect(part(ui.partLevel)).toHaveAccessibleName(`${ui.partLevel}: ${levels[4]}`)
  expect(force()).toHaveAttribute('data-level', '4')

  await pick(ui.partDay, new RegExp(`^${ui.weekend}`))
  expect(location.search).toBe('?sport=tennis&days=2026-12-26,2026-12-27&level=4')
  expect(part(ui.partDay)).toHaveTextContent('26\u201327')
  expect(part(ui.partDay)).toHaveAccessibleName(
    `${ui.partDay}: ${ui.weekend} , Full 2026-12-26, Full 2026-12-27`,
  )
  // Other days can be several: their sheet stays. A day without games says so, but not on screen.
  await pick(ui.partDay, /^Word 2026-12-28/)
  const daySheet = screen.getByRole('dialog')
  const free = within(daySheet).getByRole('link', { name: /^Word 2026-12-29/ })
  expect(free).toHaveAccessibleName(`Word 2026-12-29 , Full 2026-12-29, ${ui.dayFree}`)
  await act(async () => void fireEvent.click(free))
  expect(location.search).toBe('?sport=tennis&days=2026-12-28,2026-12-29&level=4')
  await act(
    async () => void fireEvent.click(within(daySheet).getByRole('link', { name: ui.allDays })),
  )
  expect(daySheet).not.toHaveAttribute('open')
  expect(location.search).toBe('?sport=tennis&level=4')
})

test('a list that was cut never says "none", and asks the server for the sport', async () => {
  const until = '2026-12-25T16:00:00.000Z'
  render(<Finder {...props({ until, cutAt: until, games: [game('a')] })} />)
  const days = open(ui.partDay)
  expect(within(days).getByRole('link', { name: new RegExp(DAYS[1]!) })).not.toHaveTextContent(
    ui.dayFree,
  )
  days.removeAttribute('open')
  await pick(ui.partSport, 'Tennis')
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
  expect(screen.getByRole('link', { name: areas['da-nang'] })).toHaveAttribute(
    'href',
    '/en?area=da-nang',
  )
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
