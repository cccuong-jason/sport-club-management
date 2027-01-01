import type { AgendaItem } from './server/player'
import { dayStart, shiftDay, vnDayKey } from './week'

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

/** The match's own sport; a club's event is played in the club's. */
export const sportOf = (i: AgendaItem) => (i.kind === 'match' ? i.matchSport : i.sport)

/** The id behind an item's key ("game:…"). */
export const idOf = (i: AgendaItem) => i.key.slice(i.key.indexOf(':') + 1)

/** An event's own hour; its date is stored at midnight. */
export function startOf(i: AgendaItem): Date {
  if (i.kind !== 'event' || !i.startTime) return i.startsAt
  return new Date(`${vnDayKey(i.startsAt)}T${i.startTime.slice(0, 5)}:00+07:00`)
}

/** Ended; an event, which has no end, is over with its day. */
export const isOver = (i: AgendaItem, now: Date) =>
  (i.endsAt ?? dayStart(shiftDay(vnDayKey(i.startsAt), 1))) < now

/** Players a side needs on each pitch. */
const SIDE_SIZE = { five_a_side: 5, seven_a_side: 7, eleven_a_side: 11, futsal: 5 } as const

/** The shirts of an item: a game's places, or the viewer's side of a match; null when the size is not known. */
export function placesOf(
  i: AgendaItem,
): { taken: number; capacity: number; mine: 'in' | null } | null {
  if (i.kind === 'game')
    return { taken: i.taken, capacity: i.capacity, mine: i.place === 'confirmed' ? 'in' : null }
  if (i.kind !== 'match' || !i.attendance || !i.pitchType) return null
  return {
    taken: i.attendance.going,
    capacity: SIDE_SIZE[i.pitchType],
    mine: i.attendance.mine === 'going' ? 'in' : null,
  }
}

/** A day's items as they are shown: what is still to come first, then what is over, then what is off. */
export function dayOrder(items: readonly AgendaItem[], now: Date): AgendaItem[] {
  const rank = (i: AgendaItem) => (!isLive(i) ? 2 : isOver(i, now) ? 1 : 0)
  return [...items].sort((a, b) => rank(a) - rank(b) || startOf(a).getTime() - startOf(b).getTime())
}

/** The next game or session the viewer goes to: the dark one of the month. */
export function nextItem(items: readonly AgendaItem[], now: Date): AgendaItem | null {
  return dayOrder(items, now).find((i) => agendaGroup(i) === 'accepted' && !isOver(i, now)) ?? null
}

/** How a day with items (in `dayOrder`) stands in the month; the first of them stands for them all. */
export function dayTone(
  items: readonly AgendaItem[],
  next: AgendaItem | null,
  now: Date,
): 'next' | 'waiting' | 'past' | 'plain' {
  const [first] = items
  if (!first || !isLive(first) || isOver(first, now)) return 'past'
  if (first.key === next?.key) return 'next'
  const waits = items.some((i) => agendaGroup(i) === 'answer' && !isOver(i, now))
  return waits ? 'waiting' : 'plain'
}

/**
 * The day whose game a phone shows when nobody pressed one: in this month today or the next day with
 * something on, in another the first such day; none when there is none.
 */
export function openingDay(
  month: string,
  today: string,
  items: readonly AgendaItem[],
): string | null {
  const from = today.startsWith(month) ? today : month
  return (
    items
      .filter(isLive)
      .map((i) => vnDayKey(i.startsAt))
      .find((d) => d >= from && d.startsWith(month)) ?? null
  )
}
