import { eq, sql } from 'drizzle-orm'
import { withUser, type Database, type Tx } from '../../db/client'
import { clubs } from '../../db/schema'
import { teamReputations } from '../../db/schema-matches'
import type { UserContext } from '../../domain/context'
import { assertId, notFound } from '../../repositories/guards'
import {
  addReliability,
  fairPlayScore,
  isProvisionalLevel,
  levelBand,
  rateMatch,
  reliabilityRates,
  removeReliability as removeReliabilityState,
  REPUTATION,
  type ReliabilityKind,
  type ReliabilityState,
} from '../domain/reputation'
import type { SettlementReputationDelta } from '../domain/settlement'

type Row = typeof teamReputations.$inferSelect

export type TeamReputationView = {
  clubId: string
  reliability: {
    matches: number
    noShows: number
    lateCancels: number
    noShowRate: number | null
    lateCancelRate: number | null
    lowSample: boolean
  }
  fairPlay: { score: number; ratings: number; lowSample: boolean }
  level: {
    rating: number
    deviation: number
    band: 1 | 2 | 3 | 4 | 5
    ratedMatches: number
    provisional: boolean
  }
  settlement: { overdue: number; flagged: boolean; settled: number; settledLate: number }
  updatedAt: Date | null
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits

export function toReputationView(clubId: string, r: Row | null): TeamReputationView {
  const s = reliabilityOf(r)
  const rates = reliabilityRates(s)
  const rating = r?.rating ?? REPUTATION.glickoInitialRating
  const deviation = r?.ratingDeviation ?? REPUTATION.glickoInitialDeviation
  const rated = r?.ratedMatches ?? 0
  const ratings = r?.fairPlayCount ?? 0
  return {
    clubId,
    reliability: {
      matches: s.matches,
      noShows: s.noShows,
      lateCancels: s.lateCancels,
      noShowRate: rates.noShowRate === null ? null : round(rates.noShowRate, 3),
      lateCancelRate: rates.lateCancelRate === null ? null : round(rates.lateCancelRate, 3),
      lowSample: s.matches < REPUTATION.reliabilityMinMatches,
    },
    fairPlay: {
      score: round(fairPlayScore(r?.fairPlaySum ?? 0, ratings), 2),
      ratings,
      lowSample: ratings < REPUTATION.fairPlayMinRatings,
    },
    level: {
      rating: Math.round(rating),
      deviation: Math.round(deviation),
      band: levelBand(rating),
      ratedMatches: rated,
      provisional: isProvisionalLevel(deviation, rated),
    },
    settlement: {
      overdue: r?.obligationsOverdue ?? 0,
      flagged: (r?.obligationsOverdue ?? 0) > 0,
      settled: r?.obligationsSettled ?? 0,
      settledLate: r?.obligationsSettledLate ?? 0,
    },
    updatedAt: r?.updatedAt ?? null,
  }
}

function reliabilityOf(r: Row | null): ReliabilityState {
  return {
    weightTotal: r?.weightTotal ?? 0,
    weightNoShow: r?.weightNoShow ?? 0,
    weightLateCancel: r?.weightLateCancel ?? 0,
    decayedAt: r?.decayedAt ?? null,
    matches: r?.matches ?? 0,
    noShows: r?.noShows ?? 0,
    lateCancels: r?.lateCancels ?? 0,
  }
}

/** Locks (creating if needed) a club's reputation row inside the current transaction. */
async function lockReputation(tx: Tx, clubId: string): Promise<Row> {
  await tx.insert(teamReputations).values({ clubId }).onConflictDoNothing()
  const [row] = await tx
    .select()
    .from(teamReputations)
    .where(eq(teamReputations.clubId, clubId))
    .for('update')
  return row!
}

export async function recordReliability(tx: Tx, clubId: string, kind: ReliabilityKind, at: Date) {
  const r = await lockReputation(tx, clubId)
  await writeReliability(tx, clubId, addReliability(reliabilityOf(r), kind, at))
}

async function writeReliability(tx: Tx, clubId: string, next: ReliabilityState) {
  await tx
    .update(teamReputations)
    .set({
      weightTotal: next.weightTotal,
      weightNoShow: next.weightNoShow,
      weightLateCancel: next.weightLateCancel,
      decayedAt: next.decayedAt,
      matches: next.matches,
      noShows: next.noShows,
      lateCancels: next.lateCancels,
    })
    .where(eq(teamReputations.clubId, clubId))
}

/** Takes an excused no-show or late cancel back out (no-fault waiver, ADR 0026). */
export async function removeReliability(
  tx: Tx,
  clubId: string,
  kind: Exclude<ReliabilityKind, 'showed'>,
  at: Date,
) {
  const r = await lockReputation(tx, clubId)
  await writeReliability(tx, clubId, removeReliabilityState(reliabilityOf(r), kind, at))
}

/** Applies a settlement transition to the debtor's record (ADR 0026). */
export async function recordSettlementDelta(
  tx: Tx,
  clubId: string,
  delta: SettlementReputationDelta,
) {
  await lockReputation(tx, clubId)
  await tx
    .update(teamReputations)
    .set({
      obligationsOverdue: sql`${teamReputations.obligationsOverdue} + ${delta.overdue}`,
      obligationsSettled: sql`${teamReputations.obligationsSettled} + ${delta.settled}`,
      obligationsSettledLate: sql`${teamReputations.obligationsSettledLate} + ${delta.settledLate}`,
    })
    .where(eq(teamReputations.clubId, clubId))
}

export async function recordFairPlay(tx: Tx, clubId: string, score: number) {
  await lockReputation(tx, clubId)
  await tx
    .update(teamReputations)
    .set({
      fairPlaySum: sql`${teamReputations.fairPlaySum} + ${score}`,
      fairPlayCount: sql`${teamReputations.fairPlayCount} + 1`,
    })
    .where(eq(teamReputations.clubId, clubId))
}

/** Glicko-2 update of both teams for one played match. Locks in a fixed order. */
export async function recordPlayedResult(
  tx: Tx,
  hostClubId: string,
  guestClubId: string,
  hostScore: number,
  guestScore: number,
  at: Date,
) {
  const [first, second] = [hostClubId, guestClubId].sort()
  const a = await lockReputation(tx, first!)
  const b = await lockReputation(tx, second!)
  const host = a.clubId === hostClubId ? a : b
  const guest = a.clubId === hostClubId ? b : a
  const rated = rateMatch(
    {
      rating: host.rating,
      deviation: host.ratingDeviation,
      volatility: host.volatility,
      lastRatedAt: host.lastRatedAt,
    },
    {
      rating: guest.rating,
      deviation: guest.ratingDeviation,
      volatility: guest.volatility,
      lastRatedAt: guest.lastRatedAt,
    },
    hostScore,
    guestScore,
    at,
  )
  for (const [row, next] of [
    [host, rated.host],
    [guest, rated.guest],
  ] as const) {
    await tx
      .update(teamReputations)
      .set({
        rating: next.rating,
        ratingDeviation: next.deviation,
        volatility: next.volatility,
        ratedMatches: row.ratedMatches + 1,
        lastRatedAt: row.lastRatedAt && row.lastRatedAt > at ? row.lastRatedAt : at,
      })
      .where(eq(teamReputations.clubId, row.clubId))
  }
}

/**
 * Any signed-in user may read any team's reputation (it is what makes a match
 * post trustworthy). Unknown clubs, and private clubs without a reputation
 * yet, are "not found".
 */
export async function getTeamReputation(
  db: Database,
  user: UserContext,
  clubId: string,
): Promise<TeamReputationView> {
  const id = assertId(clubId, 'Team')
  return withUser(db, user, async (tx) => {
    const [row] = await tx.select().from(teamReputations).where(eq(teamReputations.clubId, id))
    if (!row) {
      const [club] = await tx.select({ id: clubs.id }).from(clubs).where(eq(clubs.id, id))
      if (!club) throw notFound('Team')
    }
    return toReputationView(id, row ?? null)
  })
}
