import { render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { Needs, Week, type WeekDayView } from '@/components/home/HomeParts'
import { needsOf } from '@/lib/needs'
import { misfit, suggest, type Candidate } from '@/lib/suggest'

vi.mock('next-intl/server', () => ({
  getTranslations: async (ns: string) => (key: string) => `${ns}.${key}`,
}))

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
    myPlace: null as { state: 'offered' | 'confirmed' } | null,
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
    const { container } = render(
      <Needs title="Waiting" text="Why" rows={[]} locale="en" now={now} />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  test('an offered place first, then answers, requests and strengths', () => {
    expect(
      keys({
        agenda: [match('m1'), event('e1', null)],
        mine: [
          mine('g1', { role: 'organiser', pendingRequests: 2 }),
          mine('g2', { myPlace: { state: 'offered' } }),
        ],
        rate: [{ source: 'game', id: 'r1' }],
      }),
    ).toEqual([
      'offer offer:g2',
      'match m1',
      'event e1',
      'requests requests:g1',
      'rate rate:game:r1',
    ])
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

test('a week day leads to its own page, a free one to Games', () => {
  const day = (over: Partial<WeekDayView>): WeekDayView => ({
    key: '2026-12-24',
    weekday: 'Thu',
    today: false,
    day: 24,
    say: 'Free',
    on: null,
    place: null,
    cancelled: false,
    href: '/games?day=2026-12-24',
    clubId: null,
    ...over,
  })
  render(
    <Week
      title="My week"
      text="One day"
      activeClubId={null}
      days={[day({}), day({ key: '2026-12-25', say: 'A match', on: '19:00', href: '/games/1' })]}
    />,
  )
  expect(screen.getByRole('link', { name: 'Free' })).toHaveAttribute(
    'href',
    '/games?day=2026-12-24',
  )
  const own = screen.getByRole('link', { name: 'A match' })
  expect(own).toHaveAttribute('href', '/games/1')
  expect(own.closest('li')).toHaveAttribute('data-own', 'mine')
})

describe('the player', () => {
  const nobody = { name: 'Lan', hasCard: false, line: '', streak: null, last: null }
  const show = async (over = {}) => {
    const { Me } = await import('@/components/home/HomeParts')
    return render(await Me({ ...nobody, ...over }))
  }

  test('someone new is invited to make a card, with no result and no streak', async () => {
    const { container } = await show()
    expect(screen.getByRole('link')).toHaveTextContent('Home.me.create')
    expect(container.querySelector('[data-last], [data-streak]')).toBeNull()
  })

  test('the card, the last result and a dot for every match shown up for', async () => {
    const { container } = await show({
      hasCard: true,
      line: 'Goalkeeper',
      streak: { count: 3, line: 'Next makes 4' },
      last: { outcome: 'won', score: '3:1', teams: 'A against B' },
    })
    expect(screen.getByRole('link')).toHaveTextContent('Goalkeeper')
    expect(container.querySelector('[data-last=won] [data-score]')).toHaveTextContent('3:1')
    expect(
      container.querySelectorAll('[data-streak="3"] .me-streak-dots i:not([data-next])'),
    ).toHaveLength(3)
    expect(container.querySelectorAll('.me-streak-dots [data-next]')).toHaveLength(1)
  })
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

  test('three at most: the right sport, then level and distance', () => {
    expect(
      ids([
        game('tennis', { sport: 'tennis' }),
        game('far', { at: far }),
        game('hard', { levelGap: 2 }),
        game('later', { inDays: 5 }),
        game('best'),
      ]),
    ).toEqual(['best', 'later', 'hard'])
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
