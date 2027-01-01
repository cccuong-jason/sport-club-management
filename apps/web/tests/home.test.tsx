import { render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { Needs, Week, type WeekCell, type WeekDayView } from '@/components/home/HomeParts'
import { needsOf } from '@/lib/needs'
import { misfit, suggest, type Candidate } from '@/lib/suggest'

vi.mock('@/components/shell/ClubLink', () => ({ ClubLink: () => null }))

const now = new Date('2026-12-24T03:00:00Z')
const later = (h: number) => new Date(now.getTime() + h * 3_600_000)

describe('what waits for the player', () => {
  const match = (key: string, needsAttendance = true) =>
    ({ kind: 'match', key, startsAt: later(5), needsAttendance }) as const
  const event = (key: string, myRsvp: string | null, rsvpOpen = true) =>
    ({ kind: 'event', key, startsAt: later(6), myRsvp, rsvpOpen }) as const
  const mine = (id: string, over: object = {}) => ({
    game: { id, startsAt: later(9).toISOString(), status: 'open' },
    role: 'player' as 'player' | 'organiser',
    myPlace: null as { state: 'offered' | 'confirmed'; offerExpiresAt?: string } | null,
    pendingRequests: 0,
    ...over,
  })
  const none = { agenda: [], mine: [], rate: [], hero: null, now }
  const keys = (input: Partial<Parameters<typeof needsOf>[0]>) =>
    needsOf({ ...none, ...input }).map((n) => `${n.kind} ${n.key}`)

  test('nothing waits, nothing is said', () => {
    expect(needsOf(none)).toEqual([])
    expect(
      keys({ agenda: [match('m', false), event('e', 'going'), event('shut', null, false)] }),
    ).toEqual([])
    const { container } = render(<Needs title="Waiting" waiting="Waiting for you" rows={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  test('what is due soonest first, strengths of played games last', () => {
    const input = (offerExpiresAt?: string) => ({
      agenda: [event('e1', null), match('m1')],
      mine: [
        mine('g1', { role: 'organiser', pendingRequests: 2 }),
        mine('g2', { myPlace: { state: 'offered', offerExpiresAt } }),
      ],
      rate: [{ source: 'game' as const, id: 'r1' }],
    })
    const rest = ['match m1', 'event e1', 'requests requests:g1']
    // A kept place is due when it lapses, not when the game starts.
    expect(keys(input(later(1).toISOString()))).toEqual([
      'offer offer:g2',
      ...rest,
      'rate rate:game:r1',
    ])
    // Without that hour, by the start of the game like the rest.
    expect(keys(input())).toEqual([...rest, 'offer offer:g2', 'rate rate:game:r1'])
  })

  test('the match in the hero is answered there', () => {
    expect(keys({ agenda: [match('m1'), match('m2')], hero: 'm1' })).toEqual(['match m2'])
  })

  test('not for a game that is over or called off, nor for requests to somebody else', () => {
    const offered = { myPlace: { state: 'offered' } }
    const game = (over: object) => ({
      id: 'g',
      startsAt: later(9).toISOString(),
      status: 'open',
      ...over,
    })
    expect(
      keys({
        mine: [
          mine('a', { ...offered, game: game({ status: 'cancelled' }) }),
          mine('b', { ...offered, game: game({ startsAt: later(-1).toISOString() }) }),
          mine('c', { pendingRequests: 3 }),
        ],
      }),
    ).toEqual([])
  })
})

test('the week: a game leads to its page, a free part to Games, one that is over nowhere', () => {
  const cell = (over: Partial<WeekCell>): WeekCell => ({
    say: '',
    game: null,
    tone: 'plain',
    href: null,
    clubId: null,
    ...over,
  })
  const day: WeekDayView = {
    key: '2026-12-24',
    name: 'Thursday',
    short: 'Thu',
    today: true,
    day: 24,
    cells: [
      cell({}),
      cell({ say: 'Find a game: afternoon', href: '/games?day=2026-12-24' }),
      cell({
        say: 'Two games, waiting',
        game: { sport: 'football', time: '19:00', place: 'Tao Dan', count: '2 games' },
        tone: 'waiting',
        href: '/games/mine?d=2026-12-24',
      }),
    ],
  }
  render(
    <Week
      title="Week"
      parts={['Morning', 'Afternoon', 'Evening']}
      activeClubId={null}
      days={[day]}
    />,
  )
  const links = screen.getAllByRole('link')
  expect(links.map((l) => l.getAttribute('href'))).toEqual([
    '/games?day=2026-12-24',
    '/games/mine?d=2026-12-24',
  ])
  expect(links[1]).toHaveTextContent('Two games, waiting')
  expect(links[1]!.closest('li')).toHaveAttribute('data-today')
  expect(document.querySelectorAll('.game-cell')).toHaveLength(3)
})

describe('suggestions', () => {
  const here = { lat: 10.777, lng: 106.701 }
  const far = { lat: 10.95, lng: 106.85 }
  const game = (id: string, over: Partial<Candidate> = {}): Candidate => ({
    id,
    sport: 'football',
    levelGap: 0,
    at: here,
    inDays: 1,
    held: false,
    ...over,
  })
  const ids = (games: Candidate[], over: Partial<Parameters<typeof suggest>[1]> = {}) =>
    suggest(games, { sports: ['football'], from: here, kept: [], ...over }).map((g) => g.id)

  test('four at most: the right sport, then level and distance', () => {
    expect(
      ids([
        game('tennis', { sport: 'tennis' }),
        game('far', { at: far }),
        game('hard', { levelGap: 2 }),
        game('harder', { levelGap: 3 }),
        game('later', { inDays: 5 }),
        game('best'),
      ]),
    ).toEqual(['best', 'later', 'hard', 'harder'])
  })

  test('without a position the distance says nothing', () => {
    expect(misfit(game('a', { at: far }), [], null)).toBe(misfit(game('b'), [], null))
    expect(misfit(game('a', { at: null }), [], here)).toBeGreaterThan(misfit(game('b'), [], here))
  })

  test('a held game is not suggested, but one just joined keeps its spot', () => {
    const games = [game('a'), game('b', { held: true }), game('c', { inDays: 3 })]
    expect(ids(games)).toEqual(['a', 'c'])
    expect(ids(games, { kept: ['a', 'b', 'c'] })).toEqual(['a', 'b', 'c'])
  })
})
