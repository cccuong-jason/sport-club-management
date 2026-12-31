import { agendaGroup, dayOf, daySay, openingDay } from '@/lib/agenda'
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

describe('the day the schedule opens on', () => {
  const today = '2027-01-02'
  const on = (...days: string[]) => days.map((d) => at(d, game('confirmed')))
  test.each([
    ['today when nothing is on', '2027-01', [], today],
    [
      'the next day with a game',
      '2027-01',
      on('2027-01-01', '2027-01-06', '2027-01-09'),
      '2027-01-06',
    ],
    ['today when only earlier days had one', '2027-01', on('2027-01-01'), today],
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

describe('what is said about a day', () => {
  const yes = event({ myRsvp: 'yes', startTime: '19:00' })
  test.each([
    ['nothing', [], 'free'],
    [
      'only what was called off or declined',
      [game('offered', true), event({ myRsvp: 'no' })],
      'off',
    ],
    ['one agreed game', [game('confirmed')], 'playOne'],
    ['one agreed beside one called off', [yes, game('confirmed', true)], 'playOne'],
    ['two agreed', [yes, game('confirmed')], 'playTwo'],
    ['three agreed', [yes, game('confirmed'), game('confirmed')], 'playMany'],
    ['one still open', [yes, game('requested')], 'open'],
    ['a game they organise and do not play', [game(null)], 'agreed'],
    ['a session without a time', [event({ myRsvp: 'yes', startTime: null })], 'agreed'],
  ])('%s', (_what, items, key) => expect(daySay(items)).toBe(key))
})
