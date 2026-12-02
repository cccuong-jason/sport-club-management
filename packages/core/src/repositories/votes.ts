import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm'
import { withClub, type Database, type Tx } from '../db/client'
import { attendance, events, seasons, users, votes } from '../db/schema'
import { DomainError, type ClubContext } from '../domain/context'
import {
  SCORING,
  attendancePoint,
  sortWithTiebreakers,
  tallyVotes,
  type Placement,
} from '../domain/scoring'
import { decryptSelections, encryptSelections } from '../security/vote-crypto'
import { assertId, notFound, requireAdmin } from './guards'
import { activeMemberIds, assertActiveMembers } from './members'

export type Rank = 'first' | 'second' | 'third'
export type Ballot = {
  first: string
  second: string
  third: string
  /** Why each pick was made (free text / preset reasons). Encrypted with the picks. */
  reasons?: Partial<Record<Rank, string[]>>
}

export type MvpResult = {
  playerId: string
  name: string
  total: number
  firsts: number
  seconds: number
  thirds: number
}

async function assertMatch(tx: Tx, clubId: string, matchId: string) {
  const [m] = await tx
    .select({ type: events.type })
    .from(events)
    .where(and(eq(events.clubId, clubId), eq(events.id, matchId)))
  if (!m) throw notFound('Match')
  if (m.type !== 'match') throw new DomainError('validation_failed', 'Votes are only for matches')
}

function decode(enc: string): Ballot | null {
  try {
    const b = JSON.parse(decryptSelections(enc)) as Partial<Ballot>
    return b.first && b.second && b.third
      ? { first: b.first, second: b.second, third: b.third }
      : null
  } catch {
    return null // undecryptable (key rotated or corrupt): ignored, never fatal
  }
}

function toPlacements(ballots: Ballot[], eligible?: Set<string>) {
  const out: Array<{ playerId: string; placement: Placement }> = []
  for (const b of ballots) {
    for (const [playerId, placement] of [
      [b.first, 1],
      [b.second, 2],
      [b.third, 3],
    ] as const) {
      if (!eligible || eligible.has(playerId)) out.push({ playerId, placement })
    }
  }
  return out
}

/** One ballot per voter per match: three different active members, not yourself. */
export async function submitVote(db: Database, ctx: ClubContext, matchId: string, ballot: Ballot) {
  const id = assertId(matchId, 'Match')
  const picks = [ballot.first, ballot.second, ballot.third].map((p) => assertId(p, 'Member'))
  if (new Set(picks).size !== 3) {
    throw new DomainError('validation_failed', 'Pick three different players')
  }
  if (picks.includes(ctx.userId)) {
    throw new DomainError('validation_failed', 'You cannot vote for yourself')
  }
  await withClub(db, ctx, async (tx) => {
    await assertMatch(tx, ctx.clubId, id)
    await assertActiveMembers(tx, ctx.clubId, picks)
    const [row] = await tx
      .insert(votes)
      .values({
        clubId: ctx.clubId,
        matchId: id,
        voterId: ctx.userId,
        selectionsEnc: encryptSelections(
          JSON.stringify({
            first: ballot.first,
            second: ballot.second,
            third: ballot.third,
            reasons: ballot.reasons ?? {},
          }),
        ),
      })
      .onConflictDoNothing()
      .returning({ id: votes.id })
    if (!row) throw new DomainError('conflict', 'You already voted for this match')
  })
}

export async function hasVoted(db: Database, ctx: ClubContext, matchId: string): Promise<boolean> {
  const id = assertId(matchId, 'Match')
  return withClub(db, ctx, async (tx) => {
    const [row] = await tx
      .select({ id: votes.id })
      .from(votes)
      .where(
        and(eq(votes.clubId, ctx.clubId), eq(votes.matchId, id), eq(votes.voterId, ctx.userId)),
      )
    return Boolean(row)
  })
}

async function names(tx: Tx, ids: string[]) {
  if (ids.length === 0) return new Map<string, string>()
  const rows = await tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, ids))
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** Ranked MVP table for one match. Voter identities are not part of the result. */
export async function matchResults(
  db: Database,
  ctx: ClubContext,
  matchId: string,
): Promise<{ ballots: number; ranking: MvpResult[] }> {
  const id = assertId(matchId, 'Match')
  return withClub(db, ctx, async (tx) => {
    await assertMatch(tx, ctx.clubId, id)
    const rows = await tx
      .select({ enc: votes.selectionsEnc })
      .from(votes)
      .where(and(eq(votes.clubId, ctx.clubId), eq(votes.matchId, id)))
    const ballots = rows.map((r) => decode(r.enc)).filter((b): b is Ballot => b !== null)
    const ranking = sortWithTiebreakers(tallyVotes(toPlacements(ballots)))
    const nameOf = await names(
      tx,
      ranking.map((r) => r.playerId),
    )
    return {
      ballots: rows.length,
      ranking: ranking.map((r) => ({ ...r, name: nameOf.get(r.playerId) ?? '' })),
    }
  })
}

/** Admin audit view: who voted for whom. */
export async function ballotsForMatch(db: Database, ctx: ClubContext, matchId: string) {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  return withClub(db, ctx, async (tx) => {
    await assertMatch(tx, ctx.clubId, id)
    const rows = await tx
      .select({ voterId: votes.voterId, voterName: users.name, enc: votes.selectionsEnc })
      .from(votes)
      .innerJoin(users, eq(users.id, votes.voterId))
      .where(and(eq(votes.clubId, ctx.clubId), eq(votes.matchId, id)))
      .orderBy(asc(users.name))
    return rows.map((r) => ({ voterId: r.voterId, voterName: r.voterName, ballot: decode(r.enc) }))
  })
}

export type StandingRow = {
  userId: string
  name: string
  mvpPoints: number
  attendancePoints: number
  total: number
  present: number
}

/**
 * Season table: MVP points plus attendance points (scaled by
 * SCORING.seasonAttendanceDivisor) for active members, over the season's dates
 * (or all time without a season).
 */
export async function seasonStandings(
  db: Database,
  ctx: ClubContext,
  seasonId?: string | null,
): Promise<StandingRow[]> {
  return withClub(db, ctx, async (tx) => {
    let range: { from: Date; to: Date } | null = null
    if (seasonId) {
      const sid = assertId(seasonId, 'Season')
      const [s] = await tx
        .select({ start: seasons.startDate, end: seasons.endDate })
        .from(seasons)
        .where(and(eq(seasons.clubId, ctx.clubId), eq(seasons.id, sid)))
      if (!s) throw notFound('Season')
      range = { from: new Date(`${s.start}T00:00:00Z`), to: new Date(`${s.end}T23:59:59Z`) }
    }
    const eventInRange = and(
      eq(events.clubId, ctx.clubId),
      range ? gte(events.startsAt, range.from) : undefined,
      range ? lte(events.startsAt, range.to) : undefined,
    )
    const eligible = new Set(await activeMemberIds(tx, ctx.clubId))
    const voteRows = await tx
      .select({ enc: votes.selectionsEnc })
      .from(votes)
      .innerJoin(events, and(eq(events.id, votes.matchId), eq(events.clubId, votes.clubId)))
      .where(and(eq(votes.clubId, ctx.clubId), eventInRange))
    const ballots = voteRows.map((r) => decode(r.enc)).filter((b): b is Ballot => b !== null)
    const mvp = new Map(
      tallyVotes(toPlacements(ballots, eligible)).map((t) => [t.playerId, t.total]),
    )
    const att = await tx
      .select({ userId: attendance.userId, status: attendance.status })
      .from(attendance)
      .innerJoin(
        events,
        and(eq(events.id, attendance.eventId), eq(events.clubId, attendance.clubId)),
      )
      .where(and(eq(attendance.clubId, ctx.clubId), eventInRange))
    const attPoints = new Map<string, { points: number; present: number }>()
    for (const a of att) {
      if (!eligible.has(a.userId)) continue
      const cur = attPoints.get(a.userId) ?? { points: 0, present: 0 }
      cur.points += attendancePoint(a.status)
      if (a.status === 'present') cur.present++
      attPoints.set(a.userId, cur)
    }
    const nameOf = await names(tx, [...eligible])
    return [...eligible]
      .map((userId) => {
        const mvpPoints = mvp.get(userId) ?? 0
        const a = attPoints.get(userId) ?? { points: 0, present: 0 }
        const attendancePoints = a.points / SCORING.seasonAttendanceDivisor
        return {
          userId,
          name: nameOf.get(userId) ?? '',
          mvpPoints,
          attendancePoints,
          total: mvpPoints + attendancePoints,
          present: a.present,
        }
      })
      .sort(
        (x, y) => y.total - x.total || y.mvpPoints - x.mvpPoints || x.name.localeCompare(y.name),
      )
  })
}
