import { agendaGroup } from '@/lib/agenda'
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
