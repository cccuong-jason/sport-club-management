import type { FallbackWhen } from '../../db/notification-schema'
import type {
  DomainEventCode,
  DomainEventParamsOf,
  ExternalChannelKind,
  NotificationCategory,
} from '@scm/contract'

/** An event as read back from the outbox, params parsed by its code. */
export type StoredEvent<C extends DomainEventCode = DomainEventCode> = {
  [K in C]: {
    id: string
    code: K
    params: DomainEventParamsOf<K>
    audienceClubIds: string[]
    subjectType: string
    subjectId: string
    dedupeKey: string
    occurredAt: Date
    actorUserId: string | null
  }
}[C]

/** Values for a notification message. `amount` and `*Amount` are integer VND. */
export type { NotificationParams } from '../../repositories/notifications'
import type { NotificationParams } from '../../repositories/notifications'

export type NotificationKind = 'info' | 'success' | 'warning'

/**
 * A member of a club who should hear about an event, with their role there; clubId is null for
 * a person's own notifications (games, ADR 0053).
 */
export type Recipient = {
  clubId: string | null
  userId: string
  role: 'admin' | 'member'
  /** Their answer for the event's match, while it is confirmed (ADR 0056). */
  attendance?: RecipientAttendance
}

/** `absent` is left unset: those members get no reminders, and no other message depends on it. */
export type RecipientAttendance = 'going' | 'pending'

/** One in-app notification to write. */
export type PlannedNotification = {
  id: string
  clubId: string | null
  recipientId: string
  eventId: string
  category: NotificationCategory
  type: NotificationKind
  messageKey: string
  params: NotificationParams
  link: string | null
  dedupeKey: string
}

/** One external copy of a notification to send later. */
export type PlannedDelivery = {
  id: string
  notificationId: string
  clubId: string | null
  recipientId: string
  channel: ExternalChannelKind
  category: NotificationCategory
  timeCritical: boolean
  digestible: boolean
  /** Not before this instant (burst window, quiet hours). */
  notBefore: Date
  /** Useless after this instant (a reminder for a passed deadline). */
  expiresAt: Date | null
  /** An SMS fallback: sent only if still needed when due (ADR 0030). */
  fallbackWhen: FallbackWhen | null
}
