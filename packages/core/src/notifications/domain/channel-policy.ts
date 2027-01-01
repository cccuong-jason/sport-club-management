import {
  isPreferencePair,
  type DeliveryStatus,
  type ExternalChannelKind,
  type NotificationCategory,
  type NotificationCriticality,
} from '@scm/contract'
import type { FallbackWhen } from '../../db/notification-schema'
import type { ResolvedPreferences } from './preferences'
import type { RULE_MESSAGE_KEYS } from './rules'
import { releaseAfterQuietHours } from './time'

/*
 * Channel routing (ADR 0030, owner decision 2026-12-04). In-app always. Push is the
 * primary out-of-app channel, in the browser and in the mobile app (ADR 0082; a person who has
 * both gets both); email is optional. SMS costs money and carries only critical
 * messages: as a fallback when the push was not acknowledged in time, or at once when the
 * recipient has no push channel. Quiet hours hold every channel back except for
 * time-critical messages. Cost guards (SMS per user and per day) are enforced at send time.
 */

export type KeyPolicy = {
  criticality: NotificationCriticality
  /** Channels sent at once (preferences, reachability and quiet hours permitting), in order. */
  primary: readonly Exclude<ExternalChannelKind, 'sms'>[]
  /**
   * SMS for a critical key: `afterMs` after the primary send when it is still needed
   * (`when`), or at once when no acknowledging primary channel reaches the recipient.
   */
  sms: { afterMs: number; when: FallbackWhen } | null
}

const MINUTE = 60_000
const normal: KeyPolicy = {
  criticality: 'normal',
  primary: ['web_push', 'mobile_push', 'email'],
  sms: null,
}
const low: KeyPolicy = {
  criticality: 'low',
  primary: ['web_push', 'mobile_push', 'email'],
  sms: null,
}
const critical = (afterMinutes: number): KeyPolicy => ({
  criticality: 'critical',
  primary: ['web_push', 'mobile_push', 'email'],
  sms: { afterMs: afterMinutes * MINUTE, when: 'unacknowledged' },
})

/** One policy per message key a rule can produce (a test keeps it complete). */
export const CHANNEL_POLICY: Record<(typeof RULE_MESSAGE_KEYS)[number], KeyPolicy> = {
  matchAccepted: normal,
  matchDepositReceived: normal,
  matchDepositConfirmed: normal,
  // Players may be on their way: owner's list of critical messages.
  matchCancelled: critical(10),
  matchExpired: low,
  matchResultConfirmed: low,
  matchNoShowConfirmed: normal,
  // The reminder fires 2 h before the deadline; 15 min leaves time to pay.
  matchDepositDueSoon: critical(15),
  // The reminder fires 3 h before kick-off.
  matchStartingSoon: critical(10),
  // The same reminder for a member who has not answered, with the question added (ADR 0056).
  matchStartingSoonUnanswered: critical(10),
  matchResultConfirmationDue: normal,
  // Push and email only: SMS stays with the owner's critical list (ADR 0030).
  matchAttendanceReminder: normal,
  venueStatusChanged: low,
  venueUnnamedStatusChanged: low,
  obligationOverdue: normal,
  // Club-to-club money past due (ADR 0031): admins act within days, no SMS cost.
  settlementOverdueDebtor: normal,
  settlementOverdueCreditor: normal,
  // An invitation, open for 72 h: never worth an SMS.
  playerRatingInvite: low,
  // Disputed results (ADR 0041): an appeal window of days, no SMS cost.
  matchResultDisputeDecided: normal,
  matchResultDisputeVoidDecided: normal,
  matchResultDisputeAppealed: normal,
  matchVoided: normal,
  // Games individual players join (ADR 0053).
  gameJoined: low,
  gameJoinedWaitlist: low,
  gameJoinRequested: normal,
  gameRequestAccepted: normal,
  gameRequestWaitlisted: normal,
  // A place is held for 30 min to 2 h. SMS stays with the owner's critical list (ADR 0030)
  // until the owner adds game keys to it (open question in ADR 0053).
  gameWaitlistMovedUp: normal,
  gameRequestDeclined: normal,
  gameRemoved: normal,
  gameChanged: normal,
  gameCancelled: normal,
  gamePaymentReminder: normal,
  gameStartingSoon: normal,
  digest: low,
}

/** Messages that reach a device first: a receipt from it can cancel an SMS fallback. */
export const ACKNOWLEDGING_CHANNELS: readonly ExternalChannelKind[] = ['web_push', 'mobile_push']

/** The policy of a message key; keys without one (older notifications) are `normal`. */
export function policyFor(messageKey: string): KeyPolicy {
  return Object.hasOwn(CHANNEL_POLICY, messageKey)
    ? CHANNEL_POLICY[messageKey as keyof typeof CHANNEL_POLICY]
    : normal
}

export function criticalityOf(messageKey: string): NotificationCriticality {
  return policyFor(messageKey).criticality
}

export type RouteInput = {
  messageKey: string
  category: NotificationCategory
  /** Ignores quiet hours (deadline reminders, a cancellation shortly before kick-off). */
  timeCritical: boolean
  prefs: ResolvedPreferences
  /** Channels the recipient has an address for (push subscription, mobile number, email). */
  reachable: ReadonlySet<ExternalChannelKind>
  /** Earliest send (after the digest window for digestible updates). */
  earliest: Date
  /** Nothing is sent at or after this instant. */
  expiresAt: Date | null
  policy?: KeyPolicy
}

export type RoutedDelivery = {
  channel: ExternalChannelKind
  notBefore: Date
  /** Set on an SMS that is a fallback: sent only if still needed when due. */
  fallbackWhen: FallbackWhen | null
}

/** The external deliveries of one notification for one recipient. Pure. */
export function routeDeliveries(input: RouteInput): RoutedDelivery[] {
  const policy = input.policy ?? policyFor(input.messageKey)
  const { prefs, category, reachable } = input
  const release = (d: Date) => (input.timeCritical ? d : releaseAfterQuietHours(d, prefs.quiet))
  const primaryAt = release(input.earliest)
  const out: RoutedDelivery[] = []
  for (const channel of policy.primary) {
    if (prefs.enabled(category, channel) && reachable.has(channel)) {
      out.push({ channel, notBefore: primaryAt, fallbackWhen: null })
    }
  }
  if (
    policy.criticality === 'critical' &&
    policy.sms &&
    isPreferencePair(category, 'sms') &&
    prefs.enabled(category, 'sms') &&
    reachable.has('sms')
  ) {
    const acknowledging = out.some((d) => ACKNOWLEDGING_CHANNELS.includes(d.channel))
    out.push(
      acknowledging
        ? {
            channel: 'sms',
            notBefore: release(new Date(primaryAt.getTime() + policy.sms.afterMs)),
            fallbackWhen: policy.sms.when,
          }
        : { channel: 'sms', notBefore: primaryAt, fallbackWhen: null },
    )
  }
  const expires = input.expiresAt?.getTime()
  return expires === undefined ? out : out.filter((d) => d.notBefore.getTime() < expires)
}

export type FallbackDecision =
  { send: true } | { send: false; reason: 'acknowledged' | 'primary_delivered' }

/**
 * Whether a due SMS fallback still goes out. Read in the app or shown by the service
 * worker: never. For `undelivered` fallbacks, a primary delivery that was sent also
 * cancels it.
 */
export function fallbackDecision(input: {
  when: FallbackWhen
  readAt: Date | null
  acknowledgedAt: Date | null
  primaryStatuses: readonly DeliveryStatus[]
}): FallbackDecision {
  if (input.readAt || input.acknowledgedAt) return { send: false, reason: 'acknowledged' }
  if (input.when === 'undelivered' && input.primaryStatuses.includes('sent')) {
    return { send: false, reason: 'primary_delivered' }
  }
  return { send: true }
}

/** Push delivery traits per criticality (RFC 8030 Urgency, TTL ceiling in seconds). */
export const PUSH_TRAITS: Record<
  NotificationCriticality,
  { urgency: 'high' | 'normal' | 'low'; maxTtlSeconds: number }
> = {
  critical: { urgency: 'high', maxTtlSeconds: 4 * 3600 },
  normal: { urgency: 'normal', maxTtlSeconds: 24 * 3600 },
  low: { urgency: 'low', maxTtlSeconds: 3 * 24 * 3600 },
}

/** Push urgency: time-critical messages are always `high`. */
export function pushUrgency(
  criticality: NotificationCriticality,
  timeCritical: boolean,
): 'high' | 'normal' | 'low' {
  return timeCritical ? 'high' : PUSH_TRAITS[criticality].urgency
}

/**
 * Push TTL in seconds: until the message stops being useful, within the criticality's ceiling.
 * Never longer, not even by seconds: an offer that is over must not reach a phone that comes
 * online late. At 0 a push service delivers now or not at all.
 */
export function pushTtlSeconds(
  expiresAt: Date | null,
  now: Date,
  criticality: NotificationCriticality = 'normal',
): number {
  const max = PUSH_TRAITS[criticality].maxTtlSeconds
  if (!expiresAt) return max
  return Math.max(0, Math.min(max, Math.floor((expiresAt.getTime() - now.getTime()) / 1000)))
}
