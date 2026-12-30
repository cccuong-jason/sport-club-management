import { PLAYER_ATTRIBUTES, type PlayerAttribute } from '@scm/contract'
import { and, asc, eq, inArray, notExists, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  matchRosterEntries,
  matchRosters,
  playerAttributeStats,
  playerConductReports,
  playerProfiles,
  playerRatingResiduals,
  playerRatings,
  playerReputations,
  playerSkillMatches,
  playerSkillRatings,
  playerStatsQueue,
  type STATS_QUEUE_KINDS,
} from '../../db/player-card-schema'
import { playerSportReputations } from '../../db/player-sports-schema'
import { playerDesignProgress } from '../../db/player-strengths-schema'
import { users } from '../../db/schema'
import { gamePlaces, games } from '../../db/games-schema'
import { checkins, matchPosts, matchResults } from '../../db/schema-matches'
import {
  aggregateAttributes,
  type Aggregation,
  type RatingRecord,
  type ResidualRecord,
} from '../domain/aggregate'
import { countDesigns, earnedDesigns } from '../domain/designs'
import { computeReputation, type ReputationFact } from '../domain/reputation'
import { PLAYER_CARD_RULES, type MatchFormat, type PlayerCardRules } from '../domain/rules'
import { newSkill, provincePercentiles, rateTeams, type Skill } from '../domain/skill'
import { RATINGS_SUBJECT, withPlayerStats } from './tx'

/*
 * Projections of the player card (ADR 0039), written as scm_player_stats only. Every
 * projection is a function of confirmed facts: reputation per player, skill in the order of
 * the append-only skill log, attribute values from all ratings. Work arrives through
 * player_stats_queue (enqueued in the transaction that changed the facts).
 */

type QueueKind = (typeof STATS_QUEUE_KINDS)[number]

/** Queues work for the stats job in the caller's transaction (any role may enqueue). */
export async function enqueueStats(tx: Tx, kind: QueueKind, subjectIds: readonly string[]) {
  const ids = [...new Set(subjectIds)]
  if (ids.length === 0) return
  await tx
    .insert(playerStatsQueue)
    .values(ids.map((subjectId) => ({ kind, subjectId })))
    .onConflictDoNothing()
}

export const enqueueRatingsRefresh = (tx: Tx) => enqueueStats(tx, 'ratings', [RATINGS_SUBJECT])

// ---------------------------------------------------------------------------
// Layer 1: reputation

/** A fact and the sport it is about (ADR 0070). */
type SportFact = ReputationFact & { sport: string }

/** Confirmed roster facts of one player (played matches, confirmed rosters only). */
export async function loadReputationFacts(tx: Tx, userId: string): Promise<SportFact[]> {
  const rows = await tx
    .select({
      matchId: matchRosterEntries.matchId,
      sport: matchPosts.sport,
      startsAt: matchPosts.startsAt,
      attendance: matchRosterEntries.attendance,
      checkedInAt: checkins.checkedInAt,
    })
    .from(matchRosterEntries)
    .innerJoin(
      matchRosters,
      and(
        eq(matchRosters.matchId, matchRosterEntries.matchId),
        eq(matchRosters.side, matchRosterEntries.side),
        eq(matchRosters.status, 'confirmed'),
      ),
    )
    .innerJoin(
      matchPosts,
      and(eq(matchPosts.id, matchRosterEntries.matchId), eq(matchPosts.status, 'played')),
    )
    .leftJoin(
      checkins,
      and(
        eq(checkins.matchId, matchRosterEntries.matchId),
        eq(checkins.userId, matchRosterEntries.userId),
      ),
    )
    .where(eq(matchRosterEntries.userId, userId))
  return [
    ...rows.map((r) => ({ ...r, checkedInAt: r.checkedInAt ?? null })),
    ...(await loadGameFacts(tx, userId)),
  ]
}

/**
 * Facts from games individual players join (ADR 0053): a confirmed place in a played game is
 * played, a marked no-show is a no-show, a late leave (after the leave cut-off) of a game that
 * was not cancelled is a late cancel. Games have no check-in, so they never count as punctual.
 */
async function loadGameFacts(tx: Tx, userId: string): Promise<SportFact[]> {
  const rows = await tx
    .select({
      gameId: games.id,
      sport: games.sport,
      startsAt: games.startsAt,
      status: games.status,
      state: gamePlaces.state,
      late: gamePlaces.late,
    })
    .from(gamePlaces)
    .innerJoin(games, eq(games.id, gamePlaces.gameId))
    .where(eq(gamePlaces.userId, userId))
  const facts: SportFact[] = []
  for (const r of rows) {
    const attendance =
      r.state === 'confirmed' && r.status === 'played'
        ? 'played'
        : r.state === 'no_show' && r.status !== 'cancelled'
          ? 'no_show'
          : r.state === 'left' && r.late && r.status !== 'cancelled'
            ? 'late_cancel'
            : null
    if (attendance) {
      facts.push({
        matchId: r.gameId,
        sport: r.sport,
        startsAt: r.startsAt,
        attendance,
        checkedInAt: null,
        punctualityApplies: false,
      })
    }
  }
  return facts
}

/**
 * Recomputes one player's reputation from facts. Without a card the projection row is
 * removed (no card, no processing). Returns whether a row now exists.
 */
export async function recomputePlayerReputation(
  tx: Tx,
  userId: string,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<boolean> {
  const [profile] = await tx
    .select({ userId: playerProfiles.userId })
    .from(playerProfiles)
    .where(eq(playerProfiles.userId, userId))
  if (!profile) {
    await tx.delete(playerReputations).where(eq(playerReputations.userId, userId))
    await tx.delete(playerSportReputations).where(eq(playerSportReputations.userId, userId))
    return false
  }
  const facts = await loadReputationFacts(tx, userId)
  const upheld = await tx
    .select({ sport: matchPosts.sport, n: sql<number>`count(*)::int` })
    .from(playerConductReports)
    .innerJoin(matchPosts, eq(matchPosts.id, playerConductReports.matchId))
    .where(
      and(
        eq(playerConductReports.reportedUserId, userId),
        eq(playerConductReports.status, 'upheld'),
      ),
    )
    .groupBy(matchPosts.sport)
  const upheldIn = (sport?: string) =>
    upheld.reduce((n, u) => n + (sport === undefined || u.sport === sport ? u.n : 0), 0)
  const [user] = await tx
    .select({ createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId))
  const rep = computeReputation(facts, upheldIn(), rules.reputation.punctualGraceMinutes)
  const updatedAt = new Date()
  const values = { ...rep, memberSince: user!.createdAt, updatedAt }
  await tx
    .insert(playerReputations)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: playerReputations.userId, set: values })
  // The same count for each sport (ADR 0070), written anew: a corrected match may change sport.
  const sports = [...new Set(facts.map((f) => f.sport))].sort()
  await tx.delete(playerSportReputations).where(eq(playerSportReputations.userId, userId))
  if (sports.length > 0) {
    await tx.insert(playerSportReputations).values(
      sports.map((sport) => ({
        userId,
        sport,
        ...computeReputation(
          facts.filter((f) => f.sport === sport),
          upheldIn(sport),
          rules.reputation.punctualGraceMinutes,
        ),
        updatedAt,
      })),
    )
  }
  await refreshDesigns(tx, userId, facts, updatedAt)
  return true
}

/**
 * Different wards the player played in, for one design. The count comes with the player's own map
 * (branch my-map); until then nobody has any.
 */
const countWards = async (_tx: Tx, _userId: string): Promise<number> => 0

/** What was played towards each card design, all sports together (ADR 0076). Nothing is taken back. */
async function refreshDesigns(
  tx: Tx,
  userId: string,
  facts: readonly SportFact[],
  updatedAt: Date,
): Promise<void> {
  const p = playerDesignProgress
  const [before] = await tx.select({ earned: p.earned }).from(p).where(eq(p.userId, userId))
  const counts = countDesigns({
    playedAt: facts.filter((f) => f.attendance === 'played').map((f) => f.startsAt),
    wards: await countWards(tx, userId),
  })
  const set = { counts, earned: earnedDesigns(counts, before?.earned), updatedAt }
  await tx
    .insert(p)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: p.userId, set })
}

/** Cards made before designs existed; the job counts them as it goes. */
async function withoutDesigns(tx: Tx, limit: number): Promise<string[]> {
  const rows = await tx
    .select({ userId: playerProfiles.userId })
    .from(playerProfiles)
    .where(
      notExists(
        tx
          .select({ one: sql`1` })
          .from(playerDesignProgress)
          .where(eq(playerDesignProgress.userId, playerProfiles.userId)),
      ),
    )
    .limit(limit)
  return rows.map((r) => r.userId)
}

/** Card holders counted before the count by sport existed; the job fills them in as it goes. */
async function withoutSportCounts(tx: Tx, limit: number): Promise<string[]> {
  const rows = await tx
    .select({ userId: playerReputations.userId })
    .from(playerReputations)
    .where(
      and(
        sql`${playerReputations.matchesPlayed} + ${playerReputations.noShows} + ${playerReputations.lateCancels} > 0`,
        notExists(
          tx
            .select({ one: sql`1` })
            .from(playerSportReputations)
            .where(eq(playerSportReputations.userId, playerReputations.userId)),
        ),
      ),
    )
    .limit(limit)
  return rows.map((r) => r.userId)
}

// ---------------------------------------------------------------------------
// Layer 2: skill

export type SkillOutcome = 'applied' | 'already' | 'not_eligible'

const scoreOf = (host: number, guest: number) => (host > guest ? 1 : host < guest ? 0 : 0.5)

/**
 * Updates the skills of one match's players, if the match is eligible: played, result
 * confirmed by a side (not automatically), both rosters confirmed. Players without a card
 * take part with a default skill that is not stored. `log` appends the match to the skill
 * log (false when a rebuild replays it).
 */
export async function applyMatchSkill(
  tx: Tx,
  matchId: string,
  now: Date,
  log = true,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<SkillOutcome> {
  if (log) {
    const [done] = await tx
      .select({ matchId: playerSkillMatches.matchId })
      .from(playerSkillMatches)
      .where(eq(playerSkillMatches.matchId, matchId))
    if (done) return 'already'
  }
  const [m] = await tx
    .select({
      status: matchPosts.status,
      pitchType: matchPosts.pitchType,
      startsAt: matchPosts.startsAt,
    })
    .from(matchPosts)
    .where(eq(matchPosts.id, matchId))
  // Skill is rated per pitch size (football, futsal); other sports have no player card yet.
  if (!m || m.status !== 'played' || m.pitchType === null) return 'not_eligible'
  const [res] = await tx
    .select({
      outcome: matchResults.outcome,
      confirmedBy: matchResults.confirmedBy,
      hostScore: matchResults.hostScore,
      guestScore: matchResults.guestScore,
    })
    .from(matchResults)
    .where(eq(matchResults.matchId, matchId))
  if (
    !res ||
    res.outcome !== 'played' ||
    // Both clubs confirmed it: not the clock (auto), not an operator's decision (ADR 0041).
    (res.confirmedBy !== 'host' && res.confirmedBy !== 'guest') ||
    res.hostScore === null ||
    res.guestScore === null
  )
    return 'not_eligible'
  const rosters = await tx
    .select({ side: matchRosters.side, status: matchRosters.status })
    .from(matchRosters)
    .where(eq(matchRosters.matchId, matchId))
  if (rosters.length !== 2 || rosters.some((r) => r.status !== 'confirmed')) return 'not_eligible'

  const entries = await tx
    .select({
      id: matchRosterEntries.id,
      side: matchRosterEntries.side,
      userId: matchRosterEntries.userId,
    })
    .from(matchRosterEntries)
    .where(
      and(eq(matchRosterEntries.matchId, matchId), eq(matchRosterEntries.attendance, 'played')),
    )
    .orderBy(asc(matchRosterEntries.id))
  const userIds = entries.map((e) => e.userId).filter((u): u is string => u !== null)
  const holders = new Set(
    userIds.length === 0
      ? []
      : (
          await tx
            .select({ userId: playerProfiles.userId })
            .from(playerProfiles)
            .where(inArray(playerProfiles.userId, userIds))
        ).map((r) => r.userId),
  )
  const rated = [...holders].sort()
  const current = new Map(
    (rated.length === 0
      ? []
      : await tx
          .select()
          .from(playerSkillRatings)
          .where(inArray(playerSkillRatings.userId, rated))
          .orderBy(asc(playerSkillRatings.userId))
          .for('update')
    ).map((r) => [r.userId, r]),
  )
  const skillOf = (userId: string | null): Skill => {
    const row = userId ? current.get(userId) : undefined
    return row ? { mu: row.mu, sigma: row.sigma } : newSkill(rules.skill)
  }
  const host = entries.filter((e) => e.side === 'host')
  const guest = entries.filter((e) => e.side === 'guest')
  const format = m.pitchType as MatchFormat
  const next = rateTeams(
    host.map((e) => skillOf(e.userId)),
    guest.map((e) => skillOf(e.userId)),
    scoreOf(res.hostScore, res.guestScore),
    rules.roster.formatSize[format],
    rules.skill,
  )
  const write = async (team: typeof host, skills: Skill[]) => {
    for (const [i, e] of team.entries()) {
      if (!e.userId || !holders.has(e.userId)) continue
      const prev = current.get(e.userId)
      const s = skills[i]!
      const lastRatedAt =
        prev?.lastRatedAt && prev.lastRatedAt > m.startsAt ? prev.lastRatedAt : m.startsAt
      const values = {
        mu: s.mu,
        sigma: s.sigma,
        ratedMatches: (prev?.ratedMatches ?? 0) + 1,
        lastRatedAt,
        updatedAt: now,
      }
      await tx
        .insert(playerSkillRatings)
        .values({ userId: e.userId, ...values })
        .onConflictDoUpdate({ target: playerSkillRatings.userId, set: values })
    }
  }
  await write(host, next.first)
  await write(guest, next.second)
  // Last, after the row locks: the log order is the order the updates committed in.
  if (log) await tx.insert(playerSkillMatches).values({ matchId, appliedAt: now })
  return 'applied'
}

/** Province percentiles and the public-band flag of every skill row (ADR 0039 section 3). */
export async function refreshPercentiles(
  tx: Tx,
  now: Date,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<number> {
  const rows = await tx
    .select({
      userId: playerSkillRatings.userId,
      mu: playerSkillRatings.mu,
      sigma: playerSkillRatings.sigma,
      lastRatedAt: playerSkillRatings.lastRatedAt,
      percentile: playerSkillRatings.provincePercentile,
      bandPublic: playerSkillRatings.bandPublic,
      province: playerProfiles.homeProvince,
    })
    .from(playerSkillRatings)
    .innerJoin(playerProfiles, eq(playerProfiles.userId, playerSkillRatings.userId))
  const result = provincePercentiles(rows, now, rules.skill)
  let changed = 0
  for (const r of rows) {
    const p = result.get(r.userId)!
    // Stored as real and read back in its shortest text form: compare both sides at float32
    // precision so an unchanged value is not rewritten.
    const percentile = p.percentile === null ? null : Math.fround(p.percentile)
    const stored = r.percentile === null ? null : Math.fround(r.percentile)
    if (stored === percentile && r.bandPublic === p.bandPublic) continue
    await tx
      .update(playerSkillRatings)
      .set({ provincePercentile: percentile, bandPublic: p.bandPublic, updatedAt: now })
      .where(eq(playerSkillRatings.userId, r.userId))
    changed++
  }
  return changed
}

// ---------------------------------------------------------------------------
// Layer 3: peer ratings

export async function loadRatingRecords(tx: Tx): Promise<RatingRecord[]> {
  const rows = await tx.select().from(playerRatings)
  return rows.map((r) => ({
    matchId: r.matchId,
    raterId: r.raterUserId,
    raterTeam: r.raterClubId,
    rateeId: r.rateeUserId,
    relation: r.relation,
    raterPriorMatches: r.raterPriorMatches,
    scores: Object.fromEntries(
      PLAYER_ATTRIBUTES.filter((a) => r[a] !== null).map((a) => [a, r[a]!]),
    ) as RatingRecord['scores'],
  }))
}

export async function loadResiduals(tx: Tx): Promise<ResidualRecord[]> {
  const rows = await tx.select().from(playerRatingResiduals)
  return rows.map((r) => ({
    rateeId: r.rateeUserId,
    attribute: r.attribute as PlayerAttribute,
    weight: r.weight,
    weightedSum: r.weightedSum,
    ratings: r.ratings,
    raters: r.raters,
    teams: r.raterClubIds,
  }))
}

export async function aggregateAll(
  tx: Tx,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<Aggregation> {
  return aggregateAttributes(await loadRatingRecords(tx), await loadResiduals(tx), rules.ratings)
}

/** Replaces the attribute projection with a fresh aggregation of every rating. */
export async function refreshAttributeStats(
  tx: Tx,
  now: Date,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<number> {
  const agg = await aggregateAll(tx, rules)
  await tx.delete(playerAttributeStats)
  const rows = agg.stats.map((s) => ({
    userId: s.userId,
    attribute: s.attribute,
    mean: s.mean,
    weight: s.weight,
    ratings: s.ratings,
    raters: s.raters,
    teams: s.teams,
    established: s.established,
    publicStrength: s.publicStrength,
    updatedAt: now,
  }))
  for (let i = 0; i < rows.length; i += 500) {
    await tx.insert(playerAttributeStats).values(rows.slice(i, i + 500))
  }
  return rows.length
}

// ---------------------------------------------------------------------------
// The queue

export type DrainResult = {
  matchesApplied: number
  matchesNotEligible: number
  players: number
  attributes: number | null
  percentilesChanged: number
}

/**
 * Claims up to `limit` queued items (oldest first, skipping rows another drain holds) and
 * processes them: skill updates in queue order, then reputations, then one re-aggregation
 * of peer ratings when any changed, then percentiles when any skill changed.
 */
export async function drainPlayerStatsQueue(
  db: Database,
  opts: { now?: Date; limit?: number; rules?: PlayerCardRules } = {},
): Promise<DrainResult> {
  const now = opts.now ?? new Date()
  const rules = opts.rules ?? PLAYER_CARD_RULES
  return withPlayerStats(db, async (tx) => {
    const picked = await tx
      .select({ id: playerStatsQueue.id })
      .from(playerStatsQueue)
      .orderBy(asc(playerStatsQueue.id))
      .limit(opts.limit ?? 200)
      .for('update', { skipLocked: true })
    const claimed =
      picked.length === 0
        ? []
        : await tx
            .delete(playerStatsQueue)
            .where(
              inArray(
                playerStatsQueue.id,
                picked.map((p) => p.id),
              ),
            )
            .returning()
    claimed.sort((a, b) => (a.id < b.id ? -1 : 1))
    const out: DrainResult = {
      matchesApplied: 0,
      matchesNotEligible: 0,
      players: 0,
      attributes: null,
      percentilesChanged: 0,
    }
    for (const item of claimed.filter((c) => c.kind === 'match')) {
      const r = await applyMatchSkill(tx, item.subjectId, now, true, rules)
      if (r === 'applied') out.matchesApplied++
      else if (r === 'not_eligible') out.matchesNotEligible++
    }
    const players = [
      ...new Set([
        ...claimed.filter((c) => c.kind === 'player').map((c) => c.subjectId),
        ...(await withoutSportCounts(tx, opts.limit ?? 200)),
        ...(await withoutDesigns(tx, opts.limit ?? 200)),
      ]),
    ]
    for (const userId of players.sort()) {
      // Counts reputations written; queued users without a card only lose a stale row.
      if (await recomputePlayerReputation(tx, userId, rules)) out.players++
    }
    if (claimed.some((c) => c.kind === 'ratings'))
      out.attributes = await refreshAttributeStats(tx, now, rules)
    if (out.matchesApplied > 0) out.percentilesChanged = await refreshPercentiles(tx, now, rules)
    return out
  })
}

export type RebuildResult = { matches: number; players: number; attributes: number }

/**
 * Rebuilds every projection from facts: skills by replaying the skill log in order,
 * reputations of every card holder, attribute values, percentiles. Gives the same numbers as
 * the incremental path (a test checks it).
 */
export async function rebuildPlayerStats(
  db: Database,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<RebuildResult> {
  return withPlayerStats(db, async (tx) => {
    await tx.delete(playerSkillRatings)
    const logged = await tx
      .select({ matchId: playerSkillMatches.matchId })
      .from(playerSkillMatches)
      .orderBy(asc(playerSkillMatches.seq))
    let matches = 0
    for (const l of logged) {
      if ((await applyMatchSkill(tx, l.matchId, now, false, rules)) === 'applied') matches++
    }
    await refreshPercentiles(tx, now, rules)
    const holders = await tx
      .select({ userId: playerProfiles.userId })
      .from(playerProfiles)
      .orderBy(asc(playerProfiles.userId))
    await tx.delete(playerReputations)
    for (const h of holders) await recomputePlayerReputation(tx, h.userId, rules)
    const attributes = await refreshAttributeStats(tx, now, rules)
    return { matches, players: holders.length, attributes }
  })
}
