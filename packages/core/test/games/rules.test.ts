import { GameInput } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import {
  bump,
  chooseSlot,
  confirmDeadline,
  isLateLeave,
  leaveFreeUntil,
  slotsFor,
  startReminderAt,
  slotState,
} from '../../src/games/domain/rules'

const H = 3_600_000
const now = new Date('2027-06-01T01:00:00Z')
const at = (h: number) => new Date(now.getTime() + h * H)

describe('confirm window after a move-up (owner decision, 21 Dec 2026)', () => {
  test('2 hours when kick-off is more than 6 hours away', () => {
    expect(confirmDeadline(now, at(6.01))).toEqual(at(2))
    expect(confirmDeadline(now, at(48))).toEqual(at(2))
  })
  test('30 minutes within 6 hours of kick-off, never past kick-off', () => {
    expect(confirmDeadline(now, at(6))).toEqual(at(0.5))
    expect(confirmDeadline(now, at(0.25))).toEqual(at(0.25))
  })
})

describe('leave cut-off', () => {
  const g = { startsAt: at(48), leaveCutoffHours: 24 }
  test('leaving at or after the cut-off is late', () => {
    expect(leaveFreeUntil(g)).toEqual(at(24))
    expect(isLateLeave(g, at(23.99))).toBe(false)
    expect(isLateLeave(g, at(24))).toBe(true)
  })
  test('a cut-off of 0 is late only from kick-off', () => {
    expect(isLateLeave({ startsAt: at(1), leaveCutoffHours: 0 }, at(0.99))).toBe(false)
  })
})

describe('slots', () => {
  test('open sessions count in one slot, fill-ins by position, singles and doubles by side', () => {
    expect(slotsFor('open_session', 8, null)).toEqual([{ key: '*', capacity: 8 }])
    expect(
      slotsFor('fill_in', 3, [
        { position: 'gk', count: 1 },
        { position: 'fw', count: 2 },
      ]),
    ).toEqual([
      { key: 'gk', capacity: 1 },
      { key: 'fw', capacity: 2 },
    ])
    expect(slotsFor('fill_in', 3, null)).toEqual([{ key: '*', capacity: 3 }])
    expect(slotsFor('doubles', 4, null)).toEqual([
      { key: 'side1', capacity: 2 },
      { key: 'side2', capacity: 2 },
    ])
  })

  test('positioned fill-ins need one of their positions', () => {
    const s = slotsFor('fill_in', 2, [
      { position: 'gk', count: 1 },
      { position: 'df', count: 1 },
    ])
    expect(chooseSlot(s, {}, {})).toEqual({ ok: false, code: 'position_required' })
    expect(chooseSlot(s, {}, { position: 'fw' })).toEqual({
      ok: false,
      code: 'position_not_in_game',
    })
    expect(chooseSlot(s, {}, { position: 'df' })).toEqual({ ok: true, slot: 'df' })
    expect(chooseSlot(s, {}, { side: 1 })).toEqual({ ok: false, code: 'side_not_in_game' })
  })

  test('sides: the side asked for, else the one with more room (side 1 on a tie)', () => {
    const s = slotsFor('doubles', 4, null)
    expect(chooseSlot(s, {}, {})).toEqual({ ok: true, slot: 'side1' })
    expect(chooseSlot(s, { side1: 1 }, {})).toEqual({ ok: true, slot: 'side2' })
    expect(chooseSlot(s, {}, { side: 2 })).toEqual({ ok: true, slot: 'side2' })
    expect(chooseSlot(s, {}, { side: 3 })).toEqual({ ok: false, code: 'side_not_in_game' })
    expect(chooseSlot(s, {}, { position: 'gk' })).toEqual({
      ok: false,
      code: 'position_not_in_game',
    })
  })

  test('open sessions refuse positions and sides', () => {
    const s = slotsFor('open_session', 4, null)
    expect(chooseSlot(s, {}, {})).toEqual({ ok: true, slot: '*' })
    expect(chooseSlot(s, {}, { position: 'gk' })).toEqual({
      ok: false,
      code: 'position_not_in_game',
    })
  })

  test('counters never go negative and drop zero entries', () => {
    expect(bump({ '*': 1 }, '*', -1)).toEqual({})
    expect(bump({}, 'gk', 1)).toEqual({ gk: 1 })
    expect(() => bump({}, 'gk', -1)).toThrow(RangeError)
  })
})

describe('the card state', () => {
  const s = (o: Partial<Parameters<typeof slotState>[0]>) =>
    slotState({ status: 'open', capacity: 12, taken: 0, waitlisted: 0, ...o })
  test.each([
    [{}, 'open'],
    [{ taken: 8 }, 'open'],
    [{ taken: 9 }, 'almost_full'],
    [{ taken: 12 }, 'full'],
    [{ taken: 12, waitlisted: 2 }, 'waitlist'],
    [{ status: 'locked' as const }, 'locked'],
    [{ status: 'played' as const }, 'locked'],
    [{ status: 'cancelled' as const, taken: 12 }, 'cancelled'],
    [{ capacity: 2, taken: 1 }, 'almost_full'],
  ])('%o -> %s', (o, state) => {
    expect(s(o)).toBe(state)
  })
})

describe('game input', () => {
  const base = {
    sport: 'football',
    format: 'fill_in',
    venueName: 'Pitch',
    startsAt: '2027-06-03T11:00:00Z',
    endsAt: '2027-06-03T12:30:00Z',
    capacity: 3,
  }
  test('defaults: instant join, 24 h cut-off, free, public', () => {
    expect(GameInput.parse(base)).toMatchObject({
      joinMode: 'instant',
      leaveCutoffHours: 24,
      pricePerPerson: 0,
      visibility: 'public',
      organiserPlays: false,
    })
  })
  test('positions add up to capacity and belong to fill-ins', () => {
    expect(
      GameInput.safeParse({ ...base, positions: [{ position: 'gk', count: 1 }] }).success,
    ).toBe(false)
    expect(
      GameInput.safeParse({
        ...base,
        format: 'open_session',
        positions: [{ position: 'gk', count: 3 }],
      }).success,
    ).toBe(false)
  })
  test('singles take 2 places, doubles 4', () => {
    expect(GameInput.safeParse({ ...base, format: 'singles', capacity: 3 }).success).toBe(false)
    expect(GameInput.safeParse({ ...base, format: 'doubles', capacity: 4 }).success).toBe(true)
  })
  test('a game lasts at most 6 hours', () => {
    expect(GameInput.safeParse({ ...base, endsAt: '2027-06-03T17:01:00Z' }).success).toBe(false)
  })
})

describe('startReminderAt: 2 hours before, or 20:00 the evening before the night', () => {
  const long = new Date('2027-01-01T00:00:00Z')
  test.each([
    ['an evening game', '2027-06-05T20:00', '2027-06-05T18:00'],
    ['06:00: the evening before', '2027-06-05T06:00', '2027-06-04T20:00'],
    ['08:59: 06:59 is still night', '2027-06-05T08:59', '2027-06-04T20:00'],
    ['09:00: 07:00 is not', '2027-06-05T09:00', '2027-06-05T07:00'],
    ['23:59: 21:59 is not night yet', '2027-06-05T23:59', '2027-06-05T21:59'],
    ['midnight: 20:00 of the same evening', '2027-06-06T00:00', '2027-06-05T20:00'],
    ['01:30: 23:30 belongs to that evening too', '2027-06-06T01:30', '2027-06-05T20:00'],
    ['02:00: across the date line of the day', '2027-06-06T02:00', '2027-06-05T20:00'],
  ])('%s', (_name, starts, fires) => {
    const local = (s: string) => new Date(`${s}:00+07:00`)
    expect(startReminderAt(local(starts), long)).toEqual(local(fires))
  })

  test('none when that moment has passed, or is now', () => {
    const starts = new Date('2027-06-05T20:00:00+07:00')
    expect(startReminderAt(starts, new Date('2027-06-05T17:59:59+07:00'))).not.toBeNull()
    expect(startReminderAt(starts, new Date('2027-06-05T18:00:00+07:00'))).toBeNull()
    // A 06:00 game made at 21:00 the evening before is too late for 20:00.
    const early = new Date('2027-06-05T06:00:00+07:00')
    expect(startReminderAt(early, new Date('2027-06-04T21:00:00+07:00'))).toBeNull()
  })
})
