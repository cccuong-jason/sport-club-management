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
const MONTHS = [
  { key: '2026-12', name: 'December 2026', short: 'December' },
  { key: '2027-01', name: 'January 2027', short: 'January' },
]
const daysOf = (...keys: string[]) =>
  keys.map((key) => ({ key, label: `Full ${key}`, short: key, word: `Word ${key}` }))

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
  title: `Title ${id}`,
  venue: `Pitch ${id}`,
  district: 'Phu Nhuan',
  taken: 3,
  capacity: 10,
  asks: false,
  level: { kind: 'range', label: '2-3', say: 'Levels 2 to 3' },
  levelWords: 'Casual to strong',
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
    }),
  ],
  until: null,
  cutAt: null,
  read: [],
  failed: false,
  sports: FINDER_SPORTS.map((id) => ({ id, label: en.Sports[id] })),
  days: daysOf(...DAYS),
  months: MONTHS,
  weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => ({ short: d, name: d })),
  calendar: <p>first calendar</p>,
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
  // The calendar's code comes with the first press.
  const link = await within(open(part)).findByRole('link', { name })
  await act(async () => void fireEvent.click(link))
}

// The cards are a chunk of their own: import it first, so no test waits for a slow machine to.
beforeAll(async () => void (await import('@/components/landing/late')))
beforeEach(() => {
  // jsdom has the element without its methods.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false
  }
  // jsdom does not scroll.
  Element.prototype.scrollTo ??= () => {}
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
  await pick(ui.partDay, new RegExp(`Full ${DAYS[0]}`))
  expect(answer()).toHaveAttribute('data-answer', 'b')
  // The day once, the venue, and that it is not the day they asked for.
  expect(answer()).toHaveTextContent('Tomorrow')
  expect(answer().textContent!.match(/tomorrow/gi)).toHaveLength(1)
  expect(answer()).toHaveTextContent('Pitch b')
  expect(answer()).toHaveTextContent(copy.notDay)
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
  const days = daysOf('2026-12-26', '2026-12-27', '2026-12-28')
  render(<Finder {...props({ days })} />)
  await pick(ui.partDay, new RegExp(`^${ui.weekend}`))
  expect(location.search).toBe('?days=2026-12-26,2026-12-27')
  expect(
    screen.getByRole('button', { name: new RegExp(`^${ui.partDay}: ${ui.weekend}`) }),
  ).toHaveTextContent('26\u201327')
})

/** The parts of the card by name; looked for in the card only, which a slow machine feels. */
const cardOf = (container: HTMLElement) => {
  const card = container.querySelector<HTMLElement>('.pick')!
  return {
    part: (name: string) => within(card).getByRole('button', { name: new RegExp(`^${name}: `) }),
    force: () => card.querySelector<HTMLElement>('.force')!,
  }
}
const WEEKEND_DAYS = daysOf(...DAYS, '2026-12-27', '2026-12-28', '2026-12-29')

test('the card says what was chosen: its sport and its level open their sheets', async () => {
  const { container } = render(<Finder {...props({ days: WEEKEND_DAYS })} />)
  const { part, force } = cardOf(container)
  const sport = part(ui.partSport)
  const level = part(ui.partLevel)
  expect(sport).toHaveAccessibleName(`${ui.partSport}: ${ui.allSports}`)
  expect(level).toHaveAccessibleName(`${ui.partLevel}: ${ui.allLevels}`)
  expect(part(ui.partDay)).toHaveAccessibleName(`${ui.partDay}: ${ui.allDays}`)
  // Three balls when any sport will do, and no level drawn.
  expect(force().querySelectorAll('.force-pic')).toHaveLength(3)
  expect(force()).toHaveAttribute('data-level', '0')

  const sheet = open(ui.partSport)
  expect(within(sheet).getAllByRole('link')).toHaveLength(9)
  await act(async () => void fireEvent.click(within(sheet).getByRole('link', { name: 'Tennis' })))
  expect(sheet).not.toHaveAttribute('open')
  expect(sport).toHaveAccessibleName(`${ui.partSport}: Tennis`)
  expect(force().querySelectorAll('.force-pic')).toHaveLength(1)

  await pick(ui.partLevel, new RegExp(`^${levels[4]}.*${levelHints[4]}$`))
  expect(level).toHaveAccessibleName(`${ui.partLevel}: ${levels[4]}`)
  expect(force()).toHaveAttribute('data-level', '4')
  expect(location.search).toBe('?sport=tennis&level=4')
})

test('the day on the card: the weekend, then several days in a sheet that stays open', async () => {
  const choices = { ...NO_CHOICES, sport: 'tennis' as const, level: 4 as const }
  const { container } = render(<Finder {...props({ days: WEEKEND_DAYS, choices })} />)
  const chosen = cardOf(container).part(ui.partDay)
  await pick(ui.partDay, new RegExp(`^${ui.weekend}`))
  expect(location.search).toBe('?sport=tennis&days=2026-12-26,2026-12-27&level=4')
  expect(chosen).toHaveTextContent('26\u201327')
  expect(chosen).toHaveAccessibleName(
    `${ui.partDay}: ${ui.weekend} , Full 2026-12-26, Full 2026-12-27`,
  )
  // In the calendar days can be several: a press adds one or takes it off, and the sheet stays.
  const daySheet = open(ui.partDay)
  const day = (key: string) =>
    within(daySheet).getByRole('link', { name: new RegExp(`Full ${key}`) })
  const press = (link: HTMLElement) => act(async () => void fireEvent.click(link))
  const saturday = day('2026-12-26')
  const tuesday = day('2026-12-29')
  expect(saturday).toHaveAttribute('aria-current', 'true')
  // No tennis game is of this level; a day without says so, but not on screen.
  expect(saturday).toHaveAccessibleName(`Full 2026-12-26, ${ui.dayFree} (${ui.chosen})`)
  expect(tuesday).toHaveAccessibleName(`Full 2026-12-29, ${ui.dayFree}`)
  await press(tuesday)
  await press(saturday)
  expect(daySheet).toHaveAttribute('open')
  expect(location.search).toBe('?sport=tennis&days=2026-12-27,2026-12-29&level=4')
  expect(chosen).toHaveTextContent('27, 29')
  await press(within(daySheet).getByRole('link', { name: ui.allDays }))
  expect(daySheet).not.toHaveAttribute('open')
  expect(location.search).toBe('?sport=tennis&level=4')
})

test('the calendar: whole months, only days in reach are links, and an arrow names the next one', async () => {
  const days = daysOf('2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02')
  const games = [game('a', { day: '2026-12-30' })]
  render(<Finder {...props({ days, games, choices: { ...NO_CHOICES, days: ['2027-01-02'] } })} />)
  expect(within(open(ui.partDay)).getByText('first calendar')).toBeInTheDocument()
  const [december, january] = await screen.findAllByRole('table')
  expect(december).toHaveAccessibleName('December 2026')
  expect(within(december!).getAllByRole('columnheader')).toHaveLength(7)
  expect(within(december!).getAllByRole('link')).toHaveLength(2)
  expect(within(december!).getByText('29').closest('a')).toBeNull()
  expect(within(january!).getAllByRole('link')).toHaveLength(2)
  // No way back before the first month or on after the last.
  expect(screen.queryByRole('link', { name: `${ui.prevMonth}, November 2026` })).toBeNull()
  expect(screen.getAllByRole('link', { name: new RegExp(`^${ui.nextMonth}`) })).toHaveLength(1)
  fireEvent.click(screen.getByRole('link', { name: `${ui.nextMonth}, January 2027` }))
  expect(screen.getByRole('heading', { name: 'January 2027' })).toHaveFocus()
  expect(location.hash).toBe('')
  // A day with a game shows its ball, and says it.
  expect(screen.getAllByRole('link', { name: new RegExp(ui.dayGame) })).toHaveLength(1)
  expect(within(december!).getAllByRole('presentation')).toHaveLength(1)
  // Two months never read as one.
  fireEvent.click(within(december!).getByRole('link', { name: /Full 2026-12-30/ }))
  expect(screen.getByRole('button', { name: new RegExp(`^${ui.partDay}`) })).toHaveTextContent(
    '30/12, 2/1',
  )
})

test('a list that was cut never says "none", and asks the server for the day or the sport', async () => {
  const until = '2026-12-25T16:00:00.000Z'
  const cut = { until, cutAt: until, games: [game('a')] }
  const { rerender } = render(<Finder {...props(cut)} />)
  const sheet = open(ui.partDay)
  const day = await within(sheet).findByRole('link', { name: new RegExp(`Full ${DAYS[1]}`) })
  expect(day).not.toHaveTextContent(ui.dayFree)
  await act(async () => void fireEvent.click(day))
  expect(replace).toHaveBeenCalledWith(`/en?days=${DAYS[1]}`, { scroll: false })
  expect(sheet).toHaveAttribute('open')
  expect(await screen.findByRole('heading', { name: copy.nonePartial })).toBeInTheDocument()

  // Until the server has answered, another press asks again instead of dropping the question.
  await act(
    async () =>
      void fireEvent.click(
        within(sheet).getByRole('link', { name: new RegExp(`Full ${DAYS[0]}`) }),
      ),
  )
  expect(replace).toHaveBeenLastCalledWith(`/en?days=${DAYS.join()}`, { scroll: false })
  // Read, and nothing there: now it may say so, and nothing is asked twice.
  replace.mockReset()
  const answered = { ...NO_CHOICES, days: DAYS }
  rerender(<Finder {...props({ ...cut, choices: answered, read: [DAYS[1]!] })} />)
  const told = within(sheet).getByRole('link', { name: new RegExp(`Full ${DAYS[1]}`) })
  expect(told).toHaveTextContent(ui.dayFree)
  await act(async () => void fireEvent.click(told))
  expect(replace).not.toHaveBeenCalled()

  sheet.removeAttribute('open')
  await pick(ui.partSport, 'Tennis')
  expect(replace).toHaveBeenCalledWith(`/en?sport=tennis&days=${DAYS[0]}`, { scroll: false })
})

test('a card says the day differs without its date a second time', async () => {
  render(<Finder {...props({ choices: { ...NO_CHOICES, sport: 'tennis' } })} />)
  await pick(ui.partDay, new RegExp(`Full ${DAYS[0]}`))
  const card = (await screen.findByRole('heading', { name: copy.none })).closest('section')!
  expect(within(card).getByText(copy.notDay)).toBeInTheDocument()
  expect(copy.notDay).not.toContain('{')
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
