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

/** What the viewer goes to or may still go to: not called off and not declined. */
export const isLive = (i: AgendaItem) => !['away', 'cancelled'].includes(agendaGroup(i))

const DAY = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

/** A day key from the address, or null when there is no such day. */
export const dayOf = (raw: string | undefined): string | null =>
  raw && DAY.test(raw) && shiftDay(raw, 0) === raw ? raw : null

/**
 * The day a month opens on when nobody chose one: in this month today or the next day with something
 * on, in another the first such day, and none at all in an empty month.
 */
export function openingDay(
  month: string,
  today: string,
  items: readonly AgendaItem[],
): string | null {
  const days = items.filter(isLive).map((i) => vnDayKey(i.startsAt))
  if (!today.startsWith(month)) return days.find((d) => d.startsWith(month)) ?? null
  return days.find((d) => d >= today && d.startsWith(month)) ?? today
}

export type PartOfDay = 'morning' | 'noon' | 'afternoon' | 'evening'

/**
 * What a day holds, as the key of a sentence under `Lead.schedule.day`. Only what is agreed and played
 * by the viewer is told as playing.
 */
export function daySay(
  items: readonly AgendaItem[],
): 'free' | 'off' | 'playOne' | 'playTwo' | 'playMany' | 'agreed' | 'open' {
  if (items.length === 0) return 'free'
  const live = items.filter(isLive)
  if (live.length === 0) return 'off'
  if (live.some((i) => agendaGroup(i) !== 'accepted')) return 'open'
  const playing = live.every(
    (i) => (i.kind !== 'game' || i.place !== null) && (i.kind !== 'event' || i.startTime),
  )
  if (!playing) return 'agreed'
  return live.length === 1 ? 'playOne' : live.length === 2 ? 'playTwo' : 'playMany'
}
