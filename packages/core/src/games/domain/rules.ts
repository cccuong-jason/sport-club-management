import {
  GAME_LIMITS,
  type GamePlayerFormat,
  type GamePosition,
  type GamePositionNeed,
  type GameSlotState,
  type GameStatus,
} from '@scm/contract'
import type { GameSlot } from '../../db/games-schema'
import { DEFAULT_QUIET_HOURS } from '../../notifications/domain/preferences'
import { inQuietHours, VN_OFFSET_MINUTES } from '../../notifications/domain/time'

/*
 * Rules of games individual players join (ADR 0053). Pure; one place, so the API, the docs and
 * the tests agree. The confirm windows were decided by the owner on 21 Dec 2026.
 */

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000

export const GAME_RULES = {
  /** A player moved up from the waitlist confirms within this window... */
  confirmWindowMinutes: 120,
  /** ...or within this one when the game starts within `shortWindowWithinHours`. */
  shortConfirmWindowMinutes: 30,
  shortWindowWithinHours: 6,
  /** Unpaid confirmed players of a priced game are reminded this long before kick-off. */
  paymentReminderBeforeHours: 24,
  /** The host and confirmed players are reminded of the game this long before it starts... */
  startReminderBeforeHours: 2,
  /** ...or, when that is at night, at this hour (Vietnam time) the evening before (ADR 0086). */
  startReminderEveningHour: 20,
  /** The organiser may mark no-shows for this long after the game ended. */
  noShowWindowHours: 48,
  /** Reference prefix of game payments (ADR 0022 format: GP + 8 symbols + check). */
  referencePrefix: 'GP',
} as const

/** Where places are counted for a new game (see GameSlot). */
export function slotsFor(
  format: GamePlayerFormat,
  capacity: number,
  positions: readonly GamePositionNeed[] | null | undefined,
): GameSlot[] {
  if (format === 'singles' || format === 'doubles') {
    const size = GAME_LIMITS.sideSize[format]
    return [
      { key: 'side1', capacity: size },
      { key: 'side2', capacity: size },
    ]
  }
  if (format === 'fill_in' && positions && positions.length > 0) {
    return positions.map((p) => ({ key: p.position, capacity: p.count }))
  }
  return [{ key: '*', capacity }]
}

export const hasPositions = (slots: readonly GameSlot[]) =>
  slots.some((s) => s.key !== '*' && !s.key.startsWith('side'))
export const hasSides = (slots: readonly GameSlot[]) => slots.some((s) => s.key.startsWith('side'))

export const sideKey = (side: number) => `side${side}`
export const sideOf = (slot: string): number | null =>
  slot.startsWith('side') ? Number(slot.slice(4)) : null
export const positionOf = (slot: string): GamePosition | null =>
  slot === '*' || slot.startsWith('side') ? null : (slot as GamePosition)

export type SlotChoice =
  | { ok: true; slot: string }
  | { ok: false; code: 'position_required' | 'position_not_in_game' | 'side_not_in_game' }

/**
 * The slot a joining player counts in. A fill-in with positions needs one of its positions;
 * fixed sides take the side asked for, else the side with more room (side 1 on a tie).
 */
export function chooseSlot(
  slots: readonly GameSlot[],
  taken: Readonly<Record<string, number>>,
  want: { position?: GamePosition | null; side?: number | null },
): SlotChoice {
  if (hasSides(slots)) {
    if (want.position) return { ok: false, code: 'position_not_in_game' }
    if (want.side != null) {
      const key = sideKey(want.side)
      return slots.some((s) => s.key === key)
        ? { ok: true, slot: key }
        : { ok: false, code: 'side_not_in_game' }
    }
    const free = (s: GameSlot) => s.capacity - (taken[s.key] ?? 0)
    const best = [...slots].sort((a, b) => free(b) - free(a) || (a.key < b.key ? -1 : 1))[0]!
    return { ok: true, slot: best.key }
  }
  if (want.side != null) return { ok: false, code: 'side_not_in_game' }
  if (hasPositions(slots)) {
    if (!want.position) return { ok: false, code: 'position_required' }
    return slots.some((s) => s.key === want.position)
      ? { ok: true, slot: want.position }
      : { ok: false, code: 'position_not_in_game' }
  }
  if (want.position) return { ok: false, code: 'position_not_in_game' }
  return { ok: true, slot: '*' }
}

export const slotCapacity = (slots: readonly GameSlot[], key: string) =>
  slots.find((s) => s.key === key)?.capacity ?? 0

export const freeIn = (
  slots: readonly GameSlot[],
  taken: Readonly<Record<string, number>>,
  key: string,
) => Math.max(0, slotCapacity(slots, key) - (taken[key] ?? 0))

/**
 * How long a player moved up from the waitlist has to confirm (owner decision 4, 21 Dec 2026):
 * 2 hours, or 30 minutes when the game starts within 6 hours; never past kick-off.
 */
export function confirmDeadline(now: Date, startsAt: Date): Date {
  const untilStart = startsAt.getTime() - now.getTime()
  const window =
    untilStart <= GAME_RULES.shortWindowWithinHours * HOUR_MS
      ? GAME_RULES.shortConfirmWindowMinutes
      : GAME_RULES.confirmWindowMinutes
  return new Date(Math.min(now.getTime() + window * MINUTE_MS, startsAt.getTime()))
}

/**
 * When the reminder of a game goes out (ADR 0086): 2 hours before the start, or at the last 20:00
 * before that moment when it falls in the default quiet hours. The same moment for everybody in
 * the game. Null when it has passed already: a game made or moved later than that gets none.
 */
export function startReminderAt(startsAt: Date, now: Date): Date | null {
  const at = new Date(startsAt.getTime() - GAME_RULES.startReminderBeforeHours * HOUR_MS)
  let fire = at
  if (inQuietHours(at, DEFAULT_QUIET_HOURS)) {
    const day = 24 * HOUR_MS
    const evening = GAME_RULES.startReminderEveningHour * HOUR_MS - VN_OFFSET_MINUTES * MINUTE_MS
    fire = new Date(Math.floor((at.getTime() - evening) / day) * day + evening)
  }
  return fire.getTime() > now.getTime() ? fire : null
}

/** Leaving after this instant is a late leave. */
export const leaveFreeUntil = (g: { startsAt: Date; leaveCutoffHours: number }) =>
  new Date(g.startsAt.getTime() - g.leaveCutoffHours * HOUR_MS)

export const isLateLeave = (g: { startsAt: Date; leaveCutoffHours: number }, now: Date) =>
  now.getTime() >= leaveFreeUntil(g).getTime()

/**
 * The card's place state: cancelled, locked (also once played), full with a waitlist, full,
 * almost full (a quarter of the places or fewer left, at least one), or open.
 */
export function slotState(g: {
  status: GameStatus
  capacity: number
  taken: number
  waitlisted: number
}): GameSlotState {
  if (g.status === 'cancelled') return 'cancelled'
  if (g.status !== 'open') return 'locked'
  const left = g.capacity - g.taken
  if (left <= 0) return g.waitlisted > 0 ? 'waitlist' : 'full'
  return left <= Math.max(1, Math.floor(g.capacity / 4)) ? 'almost_full' : 'open'
}

/** A counter map plus `delta` at `key`, without zero entries. */
export function bump(
  taken: Readonly<Record<string, number>>,
  key: string,
  delta: number,
): Record<string, number> {
  const next = { ...taken, [key]: (taken[key] ?? 0) + delta }
  if (next[key]! < 0) throw new RangeError(`slot ${key} would go negative`)
  if (next[key] === 0) delete next[key]
  return next
}
