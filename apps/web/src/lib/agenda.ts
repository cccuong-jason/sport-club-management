import type { AgendaItem } from './server/player'
import { shiftDay, vnDayKey } from './week'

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

/**
 * The schedule's lead sentence (a key of `Lead.schedule`): how many the coming seven days hold and
 * where the soonest of them stands. `first` is that one, for its day in words.
 */
export function agendaLead(
  items: readonly AgendaItem[],
  now: Date,
): {
  key: 'lead' | 'leadReady' | 'leadOpen' | 'leadLater' | 'leadEmpty'
  count: number
  first: AgendaItem | null
} {
  // An event without a time counts as its whole day, one that has begun is no longer ahead.
  const ahead = items.filter(
    (i) =>
      !['away', 'cancelled'].includes(agendaGroup(i)) &&
      (i.startsAt >= now || (i.kind === 'event' && !i.startTime)),
  )
  const end = shiftDay(vnDayKey(now), 7)
  const week = ahead.filter((i) => vnDayKey(i.startsAt) < end)
  const first = week[0] ?? ahead[0] ?? null
  if (!first) return { key: 'leadEmpty', count: 0, first }
  if (week.length === 0) return { key: 'leadLater', count: 0, first }
  const key = { answer: 'lead', accepted: 'leadReady' }[agendaGroup(first) as string] ?? 'leadOpen'
  return { key: key as 'lead' | 'leadReady' | 'leadOpen', count: week.length, first }
}
