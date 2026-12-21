import {
  RosterAnswerInput,
  RosterInput,
  type MatchRostersView,
  type RosterAttendance,
} from '@scm/contract'
import { and, asc, eq, inArray, lte, or } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { matchRosterEntries, matchRosters, playerDirectory } from '../../db/player-card-schema'
import { clubMembers } from '../../db/schema'
import { matchPosts } from '../../db/schema-matches'
import type { ClubContext } from '../../domain/context'
import { applyTimeouts } from '../../matches/repository/matches'
import { withClubSystem, withMatchClub } from '../../matches/repository/tx'
import { publishEvent } from '../../notifications/repository/outbox'
import { assertId, notFound, requireAdmin } from '../../repositories/guards'
import { PlayerCardError } from '../domain/errors'
import {
  answerRoster,
  autoConfirmAt,
  autoConfirmDue,
  canSubmit,
  checkRoster,
  playersConfirmedAt,
  ratingClosesAt,
  rosterWindowOpen,
} from '../domain/roster'
import { HOUR_MS, PLAYER_CARD_RULES, type MatchFormat, type PlayerCardRules } from '../domain/rules'
import { enqueueStats } from './stats'
import { withPlayerStats } from './tx'

/*
 * Rosters (ADR 0039 section 1): shared match rows. Each captain submits the club's side of a
 * played match; the other captain confirms or disputes it; an undisputed roster confirms
 * itself after a while. Only confirmed rosters count anywhere.
 */

type Side = 'host' | 'guest'
type MatchRow = typeof matchPosts.$inferSelect
type RosterRow = typeof matchRosters.$inferSelect
type EntryRow = typeof matchRosterEntries.$inferSelect

const other = (s: Side): Side => (s === 'host' ? 'guest' : 'host')

/** A match the club takes part in (as host or accepted guest), optionally locked with timeouts applied. */
export async function loadClubMatch(
  tx: Tx,
  clubId: string,
  matchId: string,
  now: Date,
  lock: boolean,
): Promise<{ match: MatchRow; side: Side }> {
  const q = tx
    .select()
    .from(matchPosts)
    .where(
      and(
        eq(matchPosts.id, matchId),
        or(eq(matchPosts.clubId, clubId), eq(matchPosts.guestClubId, clubId)),
      ),
    )
  let [match] = lock ? await q.for('update') : await q
  if (!match || !match.guestClubId) throw notFound('Match')
  // A result due for auto-confirmation takes effect first (ADR 0024).
  if (lock) match = await applyTimeouts(tx, match, now)
  return { match, side: match.clubId === clubId ? 'host' : 'guest' }
}

async function loadRosters(tx: Tx, matchId: string, lock = false): Promise<RosterRow[]> {
  const q = tx
    .select()
    .from(matchRosters)
    .where(eq(matchRosters.matchId, matchId))
    .orderBy(asc(matchRosters.side))
  return lock ? q.for('update') : q
}

async function loadEntries(tx: Tx, matchId: string): Promise<EntryRow[]> {
  return tx
    .select()
    .from(matchRosterEntries)
    .where(eq(matchRosterEntries.matchId, matchId))
    .orderBy(asc(matchRosterEntries.id))
}

/** Display names of card holders the current club may know about (RLS on player_directory). */
export async function directoryNames(
  tx: Tx,
  userIds: readonly (string | null)[],
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((u): u is string => !!u))]
  if (ids.length === 0) return new Map()
  const rows = await tx
    .select({ userId: playerDirectory.userId, displayName: playerDirectory.displayName })
    .from(playerDirectory)
    .where(inArray(playerDirectory.userId, ids))
  return new Map(rows.map((r) => [r.userId, r.displayName]))
}

const ATTENDANCE_ORDER: RosterAttendance[] = ['played', 'no_show', 'late_cancel']

/** Named players first, alphabetically; unnamed ones last. */
const byName = (a: string | null, b: string | null) =>
  a === null ? (b === null ? 0 : 1) : b === null ? -1 : a.localeCompare(b)

/** Both rosters as the acting club sees them: the other side without user ids. */
export async function buildRostersView(
  tx: Tx,
  match: MatchRow,
  side: Side,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<MatchRostersView> {
  const rosters = await loadRosters(tx, match.id)
  const entries = await loadEntries(tx, match.id)
  const names = await directoryNames(
    tx,
    entries.map((e) => e.userId),
  )
  const confirmedAt = playersConfirmedAt(rosters)
  return {
    matchId: match.id,
    confirmedAt: confirmedAt?.toISOString() ?? null,
    ratingClosesAt: ratingClosesAt(confirmedAt, rules.ratings.windowHours)?.toISOString() ?? null,
    rosters: rosters.map((r) => {
      const ours = r.side === side
      const list = entries
        .filter((e) => e.side === r.side)
        .map((e) => ({
          id: e.id,
          userId: ours ? e.userId : null,
          displayName: e.displayName ?? (e.userId ? (names.get(e.userId) ?? null) : null),
          attendance: e.attendance,
          hasCard: e.userId !== null && names.has(e.userId),
        }))
        .sort(
          (a, b) =>
            ATTENDANCE_ORDER.indexOf(a.attendance) - ATTENDANCE_ORDER.indexOf(b.attendance) ||
            byName(a.displayName, b.displayName) ||
            (a.id < b.id ? -1 : 1),
        )
      const auto = autoConfirmAt(r, rules.roster)
      return {
        side: r.side,
        ours,
        status: r.status,
        version: r.version,
        submittedAt: r.submittedAt.toISOString(),
        disputeReason: r.disputeReason,
        confirmedAt: r.confirmedAt?.toISOString() ?? null,
        confirmedBy: r.confirmedBy,
        autoConfirmAt: auto?.toISOString() ?? null,
        entries: list,
      }
    }),
  }
}

/** Both rosters of a match the club takes part in. */
export async function getMatchRosters(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<MatchRostersView> {
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) => {
    const { match, side } = await loadClubMatch(tx, ctx.clubId, id, now, false)
    return buildRostersView(tx, match, side, rules)
  })
}

/**
 * Submits the club's roster of a played match, or resubmits it after a dispute (the version
 * goes up and the other side answers again). Refused once confirmed.
 */
export async function submitMatchRoster(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: unknown,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<MatchRostersView> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const input = RosterInput.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const { match, side } = await loadClubMatch(tx, ctx.clubId, id, now, true)
    if (match.status !== 'played') throw new PlayerCardError('match_not_played')
    if (match.pitchType === null) throw new PlayerCardError('roster_not_supported')
    await applyDueAutoConfirmations(tx, match, now, rules)
    if (!rosterWindowOpen(match.endsAt, now, rules.roster))
      throw new PlayerCardError('roster_window_closed')
    const rosters = await loadRosters(tx, id, true)
    const existing = rosters.find((r) => r.side === side) ?? null
    const refused = canSubmit(existing)
    if (refused) throw new PlayerCardError(refused)

    const userIds = input.entries.map((e) => e.userId)
    const members = await tx
      .select({ userId: clubMembers.userId })
      .from(clubMembers)
      .where(
        and(
          eq(clubMembers.clubId, ctx.clubId),
          eq(clubMembers.status, 'active'),
          inArray(clubMembers.userId, userIds),
        ),
      )
    const otherSide = await tx
      .select({ userId: matchRosterEntries.userId })
      .from(matchRosterEntries)
      .where(and(eq(matchRosterEntries.matchId, id), eq(matchRosterEntries.side, other(side))))
    const check = checkRoster(
      input.entries,
      match.pitchType as MatchFormat,
      new Set(members.map((m) => m.userId)),
      new Set(otherSide.map((e) => e.userId).filter((u): u is string => !!u)),
      rules.roster,
    )
    if (!check.ok) throw new PlayerCardError(check.code)
    const names = await directoryNames(tx, userIds)

    const parties = { matchId: id, hostClubId: match.clubId, guestClubId: match.guestClubId! }
    if (existing) {
      await tx
        .update(matchRosters)
        .set({
          status: 'submitted',
          version: existing.version + 1,
          submittedBy: ctx.userId,
          submittedAt: now,
          disputeReason: null,
          disputedAt: null,
          updatedAt: now,
        })
        .where(eq(matchRosters.id, existing.id))
      await tx
        .delete(matchRosterEntries)
        .where(and(eq(matchRosterEntries.matchId, id), eq(matchRosterEntries.side, side)))
    } else {
      await tx.insert(matchRosters).values({
        ...parties,
        side,
        clubId: ctx.clubId,
        status: 'submitted',
        version: 1,
        submittedBy: ctx.userId,
        submittedAt: now,
      })
    }
    await tx.insert(matchRosterEntries).values(
      check.entries.map((e) => ({
        ...parties,
        side,
        clubId: ctx.clubId,
        userId: e.userId,
        displayName: names.get(e.userId) ?? null,
        attendance: e.attendance,
      })),
    )
    return buildRostersView(tx, match, side, rules)
  })
}

/** Confirms or disputes the other side's roster (the version on screen). */
export async function answerOpponentRoster(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: unknown,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<MatchRostersView> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const input = RosterAnswerInput.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const { match, side } = await loadClubMatch(tx, ctx.clubId, id, now, true)
    await applyDueAutoConfirmations(tx, match, now, rules)
    const rosters = await loadRosters(tx, id, true)
    const theirs = rosters.find((r) => r.side === other(side)) ?? null
    const step = answerRoster(theirs, input)
    if (!step.ok) throw new PlayerCardError(step.code)
    if (step.next === 'confirmed') {
      await confirmRoster(tx, match, theirs!, 'opponent', ctx.userId, now, rules)
    } else {
      await tx
        .update(matchRosters)
        .set({
          status: 'disputed',
          disputeReason: input.action === 'dispute' ? input.reason : null,
          disputedAt: now,
          updatedAt: now,
        })
        .where(eq(matchRosters.id, theirs!.id))
    }
    return buildRostersView(tx, match, side, rules)
  })
}

/**
 * Marks a roster confirmed and does what follows: its players' reputations are queued; when
 * it is the second confirmed roster, the match is queued for skill and every participant who
 * played is invited to rate (one event each, ADR 0039 section 5).
 */
async function confirmRoster(
  tx: Tx,
  match: MatchRow,
  roster: RosterRow,
  by: 'opponent' | 'auto',
  userId: string | null,
  now: Date,
  rules: PlayerCardRules,
) {
  await tx
    .update(matchRosters)
    .set({
      status: 'confirmed',
      confirmedAt: now,
      confirmedBy: by,
      confirmedByUser: userId,
      // A disputed roster may be confirmed as it stands; the dispute is then withdrawn.
      disputeReason: null,
      disputedAt: null,
      updatedAt: now,
    })
    .where(eq(matchRosters.id, roster.id))
  const entries = await loadEntries(tx, match.id)
  await enqueueStats(
    tx,
    'player',
    entries.filter((e) => e.side === roster.side && e.userId).map((e) => e.userId!),
  )
  const rosters = await loadRosters(tx, match.id)
  const confirmedAt = playersConfirmedAt(rosters)
  if (!confirmedAt) return
  await enqueueStats(tx, 'match', [match.id])
  const closesAt = ratingClosesAt(confirmedAt, rules.ratings.windowHours)!.toISOString()
  for (const e of entries) {
    if (!e.userId || e.attendance !== 'played') continue
    await publishEvent(tx, {
      code: 'player.rating_invite',
      params: {
        matchId: match.id,
        hostClubId: match.clubId,
        guestClubId: match.guestClubId!,
        venueName: match.venueName,
        startsAt: match.startsAt.toISOString(),
        endsAt: match.endsAt.toISOString(),
        clubId: e.clubId,
        userId: e.userId,
        ratingClosesAt: closesAt,
      },
      audienceClubIds: [match.clubId, match.guestClubId!],
      subject: { type: 'match', id: match.id },
      dedupeKey: `player.rating_invite:${match.id}:${e.userId}`,
      occurredAt: now,
    })
  }
}

/** Confirms the match's rosters whose auto-confirmation is due (under the match lock). */
async function applyDueAutoConfirmations(
  tx: Tx,
  match: MatchRow,
  now: Date,
  rules: PlayerCardRules,
): Promise<number> {
  let n = 0
  for (const r of await loadRosters(tx, match.id, true)) {
    if (!autoConfirmDue(r, now, rules.roster)) continue
    await confirmRoster(tx, match, r, 'auto', null, now, rules)
    n++
  }
  return n
}

export type RosterSweepItem = { matchId: string; hostClubId: string }

/** Matches with a roster due for auto-confirmation (read as scm_player_stats). */
export async function findDueRosters(
  db: Database,
  now: Date,
  limit = 200,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<RosterSweepItem[]> {
  const hours = rules.roster.autoConfirmHours
  if (hours === null) return []
  const before = new Date(now.getTime() - hours * HOUR_MS)
  return withPlayerStats(db, async (tx) => {
    const rows = await tx
      .selectDistinct({ matchId: matchRosters.matchId, hostClubId: matchRosters.hostClubId })
      .from(matchRosters)
      .where(and(eq(matchRosters.status, 'submitted'), lte(matchRosters.submittedAt, before)))
      .orderBy(asc(matchRosters.matchId))
      .limit(limit)
    return rows
  })
}

/**
 * Auto-confirms what is due on one match, in its host club's context and under the match
 * lock, through the same code as a request. Idempotent: nothing due, nothing changes.
 */
export async function autoConfirmRosters(
  db: Database,
  item: RosterSweepItem,
  now: Date,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<number> {
  return withClubSystem(db, item.hostClubId, async (tx) => {
    const { match } = await loadClubMatch(tx, item.hostClubId, item.matchId, now, true)
    return applyDueAutoConfirmations(tx, match, now, rules)
  })
}
