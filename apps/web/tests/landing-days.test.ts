import { DISCOVERY_LIMITS } from '@scm/contract'
import { loadLandingDays, loadLandingGames } from '@/lib/server/landing'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ unstable_cache: (read: unknown) => read }))
vi.mock('@/lib/server/db', () => ({ getDb: async () => ({}) }))
vi.mock('@/lib/landing', () => ({ forVisitor: (g: unknown) => g }))
type Query = { from: string; to: string; format: string; sport?: string; limit: number }
const feed = vi.hoisted(() => vi.fn())
vi.mock('@scm/core', () => ({ searchOpenFeed: feed }))

const DAY = 86_400_000
const now = new Date('2026-12-26T05:00:00Z')
/** Kick-offs at noon in Vietnam, so many days from today. */
let starts: { id: string; format: string; startsAt: string }[] = []
const add = (id: string, days: number, count = 1) => {
  for (let i = 0; i < count; i++)
    starts.push({
      id: `${id}${i}`,
      format: 'doubles',
      startsAt: new Date(now.getTime() + days * DAY + (i + 1) * 60_000).toISOString(),
    })
}

beforeEach(() => {
  starts = []
  // The feed's own rules: the window's length, its edges, soonest first, one page.
  feed.mockImplementation(async (_db: unknown, _viewer: unknown, q: Query) => {
    const [from, to] = [Date.parse(q.from), Date.parse(q.to)]
    if (to - from > DISCOVERY_LIMITS.matchMaxWindowDays * DAY) throw new Error('window too large')
    const all = starts
      .filter((g) => g.format === q.format)
      .filter((g) => Date.parse(g.startsAt) >= from && Date.parse(g.startsAt) < to)
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    return {
      items: all
        .slice(0, q.limit)
        .map((g) => ({ kind: 'game', game: { game: { ...g, slotState: 'open' } } })),
      nextCursor: all.length > q.limit ? 'more' : null,
    }
  })
})

test('the landing reads all thirty-one days, the last one too, and nothing after it', async () => {
  add('today', 0)
  add('last', 30)
  add('after', 31)
  const { games, until, failed } = await loadLandingGames(now)
  expect(failed).toBe(false)
  expect(games.map((g) => g.id)).toEqual(['today0', 'last0'])
  expect(until).toBeNull()
})

test('a cut list says how far it goes, and a picked day after that is read by itself', async () => {
  add('near', 2, 70)
  add('far', 20, 3)
  const list = await loadLandingGames(now)
  expect(list.games.some((g) => g.id.startsWith('far'))).toBe(false)
  expect(Date.parse(list.until!)).toBeLessThan(now.getTime() + 3 * DAY)
  const days = await loadLandingDays(now, null, ['2027-01-15', '2027-01-16'])
  expect(days.games.map((g) => g.id)).toEqual(['far0', 'far1', 'far2'])
  // Both are known now, also the one without a game.
  expect(days.read).toEqual(['2027-01-15', '2027-01-16'])
})

test('a day with more games than we carry gives its soonest and is not called complete', async () => {
  add('busy', 20, 80)
  const { games, read } = await loadLandingDays(now, null, ['2027-01-15'])
  expect(games).toHaveLength(50)
  expect(games[0]!.id).toBe('busy0')
  expect(read).toEqual([])
})
