import type { MeetingView } from '@scm/contract'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from 'react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { FlatMapProps } from '@/components/wards/FlatMap'

const map = vi.hoisted(() => ({ props: null as FlatMapProps | null }))
vi.mock('@/components/wards/FlatMap', () => ({
  default: (props: FlatMapProps) => {
    map.props = props
    return props.markers.map((m) => <div key={m.id}>{m.node}</div>)
  },
}))
const played = vi.hoisted(() => vi.fn())
vi.mock('@/app/[locale]/(main)/games/mine/map/actions', () => ({ playedGamesAction: played }))

const { MyMap } = await import('@/components/wards/MyMap')
const { MeetingPlanner } = await import('@/components/wards/MeetingPlanner')

/* "My map" and the meeting point (ADR 0077): everything the map does is in the lists too. */

const tile = (code: string, name: string, s: number, w: number) => ({
  code,
  kind: 'ward' as const,
  name,
  provinceId: 'ho-chi-minh-city' as const,
  frame: { minLat: s, minLng: w, maxLat: s + 0.02, maxLng: w + 0.02 },
  mark: { path: 'M0 0L98 0L98 100L0 100Z', width: 98, height: 100 },
})
const EAST = tile('27001', 'East', 10.8, 106.8)
const WEST = tile('27002', 'West', 10.8, 106.6)
const fetched = vi.fn()
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  map.props = null
  played.mockReset()
  meeting.mockReset()
  fetched.mockReset().mockImplementation((path: string, init?: RequestInit) => {
    if (path === '/api/map/meeting-points') return Promise.resolve(meeting(init))
    return Promise.resolve(json({ items: path.includes('province=') ? [EAST, WEST] : [] }))
  })
  vi.stubGlobal('fetch', fetched)
  Element.prototype.scrollIntoView = vi.fn()
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})
const meeting = vi.fn()

describe('my map', () => {
  const ward = (t: typeof EAST, games: number) => ({
    ...t,
    games,
    label: `Ward ${t.name}`,
    province: 'City',
  })
  const page = (over: Partial<Parameters<typeof MyMap>[0]> = {}) =>
    render(
      <MyMap
        wards={[ward(EAST, 4), ward(WEST, 1)]}
        games={7}
        withoutWard={2}
        home="ho-chi-minh-city"
        kind="ward"
        {...over}
      />,
    )

  test('fills the wards by games, and says those without a ward apart', async () => {
    page()
    await waitFor(() => expect(map.props?.land).toHaveLength(2))
    expect(map.props!.land.map((l) => [l.code, l.step])).toEqual([
      ['27001', 4],
      ['27002', 1],
    ])
    expect(screen.getByRole('region', { name: 'MyMap.without' })).toBeInTheDocument()
  })

  test('a ward shows its games from the list and from the map; the ward is in no address', async () => {
    played.mockResolvedValue({
      rows: [
        {
          key: 'game:1',
          sport: 'football',
          sportName: 'F',
          venue: 'Hall',
          date: 'd',
          href: '/games/1',
        },
        {
          key: 'match:2',
          sport: 'football',
          sportName: 'F',
          venue: 'Pitch',
          date: 'd',
          href: null,
        },
      ],
      more: false,
    })
    page()
    const east = screen.getByRole('button', { name: /Ward East/ })
    await userEvent.click(east)
    expect(played).toHaveBeenLastCalledWith('27001')
    expect(await screen.findByRole('link', { name: /Hall/ })).toHaveAttribute('href', '/games/1')
    // A club match has no page of its own here.
    expect(screen.queryByRole('link', { name: /Pitch/ })).toBeNull()
    expect(east).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(map.props).not.toBeNull())
    act(() => map.props!.onPick!({ lat: 10.81, lng: 106.61 }))
    expect(played).toHaveBeenLastCalledWith('27002')
    expect(fetched.mock.calls.flat().join()).not.toContain('27002')
  })

  test("says how much was played, under the page's own title", () => {
    page()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('MyMap.title')
    expect(screen.getByText('MyMap.lead')).toBeInTheDocument()
  })

  test('games in no known ward only: no sentence about wards', () => {
    page({ wards: [], games: 2 })
    expect(screen.queryByText('MyMap.lead')).toBeNull()
    expect(screen.getByRole('region', { name: 'MyMap.without' })).toBeInTheDocument()
  })

  test('games that do not load say so', async () => {
    played.mockRejectedValue(new Error('offline'))
    page()
    await userEvent.click(screen.getByRole('button', { name: /Ward West/ }))
    expect(await screen.findByText('MyMap.failed')).toBeInTheDocument()
  })

  test('nothing played yet: an empty map and the way to a game', () => {
    page({ wards: [], games: 0, withoutWard: 0, kind: 'other' })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('MyMap.title')
    expect(screen.getByText('MyMap.leadEmpty')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'MyMap.findGame' })).toHaveAttribute('href', '/games')
    expect(screen.queryByRole('list')).toBeNull()
  })
})

describe('a fair meeting point', () => {
  const proposal = (id: string, minutes: (number | null)[]): MeetingView['proposals'][number] => ({
    venue: {
      id,
      slug: `venue-${id}`,
      name: `Venue ${id}`,
      nameLabel: null,
      status: 'verified',
      location: { lat: 10.81, lng: 106.7 },
      district: null,
      ward: null,
    },
    trips: minutes.map((m) => ({ metres: 5400, minutes: m })),
    openGames: id === 'a' ? 2 : 0,
  })
  const view = (by: MeetingView['by'], m: number | null): MeetingView => ({
    by,
    starts: [],
    proposals: [proposal('a', [m, m]), proposal('b', [m, m])],
    attribution: { text: 'OSM', license: 'ODbL', url: 'https://www.openstreetmap.org' },
  })
  const page = () =>
    render(
      <MeetingPlanner
        sports={[
          { id: 'football', label: 'Football' },
          { id: 'tennis', label: 'Tennis' },
        ]}
        sport="football"
        province="ho-chi-minh-city"
      />,
    )
  const person = (n: number) =>
    screen.getByRole('button', { name: new RegExp(`^Meeting\\.shirt\\.${n}(?!.*move)`) })
  const pick = async (n: number, ward: string) => {
    await userEvent.click(person(n))
    await userEvent.click(await within(await screen.findByRole('dialog')).findByText(ward))
  }
  const sent = () => JSON.parse(meeting.mock.lastCall![0].body as string) as unknown

  test('two wards from the list: sent in the body without names; minutes for each', async () => {
    meeting.mockImplementation(() => json(view('route', 21)))
    page()
    await userEvent.click(person(1))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByRole('textbox'), 'Khoa')
    await userEvent.click(await within(dialog).findByText('East'))
    expect(meeting).not.toHaveBeenCalled()
    await pick(2, 'West')
    expect(await screen.findByRole('heading', { name: 'Venue a' })).toBeInTheDocument()
    expect(sent()).toEqual({ sport: 'football', from: [{ ward: '27001' }, { ward: '27002' }] })
    expect(JSON.stringify(meeting.mock.calls)).not.toContain('Khoa')
    expect(screen.getAllByText('Meeting.minutes')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Meeting.create' })).toHaveAttribute(
      'href',
      '/games/new?venue=a&sport=football',
    )
    expect(screen.getByRole('link', { name: 'Meeting.open' }).getAttribute('href')).toMatch(
      /^\/games\?box=[\d.,]+&sport=football$/,
    )
    // One main action on the page, whatever is known.
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1)
    // Another proposal takes over the card.
    await userEvent.click(screen.getByRole('button', { name: /^Venue b.+/ }))
    expect(screen.getByRole('heading', { name: 'Venue b' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Meeting.open' })).toBeNull()
  })

  test('without a router: distances and a clear word, never minutes', async () => {
    meeting.mockImplementation(() => json(view('distance', null)))
    page()
    await pick(1, 'East')
    await pick(2, 'West')
    expect(await screen.findByText('Meeting.resultKm')).toBeInTheDocument()
    expect(screen.queryByText('Meeting.minutes')).toBeNull()
    expect(screen.getAllByText(/^5[.,]4\s?km$/)).toHaveLength(2)
    expect(screen.queryByText('Meeting.result')).toBeNull()
  })

  test('places on the map: tapped, dragged and moved by arrows, always rounded', async () => {
    meeting.mockImplementation(() => json(view('route', 9)))
    page()
    await waitFor(() => expect(map.props).not.toBeNull())
    act(() => map.props!.onPick!({ lat: 10.812345, lng: 106.805432 }))
    act(() => map.props!.onPick!({ lat: 10.7, lng: 106.6 }))
    await waitFor(() => expect(meeting).toHaveBeenCalledTimes(1))
    expect(sent()).toMatchObject({
      from: [
        { lat: 10.81, lng: 106.81 },
        { lat: 10.7, lng: 106.6 },
      ],
    })
    const shirt = () => map.props!.markers.find((m) => m.id === 'person-1')!
    act(() => shirt().onDrop!({ lat: 10.85678, lng: 106.7 }))
    expect(shirt().at).toEqual({ lat: 10.86, lng: 106.7 })
    screen.getAllByRole('button', { name: 'Meeting.move' })[0]!.focus()
    await userEvent.keyboard('{ArrowDown}{ArrowRight}')
    expect(shirt().at).toEqual({ lat: 10.85, lng: 106.71 })
    await waitFor(() =>
      expect(sent()).toMatchObject({ from: [{ lat: 10.85, lng: 106.71 }, expect.anything()] }),
    )
  })

  test('up to four people, back to two', async () => {
    page()
    for (const n of [3, 4]) {
      await userEvent.click(screen.getByRole('button', { name: 'Meeting.add' }))
      await userEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: 'GamesMap.area.picker.close',
        }),
      )
      expect(person(n)).toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: 'Meeting.add' })).toBeNull()
    await userEvent.click(person(3))
    await userEvent.click(await screen.findByRole('button', { name: 'Meeting.picker.remove' }))
    expect(screen.queryByRole('button', { name: /^Meeting\.shirt\.3/ })).toBeNull()
  })

  test.each([
    ['too_far_apart', 400, false],
    ['rate_limited', 429, true],
    ['internal', 500, true],
  ])('%s is said in words', async (code, status, retry) => {
    meeting.mockImplementation(() => json({ code }, status))
    page()
    await pick(1, 'East')
    await pick(2, 'West')
    const key = code === 'internal' ? 'failed' : code
    expect(await screen.findByText(`Meeting.problem.${key}`)).toBeInTheDocument()
    expect(screen.queryAllByRole('button', { name: 'Meeting.retry' })).toHaveLength(retry ? 1 : 0)
  })
})
