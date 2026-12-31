import type { AgendaItem } from './server/player'

/*
 * How the schedule sorts the player's own matches, sessions and games. Pure, so it is tested without a
 * database.
 */

export const isCancelled = (i: AgendaItem) =>
  i.kind === 'match' ? i.postState === 'cancelled' : i.kind === 'game' && i.cancelled

/** Where an item stands for the viewer: the schedule's groups, in the page's order. */
export const AGENDA_GROUPS = ['answer', 'accepted', 'open', 'away', 'cancelled'] as const
export type AgendaGroup = (typeof AGENDA_GROUPS)[number]

/**
 * `answer` waits for the viewer, `accepted` is agreed, `open` waits for somebody else (or has no
 * answer to give any more), `away` was declined.
 */
export function agendaGroup(item: AgendaItem): AgendaGroup {
  if (isCancelled(item)) return 'cancelled'
  if (item.kind === 'event') {
    if (item.myRsvp === 'yes') return 'accepted'
    if (item.myRsvp === 'no') return 'away'
    return item.myRsvp === null && item.rsvpOpen ? 'answer' : 'open'
  }
  if (item.kind === 'game') {
    // A move-up offer lapses: the one game state with something to do (ADR 0053).
    if (item.place === 'offered') return 'answer'
    return item.place === null || item.place === 'confirmed' ? 'accepted' : 'open'
  }
  if (item.needsAttendance) return 'answer'
  if (item.attendance?.mine === 'absent') return 'away'
  return item.status === 'confirmed' ? 'accepted' : 'open'
}
