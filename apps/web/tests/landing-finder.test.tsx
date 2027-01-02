import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { Finder } from '@/components/landing/Finder'
import type { GameView } from '@/components/landing/view'
import { AREAS } from '@/lib/cities'
import { FINDER_SPORTS, NO_CHOICES } from '@/lib/finder'
import en from '@/messages/en.json'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))

// What moves needs a real browser (e2e/landing.spec.ts) and sets up no timers here.
vi.mock('@/components/landing/use-effects', async (original) => ({
  ...(await original<object>()),
  useEffects: () => ({ current: { current: null }, moving: false }),
}))

const { copy, ui, areas, levels, cities } = en.Landing
const DAYS = ['2026-12-25', '2026-12-26']
const daysOf = (...keys: string[]) =>
  keys.map((key) => ({ key, label: `Full ${key}`, short: `Short ${key}`, top: 'Fri' }))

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
  district: 'Phu Nhuan',
  left: 7,
  asks: false,
  ...over,
})

type Props = ComponentProps<typeof Finder>
const PROVINCES = [
  {
    id: '48',
    province: 'da-nang',
    city: 'elsewhere' as const,
    lat: 16,
    lng: 108,
    label: 'Da Nang',
  },
  { id: '01', province: 'ha-noi', city: 'ha-noi' as const, lat: 21, lng: 105.8, label: 'Ha Noi' },
  {
    id: '79',
    province: 'ho-chi-minh-city',
    city: 'ho-chi-minh-city' as const,
    lat: 10.8,
    lng: 106.7,
    label: 'Ho Chi Minh City',
  },
]
const props = (over: Partial<Props> = {}): Props => ({
  locale: 'en',
  title: 'One\ntwo',
  lead: 'Lead',
  choices: NO_CHOICES,
  city: 'ho-chi-minh-city',
  cities: [
    { id: 'ho-chi-minh-city', label: cities['ho-chi-minh-city'] },
    { id: 'ha-noi', label: cities['ha-noi'] },
    { id: 'elsewhere', label: cities.elsewhere },
  ],
  provinces: PROVINCES,
  games: [
    game('a'),
    game('b', {
      sport: 'tennis',
      sportName: 'Tennis',
      day: DAYS[1],
      startsAt: '2026-12-26T12:00:00.000Z',
      time: '19:30',
      left: 1,
      asks: true,
      when: 'Tomorrow',
    }),
  ],
  until: null,
  cutAt: null,
  read: [],
  failed: false,
  sports: Object.fromEntries(FINDER_SPORTS.map((id) => [id, en.Sports[id]])),
  days: daysOf(...DAYS),
  week: 7,
  levels,
  areas: AREAS.map((a) => ({ ...a, label: areas[a.id as keyof typeof areas] })),
  copy,
  ui,
  sportsTitle: 'Sports',
  sportsBody: 'Body',
  ...over,
})
const city = () => document.getElementById('city')!
const count = () => city().querySelector('[data-count]')?.textContent ?? null
const card = () => city().querySelector<HTMLElement>('[data-show]')
const part = (name: 'sport' | 'day' | 'area' | 'level') =>
  document.querySelector<HTMLDetailsElement>(`[data-part='${name}']`)!
const said = (name: 'sport' | 'day' | 'area' | 'level') =>
  part(name).querySelector('strong')!.textContent
const answerLink = (name: 'sport' | 'day' | 'area' | 'level', text: string | RegExp) =>
  within(part(name)).getByRole('link', { name: text, hidden: true })
const pick = async (name: 'sport' | 'day' | 'area' | 'level', text: string | RegExp) => {
  part(name).open = true
  const link = answerLink(name, text)
  await act(async () => void fireEvent.click(link))
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  replace.mockReset()
  history.replaceState(null, '', '/en')
})

test('every choice is a link that says the whole choice, so it works without JavaScript', () => {
  render(<Finder {...props({ choices: { ...NO_CHOICES, sport: 'tennis', level: 2 } })} />)
  expect(answerLink('sport', 'Football')).toHaveAttribute('href', '/en?sport=football&level=2')
  expect(answerLink('sport', /^Tennis/)).toHaveAttribute('aria-current', 'true')
  // Every answer can be taken back.
  expect(answerLink('sport', ui.allSports)).toHaveAttribute('href', '/en?level=2')
  expect(answerLink('area', 'Da Nang')).toHaveAttribute('href', '/en?sport=tennis&area=48&level=2')
  // The city the page opened on is its province.
  expect(answerLink('area', /^Ho Chi Minh City/)).toHaveAttribute('aria-current', 'true')
  expect(said('level')).toBe(levels[2])
  expect(answerLink('level', levels[4])).toHaveAttribute('href', '/en?sport=tennis&level=4')
  expect(answerLink('level', ui.allLevel)).toHaveAttribute('href', '/en?sport=tennis')
  // The list says it too, and can drop it.
  expect(city()).toHaveTextContent(ui.level.replace('{level}', levels[2]))
  expect(within(city()).getByRole('link', { name: ui.allLevels })).toHaveAttribute(
    'href',
    '/en?sport=tennis',
  )
})

test('a choice answers in place: the number, the courts, the card and the way to join', async () => {
  render(<Finder {...props()} />)
  expect(count()).toBe('2')
  expect(city().querySelectorAll('.lp-court[data-lit]')).toHaveLength(2)
  // The soonest game first, its area and places in words.
  expect(card()).toHaveTextContent('19:00')
  expect(card()).toHaveTextContent(areas['phu-nhuan'])
  expect(card()).toHaveTextContent('7 places left')
  await pick('sport', 'Tennis')
  expect(part('sport')).not.toHaveAttribute('open')
  expect(said('sport')).toBe('Tennis')
  expect(count()).toBe('1')
  expect(city().querySelectorAll('.lp-court[data-lit]')).toHaveLength(1)
  expect(location.search).toBe('?sport=tennis')
  expect(replace).not.toHaveBeenCalled()
  // This host answers requests, and what was chosen goes along.
  const join = within(card()!).getByRole('link')
  expect(join).toHaveTextContent(copy.joinAsk)
  expect(card()).toHaveTextContent(ui.leftOne)
  expect(join).toHaveAttribute(
    'href',
    `/en/sign-up?redirect_url=${encodeURIComponent('/en/games/b?sport=tennis')}`,
  )
})

test('a press on a lit ball shows its game; an unlit one is only a picture', () => {
  render(<Finder {...props()} />)
  const courts = within(city()).getByRole('group', { name: ui.courts })
  const balls = within(courts).getAllByRole('button')
  expect(balls).toHaveLength(2)
  const tennis = within(courts).getByRole('button', { name: /^Tennis, 19:30, Tomorrow/ })
  expect(tennis).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(tennis)
  expect(tennis).toHaveAttribute('aria-expanded', 'true')
  expect(card()).toHaveTextContent('19:30')
  expect(city().querySelectorAll('[data-show]')).toHaveLength(1)
})

test('a card names nobody, and says when no area was given', () => {
  const nowhere = { at: null, area: null, district: null }
  render(<Finder {...props({ games: [game('a', nowhere)] })} />)
  expect(card()).toHaveTextContent(copy.notPlace)
  // What a card may know at all: no host, no note, no venue.
  expect(Object.keys(game('a')).sort()).toEqual(
    'area asks at city day district id left levelMax levelMin sport sportName startsAt time when'.split(
      ' ',
    ),
  )
})

test('more games than courts: the number is whole and a link shows them all', async () => {
  const games = ['a', 'b', 'c'].map((id) => game(id))
  render(<Finder {...props({ games })} />)
  expect(count()).toBe('3')
  expect(city().querySelectorAll('.lp-court[data-lit]')).toHaveLength(2)
  const all = within(city()).getByRole('link', { name: ui.seeAll })
  expect(all).not.toHaveAttribute('data-tall')
  await pick('sport', 'Football')
  expect(new URL(all.getAttribute('href')!, 'http://h').searchParams.get('redirect_url')).toBe(
    '/en/welcome?sport=football&to=games',
  )
})

test('two football games: only the phone, with one football court, needs the link to all', () => {
  render(<Finder {...props({ games: [game('a'), game('b')] })} />)
  expect(within(city()).getByRole('link', { name: ui.seeAll })).toHaveAttribute('data-tall', 'true')
})

test('no game for a choice: words say so, never a zero, and the way on is a game of their own, filled in', async () => {
  render(<Finder {...props()} />)
  await pick('sport', 'Tennis')
  await pick('day', new RegExp(`Full ${DAYS[0]}`))
  expect(count()).toBeNull()
  expect(screen.getByRole('heading', { name: ui.noneYet })).toBeInTheDocument()
  expect(city()).toHaveAttribute('data-state', 'none')
  expect(card()).toBeNull()
  expect(within(city()).getByRole('link', { name: ui.create })).toHaveAttribute(
    'href',
    `/en/sign-in?redirect_url=${encodeURIComponent('/en/games/new?sport=tennis&date=2026-12-25')}`,
  )
})

test('games that did not load are never told as zero', () => {
  render(<Finder {...props({ games: [], failed: true })} />)
  expect(city()).toHaveAttribute('data-state', 'failed')
  expect(count()).toBeNull()
  expect(screen.getByRole('heading', { name: ui.failed })).toBeInTheDocument()
  expect(within(city()).getByRole('link', { name: ui.retry })).toHaveAttribute('href', '/en#city')
  // Nor does a day say that it has none.
  expect(part('day')).not.toHaveTextContent(ui.dayFree)
})

test('a level answers in place, and goes along to the game', async () => {
  const games = [game('a'), game('b', { levelMin: 4, levelMax: 5 })]
  render(<Finder {...props({ games })} />)
  expect(count()).toBe('2')
  await pick('level', levels[4])
  expect(said('level')).toBe(levels[4])
  expect(part('level')).not.toHaveAttribute('open')
  expect(count()).toBe('1')
  expect(location.search).toBe('?level=4')
  expect(within(card()!).getByRole('link')).toHaveAttribute(
    'href',
    `/en/sign-up?redirect_url=${encodeURIComponent('/en/games/b?level=4')}`,
  )
  await pick('level', ui.allLevel)
  expect(count()).toBe('2')
  expect(location.search).toBe('')
})

test('the calendar comes when its question is opened: several days, and only days there are', async () => {
  const days = daysOf(...Array.from({ length: 31 }, (_, i) => `2026-12-${10 + i}`).slice(0, 22))
  render(<Finder {...props({ days })} />)
  expect(document.querySelector('.lp-month')).toBeNull()
  part('day').open = true
  fireEvent.focusIn(part('day').querySelector('summary')!)
  await waitFor(() => expect(document.querySelector('.lp-month')).toBeInTheDocument())
  const sheet = () => within(document.querySelector<HTMLElement>('.lp-month')!)
  const day = (key: string) => sheet().getByRole('button', { name: new RegExp(`^Full ${key}`) })
  // Monday first: December 2026 starts on a Tuesday. What is over is no button.
  expect(document.querySelectorAll('.lp-month tbody tr:first-child td')[0]).toBeEmptyDOMElement()
  expect(sheet().getAllByRole('button', { name: /^Full/ })).toHaveLength(22)
  expect(day('2026-12-10')).toHaveAttribute('data-today')
  // A day with a game shows its ball and says so.
  expect(day(DAYS[0]!)).toHaveAccessibleName(`Full ${DAYS[0]}, ${ui.dayBusy}`)
  expect(day('2026-12-12')).toHaveAccessibleName(`Full 2026-12-12, ${ui.dayFree}`)
  fireEvent.click(day('2026-12-29'))
  fireEvent.click(day(DAYS[0]!))
  expect(part('day')).toHaveAttribute('open')
  expect(said('day')).toBe('25, 29')
  expect(location.search).toBe(`?days=${DAYS[0]},2026-12-29`)
  expect(day(DAYS[0]!)).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(day('2026-12-29'))
  expect(said('day')).toBe(`Short ${DAYS[0]}`)
  // One stop for the Tab key, the arrows walk.
  day(DAYS[0]!).focus()
  fireEvent.keyDown(day(DAYS[0]!), { key: 'ArrowDown' })
  expect(day('2026-12-25')).toHaveAttribute('tabindex', '0')
  fireEvent.click(sheet().getByRole('button', { name: ui.done }))
  expect(part('day')).not.toHaveAttribute('open')
})

test('the day: a week to pick without the calendar, several from an address, the number on the shirts', async () => {
  const week = daysOf(...Array.from({ length: 7 }, (_, i) => `2026-12-${25 + i}`))
  const far = daysOf('2027-01-20')
  const view = render(
    <Finder
      {...props({ days: [...week, ...far], choices: { ...NO_CHOICES, days: ['2027-01-20'] } })}
    />,
  )
  expect(said('day')).toBe('Short 2027-01-20')
  expect(within(part('day')).getAllByRole('link', { hidden: true })).toHaveLength(11)
  const digits = () => view.container.querySelectorAll('.lp-number path')
  expect(digits()).toHaveLength(4)
  // A day without a game can still be asked for, and says it.
  expect(answerLink('day', /Full 2026-12-27/)).toHaveAccessibleName(
    `Full 2026-12-27, ${ui.dayFree}`,
  )
  await pick('day', ui.allDays)
  expect(said('day')).toBe(ui.allDays)
  expect(digits()).toHaveLength(2)
  view.unmount()
  for (const [days, text] of [
    [['2026-12-26', '2026-12-27'], ui.weekend],
    [['2026-12-25', '2026-12-29'], '25, 29'],
  ] as const) {
    const other = render(
      <Finder {...props({ days: week, choices: { ...NO_CHOICES, days: [...days] } })} />,
    )
    expect(said('day')).toBe(text)
    other.unmount()
  }
})

test('a list that was cut never says "none", and asks the server for the day or the sport', async () => {
  const until = { at: '2026-12-25T16:00:00.000Z', label: 'Friday' }
  const cut = { until, cutAt: until, games: [game('a')] }
  const { rerender } = render(<Finder {...props(cut)} />)
  // What is known is a lower bound.
  expect(count()).toBe('1+')
  expect(answerLink('day', new RegExp(`Full ${DAYS[1]}`))).not.toHaveTextContent(ui.dayFree)
  await pick('day', new RegExp(`Full ${DAYS[1]}`))
  expect(replace).toHaveBeenCalledWith(`/en?days=${DAYS[1]}`, { scroll: false })
  expect(count()).toBeNull()
  expect(screen.getByRole('heading', { name: ui.noneYet })).toBeInTheDocument()
  expect(city()).toHaveTextContent(ui.lookedTo.replace('{day}', 'Friday'))

  // Read, and nothing there: nothing is asked twice.
  replace.mockReset()
  const answered = { ...NO_CHOICES, days: [DAYS[1]!] }
  rerender(<Finder {...props({ ...cut, choices: answered, read: [DAYS[1]!] })} />)
  expect(city()).not.toHaveTextContent('Friday')
  // The calendar is there by now: off, and on again.
  await waitFor(() => expect(document.querySelector('.lp-month')).toBeInTheDocument())
  for (const left of ['', `?days=${DAYS[1]}`]) {
    fireEvent.click(
      within(part('day')).getByRole('button', {
        name: new RegExp(`Full ${DAYS[1]}`),
        hidden: true,
      }),
    )
    expect(location.search).toBe(left)
  }
  expect(replace).not.toHaveBeenCalled()
  await pick('sport', 'Tennis')
  expect(replace).toHaveBeenCalledWith(`/en?sport=tennis&days=${DAYS[1]}`, { scroll: false })
})

test('a link of before still opens its area or its city', () => {
  const { unmount } = render(
    <Finder {...props({ choices: { ...NO_CHOICES, area: 'quan-7', city: 'ho-chi-minh-city' } })} />,
  )
  expect(said('area')).toBe(areas['quan-7'])
  unmount()
  render(<Finder {...props({ choices: { ...NO_CHOICES, city: 'ha-noi' }, city: 'ha-noi' })} />)
  expect(said('area')).toBe(cities['ha-noi'])
  // No game in the whole city: other words, and as large as a number's.
  expect(count()).toBeNull()
  const none = screen.getByRole('heading', { name: ui.none })
  expect(none).not.toHaveAttribute('data-words')
  expect(within(city()).getByRole('link', { name: ui.create })).toBeInTheDocument()
})

describe('the areas', () => {
  const unit = (code: string, name: string, kind = 'ward') => ({
    code,
    kind,
    name,
    provinceId: 'da-nang',
    frame: { minLat: 16, minLng: 108, maxLat: 16.1, maxLng: 108.1 },
    mark: null,
  })
  const wards = [unit('20200', 'Alpha'), unit('20300', 'Beta', 'commune'), unit('20400', 'Gamma')]
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) =>
        Response.json({
          items: path.includes('/search')
            ? [{ ...wards[1], former: 'Old Town' }]
            : path.includes('da-nang')
              ? wards
              : [],
        }),
      ),
    )
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }))
  })
  afterEach(() => vi.unstubAllGlobals())
  const placed = { at: { lat: 16.05, lng: 108.05 }, city: 'elsewhere' as const, area: null }
  const games = [
    game('a'),
    game('b', { ...placed, ward: '20400', province: '48', place: 'Gamma ward', left: 2 }),
  ]
  const open = async () => {
    await act(async () => {
      part('area').open = true
      fireEvent.focus(part('area'))
    })
    return within(part('area')).findByRole('combobox', { hidden: true })
  }
  const list = (name: string) =>
    [...part('area').querySelectorAll(`[data-list='${name}'] [role=option]`)].map((o) =>
      o.textContent!.trim(),
    )
  const press = (on: HTMLElement, ...keys: string[]) => {
    for (const key of keys) fireEvent.keyDown(on, { key })
  }

  test('a province, then its wards, by the keys alone; those with games stand first', async () => {
    render(<Finder {...props({ games })} />)
    const field = await open()
    expect(field).toHaveFocus()
    // A number only where there is a game.
    expect(list('provinces')).toEqual(['Da Nang 1 game', 'Ha Noi', 'Ho Chi Minh City'])
    press(field, 'Enter')
    await waitFor(() =>
      expect(list('wards')).toEqual([
        'All of Da Nang 1 game',
        'Gamma ward 1 game',
        'Alpha ward',
        'Beta commune',
      ]),
    )
    press(field, 'ArrowDown')
    const now = document.getElementById(field.getAttribute('aria-activedescendant')!)
    expect(now).toHaveTextContent('Gamma ward')
    press(field, 'ArrowLeft', 'ArrowRight', 'ArrowDown')
    await act(async () => press(field, 'Enter'))
    expect(part('area')).not.toHaveAttribute('open')
    expect(said('area')).toBe('Gamma ward')
    expect(location.search).toBe('?area=20400')
    expect(count()).toBe('1')
    expect(card()).toHaveTextContent('Gamma ward')
  })

  test('by a name of before; a place without a game says so, and where the nearest one is', async () => {
    render(<Finder {...props({ games })} />)
    const field = await open()
    fireEvent.change(field, { target: { value: 'old town' } })
    await waitFor(() => expect(list('found')).toHaveLength(1))
    expect(list('found')[0]).toContain(ui.areaFormer.replace('{name}', 'Old Town'))
    await act(async () => press(field, 'Enter'))
    await waitFor(() => expect(location.search).toBe('?area=20300'))
    expect(screen.getByRole('heading', { name: ui.noneHere })).toBeInTheDocument()
    expect(within(city()).getByRole('link', { name: ui.create }).getAttribute('href')).toContain(
      encodeURIComponent('area=20300'),
    )
    const near = within(city()).getByRole('link', { name: 'Gamma ward' })
    expect(near).toHaveAttribute('href', '/en?area=20400')
    await act(async () => void fireEvent.click(near))
    expect(count()).toBe('1')
  })

  test('a list that was cut asks the server for the area', async () => {
    const until = { at: '2026-12-26T00:00:00.000Z', label: 'Friday' }
    render(<Finder {...props({ games, cutAt: until, until })} />)
    await pick('area', /^Ha Noi/)
    expect(replace).toHaveBeenCalledWith('/en?area=01', { scroll: false })
    expect(screen.queryByRole('heading', { name: ui.noneHere })).toBeNull()
  })
})

test('Escape and a press outside close a question; Escape gives the focus back', () => {
  render(<Finder {...props()} />)
  part('sport').open = true
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(part('sport')).not.toHaveAttribute('open')
  expect(part('sport').querySelector('summary')).toHaveFocus()
  part('day').open = true
  // jsdom has no PointerEvent of its own.
  fireEvent(part('day'), new Event('pointerdown', { bubbles: true }))
  expect(part('day')).toHaveAttribute('open')
  fireEvent(city(), new Event('pointerdown', { bubbles: true }))
  expect(part('day')).not.toHaveAttribute('open')
})

test('the search and a sport panel lead to the city, and its heading is read next', async () => {
  render(<Finder {...props()} />)
  const search = screen.getByRole('link', { name: ui.search })
  expect(search).toHaveAttribute('href', '/en#city')
  fireEvent.click(search)
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
  expect(city().querySelector('h2')).toHaveFocus()
  const panels = screen.getByRole('region', { name: 'Sports' })
  expect(within(panels).getAllByRole('link')).toHaveLength(8)
  const tennis = within(panels).getByRole('link', { name: 'Tennis' })
  expect(tennis).toHaveAttribute('href', '/en?sport=tennis#city')
  await act(async () => void fireEvent.click(tennis))
  expect(said('sport')).toBe('Tennis')
  expect(count()).toBe('1')
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(2)
})

const position = (latitude: number, longitude: number) => {
  const getCurrentPosition = vi.fn((ok: PositionCallback) =>
    ok({ coords: { latitude, longitude } } as GeolocationPosition),
  )
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition },
  })
  return getCurrentPosition
}
const nearMe = () => screen.getByRole('button', { name: ui.nearMe, hidden: true })

test('the position is asked for on a press, and never goes into the address', async () => {
  const asked = position(10.80123, 106.68123)
  render(<Finder {...props()} />)
  part('area').open = true
  expect(asked).not.toHaveBeenCalled()
  await act(async () => void fireEvent.click(nearMe()))
  await waitFor(() => expect(nearMe()).toHaveAttribute('aria-pressed', 'true'))
  expect(said('area')).toBe(ui.nearMe)
  await waitFor(() => expect(part('area')).not.toHaveAttribute('open'))
  expect(location.search).toBe('')
  expect(replace).not.toHaveBeenCalled()
  expect(document.body.innerHTML).not.toContain('10.801')
})

test('a position anywhere in the country looks around it, and stays out of the address', async () => {
  position(16.05, 108.2)
  render(
    <Finder
      {...props({
        games: [
          game('a'),
          game('b', { at: { lat: 16.06, lng: 108.21 }, city: 'elsewhere', area: null }),
        ],
      })}
    />,
  )
  part('area').open = true
  await act(async () => void fireEvent.click(nearMe()))
  await waitFor(() => expect(part('area')).not.toHaveAttribute('open'))
  expect(count()).toBe('1')
  expect(location.search).toBe('')
})

test('no position: it says what to do instead', async () => {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (_: PositionCallback, no: PositionErrorCallback) =>
        no({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError),
    },
  })
  render(<Finder {...props()} />)
  part('area').open = true
  await act(async () => void fireEvent.click(nearMe()))
  await waitFor(() => expect(part('area')).toHaveTextContent(ui.denied))
  expect(nearMe()).toHaveAttribute('aria-pressed', 'false')
})
