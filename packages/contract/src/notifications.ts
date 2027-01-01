import { z } from 'zod'
import { Id } from './common'
import { GeneratedNameLabel } from './venue-ingest'
import { ProvinceId } from './player-card'
import { VenueSlug, VenueStatus } from './venues'

/*
 * Domain events and notifications (ADR 0029).
 *
 * A domain event says that something happened, as a code plus typed params.
 * It never carries a sentence: clients render notifications from a message key
 * and params in the reader's locale (ADR 0013).
 */

const IsoInstant = z.iso.datetime({ offset: true })

/** Every event code. Mirrored by the CHECK constraint on domain_events.code (parity test). */
export const DomainEventCode = z.enum([
  'match.accepted',
  'match.deposit_paid',
  'match.cancelled',
  'match.expired',
  'match.result_confirmed',
  'match.deposit_due_soon',
  'match.starting_soon',
  'match.result_confirmation_due',
  'match.attendance_reminder',
  'venue.status_changed',
  'obligation.overdue',
  'settlement.obligation_overdue',
  'player.rating_invite',
  'match.result_dispute_decided',
  'match.result_dispute_appealed',
  'match.voided',
  'venue.page_changed',
  'venue.merged',
  // Games individual players join (ADR 0053)
  'game.joined',
  'game.request_accepted',
  'game.waitlist_moved_up',
  'game.removed',
  'game.changed',
  'game.cancelled',
  'game.payment_reminder',
  'game.starting_soon',
])
export type DomainEventCode = z.infer<typeof DomainEventCode>

/**
 * Events no notification rule handles: the outbox queues them for other consumers only
 * (`seo_revalidate`, ADR 0043). A test keeps this list in step with the trigger.
 */
export const SILENT_EVENT_CODES = ['venue.page_changed', 'venue.merged'] as const
export type SilentEventCode = (typeof SILENT_EVENT_CODES)[number]
export type NotifiableEventCode = Exclude<DomainEventCode, SilentEventCode>
export const isSilentEventCode = (code: string): code is SilentEventCode =>
  (SILENT_EVENT_CODES as readonly string[]).includes(code)

/** An area page a venue page belongs to: its province, and its ward when placed in one. */
const PageArea = z.object({
  provinceId: ProvinceId,
  wardSlug: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(80)
    .nullable(),
})

/** Why a venue page changed (ADR 0043). */
export const VenuePageChangeReason = z.enum(['created', 'content', 'indexing', 'placement', 'slug'])
export type VenuePageChangeReason = z.infer<typeof VenuePageChangeReason>

/** Club names are not carried: the dispatcher reads current names when it writes notifications. */
const MatchParties = z.object({
  matchId: Id,
  hostClubId: Id,
  guestClubId: Id,
  venueName: z.string().min(1).max(300),
  startsAt: IsoInstant,
  endsAt: IsoInstant,
})

/**
 * A game individual players join (ADR 0053). `userIds` are the people to tell; the dispatcher
 * keeps only the game's organiser and people who hold or held a place in it.
 */
const GameRef = z.object({
  gameId: Id,
  organiserId: Id,
  sport: z.string().min(1).max(32),
  format: z.enum(['singles', 'doubles', 'open_session', 'fill_in']),
  venueName: z.string().min(1).max(300),
  startsAt: IsoInstant,
  endsAt: IsoInstant,
  userIds: z.array(Id).max(60),
})

/** What changed about a game, for `game.changed`. */
export const GameChange = z.enum([
  'time',
  'venue',
  'capacity',
  'join_mode',
  'leave_cutoff',
  'level',
  'note',
])
export type GameChange = z.infer<typeof GameChange>

/** Typed params of every event code. */
export const DomainEventParams = {
  'match.accepted': MatchParties.extend({
    venueId: Id.nullable(),
    /** Clubs that owe a deposit (empty when the match has none). */
    depositPayerClubIds: z.array(Id).max(2),
    depositDueAt: IsoInstant.nullable(),
  }),
  'match.deposit_paid': MatchParties.extend({
    depositId: Id,
    payerClubId: Id,
    payeeClubId: Id,
    paidAt: IsoInstant,
  }),
  'match.cancelled': MatchParties.extend({
    cancelledByClubId: Id,
    lateCancel: z.boolean(),
  }),
  'match.expired': MatchParties.extend({ guestClubId: Id.nullable() }),
  'match.result_confirmed': MatchParties.extend({
    outcome: z.enum(['played', 'no_show_host', 'no_show_guest']),
    hostScore: z.number().int().min(0).max(99).nullable(),
    guestScore: z.number().int().min(0).max(99).nullable(),
  }),
  'match.deposit_due_soon': MatchParties.extend({
    payerClubId: Id,
    depositDueAt: IsoInstant,
  }),
  'match.starting_soon': MatchParties,
  'match.result_confirmation_due': MatchParties,
  /** Members of both teams who have not said whether they are coming (ADR 0056). */
  'match.attendance_reminder': MatchParties.extend({ hoursBefore: z.number().int().positive() }),
  'venue.status_changed': z
    .object({
      venueId: Id,
      /** Empty for a venue nobody named; `nameLabel` then names it (ADR 0040). */
      venueName: z.string().max(300),
      nameLabel: GeneratedNameLabel.optional(),
      from: VenueStatus,
      to: VenueStatus,
    })
    .refine((p) => p.venueName.length > 0 || p.nameLabel !== undefined, {
      message: 'A venue name or a generated name label is required',
      path: ['venueName'],
    }),
  'obligation.overdue': z.object({
    clubId: Id,
    obligationId: Id,
    userId: Id,
    /** Integer VND. */
    amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    dueAt: IsoInstant,
  }),
  /**
   * A club-to-club settlement obligation (ADR 0026) passed its due time unpaid and the
   * deadline sweeper recorded it overdue (ADR 0031). Audience: both clubs of the match.
   */
  'settlement.obligation_overdue': z.object({
    obligationId: Id,
    matchId: Id,
    hostClubId: Id,
    guestClubId: Id,
    debtorClubId: Id,
    creditorClubId: Id,
    /** Integer VND. */
    amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    dueAt: IsoInstant,
    overdueAt: IsoInstant,
  }),
  /**
   * Both rosters of a played match are confirmed (ADR 0039): one event per participant,
   * inviting them to rate opponents until `ratingClosesAt`. Audience: both clubs.
   */
  'player.rating_invite': MatchParties.extend({
    clubId: Id,
    userId: Id,
    ratingClosesAt: IsoInstant,
  }),
  /**
   * An operator decided a disputed result (ADR 0041). Provisional: either club may appeal
   * until `appealClosesAt`; a round-2 decision is final and has no appeal window.
   */
  'match.result_dispute_decided': MatchParties.extend({
    disputeId: Id,
    round: z.number().int().min(1).max(2),
    verdict: z.enum(['result', 'void']),
    outcome: z.enum(['played', 'no_show_host', 'no_show_guest']).nullable(),
    hostScore: z.number().int().min(0).max(99).nullable(),
    guestScore: z.number().int().min(0).max(99).nullable(),
    reason: z.string().min(1).max(40),
    appealClosesAt: IsoInstant.nullable(),
  }),
  /** A club appealed the decision; it goes back to an operator (ADR 0041). */
  'match.result_dispute_appealed': MatchParties.extend({
    disputeId: Id,
    appealedByClubId: Id,
    reason: z.string().min(1).max(40),
  }),
  /** An operator's void became final: no result, no fault, the deposit is refunded (ADR 0041). */
  'match.voided': MatchParties.extend({ disputeId: Id }),
  /**
   * What a venue page shows changed (content digest, indexing decision, placement or slug;
   * ADR 0043). Areas: where the page is listed now and was listed before, so their pages and
   * sitemaps are revalidated too. No audience: consumed by `seo_revalidate` only.
   */
  'venue.page_changed': z.object({
    venueId: Id,
    slug: VenueSlug,
    previousSlug: VenueSlug.nullable(),
    reasons: z.array(VenuePageChangeReason).min(1).max(5),
    areas: z.array(PageArea).max(4),
  }),
  /** A venue was merged into another one (ADR 0037): its URL now redirects to the survivor. */
  'venue.merged': z.object({
    venueId: Id,
    slug: VenueSlug,
    intoVenueId: Id,
    intoSlug: VenueSlug,
    areas: z.array(PageArea).max(4),
  }),
  /** Someone took, requested or queued for a place: the organiser hears about it. */
  'game.joined': GameRef.extend({
    placeId: Id,
    playerName: z.string().min(1).max(100),
    outcome: z.enum(['confirmed', 'waitlisted', 'requested']),
  }),
  /** The organiser accepted a request: a place, or a place in line. */
  'game.request_accepted': GameRef.extend({
    placeId: Id,
    outcome: z.enum(['confirmed', 'waitlisted']),
  }),
  /** A place opened for the first in line, held until `confirmBy`. */
  'game.waitlist_moved_up': GameRef.extend({ placeId: Id, confirmBy: IsoInstant }),
  /** The organiser removed the player (or turned the request down). */
  'game.removed': GameRef.extend({ placeId: Id, wasRequest: z.boolean() }),
  /** The organiser changed the time, venue or terms. */
  'game.changed': GameRef.extend({ changes: z.array(GameChange).min(1).max(7) }),
  'game.cancelled': GameRef,
  /** A confirmed place on a priced game is still unpaid as kick-off nears. */
  'game.payment_reminder': GameRef.extend({
    placeId: Id,
    amount: z.number().int().positive(),
    paymentRef: z.string().min(4).max(25),
  }),
  /** The game is about to start (ADR 0086): to its host and its confirmed players. */
  'game.starting_soon': GameRef,
} satisfies Record<DomainEventCode, z.ZodObject>

export type DomainEventParamsOf<C extends DomainEventCode> = z.infer<(typeof DomainEventParams)[C]>

/** What a producer hands to the outbox. */
export type DomainEventInput = {
  [C in DomainEventCode]: {
    code: C
    params: DomainEventParamsOf<C>
    /** Clubs the event concerns. The writer must be one of them (RLS). */
    audienceClubIds: string[]
    /** The aggregate the event is about, e.g. ('match', matchId). */
    subject: { type: 'match' | 'venue' | 'obligation' | 'game'; id: string }
    /** Same key, same event: a replayed write never produces a second event. */
    dedupeKey: string
    occurredAt: Date
    /** The user who caused it, when one did (never notified about their own action). */
    actorUserId?: string | null
  }
}[DomainEventCode]

/** Parses an event's params by its code; throws ZodError when they do not match. */
export function parseDomainEventParams<C extends DomainEventCode>(
  code: C,
  params: unknown,
): DomainEventParamsOf<C> {
  return DomainEventParams[code].parse(params) as DomainEventParamsOf<C>
}

/** Groups users can switch on or off per channel. */
export const NotificationCategory = z.enum(['matches', 'payments', 'reminders', 'venues', 'club'])
export type NotificationCategory = z.infer<typeof NotificationCategory>

/**
 * Where a notification goes. `in_app` is the notification record itself (the inbox) and is
 * always on; the others are copies sent through a provider. Push is the primary out-of-app
 * channel, to browsers (`web_push`) and to the mobile app (`mobile_push`, ADR 0082); SMS carries
 * critical messages only (ADR 0030). Zalo is not a player channel (owner decision, 2026-12-04).
 * Channels are added over time: a client ignores the ones it does not know.
 */
export const NotificationChannelKind = z.enum(['in_app', 'web_push', 'mobile_push', 'sms', 'email'])
export type NotificationChannelKind = z.infer<typeof NotificationChannelKind>

export const ExternalChannelKind = NotificationChannelKind.exclude(['in_app'])
export type ExternalChannelKind = z.infer<typeof ExternalChannelKind>

/**
 * Channels a stored delivery row may name: the current ones plus `zalo`, retired as a player
 * channel and kept only so delivery history stays valid. Nothing plans or sends `zalo` now.
 */
export const StoredDeliveryChannel = z.enum([...ExternalChannelKind.options, 'zalo'])
export type StoredDeliveryChannel = z.infer<typeof StoredDeliveryChannel>

/**
 * Categories that can carry an SMS at all: the critical messages (deposit due soon, match
 * starting soon, match cancelled) live here. Other categories never reach SMS, so their
 * preferences have no SMS switch.
 */
export const SMS_CATEGORIES = [
  'matches',
  'reminders',
] as const satisfies readonly NotificationCategory[]

/** Whether a category x channel pair exists in the preferences matrix. */
export function isPreferencePair(
  category: NotificationCategory,
  channel: ExternalChannelKind,
): boolean {
  return channel !== 'sms' || (SMS_CATEGORIES as readonly string[]).includes(category)
}

/**
 * How much a message matters, which decides its channels, push urgency and TTL:
 * `critical` may fall back to SMS, `low` is sent with low push urgency.
 */
export const NotificationCriticality = z.enum(['critical', 'normal', 'low'])
export type NotificationCriticality = z.infer<typeof NotificationCriticality>

/** Delivery states. Mirrored by a CHECK constraint (parity test). */
export const DeliveryStatus = z.enum([
  'pending',
  'sending',
  'sent',
  'failed',
  'cancelled',
  'digested',
])
export type DeliveryStatus = z.infer<typeof DeliveryStatus>

/** Why a delivery attempt did not succeed. Stable codes, never provider text. */
export const DeliveryErrorCode = z.enum([
  'channel_not_configured',
  'template_not_configured',
  'no_address',
  'invalid_address',
  'subscription_gone',
  'rejected',
  'rate_limited',
  'provider_unavailable',
  'timeout',
  'network_error',
  'retries_exhausted',
  'expired',
  'unknown',
  /** Web push: even the minimal payload exceeds the push service limit. */
  'payload_too_large',
  /** A fallback that was not needed: the recipient saw the message (read or push receipt). */
  'acknowledged',
  /** A fallback that was not needed: the primary channel delivered it. */
  'primary_delivered',
  /**
   * The recipient is no longer coming: they answered `absent` for the match (ADR 0056), or left the
   * game, or it was cancelled or moved (ADR 0086), before the message went out.
   */
  'recipient_absent',
  /** Cost guards (ADR 0030): the recipient's SMS for the local day, or everyone's. */
  'sms_user_cap',
  'sms_budget_exhausted',
])
export type DeliveryErrorCode = z.infer<typeof DeliveryErrorCode>

export const NotificationErrorCode = z.enum([
  'preferences_version_conflict',
  'not_following',
  /** A test push was asked for but the caller has no push subscription (or no device). */
  'no_push_subscription',
])
export type NotificationErrorCode = z.infer<typeof NotificationErrorCode>

// ---------------------------------------------------------------------------
// API

const NotificationParamValue = z.union([z.string(), z.number()])

export const NotificationItem = z.object({
  id: Id,
  type: z.enum(['info', 'success', 'warning']),
  category: NotificationCategory.nullable(),
  /** Key under `Notifications.messages` in the web messages files. */
  messageKey: z.string(),
  /** Message values; `amount` and `*Amount` are integer VND. */
  params: z.record(z.string(), NotificationParamValue),
  link: z.string().nullable(),
  readAt: IsoInstant.nullable(),
  createdAt: IsoInstant,
})
export type NotificationItem = z.infer<typeof NotificationItem>

export const NotificationListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** Cursor from the previous page (`nextCursor`). */
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,200}$/)
    .optional(),
  unreadOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
})
export type NotificationListQuery = z.infer<typeof NotificationListQuery>

export const NotificationPage = z.object({
  items: z.array(NotificationItem),
  unread: z.number().int().nonnegative(),
  nextCursor: z.string().nullable(),
})
export type NotificationPage = z.infer<typeof NotificationPage>

/** A row of the caller's own inbox: every club's and their own, so it says what it is about. */
export const MyNotificationItem = NotificationItem.extend({
  /** The club it belongs to; null for the person's own (games). */
  clubId: Id.nullable(),
  /** The game it is about, to open on a tap; null when it is about something else. */
  gameId: Id.nullable(),
})
export type MyNotificationItem = z.infer<typeof MyNotificationItem>

export const MyNotificationPage = NotificationPage.extend({ items: z.array(MyNotificationItem) })
export type MyNotificationPage = z.infer<typeof MyNotificationPage>

export const MarkAllReadResponse = z.object({ updated: z.number().int().nonnegative() })

/** Minutes after local midnight in Asia/Ho_Chi_Minh, as HH:mm. */
const LocalTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm')

export const QuietHours = z
  .object({ start: LocalTime, end: LocalTime })
  .refine((q) => q.start !== q.end, { message: 'start and end must differ', path: ['end'] })
export type QuietHours = z.infer<typeof QuietHours>

export const ChannelPreference = z
  .object({
    category: NotificationCategory,
    channel: ExternalChannelKind,
    enabled: z.boolean(),
  })
  .refine((p) => isPreferencePair(p.category, p.channel), {
    message: `SMS is only available for ${SMS_CATEGORIES.join(', ')}`,
    path: ['channel'],
  })
export type ChannelPreference = z.infer<typeof ChannelPreference>

export const NotificationPreferences = z.object({
  /**
   * One entry per category x external channel pair (SMS only where it exists). In-app is always
   * on. Skip entries of a channel you do not know: new channels are added here.
   */
  channels: z.array(ChannelPreference),
  /** Interrupting channels wait until the end of quiet hours (time zone Asia/Ho_Chi_Minh). */
  quietHours: QuietHours.nullable(),
  /** Bursts of updates are sent as one summary per channel. */
  digest: z.boolean(),
  /** Pass it back on PUT; a stale version is 409 `preferences_version_conflict`. */
  version: z.number().int().nonnegative(),
})
export type NotificationPreferences = z.infer<typeof NotificationPreferences>

export const UpdateNotificationPreferences = z.object({
  /** Only the listed pairs change. */
  channels: z.array(ChannelPreference).max(40).default([]),
  /** Omit to keep; null turns quiet hours off. */
  quietHours: QuietHours.nullable().optional(),
  digest: z.boolean().optional(),
  /** Optimistic concurrency: the version this update was based on. */
  version: z.number().int().nonnegative().optional(),
})
export type UpdateNotificationPreferences = z.infer<typeof UpdateNotificationPreferences>

const base64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/)

/** A browser PushSubscription as `subscription.toJSON()` gives it. */
export const PushSubscriptionInput = z.object({
  endpoint: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .refine((u) => !/\s/.test(u), 'Invalid endpoint'),
  expirationTime: z.number().int().nonnegative().nullable().optional(),
  keys: z.object({
    p256dh: base64url.min(80).max(120),
    auth: base64url.min(16).max(40),
  }),
})
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInput>

export const PushSubscriptionView = z.object({ id: Id, createdAt: IsoInstant })
export type PushSubscriptionView = z.infer<typeof PushSubscriptionView>

export const VapidKeyResponse = z.object({
  /** Application server key for PushManager.subscribe(); null when web push is not configured. */
  publicKey: z.string().nullable(),
})

export const VenueFollowView = z.object({ venueId: Id, createdAt: IsoInstant })
export const VenueFollowList = z.object({ items: z.array(VenueFollowView) })

/** Result of a test push to the caller's own devices. */
export const PushTestResult = z.object({
  /** Subscriptions or devices of the caller (one per browser, or per installed app). */
  devices: z.number().int().nonnegative(),
  /** Accepted by the push service. */
  delivered: z.number().int().nonnegative(),
  /** Gone, and deleted. */
  removed: z.number().int().nonnegative(),
})
export type PushTestResult = z.infer<typeof PushTestResult>

/**
 * What the service worker receives (JSON, encrypted by the push protocol). `tag` collapses
 * repeats of one notification on a device; `minimal` payloads carry no params (the worker
 * fetches the inbox instead) because the full one did not fit the push size limit.
 */
export const WebPushPayload = z.object({
  v: z.literal(1),
  notificationId: z.string(),
  clubId: z.string().nullable(),
  category: z.string(),
  messageKey: z.string(),
  params: z.record(z.string(), NotificationParamValue),
  link: z.string().nullable(),
  tag: z.string(),
  minimal: z.boolean(),
  /** Ask the service worker to post a receipt (shown) so a pending SMS fallback is skipped. */
  receipt: z.boolean(),
})
export type WebPushPayload = z.infer<typeof WebPushPayload>

/**
 * The `data` of a push to the mobile app: strings only, next to the finished text. `type` is the
 * message key. `notificationId` is the `id` of the row in `/v1/me/notifications`, whose routes read
 * and acknowledge it. `clubId` is there when the notification belongs to a club. Never add a key named `body`: the app's push library (expo-notifications)
 * parses it in a way of its own. Title and text are in FCM's `notification` block.
 */
export const MobilePushData = z.object({
  type: z.string(),
  notificationId: Id,
  gameId: Id.optional(),
  clubId: Id.optional(),
})
export type MobilePushData = z.infer<typeof MobilePushData>
