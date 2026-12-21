import type { GameFormat, MatchStatus, SlotState } from '@scm/contract'

/**
 * A post with capacity is "almost full" when at most this share of its places is left
 * (at least one place), and only from this many places up: two singles players or a
 * three-player fill-in are never "almost full", they are open or full.
 */
export const SLOT_RULES = { almostFullShare: 0.2, almostFullMinCapacity: 5 } as const

const CANCELLED: readonly MatchStatus[] = [
  'cancelled_by_host',
  'cancelled_by_guest',
  'expired',
  'voided',
]

export type SlotFacts = {
  status: MatchStatus
  format: GameFormat
  capacity: number | null
  slotsFilled: number
  waitlist: boolean
}

/**
 * Where a post's places stand (ADR 0052), derived and never stored. A post that no longer
 * takes anyone is cancelled (cancelled, expired or voided) or locked (its opponent or
 * roster is settled). An open team match waits for one team, so it is open; a post with
 * capacity is full (or waitlist when the host keeps one), almost full or open.
 */
export function slotState(p: SlotFacts): SlotState {
  if (CANCELLED.includes(p.status)) return 'cancelled'
  if (p.status !== 'open' && p.status !== 'draft') return 'locked'
  if (p.format === 'team_match' || p.capacity === null) return 'open'
  const left = p.capacity - p.slotsFilled
  if (left <= 0) return p.waitlist ? 'waitlist' : 'full'
  if (
    p.capacity >= SLOT_RULES.almostFullMinCapacity &&
    left <= Math.max(1, Math.floor(p.capacity * SLOT_RULES.almostFullShare))
  )
    return 'almost_full'
  return 'open'
}

/** Places still open; null for a team match. */
export function slotsLeft(p: Pick<SlotFacts, 'capacity' | 'slotsFilled'>): number | null {
  return p.capacity === null ? null : Math.max(0, p.capacity - p.slotsFilled)
}
