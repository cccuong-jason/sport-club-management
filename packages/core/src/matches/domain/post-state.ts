import type { MatchStatus, PostState } from '@scm/contract'

const CANCELLED: readonly MatchStatus[] = [
  'cancelled_by_host',
  'cancelled_by_guest',
  'expired',
  'voided',
]

/**
 * Where a post stands for someone looking for a game (ADR 0052), derived from its status and
 * never stored: open while it waits for an opponent (a draft too), cancelled once cancelled,
 * expired or voided, locked once an opponent took it.
 */
export function postState(status: MatchStatus): PostState {
  if (status === 'draft' || status === 'open') return 'open'
  return CANCELLED.includes(status) ? 'cancelled' : 'locked'
}
