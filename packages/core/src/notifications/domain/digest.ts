import type { NotificationCategory } from '@scm/contract'

/** Two or more due digestible updates for one person, channel and club become one summary. */
export const DIGEST_MIN_ITEMS = 2
/** A summary never folds in more than this many updates (the rest go in the next one). */
export const DIGEST_MAX_ITEMS = 50

export type DigestCandidate = {
  id: string
  category: NotificationCategory
  digestible: boolean
}

export type DigestDecision =
  | { mode: 'single' }
  | {
      mode: 'digest'
      /** Deliveries the summary replaces (the lead included). */
      memberIds: string[]
      messageKey: 'digest'
      params: { count: number; category: NotificationCategory | 'mixed' }
    }

/**
 * Whether the lead delivery goes out alone or as a summary of the due,
 * digestible deliveries of the same person, channel and club (`group`, which
 * may include the lead). Non-digestible leads always go alone.
 */
export function decideDigest(
  lead: DigestCandidate,
  group: readonly DigestCandidate[],
): DigestDecision {
  if (!lead.digestible) return { mode: 'single' }
  const members = [lead, ...group.filter((g) => g.digestible && g.id !== lead.id)].slice(
    0,
    DIGEST_MAX_ITEMS,
  )
  if (members.length < DIGEST_MIN_ITEMS) return { mode: 'single' }
  const categories = new Set(members.map((m) => m.category))
  return {
    mode: 'digest',
    memberIds: members.map((m) => m.id),
    messageKey: 'digest',
    params: {
      count: members.length,
      category: categories.size === 1 ? members[0]!.category : 'mixed',
    },
  }
}
