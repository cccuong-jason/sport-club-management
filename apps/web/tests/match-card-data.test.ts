import { describe, expect, it } from 'vitest'
import type { GamePublic } from '@scm/contract'
import { fitsPlayer, fromGame, placesLeft, timeLeft, trustOfClub } from '@/components/match/data'

const game: GamePublic = {
  id: '0190a000-0000-7000-8000-000000000001',
  status: 'open',
  slotState: 'open',
  organiserName: 'Minh',
  club: null,
  sport: 'football',
  format: 'fill_in',
  venue: { venueId: null, name: ' Tao Dan ', address: null, location: null },
  startsAt: '2026-12-22T12:30:00Z',
  endsAt: '2026-12-22T14:00:00Z',
  levelMin: 2,
  levelMax: 4,
  genderMix: null,
  amenities: [],
  capacity: 5,
  taken: 3,
  placesLeft: 2,
  waitlisted: 0,
  positions: [
    { position: 'gk', capacity: 1, taken: 1 },
    { position: 'mf', capacity: 2, taken: 1 },
  ],
  sides: null,
  pricePerPerson: 50_000,
  joinMode: 'instant',
  leaveCutoffHours: 12,
  leaveFreeUntil: '2026-12-22T00:30:00Z',
  visibility: 'public',
  note: '  ',
  postedAt: '2026-12-20T00:00:00Z',
}

describe('match card data', () => {
  it('counts the time left before a post closes, to the minute, rounding up', () => {
    const now = new Date('2026-12-22T10:00:00Z')
    expect(timeLeft(new Date('2026-12-22T11:20:00Z'), now)).toEqual({ hours: 1, minutes: 20 })
    expect(timeLeft(new Date('2026-12-22T10:44:01Z'), now)).toEqual({ hours: 0, minutes: 45 })
    expect(timeLeft(new Date('2026-12-22T12:00:00Z'), now)).toEqual({ hours: 2, minutes: 0 })
    expect(timeLeft(now, now)).toBeNull()
  })

  it('takes a game as it is and claims nothing core does not say', () => {
    const d = fromGame(game)
    expect(d).toMatchObject({ note: null, hostTrust: null, fits: null, openPositions: ['mf'] })
    expect(d.venue).toMatchObject({ name: 'Tao Dan', district: null })
    expect(placesLeft(d)).toBe(2)
  })

  it('compares a level only in the sports it was earned in', () => {
    const level = { band: 3, sports: ['football', 'futsal'] }
    expect(fitsPlayer(game, level)).toBe(true)
    expect(fitsPlayer(game, { ...level, band: 5 })).toBe(false)
    expect(fitsPlayer({ ...game, sport: 'badminton' }, level)).toBeNull()
    expect(fitsPlayer(game, null)).toBeNull()
  })

  it('says a team shows up only with enough matches behind it', () => {
    expect(trustOfClub({ matches: 30, noShowRate: 0.04, lowSample: false })).toEqual({
      kind: 'onTime',
      percent: 96,
    })
    expect(trustOfClub({ matches: 1, noShowRate: 0, lowSample: true })).toEqual({ kind: 'new' })
  })
})
