import type {
  DomainEventCode,
  DomainEventParamsOf,
  NotifiableEventCode,
  NotificationCategory,
} from '@scm/contract'
import type { NotificationKind, NotificationParams, RecipientAttendance } from './types'

/*
 * Who hears about what. One rule per event code: the category users switch on
 * or off, the message key (under Notifications.messages in the web messages
 * files), per-recipient params, recipients, and delivery traits.
 */

type Roles = 'all' | 'admins'

export type RecipientSpec =
  /** Members of every club in the event's audience. */
  | { kind: 'audience'; roles: Roles }
  /** Members of the one club whose id is params[param]. */
  | { kind: 'club_param'; param: string; roles: Roles }
  /** One user (params[userParam]) if an active member of params[clubParam]. */
  | { kind: 'user_param'; clubParam: string; userParam: string }
  /**
   * Members of both clubs of the event's match who have not said whether they are coming, while
   * the match is confirmed (ADR 0056). Read when the event is dispatched, so an answer given a
   * minute earlier counts.
   */
  | { kind: 'attendance_pending' }
  /** Members of the clubs that follow the venue params[param]. */
  | { kind: 'venue_followers'; param: string; roles: Roles }
  /**
   * People named in params[param] (games individual players join, ADR 0053), kept only when
   * they organise the event's game or hold or held a place in it. No club: the notification
   * is the person's own (club_id null).
   */
  | { kind: 'game_users'; param: string }

export type NotificationRule<C extends DomainEventCode = DomainEventCode> = {
  code: C
  category: NotificationCategory
  type: NotificationKind
  recipients: RecipientSpec[]
  /** Never notify the user who caused the event. */
  excludeActor: boolean
  /**
   * A reminder to turn up: members who answered `absent` for the event's match do not get it
   * (owner decision, ADR 0056). Everything else still reaches them: a cancellation, the result
   * and a captain's duties (confirming the result, disputes, deposits).
   */
  mutedForAbsent?: true
  /**
   * A reminder of a game (ADR 0086): only to the host and who holds a confirmed place, once per
   * person and start time, and only while the game is on at that time.
   */
  onlyWhileComing?: true
  /** Goes out during quiet hours (deadline reminders, a cancellation hours before kick-off). */
  timeCritical: (p: DomainEventParamsOf<C>, now: Date) => boolean
  /** May be folded into a summary with other updates of the same category. */
  digestible: boolean
  /** No point sending after this instant. */
  expiresAt: (p: DomainEventParamsOf<C>) => Date | null
  messageKey: (
    p: DomainEventParamsOf<C>,
    recipientClubId: string,
    attendance?: RecipientAttendance,
  ) => string
  params: (
    p: DomainEventParamsOf<C>,
    recipientClubId: string,
    names: ClubNames,
  ) => NotificationParams
}

const HOUR = 3_600_000

type Parties = {
  matchId: string
  hostClubId: string
  guestClubId: string | null
  venueName: string
  startsAt: string
}

/** Current club names by id, loaded by the dispatcher. */
export type ClubNames = ReadonlyMap<string, string>

/** The other side's id, as seen from the recipient's club. */
export function opponentOf(p: Pick<Parties, 'hostClubId' | 'guestClubId'>, clubId: string) {
  return clubId === p.hostClubId ? p.guestClubId : p.hostClubId
}

const matchParams = (p: Parties, clubId: string, names: ClubNames): NotificationParams => {
  const other = opponentOf(p, clubId)
  return {
    matchId: p.matchId,
    opponent: (other && names.get(other)) ?? '',
    venue: p.venueName,
    startsAt: p.startsAt,
  }
}

const never = () => false
const noExpiry = () => null

function rule<C extends DomainEventCode>(r: NotificationRule<C>): NotificationRule<C> {
  return r
}

const gameParams = (p: {
  gameId: string
  sport: string
  format: string
  venueName: string
  startsAt: string
}): NotificationParams => ({
  gameId: p.gameId,
  sport: p.sport,
  format: p.format,
  venue: p.venueName,
  startsAt: p.startsAt,
})

const gameRule = <C extends GameCode>(
  r: Omit<NotificationRule<C>, 'recipients' | 'excludeActor'>,
): NotificationRule<C> =>
  rule({ ...r, recipients: [{ kind: 'game_users', param: 'userIds' }], excludeActor: true })

type GameCode = Extract<NotifiableEventCode, `game.${string}`>

/** Games individual players join (ADR 0053): each person is addressed directly, no club. */
const GAME_RULES_BY_CODE: { [C in GameCode]: NotificationRule<C> } = {
  'game.joined': gameRule({
    code: 'game.joined',
    category: 'matches',
    type: 'info',
    timeCritical: never,
    digestible: true,
    expiresAt: (p) => new Date(p.startsAt),
    messageKey: (p) =>
      p.outcome === 'requested'
        ? 'gameJoinRequested'
        : p.outcome === 'waitlisted'
          ? 'gameJoinedWaitlist'
          : 'gameJoined',
    params: (p) => ({ ...gameParams(p), player: p.playerName }),
  }),
  'game.request_accepted': gameRule({
    code: 'game.request_accepted',
    category: 'matches',
    type: 'success',
    timeCritical: never,
    digestible: false,
    expiresAt: (p) => new Date(p.startsAt),
    messageKey: (p) =>
      p.outcome === 'confirmed' ? 'gameRequestAccepted' : 'gameRequestWaitlisted',
    params: (p) => gameParams(p),
  }),
  // The place is held for 2 h, or 30 min close to kick-off: the player must act quickly.
  'game.waitlist_moved_up': gameRule({
    code: 'game.waitlist_moved_up',
    category: 'matches',
    type: 'success',
    timeCritical: () => true,
    digestible: false,
    expiresAt: (p) => new Date(p.confirmBy),
    messageKey: () => 'gameWaitlistMovedUp',
    params: (p) => ({ ...gameParams(p), confirmBy: p.confirmBy }),
  }),
  'game.removed': gameRule({
    code: 'game.removed',
    category: 'matches',
    type: 'warning',
    timeCritical: never,
    digestible: false,
    expiresAt: (p) => new Date(p.startsAt),
    messageKey: (p) => (p.wasRequest ? 'gameRequestDeclined' : 'gameRemoved'),
    params: (p) => gameParams(p),
  }),
  'game.changed': gameRule({
    code: 'game.changed',
    category: 'matches',
    type: 'info',
    timeCritical: (p, now) =>
      p.changes.some((c) => c === 'time' || c === 'venue') &&
      new Date(p.startsAt).getTime() - now.getTime() <= 12 * HOUR,
    digestible: true,
    expiresAt: (p) => new Date(p.startsAt),
    messageKey: () => 'gameChanged',
    params: (p) => ({
      ...gameParams(p),
      time: p.changes.includes('time') ? 1 : 0,
      place: p.changes.includes('venue') ? 1 : 0,
    }),
  }),
  'game.cancelled': gameRule({
    code: 'game.cancelled',
    category: 'matches',
    type: 'warning',
    // Players may be on their way: a cancellation shortly before kick-off cannot wait.
    timeCritical: (p, now) => new Date(p.startsAt).getTime() - now.getTime() <= 12 * HOUR,
    digestible: false,
    expiresAt: (p) => new Date(p.startsAt),
    messageKey: () => 'gameCancelled',
    params: (p) => gameParams(p),
  }),
  'game.payment_reminder': gameRule({
    code: 'game.payment_reminder',
    category: 'payments',
    type: 'info',
    timeCritical: never,
    digestible: false,
    expiresAt: (p) => new Date(p.startsAt),
    messageKey: () => 'gamePaymentReminder',
    params: (p) => ({ ...gameParams(p), amount: p.amount, paymentRef: p.paymentRef }),
  }),
  // `reminders`, like `match.starting_soon`: sent by the clock, not because somebody did something.
  // It is timed to avoid the night, so a person's own quiet hours hold it like any other message.
  'game.starting_soon': gameRule({
    code: 'game.starting_soon',
    category: 'reminders',
    type: 'info',
    onlyWhileComing: true,
    timeCritical: never,
    digestible: false,
    expiresAt: (p) => new Date(p.startsAt),
    messageKey: () => 'gameStartingSoon',
    params: (p) => gameParams(p),
  }),
}

/**
 * One rule per notifiable code. Silent codes (`SILENT_EVENT_CODES`, ADR 0043) have none: the
 * outbox never queues them for this consumer.
 */
export const NOTIFICATION_RULES: { [C in NotifiableEventCode]: NotificationRule<C> } = {
  'match.accepted': rule({
    code: 'match.accepted',
    category: 'matches',
    type: 'success',
    recipients: [{ kind: 'audience', roles: 'all' }],
    excludeActor: true,
    timeCritical: never,
    digestible: false,
    expiresAt: (p) => new Date(p.startsAt),
    messageKey: () => 'matchAccepted',
    params: (p, club, names) => ({
      ...matchParams(p, club, names),
      depositDue: p.depositPayerClubIds.includes(club) ? 1 : 0,
    }),
  }),
  'match.deposit_paid': rule({
    code: 'match.deposit_paid',
    category: 'payments',
    type: 'success',
    recipients: [{ kind: 'audience', roles: 'admins' }],
    excludeActor: true,
    timeCritical: never,
    digestible: false,
    expiresAt: noExpiry,
    messageKey: (p, club) =>
      club === p.payeeClubId ? 'matchDepositReceived' : 'matchDepositConfirmed',
    params: (p, club, names) => ({ ...matchParams(p, club, names), depositId: p.depositId }),
  }),
  'match.cancelled': rule({
    code: 'match.cancelled',
    category: 'matches',
    type: 'warning',
    recipients: [{ kind: 'audience', roles: 'all' }],
    excludeActor: true,
    // Players may be on their way: a cancellation shortly before kick-off cannot wait.
    timeCritical: (p, now) => new Date(p.startsAt).getTime() - now.getTime() <= 12 * HOUR,
    digestible: false,
    expiresAt: (p) => new Date(p.startsAt),
    messageKey: () => 'matchCancelled',
    params: (p, club, names) => ({
      ...matchParams(p, club, names),
      byUs: p.cancelledByClubId === club ? 1 : 0,
      lateCancel: p.lateCancel ? 1 : 0,
    }),
  }),
  'match.expired': rule({
    code: 'match.expired',
    category: 'matches',
    type: 'info',
    recipients: [{ kind: 'audience', roles: 'admins' }],
    excludeActor: false,
    timeCritical: never,
    digestible: true,
    expiresAt: noExpiry,
    messageKey: () => 'matchExpired',
    params: (p, club, names) => matchParams(p, club, names),
  }),
  'match.result_confirmed': rule({
    code: 'match.result_confirmed',
    category: 'matches',
    type: 'info',
    recipients: [{ kind: 'audience', roles: 'all' }],
    excludeActor: true,
    timeCritical: never,
    digestible: true,
    expiresAt: noExpiry,
    messageKey: (p) => (p.outcome === 'played' ? 'matchResultConfirmed' : 'matchNoShowConfirmed'),
    params: (p, club, names) => {
      const host = club === p.hostClubId
      return {
        ...matchParams(p, club, names),
        scored: p.hostScore === null ? 0 : 1,
        ourScore: (host ? p.hostScore : p.guestScore) ?? '',
        theirScore: (host ? p.guestScore : p.hostScore) ?? '',
        absentSide:
          p.outcome === 'played' ? '' : (p.outcome === 'no_show_host') === host ? 'us' : 'them',
      }
    },
  }),
  'match.deposit_due_soon': rule({
    code: 'match.deposit_due_soon',
    category: 'reminders',
    type: 'warning',
    recipients: [{ kind: 'club_param', param: 'payerClubId', roles: 'admins' }],
    excludeActor: false,
    timeCritical: () => true,
    digestible: false,
    expiresAt: (p) => new Date(p.depositDueAt),
    messageKey: () => 'matchDepositDueSoon',
    params: (p, club, names) => ({ ...matchParams(p, club, names), depositDueAt: p.depositDueAt }),
  }),
  'match.starting_soon': rule({
    code: 'match.starting_soon',
    category: 'reminders',
    type: 'info',
    recipients: [{ kind: 'audience', roles: 'all' }],
    excludeActor: false,
    mutedForAbsent: true,
    timeCritical: () => true,
    digestible: false,
    expiresAt: (p) => new Date(p.startsAt),
    // One message 3 h before: who has not answered is asked in the same breath (ADR 0056).
    messageKey: (_p, _club, attendance) =>
      attendance === 'pending' ? 'matchStartingSoonUnanswered' : 'matchStartingSoon',
    params: (p, club, names) => matchParams(p, club, names),
  }),
  'match.attendance_reminder': rule({
    code: 'match.attendance_reminder',
    category: 'reminders',
    type: 'info',
    recipients: [{ kind: 'attendance_pending' }],
    excludeActor: false,
    mutedForAbsent: true,
    // The day before: it can wait for the morning. The last call is part of match.starting_soon.
    timeCritical: never,
    digestible: false,
    expiresAt: (p) => new Date(p.startsAt),
    messageKey: () => 'matchAttendanceReminder',
    params: (p, club, names) => matchParams(p, club, names),
  }),
  'match.result_confirmation_due': rule({
    code: 'match.result_confirmation_due',
    category: 'reminders',
    type: 'info',
    recipients: [{ kind: 'audience', roles: 'admins' }],
    excludeActor: false,
    timeCritical: never,
    digestible: false,
    expiresAt: noExpiry,
    messageKey: () => 'matchResultConfirmationDue',
    params: (p, club, names) => matchParams(p, club, names),
  }),
  'venue.status_changed': rule({
    code: 'venue.status_changed',
    category: 'venues',
    type: 'info',
    recipients: [{ kind: 'venue_followers', param: 'venueId', roles: 'all' }],
    excludeActor: false,
    timeCritical: never,
    digestible: true,
    expiresAt: noExpiry,
    // A venue nobody named is rendered from its generated label (ADR 0040).
    messageKey: (p) => (p.nameLabel ? 'venueUnnamedStatusChanged' : 'venueStatusChanged'),
    params: (p): NotificationParams =>
      p.nameLabel
        ? {
            venueId: p.venueId,
            labelKey: p.nameLabel.key,
            place: p.nameLabel.params.place,
            from: p.from,
            to: p.to,
          }
        : { venueId: p.venueId, venue: p.venueName, from: p.from, to: p.to },
  }),
  'obligation.overdue': rule({
    code: 'obligation.overdue',
    category: 'payments',
    type: 'warning',
    recipients: [{ kind: 'user_param', clubParam: 'clubId', userParam: 'userId' }],
    excludeActor: false,
    timeCritical: never,
    digestible: true,
    expiresAt: noExpiry,
    messageKey: () => 'obligationOverdue',
    params: (p) => ({ obligationId: p.obligationId, amount: p.amount, dueAt: p.dueAt }),
  }),
  // Club to club (ADR 0031): both clubs' admins, each told from its own side.
  'settlement.obligation_overdue': rule({
    code: 'settlement.obligation_overdue',
    category: 'payments',
    type: 'warning',
    recipients: [{ kind: 'audience', roles: 'admins' }],
    excludeActor: false,
    timeCritical: never,
    digestible: false,
    expiresAt: noExpiry,
    messageKey: (p, clubId) =>
      clubId === p.debtorClubId ? 'settlementOverdueDebtor' : 'settlementOverdueCreditor',
    params: (p, clubId, names) => {
      const other = clubId === p.debtorClubId ? p.creditorClubId : p.debtorClubId
      return {
        obligationId: p.obligationId,
        matchId: p.matchId,
        club: names.get(other) ?? '',
        amount: p.amount,
      }
    },
  }),
  // Both rosters of a played match confirmed (ADR 0039): one invite per participant.
  'player.rating_invite': rule({
    code: 'player.rating_invite',
    category: 'matches',
    type: 'info',
    recipients: [{ kind: 'user_param', clubParam: 'clubId', userParam: 'userId' }],
    excludeActor: false,
    timeCritical: never,
    digestible: false,
    expiresAt: (p) => new Date(p.ratingClosesAt),
    messageKey: () => 'playerRatingInvite',
    params: (p, club, names) => ({
      ...matchParams(p, club, names),
      ratingClosesAt: p.ratingClosesAt,
    }),
  }),
  // Disputed results (ADR 0041): both clubs' admins, who may appeal.
  'match.result_dispute_decided': rule({
    code: 'match.result_dispute_decided',
    category: 'matches',
    type: 'info',
    recipients: [{ kind: 'audience', roles: 'admins' }],
    excludeActor: false,
    timeCritical: never,
    digestible: false,
    expiresAt: noExpiry,
    messageKey: (p) =>
      p.verdict === 'void' ? 'matchResultDisputeVoidDecided' : 'matchResultDisputeDecided',
    params: (p, club, names) => {
      const host = club === p.hostClubId
      return {
        ...matchParams(p, club, names),
        disputeId: p.disputeId,
        final: p.round === 2 ? 1 : 0,
        reason: p.reason,
        scored: p.hostScore === null ? 0 : 1,
        ourScore: (host ? p.hostScore : p.guestScore) ?? '',
        theirScore: (host ? p.guestScore : p.hostScore) ?? '',
        absentSide:
          p.outcome === null || p.outcome === 'played'
            ? ''
            : (p.outcome === 'no_show_host') === host
              ? 'us'
              : 'them',
        appealClosesAt: p.appealClosesAt ?? '',
      }
    },
  }),
  'match.result_dispute_appealed': rule({
    code: 'match.result_dispute_appealed',
    category: 'matches',
    type: 'info',
    recipients: [{ kind: 'audience', roles: 'admins' }],
    excludeActor: true,
    timeCritical: never,
    digestible: false,
    expiresAt: noExpiry,
    messageKey: () => 'matchResultDisputeAppealed',
    params: (p, club, names) => ({
      ...matchParams(p, club, names),
      disputeId: p.disputeId,
      byUs: p.appealedByClubId === club ? 1 : 0,
      reason: p.reason,
    }),
  }),
  'match.voided': rule({
    code: 'match.voided',
    category: 'matches',
    type: 'warning',
    recipients: [{ kind: 'audience', roles: 'all' }],
    excludeActor: false,
    timeCritical: never,
    digestible: true,
    expiresAt: noExpiry,
    messageKey: () => 'matchVoided',
    params: (p, club, names) => ({ ...matchParams(p, club, names), disputeId: p.disputeId }),
  }),
  ...GAME_RULES_BY_CODE,
}

export function ruleFor<C extends NotifiableEventCode>(code: C): NotificationRule<C> {
  return NOTIFICATION_RULES[code] as NotificationRule<C>
}

/** Reminders that members who answered `absent` for the match do not get (ADR 0056). */
export const MUTED_FOR_ABSENT_CODES: readonly NotifiableEventCode[] = Object.values(
  NOTIFICATION_RULES,
)
  .filter((r) => r.mutedForAbsent)
  .map((r) => r.code as NotifiableEventCode)

/** Every message key a rule can produce (kept in step with the web messages files by a test). */
export const RULE_MESSAGE_KEYS = [
  'matchAccepted',
  'matchDepositReceived',
  'matchDepositConfirmed',
  'matchCancelled',
  'matchExpired',
  'matchResultConfirmed',
  'matchNoShowConfirmed',
  'matchDepositDueSoon',
  'matchStartingSoon',
  'matchStartingSoonUnanswered',
  'matchResultConfirmationDue',
  'matchAttendanceReminder',
  'venueStatusChanged',
  'venueUnnamedStatusChanged',
  'obligationOverdue',
  'settlementOverdueDebtor',
  'settlementOverdueCreditor',
  'playerRatingInvite',
  'matchResultDisputeDecided',
  'matchResultDisputeVoidDecided',
  'matchResultDisputeAppealed',
  'matchVoided',
  'gameJoined',
  'gameJoinedWaitlist',
  'gameJoinRequested',
  'gameRequestAccepted',
  'gameRequestWaitlisted',
  'gameWaitlistMovedUp',
  'gameRequestDeclined',
  'gameRemoved',
  'gameChanged',
  'gameCancelled',
  'gamePaymentReminder',
  'gameStartingSoon',
  'digest',
] as const
