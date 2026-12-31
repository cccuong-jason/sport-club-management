import {
  agendaGroup,
  dayOf,
  dayOrder,
  dayTone,
  isOver,
  nextItem,
  openingDay,
  placesOf,
  startOf,
} from '@/lib/agenda'
import type { AgendaItem } from '@/lib/server/player'

const item = (x: Record<string, unknown>) => x as unknown as AgendaItem
const event = (x: object) => item({ kind: 'event', rsvpOpen: true, myRsvp: null, ...x })
const game = (place: string | null, cancelled = false) => item({ kind: 'game', place, cancelled })
const match = (x: object) =>
  item({
    kind: 'match',
    status: 'confirmed',
    postState: 'confirmed',
    attendance: null,
    needsAttendance: false,
    ...x,
  })

test.each([
  ['an event nobody answered', event({}), 'answer'],
  ['an event whose answers are closed', event({ rsvpOpen: false }), 'open'],
  ['an event with a maybe', event({ myRsvp: 'maybe' }), 'open'],
  ['an event with a yes', event({ myRsvp: 'yes' }), 'accepted'],
  ['an event with a no', event({ myRsvp: 'no' }), 'away'],
  ['a place kept for the viewer', game('offered'), 'answer'],
  ['a place held', game('confirmed'), 'accepted'],
  ['a game they organise without playing', game(null), 'accepted'],
  ['a request', game('requested'), 'open'],
  ['the waitlist', game('waitlisted'), 'open'],
  ['a game called off, whatever the place', game('offered', true), 'cancelled'],
  ['a match to answer', match({ needsAttendance: true }), 'answer'],
  ['a match they go to', match({ attendance: { mine: 'going' } }), 'accepted'],
  ['a match they miss', match({ attendance: { mine: 'absent' } }), 'away'],
  ['a match without an opponent', match({ status: 'open' }), 'open'],
  ['a match called off', match({ postState: 'cancelled', needsAttendance: true }), 'cancelled'],
])('%s', (_what, i, group) => expect(agendaGroup(i)).toBe(group))

const at = (day: string, i: AgendaItem) =>
  ({ ...i, startsAt: new Date(`${day}T19:00:00+07:00`) }) as AgendaItem

describe('the day a phone opens the schedule on', () => {
  const today = '2027-01-02'
  const on = (...days: string[]) => days.map((d) => at(d, game('confirmed')))
  test.each([
    ['no day when nothing is on', '2027-01', [], null],
    ['today when something is on', '2027-01', on('2027-01-02', '2027-01-06'), today],
    [
      'the next day with a game',
      '2027-01',
      on('2027-01-01', '2027-01-06', '2027-01-09'),
      '2027-01-06',
    ],
    ['no day when only earlier days had one', '2027-01', on('2027-01-01'), null],
    ['the first day of another month with a game', '2027-02', on('2027-02-03'), '2027-02-03'],
    ['no day in another month that is empty', '2027-02', [], null],
    ['no day for what was called off', '2027-02', [at('2027-02-03', game('offered', true))], null],
  ])('%s', (_what, month, items, day) => expect(openingDay(month, today, items)).toBe(day))
})

test.each([
  ['2027-01-02', '2027-01-02'],
  ['2027-02-30', null],
  ['2027-13-01', null],
  ['02/01/2027', null],
  [undefined, null],
])('a day from the address: %s', (raw, day) => expect(dayOf(raw)).toBe(day))

describe('a day of the month', () => {
  const now = new Date('2027-01-02T12:00:00+07:00')
  const play = (key: string, hour: string, place: string | null, cancelled = false) =>
    ({
      ...game(place, cancelled),
      key: `game:${key}`,
      startsAt: new Date(`2027-01-02T${hour}:00+07:00`),
      endsAt: new Date(new Date(`2027-01-02T${hour}:00+07:00`).getTime() + 3_600_000),
    }) as AgendaItem
  const over = play('over', '08:00', 'confirmed')
  const off = play('off', '13:00', 'confirmed', true)
  const early = play('early', '15:00', 'confirmed')
  const late = play('late', '19:00', 'confirmed')
  const offer = play('offer', '17:00', 'offered')

  test('shows what is still to come first, then what is over, then what is off', () => {
    expect(dayOrder([off, over, late, offer, early], now)).toEqual([early, offer, late, over, off])
  })

  test('the next game is the first agreed one that is not over', () => {
    expect(nextItem([over, offer, late], now)).toBe(late)
    expect(nextItem([over, offer, off], now)).toBeNull()
  })

  test.each([
    ['nothing', [], 'past'],
    ['the next game', [early], 'next'],
    ['the next game before one that waits', [early, offer], 'next'],
    ['one that waits before the others', [offer, late], 'waiting'],
    ['a later one', [late], 'plain'],
    ['a later one before one that waits', [late, play('x', '20:00', 'offered')], 'waiting'],
    ['one that is over', [over], 'past'],
    ['one called off', [off], 'past'],
  ])('%s', (_what, items, tone) => expect(dayTone(items, early, now)).toBe(tone))
})

test('a club event has its own hour, and is over with its day', () => {
  const e = event({ startsAt: new Date('2027-01-02T00:00:00Z'), endsAt: null, startTime: '19:30' })
  expect(startOf(e)).toEqual(new Date('2027-01-02T19:30:00+07:00'))
  expect(isOver(e, new Date('2027-01-02T23:00:00+07:00'))).toBe(false)
  expect(isOver(e, new Date('2027-01-03T00:30:00+07:00'))).toBe(true)
  expect(placesOf(e)).toBeNull()
})

test('the shirts are the places of a game, or the side of a match whose pitch is known', () => {
  expect(placesOf(item({ kind: 'game', place: 'confirmed', taken: 3, capacity: 5 }))).toEqual({
    taken: 3,
    capacity: 5,
    mine: 'in',
  })
  const m = { attendance: { mine: 'pending', going: 6 }, pitchType: 'seven_a_side' }
  expect(placesOf(match(m))).toEqual({ taken: 6, capacity: 7, mine: null })
  expect(placesOf(match({ ...m, pitchType: null }))).toBeNull()
})
