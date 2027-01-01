import type { DomainEventCode, DomainEventParamsOf } from '@scm/contract'
import type { StoredEvent } from '../../src/notifications/domain'

export const HOST = '11111111-1111-4111-8111-111111111111'
export const GUEST = '22222222-2222-4222-8222-222222222222'
export const MATCH = '33333333-3333-4333-8333-333333333333'
export const VENUE = '44444444-4444-4444-8444-444444444444'
export const USER = '55555555-5555-4555-8555-555555555555'
export const DEPOSIT = '66666666-6666-4666-8666-666666666666'

export const NOW = new Date('2027-03-01T03:00:00Z') // 10:00 local
export const STARTS = new Date('2027-03-06T11:00:00Z')
export const ENDS = new Date('2027-03-06T12:30:00Z')

export const GAME = '77777777-7777-4777-8777-777777777777'
export const PLACE = '88888888-8888-4888-8888-888888888888'

export const gameRef = {
  gameId: GAME,
  organiserId: USER,
  sport: 'badminton',
  format: 'open_session' as const,
  venueName: 'Hall 3',
  startsAt: STARTS.toISOString(),
  endsAt: ENDS.toISOString(),
  userIds: [USER],
}

export const parties = {
  matchId: MATCH,
  hostClubId: HOST,
  guestClubId: GUEST,
  venueName: 'Pitch 7',
  startsAt: STARTS.toISOString(),
  endsAt: ENDS.toISOString(),
}

export function ev<C extends DomainEventCode>(
  code: C,
  params: DomainEventParamsOf<C>,
  over: Partial<StoredEvent> = {},
): StoredEvent {
  return {
    id: '01a23ce4-7997-7154-b723-ca97fa14a9b7',
    code,
    params,
    audienceClubIds: [HOST, GUEST],
    subjectType: 'match',
    subjectId: MATCH,
    dedupeKey: `${code}:${MATCH}`,
    occurredAt: NOW,
    actorUserId: null,
    ...over,
  } as StoredEvent
}

export const names = new Map([
  [HOST, 'Host FC'],
  [GUEST, 'Guest FC'],
])

/** One valid params object per event code (result_confirmed: a played match). */
export const SAMPLE_PARAMS: Record<DomainEventCode, unknown> = {
  'match.accepted': { ...parties, venueId: null, depositPayerClubIds: [], depositDueAt: null },
  'match.deposit_paid': {
    ...parties,
    depositId: DEPOSIT,
    payerClubId: GUEST,
    payeeClubId: HOST,
    paidAt: NOW.toISOString(),
  },
  'match.cancelled': { ...parties, cancelledByClubId: HOST, lateCancel: false },
  'match.expired': { ...parties, guestClubId: null },
  'match.deposit_due_soon': {
    ...parties,
    payerClubId: GUEST,
    depositDueAt: STARTS.toISOString(),
  },
  'match.starting_soon': parties,
  'match.result_confirmation_due': parties,
  'match.attendance_reminder': { ...parties, hoursBefore: 24 },
  'venue.status_changed': {
    venueId: VENUE,
    venueName: 'x',
    from: 'verified',
    to: 'unverified',
  },
  'obligation.overdue': {
    clubId: HOST,
    obligationId: DEPOSIT,
    userId: USER,
    amount: 1,
    dueAt: NOW.toISOString(),
  },
  'match.result_confirmed': { ...parties, outcome: 'played', hostScore: 3, guestScore: 1 },
  'settlement.obligation_overdue': {
    obligationId: DEPOSIT,
    matchId: MATCH,
    hostClubId: HOST,
    guestClubId: GUEST,
    debtorClubId: HOST,
    creditorClubId: GUEST,
    amount: 600_000,
    dueAt: NOW.toISOString(),
    overdueAt: NOW.toISOString(),
  },
  'player.rating_invite': {
    ...parties,
    clubId: GUEST,
    userId: USER,
    ratingClosesAt: ENDS.toISOString(),
  },
  'match.result_dispute_decided': {
    ...parties,
    disputeId: DEPOSIT,
    round: 1,
    verdict: 'result',
    outcome: 'no_show_guest',
    hostScore: null,
    guestScore: null,
    reason: 'checkin_evidence',
    appealClosesAt: ENDS.toISOString(),
  },
  'match.result_dispute_appealed': {
    ...parties,
    disputeId: DEPOSIT,
    appealedByClubId: GUEST,
    reason: 'new_evidence',
  },
  'match.voided': { ...parties, disputeId: DEPOSIT },
  'venue.page_changed': {
    venueId: VENUE,
    slug: 'san-a',
    previousSlug: null,
    reasons: ['created'],
    areas: [{ provinceId: 'ha-noi', wardSlug: null }],
  },
  'venue.merged': {
    venueId: VENUE,
    slug: 'san-a',
    intoVenueId: VENUE,
    intoSlug: 'san-b',
    areas: [],
  },
  'game.joined': { ...gameRef, placeId: PLACE, playerName: 'Lan', outcome: 'confirmed' },
  'game.request_accepted': { ...gameRef, placeId: PLACE, outcome: 'confirmed' },
  'game.waitlist_moved_up': {
    ...gameRef,
    placeId: PLACE,
    confirmBy: new Date(NOW.getTime() + 2 * 3_600_000).toISOString(),
  },
  'game.removed': { ...gameRef, placeId: PLACE, wasRequest: false },
  'game.changed': { ...gameRef, changes: ['time'] },
  'game.cancelled': gameRef,
  'game.payment_reminder': {
    ...gameRef,
    placeId: PLACE,
    amount: 60_000,
    paymentRef: 'GP7K3M9QXA5',
  },
  'game.starting_soon': gameRef,
}
