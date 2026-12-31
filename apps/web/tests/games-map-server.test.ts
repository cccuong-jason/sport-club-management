import { describe, expect, test, vi } from 'vitest'
import type { GamePlacePin, GamePublic } from '@scm/contract'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/server/db', () => ({ getDb: async () => ({}) }))

import { heldGames, parseFilters, withHeld } from '@/lib/server/games-map'

const NOW = Date.parse('2026-12-23T03:00:00Z')
const SPORTS = ['football', 'volleyball']

describe('parseFilters: whose games', () => {
  const now = new Date(NOW)
  test('a captain sees both kinds by default and narrows with for=me or for=team', () => {
    expect(parseFilters({}, SPORTS, now, true).for).toBe('all')
    expect(parseFilters({ for: 'me' }, SPORTS, now, true).for).toBe('me')
    expect(parseFilters({ for: 'team' }, SPORTS, now, true).for).toBe('team')
    expect(parseFilters({ for: 'nonsense' }, SPORTS, now, true).for).toBe('all')
  })
  test('anyone else gets games per person, whatever the URL says', () => {
    for (const f of [undefined, 'me', 'team', 'all']) {
      expect(parseFilters({ for: f }, SPORTS, now, false).for).toBeNull()
    }
  })
})

test('parseFilters reads the level the landing asked for, and drops any other', () => {
  const level = (raw: string) => parseFilters({ level: raw }, SPORTS, new Date(NOW), false).level
  expect(level('4')).toBe(4)
  expect(level('5')).toBeNull()
  expect(level('null')).toBeNull()
})

const game = (over: Partial<GamePublic> & { id: string; startsAt: string }): GamePublic =>
  ({
    status: 'locked',
    sport: 'volleyball',
    format: 'open_session',
    visibility: 'public',
    placesLeft: 0,
    pricePerPerson: 40_000,
    venue: {
      venueId: null,
      name: 'Court',
      address: null,
      district: null,
      location: { lat: 10.8, lng: 106.68 },
    },
    ...over,
  }) as GamePublic

const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString()
const mine = (g: GamePublic, state = 'confirmed') => ({
  game: g,
  myPlace: { state } as { state: 'confirmed' },
})

describe('heldGames: a joined game stays until kick-off', () => {
  const none = { sport: null, day: null }
  test('a locked game the viewer is in stays; once it starts it goes', () => {
    const later = game({ id: 'a', startsAt: at(5) })
    const started = game({ id: 'b', startsAt: at(-0.5) })
    expect(heldGames([mine(later), mine(started)], none, NOW).map((g) => g.id)).toEqual(['a'])
  })
  test('cancelled, unlisted and left games do not stay', () => {
    const list = [
      mine(game({ id: 'c', startsAt: at(5), status: 'cancelled' })),
      mine(game({ id: 'u', startsAt: at(5), visibility: 'unlisted' })),
      { game: game({ id: 'l', startsAt: at(5) }), myPlace: null },
      mine(game({ id: 'x', startsAt: at(5) }), 'left'),
    ]
    expect(heldGames(list, none, NOW)).toEqual([])
  })
  test('the filters apply: sport, day, and the 14-day strip', () => {
    const g = game({ id: 'a', startsAt: at(5) })
    expect(heldGames([mine(g)], { sport: 'football', day: null }, NOW)).toEqual([])
    expect(heldGames([mine(g)], { sport: 'volleyball', day: null }, NOW)).toHaveLength(1)
    expect(heldGames([mine(g)], { sport: null, day: '2026-12-24' }, NOW)).toEqual([])
    expect(heldGames([mine(g)], { sport: null, day: '2026-12-23' }, NOW)).toHaveLength(1)
    expect(heldGames([mine(game({ id: 'far', startsAt: at(24 * 20) }))], none, NOW)).toEqual([])
    // Unless they asked for that very day.
    const far = { sport: null, day: '2027-01-12' }
    expect(
      heldGames([mine(game({ id: 'far', startsAt: at(24 * 20) }))], far, NOW).map((g) => g.id),
    ).toEqual(['far'])
  })
})

test('a day may lie beyond the strip, as far as discovery looks', () => {
  const day = (raw: string) => parseFilters({ day: raw }, SPORTS, new Date(NOW), false).day
  expect(day('2027-01-22')).toBe('2027-01-22')
  expect(day('2027-01-23')).toBeNull()
  expect(day('2026-12-22')).toBeNull()
})

describe('withHeld: held games on the game pins', () => {
  const pin: GamePlacePin = {
    key: 'p:10.8000,106.6800',
    venueId: null,
    venueStatus: null,
    venueName: 'Court',
    district: null,
    location: { lat: 10.8, lng: 106.68 },
    count: 1,
    free: 0,
    sports: [{ sport: 'football', count: 1 }],
    fitsLevel: null,
    next: {
      gameId: 'open',
      startsAt: at(8),
      sport: 'football',
      format: 'open_session',
      placesLeft: 3,
      pricePerPerson: 50_000,
    },
  }
  test('at a place with a pin it adds one game and may become the next', () => {
    const [p] = withHeld([pin], [game({ id: 'held', startsAt: at(5), placesLeft: 2 })])
    expect(p!.count).toBe(2)
    expect(p!.sports).toEqual([
      { sport: 'football', count: 1 },
      { sport: 'volleyball', count: 1 },
    ])
    expect(p!.next.gameId).toBe('held')
    // Only a game with a free place adds to the free ones.
    expect(p!.free).toBe(1)
    const [q] = withHeld([pin], [game({ id: 'held', startsAt: at(5), placesLeft: 0 })])
    expect(q).toMatchObject({ count: 2, free: 0 })
  })
  test('elsewhere it gets a pin of its own; a game with no position gets none', () => {
    const own = game({
      id: 'held',
      startsAt: at(5),
      venue: {
        venueId: null,
        name: 'Hall',
        address: null,
        district: null,
        location: { lat: 10.7, lng: 106.6 },
      },
    })
    const nowhere = game({
      id: 'free',
      startsAt: at(5),
      venue: { venueId: null, name: 'Somewhere', address: null, district: null, location: null },
    })
    const pins = withHeld([pin], [own, nowhere])
    expect(pins).toHaveLength(2)
    expect(pins[1]).toMatchObject({ key: 'p:10.7000,106.6000', count: 1, venueName: 'Hall' })
  })
})
