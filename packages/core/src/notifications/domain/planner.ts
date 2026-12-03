import { ExternalChannelKind } from '@scm/contract'
import type { ResolvedPreferences } from './preferences'
import type { ClubNames, NotificationRule } from './rules'
import { releaseAfterQuietHours } from './time'
import type { PlannedDelivery, PlannedNotification, Recipient, StoredEvent } from './types'

/** Digestible updates wait this long so a burst can be sent as one summary. */
export const DIGEST_WINDOW_MS = 2 * 60_000

export type PlanInput = {
  event: StoredEvent
  rule: NotificationRule
  recipients: readonly Recipient[]
  /** Missing users get the defaults. */
  preferences: ReadonlyMap<string, ResolvedPreferences>
  defaults: ResolvedPreferences
  /** External channels each user can be reached on (has a push subscription, a phone, an email). */
  reachable: ReadonlyMap<string, ReadonlySet<ExternalChannelKind>>
  /** Current names of the clubs involved (for the opponent's name). */
  clubNames: ClubNames
  now: Date
  newId: () => string
}

export type Plan = { notifications: PlannedNotification[]; deliveries: PlannedDelivery[] }

/** Unique (club, user) pairs, minus the actor when the rule says so. Order kept. */
export function selectRecipients(
  recipients: readonly Recipient[],
  actorUserId: string | null,
  excludeActor: boolean,
): Recipient[] {
  const seen = new Set<string>()
  const out: Recipient[] = []
  for (const r of recipients) {
    const key = `${r.clubId}/${r.userId}`
    if (seen.has(key)) continue
    seen.add(key)
    if (excludeActor && actorUserId !== null && r.userId === actorUserId) continue
    out.push(r)
  }
  return out
}

/**
 * Turns one event into in-app notifications (one per recipient and club) and
 * the external deliveries each recipient's preferences allow. Pure: ids and
 * time come from the input. Dedupe keys derive from the event's, so replaying
 * the same event never notifies anyone twice (unique index).
 */
export function planEvent(input: PlanInput): Plan {
  const { event, rule, now } = input
  // The rule is chosen by the event's code; the cast pairs them for the compiler.
  const r = rule as unknown as NotificationRule<typeof event.code>
  const params = event.params as never
  const timeCritical = r.timeCritical(params, now)
  const expiresAt = r.expiresAt(params)
  const notifications: PlannedNotification[] = []
  const deliveries: PlannedDelivery[] = []
  if (expiresAt && expiresAt.getTime() <= now.getTime()) return { notifications, deliveries }

  for (const who of selectRecipients(input.recipients, event.actorUserId, r.excludeActor)) {
    const prefs = input.preferences.get(who.userId) ?? input.defaults
    const n: PlannedNotification = {
      id: input.newId(),
      clubId: who.clubId,
      recipientId: who.userId,
      eventId: event.id,
      category: r.category,
      type: r.type,
      messageKey: r.messageKey(params, who.clubId),
      params: r.params(params, who.clubId, input.clubNames),
      link: null,
      dedupeKey: `event:${event.dedupeKey}`,
    }
    notifications.push(n)

    const reachable = input.reachable.get(who.userId)
    const digestible = r.digestible && prefs.digest && !timeCritical
    const earliest = digestible ? new Date(now.getTime() + DIGEST_WINDOW_MS) : now
    const notBefore = timeCritical ? now : releaseAfterQuietHours(earliest, prefs.quiet)
    if (expiresAt && notBefore.getTime() >= expiresAt.getTime()) continue
    for (const channel of ExternalChannelKind.options) {
      if (!prefs.enabled(r.category, channel) || !reachable?.has(channel)) continue
      deliveries.push({
        id: input.newId(),
        notificationId: n.id,
        clubId: who.clubId,
        recipientId: who.userId,
        channel,
        category: r.category,
        timeCritical,
        digestible,
        notBefore,
        expiresAt,
      })
    }
  }
  return { notifications, deliveries }
}
