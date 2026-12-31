import { agendaGroup, agendaLead } from '@/lib/agenda'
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

describe('the lead sentence', () => {
  const now = new Date('2026-12-31T10:00:00+07:00')
  const at = (days: number, i: AgendaItem) =>
    ({ ...i, startsAt: new Date(now.getTime() + days * 86_400_000) }) as AgendaItem
  test.each([
    ['nothing', [], 'leadEmpty', 0],
    [
      'only what was called off or declined',
      [at(1, game('offered', true)), at(2, event({ myRsvp: 'no' }))],
      'leadEmpty',
      0,
    ],
    ['the soonest waits', [at(1, game('offered')), at(3, game('confirmed'))], 'lead', 2],
    [
      'the soonest is agreed, a later one waits',
      [at(1, game('confirmed')), at(3, game('offered'))],
      'leadReady',
      2,
    ],
    ['the soonest is not settled', [at(1, game('requested'))], 'leadOpen', 1],
    [
      'the seventh day on is not the coming week',
      [at(6, game('confirmed')), at(7, game('confirmed'))],
      'leadReady',
      1,
    ],
    ['a free week', [at(9, game('offered'))], 'leadLater', 0],
  ])('%s', (_what, items, key, count) =>
    expect(agendaLead(items, now)).toEqual({
      key,
      count,
      first: count || key === 'leadLater' ? items[0] : null,
    }),
  )
  test('a session that has begun is not ahead, one without a time still is', () => {
    expect(agendaLead([at(-0.1, event({ startTime: '08:00' }))], now).key).toBe('leadEmpty')
    expect(agendaLead([at(-0.3, event({ startTime: null }))], now).key).toBe('lead')
  })
})
