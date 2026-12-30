import type {
  PlayerCardProblemCode,
  RosterAttendance,
  RosterDisputeReason,
  RosterStatus,
} from '@scm/contract'
import { DAY_MS, HOUR_MS, PLAYER_CARD_RULES, type MatchFormat, type PlayerCardRules } from './rules'

/*
 * Roster rules (ADR 0039 section 1), pure. The repository loads facts, asks these
 * functions, and writes what they return.
 */

type Rules = PlayerCardRules['roster']

export type RosterEntryDraft = { userId: string; attendance: RosterAttendance }

export type RosterCheck =
  | { ok: true; entries: RosterEntryDraft[]; played: number }
  | { ok: false; code: PlayerCardProblemCode }

/**
 * Checks a submitted roster: every player an active member of the side's club, nobody twice,
 * nobody already on the other side's roster, `played` between the format's minimum and
 * maximum, and a bounded number of absentees. Only football and futsal have a format.
 */
export function checkRoster(
  entries: readonly RosterEntryDraft[],
  format: MatchFormat | null,
  activeMembers: ReadonlySet<string>,
  otherSideUsers: ReadonlySet<string>,
  rules: Rules = PLAYER_CARD_RULES.roster,
): RosterCheck {
  const seen = new Set<string>()
  for (const e of entries) {
    if (seen.has(e.userId)) return { ok: false, code: 'roster_player_duplicate' }
    seen.add(e.userId)
  }
  for (const e of entries) {
    if (!activeMembers.has(e.userId)) return { ok: false, code: 'roster_player_not_member' }
    if (otherSideUsers.has(e.userId)) return { ok: false, code: 'roster_player_on_other_side' }
  }
  const played = entries.filter((e) => e.attendance === 'played').length
  const { minPlayed, maxPlayed } = format
    ? { minPlayed: rules.minPlayed[format], maxPlayed: rules.maxPlayed[format] }
    : rules.otherSports
  if (played > maxPlayed) return { ok: false, code: 'roster_too_large' }
  if (entries.length - played > rules.maxAbsent) return { ok: false, code: 'roster_too_large' }
  if (played < minPlayed) return { ok: false, code: 'roster_too_small' }
  // Canonical order: the stored roster does not depend on the order the captain typed it in.
  const sorted = [...entries].sort((a, b) => (a.userId < b.userId ? -1 : 1))
  return { ok: true, entries: sorted, played }
}

/** A roster may be submitted from the end of the match until the window closes. */
export function rosterWindowOpen(
  matchEndsAt: Date,
  now: Date,
  rules: Rules = PLAYER_CARD_RULES.roster,
): boolean {
  return now.getTime() <= matchEndsAt.getTime() + rules.submitWindowDays * DAY_MS
}

export type RosterState = {
  status: RosterStatus
  version: number
  submittedAt: Date
}

/** May the captain (re)submit? Only before it is confirmed. */
export function canSubmit(existing: RosterState | null): PlayerCardProblemCode | null {
  if (existing?.status === 'confirmed') return 'roster_already_confirmed'
  return null
}

export type RosterAnswer =
  | { action: 'confirm'; version: number }
  | { action: 'dispute'; version: number; reason: RosterDisputeReason }

/** The other captain's answer to a roster, or why it is refused. */
export function answerRoster(
  roster: RosterState | null,
  answer: RosterAnswer,
): { ok: true; next: 'confirmed' | 'disputed' } | { ok: false; code: PlayerCardProblemCode } {
  if (!roster) return { ok: false, code: 'roster_not_submitted' }
  if (roster.status === 'confirmed') return { ok: false, code: 'roster_already_confirmed' }
  if (roster.version !== answer.version) return { ok: false, code: 'roster_version_changed' }
  if (answer.action === 'confirm') return { ok: true, next: 'confirmed' }
  // A disputed roster waits for its captain; disputing it again changes nothing.
  if (roster.status !== 'submitted') return { ok: false, code: 'roster_not_disputable' }
  return { ok: true, next: 'disputed' }
}

/** When an undisputed roster confirms itself; null when auto-confirmation is off or N/A. */
export function autoConfirmAt(
  roster: RosterState,
  rules: Rules = PLAYER_CARD_RULES.roster,
): Date | null {
  if (roster.status !== 'submitted' || rules.autoConfirmHours === null) return null
  return new Date(roster.submittedAt.getTime() + rules.autoConfirmHours * HOUR_MS)
}

export function autoConfirmDue(
  roster: RosterState,
  now: Date,
  rules: Rules = PLAYER_CARD_RULES.roster,
): boolean {
  const at = autoConfirmAt(roster, rules)
  return at !== null && now.getTime() >= at.getTime()
}

/**
 * Both rosters confirmed: the instant the second one was. Ratings are open for the
 * rating window from then.
 */
export function playersConfirmedAt(
  rosters: readonly { status: RosterStatus; confirmedAt: Date | null }[],
): Date | null {
  if (rosters.length !== 2 || rosters.some((r) => r.status !== 'confirmed' || !r.confirmedAt))
    return null
  return new Date(Math.max(...rosters.map((r) => r.confirmedAt!.getTime())))
}

export function ratingClosesAt(
  confirmedAt: Date | null,
  windowHours: number = PLAYER_CARD_RULES.ratings.windowHours,
): Date | null {
  return confirmedAt ? new Date(confirmedAt.getTime() + windowHours * HOUR_MS) : null
}
